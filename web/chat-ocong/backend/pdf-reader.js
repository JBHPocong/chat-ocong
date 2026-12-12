// Pure-JS Public PDF Reader & Text/Structure Extractor
// Compatible with Cloudflare Workers (Web DecompressionStream API) and Node.js.
// Honestly detects image/scan-only PDFs where OCR is unavailable.

import { extractDomainFromUrl, sanitizeUntrustedWebText } from './workspace-shared.js';
import { safeFetchPublicUrl, validatePublicFetchUrl } from './security-net.js';

const PDF_CACHE = new Map();
const PDF_CACHE_MAX = 40;
const PDF_CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * Decompress RFC-1950 zlib (`deflate`) or raw deflate streams using standard Web Streams API.
 * @param {Uint8Array} compressedBytes
 * @returns {Promise<Uint8Array | null>}
 */
async function tryDecompressFlate(compressedBytes) {
  if (!compressedBytes || compressedBytes.byteLength === 0) return null;
  if (typeof DecompressionStream !== 'function') return null;

  for (const format of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      writer.write(compressedBytes).catch(() => {});
      writer.close().catch(() => {});
      const outBuffer = await new Response(ds.readable).arrayBuffer();
      if (outBuffer && outBuffer.byteLength > 0) {
        return new Uint8Array(outBuffer);
      }
    } catch {
      // Try fallback format
    }
  }
  return null;
}

/**
 * Decode a PDF string literal `(...)` or hex `<...>` into readable Unicode text.
 * @param {string} token
 * @returns {string}
 */
function decodePdfTextToken(token) {
  const s = String(token || '');
  if (s.startsWith('<') && s.endsWith('>')) {
    const hex = s.slice(1, -1).replace(/\s+/g, '');
    if (!hex) return '';
    const padded = hex.length % 2 === 1 ? `${hex}0` : hex;
    const bytes = new Uint8Array(padded.length / 2);
    for (let i = 0; i < padded.length; i += 2) {
      bytes[i / 2] = Number.parseInt(padded.slice(i, i + 2), 16) || 0;
    }
    // Check UTF-16BE BOM (FE FF)
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      let out = '';
      for (let i = 2; i + 1 < bytes.length; i += 2) {
        out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
      }
      return out;
    }
    // Heuristic: if every even byte is 0x00 in >=4 byte hex string, treat as UTF-16BE glyph codes
    if (bytes.length >= 4 && bytes.length % 2 === 0 && bytes[0] === 0 && bytes[2] === 0) {
      let out = '';
      for (let i = 0; i + 1 < bytes.length; i += 2) {
        const code = (bytes[i] << 8) | bytes[i + 1];
        if (code >= 0x20) out += String.fromCharCode(code);
      }
      if (out.trim()) return out;
    }
    return new TextDecoder('latin1').decode(bytes);
  }

  if (s.startsWith('(') && s.endsWith(')')) {
    const inner = s.slice(1, -1);
    const bytes = [];
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i];
      if (ch === '\\' && i + 1 < inner.length) {
        const next = inner[i + 1];
        if (next === 'n') { bytes.push(10); i += 1; continue; }
        if (next === 'r') { bytes.push(13); i += 1; continue; }
        if (next === 't') { bytes.push(9); i += 1; continue; }
        if (next === 'b') { bytes.push(8); i += 1; continue; }
        if (next === 'f') { bytes.push(12); i += 1; continue; }
        if (next === '(' || next === ')' || next === '\\') { bytes.push(next.charCodeAt(0)); i += 1; continue; }
        if (next === '\r' || next === '\n') {
          i += (next === '\r' && inner[i + 2] === '\n') ? 2 : 1;
          continue;
        }
        if (/[0-7]/.test(next)) {
          const octMatch = inner.slice(i + 1, i + 4).match(/^[0-7]{1,3}/);
          if (octMatch) {
            bytes.push(Number.parseInt(octMatch[0], 8) & 0xff);
            i += octMatch[0].length;
            continue;
          }
        }
      }
      bytes.push(inner.charCodeAt(i) & 0xff);
    }
    const arr = new Uint8Array(bytes);
    if (arr.length >= 2 && arr[0] === 0xfe && arr[1] === 0xff) {
      let out = '';
      for (let i = 2; i + 1 < arr.length; i += 2) {
        out += String.fromCharCode((arr[i] << 8) | arr[i + 1]);
      }
      return out;
    }
    return new TextDecoder('latin1').decode(arr);
  }

  return '';
}

