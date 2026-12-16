// Shared GitHub REST & Git Data API client for Chat Ocong Workspace
// Compatible with both Node.js (Express) and Cloudflare Workers (ESM).

import {
  WORKSPACE_MAX_FILE_BYTES,
  WORKSPACE_MAX_FILES_PER_PROJECT,
  normalizeProjectPath,
  detectLanguageFromPath
} from './workspace-shared.js';

const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_USER_AGENT = 'Chat-Ocong-Workspace/1.0';
const GITHUB_API_VERSION = '2022-11-28';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });

export function isValidGitHubOwner(val) {
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(String(val || '').trim());
}

export function isValidGitHubRepo(val) {
  const s = String(val || '').trim();
  if (!s || s === '.' || s === '..' || s.length > 100) return false;
  return /^[A-Za-z0-9._-]+$/.test(s);
}

export function isValidGitHubBranch(val) {
  const s = String(val || '').trim();
  if (!s || s.length > 200) return false;
  if (s.includes('..') || s.startsWith('/') || s.endsWith('/') || /[\x00-\x1f\x7f\s~^:?*[\]\\]/.test(s)) {
    return false;
  }
  return true;
}

export function utf8ToBase64(text) {
  const bytes = textEncoder.encode(String(text ?? ''));
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function looksBinaryUint8(bytes) {
  if (!bytes || bytes.length === 0) return false;
  const sampleLen = Math.min(bytes.length, 4096);
  let controlCount = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 7 || (b > 13 && b < 32)) controlCount += 1;
  }
  return controlCount / sampleLen > 0.15;
}

function buildGitHubHeaders(token, extra = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': GITHUB_USER_AGENT,
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
    ...extra
  };
  if (token) {
    headers.Authorization = `Bearer ${String(token).trim()}`;
  }
  return headers;
}

async function githubJsonRequest(url, { token, method = 'GET', body, fetchImpl = fetch } = {}) {
  const res = await fetchImpl(url, {
    method,
    headers: buildGitHubHeaders(
      token,
      body !== undefined ? { 'Content-Type': 'application/json' } : {}
    ),
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await res.text().catch(() => '');
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  return {
    ok: res.ok,
    status: res.status,
    headers: res.headers,
    data,
    rawText: text
  };
}

function mapGitHubErrorMessage(res, fallback) {
  const apiMsg = String(res?.data?.message || '').trim();
  if (res?.status === 401) {
    return 'Token GitHub tidak valid atau sudah kedaluwarsa. Silakan perbarui token GitHub Anda.';
  }
  if (res?.status === 403) {
    if (/rate limit/i.test(apiMsg)) {
      return 'Batas rate limit API GitHub tercapai. Coba lagi beberapa menit lagi.';
    }
    return apiMsg || 'Akses ditolak GitHub. Pastikan token memiliki scope "repo".';
  }
  if (res?.status === 404) {
    return apiMsg || 'Repository, branch, atau resource GitHub tidak ditemukan.';
  }
  return apiMsg || fallback || `GitHub API mengembalikan status ${res?.status || 500}.`;
}

export function sanitizeGitHubRepoMeta(raw) {
  const owner = String(raw?.owner?.login || '').trim();
  const name = String(raw?.name || '').trim();
  return {
    id: Number(raw?.id || 0),
    owner,
    name,
    fullName: String(raw?.full_name || (owner && name ? `${owner}/${name}` : '')).trim(),
    isPrivate: Boolean(raw?.private),
    defaultBranch: String(raw?.default_branch || 'main').trim() || 'main',
    description: String(raw?.description || '').trim().slice(0, 240),
    htmlUrl: String(raw?.html_url || '').trim(),
    updatedAt: String(raw?.updated_at || raw?.pushed_at || '').trim()
  };
}

export async function fetchGitHubUser(token, fetchImpl = fetch) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    throw new Error('Token GitHub tidak boleh kosong.');
  }
  const res = await githubJsonRequest(`${GITHUB_API_BASE}/user`, {
    token: cleanToken,
    fetchImpl
  });
  if (!res.ok || !res.data?.login) {
    const err = new Error(mapGitHubErrorMessage(res, 'Gagal memverifikasi akun GitHub.'));
    err.statusCode = res.status === 401 || res.status === 403 ? 401 : 502;
    throw err;
  }
  const scopesHeader =
    (typeof res.headers?.get === 'function' ? res.headers.get('x-oauth-scopes') : '') || '';
  return {
    githubUserId: String(res.data.id ?? ''),
    login: String(res.data.login || '').trim(),
    name: String(res.data.name || res.data.login || '').trim(),
    avatarUrl: String(res.data.avatar_url || '').trim(),
    scope: String(scopesHeader || '').trim()
  };
}

