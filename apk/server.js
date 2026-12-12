// @ts-check
const http = require('http');
const fs = require('fs');
const path = require('path');

// The application dev server must always listen on port 3000 because Nginx (listening on 8080)
// proxies all frontend requests to http://localhost:3000.
const PORT = 3000;
const HOST = '0.0.0.0';

const APK_PATHS = [
  path.join(__dirname, 'app/build/outputs/apk/debug/app-debug.apk'),
  path.join(__dirname, '.build-outputs/app-debug.apk'),
];

function getApkFile() {
  for (const p of APK_PATHS) {
    if (fs.existsSync(p)) {
      try {
        const stat = fs.statSync(p);
        if (stat.isFile() && stat.size > 0) {
          return { path: p, size: stat.size, mtime: stat.mtime };
        }
      } catch {}
    }
  }
  return null;
}

const server = http.createServer((req, res) => {
  let pathname = '/';
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    pathname = url.pathname;
  } catch {
    pathname = (req.url || '/').split('?')[0] || '/';
  }

  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // Health check endpoint
  if (pathname === '/health' || pathname === '/healthz' || pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', app: 'Chat Ocong Android', port: PORT }));
    return;
  }

  // APK download endpoint
  if (pathname === '/app-debug.apk' || pathname === '/download-apk' || pathname === '/chat-ocong.apk') {
    const apk = getApkFile();
    if (!apk) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('APK debug belum tersedia. Jalankan build melalui Gradle atau GitHub Actions.');
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': apk.size,
      'Content-Disposition': 'attachment; filename="chat-ocong-debug.apk"',
      'Last-Modified': apk.mtime.toUTCString(),
      'Cache-Control': 'no-cache',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(apk.path);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Gagal membaca file APK.');
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return;
  }

  // Main UI Dashboard for AI Studio Preview iframe
  const apkInfo = getApkFile();
  const apkSizeMb = apkInfo ? (apkInfo.size / (1024 * 1024)).toFixed(1) + ' MB' : 'Not built yet';
  const apkDate = apkInfo ? apkInfo.mtime.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB' : '-';

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Chat Ocong — Android App Dashboard</title>
  <style>
    :root {
      --bg: #0f141c;
      --card: #18202c;
      --card-border: #263345;
      --text: #f0f4f8;
      --muted: #8da2ba;
      --primary: #38bdf8;
      --primary-hover: #0ea5e9;
      --success: #34d399;
      --warning: #fbbf24;
      --accent: #a855f7;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
      line-height: 1.5;
      padding: 24px 16px;
      display: flex;
      flex-direction: column;
      align-items: center;
      min-height: 100vh;
    }
    .wrapper {
      max-width: 720px;
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .header {
      text-align: center;
      padding: 12px 0 8px;
    }
    .header h1 {
      font-size: 26px;
      font-weight: 700;
      letter-spacing: -0.5px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
    }
    .header .subtitle {
      color: var(--muted);
      font-size: 14px;
      margin-top: 4px;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--card-border);
      border-radius: 14px;
      padding: 20px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.25);
    }
    .card-title {
      font-size: 16px;
      font-weight: 600;
      color: var(--primary);
      margin-bottom: 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .badge {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      padding: 4px 10px;
      border-radius: 9999px;
      background: rgba(52, 211, 153, 0.15);
      color: var(--success);
      border: 1px solid rgba(52, 211, 153, 0.3);
    }
    .download-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      background: var(--primary);
      color: #0b1118;
      font-size: 15px;
      font-weight: 700;
      text-decoration: none;
      padding: 12px 24px;
      border-radius: 10px;
      transition: background 0.2s, transform 0.1s;
      margin-top: 14px;
      width: 100%;
    }
    .download-btn:hover {
      background: var(--primary-hover);
      transform: translateY(-1px);
    }
    .info-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 10px;
      margin-top: 10px;
      font-size: 13px;
    }
    @media (min-width: 480px) {
      .info-grid { grid-template-columns: 1fr 1fr; }
    }
    .info-item {
      background: rgba(15, 20, 28, 0.5);
      padding: 10px 14px;
      border-radius: 8px;
      border: 1px solid rgba(255,255,255,0.04);
    }
    .info-label {
      color: var(--muted);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .info-value {
      color: var(--text);
      font-weight: 600;
      font-family: monospace;
      word-break: break-all;
      margin-top: 2px;
    }
    .footer {
      text-align: center;
      font-size: 12px;
      color: var(--muted);
      padding: 8px 0;
    }
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="header">
      <h1>🤖 Chat Ocong Android</h1>
      <p class="subtitle">Native Android Assistant &mdash; Ocong AI Coding Assistant</p>
    </div>

    <div class="card">
      <div class="card-title">
        <span>Build Artifact APK</span>
        <span class="badge">Siap Diunduh</span>
      </div>
      <p style="font-size: 14px; color: var(--muted);">
        Aplikasi Android Native telah dikompilasi secara sukses. Unduh file APK di bawah ini untuk dipasang di perangkat Android Anda:
      </p>
      <a href="/app-debug.apk" class="download-btn">
        <span>⬇️ Unduh Debug APK (${apkSizeMb})</span>
      </a>
      <div class="info-grid">
        <div class="info-item">
          <div class="info-label">Package Name</div>
          <div class="info-value">com.chatocong</div>
        </div>
        <div class="info-item">
          <div class="info-label">Terakhir Dibuat</div>
          <div class="info-value">${apkDate}</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>Konfigurasi Google OAuth</span>
        <span class="badge" style="background: rgba(168, 85, 247, 0.15); color: var(--accent); border-color: rgba(168, 85, 247, 0.3);">OAuth 2.0</span>
      </div>
      <div class="info-grid">
        <div class="info-item" style="grid-column: 1 / -1;">
          <div class="info-label">Web Client ID (serverClientId Backend)</div>
          <div class="info-value">490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com</div>
        </div>
        <div class="info-item" style="grid-column: 1 / -1;">
          <div class="info-label">Android Client ID (Package com.chatocong)</div>
          <div class="info-value">490492976996-f9j2cdltlghl5bvrm582qb870c8tacm9.apps.googleusercontent.com</div>
        </div>
        <div class="info-item" style="grid-column: 1 / -1;">
          <div class="info-label">Permanent Release SHA-1</div>
          <div class="info-value">21:5B:D3:AE:F2:EE:AD:CE:F8:95:1C:EF:2D:11:21:B6:0E:54:F8:93</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>Backend & Cloudflare Worker</span>
        <span class="badge" style="background: rgba(56, 189, 248, 0.15); color: var(--primary); border-color: rgba(56, 189, 248, 0.3);">Cloudflare D1</span>
      </div>
      <div class="info-grid">
        <div class="info-item" style="grid-column: 1 / -1;">
          <div class="info-label">Worker Endpoint</div>
          <div class="info-value">https://chat-ocong-worker.fadlan29fadillah.workers.dev/</div>
        </div>
        <div class="info-item" style="grid-column: 1 / -1;">
          <div class="info-label">Native Google Endpoint</div>
          <div class="info-value">POST /api/auth/google/native (ID Token JWT exchange)</div>
        </div>
      </div>
    </div>

    <div class="footer">
      Chat Ocong &bull; Google Credential Manager &bull; Jetpack Compose &bull; Kotlin 2.4 &bull; Android 14+
    </div>
  </div>
</body>
</html>`;

  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
  });
  res.end(html);
});

server.listen(PORT, HOST, () => {
  console.log(`[INFO] Chat Ocong Android dev server listening on http://${HOST}:${PORT}`);
});
