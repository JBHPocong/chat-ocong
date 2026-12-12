// Chat Ocong — Frontend Configuration
// PENTING: Jangan pernah menyimpan API key atau secret di file ini.
(function (global) {
  'use strict';

  const hostname = global.location ? global.location.hostname : '';
  const isLocalOrPreview =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.endsWith('.run.app');

  // Untuk deployment Netlify production, ganti PRODUCTION_WORKER_URL dengan URL Cloudflare Worker Anda,
  // misalnya: "https://chat-ocong-worker.username.workers.dev"
  const PRODUCTION_WORKER_URL = 'https://chat-ocong-worker.fadlan29fadillah.workers.dev';
  const hasConfiguredWorker =
    PRODUCTION_WORKER_URL && !PRODUCTION_WORKER_URL.includes('your-subdomain.workers.dev');

  global.CHAT_OCONG_CONFIG = Object.freeze({
    APP_NAME: 'Chat Ocong',
    AI_NAME: 'Ocong AI',
    API_BASE_URL: isLocalOrPreview || !hasConfiguredWorker ? '' : PRODUCTION_WORKER_URL,
    MAX_FILE_SIZE_BYTES: 5 * 1024 * 1024, // 5 MB
    MAX_MEDIA_SIZE_BYTES: 15 * 1024 * 1024, // 15 MB (Foto / Video)
    MAX_ZIP_FILES: 40,
    MAX_ATTACHMENT_CHARS: 85000,
    SUPPORTED_EXTENSIONS: [
      'txt', 'md', 'json', 'xml', 'html', 'css', 'js', 'ts', 'jsx', 'tsx',
      'php', 'py', 'c', 'h', 'cpp', 'java', 'go', 'rs', 'sql', 'log',
      'yaml', 'yml', 'toml', 'zip'
    ],
    SUPPORTED_IMAGE_EXTENSIONS: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
    SUPPORTED_VIDEO_EXTENSIONS: ['mp4', 'webm', 'mov', 'm4v']
  });
})(window);
