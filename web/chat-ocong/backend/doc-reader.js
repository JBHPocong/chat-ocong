// Pure-JS Document Parser & Structured Text/Metadata Extractor
// Compatible with Node.js (Express) and Cloudflare Workers (Web DecompressionStream).
// Honestly supports: PDF, DOCX, XLSX, PPTX, CSV, TXT, MD.

import { parsePdfBuffer } from './pdf-reader.js';
import { sanitizeUntrustedWebText } from './workspace-shared.js';

export const SUPPORTED_DOCUMENT_EXTENSIONS = new Set([
  'pdf', 'docx', 'xlsx', 'pptx', 'csv', 'txt', 'md', 'markdown'
]);

export const LEGACY_BINARY_OFFICE_EXTENSIONS = new Set(['doc', 'xls', 'ppt']);

const MAX_ZIP_ENTRY_BYTES = 16 * 1024 * 1024;
const MAX_XML_OUTPUT_CHARS = 240000;
const MAX_PROMPT_DOC_CHARS = 24000;
const textDecoder = new TextDecoder('utf-8', { fatal: false });

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

function decodeTextBytesWithBom(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) return '';
  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  // UTF-16 LE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  // UTF-16 BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = new Uint8Array(bytes.length - 2);
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      swapped[i - 2] = bytes[i + 1];
      swapped[i - 1] = bytes[i];
    }
    return new TextDecoder('utf-16le').decode(swapped);
  }
  return textDecoder.decode(bytes);
}

function looksLikeBinaryText(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) return false;
  // Allow UTF-16 BOM
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    return false;
  }
  const sample = bytes.subarray(0, Math.min(2048, bytes.length));
  let zeroCount = 0;
  let ctrlCount = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) zeroCount++;
    else if (b < 32 && b !== 9 && b !== 10 && b !== 13) ctrlCount++;
  }
  return zeroCount > 2 || ctrlCount > sample.length * 0.12;
}

function hasOle2Header(bytes) {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1
  );
}

function hasZipHeader(bytes) {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 && bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

async function inflateRawStream(compressedSlice) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('Runtime tidak mendukung DecompressionStream deflate-raw.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(compressedSlice).catch(() => {});
  writer.close().catch(() => {});
  const out = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(out);
}

/**
 * Extract selected XML/text entries from an OOXML ZIP archive (DOCX/XLSX/PPTX).
 * Validates EOCD, Central Directory, bounds, and Zip-Bomb ratio.
 * @param {Uint8Array} bytes
 * @param {(path: string) => boolean} filterFn
 * @returns {Promise<Map<string, Uint8Array>>}
 */
async function readOoxmlEntries(bytes, filterFn) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 22) {
    throw new Error('File Office/ZIP terlalu pendek atau rusak.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Struktur ZIP pada dokumen Office tidak valid atau terenkripsi.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset >= bytes.length) {
    throw new Error('Central Directory dokumen Office rusak.');
  }

  const outMap = new Map();
  let cursor = cdOffset;
  let totalDecompressed = 0;

  for (let i = 0; i < totalEntries && cursor + 46 <= bytes.length; i++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);

    const name = textDecoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    if (!name || name.endsWith('/') || name.includes('..') || name.startsWith('/')) continue;
    if (filterFn && !filterFn(name)) continue;

    if (flags & 0x01) {
      throw new Error('Dokumen Office terenkripsi/dilindungi password tidak dapat diekstrak.');
    }
    if (uncompSize > MAX_ZIP_ENTRY_BYTES || totalDecompressed + uncompSize > 48 * 1024 * 1024) {
      continue;
    }
    if (uncompSize > 1024 * 1024 && uncompSize / Math.max(1, compSize) > 120) {
      throw new Error('Rasio kompresi dokumen mencurigakan (indikasi arsip berbahaya).');
    }

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > bytes.length) continue;

    const slice = bytes.subarray(dataStart, dataEnd);
    let contentBytes;
    if (method === 0) {
      contentBytes = slice;
    } else if (method === 8) {
      contentBytes = await inflateRawStream(slice);
    } else {
      continue;
    }
    totalDecompressed += contentBytes.byteLength;
    outMap.set(name, contentBytes);
  }

  return outMap;
}

