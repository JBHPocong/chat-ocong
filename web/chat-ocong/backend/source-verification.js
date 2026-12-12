// Source Verification, Credibility Classification, Syndication Deduplication,
// Cross-Source Fact Checking, Contradiction Detection, and Information Processing Engine.

import { extractDomainFromUrl, sanitizeUntrustedWebText } from './workspace-shared.js';

const OFFICIAL_DOCS_DOMAIN_RE = /^(?:developers?\.[a-z0-9.-]+|docs\.[a-z0-9.-]+|developer\.mozilla\.org|nodejs\.org|www\.php\.net|php\.net|docs\.python\.org|doc\.rust-lang\.org|react\.dev|typescriptlang\.org|go\.dev|kubernetes\.io|docs\.kernel\.org|man7\.org)$/i;
const GOV_OR_ACADEMIC_DOMAIN_RE = /\.(?:gov|go\.id|edu|ac\.id|mil)(?:$|\.)|^(?:who\.int|nih\.gov|pubmed\.ncbi\.nlm\.nih\.gov|cdc\.gov|arxiv\.org|nvd\.nist\.gov|cve\.org|owasp\.org|bi\.go\.id|ojk\.go\.id)$/i;
const SECONDARY_NEWS_OR_ENCYCLOPEDIA_RE = /(?:wikipedia\.org|reuters\.com|apnews\.com|bbc\.com|bbc\.co\.uk|bloomberg\.com|cnbc\.com|kompas\.com|tempo\.co|detik\.com|cnnindonesia\.com|theverge\.com|arstechnica\.com|techcrunch\.com|wired\.com|infoworld\.com|lwn\.net|phoronix\.com)$/i;
const COMMUNITY_DOMAIN_RE = /^(?:t\.me|telegram\.me|reddit\.com|www\.reddit\.com|old\.reddit\.com|stackoverflow\.com|stackexchange\.com|superuser\.com|serverfault\.com|xdaforums\.com|forum\.xda-developers\.com|news\.ycombinator\.com|dev\.to|medium\.com|gist\.github\.com)$/i;

/**
 * Normalize text tokens for fingerprint & syndication copycat detection.
 * @param {string} text
 * @returns {string[]}
 */
