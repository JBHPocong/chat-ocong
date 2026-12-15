import { getRuntimeDateTimeContext } from './runtime-time.js';

const PRIVATE_OR_LOCAL_HOST_RE = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|.*\.(?:local|internal|localhost))$/i;

function sanitizeWebSourceUrl(rawUrl) {
  try {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed || trimmed.length > 2048) return '';
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    if (u.username || u.password) return '';
    const hostname = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
    if (!hostname || PRIVATE_OR_LOCAL_HOST_RE.test(hostname)) return '';
    return u.toString();
  } catch {
    return '';
  }
}

function extractDomainFromUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    return String(u.hostname || '').toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function sanitizeUntrustedWebText(text, maxLen = 1800) {
  const cleaned = String(text || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\[\/?UNTRUSTED_WEB_SEARCH_RESULTS\]/gi, '[web-data]')
    .replace(/\[\/?STATUS_GOOGLE_SEARCH_GROUNDING[^\]]*\]/gi, '[web-status]')
    .replace(/\[\/?STATUS_WEB_SEARCH[^\]]*\]/gi, '[web-status]')
    .replace(/```+/g, "'''")
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen).trimEnd()}...` : cleaned;
}

export const DEFAULT_MIN_RELEVANCE = 0.45;
export const DEFAULT_MAX_SEARCH_QUERIES = 3;

const CONVERSATIONAL_STOPWORDS = new Set([
  // Indonesian
  'apa', 'apakah', 'siapa', 'siapakah', 'dimana', 'di', 'mana', 'dimanakah',
  'kapan', 'kenapa', 'mengapa', 'bagaimana', 'gimana', 'berapa', 'mana',
  'cari', 'cariin', 'carikan', 'carilah', 'nyari', 'nyariin', 'temukan', 'telusuri', 'lihat', 'liat', 'cek', 'cekkan',
  'tolong', 'tolongin', 'coba', 'jelaskan', 'jelasin', 'terangkan', 'terangin', 'sebutkan', 'sebutin', 'berikan', 'kasih', 'kasihin', 'tau', 'tahu', 'beritahu', 'ceritakan', 'ceritain', 'infoin', 'informasiin',
  'bantu', 'bantuin', 'bikin', 'bikinin', 'buatkan', 'buatin', 'ajarin', 'ajarkan',
  'tentukan', 'nilai', 'evaluasi', 'periksa', 'cekidot', 'bandingkan', 'banding', 'rangkum', 'ringkas', 'ulang', 'ulangi',
  'info', 'informasi', 'informasinya', 'berita', 'kabar', 'perkembangan', 'perkembangannya', 'teknis', 'technical', 'detail', 'lengkap', 'tentang', 'mengenai', 'soal',
  'internet', 'web', 'online', 'google', 'website', 'situs', 'url', 'halaman',
  'dari', 'untuk', 'buat', 'pada', 'dalam', 'dengan', 'sama', 'ke', 'oleh', 'hal', 'sesuatu',
  'ini', 'itu', 'tersebut', 'tadi', 'adalah', 'merupakan', 'ialah', 'yaitu',
  'masih', 'sudah', 'udah', 'belum', 'bisa', 'dapat', 'akan', 'mau', 'ingin', 'lagi',
  'aktual', 'relevan', 'valid', 'berlaku', 'kadaluarsa', 'kedaluwarsa', 'lama', 'baru',
  'hari', 'kemarin', 'besok', 'lusa', 'minggu', 'pekan', 'bulan', 'tahun', 'sekarang', 'saat', 'waktu', 'tanggal',
  'konsep', 'cara', 'kerja', 'perbedaan', 'contoh', 'contohnya', 'ngoding', 'coding', 'skrip', 'script',
  'username', 'user', 'pengguna', 'handle', 'profil', 'profile', 'nama', 'milik', 'punya', 'berdasarkan', 'based',
  'halo', 'hai', 'hello', 'hi', 'hey', 'pagi', 'siang', 'sore', 'malam', 'selamat',
  'sibuk', 'gak', 'nggak', 'enggak', 'ga', 'yaa', 'thanks', 'makasih', 'terima', 'kasih', 'ok', 'oke', 'sip', 'mantap', 'siap',
  'yang', 'yg', 'dan', 'atau', 'serta', 'juga', 'pun', 'nya',
  'dong', 'nih', 'sih', 'kah', 'lah', 'ya', 'yah', 'min', 'bro', 'cuy', 'bang', 'cong', 'deh', 'bgt', 'banget',
  'ocong', 'gw', 'gue', 'aku', 'saya', 'lu', 'lo', 'kamu', 'anda', 'kita', 'kami', 'ku',
  'emang', 'memang', 'katanya', 'bener', 'beneran', 'betul', 'btl', 'kok', 'punya', 'beda', 'berbeda', 'bedanya',
  'berubah', 'sebelumnya', 'ada', 'sudah', 'udah', 'sdh', 'udh', 'keluar', 'mendapat', 'dapat',
  // English
  'what', 'whats', "what's", 'who', 'whos', "who's", 'where', 'when', 'why', 'how', 'which',
  'find', 'search', 'lookup', 'look', 'check', 'tell', 'show', 'explain', 'give', 'discover',
  'help', 'build', 'create', 'make', 'write', 'code', 'example', 'examples', 'sample', 'concept', 'works', 'working', 'difference',
  'determine', 'evaluate', 'verify', 'whether', 'still', 'valid', 'actual', 'fresh', 'outdated',
  'news', 'headline', 'headlines', 'breaking', 'today', 'yesterday', 'tomorrow', 'week', 'month', 'year', 'now', 'date',
  'about', 'regarding', 'for', 'from', 'with', 'into', 'onto', 'upon', 'around',
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'of', 'to', 'by', 'and', 'or', 'as', 'if', 'this', 'that', 'these', 'those',
  'please', 'me', 'my', 'your', 'mine', 'different', 'changed', 'can', 'could', 'would', 'should', 'do', 'does', 'did'
]);

const PLATFORM_GENERIC_WORDS = new Set([
  'telegram', 'github', 'gitlab', 'bitbucket', 'codeberg', 'sourceforge',
  'discord', 'reddit', 'xda', 'youtube', 'twitter', 'x', 'facebook', 'instagram', 'tiktok',
  'channel', 'kanal', 'grup', 'group', 'chat', 'akun', 'account', 'bot', 'forum'
]);

const ROLE_OR_INTENT_GENERIC_WORDS = new Set([
  'developer', 'developers', 'dev', 'pengembang', 'pembuat', 'creator', 'author',
  'maintainer', 'maintainers', 'pemilik', 'owner', 'founder', 'pendiri',
  'admin', 'contributor', 'contributors', 'kontributor', 'pencipta', 'penulis',
  'spek', 'spesifikasi', 'spec', 'specs', 'specification', 'specifications',
  'versi', 'version', 'versions', 'terbaru', 'terbarunya', 'terkini', 'latest', 'newest', 'recent', 'current',
  'update', 'updates', 'updated', 'rilis', 'rilisnya', 'release', 'releases', 'released', 'dirilis', 'changelog', 'changelogs', 'perubahan', 'perubahannya',
  'download', 'unduh', 'link', 'repo', 'repository', 'repositories', 'repositori',
  'source', 'code', 'kode', 'sumber', 'sumbernya', 'referensi', 'referensinya', 'tautan', 'dokumentasi', 'docs', 'documentation', 'panduan', 'guide',
  'resmi', 'official', 'aktif', 'dikembangkan', 'maintained', 'status', 'layanan', 'service', 'beberapa',
  'benchmark', 'benchmarks', 'leaderboard', 'leaderboards', 'skor', 'score', 'eval', 'evaluasi'
]);

const TECH_GENERIC_CONTEXT_WORDS = new Set([
  'kernel', 'rom', 'os', 'firmware', 'aplikasi', 'app', 'apps', 'software', 'program',
  'sistem', 'system', 'proyek', 'project', 'projects', 'library', 'framework', 'package',
  'tool', 'tools', 'plugin', 'modul', 'module', 'model', 'fitur', 'android', 'linux', 'xiaomi', 'device', 'perangkat',
  'teknologi', 'technology', 'ekonomi', 'economy', 'politik', 'olahraga', 'sports',
  'bisnis', 'business', 'keuangan', 'finance', 'nasional', 'internasional'
]);

const PROJECT_COMPOUND_NOUNS = new Set([
  'kernel', 'rom', 'os', 'firmware', 'bot', 'cli', 'sdk', 'api', 'app', 'apps',
  'framework', 'library', 'tool', 'tools', 'project', 'proyek', 'workers'
]);

const DEVICE_BRAND_ONLY_WORDS = new Set([
  'xiaomi', 'redmi', 'poco', 'pixel', 'oneplus', 'samsung', 'realme', 'huawei',
  'oppo', 'vivo', 'asus', 'android', 'linux'
]);

const DEVICE_BRAND_OR_MODEL_WORDS = new Set([
  ...DEVICE_BRAND_ONLY_WORDS,
  'mi', 'a1', 'tissot', 'sprout',
  'pro', 'max', 'ultra', 'plus', 'mini', 'lite', 'note', 'se', '5g', '4g'
]);

const ALL_GENERIC_NON_ENTITY_WORDS = new Set([
  ...CONVERSATIONAL_STOPWORDS,
  ...PLATFORM_GENERIC_WORDS,
  ...ROLE_OR_INTENT_GENERIC_WORDS,
  ...TECH_GENERIC_CONTEXT_WORDS
]);

const TELEGRAM_RESERVED_PATHS = new Set([
  's', 'share', 'addstickers', 'addtheme', 'proxy', 'socks', 'joinchat', 'iv', 'c', 'botapi', 'blog', 'faq', 'tos'
]);

/**
 * Inspect a search result URL and metadata to recognize Telegram channels, groups, bots, and profiles
 * strictly from actual retrieved results without fabricating handles or links.
 *
 * @param {string} rawUrl
 * @param {string} [title]
 * @param {string} [snippet]
 * @param {string} [rawText]
 */
export function parseTelegramSourceInfo(rawUrl, title = '', snippet = '', rawText = '') {
  const urlStr = String(rawUrl || '').trim();
  const combinedText = `${title || ''} ${snippet || ''} ${rawText || ''}`;

  let username = '';
  let isPublicChannelPreview = false;
  let isTelegramUrl = false;

  const tgUrlMatch = urlStr.match(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\/(s\/)?([A-Za-z0-9_]{3,40})(?:\/(\d+))?/i);
  if (tgUrlMatch && tgUrlMatch[2]) {
    const candidate = tgUrlMatch[2];
    if (!TELEGRAM_RESERVED_PATHS.has(candidate.toLowerCase())) {
      isTelegramUrl = true;
      username = candidate;
      isPublicChannelPreview = Boolean(tgUrlMatch[1]);
    }
  } else if (/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i.test(urlStr)) {
    isTelegramUrl = true;
  }

  let mentionedHandle = '';
  const handleMatch = combinedText.match(/@([A-Za-z0-9_]{3,40})/);
  if (handleMatch && handleMatch[1]) {
    mentionedHandle = handleMatch[1];
  }

  const effectiveHandle = username || mentionedHandle;
  const canonicalTelegramUrl = username
    ? (isPublicChannelPreview ? `https://t.me/s/${username}` : `https://t.me/${username}`)
    : '';

  if (!isTelegramUrl && !mentionedHandle) {
    return {
      isTelegramSource: false,
      username: '',
      handle: '',
      canonicalTelegramUrl: '',
      isPublicChannelPreview: false,
      telegramType: ''
    };
  }

  let telegramType = 'channel_or_profile';
  if (isPublicChannelPreview || /\b(?:telegram\s+channel|channel\s+telegram|kanal\s+telegram|subscribers)\b/i.test(combinedText)) {
    telegramType = 'channel';
  } else if (/\b(?:telegram\s+group|grup\s+telegram|group\s+chat|komunitas|members)\b/i.test(combinedText)) {
    telegramType = 'group';
  } else if ((effectiveHandle && /bot$/i.test(effectiveHandle)) || /\btelegram\s+bot\b/i.test(combinedText)) {
    telegramType = 'bot';
  } else if (effectiveHandle && /\b(?:developer|dev|maintainer|author|creator|founder|akun|profile|personal)\b/i.test(combinedText)) {
    telegramType = 'account';
  } else if (mentionedHandle && !isTelegramUrl) {
    telegramType = 'account';
  }

  return {
    isTelegramSource: isTelegramUrl,
    username: username || mentionedHandle || '',
    handle: effectiveHandle ? `@${effectiveHandle}` : '',
    canonicalTelegramUrl,
    isPublicChannelPreview,
    telegramType
  };
}

