# Chat Ocong — AI Coding Assistant (Ocong AI)

Chat Ocong adalah asisten AI coding dengan tiga tingkat akses (**Gratis**, **Premium Pro**, dan **Admin Unrestricted**), verifikasi pendaftaran **OTP Gmail**, pembayaran langsung ke **DANA / QRIS Dinamis** (tanpa Midtrans), serta **Web Search Tool & External RAG** terpisah untuk akun Premium Pro dan Admin.

---

## Fitur Utama & Tier AI

| Fitur / Akses | Akun Gratis (`free`) | Premium Pro (`pro`) | Admin Unrestricted |
| :--- | :--- | :--- | :--- |
| **Provider & Model AI** | **Groq API** (`llama-3.3-70b-versatile`, fallback opsional) | **OpenAI / Gemini API** dengan fallback otomatis | **OpenAI / Gemini API** dengan fallback otomatis |
| **Aturan Coding** | Khusus debug, review, optimasi, & perbaikan kode yang dikirim | Bebas buat kode/aplikasi dari nol + debugging | Bebas total tanpa batasan topik maupun gatekeeper |
| **Web Search & External RAG** | Nonaktif | Aktif (Web Search API resmi + External RAG Vectorize/D1 terpisah) | Aktif (Web Search API resmi + External RAG Vectorize/D1 terpisah) |
| **Analisis Foto / Video** | Lampiran teks/kode | Analisis gambar & video langsung (multimodal) | Analisis gambar & video langsung (multimodal) |
| **Portal Database & Billing** | Upgrade via QRIS DANA (limit 1x / 24 jam) | Status Premium Pro aktif | Kelola user, ACC/tolak invoice DANA, & blokir spam |

---

## Struktur Project

```text
.
├── server.ts                   # Server preview/lokal Express + SQLite (Node.js)
├── .env.example                # Template environment variables (tanpa secret asli)
├── package.json                # Dependencies & script dev/build/start
└── chat-ocong/
    ├── frontend/
    │   ├── index.html          # UI (Auth + OTP Gmail, Admin Login, Chat, Portal Admin, Modals)
    │   ├── style.css           # Tema Dark & Light, responsif mobile/desktop
    │   ├── script.js           # Client auth, OTP flow, SSE streaming, Markdown, Diff Engine, QR DANA
    │   ├── config.js           # Konfigurasi URL backend produksi (tanpa secrets)
    │   ├── netlify.toml        # Konfigurasi header keamanan & CSP Netlify
    │   └── assets/             # Logo SVG, avatar, QR DANA, vendor bundle
    ├── backend/
    │   ├── worker.js           # Cloudflare Worker API (D1, R2, Groq, Gemini + Grounding, OTP, DANA)
    │   ├── wrangler.toml       # Binding D1, R2, dan environment variables Worker
    │   ├── schema.sql          # Skema tabel D1/SQLite (users, conversations, messages, payments, email_otps, dll)
    │   └── package.json        # Skrip Wrangler
    └── README.md
```

---

## 1. Persiapan Project

Pastikan sudah menginstal:
- Node.js >= 20
- Akun Cloudflare (Workers, D1, R2) untuk deployment produksi
- Akun Netlify (untuk hosting frontend statis, opsional jika tidak pakai serve dari `server.ts`)
- **Gemini API Key** (untuk Premium Pro & Admin) dan **Groq API Key** (untuk akun Gratis)

### Menjalankan Secara Lokal / Preview (Express + SQLite)

```bash
npm install
cp .env.example .env
# Isi API key & secrets di .env
npm run dev
```

Server lokal berjalan di `http://localhost:3000` dengan database SQLite otomatis di `data/chat-ocong.db`.

### Persiapan Deployment Cloudflare Worker

```bash
cd chat-ocong/backend
npm install
npx wrangler login
```

---

## 2. Setup Database Cloudflare D1

Buat database D1:

```bash
npx wrangler d1 create chat-ocong-db
```

Salin `database_id` yang muncul ke dalam `chat-ocong/backend/wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "chat-ocong-db"
database_id = "PASTE_DATABASE_ID_DISINI"
```

Jalankan migrasi schema ke database D1 remote (dan lokal jika ingin test lokal):

```bash
npx wrangler d1 execute chat-ocong-db --remote --file=./schema.sql
npx wrangler d1 execute chat-ocong-db --local --file=./schema.sql
```