function parseCorePropsXml(entriesMap) {
  const raw = entriesMap.get('docProps/core.xml');
  if (!raw) return {};
  const xml = textDecoder.decode(raw);
  const pick = (tag) => {
    const m = xml.match(new RegExp(`<(?:[a-z0-9_-]+:)?${tag}[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?${tag}>`, 'i'));
    return m ? sanitizeUntrustedWebText(decodeXmlEntities(m[1]).trim(), 200) : '';
  };
  const meta = {};
  const title = pick('title');
  const creator = pick('creator');
  const subject = pick('subject');
  const created = pick('created');
  const modified = pick('modified');
  if (title) meta.title = title;
  if (creator) meta.author = creator;
  if (subject) meta.subject = subject;
  if (created) meta.creationDate = created.slice(0, 10);
  if (modified) meta.modDate = modified.slice(0, 10);
  return meta;
}

function extractDocxXmlText(xmlStr) {
  let out = String(xmlStr || '');
  // Table cells & rows
  out = out.replace(/<\/w:tc>/gi, '\t');
  out = out.replace(/<\/w:tr>/gi, '\n');
  // Line breaks & tabs
  out = out.replace(/<w:br\b[^>]*\/?>/gi, '\n');
  out = out.replace(/<w:tab\b[^>]*\/?>/gi, '\t');
  // Paragraph boundaries
  out = out.replace(/<\/w:p>/gi, '\n');
  // Preserve text inside w:t / w:delText / w:instrText (skip w:instrText)
  out = out.replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/gi, '');
  // Strip remaining tags
  out = out.replace(/<[^>]+>/g, '');
  out = decodeXmlEntities(out);
  return out
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, '').replace(/\t+/g, ' | '))
    .filter((line, idx, arr) => line.trim() !== '' || (idx > 0 && arr[idx - 1].trim() !== ''))
    .join('\n')
    .trim();
}

async function parseDocxBuffer(bytes) {
  const entries = await readOoxmlEntries(
    bytes,
    (name) =>
      name === 'docProps/core.xml' ||
      name === 'word/document.xml' ||
      /^word\/(?:header|footer)\d*\.xml$/i.test(name)
  );
  const docBytes = entries.get('word/document.xml');
  if (!docBytes) {
    throw new Error('Dokumen DOCX tidak memiliki word/document.xml atau format file rusak.');
  }
  const metadata = parseCorePropsXml(entries);
  const parts = [];
  const headerKeys = [...entries.keys()].filter((k) => /^word\/header\d*\.xml$/i.test(k)).sort();
  for (const hk of headerKeys) {
    const ht = extractDocxXmlText(textDecoder.decode(entries.get(hk)));
    if (ht) parts.push(`[Header]\n${ht}`);
  }
  const bodyText = extractDocxXmlText(textDecoder.decode(docBytes).slice(0, MAX_XML_OUTPUT_CHARS * 4));
  if (bodyText) parts.push(bodyText);
  const footerKeys = [...entries.keys()].filter((k) => /^word\/footer\d*\.xml$/i.test(k)).sort();
  for (const fk of footerKeys) {
    const ft = extractDocxXmlText(textDecoder.decode(entries.get(fk)));
    if (ft) parts.push(`[Footer]\n${ft}`);
  }

  const combined = parts.join('\n\n').trim();
  const paragraphs = bodyText ? bodyText.split('\n').filter((l) => l.trim()).length : 0;
  return {
    text: combined,
    metadata: { ...metadata, paragraphCount: paragraphs }
  };
}

