// Website Reader & Structured Content Extraction Engine
// Runs safely in Cloudflare Workers & Node.js without executing page JavaScript.

import { extractDomainFromUrl, sanitizeUntrustedWebText } from './workspace-shared.js';
import { safeFetchPublicUrl, validatePublicFetchUrl, runWithConcurrency } from './security-net.js';

const PAGE_READ_CACHE = new Map();
const PAGE_READ_CACHE_MAX = 80;
const PAGE_READ_CACHE_TTL_MS = 5 * 60 * 1000;

export function clearWebsiteReaderCache() {
  PAGE_READ_CACHE.clear();
}

const HTML_ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '...',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  bull: '•',
  middot: '·',
  copy: '©',
  reg: '®'
};

/**
 * Decode common named and numeric HTML entities cleanly.
 * @param {string} input
 * @returns {string}
 */
export function decodeHtmlEntities(input) {
  return String(input || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, code) => {
    const lower = String(code).toLowerCase();
    if (lower.startsWith('#x')) {
      const cp = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    }
    if (lower.startsWith('#')) {
      const cp = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    }
    return HTML_ENTITY_MAP[lower] || full;
  });
}

function stripTagsPlain(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function getAttrValue(tagHtml, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = String(tagHtml || '').match(re);
  if (!m) return '';
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '').trim();
}

/**
 * Extract metadata (`title`, `description`, `author`, `publishedAt`, `canonicalUrl`) from HTML head & JSON-LD.
 * @param {string} html
 * @param {string} pageUrl
 */
function extractHtmlMetadata(html, pageUrl) {
  const headSlice = html.slice(0, 120000);
  const titleMatch = headSlice.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle = titleMatch ? stripTagsPlain(titleMatch[1]) : '';

  const metaTags = headSlice.match(/<meta\b[^>]*>/gi) || [];
  let ogTitle = '';
  let description = '';
  let author = '';
  let publishedAt = '';

  for (const tag of metaTags) {
    const name = (getAttrValue(tag, 'name') || getAttrValue(tag, 'property') || getAttrValue(tag, 'itemprop')).toLowerCase();
    const content = getAttrValue(tag, 'content');
    if (!name || !content) continue;
    if ((name === 'og:title' || name === 'twitter:title') && !ogTitle) ogTitle = content;
    if ((name === 'description' || name === 'og:description' || name === 'twitter:description') && !description) {
      description = content;
    }
    if ((name === 'author' || name === 'article:author') && !author) author = content;
    if (
      (name === 'article:published_time' ||
        name === 'datepublished' ||
        name === 'pubdate' ||
        name === 'publishdate' ||
        name === 'dc.date.issued' ||
        name === 'og:updated_time' ||
        name === 'article:modified_time') &&
      !publishedAt
    ) {
      publishedAt = content;
    }
  }

  if (!publishedAt) {
    const timeMatch = html.match(/<time\b[^>]*datetime\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    if (timeMatch) publishedAt = (timeMatch[1] || timeMatch[2] || '').trim();
  }

  if (!publishedAt || !author) {
    const ldScripts = html.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
    for (const sc of ldScripts.slice(0, 4)) {
      const jsonBody = sc.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '').trim();
      if (!jsonBody || jsonBody.length > 50000) continue;
      if (!publishedAt) {
        const dp = jsonBody.match(/"datePublished"\s*:\s*"([^"]{4,40})"/i);
        if (dp) publishedAt = dp[1].trim();
      }
      if (!author) {
        const au = jsonBody.match(/"author"\s*:\s*(?:\{[^}]*"name"\s*:\s*"([^"]{2,80})"|"([^"]{2,80})")/i);
        if (au) author = (au[1] || au[2] || '').trim();
      }
    }
  }

  let canonicalUrl = '';
  const linkTags = headSlice.match(/<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*>/gi) || [];
  if (linkTags.length > 0) {
    const href = getAttrValue(linkTags[0], 'href');
    if (href) {
      const check = validatePublicFetchUrl(href, { baseUrl: pageUrl });
      if (check.ok) canonicalUrl = check.url;
    }
  }

  return {
    title: sanitizeUntrustedWebText(rawTitle || ogTitle || '', 180),
    description: sanitizeUntrustedWebText(description, 360),
    author: sanitizeUntrustedWebText(author, 80),
    publishedAt: sanitizeUntrustedWebText(publishedAt, 40),
    canonicalUrl
  };
}