const CODE_HOST_DOMAINS = new Set([
  'github.com',
  'gist.github.com',
  'gitlab.com',
  'codeberg.org',
  'bitbucket.org',
  'sourceforge.net',
  'npmjs.com',
  'pypi.org',
  'crates.io'
]);

const REFERENCE_OR_DOCS_DOMAINS = new Set([
  'wikipedia.org',
  'en.wikipedia.org',
  'id.wikipedia.org',
  'developer.mozilla.org',
  'developers.cloudflare.com',
  'ai.google.dev',
  'platform.openai.com',
  'nodejs.org',
  'react.dev',
  'typescriptlang.org',
  'php.net',
  'www.php.net',
  'kernel.org',
  'docs.kernel.org',
  'python.org',
  'docs.python.org',
  'go.dev',
  'doc.rust-lang.org',
  'learn.microsoft.com',
  'docs.github.com',
  'stackoverflow.com',
  'geeksforgeeks.org',
  'cppreference.com',
  'telegram.org',
  'core.telegram.org',
  'play.google.com',
  'apps.apple.com',
  'xdaforums.com',
  'forum.xda-developers.com'
]);

const SPAM_OR_OFFTOPIC_RE = /\b(jual\s+akun|beli\s+akun|buy\s+telegram\s+account|account\s+for\s+sale|hack\s+akun|phishing|penipuan|scam|scammer|kaspersky|slot\s+gacor|judi\s+online|apk\s+mod|crack\s+serial|keygen)\b/i;

/**
 * Normalize text for entity matching (collapse separators like -, _, . and spaces).
 * @param {string} text
 * @returns {string}
 */
export function normalizeMatchText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/https?:\/\//g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Compact alphanumeric normalization so "MayatSilicon", "mayat-silicon", "mayat silicon"
 * can be compared reliably without matching unrelated partial substrings like "silicon" alone.
 * @param {string} text
 * @returns {string}
 */