function colRefToIndex(refStr) {
  const letters = String(refStr || '').replace(/[0-9]+$/g, '').toUpperCase();
  if (!letters) return -1;
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseSharedStringsXml(xmlStr) {
  const list = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let m;
  while ((m = siRe.exec(xmlStr)) !== null) {
    const inner = m[1];
    const tParts = [];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
    let tm;
    while ((tm = tRe.exec(inner)) !== null) {
      tParts.push(decodeXmlEntities(tm[1]));
    }
    list.push(tParts.join(''));
  }
  return list;
}

function parseWorkbookSheetDefs(workbookXml, relsXml) {
  const relMap = new Map();
  if (relsXml) {
    const relRe = /<Relationship\b[^>]*>/gi;
    let rm;
    while ((rm = relRe.exec(relsXml)) !== null) {
      const tag = rm[0];
      const idM = tag.match(/\bId="([^"]+)"/i);
      const tgtM = tag.match(/\bTarget="([^"]+)"/i);
      if (idM && tgtM) {
        let tgt = tgtM[1].replace(/^\/+/, '');
        if (!tgt.startsWith('xl/')) tgt = `xl/${tgt}`;
        relMap.set(idM[1], tgt);
      }
    }
  }
  const sheets = [];
  const sheetRe = /<sheet\b[^>]*>/gi;
  let sm;
  let idx = 1;
  while ((sm = sheetRe.exec(workbookXml || '')) !== null) {
    const tag = sm[0];
    const nameM = tag.match(/\bname="([^"]+)"/i);
    const rIdM = tag.match(/\br:id="([^"]+)"/i);
    const sheetPath = (rIdM && relMap.get(rIdM[1])) || `xl/worksheets/sheet${idx}.xml`;
    sheets.push({
      name: decodeXmlEntities(nameM ? nameM[1] : `Sheet${idx}`),
      path: sheetPath
    });
    idx++;
  }
  return sheets;
}

function extractWorksheetRows(xmlStr, sharedStrings, maxRows = 300) {
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
  let rm;
  let totalRowCount = 0;
  while ((rm = rowRe.exec(xmlStr)) !== null) {
    totalRowCount++;
    if (rows.length >= maxRows) continue;
    const rowInner = rm[1];
    const cells = [];
    const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/gi;
    let cm;
    while ((cm = cellRe.exec(rowInner)) !== null) {
      const attrs = cm[1] || '';
      const body = cm[2] || '';
      const refM = attrs.match(/\br="([A-Z]+\d+)"/i);
      const typeM = attrs.match(/\bt="([^"]+)"/i);
      const cellType = typeM ? typeM[1] : 'n';

      let val = '';
      if (cellType === 'inlineStr') {
        const tParts = [];
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
        let tm;
        while ((tm = tRe.exec(body)) !== null) tParts.push(decodeXmlEntities(tm[1]));
        val = tParts.join('');
      } else {
        const vM = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i);
        const rawV = vM ? decodeXmlEntities(vM[1]) : '';
        if (cellType === 's') {
          const sIdx = Number.parseInt(rawV, 10);
          val = Number.isFinite(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : rawV;
        } else if (cellType === 'b') {
          val = rawV === '1' ? 'TRUE' : 'FALSE';
        } else {
          val = rawV;
        }
      }
      const cleanVal = String(val || '').replace(/\s+/g, ' ').trim();
      const colIdx = refM ? colRefToIndex(refM[1]) : cells.length;
      if (colIdx >= 0 && colIdx < 64) {
        while (cells.length <= colIdx) cells.push('');
        cells[colIdx] = cleanVal;
      }
    }
    while (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
    if (cells.some((c) => c !== '')) rows.push(cells);
  }
  return { rows, totalRowCount };
}