/**
 * Extract readable text runs from a decoded PDF content stream (`BT ... ET` operators).
 * Preserves spaces across kerning adjustments and newlines across `Td` / `T*` / `Tm`.
 * @param {string} streamStr
 * @returns {string}
 */
function extractTextFromPdfContentStream(streamStr) {
  if (!streamStr || (!streamStr.includes('Tj') && !streamStr.includes('TJ') && !streamStr.includes('BT'))) {
    return '';
  }

  const lines = [];
  let currentLine = '';

  const flushLine = () => {
    const clean = currentLine.replace(/\s+/g, ' ').trim();
    if (clean) lines.push(clean);
    currentLine = '';
  };

  // Scan balanced literal strings (...), hex strings <...>, arrays [...], and text operators
  let i = 0;
  const len = streamStr.length;
  while (i < len) {
    const ch = streamStr[i];
    if (ch === '(') {
      let depth = 1;
      let j = i + 1;
      while (j < len && depth > 0) {
        if (streamStr[j] === '\\') {
          j += 2;
          continue;
        }
        if (streamStr[j] === '(') depth += 1;
        else if (streamStr[j] === ')') depth -= 1;
        j += 1;
      }
      const lit = streamStr.slice(i, j);
      const rest = streamStr.slice(j, j + 16);
      if (/^\s*(?:Tj|'|")/.test(rest)) {
        const decoded = decodePdfTextToken(lit);
        currentLine += decoded;
        if (/^\s*(?:'|")/.test(rest)) flushLine();
      }
      i = j;
      continue;
    }

    if (ch === '<' && streamStr[i + 1] !== '<') {
      const closeIdx = streamStr.indexOf('>', i + 1);
      if (closeIdx > i) {
        const hexTok = streamStr.slice(i, closeIdx + 1);
        const rest = streamStr.slice(closeIdx + 1, closeIdx + 14);
        if (/^\s*(?:Tj|'|")/.test(rest)) {
          currentLine += decodePdfTextToken(hexTok);
          if (/^\s*(?:'|")/.test(rest)) flushLine();
        }
        i = closeIdx + 1;
        continue;
      }
    }

    if (ch === '[') {
      let j = i + 1;
      let inStr = false;
      while (j < len) {
        if (streamStr[j] === '\\' && inStr) { j += 2; continue; }
        if (streamStr[j] === '(') inStr = true;
        else if (streamStr[j] === ')' && inStr) inStr = false;
        else if (streamStr[j] === ']' && !inStr) { j += 1; break; }
        j += 1;
      }
      const arrContent = streamStr.slice(i + 1, j - 1);
      const rest = streamStr.slice(j, j + 12);
      if (/^\s*TJ/.test(rest)) {
        let k = 0;
        while (k < arrContent.length) {
          if (arrContent[k] === '(') {
            let d = 1;
            let end = k + 1;
            while (end < arrContent.length && d > 0) {
              if (arrContent[end] === '\\') { end += 2; continue; }
              if (arrContent[end] === '(') d += 1;
              else if (arrContent[end] === ')') d -= 1;
              end += 1;
            }
            currentLine += decodePdfTextToken(arrContent.slice(k, end));
            k = end;
          } else if (arrContent[k] === '<') {
            const endHex = arrContent.indexOf('>', k + 1);
            if (endHex > k) {
              currentLine += decodePdfTextToken(arrContent.slice(k, endHex + 1));
              k = endHex + 1;
            } else {
              k += 1;
            }
          } else if (arrContent[k] === '-' || /[0-9]/.test(arrContent[k])) {
            const numMatch = arrContent.slice(k).match(/^-?\d+(?:\.\d+)?/);
            if (numMatch) {
              const kern = Number.parseFloat(numMatch[0]);
              if (kern <= -140 && currentLine && !currentLine.endsWith(' ')) {
                currentLine += ' ';
              }
              k += numMatch[0].length;
            } else {
              k += 1;
            }
          } else {
            k += 1;
          }
        }
      }
      i = j;
      continue;
    }

    // Line-break / text-move operators
    if ((ch === 'T' && (streamStr[i + 1] === '*' || streamStr[i + 1] === 'd' || streamStr[i + 1] === 'D' || streamStr[i + 1] === 'm')) || (ch === 'E' && streamStr[i + 1] === 'T')) {
      const prev = i > 0 ? streamStr[i - 1] : ' ';
      const next = streamStr[i + 2] || ' ';
      if (/\s/.test(prev) && /\s/.test(next)) {
        if (ch === 'T' && (streamStr[i + 1] === 'd' || streamStr[i + 1] === 'D')) {
          const coords = streamStr.slice(Math.max(0, i - 28), i).trim().match(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*$/);
          const dy = coords ? Number.parseFloat(coords[2]) : 0;
          if (Math.abs(dy) >= 2) {
            flushLine();
          } else if (currentLine && !currentLine.endsWith(' ')) {
            currentLine += ' ';
          }
        } else {
          flushLine();
        }
      }
    }

    i += 1;
  }

  flushLine();
  return lines.join('\n').trim();
}

function parsePdfDateString(raw) {
  const m = String(raw || '').match(/D:(\d{4})(\d{2})?(\d{2})?/);
  if (!m) return sanitizeUntrustedWebText(raw, 40);
  const year = m[1];
  const month = m[2] || '01';
  const day = m[3] || '01';
  return `${year}-${month}-${day}`;
}

function extractPdfInfoMetadata(rawLatin) {
  const findField = (name) => {
    const re = new RegExp(`/${name}\\s*(\\((?:\\\\.|[^)])*\\)|<[0-9a-fA-F\\s]+>)`, 'i');
    const m = rawLatin.match(re);
    return m ? decodePdfTextToken(m[1]).trim() : '';
  };
  return {
    title: sanitizeUntrustedWebText(findField('Title'), 180),
    author: sanitizeUntrustedWebText(findField('Author'), 100),
    subject: sanitizeUntrustedWebText(findField('Subject'), 200),
    creationDate: parsePdfDateString(findField('CreationDate')),
    modDate: parsePdfDateString(findField('ModDate'))
  };
}

/**
 * Chunk long PDF text into bounded retrieval segments.
 * @param {string} text
 * @param {number} [chunkChars]
 */
function chunkPdfText(text, chunkChars = 1600) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const chunks = [];
  let cursor = 0;
  while (cursor < clean.length && chunks.length < 24) {
    let end = Math.min(clean.length, cursor + chunkChars);
    if (end < clean.length) {
      const nl = clean.lastIndexOf('\n', end);
      if (nl > cursor + 400) end = nl + 1;
    }
    const piece = clean.slice(cursor, end).trim();
    if (piece) chunks.push({ index: chunks.length, text: piece });
    if (end >= clean.length) break;
    cursor = end;
  }
  return chunks;
}

/**
 * Extract table-like rows (multi-column lines separated by tabs or >=2 spaces / pipes).
 * @param {string} text
 */
function extractTabularLinesFromPdf(text) {
  const rows = [];
  const lines = String(text || '').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length < 6 || trimmed.length > 220) continue;
    const cols = trimmed.split(/\t+|\s{3,}|\s*\|\s*/).map((c) => c.trim()).filter(Boolean);
    if (cols.length >= 2 && cols.some((c) => /\d/.test(c))) {
      rows.push(cols);
      if (rows.length >= 15) break;
    }
  }
  return rows;
}

/**
 * Parse raw PDF bytes directly into structured pages, metadata, tables, chunks, and scan check.
 * @param {Uint8Array} bytes
 * @param {Object} [options]
 * @param {number[]} [options.pages]
 * @param {number} [options.maxChars]
 */
export async function parsePdfBuffer(bytes, options = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 16) {
    return {
      ok: false,
      errorCode: 'invalid_pdf',
      errorMessage: 'Buffer PDF kosong atau tidak valid.',
      metadata: {},
      pageCount: 0,
      pages: [],
      extractedText: '',
      chunks: [],
      tables: [],
      isScannedOrImageOnly: false,
      ocrAvailable: false,
      pdfScreenshotSupported: false
    };
  }

  const rawLatin = new TextDecoder('latin1').decode(bytes);
  if (!rawLatin.startsWith('%PDF-') && !rawLatin.slice(0, 1024).includes('%PDF-')) {
    return {
      ok: false,
      errorCode: 'not_a_pdf',
      errorMessage: 'Dokumen yang diunduh bukan file PDF yang valid.',
      metadata: {},
      pageCount: 0,
      pages: [],
      extractedText: '',
      chunks: [],
      tables: [],
      isScannedOrImageOnly: false,
      ocrAvailable: false,
      pdfScreenshotSupported: false
    };
  }

  const metadata = extractPdfInfoMetadata(rawLatin);
  const pageDeclMatches = rawLatin.match(/\/Type\s*\/Page\b(?!s)/g) || [];
  const imageMarkerMatches = rawLatin.match(/\/Subtype\s*\/Image\b/g) || [];

  const pageStreams = [];
  const streamRegex = /(<<[\s\S]{0,1200}?>>)\s*stream\r?\n/g;
  let match;
  let scannedStreams = 0;

  while ((match = streamRegex.exec(rawLatin)) !== null && scannedStreams < 120) {
    scannedStreams += 1;
    const dictStr = match[1] || '';
    const dataStart = streamRegex.lastIndex;
    const endIdx = rawLatin.indexOf('endstream', dataStart);
    if (endIdx < 0) break;

    let streamEnd = endIdx;
    if (streamEnd > dataStart && rawLatin[streamEnd - 1] === '\n') streamEnd -= 1;
    if (streamEnd > dataStart && rawLatin[streamEnd - 1] === '\r') streamEnd -= 1;

    // Skip embedded font/image binary streams
    if (/\/Subtype\s*\/Image\b|\/Length1\b|\/Type\s*\/XRef\b|\/Type\s*\/ObjStm\b/i.test(dictStr)) {
      streamRegex.lastIndex = endIdx + 9;
      continue;
    }

    const sliceBytes = bytes.slice(dataStart, streamEnd);
    let contentText = '';
    if (/\/FlateDecode\b/i.test(dictStr)) {
      const inflated = await tryDecompressFlate(sliceBytes);
      if (inflated) {
        contentText = extractTextFromPdfContentStream(new TextDecoder('latin1').decode(inflated));
      }
    } else {
      contentText = extractTextFromPdfContentStream(rawLatin.slice(dataStart, streamEnd));
    }

    if (contentText) {
      pageStreams.push(contentText);
    }

    streamRegex.lastIndex = endIdx + 9;
  }

  const detectedPageCount = Math.max(pageDeclMatches.length, pageStreams.length, 1);
  const requestedPages = Array.isArray(options.pages)
    ? new Set(options.pages.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 1))
    : null;

  const pages = pageStreams.map((txt, idx) => ({
    pageNumber: idx + 1,
    text: sanitizeUntrustedWebText(txt, 5000)
  })).filter((p) => !requestedPages || requestedPages.has(p.pageNumber));

  const maxChars = Math.min(24000, Math.max(1000, Number(options.maxChars) || 12000));
  const combinedText = sanitizeUntrustedWebText(
    pages.map((p) => `[Halaman ${p.pageNumber}]\n${p.text}`).join('\n\n'),
    maxChars
  );

  const meaningfulAlphaCount = (combinedText.match(/[A-Za-z0-9]/g) || []).length;
  const isScannedOrImageOnly = meaningfulAlphaCount < 35 && (imageMarkerMatches.length > 0 || detectedPageCount >= 1);
  const tables = extractTabularLinesFromPdf(combinedText);
  const chunks = chunkPdfText(combinedText);

  const summaryLines = combinedText
    ? combinedText.split('\n').filter((l) => !l.startsWith('[Halaman ')).slice(0, 6).join(' ')
    : '';

  return {
    ok: true,
    errorCode: isScannedOrImageOnly ? 'scanned_pdf_no_ocr' : '',
    errorMessage: isScannedOrImageOnly
      ? 'Dokumen PDF tampak berbasis scan/gambar dan OCR belum tersedia di worker; teks halaman tidak dapat diekstrak secara akurat.'
      : '',
    metadata,
    pageCount: detectedPageCount,
    pages,
    extractedText: combinedText,
    summary: sanitizeUntrustedWebText(summaryLines, 500),
    chunks,
    tables,
    isScannedOrImageOnly,
    ocrAvailable: false,
    pdfScreenshotSupported: false
  };
}

/**
 * Fetch a public PDF URL safely (SSRF-guarded) and extract text, metadata, pages, and tables.
 * @param {string} rawUrl
 * @param {Object} [options]
 * @param {Uint8Array | null} [options.prefetchedBytes]
 * @param {number[]} [options.pages]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxBytes]
 * @param {number} [options.maxChars]
 * @param {AbortSignal | null} [options.signal]
 * @param {typeof fetch} [options.fetchImpl]
 */
export async function readPdfFromUrl(rawUrl, options = {}) {
  const validation = validatePublicFetchUrl(rawUrl);
  if (!validation.ok) {
    return {
      ok: false,
      url: String(rawUrl || ''),
      finalUrl: '',
      domain: extractDomainFromUrl(rawUrl),
      errorCode: 'ssrf_blocked',
      errorMessage: validation.reason,
      metadata: {},
      pageCount: 0,
      pages: [],
      extractedText: '',
      summary: '',
      chunks: [],
      tables: [],
      isScannedOrImageOnly: false,
      ocrAvailable: false,
      pdfScreenshotSupported: false
    };
  }

  const cacheKey = `${validation.url}:${(options.pages || []).join(',')}`;
  if (!options.bypassCache && !options.prefetchedBytes) {
    const cached = PDF_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.createdAt <= PDF_CACHE_TTL_MS) {
      return { ...cached.value, cached: true };
    }
  }

  let bytes = options.prefetchedBytes || null;
  let finalUrl = validation.url;
  let truncated = false;

  if (!bytes) {
    const fetchRes = await safeFetchPublicUrl(validation.url, {
      timeoutMs: options.timeoutMs || 9000,
      maxBytes: options.maxBytes || 4 * 1024 * 1024,
      accept: 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.5',
      signal: options.signal,
      fetchImpl: options.fetchImpl
    });

    if (!fetchRes.ok) {
      return {
        ok: false,
        url: validation.url,
        finalUrl: fetchRes.finalUrl || validation.url,
        domain: extractDomainFromUrl(fetchRes.finalUrl || validation.url),
        errorCode: fetchRes.errorCode,
        errorMessage: fetchRes.errorMessage,
        metadata: {},
        pageCount: 0,
        pages: [],
        extractedText: '',
        summary: '',
        chunks: [],
        tables: [],
        isScannedOrImageOnly: false,
        ocrAvailable: false,
        pdfScreenshotSupported: false
      };
    }

    bytes = fetchRes.bytes;
    finalUrl = fetchRes.finalUrl || validation.url;
    truncated = fetchRes.truncated;
  }

  const parsed = await parsePdfBuffer(bytes, {
    pages: options.pages,
    maxChars: options.maxChars
  });

  const result = {
    ...parsed,
    url: validation.url,
    finalUrl,
    domain: extractDomainFromUrl(finalUrl),
    truncated,
    cached: false
  };

  if (result.ok) {
    if (PDF_CACHE.size >= PDF_CACHE_MAX) {
      const oldestKey = PDF_CACHE.keys().next().value;
      if (oldestKey) PDF_CACHE.delete(oldestKey);
    }
    PDF_CACHE.set(cacheKey, { createdAt: Date.now(), value: result });
  }

  return result;
}