function compactAlphaNum(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Split camelCase / PascalCase / underscore / hyphen identifiers into human space-separated tokens.
 * Example: "MayatSilicon" -> "Mayat Silicon", "mayat_silicon-kernel" -> "mayat silicon kernel".
 * @param {string} identifier
 * @returns {string}
 */
export function splitCompoundIdentifier(identifier) {
  const raw = String(identifier || '').replace(/^@/, '').trim();
  if (!raw) return '';
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Check if haystack matches entity phrase cleanly on word boundaries (or compact phrase match for multi-part identifiers).
 * @param {string} haystackRaw
 * @param {string} entityRaw
 * @returns {boolean}
 */
export function matchesEntityPhrase(haystackRaw, entityRaw) {
  const hayNorm = normalizeMatchText(haystackRaw);
  const entNorm = normalizeMatchText(entityRaw);
  if (!hayNorm || !entNorm) return false;

  const paddedHay = ` ${hayNorm} `;
  if (paddedHay.includes(` ${entNorm} `)) {
    return true;
  }

  // Handle joined vs separated compound words e.g. "MayatSilicon" vs "Mayat Silicon" or "mayat-silicon"
  const entCompact = compactAlphaNum(entityRaw);
  if (entCompact.length >= 6) {
    const tokens = hayNorm.split(' ');
    for (let i = 0; i < tokens.length; i += 1) {
      if (tokens[i] === entCompact) return true;
      if (i + 1 < tokens.length && `${tokens[i]}${tokens[i + 1]}` === entCompact) return true;
      if (i + 2 < tokens.length && `${tokens[i]}${tokens[i + 1]}${tokens[i + 2]}` === entCompact) return true;
    }
  }

  return false;
}

/**
 * @param {string} rawUrl
 * @returns {string}
 */
export function normalizeUrlForDedup(rawUrl) {
  const safe = sanitizeWebSourceUrl(rawUrl);
  if (!safe) return '';
  try {
    const u = new URL(safe);
    u.hash = '';
    const hostname = u.hostname.toLowerCase().replace(/^www\./, '');
    let pathname = u.pathname || '/';
    if (pathname.length > 1) pathname = pathname.replace(/\/+$/, '');
    // Strip common & Google/SerpApi tracking params for cross-provider URL deduplication
    const trackingParams = [
      'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
      'fbclid', 'gclid', 'srsltid', 'ved', 'usg', 'ei', 'sa', 'oq', 'gs_lcrp', 'sclient'
    ];
    for (const key of trackingParams) {
      u.searchParams.delete(key);
    }
    const qs = u.searchParams.toString();
    return `${u.protocol}//${hostname}${pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return safe;
  }
}

/**
 * Extract structured entity, platform, context, and intent metadata from a raw user query/prompt.
 * Works generically across any project, repository, developer, platform, or topic.
 *
 * @param {string} rawInput
 * @param {Object} [options]
 * @param {string} [options.intentReason]
 * @param {string[]} [options.detectedUrls]
 * @returns {{
 *   rawQuery: string,
 *   intentType: string,
 *   specificEntities: string[],
 *   compoundEntities: string[],
 *   primaryEntities: string[],
 *   handles: string[],
 *   repoSlugs: string[],
 *   platformHints: string[],
 *   contextHints: string[],
 *   roleHints: string[],
 *   genericKeywords: string[],
 *   hasDistinguishingEntity: boolean,
 *   targetIsPlatformEntity: boolean,
 *   asksAboutSecurityOrScam: boolean,
 *   explicitSiteFilters: string[]
 * }}
 */
export function analyzeWebSearchRequest(rawInput, options = {}) {
  const rawQuery = String(rawInput || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);

  const lower = rawQuery.toLowerCase();
  const intentReason = String(options?.intentReason || '').trim();
  const contextTopic = String(options?.contextTopic || '').trim();
  const detectedUrls = Array.isArray(options?.detectedUrls) ? options.detectedUrls : [];
  const runtimeDateTime = getRuntimeDateTimeContext(options?.now, options?.timeZone);

  const OPTIONAL_CONVERSATIONAL_REASONS = new Set([
    'casual_chat',
    'simple_math',
    'conversation_followup',
    'self_identity',
    'runtime_datetime_query',
    'local_rag_or_project_only'
  ]);

  // 1. Classify intent type & temporal scope
  let intentType = 'general_search';
  const hasDeveloperIntent = /\b(developer|dev|pengembang|pembuat|creator|author|maintainer|pemilik|owner|founder|pendiri|admin|kontributor|contributor|pencipta|penulis|who\s+(?:created|made|maintains|develops)|siapa\s+(?:yang\s+(?:buat|bikin|kembang(?:in|kan)|pegang|urus)))\b/i.test(lower);
  const hasRepoIntent = /\b(repo(?:sitory|sitories|sitori)?|source\s+code|kode\s+sumber|github|gitlab|bitbucket|codeberg|sourceforge)\b/i.test(lower);
  const hasVersionIntent = /\b(versi\s+(?:[a-z0-9._-]+\s+)?(?:terbaru|terkini|paling\s+baru|saat\s+ini|latest|\d+(?:\.\d+)*)|versi\s+terbaru(?:nya)?|latest\s+(?:[a-z0-9._-]+\s+)?version|newest\s+version|rilis\s+(?:[a-z0-9._-]+\s+)?(?:baru|terbaru)|release(?:\s+notes)?|changelog|perubahan(?:nya)?|apa\s+(?:yang\s+)?berubah|dari\s+versi\s+sebelumnya|update(?:\s+(?:baru|terbaru))?|v\d+\.\d+)\b/i.test(lower);
  const hasDocsIntent = /\b(dokumentasi(?:\s+resmi)?|official\s+docs?|documentation|panduan\s+resmi|where\s+is|di\s*mana|dimana)\b/i.test(lower);
  const hasStatusIntent = /\b(masih\s+aktif|aktif\s+dikembangkan|masih\s+dikembangkan|masih\s+maintained|masih\s+di-?update|masih\s+berlaku|discontinued|deprecated|archived)\b/i.test(lower);
  const hasIdentityQuestion = /^(?:siapa(?:kah)?|who(?:'s|\s+is|\s+are))\b/i.test(lower);
  const hasDefinitionQuestion = /^(?:apa(?:kah)?\s+(?:itu|pengertian|yang\s+dimaksud\s+dengan)|what\s+is|what\s+are)\b/i.test(lower);
  const hasNewsOrCurrentFactIntent = /\b(berita(?:\s+(?:terbaru|terkini|hari\s+ini|minggu\s+ini|bulan\s+ini|tahun\s+ini))?|kabar(?:\s+(?:terbaru|terkini))?|news|headlines?|breaking|berapa\s+harga|harga\s+(?:sekarang|terbaru|hari\s+ini|saat\s+ini)|kurs\s+|cuaca\s+|jadwal\s+|siapa\s+(?:juara|pemenang|presiden|ceo)|status\s+(?:layanan|server|api|sistem|jaringan)[\s\S]{0,40}(?:sekarang|saat\s+ini|hari\s+ini|down)|informasi\s+(?:terbaru|terkini)|benchmark(?:s|nya)?|leaderboard(?:s)?|aktual)\b/i.test(lower);
  const hasCodingOrTechDocsIntent = /\b(bantu(?:in)?\s+(?:gw|aku|saya|gue|kita)?\s*(?:bikin|buat)|bikin(?:in)?\s+kode|buat(?:kan)?\s+kode|kode\s+\w+|coding|ngoding|script|skrip|tutorial|implement(?:asi)?|best\s+practices?|php|javascript|typescript|python|golang|rust|java|kotlin|swift|sql|html|css|react|vue|nextjs|node\.?js|express|laravel|tailwind|password_hash|oauth|jwt)\b/i.test(lower);
  const hasConceptualTechIntent = (
    /\b(konsep|cara\s+kerja|arsitektur|architecture|overview|perbedaan|difference\s+between|\bvs\b|recursion|rekursi|closure|hoisting|polymorphism|inheritance|algorithm|algoritma)\b/i.test(lower) ||
    /\b(?:jelaskan|explain)\s+(?:konsep|cara\s+kerja|arsitektur|overview|perbedaan)\b/i.test(lower) ||
    /^(?:apa(?:kah)?\s+itu|what\s+is)\s+(?:a\s+)?(?:(?:linux\s+)?kernel|linux|ram|cpu|gpu|html|css|javascript|closure|recursion)\b/i.test(lower)
  ) && intentReason !== 'entity_definition_lookup' && intentReason !== 'entity_or_platform_lookup';
  const isUsernameLookup = /\b(username|user\s+name|pengguna|handle|profil(?:e)?)\b/i.test(lower) || /(?:^|\s)@[A-Za-z0-9_]{3,40}\b/.test(rawQuery);
  const hasSpecIntent = /\b(spek|spesifikasi|spec(?:s|ifications?)?)\b/i.test(lower);
  const isOptionalConversationalIntent = OPTIONAL_CONVERSATIONAL_REASONS.has(intentReason) && detectedUrls.length === 0;

  let temporalScope = 'none';
  if (/\b(hari\s+ini|today)\b/i.test(lower)) temporalScope = 'today';
  else if (/\b(kemarin|yesterday)\b/i.test(lower)) temporalScope = 'yesterday';
  else if (/\b(minggu\s+ini|pekan\s+ini|this\s+week)\b/i.test(lower)) temporalScope = 'this_week';
  else if (/\b(bulan\s+ini|this\s+month)\b/i.test(lower)) temporalScope = 'this_month';
  else if (/\b(tahun\s+ini|this\s+year)\b/i.test(lower)) temporalScope = 'this_year';
  else if (/\b(terbaru|terkini|saat\s+ini|sekarang|latest|newest|recent|current|aktual)\b/i.test(lower)) temporalScope = 'latest';

  if (isOptionalConversationalIntent) {
    intentType = 'casual_or_non_external';
  } else if (hasRepoIntent && !hasDeveloperIntent && !hasVersionIntent) {
    intentType = 'repository_lookup';
  } else if (hasDeveloperIntent) {
    intentType = 'developer_attribution';
  } else if (hasVersionIntent) {
    intentType = 'version_or_release';
  } else if (hasNewsOrCurrentFactIntent) {
    intentType = 'current_news_or_fact';
  } else if (hasDocsIntent) {
    intentType = 'docs_or_location';
  } else if (hasStatusIntent) {
    intentType = 'project_status';
  } else if (hasIdentityQuestion || intentReason === 'entity_or_developer_lookup') {
    intentType = 'entity_identity';
  } else if (hasCodingOrTechDocsIntent && !hasDefinitionQuestion && !/\bperbedaan\b/i.test(lower)) {
    intentType = 'coding_or_docs';
  } else if (hasConceptualTechIntent && !/\b(telegram|github|gitlab|whatsapp|discord)\b/i.test(lower)) {
    intentType = 'conceptual_tech';
  } else if (hasDefinitionQuestion || intentReason === 'entity_definition_lookup') {
    intentType = 'general_entity_definition';
  } else if (hasCodingOrTechDocsIntent) {
    intentType = 'coding_or_docs';
  }

  // 2. Extract explicit special patterns: quoted phrases, known host paths (github.com/owner/repo, t.me/user), owner/repo slugs, @handles, site: filters
  const quotedPhrases = [];
  const quoteRe = /"([^"]{2,80})"/g;
  let qm;
  while ((qm = quoteRe.exec(rawQuery)) !== null) {
    const val = qm[1].trim();
    if (val && !quotedPhrases.includes(val)) quotedPhrases.push(val);
  }

  const repoSlugs = [];
  const handles = [];
  const explicitSiteFilters = [];
  const bareUrlEntities = [];

  const knownHostPathRe = /(?:https?:\/\/)?(?:www\.)?(github\.com|gitlab\.com|bitbucket\.org|t\.me|telegram\.me)\/(s\/)?([A-Za-z0-9_.-]{2,45})(?:\/([A-Za-z0-9_.-]{1,65}))?/gi;
  let hostMatch;
  let queryWithoutKnownHostPaths = rawQuery;
  while ((hostMatch = knownHostPathRe.exec(rawQuery)) !== null) {
    const fullMatched = hostMatch[0];
    const host = String(hostMatch[1] || '').toLowerCase();
    const isTgPreview = Boolean(hostMatch[2]);
    const seg1 = String(hostMatch[3] || '').trim();
    const seg2 = String(hostMatch[4] || '').trim();
    queryWithoutKnownHostPaths = queryWithoutKnownHostPaths.replace(fullMatched, ' ');

    if (host === 't.me' || host === 'telegram.me') {
      if (!explicitSiteFilters.includes('site:t.me')) explicitSiteFilters.push('site:t.me');
      if (seg1 && !TELEGRAM_RESERVED_PATHS.has(seg1.toLowerCase())) {
        const h = `@${seg1}`;
        if (!handles.includes(h)) handles.push(h);
        if (!isTgPreview && !bareUrlEntities.includes(seg1)) bareUrlEntities.push(seg1);
      }
    } else {
      const sf = `site:${host}`;
      if (!explicitSiteFilters.includes(sf)) explicitSiteFilters.push(sf);
      if (seg1 && seg2) {
        const slug = `${seg1}/${seg2}`;
        if (!repoSlugs.includes(slug)) repoSlugs.push(slug);
      } else if (seg1) {
        if (!bareUrlEntities.includes(seg1)) bareUrlEntities.push(seg1);
      }
    }
  }

  const slugMatches = queryWithoutKnownHostPaths.replace(/https?:\/\/\S+/gi, ' ').match(/\b[A-Za-z0-9_.-]{2,40}\/[A-Za-z0-9_.-]{2,60}\b/g) || [];
  for (const slug of slugMatches) {
    if (!repoSlugs.includes(slug)) repoSlugs.push(slug);
  }

  const handleMatches = rawQuery.match(/@[A-Za-z0-9_]{3,40}/g) || [];
  for (const h of handleMatches) {
    if (!handles.includes(h)) handles.push(h);
  }

  const siteMatches = rawQuery.match(/\bsite:[A-Za-z0-9_./-]+\b/gi) || [];
  for (const sm of siteMatches) {
    if (!explicitSiteFilters.includes(sm)) explicitSiteFilters.push(sm);
  }
  for (const u of detectedUrls) {
    const dom = extractDomainFromUrl(u);
    if (dom) {
      const f = `site:${dom}`;
      if (!explicitSiteFilters.includes(f)) explicitSiteFilters.push(f);
    }
  }

  // 3. Tokenize preserving original casing to find specific entities & compound project phrases
  const cleanedForTokens = queryWithoutKnownHostPaths
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bsite:[A-Za-z0-9_./-]+\b/gi, ' ')
    .replace(/"[^"]*"/g, ' ')
    .replace(/[^\p{L}\p{N}_./@-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const rawTokens = cleanedForTokens
    ? cleanedForTokens
        .split(' ')
        .map((t) => t.replace(/^[._-]+|[._-]+$/g, '').trim())
        .filter(Boolean)
    : [];
  const specificEntities = [];
  const compoundEntities = [];
  const platformHints = [];
  const contextHints = [];
  const roleHints = [];
  const devicePhrases = [];

  const pushUnique = (arr, val) => {
    const clean = String(val || '').trim();
    if (!clean) return;
    if (!arr.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      arr.push(clean);
    }
  };

  // Detect standard device/model phrases (e.g. "Xiaomi Mi A1", "Redmi Note 7") before entity extraction
  const knownDeviceRe = /\b(?:Xiaomi\s+Mi\s+[A-Za-z0-9]+|Redmi\s+(?:Note\s+)?[A-Za-z0-9]+(?:\s+[A-Za-z0-9]+)?|Poco\s+[A-Za-z0-9]+(?:\s+[A-Za-z0-9]+)?|Pixel\s+\d+(?:\s+[A-Za-z]+)?|OnePlus\s+[A-Za-z0-9]+)\b/gi;
  let dm;
  while ((dm = knownDeviceRe.exec(rawQuery)) !== null) {
    const devPhrase = dm[0].trim();
    pushUnique(devicePhrases, devPhrase);
    pushUnique(contextHints, devPhrase.toLowerCase());
  }
  const devicePhraseTokenSet = new Set(
    devicePhrases.flatMap((dp) => dp.toLowerCase().split(/\s+/).filter(Boolean))
  );

  for (const qp of quotedPhrases) {
    pushUnique(specificEntities, qp);
    if (qp.includes(' ')) pushUnique(compoundEntities, qp);
  }
  for (const slug of repoSlugs) {
    pushUnique(specificEntities, slug);
  }
  for (const bu of bareUrlEntities) {
    pushUnique(specificEntities, bu);
  }
  for (const h of handles) {
    pushUnique(specificEntities, h);
  }

  // Walk tokens and form multi-word compound phrases cleanly (e.g., "MayatSilicon Kernel", "Cloudflare Workers"),
  // without swallowing device phrases like "Xiaomi Mi A1" into broken entity fragments.
  for (let i = 0; i < rawTokens.length; i += 1) {
    const tok = rawTokens[i];
    if (tok.startsWith('@') || tok.includes('/')) continue;
    const tokLower = tok.toLowerCase();

    if (PLATFORM_GENERIC_WORDS.has(tokLower)) {
      pushUnique(platformHints, tok);
      continue;
    }
    if (ROLE_OR_INTENT_GENERIC_WORDS.has(tokLower)) {
      pushUnique(roleHints, tokLower);
      continue;
    }
    if (TECH_GENERIC_CONTEXT_WORDS.has(tokLower)) {
      pushUnique(contextHints, tokLower);
      continue;
    }
    if (CONVERSATIONAL_STOPWORDS.has(tokLower)) {
      continue;
    }
    if (tok.length < 2) continue;

    // Avoid promoting short model tokens inside known device phrases (e.g. "Mi", "A1" inside "Xiaomi Mi A1")
    // when another distinguishing entity exists or will exist in the prompt.
    if (devicePhraseTokenSet.has(tokLower) && DEVICE_BRAND_OR_MODEL_WORDS.has(tokLower)) {
      pushUnique(contextHints, tokLower);
      continue;
    }

    // This token is a specific (non-stopword, non-generic) entity candidate!
    pushUnique(specificEntities, tok);

    // Check if consecutive specific tokens or following project noun form a compound phrase
    const nextTok = rawTokens[i + 1];
    if (nextTok) {
      const nextLower = nextTok.toLowerCase();
      if (
        !CONVERSATIONAL_STOPWORDS.has(nextLower) &&
        !PLATFORM_GENERIC_WORDS.has(nextLower) &&
        !ROLE_OR_INTENT_GENERIC_WORDS.has(nextLower) &&
        !devicePhraseTokenSet.has(nextLower) &&
        !DEVICE_BRAND_ONLY_WORDS.has(nextLower)
      ) {
        const phraseTokens = [tok];
        let j = i + 1;
        while (j < rawTokens.length && phraseTokens.length < 4) {
          const cand = rawTokens[j];
          const candLower = cand.toLowerCase();
          if (
            CONVERSATIONAL_STOPWORDS.has(candLower) ||
            PLATFORM_GENERIC_WORDS.has(candLower) ||
            ROLE_OR_INTENT_GENERIC_WORDS.has(candLower) ||
            DEVICE_BRAND_ONLY_WORDS.has(candLower) ||
            devicePhraseTokenSet.has(candLower)
          ) {
            break;
          }
          if (PROJECT_COMPOUND_NOUNS.has(candLower) || !TECH_GENERIC_CONTEXT_WORDS.has(candLower)) {
            phraseTokens.push(cand);
            j += 1;
            if (PROJECT_COMPOUND_NOUNS.has(candLower) || TECH_GENERIC_CONTEXT_WORDS.has(candLower)) {
              const maybeVersion = rawTokens[j];
              if (maybeVersion && /^v?\d+(?:\.\d+)+(?:-[A-Za-z0-9._-]+)?$/i.test(maybeVersion)) {
                phraseTokens.push(maybeVersion);
                j += 1;
              }
              break;
            }
          } else {
            break;
          }
        }
        if (phraseTokens.length >= 2) {
          const compound = phraseTokens.join(' ');
          pushUnique(compoundEntities, compound);
          for (let k = 1; k < phraseTokens.length; k += 1) {
            const pt = phraseTokens[k];
            const ptLower = pt.toLowerCase();
            if (TECH_GENERIC_CONTEXT_WORDS.has(ptLower)) {
              pushUnique(contextHints, ptLower);
            } else if (!ALL_GENERIC_NON_ENTITY_WORDS.has(ptLower) && pt.length >= 2) {
              pushUnique(specificEntities, pt);
            }
          }
          i = j - 1;
        }
      }
    }
  }

  // If the user ONLY asked about a device phrase with no other specific project entity (e.g. "Xiaomi Mi A1 specs")
  if (specificEntities.length === 0 && devicePhrases.length > 0) {
    pushUnique(specificEntities, devicePhrases[0]);
    pushUnique(compoundEntities, devicePhrases[0]);
  }

  // Distinguish: does the query name a distinguishing specific entity (like MayatSilicon),
  // or is the query purely targeting a well-known platform/tech entity itself (like "Apa itu Telegram?")?
  const hasDistinguishingEntity = specificEntities.length > 0;
  let targetIsPlatformEntity = false;
  let primaryEntities = [...specificEntities];

  if (!hasDistinguishingEntity) {
    if (platformHints.length > 0) {
      targetIsPlatformEntity = true;
      primaryEntities = [...platformHints];
    } else if (contextHints.length > 0) {
      primaryEntities = [...contextHints];
    }
  }

  const genericKeywords = Array.from(
    new Set([...platformHints.map((p) => p.toLowerCase()), ...contextHints, ...roleHints])
  );

  const asksAboutSecurityOrScam = /\b(scam|penipuan|phishing|hack|keamanan|security|kaspersky|malware|virus)\b/i.test(lower);
  const optionalContextOnly = isOptionalConversationalIntent;
  const recommendedMaxQueries = optionalContextOnly
    ? 1
    : (intentType === 'coding_or_docs' || intentType === 'conceptual_tech' || intentType === 'general_entity_definition')
      ? 2
      : 4;

  return {
    rawQuery,
    intentType,
    intentReason,
    contextTopic,
    isUsernameLookup,
    hasSpecIntent,
    optionalContextOnly,
    recommendedMaxQueries,
    temporalScope,
    runtimeDateTime,
    specificEntities,
    compoundEntities,
    primaryEntities,
    handles,
    repoSlugs,
    platformHints,
    contextHints,
    devicePhrases,
    roleHints,
    genericKeywords,
    hasDistinguishingEntity,
    targetIsPlatformEntity,
    asksAboutSecurityOrScam,
    explicitSiteFilters
  };
}

/**
 * Quote an entity cleanly for web search if it is specific or multi-word.
 * @param {string} entity
 * @returns {string}
 */
function quoteEntity(entity) {
  const clean = String(entity || '').replace(/"/g, '').trim();
  if (!clean) return '';
  if (/^site:/i.test(clean) || /^@[A-Za-z0-9_]+$/.test(clean)) return clean;
  return `"${clean}"`;
}

/**
 * Build initial clean, high-precision search query without conversational noise.
 * Returns a concise single primary query (additional selective queries happen in refinement).
 *
 * @param {ReturnType<typeof analyzeWebSearchRequest>} analysis
 * @returns {string}
 */
export function buildPrimarySearchQuery(analysis) {
  if (!analysis || !analysis.rawQuery) return '';
  const dt = analysis.runtimeDateTime || getRuntimeDateTimeContext();
  const temporalTag =
    analysis.temporalScope === 'today'
      ? `${dt.currentDayNumber} ${dt.currentMonthName} ${dt.currentYear}`
      : analysis.temporalScope === 'yesterday'
        ? dt.yesterdayDate
        : (analysis.temporalScope === 'this_week' || analysis.temporalScope === 'this_month' || analysis.temporalScope === 'latest')
          ? `${dt.currentMonthName} ${dt.currentYear}`
          : analysis.temporalScope === 'this_year'
            ? dt.currentYear
            : '';

  // If explicit site filter came from URLs in prompt without extra entity text
  if (analysis.explicitSiteFilters.length > 0 && analysis.primaryEntities.length === 0) {
    return analysis.explicitSiteFilters[0];
  }

  const topCompound = analysis.compoundEntities[0] || '';
  const topSpecific = analysis.specificEntities[0] || '';
  const mainEntity = topCompound || topSpecific;

  // Case: Always-On casual, greeting, math, self-identity, runtime-clock, or local-RAG-only prompt
  // Generate a clean, non-raw contextual query without sending conversational greetings verbatim.
  if (analysis.optionalContextOnly || analysis.intentType === 'casual_or_non_external') {
    if (analysis.intentReason === 'runtime_datetime_query') {
      return `waktu indonesia barat hari ini ${dt.currentYear}`.trim();
    }
    if (analysis.intentReason === 'simple_math') {
      const expr = analysis.rawQuery
        .replace(/^(?:berapa(?:\s+hasil(?:\s+dari)?)?|hitung(?:kan)?|what\s+is)\s+/i, '')
        .replace(/[?!.]+$/g, '')
        .trim();
      return expr ? `${expr} calculator`.slice(0, 120) : 'aritmatika kalkulator matematika';
    }
    if (analysis.intentReason === 'local_rag_or_project_only') {
      const comp0 = analysis.compoundEntities[0] || '';
      const compLower = comp0.toLowerCase();
      const extraSpecific = analysis.specificEntities.filter(
        (t) =>
          !/^(?:dokumen|file|pdf|catatan|materi|data|unggah|upload|lampiran|project|proyek)$/i.test(t) &&
          (!compLower || !compLower.split(/\s+/).includes(t.toLowerCase()))
      );
      const localTopics = [
        ...(comp0 && !/^(?:dokumen|file|pdf|catatan|materi|data)/i.test(comp0) ? [comp0] : []),
        ...extraSpecific
      ].slice(0, 4);
      if (localTopics.length > 0) {
        return localTopics.join(' ').trim();
      }
      if (analysis.contextTopic) return analysis.contextTopic;
      return 'dokumentasi analisis proyek perangkat lunak';
    }
    if (analysis.contextTopic) {
      return analysis.contextTopic;
    }
    return 'asisten pemrograman AI developer';
  }

  // Case: well-known platform target itself (e.g. "Apa itu Telegram?")
  if (!analysis.hasDistinguishingEntity && analysis.targetIsPlatformEntity) {
    const plat = analysis.primaryEntities[0] || '';
    if (!plat) return analysis.rawQuery;
    if (analysis.intentType === 'version_or_release') {
      return `${plat} latest version release ${dt.currentYear}`.trim();
    }
    if (analysis.intentType === 'current_news_or_fact') {
      return `${plat} berita terbaru ${temporalTag || dt.currentYear}`.trim();
    }
    if (analysis.intentType === 'docs_or_location') {
      return `${plat} official documentation`;
    }
    if (analysis.intentType === 'developer_attribution') {
      return `${plat} developer founder`;
    }
    // General definition query e.g. "Apa itu Telegram?" -> clean entity query
    return plat;
  }

  // Case: general current news / temporal fact without a specific named entity
  // (e.g. "Cari berita terbaru dan tentukan apakah informasinya masih aktual")
  if (!mainEntity && analysis.intentType === 'current_news_or_fact') {
    const contextTopic = analysis.contextHints[0] ? `${analysis.contextHints[0]} ` : '';
    return `berita terkini ${contextTopic}${temporalTag || `${dt.currentMonthName} ${dt.currentYear}`}`.replace(/\s+/g, ' ').trim();
  }

  if (!mainEntity && analysis.intentType === 'conceptual_tech' && analysis.contextHints.length > 0) {
    const hasKernel = analysis.contextHints.includes('kernel');
    const nonKernelHints = analysis.contextHints.filter((h) => h !== 'kernel');
    if (hasKernel) {
      const prefix = nonKernelHints.length > 0 ? `${nonKernelHints.join(' ')} ` : '';
      return `${prefix}kernel overview architecture`.replace(/\s+/g, ' ').trim();
    }
    return `${analysis.contextHints.join(' ')} architecture overview documentation`.replace(/\s+/g, ' ').trim();
  }

  if (!mainEntity && analysis.intentType === 'coding_or_docs' && analysis.contextHints.length > 0) {
    return `${analysis.contextHints.join(' ')} official documentation`.replace(/\s+/g, ' ').trim();
  }

  if (!mainEntity) {
    // Fallback: strip leading question words while keeping core meaningful words
    const stripped = analysis.rawQuery
      .replace(/^(?:apa(?:kah)?\s+itu|siapa(?:kah)?\s+itu|cari(?:kan)?|temukan|tolong\s+cari(?:kan)?|emang|memang|katanya)\s+/i, '')
      .replace(/[?!.]+$/g, '')
      .trim();
    if (analysis.contextHints.length > 0 && analysis.intentType === 'version_or_release') {
      return `${analysis.contextHints.join(' ')} latest version release ${temporalTag || dt.currentYear}`.replace(/\s+/g, ' ').trim();
    }
    if (temporalTag && !/\b20\d{2}\b/.test(stripped)) {
      return `${stripped} ${temporalTag}`.trim();
    }
    return stripped || analysis.contextTopic || 'asisten pemrograman AI developer';
  }

  const sitePrefix = analysis.explicitSiteFilters[0] ? `${analysis.explicitSiteFilters[0]} ` : '';
  const platformContext = analysis.platformHints[0] ? ` ${analysis.platformHints[0]}` : '';
  // Stage A (Primary Search) intentionally keeps entity terms clean and unquoted for high recall
  // on niche entities (e.g., "MayatSilicon Telegram", "MayatSilicon Xiaomi Mi A1", "MayatSilicon Kernel").
  const cleanMain = String(mainEntity || '').replace(/"/g, '').trim();
  const deviceSuffix = Array.isArray(analysis.devicePhrases) && analysis.devicePhrases.length > 0 &&
    !cleanMain.toLowerCase().includes(analysis.devicePhrases[0].toLowerCase())
    ? ` ${analysis.devicePhrases[0]}`
    : '';
  const specSuffix = analysis.hasSpecIntent ? ' specifications' : '';

  switch (analysis.intentType) {
    case 'repository_lookup': {
      const repoPlatform = analysis.platformHints.find((p) => /github|gitlab|bitbucket|codeberg|sourceforge/i.test(p)) || 'GitHub';
      const cleanNoAt = cleanMain.replace(/^@/, '');
      if (analysis.repoSlugs.length > 0 && cleanMain.includes('/')) {
        return `${sitePrefix}${cleanMain}`.replace(/\s+/g, ' ').trim();
      }
      return `${sitePrefix}${cleanNoAt}${deviceSuffix} ${repoPlatform}`.replace(/\s+/g, ' ').trim();
    }
    case 'version_or_release': {
      return `${sitePrefix}${cleanMain}${deviceSuffix} update release`.replace(/\s+/g, ' ').trim();
    }
    case 'current_news_or_fact': {
      return `${sitePrefix}${cleanMain}${platformContext}${deviceSuffix} ${temporalTag || dt.currentYear}`.replace(/\s+/g, ' ').trim();
    }
    case 'developer_attribution': {
      if (topCompound) {
        return `${sitePrefix}${cleanMain}${platformContext}${deviceSuffix}`.replace(/\s+/g, ' ').trim();
      }
      return `${sitePrefix}${cleanMain}${platformContext}${deviceSuffix} developer`.replace(/\s+/g, ' ').trim();
    }
    case 'docs_or_location': {
      const compWords = new Set(topCompound.toLowerCase().split(/\s+/).filter(Boolean));
      const extraDocsTerms = analysis.specificEntities.filter((e) => !compWords.has(e.toLowerCase())).slice(0, 2);
      const docsTerms = [cleanMain, ...extraDocsTerms].filter(Boolean).join(' ').trim();
      return `${sitePrefix}${docsTerms}${deviceSuffix} official documentation`.replace(/\s+/g, ' ').trim();
    }
    case 'entity_identity': {
      return `${sitePrefix}${cleanMain}${platformContext}${deviceSuffix}${specSuffix}`.replace(/\s+/g, ' ').trim();
    }
    case 'coding_or_docs': {
      const codingTerms = Array.from(new Set([
        ...analysis.specificEntities.slice(0, 3),
        ...analysis.contextHints.slice(0, 2)
      ])).join(' ').trim();
      const authSuffix = /\blogin\b/i.test(codingTerms) && !/\bauth/i.test(codingTerms) ? ' authentication' : '';
      return `${sitePrefix}${codingTerms || cleanMain}${authSuffix} official documentation`.replace(/\s+/g, ' ').trim();
    }
    case 'conceptual_tech': {
      const hasKernel = analysis.contextHints.includes('kernel');
      if (hasKernel) {
        const extraCtx = analysis.specificEntities.slice(0, 2).join(' ').trim() || cleanMain;
        return `${sitePrefix}${extraCtx} kernel overview architecture`.replace(/\s+/g, ' ').trim();
      }
      const comp0 = analysis.compoundEntities[0] || '';
      const compWords = new Set(comp0.toLowerCase().split(/\s+/).filter(Boolean));
      const extraSpecific = analysis.specificEntities
        .filter((t) => !compWords.has(t.toLowerCase()))
        .slice(0, 4);
      const extraHints = analysis.contextHints
        .filter((h) => !compWords.has(h.toLowerCase()))
        .slice(0, 2);
      const topicTerms = Array.from(new Set([
        ...(comp0 ? [comp0] : []),
        ...extraSpecific,
        ...extraHints
      ])).join(' ').trim();
      if (analysis.specificEntities.length >= 2) {
        return `${sitePrefix}${topicTerms} architecture documentation`.replace(/\s+/g, ' ').trim();
      }
      return `${sitePrefix}${topicTerms || cleanMain} programming concept documentation`.replace(/\s+/g, ' ').trim();
    }
    default: {
      const nonDeviceContext = analysis.contextHints
        .filter((h) => !cleanMain.toLowerCase().includes(h) && !(analysis.devicePhrases || []).some((dp) => dp.toLowerCase().includes(h)))
        .slice(0, 1);
      const extraHint = nonDeviceContext.length > 0 ? ` ${nonDeviceContext[0]}` : '';
      const yearPart = (analysis.temporalScope && analysis.temporalScope !== 'none' && temporalTag) ? ` ${temporalTag}` : '';
      return `${sitePrefix}${cleanMain}${extraHint}${platformContext}${deviceSuffix}${specSuffix}${yearPart}`.replace(/\s+/g, ' ').trim();
    }
  }
}

/**
 * Inspect first-pass search hits to extract newly discovered context:
 * - Telegram channels (t.me/s/<channel>)
 * - GitHub/GitLab repositories (github.com/<owner>/<repo>)
 * - Co-occurring device/project keywords (e.g., Xiaomi Mi A1, tissot)
 *
 * @param {Array<{title?: string, url?: string, domain?: string, snippet?: string, validation?: any}>} sources
 * @param {ReturnType<typeof analyzeWebSearchRequest>} analysis
 */
export function extractDiscoveredContextFromResults(sources, analysis) {
  const telegramChannels = [];
  const githubRepos = [];
  const discoveredKeywords = [];
  const entityTerms = [...analysis.compoundEntities, ...analysis.specificEntities];

  const relevantOnly = (Array.isArray(sources) ? sources : []).filter((src) => {
    if (!src || !src.url) return false;
    if (!analysis.hasDistinguishingEntity) return true;
    const text = `${src.title || ''} ${src.url || ''} ${src.snippet || ''} ${src.rawText || ''}`;
    return entityTerms.some((ent) => matchesEntityPhrase(text, ent));
  });

  for (const src of relevantOnly) {
    const urlStr = String(src.url || '');
    const combinedText = `${src.title || ''} ${src.snippet || ''} ${src.rawText || ''}`;

    // Discover Telegram public preview channels e.g. t.me/s/tissot_sprout or t.me/tissot_sprout
    const tgMatch = urlStr.match(/^https?:\/\/(?:www\.)?t\.me\/(?:s\/)?([A-Za-z0-9_]{4,40})(?:\/\d+)?/i);
    if (tgMatch && tgMatch[1]) {
      const channelName = tgMatch[1];
      if (!telegramChannels.includes(channelName)) {
        telegramChannels.push(channelName);
      }
    }

    // Discover GitHub repos
    const ghMatch = urlStr.match(/^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
    if (ghMatch && ghMatch[1]) {
      if (!githubRepos.includes(ghMatch[1])) {
        githubRepos.push(ghMatch[1]);
      }
    }

    // Discover co-occurring device / codename / title hints (e.g. "Xiaomi Mi A1", "tissot")
    // Look at words in title & snippet that are capitalized or appear inside parentheses e.g. "(Tissot)"
    const parenMatches = combinedText.match(/\(([A-Za-z0-9_-]{3,25})\)/g) || [];
    for (const pm of parenMatches) {
      const inner = pm.slice(1, -1).trim();
      if (
        inner.length >= 3 &&
        !ALL_GENERIC_NON_ENTITY_WORDS.has(inner.toLowerCase()) &&
        !entityTerms.some((e) => e.toLowerCase() === inner.toLowerCase()) &&
        !discoveredKeywords.some((k) => k.toLowerCase() === inner.toLowerCase())
      ) {
        discoveredKeywords.push(inner);
      }
    }

    // Extract concise proper-noun device/project sequences like "Xiaomi Mi A1" or "Redmi Note 7"
    const devicePhraseMatch = combinedText.match(/\b(?:Xiaomi|Redmi|Poco|Pixel|OnePlus|Samsung|Realme|LineageOS)\s+[A-Za-z0-9]+(?:\s+[A-Za-z0-9]+)?\b/i);
    if (devicePhraseMatch && devicePhraseMatch[0]) {
      const phrase = devicePhraseMatch[0].trim();
      if (!discoveredKeywords.some((k) => k.toLowerCase() === phrase.toLowerCase())) {
        discoveredKeywords.push(phrase);
      }
    }
  }

  return {
    telegramChannels: telegramChannels.slice(0, 2),
    githubRepos: githubRepos.slice(0, 2),
    discoveredKeywords: discoveredKeywords.slice(0, 3)
  };
}

/**
 * Evaluate whether current consolidated results adequately satisfy user intent or require Stage B/C expansion.
 *
 * @param {Array<any>} acceptedSources
 * @param {ReturnType<typeof analyzeWebSearchRequest>} analysis
 */
export function assessSearchPassAdequacy(acceptedSources = [], analysis = null) {
  if (!analysis || analysis.optionalContextOnly || analysis.intentType === 'casual_or_non_external') {
    return { adequate: true, reason: 'optional_context' };
  }
  const accepted = Array.isArray(acceptedSources) ? acceptedSources : [];
  if (accepted.length === 0) {
    return { adequate: false, reason: 'no_relevant_results' };
  }

  const topScore = Number(accepted[0]?.relevanceScore || 0);
  if (
    (!analysis.hasDistinguishingEntity || analysis.intentType === 'coding_or_docs' || analysis.intentType === 'conceptual_tech') &&
    accepted.length >= 2 &&
    topScore >= 0.6
  ) {
    return { adequate: true, reason: 'strong_general_coverage' };
  }

  const hasDevProof = accepted.some((s) => s?.supportingEvidence?.provesDeveloperIdentity);
  const hasCodeRepoHit = accepted.some((s) => s?.supportingEvidence?.evidenceType === 'repository');
  const hasVersionHit = accepted.some((s) => s?.supportingEvidence?.evidenceType === 'release_post' || s?.supportingEvidence?.hasVersionNumber);
  const hasVerifiedPageText = accepted.some((s) => s?.contentDepth === 'page_text' && s?.verificationTier !== 'unverified');

  if (analysis.intentType === 'developer_attribution' && !hasDevProof) {
    return { adequate: false, reason: 'missing_developer_proof' };
  }
  if (analysis.intentType === 'repository_lookup' && !hasCodeRepoHit) {
    return { adequate: false, reason: 'missing_repository' };
  }
  if (analysis.intentType === 'version_or_release' && !hasVersionHit) {
    return { adequate: false, reason: 'missing_release_details' };
  }
  if (analysis.hasDistinguishingEntity && !hasVerifiedPageText && accepted.length < 2) {
    return { adequate: false, reason: 'snippet_only_or_thin_coverage' };
  }
  if (analysis.hasDistinguishingEntity && accepted.length < 2 && topScore < 0.72) {
    return { adequate: false, reason: 'single_moderate_hit' };
  }

  return { adequate: true, reason: 'sufficient_verified_coverage' };
}

/**
 * Generate non-duplicate, bounded Stage B (Query Expansion) and Stage C (Source Discovery)
 * queries based on entity, handles, platform cues, device/project context, and prior results.
 *
 * @param {Object} params
 * @param {ReturnType<typeof analyzeWebSearchRequest>} params.analysis
 * @param {Array<any>} [params.rawSources]
 * @param {Array<any>} [params.acceptedSources]
 * @param {string[]} [params.executedQueries]
 * @param {number} [params.maxTotalQueries]
 * @param {'B' | 'C' | 'all'} [params.stage]
 * @returns {string[]}
 */
export function buildAdaptiveExpansionQueries({
  analysis,
  rawSources = [],
  acceptedSources = [],
  executedQueries = [],
  maxTotalQueries = DEFAULT_MAX_SEARCH_QUERIES,
  stage = 'all'
} = {}) {
  const configuredMax = Math.max(1, Number(maxTotalQueries) || DEFAULT_MAX_SEARCH_QUERIES);
  const hasVerifiedHit = acceptedSources.some(
    (s) => s && (s.verificationTier === 'primary' || s.verificationTier === 'secondary')
  );
  const effectiveMaxQueries = (acceptedSources.length === 0 || !hasVerifiedHit)
    ? configuredMax
    : Number.isFinite(Number(analysis?.recommendedMaxQueries))
      ? Math.min(configuredMax, Math.max(1, Number(analysis.recommendedMaxQueries)))
      : configuredMax;
  const remainingSlots = Math.max(0, effectiveMaxQueries - executedQueries.length);
  if (remainingSlots <= 0) return [];

  // When running Stage B explicitly and 2+ slots remain, reserve at least 1-2 slots for Stage C source discovery.
  const stageSlotCap = stage === 'B' && remainingSlots >= 2
    ? Math.max(1, remainingSlots - (remainingSlots >= 4 ? 2 : 1))
    : remainingSlots;

  if (!analysis || analysis.optionalContextOnly || analysis.intentType === 'casual_or_non_external') {
    return [];
  }

  const adequacy = assessSearchPassAdequacy(acceptedSources, analysis);
  if (adequacy.adequate) {
    return [];
  }

  const dt = analysis.runtimeDateTime || getRuntimeDateTimeContext();
  const executedLower = new Set(executedQueries.map((q) => String(q || '').toLowerCase().trim()));
  const suggestions = [];
  const addSuggestion = (q) => {
    const clean = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 220);
    if (!clean) return;
    if (executedLower.has(clean.toLowerCase())) return;
    if (suggestions.some((s) => s.toLowerCase() === clean.toLowerCase())) return;
    suggestions.push(clean);
  };

  const coreEntity = analysis.specificEntities[0] || analysis.primaryEntities[0] || '';
  const compoundEntity = analysis.compoundEntities[0] || coreEntity;
  if (!coreEntity || analysis.intentType === 'current_news_or_fact') {
    if (analysis.intentType === 'current_news_or_fact' && acceptedSources.length < 2) {
      const seenTopic = new Set();
      const topicTerms = [coreEntity, ...analysis.contextHints.slice(0, 2)]
        .map((t) => String(t || '').trim())
        .filter((t) => {
          if (!t) return false;
          const lowerT = t.toLowerCase();
          if (seenTopic.has(lowerT)) return false;
          seenTopic.add(lowerT);
          return true;
        })
        .join(' ')
        .trim();
      if (topicTerms) {
        addSuggestion(`berita ${topicTerms} terbaru ${dt.currentMonthName} ${dt.currentYear}`);
        addSuggestion(`${topicTerms} news ${dt.currentDate}`);
      } else {
        addSuggestion(`berita terbaru Indonesia ${dt.currentMonthName} ${dt.currentYear}`);
        addSuggestion(`top news ${dt.currentDate}`);
      }
    }
    return suggestions.slice(0, stageSlotCap);
  }

  if (analysis.intentType === 'coding_or_docs') {
    const codingTerms = Array.from(new Set([...analysis.specificEntities.slice(0, 3), ...analysis.contextHints.slice(0, 2)])).join(' ').trim() || coreEntity;
    addSuggestion(`${codingTerms} best practices documentation`);
    return suggestions.slice(0, stageSlotCap);
  }

  if (analysis.intentType === 'conceptual_tech') {
    const hasKernel = analysis.contextHints.includes('kernel');
    if (hasKernel) {
      addSuggestion(`${coreEntity} kernel official documentation`);
    } else {
      const conceptTerms = Array.from(new Set([...analysis.specificEntities.slice(0, 3), ...analysis.contextHints.slice(0, 2)])).join(' ').trim() || coreEntity;
      addSuggestion(`${conceptTerms} official documentation overview`);
    }
    return suggestions.slice(0, stageSlotCap);
  }

  if (analysis.intentType === 'docs_or_location') {
    const docTerms = Array.from(new Set([...analysis.specificEntities.slice(0, 3), ...analysis.contextHints.slice(0, 2)])).join(' ').trim() || coreEntity;
    if (stage === 'B' || stage === 'all') {
      addSuggestion(`${docTerms} documentation`);
      addSuggestion(`${coreEntity} GitHub repository`);
    }
    if (stage === 'C' || stage === 'all') {
      addSuggestion(`site:github.com ${quoteEntity(coreEntity)}`);
      if (analysis.platformHints.some((p) => /telegram/i.test(p))) {
        addSuggestion(`site:t.me ${quoteEntity(coreEntity)}`);
      }
    }
    return suggestions.slice(0, stageSlotCap);
  }

  const cleanNoAt = coreEntity.replace(/^@/, '');
  const quotedCore = quoteEntity(cleanNoAt);
  const quotedCompound = quoteEntity(compoundEntity);
  const discovered = extractDiscoveredContextFromResults(
    acceptedSources.length > 0 ? acceptedSources : rawSources,
    analysis
  );

  const hasTelegramHint = analysis.platformHints.some((p) => /telegram|channel|kanal|grup|bot|akun/i.test(p));
  const hasKernelOrDeviceHint =
    analysis.contextHints.some((c) => /kernel|rom|firmware|xiaomi|android|tissot|mi a1/i.test(c)) ||
    (analysis.devicePhrases && analysis.devicePhrases.length > 0) ||
    discovered.discoveredKeywords.length > 0;
  const hasHandleCandidate = /^[A-Za-z0-9_]{3,35}$/.test(cleanNoAt);
  const hasDevProof = acceptedSources.some((s) => s?.supportingEvidence?.provesDeveloperIdentity);
  const hasCodeRepoHit = acceptedSources.some((s) => s?.supportingEvidence?.evidenceType === 'repository');
  const hasVersionHit = acceptedSources.some((s) => s?.supportingEvidence?.evidenceType === 'release_post' || s?.supportingEvidence?.hasVersionNumber);
  const cleanDevice = analysis.devicePhrases?.[0] || discovered.discoveredKeywords[0] || '';

  const runStageB = stage === 'B' || stage === 'all';
  const runStageC = stage === 'C' || stage === 'all';

  if (runStageB) {
    // Priority 0: Explicit GitHub username / repository slug lookup
    if (analysis.intentType === 'repository_lookup' && (analysis.isUsernameLookup || !cleanNoAt.includes('/')) && hasHandleCandidate) {
      addSuggestion(`github.com/${cleanNoAt}`);
      addSuggestion(`${cleanNoAt} repositories`);
    }

    // Priority 1: Telegram / handle variants when Telegram is hinted
    if (hasTelegramHint) {
      if (analysis.handles.length > 0) {
        addSuggestion(`${analysis.handles[0]}`);
      } else if (hasHandleCandidate) {
        addSuggestion(`@${cleanNoAt}`);
      }
      addSuggestion(`${cleanNoAt} Telegram channel`);
    }

    // Priority 2: Explicit user device/codename enrichment (or zero-hit Stage A) before role fallback
    const userExplicitDevice = Array.isArray(analysis.devicePhrases) && analysis.devicePhrases.length > 0;
    if ((userExplicitDevice || acceptedSources.length === 0) && hasKernelOrDeviceHint && !/tissot/i.test(cleanNoAt) && /xiaomi\s+mi\s+a1/i.test(`${analysis.rawQuery} ${cleanDevice}`)) {
      addSuggestion(`${cleanNoAt} tissot kernel`);
    }

    // Priority 3: Missing primary code repository / developer attribution evidence
    if (!hasCodeRepoHit) {
      addSuggestion(`${cleanNoAt} GitHub`);
    }
    if (!hasDevProof && (analysis.intentType === 'developer_attribution' || analysis.intentType === 'entity_identity')) {
      addSuggestion(`${cleanNoAt} developer`);
    }
    if (!hasTelegramHint && analysis.intentType !== 'repository_lookup') {
      if (analysis.handles.length > 0) {
        addSuggestion(`${analysis.handles[0]}`);
      } else if (hasHandleCandidate && (analysis.intentType === 'developer_attribution' || analysis.intentType === 'entity_identity' || acceptedSources.length === 0)) {
        addSuggestion(`@${cleanNoAt}`);
      }
    }

    // Priority 3.5: Split camelCase/compound entity variant (e.g., "MayatSilicon" -> "Mayat Silicon")
    const splitEntity = splitCompoundIdentifier(cleanNoAt);
    if (splitEntity && splitEntity.includes(' ') && splitEntity.toLowerCase() !== cleanNoAt.toLowerCase()) {
      addSuggestion(hasTelegramHint ? `"${splitEntity}" telegram` : `"${splitEntity}"`);
    }

    // Priority 4: Discovered device / codename context & exact quoted entity fallback
    if (hasKernelOrDeviceHint && !/tissot/i.test(cleanNoAt) && /xiaomi\s+mi\s+a1/i.test(`${analysis.rawQuery} ${cleanDevice}`)) {
      addSuggestion(`${cleanNoAt} tissot kernel`);
    }
    if (cleanDevice && analysis.contextHints.includes('kernel')) {
      addSuggestion(`${cleanNoAt} kernel ${cleanDevice}`);
    } else if (cleanDevice && !analysis.rawQuery.toLowerCase().includes(cleanDevice.toLowerCase())) {
      addSuggestion(`${cleanNoAt} ${cleanDevice}`);
    }
    if (analysis.contextHints.includes('kernel') && analysis.hasDistinguishingEntity) {
      addSuggestion(`${quotedCore} kernel release`);
    }
    if (discovered.discoveredKeywords.length > 0 && !hasVersionHit) {
      addSuggestion(`${quotedCompound} ${discovered.discoveredKeywords.slice(0, 2).join(' ')}`);
    }
    addSuggestion(`${quotedCore}`);
  }

  if (runStageC) {
    // Stage C — Source Discovery on high-signal primary & community hosts (Telegram, GitHub, GitLab, Reddit, forums)
    if (analysis.intentType === 'repository_lookup' && hasHandleCandidate) {
      addSuggestion(`site:github.com/${cleanNoAt}`);
    }
    if (discovered.telegramChannels.length > 0) {
      addSuggestion(`site:t.me/s/${discovered.telegramChannels[0]} ${quotedCore}`);
    } else if (hasTelegramHint || analysis.intentType === 'developer_attribution' || analysis.intentType === 'entity_identity' || acceptedSources.length === 0) {
      addSuggestion(`site:t.me ${quotedCore}`);
      if (hasTelegramHint) {
        addSuggestion(`site:t.me/s ${quotedCore}`);
        addSuggestion(`site:telegram.me ${quotedCore}`);
      }
    }

    if (!hasCodeRepoHit || analysis.intentType === 'repository_lookup' || acceptedSources.length === 0) {
      addSuggestion(`site:github.com ${quotedCore}`);
    }

    if (acceptedSources.length === 0 || !adequacy.adequate) {
      addSuggestion(`site:gitlab.com ${quotedCore}`);
      addSuggestion(`site:reddit.com ${quotedCore}`);
      addSuggestion(`${cleanNoAt} forum OR reddit OR xda`);
    }
  }

  return suggestions.slice(0, stageSlotCap);
}

/**
 * Backwards-compatible wrapper used by existing callers/tests.
 */
export function buildRefinementQueries(
  analysis,
  pass1RawSources = [],
  pass1FilteredSources = [],
  executedQueries = [],
  maxTotalQueries = DEFAULT_MAX_SEARCH_QUERIES
) {
  return buildAdaptiveExpansionQueries({
    analysis,
    rawSources: pass1RawSources,
    acceptedSources: pass1FilteredSources,
    executedQueries,
    maxTotalQueries,
    stage: 'all'
  });
}

/**
 * Evaluate and validate a single normalized search source against query analysis.
 * Scores exact entity match, compound/project context, intent alignment, source quality, and evidence quality,
 * while strictly penalizing generic-keyword-only mismatches (e.g. Kaspersky Telegram scams / Pavel Durov
 * when the user asked about MayatSilicon).
 *
 * @param {{title?: string, domain?: string, url?: string, snippet?: string, publishedAt?: string, provider?: string}} source
 * @param {ReturnType<typeof analyzeWebSearchRequest>} analysis
 * @param {{minRelevance?: number}} [options]
 */
export function scoreAndValidateWebSearchSource(source, analysis, options = {}) {
  const minRelevance = Number.isFinite(Number(options?.minRelevance))
    ? Number(options.minRelevance)
    : DEFAULT_MIN_RELEVANCE;

  const url = sanitizeWebSourceUrl(source?.url || '');
  const title = sanitizeUntrustedWebText(source?.title || '', 180);
  const snippet = sanitizeUntrustedWebText(source?.snippet || '', 380);
  const rawText = sanitizeUntrustedWebText(source?.rawText || source?.text || '', 3000);
  const domain = String(source?.domain || extractDomainFromUrl(url)).toLowerCase().replace(/^www\./, '');
  const isMetadataOnly = source?.contentDepth === 'metadata_only' || Boolean(source?.metadataOnly);
  const hasFullText = !isMetadataOnly && (source?.hasFullText === true || (Boolean(rawText) && source?.contentDepth !== 'index_snippet_only'));
  const contentDepth = isMetadataOnly ? 'metadata_only' : (hasFullText ? 'page_text' : 'index_snippet_only');
  const telegramMeta = parseTelegramSourceInfo(url, title, snippet, rawText);

  if (!url) {
    return {
      relevanceScore: 0,
      credibilityScore: 0,
      valid: false,
      rejectedReason: 'invalid_url',
      verificationTier: 'unverified',
      contentDepth,
      verified: false,
      telegramMeta,
      supportingEvidence: null
    };
  }

  // Conversational greetings, banter, pure math, runtime clock queries, and RAG-only prompts
  // don't need unrelated web citations injected into context or shown in the UI.
  if (analysis.optionalContextOnly && analysis.explicitSiteFilters.length === 0) {
    return {
      relevanceScore: 0.12,
      credibilityScore: 0.1,
      valid: false,
      rejectedReason: 'not_needed_for_conversational_message',
      verificationTier: 'unverified',
      contentDepth,
      verified: false,
      telegramMeta,
      supportingEvidence: {
        matchedEntities: [],
        evidenceType: 'not_required',
        provesDeveloperIdentity: false,
        hasVersionNumber: false,
        summary: 'Pesan tidak memerlukan sitasi web eksternal; hasil disaring agar konteks tetap bersih.'
      }
    };
  }

  const snippetAndBody = rawText ? `${snippet} ${rawText}`.trim() : snippet;
  const combinedText = `${title} ${url} ${snippetAndBody}`;
  const titleAndUrl = `${title} ${url}`;
  const dt = analysis.runtimeDateTime || getRuntimeDateTimeContext();

  // 1. Exact entity, handle/username, & compound entity matching
  const matchedEntities = [];
  let entityScore = 0;
  let entityInTitleOrUrl = false;
  let hasHandleOrOwnerMatch = false;

  const entitiesToCheck = analysis.hasDistinguishingEntity
    ? analysis.specificEntities
    : analysis.primaryEntities;

  let urlPath = '';
  try {
    urlPath = new URL(url).pathname.toLowerCase();
  } catch {
    urlPath = '';
  }

  for (const ent of entitiesToCheck) {
    const cleanEntNoAt = String(ent || '').replace(/^@/, '');
    const inTitle = matchesEntityPhrase(title, cleanEntNoAt);
    const inUrl = matchesEntityPhrase(url, cleanEntNoAt);
    const inSnippet = matchesEntityPhrase(snippetAndBody, cleanEntNoAt);
    const entCompact = compactAlphaNum(cleanEntNoAt);
    const handleMatched = Boolean(
      entCompact.length >= 3 &&
      (
        (telegramMeta.username && compactAlphaNum(telegramMeta.username) === entCompact) ||
        (urlPath && urlPath.split('/').some((seg) => compactAlphaNum(seg) === entCompact))
      )
    );

    if (inTitle || inUrl || inSnippet || handleMatched) {
      matchedEntities.push(ent);
      if (inTitle) {
        entityScore = Math.max(entityScore, 0.42);
        entityInTitleOrUrl = true;
      }
      if (inUrl || handleMatched) {
        entityScore = Math.max(entityScore, 0.40);
        entityInTitleOrUrl = true;
      }
      if (handleMatched) {
        hasHandleOrOwnerMatch = true;
        entityScore = Math.min(0.50, entityScore + 0.08);
      }
      if (inSnippet) {
        entityScore = Math.max(entityScore, 0.35);
      }
      const fieldHits = (inTitle ? 1 : 0) + (inUrl ? 1 : 0) + (inSnippet ? 1 : 0);
      if (fieldHits >= 2) {
        entityScore = Math.min(0.54, entityScore + 0.10);
      }
    }
  }

  let compoundScore = 0;
  for (const comp of analysis.compoundEntities) {
    if (matchesEntityPhrase(combinedText, comp)) {
      if (!matchedEntities.includes(comp)) matchedEntities.unshift(comp);
      compoundScore = 0.14;
      break;
    }
  }

  // HARD GATE: If the user asked about a distinguishing specific entity (e.g. "MayatSilicon")
  // and this result does NOT mention ANY distinguishing entity at all,
  // matching generic platform words ("Telegram", "GitHub", "Kernel") MUST be rejected!
  if (analysis.hasDistinguishingEntity && matchedEntities.length === 0) {
    return {
      relevanceScore: 0.05,
      credibilityScore: 0.05,
      valid: false,
      rejectedReason: 'missing_target_entity',
      verificationTier: 'unverified',
      contentDepth,
      verified: false,
      telegramMeta,
      supportingEvidence: {
        matchedEntities: [],
        evidenceType: 'unrelated_generic',
        provesDeveloperIdentity: false,
        hasVersionNumber: false,
        summary: 'Hanya cocok kata kunci umum/platform tanpa menyebut entitas target.'
      }
    };
  }

  // Also reject when query is platform-only (e.g. "Apa itu Telegram?") and even that entity isn't matched
  if (!analysis.hasDistinguishingEntity && entitiesToCheck.length > 0 && matchedEntities.length === 0) {
    return {
      relevanceScore: 0.08,
      credibilityScore: 0.08,
      valid: false,
      rejectedReason: 'missing_target_entity',
      verificationTier: 'unverified',
      contentDepth,
      verified: false,
      telegramMeta,
      supportingEvidence: {
        matchedEntities: [],
        evidenceType: 'unrelated_generic',
        provesDeveloperIdentity: false,
        hasVersionNumber: false,
        summary: 'Tidak menyebut topik utama pertanyaan.'
      }
    };
  }

  // General current news/fact or generic reference query without a specific named entity
  if (!analysis.hasDistinguishingEntity && entitiesToCheck.length === 0) {
    if (analysis.intentType === 'current_news_or_fact') {
      const hasNewsCueInItem = /\b(berita|news|terkini|terbaru|headline|breaking|update|laporan|report|rilis|ekonomi|teknologi|nasional|internasional)\b/i.test(combinedText);
      const hasRecentRelativeDate = /\b(menit|jam|hari\s+lalu|hours?\s+ago|minutes?\s+ago|days?\s+ago|today|hari\s+ini|kemarin|yesterday)\b/i.test(`${source?.publishedAt || ''} ${combinedText}`);
      const mentionsCurrentYear = new RegExp(`\\b${dt.currentYear}\\b`).test(`${source?.publishedAt || ''} ${combinedText}`);
      if (hasNewsCueInItem || source?.publishedAt) {
        entityScore = Math.max(entityScore, 0.34);
      }
      if (hasRecentRelativeDate || mentionsCurrentYear) {
        entityScore = Math.min(0.48, entityScore + 0.14);
      }
    } else {
      const genericCueTokens = Array.from(
        new Set(
          `${analysis.rawQuery || ''} ${(analysis.genericKeywords || []).join(' ')}`
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .split(/\s+/)
            .filter((t) => t.length >= 4 && !CONVERSATIONAL_STOPWORDS.has(t))
        )
      );
      let cueHits = 0;
      const lowerHay = combinedText.toLowerCase();
      for (const tok of genericCueTokens) {
        const stem = tok.replace(/(?:nya|kan|an)$/i, '');
        if (lowerHay.includes(tok) || (stem.length >= 4 && lowerHay.includes(stem))) {
          cueHits += 1;
        }
      }
      if (cueHits > 0) {
        entityScore = Math.max(entityScore, Math.min(0.44, 0.28 + cueHits * 0.08));
      }
    }
  }

  // 2. Context & project match (platform hints + tech/device context hints)
  let contextScore = 0;
  const matchedContexts = [];
  for (const ctx of [...analysis.platformHints, ...analysis.contextHints]) {
    if (matchesEntityPhrase(combinedText, ctx) && !matchedContexts.includes(ctx.toLowerCase())) {
      matchedContexts.push(ctx.toLowerCase());
    }
  }
  if (matchedContexts.length > 0) {
    contextScore = Math.min(0.15, matchedContexts.length * 0.05);
  }

  // 3. Intent match & evidence inspection
  let intentScore = 0;
  let evidenceType = 'mention_only';
  const hasExplicitDevAttribution = /\b(?:by\s+@[A-Za-z0-9_]{3,}|by\s+[A-Z][A-Za-z0-9_-]{2,}|maintained\s+by|created\s+by|developed\s+by|author\s*[:=]|maintainer\s*[:=]|developer\s*[:=]|pembuat\s*[:=]|pengembang\s*[:=])\b/i.test(combinedText);
  const hasRoleMention = /\b(developer|maintainer|author|creator|founder|pengembang|pembuat|pendiri)\b/i.test(combinedText);
  const isCodeHostUrl = CODE_HOST_DOMAINS.has(domain) || domain.endsWith('.github.io');
  const isSpecificGitHubRepoUrl = /^https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i.test(url);
  const isTelegramChannelUrl = telegramMeta.isTelegramSource || /^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?[A-Za-z0-9_]{3,}/i.test(url);
  const hasVersionNumber = /\b(?:v?\d+\.\d+(?:\.\d+)?|r\d+(?:\.\d+)?|build\s*#?\d+|4\.\d+\.\d+|5\.\d+\.\d+|6\.\d+\.\d+)\b/i.test(combinedText);
  const hasReleaseWords = /\b(release|releases|rilis|changelog|update|updated|terbaru|tag)\b/i.test(combinedText);
  const hasDefinitionStyle = /\b(adalah|merupakan|is\s+a|is\s+an|messaging\s+app|perangkat\s+lunak|cloud-based|official|resmi)\b/i.test(combinedText);
  const isOfficialEntityDomain = analysis.primaryEntities.some(
    (e) => compactAlphaNum(e).length >= 4 && domain.includes(compactAlphaNum(e))
  );

  if (isSpecificGitHubRepoUrl || isCodeHostUrl) {
    evidenceType = 'repository';
  } else if (hasExplicitDevAttribution) {
    evidenceType = 'developer_attribution';
  } else if (hasVersionNumber || hasReleaseWords || isTelegramChannelUrl) {
    evidenceType = 'release_post';
  } else if (REFERENCE_OR_DOCS_DOMAINS.has(domain) || hasDefinitionStyle) {
    evidenceType = 'official_or_reference';
  }

  switch (analysis.intentType) {
    case 'developer_attribution': {
      if (hasExplicitDevAttribution) intentScore += 0.18;
      else if (hasRoleMention) intentScore += 0.08;
      if (isSpecificGitHubRepoUrl) intentScore += 0.12;
      else if (isTelegramChannelUrl) intentScore += 0.08;
      if (hasHandleOrOwnerMatch) intentScore += 0.06;
      break;
    }
    case 'repository_lookup': {
      if (isSpecificGitHubRepoUrl || isCodeHostUrl) intentScore += 0.22;
      else if (/\b(github\.com|gitlab\.com|repository|source\s+code|repo)\b/i.test(combinedText)) intentScore += 0.10;
      else intentScore -= 0.06;
      break;
    }
    case 'version_or_release': {
      if (hasVersionNumber) intentScore += 0.14;
      if (hasReleaseWords) intentScore += 0.10;
      if (/\/releases|\/tags/i.test(url) || isTelegramChannelUrl) intentScore += 0.08;
      break;
    }
    case 'general_entity_definition': {
      if (hasDefinitionStyle) intentScore += 0.14;
      if (REFERENCE_OR_DOCS_DOMAINS.has(domain)) intentScore += 0.12;
      break;
    }
    case 'docs_or_location': {
      if (/\b(docs?|documentation|readme|wiki|guide|panduan|dokumentasi)\b/i.test(titleAndUrl)) intentScore += 0.16;
      if (isCodeHostUrl || REFERENCE_OR_DOCS_DOMAINS.has(domain)) intentScore += 0.10;
      break;
    }
    case 'current_news_or_fact': {
      if (source?.publishedAt) intentScore += 0.14;
      if (/\b(berita|news|terkini|terbaru|headline|breaking|update)\b/i.test(titleAndUrl)) intentScore += 0.12;
      break;
    }
    case 'coding_or_docs': {
      if (matchedEntities.length >= 2) intentScore += 0.08;
      if (REFERENCE_OR_DOCS_DOMAINS.has(domain) || isCodeHostUrl) intentScore += 0.14;
      if (/\b(docs?|documentation|manual|tutorial|guide|authentication|session|password_hash|best\s+practices?|example)\b/i.test(combinedText)) intentScore += 0.10;
      break;
    }
    case 'conceptual_tech': {
      if (matchedEntities.length >= 2) intentScore += 0.08;
      if (REFERENCE_OR_DOCS_DOMAINS.has(domain)) intentScore += 0.14;
      if (hasDefinitionStyle || /\b(overview|architecture|arsitektur|concept|konsep|kernel|algorithm|algoritma|cara\s+kerja|documentation)\b/i.test(combinedText)) intentScore += 0.10;
      break;
    }
    default: {
      if (entityInTitleOrUrl) intentScore += 0.08;
      if (isCodeHostUrl || isTelegramChannelUrl || REFERENCE_OR_DOCS_DOMAINS.has(domain)) intentScore += 0.06;
      else if (matchedEntities.length > 0) intentScore += 0.03;
      break;
    }
  }

  // 4. Separate Source Credibility calculation (independent of pure topic relevance)
  let credibilityScore = 0.35;
  if (isSpecificGitHubRepoUrl || isCodeHostUrl || REFERENCE_OR_DOCS_DOMAINS.has(domain)) {
    credibilityScore += 0.35;
  } else if (isOfficialEntityDomain) {
    credibilityScore += 0.35;
  } else if (isTelegramChannelUrl) {
    credibilityScore += telegramMeta.isPublicChannelPreview ? 0.25 : 0.18;
  } else if (domain) {
    credibilityScore += 0.12;
  }
  if (contentDepth === 'page_text') credibilityScore += 0.20;
  else if (contentDepth === 'metadata_only') credibilityScore += 0.08;
  if (source?.publishedAt) credibilityScore += 0.06;

  // Source quality component for relevance alignment (supports niche forums, Telegram, metadata, primary repos fairly)
  let sourceQualityScore = 0.08;
  if (isSpecificGitHubRepoUrl || isCodeHostUrl) {
    sourceQualityScore = 0.14;
  } else if (REFERENCE_OR_DOCS_DOMAINS.has(domain)) {
    sourceQualityScore = 0.14;
  } else if (isTelegramChannelUrl) {
    sourceQualityScore = telegramMeta.isPublicChannelPreview ? 0.13 : 0.12;
  } else if (isOfficialEntityDomain) {
    sourceQualityScore = 0.16;
  } else if (analysis.intentType === 'current_news_or_fact' && domain && snippet.length >= 40) {
    sourceQualityScore = 0.09;
  }

  // 5. Evidence quality score
  let evidenceScore = 0;
  if (rawText.length >= 120) evidenceScore += 0.06;
  else if (snippet.length >= 60) evidenceScore += 0.05;
  else if (snippet.length >= 16) evidenceScore += 0.03;
  if (source?.publishedAt) evidenceScore += 0.04;
  if (hasVersionNumber || hasExplicitDevAttribution || isSpecificGitHubRepoUrl) evidenceScore += 0.03;

  // 6. Spam / off-topic penalty
  let penaltyScore = 0;
  const isSpammy = !analysis.asksAboutSecurityOrScam && SPAM_OR_OFFTOPIC_RE.test(combinedText);
  if (isSpammy) {
    penaltyScore += 0.35;
    credibilityScore -= 0.35;
  }
  if (analysis.intentType === 'repository_lookup' && isCodeHostUrl && !entityInTitleOrUrl && matchedEntities.length > 0) {
    penaltyScore += 0.08;
  }

  let rawTotal = entityScore + compoundScore + contextScore + intentScore + sourceQualityScore + evidenceScore - penaltyScore;

  // Prevent valid niche/community/metadata-only/short-snippet hits that explicitly match a distinguishing entity
  // (e.g., MayatSilicon in a niche blog or Telegram metadata preview) from falling just below threshold due to sparsity.
  const hasNonSpamDistinguishingMatch =
    analysis.hasDistinguishingEntity &&
    matchedEntities.length > 0 &&
    !isSpammy &&
    !(analysis.intentType === 'repository_lookup' && !isCodeHostUrl && !/\b(github|gitlab|repo|repository)\b/i.test(combinedText));
  if (hasNonSpamDistinguishingMatch && rawTotal < 0.48) {
    rawTotal = 0.48;
  }

  const relevanceScore = Number(Math.max(0, Math.min(1, rawTotal)).toFixed(3));
  const clampedCredibility = Number(Math.max(0, Math.min(1, credibilityScore)).toFixed(3));

  const provesDeveloperIdentity =
    hasExplicitDevAttribution ||
    (isSpecificGitHubRepoUrl && analysis.hasDistinguishingEntity && entityInTitleOrUrl);

  const valid = relevanceScore >= minRelevance;

  // 3-Tier Verification:
  // Snippet-only & metadata-only results MUST NEVER be marked as 'primary' or verified=true.
  let verificationTier = 'unverified';
  if (valid && contentDepth === 'page_text') {
    const isPrimaryHost =
      isOfficialEntityDomain ||
      isSpecificGitHubRepoUrl ||
      isCodeHostUrl ||
      REFERENCE_OR_DOCS_DOMAINS.has(domain) ||
      (telegramMeta.isTelegramSource && telegramMeta.isPublicChannelPreview);
    verificationTier = isPrimaryHost && relevanceScore >= 0.58 ? 'primary' : 'secondary';
  }
  const verified = verificationTier === 'primary';

  const evidenceNotes = [];
  if (matchedEntities.length > 0) {
    evidenceNotes.push(`Cocok entitas: ${matchedEntities.slice(0, 2).join(', ')}`);
  } else if (analysis.intentType === 'current_news_or_fact') {
    evidenceNotes.push('Berita/informasi terkini');
  }
  if (source?.publishedAt) {
    evidenceNotes.push(`Timestamp sumber: ${sanitizeUntrustedWebText(source.publishedAt, 40)}`);
  }
  if (evidenceType === 'developer_attribution') {
    evidenceNotes.push('Ada atribusi developer/maintainer eksplisit');
  } else if (evidenceType === 'repository') {
    evidenceNotes.push('Sumber repository kode publik');
  } else if (evidenceType === 'release_post') {
    evidenceNotes.push(
      analysis.intentType === 'developer_attribution' && !provesDeveloperIdentity
        ? 'Postingan rilis/channel (belum membuktikan identitas developer secara eksplisit)'
        : 'Postingan rilis/update publik'
    );
  } else if (evidenceType === 'official_or_reference') {
    evidenceNotes.push('Halaman referensi/resmi');
  } else {
    evidenceNotes.push('Penyebutan langsung di halaman');
  }
  if (contentDepth === 'metadata_only') {
    evidenceNotes.push('Hanya metadata halaman (OpenGraph/meta tags, isi halaman tidak tersedia lengkap)');
  } else if (contentDepth === 'index_snippet_only') {
    evidenceNotes.push('Hanya cuplikan indeks (belum verifikasi teks halaman penuh)');
  }

  return {
    relevanceScore,
    credibilityScore: clampedCredibility,
    valid,
    rejectedReason: valid ? '' : 'below_relevance_threshold',
    verificationTier,
    contentDepth,
    verified,
    telegramMeta,
    supportingEvidence: {
      matchedEntities,
      evidenceType,
      provesDeveloperIdentity,
      hasVersionNumber,
      summary: evidenceNotes.join(' · ')
    }
  };
}

/**
 * Filter, deduplicate by canonical URL & near-duplicate content fingerprint, score, and rank candidate sources.
 * When duplicate URLs arrive across search stages, keeps the richer (`page_text` / higher score) record.
 *
 * @param {Array<any>} rawSources
 * @param {ReturnType<typeof analyzeWebSearchRequest>} analysis
 * @param {{minRelevance?: number, maxResults?: number}} [options]
 */
export function filterAndRankWebSearchSources(rawSources, analysis, options = {}) {
  const minRelevance = Number.isFinite(Number(options?.minRelevance))
    ? Number(options.minRelevance)
    : DEFAULT_MIN_RELEVANCE;
  const maxResults = Math.max(1, Math.min(10, Number(options?.maxResults) || 5));

  const dedupMap = new Map();
  const contentFingerprintMap = new Map();
  let totalRaw = 0;

  for (const item of Array.isArray(rawSources) ? rawSources : []) {
    if (!item || !item.url) continue;
    const dedupKey = normalizeUrlForDedup(item.url);
    if (!dedupKey) continue;

    const evaluation = scoreAndValidateWebSearchSource(item, analysis, { minRelevance });
    const candidate = {
      ...item,
      relevanceScore: evaluation.relevanceScore,
      credibilityScore: evaluation.credibilityScore,
      verificationTier: evaluation.verificationTier,
      contentDepth: evaluation.contentDepth,
      verified: evaluation.verified,
      ...(evaluation.telegramMeta?.isTelegramSource ? { telegramMeta: evaluation.telegramMeta } : {}),
      supportingEvidence: evaluation.supportingEvidence,
      _valid: evaluation.valid,
      _rejectedReason: evaluation.rejectedReason
    };

    const existing = dedupMap.get(dedupKey);
    if (existing) {
      const candidateBetter =
        (candidate.contentDepth === 'page_text' && existing.contentDepth !== 'page_text') ||
        (candidate.relevanceScore > existing.relevanceScore);
      if (candidateBetter) {
        dedupMap.set(dedupKey, candidate);
      }
      continue;
    }

    const contentFp = normalizeMatchText(`${item.title || ''} ${item.snippet || ''}`).slice(0, 140);
    if (contentFp.length >= 45 && contentFingerprintMap.has(contentFp)) {
      const existingKey = contentFingerprintMap.get(contentFp);
      const prev = dedupMap.get(existingKey);
      if (prev) {
        const candidateBetter =
          (candidate.contentDepth === 'page_text' && prev.contentDepth !== 'page_text') ||
          (candidate.relevanceScore > prev.relevanceScore);
        if (candidateBetter) {
          dedupMap.delete(existingKey);
          dedupMap.set(dedupKey, candidate);
          contentFingerprintMap.set(contentFp, dedupKey);
        }
        continue;
      }
    }

    totalRaw += 1;
    dedupMap.set(dedupKey, candidate);
    if (contentFp.length >= 45) {
      contentFingerprintMap.set(contentFp, dedupKey);
    }
  }

  const allScored = Array.from(dedupMap.values());
  const accepted = allScored
    .filter((s) => s._valid)
    .sort((a, b) => {
      const tierRank = { primary: 3, secondary: 2, unverified: 1 };
      const scoreDiff = b.relevanceScore - a.relevanceScore;
      if (Math.abs(scoreDiff) > 0.04) return scoreDiff;
      return (tierRank[b.verificationTier] || 0) - (tierRank[a.verificationTier] || 0);
    })
    .slice(0, maxResults)
    .map(({ _valid, _rejectedReason, rawText, hasFullText, ...cleanSource }) => cleanSource);

  const rejected = allScored.filter((s) => !s._valid);
  const rejectionReasons = {};
  for (const r of rejected) {
    const key = r._rejectedReason || 'filtered_out';
    rejectionReasons[key] = (rejectionReasons[key] || 0) + 1;
  }

  return {
    accepted,
    rejectedCount: rejected.length,
    rejectionReasons,
    totalUniqueEvaluated: totalRaw
  };
}

/**
 * Check whether a search-engine AnswerBox / summary text is genuinely relevant to the target entity
 * so unrelated summaries (like Pavel Durov's Wikipedia box) never leak into context.
 *
 * @param {string} answerBoxText
 * @param {ReturnType<typeof analyzeWebSearchRequest>} analysis
 * @returns {boolean}
 */
export function isAnswerBoxRelevant(answerBoxText, analysis) {
  const clean = sanitizeUntrustedWebText(answerBoxText || '', 500);
  if (!clean) return false;
  if (!analysis.asksAboutSecurityOrScam && SPAM_OR_OFFTOPIC_RE.test(clean)) return false;

  const targets = analysis.hasDistinguishingEntity
    ? [...analysis.compoundEntities, ...analysis.specificEntities]
    : analysis.primaryEntities;

  if (targets.length === 0) return true;
  return targets.some((ent) => matchesEntityPhrase(clean, ent));
}