async function parseXlsxBuffer(bytes) {
  const entries = await readOoxmlEntries(
    bytes,
    (name) =>
      name === 'docProps/core.xml' ||
      name === 'xl/workbook.xml' ||
      name === 'xl/_rels/workbook.xml.rels' ||
      name === 'xl/sharedStrings.xml' ||
      /^xl\/worksheets\/sheet\d+\.xml$/i.test(name)
  );
  const workbookBytes = entries.get('xl/workbook.xml');
  const hasAnySheet = [...entries.keys()].some((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));
  if (!workbookBytes && !hasAnySheet) {
    throw new Error('Dokumen XLSX tidak valid atau tidak memiliki worksheet.');
  }

  const metadata = parseCorePropsXml(entries);
  const sharedStrings = entries.get('xl/sharedStrings.xml')
    ? parseSharedStringsXml(textDecoder.decode(entries.get('xl/sharedStrings.xml')))
    : [];
  let sheetDefs = parseWorkbookSheetDefs(
    workbookBytes ? textDecoder.decode(workbookBytes) : '',
    entries.get('xl/_rels/workbook.xml.rels') ? textDecoder.decode(entries.get('xl/_rels/workbook.xml.rels')) : ''
  );
  if (sheetDefs.length === 0) {
    sheetDefs = [...entries.keys()]
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()
      .map((p, i) => ({ name: `Sheet${i + 1}`, path: p }));
  }

  const sheetBlocks = [];
  const sheetNames = [];
  let totalRows = 0;

  for (const s of sheetDefs.slice(0, 20)) {
    const sb = entries.get(s.path);
    if (!sb) continue;
    sheetNames.push(s.name);
    const { rows, totalRowCount } = extractWorksheetRows(textDecoder.decode(sb), sharedStrings, 250);
    totalRows += totalRowCount;
    const renderedRows = rows.map((r, rIdx) => `${rIdx === 0 ? 'Header' : `R${rIdx}`}: ${r.join(' | ')}`);
    const truncatedNote = totalRowCount > rows.length ? `\n... (${totalRowCount - rows.length} baris lanjutan dipotong)` : '';
    sheetBlocks.push(
      `=== SHEET: ${s.name} (${totalRowCount} baris) ===\n${renderedRows.join('\n') || '(Sheet kosong)'}${truncatedNote}`
    );
  }

  return {
    text: sheetBlocks.join('\n\n'),
    metadata: {
      ...metadata,
      sheetCount: sheetNames.length,
      sheets: sheetNames,
      rowCount: totalRows
    }
  };
}

function extractPptxSlideText(xmlStr) {
  const paras = [];
  const pRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gi;
  let pm;
  while ((pm = pRe.exec(xmlStr)) !== null) {
    const runs = [];
    const tRe = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi;
    let tm;
    while ((tm = tRe.exec(pm[1])) !== null) {
      runs.push(decodeXmlEntities(tm[1]));
    }
    const line = runs.join('').replace(/\s+/g, ' ').trim();
    if (line) paras.push(line);
  }
  return paras.join('\n');
}

async function parsePptxBuffer(bytes) {
  const entries = await readOoxmlEntries(
    bytes,
    (name) =>
      name === 'docProps/core.xml' ||
      name === 'ppt/presentation.xml' ||
      /^ppt\/slides\/slide\d+\.xml$/i.test(name) ||
      /^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(name)
  );
  const slideKeys = [...entries.keys()]
    .filter((k) => /^ppt\/slides\/slide(\d+)\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number.parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      const nb = Number.parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      return na - nb;
    });
  if (slideKeys.length === 0) {
    throw new Error('Dokumen PPTX tidak memiliki slide yang dapat dibaca atau file rusak.');
  }

  const metadata = parseCorePropsXml(entries);
  const slideBlocks = [];
  for (const key of slideKeys.slice(0, 80)) {
    const num = key.match(/slide(\d+)\.xml/i)?.[1] || '?';
    const slideTxt = extractPptxSlideText(textDecoder.decode(entries.get(key)));
    const notesKey = `ppt/notesSlides/notesSlide${num}.xml`;
    const notesTxt = entries.has(notesKey)
      ? extractPptxSlideText(textDecoder.decode(entries.get(notesKey)))
      : '';
    let block = `[Slide ${num}]\n${slideTxt || '(Slide tanpa teks)'}`;
    if (notesTxt) block += `\n[Catatan Presenter Slide ${num}]\n${notesTxt}`;
    slideBlocks.push(block);
  }

  return {
    text: slideBlocks.join('\n\n'),
    metadata: { ...metadata, slideCount: slideKeys.length }
  };
}

