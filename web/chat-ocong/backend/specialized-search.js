// Specialized Search Adapters & Category-Based Research Strategies
// Integrates real capabilities (SerpApi Google Search + LangSearch fallback + public GitHub REST API + Website Reader)
// and honestly classifies unsupported/partial categories without fabricating data.

import { sanitizeUntrustedWebText, extractDomainFromUrl } from './workspace-shared.js';
import { validatePublicFetchUrl } from './security-net.js';
import { readWebPage } from './website-reader.js';

/**
 * Capability matrix for specialized search categories.
 * Never claims live API support where no provider exists.
 */
export const SPECIALIZED_SEARCH_CAPABILITIES = Object.freeze({
  image_search: {
    id: 'image_search',
    status: 'unsupported',
    provider: 'none',
    reason: 'Pipeline web search saat ini hanya memproses hasil teks halaman web, bukan mesin pencari gambar/EXIF khusus.'
  },
  product_search: {
    id: 'product_search',
    status: 'partial',
    provider: 'serpapi_langsearch_web_fallback',
    reason: 'Belum ada API marketplace/katalog produk real-time; fallback menggunakan indeks Google via SerpApi + LangSearch.'
  },
  local_business_search: {
    id: 'local_business_search',
    status: 'partial',
    provider: 'serpapi_langsearch_web_fallback',
    reason: 'Belum ada Google Places/Maps API terhubung; fallback menggunakan halaman direktori/web publik via SerpApi + LangSearch.'
  },
  news_search: {
    id: 'news_search',
    status: 'implemented',
    provider: 'serpapi+langsearch',
    reason: 'Aktif menggunakan SerpApi Google Search (fallback LangSearch) dengan filter freshness dan validasi tanggal publikasi.'
  },
  news_investigation: {
    id: 'news_investigation',
    status: 'implemented',
    provider: 'serpapi+langsearch+website_reader+verification',
    reason: 'Aktif dengan pencarian multi-sumber independen, pembacaan artikel, kronologi, dan deteksi kontradiksi.'
  },
  academic_search: {
    id: 'academic_search',
    status: 'partial',
    provider: 'serpapi_langsearch_domain_targeted',
    reason: 'Menggunakan SerpApi Google Search + LangSearch yang diprioritaskan ke domain akademik (arxiv.org, pubmed, semanticscholar, scholar) tanpa API khusus berbayar.'
  },
  scientific_research: {
    id: 'scientific_research',
    status: 'partial',
    provider: 'serpapi_langsearch_domain_targeted',
    reason: 'Menggunakan SerpApi Google Search + LangSearch terarah ke repositori ilmiah/jurnal + Website/PDF Reader.'
  },
  technology_research: {
    id: 'technology_research',
    status: 'implemented',
    provider: 'serpapi+langsearch+website_reader',
    reason: 'Aktif dengan prioritas dokumentasi resmi, release notes, dan pembacaan halaman.'
  },
  programming_research: {
    id: 'programming_research',
    status: 'implemented',
    provider: 'serpapi+langsearch+website_reader',
    reason: 'Aktif dengan prioritas docs resmi bahasa/framework & repository sumber.'
  },
  github_research: {
    id: 'github_research',
    status: 'implemented',
    provider: 'github_rest_api+serpapi+langsearch',
    reason: 'Aktif menggunakan GitHub Public REST API (metadata repo, status fork vs resmi, README, releases) + SerpApi Google Search + LangSearch.'
  },
  api_documentation_research: {
    id: 'api_documentation_research',
    status: 'implemented',
    provider: 'serpapi+langsearch+website_reader',
    reason: 'Aktif dengan pembacaan dokumentasi developer resmi dan perbandingan versi.'
  },
  security_research: {
    id: 'security_research',
    status: 'implemented',
    provider: 'serpapi+langsearch+website_reader',
    reason: 'Aktif dengan prioritas NVD/CVE/advisory resmi dan sumber primer.'
  },
  medical_information_research: {
    id: 'medical_information_research',
    status: 'partial',
    provider: 'serpapi_langsearch_credible_domains',
    reason: 'Menggunakan SerpApi + LangSearch terarah ke sumber kesehatan kredibel (WHO, NIH/PubMed, Kemenkes) + aturan kehati-hatian medis.'
  },
  financial_information_research: {
    id: 'financial_information_research',
    status: 'partial',
    provider: 'serpapi_langsearch_credible_domains',
    reason: 'Belum ada feed market/ticker real-time; menggunakan SerpApi + LangSearch ke situs otoritas/keuangan (BI, OJK, SEC, berita finansial).'
  },
  legal_information_research: {
    id: 'legal_information_research',
    status: 'partial',
    provider: 'serpapi_langsearch_credible_domains',
    reason: 'Menggunakan SerpApi + LangSearch ke basis regulasi resmi (.go.id, peraturan) + Website/PDF Reader dengan disclaimer non-nasihat hukum.'
  },
  business_research: {
    id: 'business_research',
    status: 'implemented',
    provider: 'serpapi+langsearch+website_reader',
    reason: 'Aktif menggunakan SerpApi + LangSearch + Website Reader untuk profil perusahaan/situs resmi.'
  },
  market_research: {
    id: 'market_research',
    status: 'partial',
    provider: 'serpapi+langsearch+website_reader',
    reason: 'Menggunakan indeks web publik & laporan PDF publik tanpa data terminal market berbayar.'
  },
  geographic_research: {
    id: 'geographic_research',
    status: 'partial',
    provider: 'serpapi_langsearch_web_fallback',
    reason: 'Belum terhubung Google Maps/GIS API; menggunakan referensi web/ensiklopedia publik.'
  },
  travel_research: {
    id: 'travel_research',
    status: 'partial',
    provider: 'serpapi_langsearch_web_fallback',
    reason: 'Belum terhubung API jadwal/harga tiket real-time; menggunakan informasi web publik.'
  }
});