/**
 * Extract headings (`h1`..`h3`) and meaningful links (`importantLinks`) from HTML body.
 * @param {string} html
 * @param {string} finalUrl
 */
function extractHeadingsAndLinks(html, finalUrl) {
  const headings = [];
  const headingRe = /<(h[1-3])\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let hm;
  while ((hm = headingRe.exec(html)) !== null && headings.length < 30) {
    const text = sanitizeUntrustedWebText(stripTagsPlain(hm[2]), 160);
    if (text && text.length >= 2) {
      headings.push({ level: hm[1].toLowerCase(), text });
    }
  }

  const baseHost = extractDomainFromUrl(finalUrl);
  const links = [];
  const seenLinkUrls = new Set();
  const anchorRe = /<a\b([^>]*?)href\s*=\s*(?:"([^"]*)"|'([^']*)')([^>]*)>([\s\S]*?)<\/a>/gi;
  let am;
  while ((am = anchorRe.exec(html)) !== null && links.length < 80) {
    const rawHref = String(am[2] ?? am[3] ?? '').trim();
    if (!rawHref || rawHref.startsWith('#') || /^(?:javascript|mailto|tel|data):/i.test(rawHref)) continue;
    const valid = validatePublicFetchUrl(rawHref, { baseUrl: finalUrl });
    if (!valid.ok || valid.url === finalUrl || seenLinkUrls.has(valid.url)) continue;

    const anchorText = sanitizeUntrustedWebText(stripTagsPlain(am[5]), 120);
    if (!anchorText || anchorText.length < 2) continue;

    const linkDomain = extractDomainFromUrl(valid.url);
    const isInternal = Boolean(baseHost && (linkDomain === baseHost || linkDomain.endsWith(`.${baseHost}`)));
    let importance = isInternal ? 0.35 : 0.2;
    if (/\/(?:docs?|documentation|guide|manual|api|reference|readme|changelog|release|wiki|spec)/i.test(valid.url)) {
      importance += 0.45;
    }
    if (/\b(docs|documentation|readme|changelog|release|source|github|gitlab|pdf|download|official)\b/i.test(anchorText)) {
      importance += 0.35;
    }
    if (/\/(?:login|signup|register|privacy|terms|cookie|cart|share|intent\/tweet)/i.test(valid.url)) {
      importance -= 0.4;
    }
    if (importance <= 0.1) continue;

    seenLinkUrls.add(valid.url);
    links.push({
      url: valid.url,
      text: anchorText,
      domain: linkDomain,
      isInternal,
      importance: Number(importance.toFixed(2))
    });
  }

  links.sort((a, b) => b.importance - a.importance);
  return { headings, importantLinks: links.slice(0, 20) };
}

/**
 * Extract structured Telegram public profile / channel preview details from t.me or t.me/s HTML.
 * Only parses public HTML metadata/widgets; never fabricates private data.
 *
 * @param {string} html
 * @param {string} finalUrl
 */