function parseCsvText(rawText) {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstLines = normalized.split('\n').slice(0, 5).join('\n');
  const counts = {
    ',': (firstLines.match(/,/g) || []).length,
    ';': (firstLines.match(/;/g) || []).length,
    '\t': (firstLines.match(/\t/g) || []).length
  };
  let delimiter = ',';
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) delimiter = ';';
  else if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) delimiter = '\t';

  const rows = [];
  let currentRow = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"' && normalized[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      currentRow.push(cell.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  currentRow.push(cell.trim());
  if (currentRow.some((c) => c !== '')) rows.push(currentRow);

  const headers = rows[0] || [];
  const totalRows = Math.max(0, rows.length - 1);
  const previewRows = rows.slice(0, 300).map((r, idx) => `${idx === 0 ? 'Header' : `R${idx}`}: ${r.join(' | ')}`);
  const truncatedNote = rows.length > 300 ? `\n... (${rows.length - 300} baris lanjutan dipotong)` : '';

  return {
    text: previewRows.join('\n') + truncatedNote,
    metadata: {
      delimiter: delimiter === '\t' ? 'TAB' : delimiter,
      headers: headers.slice(0, 40),
      columnCount: headers.length,
      rowCount: totalRows
    }
  };
}

function chunkDocumentText(text, chunkChars = 1800, maxChunks = 40) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const chunks = [];
  let cursor = 0;
  while (cursor < clean.length && chunks.length < maxChunks) {
    let end = Math.min(clean.length, cursor + chunkChars);
    if (end < clean.length) {
      const nl = clean.lastIndexOf('\n', end);
      if (nl > cursor + 400) end = nl + 1;
    }
    const piece = clean.slice(cursor, end).trim();
    if (piece) {
      chunks.push({ index: chunks.length, text: piece });
    }
    if (end >= clean.length) break;
    cursor = end;
  }
  return chunks;
}

function buildStructuredDocumentPromptText({ filename, ext, metadata, rawText, maxChars = MAX_PROMPT_DOC_CHARS }) {
  const cleanText = String(rawText || '').trim();
  const wordCount = cleanText ? cleanText.split(/\s+/).filter(Boolean).length : 0;
  const charCount = cleanText.length;

  const metaParts = [`Format: ${ext.toUpperCase()}`, `Karakter: ${charCount}`, `Kata: ${wordCount}`];
  if (metadata?.title) metaParts.push(`Judul: ${metadata.title}`);
  if (metadata?.author) metaParts.push(`Penulis: ${metadata.author}`);
  if (metadata?.pageCount) metaParts.push(`Halaman: ${metadata.pageCount}`);
  if (metadata?.sheetCount) metaParts.push(`Sheet: ${metadata.sheetCount} (${(metadata.sheets || []).join(', ')})`);
  if (metadata?.slideCount) metaParts.push(`Slide: ${metadata.slideCount}`);
  if (metadata?.rowCount !== undefined) metaParts.push(`Baris data: ${metadata.rowCount}`);
  if (Array.isArray(metadata?.headers) && metadata.headers.length > 0) {
    metaParts.push(`Kolom: ${metadata.headers.slice(0, 15).join(', ')}`);
  }

  const headerBlock = `[METADATA DOKUMEN: ${filename}]\n${metaParts.join(' | ')}`;
  if (!cleanText) {
    return {
      promptText: `${headerBlock}\n(Dokumen tidak memiliki konten teks yang dapat diekstrak.)`,
      truncated: false,
      wordCount,
      charCount,
      chunks: []
    };
  }

  const chunks = chunkDocumentText(cleanText);
  const avail = Math.max(2000, maxChars - headerBlock.length - 180);
  if (cleanText.length <= avail) {
    return {
      promptText: `${headerBlock}\n\n${cleanText}`,
      truncated: false,
      wordCount,
      charCount,
      chunks
    };
  }

  // Head + Tail structured window for large documents so beginning & conclusion/latest rows are both visible
  const headLen = Math.floor(avail * 0.7);
  const tailLen = Math.floor(avail * 0.25);
  const head = cleanText.slice(0, headLen).trim();
  const tail = cleanText.slice(-tailLen).trim();
  const promptText =
    `${headerBlock}\n[CATATAN PEMOTONGAN: Dokumen besar (${charCount} karakter). Ditampilkan ringkasan bagian awal & akhir yang terstruktur (${chunks.length} chunk diindeks).]\n\n` +
    `--- BAGIAN AWAL ---\n${head}\n\n--- BAGIAN AKHIR ---\n${tail}`;

  return {
    promptText,
    truncated: true,
    wordCount,
    charCount,
    chunks
  };
}

