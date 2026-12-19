# Chat Ocong Local Companion

Bridge terminal lokal yang aman (hanya bind ke `127.0.0.1`) untuk menghubungkan Workspace **Chat Ocong Web/APK** langsung ke **shell asli sistem operasi di perangkat Anda** — tanpa menjalankan shell pengguna di Cloudflare Worker atau server publik.

## Dukungan Shell Asli per OS

| Sistem Operasi | Urutan Deteksi Otomatis | Mode Interaktif |
| --- | --- | --- |
| Linux | `$SHELL` → `bash` → `zsh` → `sh` | POSIX PTY (`python3 pty.openpty`) dengan resize & `Ctrl+C` |
| macOS | `$SHELL` → `zsh` → `bash` → `sh` | POSIX PTY (`python3 pty.openpty`) dengan resize & `Ctrl+C` |
| Windows | `pwsh.exe` → `powershell.exe` → `cmd.exe` | Interactive pipe (tidak pernah mengasumsikan Bash di Windows) |

## Cara Menjalankan

Membutuhkan **Node.js 18+** (tanpa perlu `npm install`):

```bash
cd web/local-companion
node server.mjs
```

Anda akan diminta menyetujui akses (`ketik "ya"`), lalu companion menampilkan **URL** (`http://127.0.0.1:47910`) dan **Pairing Token** sementara.

Opsi CLI:
- `--port <angka>` (default `47910`)
- `--root <folder>` — batasi direktori kerja hanya di dalam folder tertentu
- `--shell <path>` — pilih binary shell tertentu
- `--allow-origin <url>` — tambahkan origin web yang diizinkan
- `--consent` — konfirmasi akses shell secara eksplisit untuk sesi non-interaktif

## Model Keamanan

- Hanya mendengarkan di antarmuka loopback `127.0.0.1`.
- Setiap request API & WebSocket divalidasi dengan **Origin allowlist** ketat dan **Pairing Token** acak per sesi.
- Token hanya hidup di memori browser saat Anda menempelkannya dan **tidak pernah** dikirim ke server Chat Ocong atau disimpan ke disk oleh companion.
- Chat Ocong **tidak pernah** melakukan fallback diam-diam ke terminal server ketika Anda memilih mode **Local Companion**.
