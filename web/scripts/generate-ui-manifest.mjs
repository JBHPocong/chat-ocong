#!/usr/bin/env node
// Generates web/chat-ocong/frontend/ui-manifest.json with SHA-256 digests and
// optionally syncs the static frontend verbatim into apk/app/src/main/assets/web-fallback/.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BACKEND_API_VERSION,
  FEATURE_COMPAT_VERSION,
  MIN_NATIVE_VERSION_CODE,
  MIN_NATIVE_VERSION_NAME,
  OFFICIAL_WEB_ORIGIN,
  WEB_UI_VERSION
} from '../chat-ocong/backend/app-platform-config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(webRoot, '..');
const frontendDir = path.join(webRoot, 'chat-ocong', 'frontend');
const manifestPath = path.join(frontendDir, 'ui-manifest.json');
const apkFallbackDir = path.join(repoRoot, 'apk', 'app', 'src', 'main', 'assets', 'web-fallback');

const EXCLUDED_TOP_LEVEL = new Set([
  'netlify',
  'node_modules',
  '.netlify',
  '.git'
]);

const EXCLUDED_FILES = new Set([
  'netlify.toml',
  'package.json',
  'package-lock.json',
  'ui-manifest.json',
  '.DS_Store',
  'Thumbs.db'
]);

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function getContentType(relPath) {
  const ext = path.extname(relPath).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function walkFiles(dir, relPrefix = '', out = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!relPrefix && EXCLUDED_TOP_LEVEL.has(entry.name)) continue;
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      walkFiles(path.join(dir, entry.name), relPrefix ? `${relPrefix}/${entry.name}` : entry.name, out);
      continue;
    }
    if (!entry.isFile()) continue;
    if (EXCLUDED_FILES.has(entry.name) || entry.name.endsWith('.map')) continue;
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    out.push(relPath);
  }
  return out;
}

function buildManifest() {
  if (!fs.existsSync(frontendDir)) {
    throw new Error(`Frontend directory not found: ${frontendDir}`);
  }
  const relFiles = walkFiles(frontendDir);
  if (!relFiles.includes('index.html')) {
    throw new Error('Frontend index.html is missing.');
  }

  let totalBytes = 0;
  const files = relFiles.map((relPath) => {
    const absPath = path.join(frontendDir, relPath);
    const buf = fs.readFileSync(absPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    totalBytes += buf.byteLength;
    return {
      path: relPath,
      sha256,
      size: buf.byteLength,
      contentType: getContentType(relPath)
    };
  });

  const manifest = {
    schemaVersion: 1,
    origin: OFFICIAL_WEB_ORIGIN,
    entry: 'index.html',
    uiVersion: WEB_UI_VERSION,
    apiVersion: BACKEND_API_VERSION,
    featureCompatVersion: FEATURE_COMPAT_VERSION,
    minNativeVersionCode: MIN_NATIVE_VERSION_CODE,
    minNativeVersionName: MIN_NATIVE_VERSION_NAME,
    generatedAt: new Date().toISOString(),
    fileCount: files.length,
    totalBytes,
    files
  };

  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

function syncApkFallback(manifest) {
  if (fs.existsSync(apkFallbackDir)) {
    fs.rmSync(apkFallbackDir, { recursive: true, force: true });
  }
  fs.mkdirSync(apkFallbackDir, { recursive: true });
  for (const item of manifest.files) {
    const src = path.join(frontendDir, item.path);
    const dst = path.join(apkFallbackDir, item.path);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  fs.copyFileSync(manifestPath, path.join(apkFallbackDir, 'ui-manifest.json'));
}

const args = new Set(process.argv.slice(2));
const manifest = buildManifest();
console.log(
  `Generated ui-manifest.json (${manifest.uiVersion}): ${manifest.fileCount} files, ${(manifest.totalBytes / 1024).toFixed(1)} KB`
);
if (args.has('--sync-apk')) {
  syncApkFallback(manifest);
  console.log(`Synced offline fallback assets to ${path.relative(repoRoot, apkFallbackDir)}`);
}