export async function listGitHubRepos(
  token,
  { query = '', page = 1, perPage = 60 } = {},
  fetchImpl = fetch
) {
  const safePerPage = Math.max(1, Math.min(100, Number(perPage) || 60));
  const safePage = Math.max(1, Math.min(10, Number(page) || 1));
  const url = `${GITHUB_API_BASE}/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&direction=desc&per_page=${safePerPage}&page=${safePage}`;
  const res = await githubJsonRequest(url, { token, fetchImpl });
  if (!res.ok || !Array.isArray(res.data)) {
    const err = new Error(mapGitHubErrorMessage(res, 'Gagal mengambil daftar repository GitHub.'));
    err.statusCode = res.status === 401 ? 401 : 502;
    throw err;
  }
  const q = String(query || '').trim().toLowerCase();
  const mapped = res.data.map(sanitizeGitHubRepoMeta).filter((r) => r.owner && r.name);
  if (!q) return mapped;
  return mapped.filter(
    (r) =>
      r.fullName.toLowerCase().includes(q) ||
      r.description.toLowerCase().includes(q)
  );
}

export async function fetchGitHubRepoInfo(token, owner, repo, fetchImpl = fetch) {
  if (!isValidGitHubOwner(owner) || !isValidGitHubRepo(repo)) {
    const err = new Error('Nama owner atau repository GitHub tidak valid.');
    err.statusCode = 400;
    throw err;
  }
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const res = await githubJsonRequest(url, { token, fetchImpl });
  if (!res.ok || !res.data?.name) {
    const err = new Error(mapGitHubErrorMessage(res, 'Repository GitHub tidak ditemukan.'));
    err.statusCode = res.status === 404 ? 404 : (res.status === 401 ? 401 : 502);
    throw err;
  }
  return sanitizeGitHubRepoMeta(res.data);
}