/**
 * Parse and validate an uploaded document buffer for Chat / RAG / AI analysis.
 * @param {Uint8Array} bytes
 * @param {string} filename
 * @param {string} [declaredMime]
 * @param {{ maxPromptChars?: number }} [options]
 */
export async function parseDocumentBuffer(bytes, filename, declaredMime = '', options = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    return { ok: false, errorCode: 'empty_file', errorMessage: 'Dokumen kosong atau gagal dibaca.' };
  }

  const cleanName = String(filename || 'dokumen').trim();
  const ext = cleanName.includes('.') ? cleanName.split('.').pop().toLowerCase() : '';
  const mime = String(declaredMime || '').split(';')[0].trim().toLowerCase();

  if (LEGACY_BINARY_OFFICE_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      errorCode: 'legacy_office_unsupported',
      errorMessage: `Format biner lama .${ext} tidak didukung karena parser biner legacy tidak tersedia. Silakan simpan ulang sebagai .${ext}x atau .pdf.`
    };
  }

  if (!SUPPORTED_DOCUMENT_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      errorCode: 'unsupported_document_format',
      errorMessage: `Format dokumen .${ext || '(tanpa ekstensi)'} tidak didukung.`
    };
  }

  // Magic-byte verification against spoofing
  if (ext === 'pdf') {
    const headLatin = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
    if (!headLatin.includes('%PDF-')) {
      return { ok: false, errorCode: 'invalid_pdf_magic', errorMessage: 'File bukan dokumen PDF yang valid (header %PDF- tidak ditemukan).' };
    }
    if (mime && mime !== 'application/pdf' && mime !== 'application/octet-stream' && !mime.startsWith('application/x-pdf')) {
      return { ok: false, errorCode: 'mime_mismatch', errorMessage: `MIME type (${mime}) tidak cocok dengan file PDF.` };
    }
    const parsedPdf = await parsePdfBuffer(bytes, { maxChars: 120000 });
    if (!parsedPdf.ok) {
      return {
        ok: false,
        errorCode: parsedPdf.errorCode || 'pdf_parse_failed',
        errorMessage: parsedPdf.errorMessage || 'Gagal membaca dokumen PDF.'
      };
    }
    const rawPdfText = parsedPdf.pages?.length
      ? parsedPdf.pages.map((p) => `[Halaman ${p.pageNumber}]\n${p.text}`).join('\n\n')
      : parsedPdf.extractedText || '';
    const alphaCount = (rawPdfText.match(/[A-Za-z0-9]/g) || []).length;
    if (parsedPdf.isScannedOrImageOnly && alphaCount < 25) {
      return {
        ok: false,
        errorCode: 'scanned_pdf_no_ocr',
        errorMessage: parsedPdf.errorMessage || 'Dokumen PDF berupa scan/gambar tanpa teks yang bisa diekstrak.',
        metadata: { ...(parsedPdf.metadata || {}), pageCount: parsedPdf.pageCount, isScannedOrImageOnly: true }
      };
    }
    const structured = buildStructuredDocumentPromptText({
      filename: cleanName,
      ext: 'pdf',
      metadata: { ...(parsedPdf.metadata || {}), pageCount: parsedPdf.pageCount },
      rawText: rawPdfText,
      maxChars: options.maxPromptChars
    });
    return {
      ok: true,
      format: 'pdf',
      mimeType: 'application/pdf',
      metadata: { ...(parsedPdf.metadata || {}), pageCount: parsedPdf.pageCount, charCount: structured.charCount, wordCount: structured.wordCount, truncated: structured.truncated },
      rawText: rawPdfText,
      promptText: structured.promptText,
      chunks: structured.chunks,
      summary: parsedPdf.summary || structured.promptText.slice(0, 320)
    };
  }

  if (ext === 'docx' || ext === 'xlsx' || ext === 'pptx') {
    if (hasOle2Header(bytes)) {
      return {
        ok: false,
        errorCode: 'legacy_ole2_mislabeled',
        errorMessage: `File "${cleanName}" menggunakan format biner Office lama (OLE2) meskipun berekstensi .${ext}. Simpan ulang sebagai .${ext} modern (OOXML).`
      };
    }
    if (!hasZipHeader(bytes)) {
      return {
        ok: false,
        errorCode: 'invalid_office_container',
        errorMessage: `File "${cleanName}" bukan arsip .${ext} (OOXML) yang valid atau file rusak.`
      };
    }
    try {
      const parsed =
        ext === 'docx'
          ? await parseDocxBuffer(bytes)
          : ext === 'xlsx'
            ? await parseXlsxBuffer(bytes)
            : await parsePptxBuffer(bytes);
      const structured = buildStructuredDocumentPromptText({
        filename: cleanName,
        ext,
        metadata: parsed.metadata,
        rawText: parsed.text,
        maxChars: options.maxPromptChars
      });
      const mimeByExt = {
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      };
      return {
        ok: true,
        format: ext,
        mimeType: mimeByExt[ext],
        metadata: { ...parsed.metadata, charCount: structured.charCount, wordCount: structured.wordCount, truncated: structured.truncated },
        rawText: parsed.text,
        promptText: structured.promptText,
        chunks: structured.chunks,
        summary: structured.promptText.slice(0, 320)
      };
    } catch (err) {
      return {
        ok: false,
        errorCode: `${ext}_parse_failed`,
        errorMessage: err?.message || `Gagal mengekstrak dokumen .${ext}.`
      };
    }
  }

  // Plain text / Markdown / CSV
  if (looksLikeBinaryText(bytes)) {
    return {
      ok: false,
      errorCode: 'binary_disguised_as_text',
      errorMessage: `File "${cleanName}" tampak berisi data biner dan bukan dokumen teks .${ext} yang valid.`
    };
  }

  const decodedText = decodeTextBytesWithBom(bytes);
  if (!decodedText.trim()) {
    return {
      ok: false,
      errorCode: 'empty_text_document',
      errorMessage: `Dokumen "${cleanName}" tidak berisi teks.`
    };
  }

  if (ext === 'csv') {
    const csvParsed = parseCsvText(decodedText);
    const structured = buildStructuredDocumentPromptText({
      filename: cleanName,
      ext: 'csv',
      metadata: csvParsed.metadata,
      rawText: csvParsed.text,
      maxChars: options.maxPromptChars
    });
    return {
      ok: true,
      format: 'csv',
      mimeType: 'text/csv',
      metadata: { ...csvParsed.metadata, charCount: structured.charCount, wordCount: structured.wordCount, truncated: structured.truncated },
      rawText: csvParsed.text,
      promptText: structured.promptText,
      chunks: structured.chunks,
      summary: structured.promptText.slice(0, 320)
    };
  }

  const normalizedExt = ext === 'markdown' ? 'md' : ext;
  const headings = normalizedExt === 'md'
    ? decodedText.split('\n').filter((l) => /^#{1,4}\s+/.test(l.trim())).slice(0, 20).map((l) => l.trim())
    : [];
  const docMeta = {
    lineCount: decodedText.split('\n').length,
    ...(headings.length ? { headings } : {})
  };
  const structured = buildStructuredDocumentPromptText({
    filename: cleanName,
    ext: normalizedExt,
    metadata: docMeta,
    rawText: decodedText,
    maxChars: options.maxPromptChars
  });
  return {
    ok: true,
    format: normalizedExt,
    mimeType: normalizedExt === 'md' ? 'text/markdown' : 'text/plain',
    metadata: { ...docMeta, charCount: structured.charCount, wordCount: structured.wordCount, truncated: structured.truncated },
    rawText: decodedText,
    promptText: structured.promptText,
    chunks: structured.chunks,
    summary: structured.promptText.slice(0, 320)
  };
}