> Catatan: `worker.js` dan `server.ts` juga menjalankan migrasi tambahan otomatis saat startup untuk kolom `users.premium_blocked`, `users.premium_blocked_reason`, `messages.sources_json`, dan tabel `email_otps`.

---

## 3. Setup Storage Cloudflare R2 (Opsional)

Buat bucket R2 untuk menyimpan arsip kode yang diunggah:

```bash
npx wrangler r2 bucket create chat-ocong-files
```

Pastikan binding `FILES` di `chat-ocong/backend/wrangler.toml` mengarah ke `chat-ocong-files`.

---

## 4. Setup API Keys & Secrets (AI, Auth, OTP Gmail, DANA)

Tambahkan secrets secara aman di Cloudflare Worker (`npx wrangler secret put <NAMA_SECRET>`) atau melalui panel **Secrets / `.env`** pada server Node.js. **Jangan pernah menaruh secret di `wrangler.toml`, `config.js`, atau kode frontend.**

### A. AI & Autentikasi
- `GEMINI_API_KEY`: API key Google Gemini (dipakai oleh akun **Premium Pro** & **Admin**).
- `GROQ_API_KEY`: API key Groq (dipakai oleh akun **Gratis** dengan model tunggal `GROQ_MODEL = "llama-3.3-70b-versatile"` tanpa fallback).
- `JWT_SECRET`: String acak minimal 32 karakter (contoh: `openssl rand -hex 32`).
- `ADMIN_EMAILS`: Daftar email Admin yang diizinkan (dipisahkan koma).
- `ADMIN_PASSWORD`: Password login Admin (jika belum diset di environment pada saat awal setup, Admin dapat mengaktifkan password pertama kali melalui form setup di layar **Login sebagai Admin**).

### B. Pengiriman Kode OTP Pendaftaran (Nodemailer Gmail SMTP)
Saat user baru mendaftar, server mewajibkan verifikasi **kode OTP 6 digit** (`/api/register/send-otp` -> `/api/register`) yang dikirim melalui **Nodemailer (`smtp.gmail.com`, port `465`, `secure: true`)** oleh Netlify Function (`/.netlify/functions/send-otp`) dan `server.ts`:

- `GMAIL_USER`: Alamat Gmail pengirim (dipakai sebagai auth `user` dan alamat `from`).
- `GMAIL_APP_PASSWORD`: 16 digit Google App Password dari akun Gmail tersebut (aktifkan Verifikasi 2 Langkah di Akun Google lalu buat App Password).
- **Di Netlify (`Site configuration -> Environment variables`)**: wajib isi `GMAIL_USER` dan `GMAIL_APP_PASSWORD` agar `/.netlify/functions/send-otp` bisa mengirim OTP.
- **Di Cloudflare Worker**: otomatis meneruskan permintaan kirim OTP ke `<ALLOWED_ORIGIN>/.netlify/functions/send-otp` (atau `OTP_EMAIL_WEBHOOK_URL` jika ingin diarahkan ke URL lain).

### C. Pembayaran Langsung ke DANA (Tanpa Midtrans)
- `DANA_QRIS_PAYLOAD`: String QRIS statis DANA Bisnis (`000201...`) atau URL `link.dana.id` untuk menghasilkan QRIS dinamis sesuai nominal + 3 digit kode unik (`DANA_UNIQUE_CODE="true"`).
- `DANA_CLIENT_ID`, `DANA_MERCHANT_ID`, `DANA_PRIVATE_KEY`, `DANA_IS_PRODUCTION`: Opsional jika memakai DANA Merchant Open API (SNAP QRIS MPM).
- `BILLING_WEBHOOK_SECRET`: Secret untuk verifikasi otomatis mutasi DANA melalui `POST /api/billing/webhook` (misal integrasi notifikasi HP via MacroDroid).
- `STRICT_PAYMENT_VERIFICATION`: Default `"true"` agar akun tidak otomatis naik ke Pro sebelum mutasi DANA atau Admin men-ACC pembayaran.