export async function listGitHubBranches(token, owner, repo, fetchImpl = fetch) {
  const repoInfo = await fetchGitHubRepoInfo(token, owner, repo, fetchImpl);
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`;
  const res = await githubJsonRequest(url, { token, fetchImpl });
  if (!res.ok || !Array.isArray(res.data)) {
    const err = new Error(mapGitHubErrorMessage(res, 'Gagal mengambil daftar branch GitHub.'));
    err.statusCode = res.status === 401 ? 401 : 502;
    throw err;
  }
  const branches = res.data
    .map((b) => ({
      name: String(b?.name || '').trim(),
      commitSha: String(b?.commit?.sha || '').trim(),
      isProtected: Boolean(b?.protected)
    }))
    .filter((b) => b.name);

  if (branches.length === 0 && repoInfo.defaultBranch) {
    return {
      repo: repoInfo,
      branches: [{ name: repoInfo.defaultBranch, commitSha: '', isProtected: false }]
    };
  }
  return { repo: repoInfo, branches };
}

async function runWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = cursor;
        cursor += 1;
        if (idx >= items.length) break;
        results[idx] = await fn(items[idx], idx);
      }
    })
  );
  return results;
}

/**
 * @param {string} token
 * @param {{ owner?: string, repo?: string, branch?: string, maxFiles?: number, maxFileBytes?: number }} [options]
 * @param {typeof fetch} [fetchImpl]
 */
export async function pullGitHubRepoFiles(
  token,
  { owner = '', repo = '', branch = '', maxFiles = WORKSPACE_MAX_FILES_PER_PROJECT, maxFileBytes = WORKSPACE_MAX_FILE_BYTES } = {},
  fetchImpl = fetch
) {
  const repoInfo = await fetchGitHubRepoInfo(token, owner, repo, fetchImpl);
  const targetBranch = String(branch || repoInfo.defaultBranch || 'main').trim();
  if (!isValidGitHubBranch(targetBranch)) {
    const err = new Error('Nama branch GitHub tidak valid.');
    err.statusCode = 400;
    throw err;
  }

  const refUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(targetBranch)}`;
  const refRes = await githubJsonRequest(refUrl, { token, fetchImpl });

  if (refRes.status === 409 || (refRes.status === 404 && /empty/i.test(String(refRes.data?.message || '')))) {
    return {
      owner: repoInfo.owner,
      repo: repoInfo.name,
      fullName: repoInfo.fullName,
      branch: targetBranch,
      defaultBranch: repoInfo.defaultBranch,
      isPrivate: repoInfo.isPrivate,
      commitSha: '',
      emptyRepo: true,
      files: [],
      skipped: [],
      truncated: false
    };
  }

  if (!refRes.ok || !refRes.data?.object?.sha) {
    const err = new Error(mapGitHubErrorMessage(refRes, `Branch "${targetBranch}" tidak ditemukan di repository.`));
    err.statusCode = refRes.status === 404 ? 404 : (refRes.status === 401 ? 401 : 502);
    throw err;
  }

  const commitSha = String(refRes.data.object.sha).trim();
  const treeUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(commitSha)}?recursive=1`;
  const treeRes = await githubJsonRequest(treeUrl, { token, fetchImpl });

  if (!treeRes.ok || !Array.isArray(treeRes.data?.tree)) {
    const err = new Error(mapGitHubErrorMessage(treeRes, 'Gagal membaca struktur file repository GitHub.'));
    err.statusCode = treeRes.status === 401 ? 401 : 502;
    throw err;
  }

  const skipped = [];
  const candidates = [];

  for (const entry of treeRes.data.tree) {
    if (entry?.type !== 'blob') continue;
    const rawPath = String(entry.path || '');
    const cleanPath = normalizeProjectPath(rawPath);
    if (!cleanPath) {
      skipped.push({ path: rawPath, reason: 'unsupported_or_forbidden_path' });
      continue;
    }
    const size = Number(entry.size || 0);
    if (size > maxFileBytes) {
      skipped.push({ path: cleanPath, reason: 'exceeds_max_file_bytes' });
      continue;
    }
    if (candidates.length >= maxFiles) {
      skipped.push({ path: cleanPath, reason: 'exceeds_max_project_files' });
      continue;
    }
    candidates.push({
      path: cleanPath,
      sha: String(entry.sha || '').trim(),
      size
    });
  }

  const loaded = await runWithConcurrency(candidates, 6, async (item) => {
    const blobUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(item.sha)}`;
    const blobRes = await githubJsonRequest(blobUrl, { token, fetchImpl });
    if (!blobRes.ok || blobRes.data?.content === undefined) {
      skipped.push({ path: item.path, reason: 'blob_fetch_failed' });
      return null;
    }
    let bytes;
    try {
      bytes = base64ToUint8(blobRes.data.content);
    } catch {
      skipped.push({ path: item.path, reason: 'invalid_base64' });
      return null;
    }
    if (bytes.byteLength > maxFileBytes) {
      skipped.push({ path: item.path, reason: 'exceeds_max_file_bytes' });
      return null;
    }
    if (looksBinaryUint8(bytes)) {
      skipped.push({ path: item.path, reason: 'binary_file' });
      return null;
    }
    const content = textDecoder.decode(bytes);
    return {
      path: item.path,
      content,
      language: detectLanguageFromPath(item.path),
      size_bytes: bytes.byteLength
    };
  });

  const files = loaded.filter(Boolean).sort((a, b) => a.path.localeCompare(b.path));

  return {
    owner: repoInfo.owner,
    repo: repoInfo.name,
    fullName: repoInfo.fullName,
    branch: targetBranch,
    defaultBranch: repoInfo.defaultBranch,
    isPrivate: repoInfo.isPrivate,
    commitSha,
    emptyRepo: false,
    files,
    skipped,
    truncated: Boolean(treeRes.data?.truncated) || skipped.some((s) => s.reason === 'exceeds_max_project_files')
  };
}