/**
 * Classify prompt into the primary research category + specialized adapter hints.
 * @param {string} prompt
 * @param {any} [analysis]
 */
export function classifyResearchCategory(prompt, analysis = null) {
  const lower = String(prompt || '').toLowerCase();
  const intentType = String(analysis?.intentType || '');

  if (/\b(?:cari(?:kan)?\s+(?:gambar|foto|image|wallpapers?)|image\s+search|reverse\s+image)\b/i.test(lower)) {
    return buildCategoryDescriptor('image_search');
  }
  if (intentType === 'repository_lookup' || /\b(github|gitlab|bitbucket|repositori|repository|repo|fork|readme|pull\s+request|commit|release\s+changelog)\b/i.test(lower)) {
    return buildCategoryDescriptor('github_research');
  }
  if (/\b(api\s+doc|dokumentasi\s+api|endpoint|sdk|swagger|openapi|graphql\s+schema|webhook\s+spec)\b/i.test(lower)) {
    return buildCategoryDescriptor('api_documentation_research');
  }
  if (/\b(cve-\d{4}-\d+|kerentanan|vulnerability|advisory|exploit|malware|keamanan\s+siber|cybersecurity|owasp|pentest)\b/i.test(lower)) {
    return buildCategoryDescriptor('security_research');
  }
  if (/\b(investigasi|fakta\s+di\s+balik|kronologi\s+berita|cek\s+kebenaran\s+berita|news\s+investigation|hoax|disinformasi)\b/i.test(lower)) {
    return buildCategoryDescriptor('news_investigation');
  }
  if (intentType === 'current_news_or_fact' || /\b(berita|news|headline|breaking|kabar\s+terbaru|pers|jurnalisme)\b/i.test(lower)) {
    return buildCategoryDescriptor('news_search');
  }
  if (/\b(jurnal|paper|makalah|arxiv|pubmed|doi|peer[- ]reviewed|meta[- ]analysis|sitasi|akademik|academic|riset\s+ilmiah|scientific)\b/i.test(lower)) {
    return buildCategoryDescriptor(/\b(jurnal|akademik|academic|paper|sitasi)\b/i.test(lower) ? 'academic_search' : 'scientific_research');
  }
  if (/\b(gejala|diagnosis|penyakit|obat|dosis|klinis|medis|kesehatan|vaksin|medical|clinical|therapy|who|nih)\b/i.test(lower)) {
    return buildCategoryDescriptor('medical_information_research');
  }
  if (/\b(saham|ihsg|inflasi|suku\s+bunga|laporan\s+keuangan|ojk|bank\s+indonesia|sec\s+filing|kripto|crypto|ekonomi|finansial|financial|kurs|valas)\b/i.test(lower)) {
    return buildCategoryDescriptor('financial_information_research');
  }
  if (/\b(undang-?undang|pasal|hukum|regulasi|peraturan|pp\s+no|uu\s+no|legal|compliance|gdpr|hak\s+cipta|lisensi\s+hukum)\b/i.test(lower)) {
    return buildCategoryDescriptor('legal_information_research');
  }
  if (/\b(restoran|kafe|toko|alamat\s+usaha|klinik\s+terdekat|bengkel|local\s+business|google\s+maps|lokasi\s+bisnis|jam\s+buka)\b/i.test(lower)) {
    return buildCategoryDescriptor('local_business_search');
  }
  if (/\b(harga\s+produk|spesifikasi\s+hp|bandingkan\s+laptop|review\s+produk|beli\s+dimana|e-commerce|marketplace|product\s+search)\b/i.test(lower)) {
    return buildCategoryDescriptor('product_search');
  }
  if (/\b(market\s+size|pangsa\s+pasar|kompetitor|tren\s+pasar|market\s+research|analisis\s+pasar|industri)\b/i.test(lower)) {
    return buildCategoryDescriptor('market_research');
  }
  if (/\b(model\s+bisnis|profil\s+perusahaan|b2b|startup|valuasi|business\s+research)\b/i.test(lower)) {
    return buildCategoryDescriptor('business_research');
  }
  if (/\b(wisata|hotel|penerbangan|itinerary|travel|liburan|tiket\s+pesawat|destinasi)\b/i.test(lower)) {
    return buildCategoryDescriptor('travel_research');
  }
  if (/\b(geografi|ibu\s+kota|populasi|koordinat|wilayah|peta|sungai|gunung|provinsi|geographic)\b/i.test(lower)) {
    return buildCategoryDescriptor('geographic_research');
  }
  if (intentType === 'coding_or_docs' || /\b(javascript|typescript|python|php|rust|golang|react|cloudflare|linux|kernel|docker|sql)\b/i.test(lower)) {
    return buildCategoryDescriptor('programming_research');
  }
  if (/\b(teknologi|ai|hardware|chipset|arsitektur|sistem|framework|software|release|changelog)\b/i.test(lower)) {
    return buildCategoryDescriptor('technology_research');
  }

  return {
    id: 'general_research',
    status: 'implemented',
    provider: 'langsearch+website_reader',
    reason: 'Pencarian dan verifikasi web umum melalui LangSearch dan Website Reader.',
    priorityDomains: [],
    guidanceRules: []
  };
}