Contoh perintah set secret di Cloudflare Worker:

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put JWT_SECRET
npx wrangler secret put DANA_QRIS_PAYLOAD
npx wrangler secret put BILLING_WEBHOOK_SECRET
```

---

## 5. Konfigurasi CORS (`ALLOWED_ORIGIN`) & Deploy Worker

Edit `chat-ocong/backend/wrangler.toml` pada bagian `[vars]`:

```toml
[vars]
ALLOWED_ORIGIN = "https://nama-project.netlify.app"
GEMINI_MODEL = "gemini-4-hydrogen"
GEMINI_FALLBACK_MODEL = "gemini-3.1-flash-lite"
GROQ_MODEL = "llama-3.3-70b-versatile"
PREMIUM_PRICE_IDR = "49000"
QRIS_MERCHANT_NAME = "OCONG AI PRO"
STRICT_PAYMENT_VERIFICATION = "true"
ADMIN_EMAILS = "email-admin@gmail.com"
```

> Jika punya lebih dari satu origin (misalnya custom domain + domain Netlify), pisahkan dengan koma dan jangan gunakan wildcard `*` di production.

Deploy Worker ke Cloudflare:

```bash
cd chat-ocong/backend
npx wrangler deploy
```

---

## 6. Konfigurasi Frontend & Deploy ke Netlify

1. Buka `chat-ocong/frontend/config.js`.
2. Ubah `PRODUCTION_WORKER_URL` ke URL Cloudflare Worker hasil deploy.
3. Pastikan `chat-ocong/frontend/netlify.toml` memiliki `connect-src` yang mencakup domain Worker Anda.
4. Hubungkan repository ke Netlify dengan pengaturan:
   - **Base directory**: `chat-ocong/frontend`
   - **Build command**: *(kosongkan, pure static Vanilla HTML/CSS/JS)*
   - **Publish directory**: `chat-ocong/frontend` (atau `.` jika base directory sudah `chat-ocong/frontend`)

---

## 7. Catatan Keamanan

- **Hashing Password & OTP**: Password di-hash menggunakan `PBKDF2` (SHA-256, 100.000 iterasi, salt acak 16-byte) dan kode OTP 6 digit disimpan sebagai hash HMAC-SHA256 bergaram di `email_otps` dengan masa berlaku 10 menit, cooldown kirim ulang 60 detik, maksimal 5 percobaan, serta sekali pakai.
- **Isolasi Akses & Tiering**: Akses Admin Portal, blokir spam user, ACC/tolak invoice, serta akses Gemini + Google Search RAG diverifikasi penuh di sisi backend berdasarkan JWT dan status akun di database.
- **Anti-Spam Billing**: Pembuatan QR Upgrade dibatasi **1x dalam 24 jam** per akun, dan Admin dapat memblokir user spam sehingga permintaan billing berikutnya ditolak (`403`).
- **Sanitasi Output & Upload**: Output Markdown/HTML disanitasi lewat **DOMPurify**, link sumber eksternal RAG divalidasi protokol `http(s)://`, dan ekstraksi ZIP memvalidasi path traversal serta batas ukuran file.

---

## 8. Troubleshooting

| Masalah | Penyebab | Solusi |
| :--- | :--- | :--- |
| Error `403 Origin tidak diizinkan` | Origin Netlify/domain belum masuk `ALLOWED_ORIGIN` | Samakan persis URL origin (tanpa trailing `/`) di `wrangler.toml` / `.env`, lalu deploy/restart ulang. |
| `Kirim OTP` gagal (`503` / `502` / tidak masuk) | `GMAIL_USER` / `GMAIL_APP_PASSWORD` belum diset di Netlify atau App Password tidak valid | Pastikan Verifikasi 2 Langkah Google aktif, buat Google App Password 16 digit, isi `GMAIL_USER` & `GMAIL_APP_PASSWORD` di Netlify Env Vars (atau `.env`), lalu deploy ulang Netlify & Worker. |
| Akun Gratis gagal chat (`503 GROQ_API_KEY`) | `GROQ_API_KEY` belum diset di Secrets | Tambahkan `GROQ_API_KEY` di Secrets / `wrangler secret put GROQ_API_KEY`. |
| Tombol **Cari Google (RAG)** tidak muncul | Sedang login sebagai akun **Gratis** | Fitur RAG Reasoning & Google Search hanya aktif untuk akun **Premium Pro** dan **Admin**. |
| Error `429` saat buat QR Upgrade | Sudah membuat invoice QR dalam 24 jam terakhir | Tunggu sisa cooldown 24 jam atau bayar invoice aktif yang sudah dibuat sebelumnya. |
| Error `403` saat buat QR Upgrade | Akun diblokir Admin karena indikasi spam | Hubungi Admin untuk membuka blokir melalui menu **Portal Admin**. |