function extractTelegramPublicPageDetails(html, finalUrl) {
  const host = extractDomainFromUrl(finalUrl);
  if (host !== 't.me' && host !== 'telegram.me') return null;

  const titleMatch = html.match(/class=["'][^"']*tgme_page_title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) ||
    html.match(/class=["'][^"']*tgme_channel_info_header_title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const extraMatch = html.match(/class=["'][^"']*tgme_page_extra[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) ||
    html.match(/class=["'][^"']*tgme_channel_info_counter[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const descMatch = html.match(/class=["'][^"']*tgme_page_description[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) ||
    html.match(/class=["'][^"']*tgme_channel_info_description[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);

  const postMatches = html.match(/class=["'][^"']*tgme_widget_message_text[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi) || [];
  const posts = postMatches
    .slice(-5)
    .map((block) => sanitizeUntrustedWebText(stripTagsPlain(block), 400))
    .filter(Boolean);

  const pageTitle = titleMatch ? sanitizeUntrustedWebText(stripTagsPlain(titleMatch[1]), 140) : '';
  const extra = extraMatch ? sanitizeUntrustedWebText(stripTagsPlain(extraMatch[1]), 80) : '';
  const bio = descMatch ? sanitizeUntrustedWebText(stripTagsPlain(descMatch[1]), 400) : '';

  const exists = Boolean(pageTitle || bio || posts.length > 0);
  const isUnclaimedOrMissing = /If you have\s+Telegram,\s+you can contact\s+@/i.test(html) && !pageTitle && !bio && posts.length === 0;

  return {
    isTelegramPage: true,
    exists: exists && !isUnclaimedOrMissing,
    pageTitle,
    extra,
    bio,
    posts
  };
}

/**
 * Convert HTML into readable structured plain text while discarding scripts, nav, ads, and boilerplate.
 * @param {string} rawHtml
 * @returns {string}
 */
export function extractMainTextFromHtml(rawHtml) {
  let html = String(rawHtml || '');
  if (!html) return '';

  // Remove non-content / dangerous blocks first
  html = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|canvas|iframe|object|embed)\b[\s\S]*?<\/\1>/gi, ' ');

  // Prefer <article> or <main> when it holds substantial body content
  const mainMatch =
    html.match(/<article\b[^>]*>([\s\S]{300,}?)<\/article>/i) ||
    html.match(/<main\b[^>]*>([\s\S]{300,}?)<\/main>/i);
  if (mainMatch && mainMatch[1]) {
    html = mainMatch[1];
  } else {
    const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch && bodyMatch[1]) html = bodyMatch[1];
  }

  // Strip navigation chrome, footers, sidebars, and cookie banners
  html = html
    .replace(/<(nav|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<div\b[^>]*(?:id|class)\s*=\s*["'][^"']*(?:cookie|consent|advert|promo|sidebar|navbar|breadcrumb)[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, ' ');

  // Preserve readable structural breaks
  html = html
    .replace(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, tag, inner) => `\n\n## ${stripTagsPlain(inner)}\n`)
    .replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (_, row) => {
      const cells = [];
      const cellRe = /<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi;
      let cm;
      while ((cm = cellRe.exec(row)) !== null) {
        const val = stripTagsPlain(cm[1]);
        if (val) cells.push(val);
      }
      return cells.length > 0 ? `\n| ${cells.join(' | ')} |` : '\n';
    })
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(?:br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|section|blockquote|pre|h[1-6]|ul|ol|table)>/gi, '\n');

  const text = decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return sanitizeUntrustedWebText(text, 16000);
}

/**
 * Fetch and read a public website page safely.
 * Detects PDF responses cleanly so caller can hand off bytes to the PDF Reader without re-fetching.
 *
 * @param {string} rawUrl
 * @param {Object} [options]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxBytes]
 * @param {number} [options.maxTextChars]
 * @param {AbortSignal | null} [options.signal]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {boolean} [options.bypassCache]
 */
export async function readWebPage(rawUrl, options = {}) {
  const validation = validatePublicFetchUrl(rawUrl);
  if (!validation.ok) {
    return {
      ok: false,
      url: String(rawUrl || ''),
      finalUrl: '',
      domain: extractDomainFromUrl(rawUrl),
      title: '',
      description: '',
      author: '',
      publishedAt: '',
      canonicalUrl: '',
      headings: [],
      importantLinks: [],
      mainText: '',
      wordCount: 0,
      contentType: '',
      isPdf: false,
      pdfBytes: null,
      truncated: false,
      errorCode: 'ssrf_blocked',
      errorMessage: validation.reason
    };
  }

  const maxTextChars = Math.min(20000, Math.max(800, Number(options.maxTextChars) || 9000));
  const cacheKey = `${validation.url}:${maxTextChars}`;
  if (!options.bypassCache) {
    const cached = PAGE_READ_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.createdAt <= PAGE_READ_CACHE_TTL_MS) {
      return { ...cached.value, cached: true };
    }
  }

  const fetchRes = await safeFetchPublicUrl(validation.url, {
    timeoutMs: options.timeoutMs || 7500,
    maxBytes: options.maxBytes || 1500 * 1024,
    signal: options.signal,
    fetchImpl: options.fetchImpl
  });

  if (!fetchRes.ok) {
    let mappedErrorCode = fetchRes.errorCode || 'fetch_error';
    if (fetchRes.statusCode === 401 || fetchRes.statusCode === 403 || fetchRes.statusCode === 451) {
      mappedErrorCode = 'access_restricted';
    } else if (fetchRes.statusCode === 429) {
      mappedErrorCode = 'rate_limited';
    } else if (fetchRes.statusCode === 404 || fetchRes.statusCode === 410 || fetchRes.errorCode === 'fetch_error') {
      mappedErrorCode = 'source_unavailable';
    }
    return {
      ok: false,
      url: validation.url,
      finalUrl: fetchRes.finalUrl || validation.url,
      domain: extractDomainFromUrl(fetchRes.finalUrl || validation.url),
      statusCode: fetchRes.statusCode || 0,
      title: '',
      description: '',
      author: '',
      publishedAt: '',
      canonicalUrl: '',
      headings: [],
      importantLinks: [],
      mainText: '',
      wordCount: 0,
      contentType: fetchRes.contentType || '',
      isPdf: false,
      pdfBytes: null,
      metadataOnly: false,
      telegramDetails: null,
      truncated: false,
      errorCode: mappedErrorCode,
      errorMessage: fetchRes.errorMessage
    };
  }

  const finalUrl = fetchRes.finalUrl || validation.url;
  const domain = extractDomainFromUrl(finalUrl);
  const ct = String(fetchRes.contentType || '').toLowerCase();
  const magicHead = new TextDecoder('latin1').decode(fetchRes.bytes.slice(0, 8));
  const isPdf = ct.includes('application/pdf') || magicHead.startsWith('%PDF-') || /\.pdf(?:[?#]|$)/i.test(finalUrl);

  if (isPdf) {
    return {
      ok: true,
      url: validation.url,
      finalUrl,
      domain,
      statusCode: fetchRes.statusCode || 200,
      title: '',
      description: '',
      author: '',
      publishedAt: '',
      canonicalUrl: '',
      headings: [],
      importantLinks: [],
      mainText: '',
      wordCount: 0,
      contentType: ct || 'application/pdf',
      isPdf: true,
      pdfBytes: fetchRes.bytes,
      metadataOnly: false,
      telegramDetails: null,
      truncated: fetchRes.truncated,
      errorCode: '',
      errorMessage: ''
    };
  }

  const rawText = new TextDecoder('utf-8', { fatal: false }).decode(fetchRes.bytes);

  let title = '';
  let description = '';
  let author = '';
  let publishedAt = '';
  let canonicalUrl = '';
  let headings = [];
  let importantLinks = [];
  let mainText = '';
  let metadataOnly = false;
  let telegramDetails = null;
  let antiBotChallenge = false;

  if (ct.includes('application/json') || (rawText.trim().startsWith('{') && !ct.includes('html'))) {
    try {
      const parsed = JSON.parse(rawText);
      mainText = sanitizeUntrustedWebText(JSON.stringify(parsed, null, 2), maxTextChars);
      title = sanitizeUntrustedWebText(parsed?.title || parsed?.name || domain, 160);
    } catch {
      mainText = sanitizeUntrustedWebText(rawText, maxTextChars);
    }
  } else if (ct.includes('text/plain') || ct.includes('text/markdown') || /\.(?:md|txt|csv|log)$/i.test(finalUrl)) {
    mainText = sanitizeUntrustedWebText(rawText, maxTextChars);
    const mdHeading = mainText.match(/^#\s+(.+)$/m);
    title = mdHeading ? sanitizeUntrustedWebText(mdHeading[1], 160) : domain;
  } else {
    const meta = extractHtmlMetadata(rawText, finalUrl);
    const nav = extractHeadingsAndLinks(rawText, finalUrl);
    telegramDetails = extractTelegramPublicPageDetails(rawText, finalUrl);
    title = (telegramDetails?.pageTitle || meta.title || domain);
    description = telegramDetails?.bio || meta.description;
    author = meta.author;
    publishedAt = meta.publishedAt;
    canonicalUrl = meta.canonicalUrl;
    headings = nav.headings;
    importantLinks = nav.importantLinks;
    mainText = extractMainTextFromHtml(rawText).slice(0, maxTextChars).trim();

    if (telegramDetails?.isTelegramPage) {
      if (!telegramDetails.exists) {
        return {
          ok: false,
          url: validation.url,
          finalUrl,
          domain,
          statusCode: 404,
          title: title || domain,
          description: '',
          author: '',
          publishedAt: '',
          canonicalUrl,
          headings: [],
          importantLinks: [],
          mainText: '',
          wordCount: 0,
          contentType: ct || 'text/html',
          isPdf: false,
          pdfBytes: null,
          metadataOnly: false,
          telegramDetails,
          truncated: false,
          errorCode: 'source_unavailable',
          errorMessage: 'Halaman publik Telegram tidak memiliki profil, channel, atau postingan publik yang tersedia.',
          cached: false
        };
      }
      const tgParts = [
        telegramDetails.pageTitle ? `Telegram: ${telegramDetails.pageTitle}` : '',
        telegramDetails.extra ? `Info: ${telegramDetails.extra}` : '',
        telegramDetails.bio ? `Deskripsi: ${telegramDetails.bio}` : '',
        ...(telegramDetails.posts.length > 0 ? ['Postingan publik terbaru:', ...telegramDetails.posts.map((p) => `- ${p}`)] : [])
      ].filter(Boolean);
      const tgCombined = tgParts.join('\n').slice(0, maxTextChars).trim();
      if (tgCombined.length > mainText.length) {
        mainText = tgCombined;
      }
    }

    // Metadata-only fallback when JS-rendered, Telegram profile-only (no posts), or minimal HTML still exposes valid metadata
    antiBotChallenge = /(?:cf-browser-verification|Just a moment\.\.\.|Enable JavaScript and cookies to continue|Attention Required! \| Cloudflare)/i.test(rawText) && !description;
    const isTelegramProfileWithoutPosts = Boolean(telegramDetails?.isTelegramPage && telegramDetails.posts.length === 0);
    if (isTelegramProfileWithoutPosts || ((!mainText || mainText.length < 40) && (description || (meta.title && !antiBotChallenge)))) {
      metadataOnly = true;
      const metaSummaryParts = [
        meta.title ? `Judul: ${meta.title}` : '',
        description ? `Deskripsi Metadata: ${description}` : '',
        author ? `Penulis: ${author}` : ''
      ].filter(Boolean);
      if (metaSummaryParts.length > 0 && (!mainText || mainText.length < metaSummaryParts.join(' | ').length)) {
        mainText = metaSummaryParts.join('\n').slice(0, maxTextChars);
      }
    }
  }

  const wordCount = mainText ? mainText.split(/\s+/).filter(Boolean).length : 0;
  const hasUsefulContent = Boolean(mainText || description);
  const pageResult = {
    ok: hasUsefulContent && !antiBotChallenge,
    url: validation.url,
    finalUrl,
    domain,
    statusCode: fetchRes.statusCode || 200,
    title: title || domain || finalUrl,
    description,
    author,
    publishedAt,
    canonicalUrl,
    headings,
    importantLinks,
    mainText,
    wordCount,
    contentType: ct || 'text/html',
    isPdf: false,
    pdfBytes: null,
    metadataOnly,
    contentDepth: !hasUsefulContent ? 'empty' : (metadataOnly || wordCount < 25 ? 'metadata_only' : 'page_text'),
    telegramDetails,
    truncated: fetchRes.truncated || mainText.length >= maxTextChars,
    errorCode: antiBotChallenge ? 'access_restricted' : (!hasUsefulContent ? 'empty_content' : ''),
    errorMessage: antiBotChallenge
      ? 'Halaman dibatasi oleh proteksi bot/verifikasi akses browser.'
      : (!hasUsefulContent ? 'Konten teks halaman kosong atau membutuhkan JavaScript client-side penuh.' : ''),
    cached: false
  };

  if (pageResult.ok) {
    if (PAGE_READ_CACHE.size >= PAGE_READ_CACHE_MAX) {
      const oldestKey = PAGE_READ_CACHE.keys().next().value;
      if (oldestKey) PAGE_READ_CACHE.delete(oldestKey);
    }
    PAGE_READ_CACHE.set(cacheKey, { createdAt: Date.now(), value: pageResult });
  }

  return pageResult;
}

/**
 * Find matching passages inside a read webpage for targeted Find-in-Page queries.
 * @param {Awaited<ReturnType<typeof readWebPage>>} pageResult
 * @param {string | string[]} queryOrTerms
 * @param {number} [maxPassages]
 */
export function findInPageContent(pageResult, queryOrTerms, maxPassages = 4) {
  const text = String(pageResult?.mainText || '');
  if (!text) return [];

  const terms = (Array.isArray(queryOrTerms) ? queryOrTerms : String(queryOrTerms || '').split(/\s+/))
    .map((t) => String(t || '').trim().toLowerCase())
    .filter((t) => t.length >= 3);

  if (terms.length === 0) return [];

  const paragraphs = text
    .split(/\n{1,2}/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 20);

  const scored = [];
  for (const para of paragraphs) {
    const lower = para.toLowerCase();
    let hits = 0;
    for (const term of terms) {
      if (lower.includes(term)) hits += 1;
    }
    if (hits > 0) {
      scored.push({
        hits,
        excerpt: sanitizeUntrustedWebText(para, 420)
      });
    }
  }

  scored.sort((a, b) => b.hits - a.hits);
  return scored.slice(0, Math.max(1, maxPassages));
}

/**
 * Select high-signal internal links from a page for selective link navigation.
 * @param {Awaited<ReturnType<typeof readWebPage>>} pageResult
 * @param {string[]} [targetKeywords]
 * @param {number} [maxLinks]
 */
export function selectImportantInternalLinks(pageResult, targetKeywords = [], maxLinks = 2) {
  const links = Array.isArray(pageResult?.importantLinks) ? pageResult.importantLinks : [];
  if (links.length === 0) return [];
  const kws = (Array.isArray(targetKeywords) ? targetKeywords : [])
    .map((k) => String(k || '').toLowerCase().trim())
    .filter((k) => k.length >= 3);

  const scored = links
    .filter((l) => l && l.isInternal && l.url)
    .map((l) => {
      let score = Number(l.importance || 0);
      const hay = `${l.text} ${l.url}`.toLowerCase();
      for (const kw of kws) {
        if (hay.includes(kw)) score += 0.4;
      }
      return { ...l, selectionScore: score };
    })
    .sort((a, b) => b.selectionScore - a.selectionScore);

  return scored.slice(0, Math.max(1, maxLinks));
}

/**
 * Read multiple public pages concurrently with a strict concurrency cap.
 * @param {string[]} urls
 * @param {Object} [options]
 */
export async function readMultipleWebPages(urls, options = {}) {
  const uniqueUrls = [];
  const seen = new Set();
  for (const raw of Array.isArray(urls) ? urls : []) {
    const v = validatePublicFetchUrl(raw);
    if (v.ok && !seen.has(v.url)) {
      seen.add(v.url);
      uniqueUrls.push(v.url);
    }
  }

  const limit = Math.min(6, Math.max(1, Number(options.maxPages) || 4));
  const targetUrls = uniqueUrls.slice(0, limit);
  const concurrency = Math.min(3, Math.max(1, Number(options.concurrency) || 2));

  const results = await runWithConcurrency(
    targetUrls,
    concurrency,
    (u) => readWebPage(u, options),
    options.signal || null
  );
  return results.filter(Boolean);
}

/**
 * Compare two or more read websites across titles, headings, publication dates, key facts, and differences.
 * @param {Array<Awaited<ReturnType<typeof readWebPage>>>} pages
 * @param {string[]} [focusTerms]
 */
export function compareWebPages(pages, focusTerms = []) {
  const validPages = (Array.isArray(pages) ? pages : []).filter((p) => p && p.ok && !p.isPdf);
  if (validPages.length < 2) {
    return {
      comparable: false,
      pageCount: validPages.length,
      summary: 'Minimal 2 halaman website yang berhasil dibaca diperlukan untuk perbandingan langsung.',
      entries: [],
      sharedTopics: [],
      differences: []
    };
  }

  const focus = (Array.isArray(focusTerms) ? focusTerms : [])
    .map((t) => String(t || '').toLowerCase().trim())
    .filter((t) => t.length >= 3);

  const topicSets = [];
  const entries = validPages.map((p) => {
    const headingText = (p.headings || []).map((h) => h.text).slice(0, 6);
    const words = new Set(
      `${p.title} ${p.mainText}`
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4)
    );
    topicSets.push(words);

    const matchingPassages = focus.length > 0 ? findInPageContent(p, focus, 2).map((m) => m.excerpt) : [];
    const numbers = Array.from(new Set(String(p.mainText || '').match(/\b\d+(?:[.,]\d+)?(?:\s*%|\s*(?:ms|s|kb|mb|gb|usd|idr|rp))?\b/gi) || [])).slice(0, 8);

    return {
      url: p.finalUrl || p.url,
      domain: p.domain,
      title: p.title,
      publishedAt: p.publishedAt || '',
      wordCount: p.wordCount,
      topHeadings: headingText,
      extractedMetrics: numbers,
      relevantPassages: matchingPassages,
      excerpt: sanitizeUntrustedWebText(p.mainText, 550)
    };
  });

  // Compute shared high-signal terms across pages
  const sharedTopics = [];
  if (topicSets.length >= 2) {
    for (const w of topicSets[0]) {
      if (topicSets.slice(1).every((set) => set.has(w))) {
        sharedTopics.push(w);
        if (sharedTopics.length >= 12) break;
      }
    }
  }

  const differences = [];
  const domains = entries.map((e) => e.domain);
  const dates = entries.map((e) => e.publishedAt).filter(Boolean);
  if (dates.length >= 2 && new Set(dates).size > 1) {
    differences.push(`Perbedaan tanggal publikasi terdeteksi (${entries.map((e) => `${e.domain}: ${e.publishedAt || 'tidak tercantum'}`).join(' vs ')}).`);
  }
  for (const e of entries) {
    if (e.topHeadings.length > 0) {
      differences.push(`Fokus struktur ${e.domain}: ${e.topHeadings.slice(0, 3).join(' · ')}`);
    }
  }

  return {
    comparable: true,
    pageCount: validPages.length,
    summary: `Membandingkan ${validPages.length} halaman (${domains.join(' vs ')}).`,
    entries,
    sharedTopics,
    differences
  };
}