function buildCategoryDescriptor(id) {
  const cap = SPECIALIZED_SEARCH_CAPABILITIES[id] || {
    id,
    status: 'partial',
    provider: 'langsearch',
    reason: 'Menggunakan pencarian web LangSearch.'
  };

  const domainMap = {
    github_research: ['github.com', 'gitlab.com'],
    api_documentation_research: ['developers.cloudflare.com', 'developer.mozilla.org', 'docs.github.com', 'nodejs.org', 'php.net', 'docs.python.org'],
    programming_research: ['developer.mozilla.org', 'nodejs.org', 'php.net', 'docs.python.org', 'react.dev', 'github.com'],
    technology_research: ['github.com', 'docs.kernel.org', 'developers.cloudflare.com'],
    security_research: ['nvd.nist.gov', 'cve.org', 'github.com', 'owasp.org'],
    academic_search: ['arxiv.org', 'pubmed.ncbi.nlm.nih.gov', 'semanticscholar.org', 'nature.com', 'ieee.org'],
    scientific_research: ['arxiv.org', 'pubmed.ncbi.nlm.nih.gov', 'nih.gov', 'nature.com', 'science.org'],
    medical_information_research: ['who.int', 'nih.gov', 'pubmed.ncbi.nlm.nih.gov', 'cdc.gov', 'kemkes.go.id'],
    financial_information_research: ['bi.go.id', 'ojk.go.id', 'sec.gov', 'idx.co.id', 'reuters.com', 'bloomberg.com'],
    legal_information_research: ['peraturan.go.id', 'jdih.kemenkeu.go.id', 'mkri.id', 'hukumonline.com']
  };

  const ruleMap = {
    github_research: [
      'Bedakan dengan tegas repository resmi/upstream dan fork.',
      'Laporkan README/release/metadata hanya jika benar-benar berhasil diambil dari GitHub API atau halaman repo; JANGAN mengklaim membaca file yang tidak diambil.'
    ],
    api_documentation_research: [
      'Prioritaskan dokumentasi resmi dan periksa kesesuaian versi API.'
    ],
    programming_research: [
      'Prioritaskan dokumentasi resmi bahasa/framework serta contoh API yang sesuai versi terbaru.'
    ],
    news_investigation: [
      'Bandingkan beberapa sumber independen, periksa tanggal publikasi terhadap tanggal sekarang, dan pisahkan fakta terkonfirmasi, laporan, serta opini.'
    ],
    medical_information_research: [
      'Gunakan hanya sumber kesehatan kredibel (WHO/NIH/Kemenkes/jurnal) dan sertakan pengingat singkat bahwa ini informasi edukatif, bukan pengganti konsultasi dokter.'
    ],
    financial_information_research: [
      'Bedakan data historis/laporan resmi dari proyeksi, dan sertakan catatan bahwa ini bukan nasihat investasi pribadi.'
    ],
    legal_information_research: [
      'Rujuk teks peraturan resmi bila tersedia dan sertakan catatan bahwa ini informasi regulasi umum, bukan nasihat hukum resmi.'
    ],
    image_search: [
      'Pencarian gambar khusus TIDAK tersedia di LangSearch v1. Jangan mengarang link gambar atau hasil visual palsu.'
    ],
    local_business_search: [
      'API lokasi/peta langsung (Google Places) belum terhubung; jelaskan bahwa hasil berasal dari indeks web publik dan jam buka/lokasi real-time perlu dikonfirmasi langsung.'
    ],
    product_search: [
      'API harga marketplace real-time belum terhubung; jelaskan bila harga berasal dari halaman web terindeks dan mungkin berubah.'
    ]
  };

  return {
    ...cap,
    priorityDomains: domainMap[id] || [],
    guidanceRules: ruleMap[id] || []
  };
}

function decodeBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  if (!clean) return '';
  try {
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

/**
 * GitHub Public REST API Research Adapter:
 * Reads genuine repo metadata (fork vs official/parent), latest release, and README
 * for explicit `owner/repo` or `github.com/owner/repo` targets, or top repos by username.
 * Never claims reading files that were not fetched.
 *
 * @param {Object} opts
 * @param {string[]} [opts.repoSlugs]
 * @param {string} [opts.username]
 * @param {Record<string, unknown> | null} [opts.env]
 * @param {AbortSignal | null} [opts.signal]
 * @param {typeof fetch} [opts.fetchImpl]
 */
export async function executeGitHubResearch({
  repoSlugs = [],
  username = '',
  searchQuery = '',
  env = null,
  signal = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const token = String(
    env?.GITHUB_TOKEN ||
    (typeof process !== 'undefined' && process.env ? process.env.GITHUB_TOKEN : '') ||
    ''
  ).trim();

  const headers = {
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (token) {
    // Pass token ONLY to verified api.github.com host
    headers.Authorization = `Bearer ${token}`;
  }

  const fetchGithubJson = async (apiUrl) => {
    const check = validatePublicFetchUrl(apiUrl);
    if (!check.ok || new URL(check.url).hostname !== 'api.github.com') {
      return { ok: false, data: null, status: 400, error: 'Host GitHub API tidak valid.' };
    }
    const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    const onAbort = () => controller.abort();
    if (signal && typeof signal.addEventListener === 'function') {
      if (signal.aborted) return { ok: false, data: null, status: 499, error: 'aborted' };
      signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const res = await doFetch(check.url, {
        method: 'GET',
        headers: {
          'User-Agent': 'ChatOcongResearchBot/1.0',
          ...headers
        },
        signal: controller.signal
      });
      if (!res.ok) {
        return { ok: false, data: null, status: res.status, error: `GitHub API HTTP ${res.status}` };
      }
      const data = await res.json();
      return { ok: true, status: res.status, data };
    } catch (err) {
      return { ok: false, data: null, status: 502, error: err instanceof Error ? err.message : 'GitHub API error' };
    } finally {
      clearTimeout(timer);
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    }
  };

  const inspectedRepos = [];
  const candidateSlugs = Array.from(
    new Set(
      (Array.isArray(repoSlugs) ? repoSlugs : [])
        .map((s) => String(s || '').trim().replace(/^\/+|\/+$/g, ''))
        .filter((s) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(s))
    )
  ).slice(0, 3);

  // If no explicit owner/repo slug, inspect top public repositories for explicit username
  if (candidateSlugs.length === 0 && username && /^[A-Za-z0-9-]{2,39}$/.test(username)) {
    const userReposRes = await fetchGithubJson(
      `https://api.github.com/users/${encodeURIComponent(username)}/repos?sort=updated&per_page=5`
    );
    if (userReposRes.ok && Array.isArray(userReposRes.data)) {
      for (const r of userReposRes.data.slice(0, 2)) {
        if (r?.full_name) candidateSlugs.push(String(r.full_name));
      }
    }
  }

  // Real GitHub Repository Search API fallback when searching an entity/project name without exact slug
  let searchStatus = '';
  const cleanSearchQuery = String(searchQuery || '').trim().slice(0, 120);
  if (candidateSlugs.length === 0 && cleanSearchQuery) {
    const searchRes = await fetchGithubJson(
      `https://api.github.com/search/repositories?q=${encodeURIComponent(cleanSearchQuery)}&sort=stars&order=desc&per_page=4`
    );
    if (searchRes.ok && Array.isArray(searchRes.data?.items)) {
      for (const item of searchRes.data.items.slice(0, 2)) {
        if (item?.full_name) candidateSlugs.push(String(item.full_name));
      }
      searchStatus = candidateSlugs.length > 0 ? 'ok' : 'empty';
    } else {
      searchStatus = searchRes.status === 403 || searchRes.status === 429 ? 'rate_limited' : 'failed';
    }
  }

  for (const slug of candidateSlugs.slice(0, 2)) {
    if (signal?.aborted) break;
    const [owner, repo] = slug.split('/');
    const repoRes = await fetchGithubJson(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
    );
    if (!repoRes.ok || !repoRes.data) continue;

    const r = repoRes.data;
    const [readmeRes, releasesRes] = await Promise.all([
      fetchGithubJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`),
      fetchGithubJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases?per_page=3`)
    ]);

    let readmeExcerpt = '';
    if (readmeRes.ok && readmeRes.data?.content) {
      readmeExcerpt = sanitizeUntrustedWebText(decodeBase64Utf8(readmeRes.data.content), 2400);
    }

    const releases = [];
    if (releasesRes.ok && Array.isArray(releasesRes.data)) {
      for (const rel of releasesRes.data.slice(0, 3)) {
        releases.push({
          tag: sanitizeUntrustedWebText(rel.tag_name || rel.name || '', 60),
          name: sanitizeUntrustedWebText(rel.name || rel.tag_name || '', 100),
          publishedAt: sanitizeUntrustedWebText(rel.published_at || rel.created_at || '', 32),
          url: String(rel.html_url || ''),
          notes: sanitizeUntrustedWebText(rel.body || '', 320)
        });
      }
    }

    inspectedRepos.push({
      fullName: String(r.full_name || slug),
      url: String(r.html_url || `https://github.com/${slug}`),
      description: sanitizeUntrustedWebText(r.description || '', 260),
      isFork: Boolean(r.fork),
      parentRepo: r.parent?.full_name ? String(r.parent.full_name) : '',
      archived: Boolean(r.archived),
      defaultBranch: String(r.default_branch || 'main'),
      language: String(r.language || ''),
      stars: Number(r.stargazers_count || 0),
      forks: Number(r.forks_count || 0),
      license: r.license?.spdx_id || r.license?.name || '',
      updatedAt: String(r.updated_at || ''),
      pushedAt: String(r.pushed_at || ''),
      readmeFetched: Boolean(readmeExcerpt),
      readmeExcerpt,
      releases
    });
  }

  return {
    ok: inspectedRepos.length > 0,
    adapter: 'github_rest_api',
    searchStatus,
    repos: inspectedRepos
  };
}

/**
 * Multi-platform public discovery fallback (GitHub Search API, GitLab public API,
 * Telegram public channel/profile probe, Reddit public JSON search).
 * Strictly reports real retrieved hits or honest error/empty states without inventing URLs.
 *
 * @param {Object} opts
 * @param {string[]} [opts.entities]
 * @param {string[]} [opts.handles]
 * @param {string[]} [opts.platformHints]
 * @param {boolean} [opts.enableTelegramProbe]
 * @param {boolean} [opts.enableGitLab]
 * @param {boolean} [opts.enableReddit]
 * @param {Record<string, unknown> | null} [opts.env]
 * @param {AbortSignal | null} [opts.signal]
 * @param {typeof fetch} [opts.fetchImpl]
 */
export async function executePlatformDiscoveryFallback({
  entities = [],
  handles = [],
  platformHints = [],
  enableTelegramProbe = true,
  enableGitLab = true,
  enableReddit = false,
  env = null,
  signal = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const cleanEntities = (Array.isArray(entities) ? entities : [])
    .map((e) => String(e || '').replace(/^@/, '').trim())
    .filter((e) => e.length >= 3);
  const primaryEntity = cleanEntities[0] || '';
  if (!primaryEntity && (!Array.isArray(handles) || handles.length === 0)) {
    return { discoveredSources: [], traceEntries: [] };
  }

  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  const discoveredSources = [];
  const traceEntries = [];
  const hasTelegramHint = (Array.isArray(platformHints) ? platformHints : []).some((p) => /telegram|channel|kanal|grup|bot/i.test(String(p))) ||
    (Array.isArray(handles) && handles.length > 0);

  const fetchJsonBounded = async (url, extraHeaders = {}) => {
    const check = validatePublicFetchUrl(url);
    if (!check.ok) return { ok: false, status: 400, errorCode: 'ssrf_blocked', data: null };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const onAbort = () => controller.abort();
    if (signal && typeof signal.addEventListener === 'function') {
      if (signal.aborted) return { ok: false, status: 499, errorCode: 'aborted', data: null };
      signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const res = await doFetch(check.url, {
        method: 'GET',
        headers: {
          'User-Agent': 'ChatOcongResearchBot/1.0 (+https://chat-ocongai.netlify.app)',
          'Accept': 'application/json',
          ...extraHeaders
        },
        signal: controller.signal
      });
      if (!res.ok) {
        const errorCode = (res.status === 401 || res.status === 403)
          ? 'access_restricted'
          : res.status === 429
            ? 'rate_limited'
            : (res.status === 404 || res.status === 410)
              ? 'source_unavailable'
              : `http_${res.status}`;
        return { ok: false, status: res.status, errorCode, data: null };
      }
      const data = await res.json();
      return { ok: true, status: res.status, errorCode: '', data };
    } catch (err) {
      const isTimeout = err?.name === 'AbortError' || /abort|timeout/i.test(String(err?.message || ''));
      return { ok: false, status: isTimeout ? 504 : 502, errorCode: isTimeout ? 'timeout' : 'network_error', data: null };
    } finally {
      clearTimeout(timer);
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    }
  };

  const tasks = [];

  // 1. Direct Telegram public profile/channel probe for exact handle candidates
  if (enableTelegramProbe && hasTelegramHint && !signal?.aborted) {
    const tgCandidates = [];
    const pushTg = (raw) => {
      const clean = String(raw || '').replace(/^@/, '').replace(/[^A-Za-z0-9_]/g, '');
      if (clean.length >= 5 && clean.length <= 32 && !tgCandidates.includes(clean)) {
        tgCandidates.push(clean);
      }
    };
    for (const h of Array.isArray(handles) ? handles : []) pushTg(h);
    if (primaryEntity && /^[A-Za-z0-9_]{5,32}$/.test(primaryEntity)) pushTg(primaryEntity);

    for (const candidate of tgCandidates.slice(0, 1)) {
      tasks.push((async () => {
        const t0 = Date.now();
        const sUrl = `https://t.me/s/${encodeURIComponent(candidate)}`;
        const page = await readWebPage(sUrl, { timeoutMs: 4500, maxTextChars: 3500, signal, fetchImpl: doFetch });
        if (page.ok && page.telegramDetails?.exists) {
          discoveredSources.push({
            title: page.title || `@${candidate} Telegram`,
            domain: 't.me',
            url: page.finalUrl || sUrl,
            snippet: sanitizeUntrustedWebText(page.description || page.mainText, 360),
            rawText: page.mainText,
            hasFullText: true,
            contentDepth: page.metadataOnly ? 'metadata_only' : 'page_text',
            sourceType: 'web',
            provider: 'telegram_public_probe',
            publishedAt: page.publishedAt || ''
          });
          traceEntries.push({
            stage: 'platform_probe',
            provider: 'telegram_public_probe',
            query: sUrl,
            resultsReceived: 1,
            status: 'ok',
            durationMs: Date.now() - t0
          });
          return;
        }
        // Fallback check on t.me/<candidate> (for personal accounts/groups without /s/ public channel history)
        const pUrl = `https://t.me/${encodeURIComponent(candidate)}`;
        const profilePage = await readWebPage(pUrl, { timeoutMs: 4500, maxTextChars: 2500, signal, fetchImpl: doFetch });
        if (profilePage.ok && profilePage.telegramDetails?.exists) {
          discoveredSources.push({
            title: profilePage.title || `@${candidate} Telegram`,
            domain: 't.me',
            url: profilePage.finalUrl || pUrl,
            snippet: sanitizeUntrustedWebText(profilePage.description || profilePage.mainText, 360),
            rawText: profilePage.mainText,
            hasFullText: true,
            contentDepth: profilePage.metadataOnly ? 'metadata_only' : 'page_text',
            sourceType: 'web',
            provider: 'telegram_public_probe'
          });
          traceEntries.push({
            stage: 'platform_probe',
            provider: 'telegram_public_probe',
            query: pUrl,
            resultsReceived: 1,
            status: 'ok',
            durationMs: Date.now() - t0
          });
        } else {
          traceEntries.push({
            stage: 'platform_probe',
            provider: 'telegram_public_probe',
            query: pUrl,
            resultsReceived: 0,
            status: profilePage.errorCode || page.errorCode || 'source_unavailable',
            durationMs: Date.now() - t0
          });
        }
      })());
    }
  }

  // 2. GitLab Public Projects API search
  if (enableGitLab && primaryEntity && !signal?.aborted) {
    tasks.push((async () => {
      const t0 = Date.now();
      const glUrl = `https://gitlab.com/api/v4/projects?search=${encodeURIComponent(primaryEntity)}&per_page=3&order_by=last_activity_at`;
      const glRes = await fetchJsonBounded(glUrl);
      if (glRes.ok && Array.isArray(glRes.data)) {
        for (const proj of glRes.data.slice(0, 3)) {
          if (!proj?.web_url) continue;
          discoveredSources.push({
            title: sanitizeUntrustedWebText(proj.name_with_namespace || proj.path_with_namespace || proj.name, 140),
            domain: extractDomainFromUrl(proj.web_url) || 'gitlab.com',
            url: String(proj.web_url),
            snippet: sanitizeUntrustedWebText(proj.description || `GitLab repository ${proj.path_with_namespace || ''}`, 320),
            rawText: sanitizeUntrustedWebText(`${proj.name_with_namespace || ''} ${proj.description || ''} ${Array.isArray(proj.topics) ? proj.topics.join(' ') : ''}`, 800),
            hasFullText: true,
            contentDepth: 'page_text',
            sourceType: 'web',
            provider: 'gitlab_public_api',
            publishedAt: String(proj.last_activity_at || '').slice(0, 10)
          });
        }
        traceEntries.push({
          stage: 'platform_probe',
          provider: 'gitlab_public_api',
          query: primaryEntity,
          resultsReceived: glRes.data.length,
          status: glRes.data.length > 0 ? 'ok' : 'empty',
          durationMs: Date.now() - t0
        });
      } else {
        traceEntries.push({
          stage: 'platform_probe',
          provider: 'gitlab_public_api',
          query: primaryEntity,
          resultsReceived: 0,
          status: glRes.errorCode || 'failed',
          durationMs: Date.now() - t0
        });
      }
    })());
  }

  // 3. Reddit Public Search JSON (only when explicitly requested or enabled)
  if (enableReddit && primaryEntity && !signal?.aborted) {
    tasks.push((async () => {
      const t0 = Date.now();
      const rdUrl = `https://www.reddit.com/search.json?q=${encodeURIComponent(primaryEntity)}&limit=3&sort=relevance`;
      const rdRes = await fetchJsonBounded(rdUrl);
      const children = Array.isArray(rdRes.data?.data?.children) ? rdRes.data.data.children : [];
      if (rdRes.ok && children.length > 0) {
        for (const ch of children.slice(0, 3)) {
          const post = ch?.data;
          if (!post?.permalink) continue;
          const postUrl = `https://www.reddit.com${post.permalink}`;
          discoveredSources.push({
            title: sanitizeUntrustedWebText(post.title || postUrl, 160),
            domain: 'reddit.com',
            url: postUrl,
            snippet: sanitizeUntrustedWebText(post.selftext || `r/${post.subreddit || 'reddit'} discussion`, 320),
            rawText: sanitizeUntrustedWebText(`${post.title || ''} ${post.selftext || ''}`, 1200),
            hasFullText: Boolean(post.selftext),
            contentDepth: post.selftext ? 'page_text' : 'index_snippet_only',
            sourceType: 'web',
            provider: 'reddit_public_json',
            publishedAt: post.created_utc ? new Date(Number(post.created_utc) * 1000).toISOString().slice(0, 10) : ''
          });
        }
      }
      traceEntries.push({
        stage: 'platform_probe',
        provider: 'reddit_public_json',
        query: primaryEntity,
        resultsReceived: children.length,
        status: rdRes.ok ? (children.length > 0 ? 'ok' : 'empty') : (rdRes.errorCode || 'failed'),
        durationMs: Date.now() - t0
      });
    })());
  }

  await Promise.all(tasks);
  return { discoveredSources, traceEntries };
}