/**
 * @param {string} token
 * @param {{ owner?: string, repo?: string, branch?: string, message?: string, files?: Array<{ path: string, content: string }>, deleteMissing?: boolean }} [options]
 * @param {typeof fetch} [fetchImpl]
 */
export async function pushWorkspaceFilesToGitHub(
  token,
  { owner = '', repo = '', branch = '', message = '', files = [], deleteMissing = false } = {},
  fetchImpl = fetch
) {
  const repoInfo = await fetchGitHubRepoInfo(token, owner, repo, fetchImpl);
  const targetBranch = String(branch || repoInfo.defaultBranch || 'main').trim();
  if (!isValidGitHubBranch(targetBranch)) {
    const err = new Error('Nama branch tujuan GitHub tidak valid.');
    err.statusCode = 400;
    throw err;
  }

  const commitMessage = String(message || 'Update dari Chat Ocong Workspace').trim().slice(0, 300)
    || 'Update dari Chat Ocong Workspace';

  const normalizedFiles = [];
  const seenPaths = new Set();
  for (const f of Array.isArray(files) ? files : []) {
    const cleanPath = normalizeProjectPath(f?.path || '');
    if (!cleanPath || seenPaths.has(cleanPath)) continue;
    const content = String(f?.content ?? '');
    const sizeBytes = textEncoder.encode(content).byteLength;
    if (sizeBytes > WORKSPACE_MAX_FILE_BYTES) {
      const err = new Error(`File "${cleanPath}" melebihi batas maksimal ${WORKSPACE_MAX_FILE_BYTES} bytes.`);
      err.statusCode = 400;
      throw err;
    }
    seenPaths.add(cleanPath);
    normalizedFiles.push({ path: cleanPath, content });
  }

  if (normalizedFiles.length === 0) {
    const err = new Error('Tidak ada file valid di workspace untuk di-push ke GitHub.');
    err.statusCode = 400;
    throw err;
  }

  const baseApi = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const targetRefRes = await githubJsonRequest(
    `${baseApi}/git/ref/heads/${encodeURIComponent(targetBranch)}`,
    { token, fetchImpl }
  );

  let parentCommitSha = '';
  let parentTreeSha = '';
  let branchExists = false;
  let remainingFiles = normalizedFiles;

  if (targetRefRes.ok && targetRefRes.data?.object?.sha) {
    branchExists = true;
    parentCommitSha = String(targetRefRes.data.object.sha).trim();
    const commitRes = await githubJsonRequest(
      `${baseApi}/git/commits/${encodeURIComponent(parentCommitSha)}`,
      { token, fetchImpl }
    );
    if (!commitRes.ok || !commitRes.data?.tree?.sha) {
      const err = new Error(mapGitHubErrorMessage(commitRes, 'Gagal membaca commit induk di GitHub.'));
      err.statusCode = 502;
      throw err;
    }
    parentTreeSha = String(commitRes.data.tree.sha).trim();
  } else if (targetRefRes.status === 409 || (targetRefRes.status === 404 && /empty/i.test(String(targetRefRes.data?.message || '')))) {
    // Completely empty repository: initialize repository with the first file via Contents API
    const first = normalizedFiles[0];
    const encodedFirstPath = first.path.split('/').map(encodeURIComponent).join('/');
    const initRes = await githubJsonRequest(`${baseApi}/contents/${encodedFirstPath}`, {
      token,
      method: 'PUT',
      body: {
        message: normalizedFiles.length === 1 ? commitMessage : `Initialize repository (${first.path})`,
        content: utf8ToBase64(first.content),
        branch: targetBranch
      },
      fetchImpl
    });
    if (!initRes.ok || !initRes.data?.commit?.sha) {
      const err = new Error(mapGitHubErrorMessage(initRes, 'Gagal menginisialisasi repository GitHub yang kosong.'));
      err.statusCode = initRes.status === 401 || initRes.status === 403 ? initRes.status : 502;
      throw err;
    }
    const initSha = String(initRes.data.commit.sha).trim();
    const initHtmlUrl = String(initRes.data.commit.html_url || `${repoInfo.htmlUrl}/commit/${initSha}`).trim();
    if (normalizedFiles.length === 1) {
      return {
        owner: repoInfo.owner,
        repo: repoInfo.name,
        fullName: repoInfo.fullName,
        branch: targetBranch,
        defaultBranch: repoInfo.defaultBranch,
        isPrivate: repoInfo.isPrivate,
        commitSha: initSha,
        commitUrl: initHtmlUrl,
        filesPushed: 1
      };
    }
    branchExists = true;
    parentCommitSha = initSha;
    parentTreeSha = String(initRes.data.commit?.tree?.sha || '').trim();
    if (!parentTreeSha) {
      const commitRes = await githubJsonRequest(`${baseApi}/git/commits/${encodeURIComponent(parentCommitSha)}`, { token, fetchImpl });
      parentTreeSha = String(commitRes.data?.tree?.sha || '').trim();
    }
    remainingFiles = normalizedFiles.slice(1);
  } else if (targetRefRes.status === 404) {
    // Repository is non-empty, but targetBranch does not exist yet — fork from default_branch
    const defRefRes = await githubJsonRequest(
      `${baseApi}/git/ref/heads/${encodeURIComponent(repoInfo.defaultBranch)}`,
      { token, fetchImpl }
    );
    if (defRefRes.ok && defRefRes.data?.object?.sha) {
      parentCommitSha = String(defRefRes.data.object.sha).trim();
      const commitRes = await githubJsonRequest(
        `${baseApi}/git/commits/${encodeURIComponent(parentCommitSha)}`,
        { token, fetchImpl }
      );
      if (!commitRes.ok || !commitRes.data?.tree?.sha) {
        const err = new Error(mapGitHubErrorMessage(commitRes, 'Gagal membaca commit default branch di GitHub.'));
        err.statusCode = 502;
        throw err;
      }
      parentTreeSha = String(commitRes.data.tree.sha).trim();
    } else {
      // Fallback: treat as empty repo bootstrap
      const first = normalizedFiles[0];
      const encodedFirstPath = first.path.split('/').map(encodeURIComponent).join('/');
      const initRes = await githubJsonRequest(`${baseApi}/contents/${encodedFirstPath}`, {
        token,
        method: 'PUT',
        body: {
          message: commitMessage,
          content: utf8ToBase64(first.content),
          branch: targetBranch
        },
        fetchImpl
      });
      if (!initRes.ok || !initRes.data?.commit?.sha) {
        const err = new Error(mapGitHubErrorMessage(initRes, `Gagal membuat branch "${targetBranch}" di GitHub.`));
        err.statusCode = 502;
        throw err;
      }
      const initSha = String(initRes.data.commit.sha).trim();
      if (normalizedFiles.length === 1) {
        return {
          owner: repoInfo.owner,
          repo: repoInfo.name,
          fullName: repoInfo.fullName,
          branch: targetBranch,
          defaultBranch: repoInfo.defaultBranch,
          isPrivate: repoInfo.isPrivate,
          commitSha: initSha,
          commitUrl: String(initRes.data.commit.html_url || `${repoInfo.htmlUrl}/commit/${initSha}`),
          filesPushed: 1
        };
      }
      branchExists = true;
      parentCommitSha = initSha;
      parentTreeSha = String(initRes.data.commit?.tree?.sha || '').trim();
      remainingFiles = normalizedFiles.slice(1);
    }
  } else {
    const err = new Error(mapGitHubErrorMessage(targetRefRes, `Gagal memeriksa branch "${targetBranch}".`));
    err.statusCode = targetRefRes.status === 401 ? 401 : 502;
    throw err;
  }

  const blobEntries = await runWithConcurrency(remainingFiles, 6, async (file) => {
    const blobRes = await githubJsonRequest(`${baseApi}/git/blobs`, {
      token,
      method: 'POST',
      body: {
        content: utf8ToBase64(file.content),
        encoding: 'base64'
      },
      fetchImpl
    });
    if (!blobRes.ok || !blobRes.data?.sha) {
      const err = new Error(mapGitHubErrorMessage(blobRes, `Gagal mengunggah blob "${file.path}" ke GitHub.`));
      err.statusCode = 502;
      throw err;
    }
    return {
      path: file.path,
      mode: '100644',
      type: 'blob',
      sha: String(blobRes.data.sha).trim()
    };
  });

  const treePayload = deleteMissing || !parentTreeSha
    ? { tree: blobEntries }
    : { base_tree: parentTreeSha, tree: blobEntries };

  const treeRes = await githubJsonRequest(`${baseApi}/git/trees`, {
    token,
    method: 'POST',
    body: treePayload,
    fetchImpl
  });
  if (!treeRes.ok || !treeRes.data?.sha) {
    const err = new Error(mapGitHubErrorMessage(treeRes, 'Gagal membuat Git tree di GitHub.'));
    err.statusCode = 502;
    throw err;
  }

  const commitRes = await githubJsonRequest(`${baseApi}/git/commits`, {
    token,
    method: 'POST',
    body: {
      message: commitMessage,
      tree: String(treeRes.data.sha).trim(),
      parents: parentCommitSha ? [parentCommitSha] : []
    },
    fetchImpl
  });
  if (!commitRes.ok || !commitRes.data?.sha) {
    const err = new Error(mapGitHubErrorMessage(commitRes, 'Gagal membuat commit di GitHub.'));
    err.statusCode = 502;
    throw err;
  }

  const newCommitSha = String(commitRes.data.sha).trim();

  if (branchExists) {
    const updateRefRes = await githubJsonRequest(
      `${baseApi}/git/refs/heads/${encodeURIComponent(targetBranch)}`,
      {
        token,
        method: 'PATCH',
        body: { sha: newCommitSha, force: false },
        fetchImpl
      }
    );
    if (!updateRefRes.ok) {
      const err = new Error(mapGitHubErrorMessage(updateRefRes, `Gagal memperbarui branch "${targetBranch}" (pastikan tidak ada konflik fast-forward).`));
      err.statusCode = updateRefRes.status === 422 ? 409 : 502;
      throw err;
    }
  } else {
    const createRefRes = await githubJsonRequest(`${baseApi}/git/refs`, {
      token,
      method: 'POST',
      body: {
        ref: `refs/heads/${targetBranch}`,
        sha: newCommitSha
      },
      fetchImpl
    });
    if (!createRefRes.ok) {
      const err = new Error(mapGitHubErrorMessage(createRefRes, `Gagal membuat branch "${targetBranch}" di GitHub.`));
      err.statusCode = 502;
      throw err;
    }
  }

  return {
    owner: repoInfo.owner,
    repo: repoInfo.name,
    fullName: repoInfo.fullName,
    branch: targetBranch,
    defaultBranch: repoInfo.defaultBranch,
    isPrivate: repoInfo.isPrivate,
    commitSha: newCommitSha,
    commitUrl: String(commitRes.data.html_url || `${repoInfo.htmlUrl}/commit/${newCommitSha}`),
    filesPushed: normalizedFiles.length
  };
}