function tokenizeNormalized(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

/**
 * Compute Jaccard similarity between two texts based on 3-word shingles.
 * Used to detect copycat/syndicated mirrors so copied pages do not count
 * as independent verification.
 * @param {string} textA
 * @param {string} textB
 * @returns {number}
 */
export function computeTextOverlapRatio(textA, textB) {
  const wordsA = tokenizeNormalized(textA);
  const wordsB = tokenizeNormalized(textB);
  if (wordsA.length < 8 || wordsB.length < 8) return 0;

  const makeShingles = (words) => {
    const s = new Set();
    for (let i = 0; i <= words.length - 3; i += 1) {
      s.add(`${words[i]}_${words[i + 1]}_${words[i + 2]}`);
      if (s.size >= 160) break;
    }
    return s;
  };

  const setA = makeShingles(wordsA);
  const setB = makeShingles(wordsB);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersect = 0;
  for (const sh of setA) {
    if (setB.has(sh)) intersect += 1;
  }
  const union = setA.size + setB.size - intersect;
  return union > 0 ? intersect / union : 0;
}

/**
 * Classify a source into one of the 5 credibility classes:
 * 1. Primary Source
 * 2. Official Documentation
 * 3. Secondary Source
 * 4. Community Source
 * 5. Unverified Source
 *
 * @param {Object} src
 * @param {any} [analysis]
 */
export function classifySourceCredibility(src, analysis = null) {
  const url = String(src?.url || '');
  const domain = String(src?.domain || extractDomainFromUrl(url)).toLowerCase();
  const title = String(src?.title || '');
  const body = String(src?.mainText || src?.rawText || src?.snippet || '');
  const hasFullContent = Boolean(
    src?.sourceKind === 'read_webpage' ||
    src?.sourceKind === 'read_pdf' ||
    src?.sourceKind === 'github_api' ||
    src?.contentDepth === 'page_text' ||
    (src?.rawText && src.rawText.length >= 80)
  );

  let credibilityClass = 'Unverified Source';
  let credibilityScore = 0.25;

  if (!hasFullContent && src?.verificationTier !== 'primary' && src?.verificationTier !== 'secondary') {
    credibilityClass = 'Unverified Source';
    credibilityScore = 0.28;
  } else if (OFFICIAL_DOCS_DOMAIN_RE.test(domain) || /\/(?:docs?|documentation|manual|api|reference)\b/i.test(url) && !COMMUNITY_DOMAIN_RE.test(domain)) {
    credibilityClass = 'Official Documentation';
    credibilityScore = 0.92;
  } else if (
    src?.sourceKind === 'github_api' ||
    src?.sourceKind === 'read_pdf' ||
    GOV_OR_ACADEMIC_DOMAIN_RE.test(domain) ||
    domain === 'github.com' ||
    domain === 'gitlab.com' ||
    src?.verificationTier === 'primary'
  ) {
    credibilityClass = 'Primary Source';
    credibilityScore = 0.9;
  } else if (COMMUNITY_DOMAIN_RE.test(domain) || src?.telegramMeta?.isTelegramSource) {
    credibilityClass = src?.telegramMeta?.isPublicChannelPreview ? 'Primary Source' : 'Community Source';
    credibilityScore = src?.telegramMeta?.isPublicChannelPreview ? 0.78 : 0.56;
  } else if (SECONDARY_NEWS_OR_ENCYCLOPEDIA_RE.test(domain)) {
    credibilityClass = 'Secondary Source';
    credibilityScore = 0.76;
  } else if (hasFullContent) {
    credibilityClass = 'Secondary Source';
    credibilityScore = 0.62;
  }

  // Title vs Content consistency check when full text is available
  let titleContentAligned = true;
  if (hasFullContent && title.length >= 6 && body.length >= 80) {
    const titleWords = tokenizeNormalized(title).filter((w) => w.length >= 4);
    if (titleWords.length >= 2) {
      const lowerBody = body.toLowerCase();
      const matched = titleWords.filter((w) => lowerBody.includes(w)).length;
      titleContentAligned = matched >= 1;
      if (!titleContentAligned) credibilityScore = Math.max(0.2, credibilityScore - 0.22);
    }
  }

  // Check if topic entity from analysis appears in source
  const entities = Array.isArray(analysis?.specificEntities) ? analysis.specificEntities : [];
  let topicMatch = true;
  if (entities.length > 0) {
    const hay = `${title} ${url} ${body}`.toLowerCase();
    topicMatch = entities.some((e) => hay.includes(String(e).toLowerCase()));
  }

  return {
    credibilityClass,
    credibilityScore: Number(credibilityScore.toFixed(2)),
    hasFullContent,
    titleContentAligned,
    topicMatch,
    publishedAt: sanitizeUntrustedWebText(src?.publishedAt || '', 40),
    publisherDomain: domain
  };
}

/**
 * Group sources into independent clusters so syndicated/copied websites
 * (high n-gram overlap) are deduplicated and NOT counted as independent confirmation.
 *
 * @param {Array<any>} sources
 * @param {any} [analysis]
 */
export function clusterIndependentSources(sources, analysis = null) {
  const list = Array.isArray(sources) ? sources.filter((s) => s && s.url) : [];
  const clusters = [];

  for (const src of list) {
    const text = `${src.title || ''} ${src.mainText || src.rawText || src.snippet || ''}`.trim();
    const cred = classifySourceCredibility(src, analysis);
    const enriched = {
      ...src,
      credibility: cred
    };

    let attachedCluster = null;
    for (const cl of clusters) {
      const repText = cl.representativeText;
      const overlap = computeTextOverlapRatio(text, repText);
      const sameRootDomain = cl.rootDomains.has(cred.publisherDomain.replace(/^www\./, ''));
      if (overlap >= 0.45 || (sameRootDomain && overlap >= 0.2)) {
        attachedCluster = cl;
        break;
      }
    }

    if (attachedCluster) {
      attachedCluster.members.push(enriched);
      attachedCluster.isSyndicatedOrMirror = true;
    } else {
      clusters.push({
        clusterId: `cluster_${clusters.length + 1}`,
        representativeText: text,
        rootDomains: new Set([cred.publisherDomain.replace(/^www\./, '')]),
        members: [enriched],
        isSyndicatedOrMirror: false
      });
    }
  }

  return clusters;
}

/**
 * Extract verifiable numeric/version/date claims and detect potential contradictions
 * across independent source clusters.
 *
 * @param {Array<ReturnType<typeof clusterIndependentSources>[number]>} clusters
 */
export function verifyClaimsAndDetectContradictions(clusters) {
  const validClusters = Array.isArray(clusters) ? clusters : [];
  const versionMentions = [];
  const dateMentions = [];
  const negativeOrStatusSignals = [];

  for (const cl of validClusters) {
    const top = cl.members[0];
    const body = `${top.title || ''} ${top.mainText || top.rawText || top.snippet || ''}`;
    const domain = top.credibility?.publisherDomain || extractDomainFromUrl(top.url);

    const versions = Array.from(new Set(body.match(/\bv?\d+\.\d+(?:\.\d+)?(?:-[a-z0-9.]+)?\b/gi) || [])).slice(0, 5);
    for (const v of versions) {
      // Ignore trivial decimal percentages like 1.5% unless version-like
      if (/^\d+\.\d+$/.test(v) && Number.parseFloat(v) > 50) continue;
      versionMentions.push({ value: v.toLowerCase(), clusterId: cl.clusterId, domain, url: top.url });
    }

    const dates = Array.from(new Set(body.match(/\b(?:20\d{2}-\d{2}-\d{2}|\d{1,2}\s+(?:Jan(?:uari|uary)?|Feb(?:ruari|ruary)?|Mar(?:et|ch)?|Apr(?:il)?|Mei|May|Jun(?:i|e)?|Jul(?:i|y)?|Agu(?:stus)?|Aug(?:ust)?|Sep(?:tember)?|Okt(?:ober)?|Oct(?:ober)?|Nov(?:ember)?|Des(?:ember)?|Dec(?:ember)?)\s+20\d{2})\b/gi) || [])).slice(0, 4);
    for (const d of dates) {
      dateMentions.push({ value: d, clusterId: cl.clusterId, domain, url: top.url });
    }

    const isDeprecatedOrDiscontinued = /\b(?:discontinued|archived|deprecated|dihentikan|tutup|tidak\s+aktif|sudah\s+mati)\b/i.test(body);
    const isActiveOrMaintained = /\b(?:actively\s+maintained|masih\s+aktif|rilis\s+terbaru|latest\s+release|diperbarui|updated\s+recently)\b/i.test(body);
    if (isDeprecatedOrDiscontinued || isActiveOrMaintained) {
      negativeOrStatusSignals.push({
        status: isDeprecatedOrDiscontinued && !isActiveOrMaintained ? 'inactive_or_discontinued' : 'active',
        clusterId: cl.clusterId,
        domain,
        url: top.url
      });
    }
  }

  const contradictions = [];

  // Check conflicting active vs discontinued signals across independent clusters
  const activeClusters = new Set(negativeOrStatusSignals.filter((s) => s.status === 'active').map((s) => s.domain));
  const inactiveClusters = new Set(negativeOrStatusSignals.filter((s) => s.status === 'inactive_or_discontinued').map((s) => s.domain));
  if (activeClusters.size > 0 && inactiveClusters.size > 0) {
    contradictions.push({
      type: 'status_conflict',
      summary: `Perbedaan klaim status aktif (${Array.from(activeClusters).join(', ')}) vs dihentikan/arsip (${Array.from(inactiveClusters).join(', ')}).`,
      sourcesA: Array.from(activeClusters),
      sourcesB: Array.from(inactiveClusters)
    });
  }

  // Check major divergent version claims across distinct primary/secondary domains
  const uniqueMajorVersions = new Map();
  for (const vm of versionMentions) {
    if (!uniqueMajorVersions.has(vm.value)) uniqueMajorVersions.set(vm.value, new Set());
    uniqueMajorVersions.get(vm.value).add(vm.domain);
  }
  const distinctDomainsWithVersions = new Set(
    Array.from(uniqueMajorVersions.values()).flatMap((s) => Array.from(s))
  );
  if (uniqueMajorVersions.size >= 2 && distinctDomainsWithVersions.size >= 2) {
    const versionSummary = Array.from(uniqueMajorVersions.entries())
      .slice(0, 4)
      .map(([ver, doms]) => `${ver} (${Array.from(doms).slice(0, 2).join(', ')})`)
      .join(' | ');
    contradictions.push({
      type: 'version_divergence',
      summary: `Beberapa versi/angka berbeda muncul antar sumber: ${versionSummary}. Periksa mana yang rilis terbaru vs cabang lama.`
    });
  }

  // Summarize evidence tiers honestly
  const primarySources = validClusters.filter(
    (c) => c.members[0].credibility.credibilityClass === 'Primary Source' || c.members[0].credibility.credibilityClass === 'Official Documentation'
  );
  const fullTextIndependentCount = validClusters.filter((c) => c.members[0].credibility.hasFullContent).length;
  const copiedMirrorCount = validClusters.reduce((acc, c) => acc + Math.max(0, c.members.length - 1), 0);

  let verificationLevel = 'unverified';
  if (primarySources.length > 0 && fullTextIndependentCount >= 2) {
    verificationLevel = 'corroborated_with_primary';
  } else if (primarySources.length > 0) {
    verificationLevel = 'primary_supported';
  } else if (fullTextIndependentCount >= 2) {
    verificationLevel = 'multi_source_independent';
  } else if (validClusters.length === 1) {
    verificationLevel = validClusters[0].members[0].credibility.hasFullContent ? 'single_source_only' : 'unverified';
  }

  return {
    independentClusterCount: validClusters.length,
    copiedOrSyndicatedCount: copiedMirrorCount,
    primarySourceCount: primarySources.length,
    fullTextIndependentCount,
    verificationLevel,
    contradictions,
    dateMentions: dateMentions.slice(0, 8),
    versionMentions: versionMentions.slice(0, 8)
  };
}

/**
 * Extract real numeric statistics from verified source text ONLY when actual numbers exist.
 * Reports method, sample size n, and never invents figures.
 * @param {Array<any>} sources
 * @param {string} [unitFilter]
 */
export function computeGroundedNumericStats(sources, unitFilter = '') {
  const escapedFilter = String(unitFilter || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const filterSuffix = /\w$/.test(String(unitFilter || '').trim()) ? '\\b' : '';
  const values = [];
  for (const src of Array.isArray(sources) ? sources : []) {
    const text = String(src?.mainText || src?.rawText || src?.snippet || '');
    if (!text) continue;
    const re = escapedFilter
      ? new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(${escapedFilter})${filterSuffix}`, 'gi')
      : /(\d+(?:[.,]\d+)?)\s*(%|(?:persen|ms|detik|mb|gb|ribu|juta|miliar|usd|rp)\b)/gi;
    let m;
    while ((m = re.exec(text)) !== null && values.length < 30) {
      const rawNum = Number.parseFloat(m[1].replace(',', '.'));
      if (Number.isFinite(rawNum)) {
        values.push({ value: rawNum, unit: (m[2] || unitFilter || '').toLowerCase(), source: src.domain || src.url });
      }
    }
  }
  if (values.length < 2) {
    return null;
  }

  // Group by dominant unit so incompatible units aren't averaged together
  const byUnit = new Map();
  for (const item of values) {
    if (!byUnit.has(item.unit)) byUnit.set(item.unit, []);
    byUnit.get(item.unit).push(item);
  }
  let dominantUnit = '';
  let dominantItems = [];
  for (const [unit, items] of byUnit.entries()) {
    if (items.length > dominantItems.length) {
      dominantUnit = unit;
      dominantItems = items;
    }
  }
  if (dominantItems.length < 2) return null;

  const nums = dominantItems.map((i) => i.value).sort((a, b) => a - b);
  const sum = nums.reduce((a, b) => a + b, 0);
  const mean = sum / nums.length;
  const mid = Math.floor(nums.length / 2);
  const median = nums.length % 2 === 0 ? (nums[mid - 1] + nums[mid]) / 2 : nums[mid];

  return {
    unit: dominantUnit,
    sampleCount: nums.length,
    min: nums[0],
    max: nums[nums.length - 1],
    mean: Number(mean.toFixed(2)),
    median: Number(median.toFixed(2)),
    method: `Statistik deskriptif langsung dari ${nums.length} angka aktual (${dominantUnit || 'unit sama'}) pada sumber yang dibaca (tanpa interpolasi/estimasi).`
  };
}

/**
 * Build a chronological timeline from sources with explicit `publishedAt` or dated text events.
 * @param {Array<any>} sources
 */
export function buildChronologicalTimeline(sources) {
  const events = [];
  const seen = new Set();

  for (const src of Array.isArray(sources) ? sources : []) {
    const pub = String(src?.publishedAt || '').trim();
    const isoMatch = pub.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoMatch && !seen.has(`${isoMatch[1]}:${src.url}`)) {
      seen.add(`${isoMatch[1]}:${src.url}`);
      events.push({
        date: isoMatch[1],
        title: sanitizeUntrustedWebText(src.title || src.domain, 120),
        domain: src.domain || extractDomainFromUrl(src.url),
        url: src.url,
        note: sanitizeUntrustedWebText(src.snippet || '', 160)
      });
    }
  }

  events.sort((a, b) => a.date.localeCompare(b.date));
  return events.slice(0, 10);
}
