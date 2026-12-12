// Conversation Title Normalization & Deterministic Per-User Unique Title Allocator
// Enforces case-insensitive, whitespace-normalized uniqueness per user_id:
// e.g. "Halo" -> "Halo (2)" -> "Halo (3)", filling the smallest unused numeric gap ("Halo", "Halo (2)", "Halo (4)" -> "Halo (3)").
// Leaves legacy duplicate rows untouched without destructive migration.

export const MAX_CONVERSATION_TITLE_LENGTH = 120;

/**
 * Normalize whitespace and bound title length safely (preserving capitalization).
 * @param {unknown} rawTitle
 * @param {string} [fallback='Obrolan Baru']
 * @returns {string}
 */
export function normalizeConversationTitle(rawTitle, fallback = 'Obrolan Baru') {
  const collapsed = String(rawTitle ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!collapsed) return fallback;
  return collapsed.slice(0, MAX_CONVERSATION_TITLE_LENGTH).trim() || fallback;
}

/**
 * Produce canonical comparison key (case-insensitive, normalized whitespace).
 * @param {unknown} title
 * @returns {string}
 */
export function normalizeTitleKey(title) {
  return String(title ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Build candidate title with ` (N)` suffix strictly within MAX_CONVERSATION_TITLE_LENGTH.
 * @param {string} baseTitle
 * @param {number} index
 * @returns {string}
 */
function buildSuffixedTitle(baseTitle, index) {
  if (index <= 1) return baseTitle;
  const suffix = ` (${index})`;
  const maxBaseLen = Math.max(1, MAX_CONVERSATION_TITLE_LENGTH - suffix.length);
  const clippedBase = baseTitle.slice(0, maxBaseLen).trimEnd();
  return `${clippedBase || 'Chat'}${suffix}`;
}

/**
 * Given a requested title and a list/set of existing titles for the same user,
 * returns the exact base title if unused, or the smallest available `Base (N)` (starting at 2)
 * so deleted or missing gaps are filled deterministically.
 *
 * @param {unknown} desiredTitle
 * @param {Iterable<string>} existingTitles
 * @param {string} [fallback='Obrolan Baru']
 * @returns {string}
 */
export function computeUniqueTitleFromExisting(desiredTitle, existingTitles = [], fallback = 'Obrolan Baru') {
  const base = normalizeConversationTitle(desiredTitle, fallback);
  const usedKeys = new Set();
  for (const t of existingTitles) {
    const key = normalizeTitleKey(t);
    if (key) usedKeys.add(key);
  }

  const baseKey = normalizeTitleKey(base);
  if (!usedKeys.has(baseKey)) {
    return base;
  }

  let n = 2;
  while (n < 100000) {
    const candidate = buildSuffixedTitle(base, n);
    const key = normalizeTitleKey(candidate);
    if (!usedKeys.has(key)) {
      return candidate;
    }
    n += 1;
  }
  return buildSuffixedTitle(base, Date.now() % 100000);
}

/**
 * Resolve a unique conversation title against Cloudflare D1 (async).
 * Excludes `excludeConversationId` when renaming an existing conversation.
 *
 * @param {any} db
 * @param {{ userId: number | string; desiredTitle: unknown; excludeConversationId?: string; fallback?: string }} opts
 * @returns {Promise<string>}
 */
export async function allocateUniqueConversationTitleD1(db, {
  userId,
  desiredTitle,
  excludeConversationId = '',
  fallback = 'Obrolan Baru'
} = {}) {
  const sql = excludeConversationId
    ? 'SELECT id, title FROM conversations WHERE user_id = ? AND id != ?'
    : 'SELECT id, title FROM conversations WHERE user_id = ?';
  const stmt = excludeConversationId
    ? db.prepare(sql).bind(userId, excludeConversationId)
    : db.prepare(sql).bind(userId);
  const rowsRes = await stmt.all();
  const rows = rowsRes?.results || [];
  return computeUniqueTitleFromExisting(desiredTitle, rows.map((r) => r.title), fallback);
}

/**
 * Reconcile concurrent D1 insert/update collisions if two requests inserted the same normalized title concurrently.
 * Checks if another conversation for the same user owns the same normalized title; if ours is newer (higher rowid),
 * re-allocates and updates our row cleanly.
 */
export async function reconcileConcurrentTitleD1(db, {
  userId,
  conversationId,
  assignedTitle
} = {}) {
  const targetKey = normalizeTitleKey(assignedTitle);
  if (!targetKey) return assignedTitle;
  const rowsRes = await db.prepare(
    'SELECT id, rowid AS row_id, title FROM conversations WHERE user_id = ? ORDER BY rowid ASC'
  ).bind(userId).all();
  const rows = rowsRes?.results || [];
  const sameKeyRows = rows.filter((r) => normalizeTitleKey(r.title) === targetKey);
  if (sameKeyRows.length <= 1) return assignedTitle;

  const firstOwner = sameKeyRows[0];
  if (firstOwner.id === conversationId) return assignedTitle;

  // Another concurrent insert beat us -> re-allocate cleanly excluding our row
  const otherTitles = rows.filter((r) => r.id !== conversationId).map((r) => r.title);
  const nextUnique = computeUniqueTitleFromExisting(assignedTitle, otherTitles);
  await db.prepare('UPDATE conversations SET title = ? WHERE id = ? AND user_id = ?')
    .bind(nextUnique, conversationId, userId)
    .run();
  return nextUnique;
}

/**
 * Resolve a unique conversation title synchronously against Node `node:sqlite`.
 * Caller can wrap inside `BEGIN IMMEDIATE` transaction for atomic concurrency safety.
 *
 * @param {any} db
 * @param {{ userId: number | string; desiredTitle: unknown; excludeConversationId?: string; fallback?: string }} opts
 * @returns {string}
 */
export function allocateUniqueConversationTitleSqlite(db, {
  userId,
  desiredTitle,
  excludeConversationId = '',
  fallback = 'Obrolan Baru'
} = {}) {
  const rows = excludeConversationId
    ? db.prepare('SELECT id, title FROM conversations WHERE user_id = ? AND id != ?').all(userId, excludeConversationId)
    : db.prepare('SELECT id, title FROM conversations WHERE user_id = ?').all(userId);
  return computeUniqueTitleFromExisting(desiredTitle, (rows || []).map((r) => r.title), fallback);
}
