const crypto = require('crypto');
const nodemailer = require('nodemailer');

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
};
const MAX_HMAC_SKEW_SECONDS = 180;

function timingSafeMatch(expected, actual) {
  const a = Buffer.from(String(expected || ''), 'utf8');
  const b = Buffer.from(String(actual || ''), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getHeaderCaseInsensitive(headers, targetName) {
  if (!headers || typeof headers !== 'object') return '';
  const lower = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? String(v[0] || '') : String(v || '');
    }
  }
  return '';
}

function verifyServerToServerAuth(eventHeaders, rawBody) {
  const otpSecret = String(process.env.OTP_SERVICE_SECRET || '').trim();
  const jwtSecret = String(process.env.JWT_SECRET || '').trim();
  const configuredSecrets = [otpSecret, jwtSecret].filter(Boolean);

  if (configuredSecrets.length === 0) {
    return {
      ok: false,
      statusCode: 503,
      error: 'OTP_SERVICE_SECRET (atau JWT_SECRET) belum dikonfigurasi di Environment Variables Netlify.'
    };
  }

  const providedKey = getHeaderCaseInsensitive(eventHeaders, 'x-otp-service-key').trim();
  if (providedKey && otpSecret && timingSafeMatch(otpSecret, providedKey)) {
    return { ok: true };
  }

  const sigTs = getHeaderCaseInsensitive(eventHeaders, 'x-otp-service-ts').trim();
  const sigHex = getHeaderCaseInsensitive(eventHeaders, 'x-otp-service-sig').trim();
  if (sigTs && sigHex) {
    const tsNum = Number(sigTs);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > MAX_HMAC_SKEW_SECONDS) {
      return { ok: false, statusCode: 403, error: 'Timestamp tanda tangan OTP service kedaluwarsa.' };
    }
    const bodyDigest = crypto.createHash('sha256').update(String(rawBody || ''), 'utf8').digest('hex');
    const signingInput = `${sigTs}.${bodyDigest}`;
    for (const secret of configuredSecrets) {
      const expectedHex = crypto.createHmac('sha256', secret).update(signingInput).digest('hex');
      if (timingSafeMatch(expectedHex, sigHex.toLowerCase())) {
        return { ok: true };
      }
    }
  }

  return { ok: false, statusCode: 403, error: 'Autentikasi antarserver layanan OTP tidak valid.' };
}

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  };
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildOtpEmailHtml(recipient, otp) {
  const safeEmail = escapeHtml(recipient);
  const safeOtp = escapeHtml(otp);
  return `
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Kode OTP Verifikasi Chat Ocong</title>
</head>
<body style="margin:0;padding:24px;background-color:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;margin:0 auto;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:14px;overflow:hidden;">
    <tr>
      <td style="padding:24px 28px;background-color:#111827;color:#ffffff;">
        <h1 style="margin:0;font-size:20px;font-weight:700;letter-spacing:-0.2px;">Chat Ocong</h1>
        <p style="margin:6px 0 0;font-size:13px;color:#d1d5db;">Verifikasi Keamanan Pendaftaran Akun</p>
      </td>
    </tr>
    <tr>
      <td style="padding:28px;">
        <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#374151;">
          Halo,
        </p>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#374151;">
          Gunakan kode OTP 6 digit di bawah ini untuk memverifikasi pendaftaran akun dengan alamat email <strong>${safeEmail}</strong>:
        </p>
        <div style="margin:0 0 22px;padding:18px 20px;background-color:#f9fafb;border:1px dashed #d1d5db;border-radius:12px;text-align:center;">
          <span style="display:inline-block;font-size:32px;font-weight:800;letter-spacing:10px;color:#111827;font-family:'Courier New',Courier,monospace;">
            ${safeOtp}
          </span>
        </div>
        <p style="margin:0 0 10px;font-size:13px;line-height:1.5;color:#4b5563;">
          Kode OTP ini hanya berlaku selama <strong>10 menit</strong> dan dapat digunakan 1 kali.
        </p>
        <p style="margin:0;font-size:13px;line-height:1.5;color:#b91c1c;">
          Demi keamanan, jangan pernah membagikan kode ini kepada siapa pun.
        </p>
      </td>
    </tr>
    <tr>
      <td style="padding:16px 28px;background-color:#f9fafb;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.5;">
        Jika kamu tidak merasa mendaftar di Chat Ocong, abaikan email ini.
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();
}

function createGmailTransporter(gmailUser, gmailPass) {
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: {
      user: gmailUser,
      pass: gmailPass,
    },
  });
}

async function sendOtpEmail({ to, otp, subject }) {
  const gmailUser = String(process.env.GMAIL_USER || '').trim();
  const gmailPass = String(process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '').trim();

  if (!gmailUser || !gmailPass) {
    const configErr = new Error(
      'GMAIL_USER atau GMAIL_APP_PASSWORD belum dikonfigurasi di Environment Variables Netlify.'
    );
    configErr.statusCode = 500;
    throw configErr;
  }

  const transporter = createGmailTransporter(gmailUser, gmailPass);
  const text = [
    'Halo,',
    '',
    `Kode OTP verifikasi pendaftaran akun Chat Ocong kamu adalah: ${otp}`,
    '',
    'Kode ini berlaku selama 10 menit dan hanya bisa dipakai 1 kali.',
    'Jangan bagikan kode ini kepada siapa pun.',
    '',
    'Tim Chat Ocong',
  ].join('\n');

  const html = buildOtpEmailHtml(to, otp);

  try {
    const info = await transporter.sendMail({
      from: `"Chat Ocong" <${gmailUser}>`,
      to,
      subject: subject || 'Kode OTP Pendaftaran Chat Ocong',
      text,
      html,
    });
    return info;
  } finally {
    if (typeof transporter.close === 'function') {
      transporter.close();
    }
  }
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: JSON_HEADERS, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { success: false, ok: false, error: 'Method Not Allowed' });
  }

  const rawBody = typeof event.body === 'string' ? event.body : JSON.stringify(event.body || {});
  const authResult = verifyServerToServerAuth(event.headers, rawBody);
  if (!authResult.ok) {
    return jsonResponse(authResult.statusCode || 403, {
      success: false,
      ok: false,
      error: authResult.error
    });
  }

  let body;
  try {
    body = JSON.parse(rawBody || '{}');
  } catch {
    return jsonResponse(400, { success: false, ok: false, error: 'Body JSON tidak valid.' });
  }

  const recipient = String(body.to || body.email || '').trim().toLowerCase();
  const otp = String(body.otp || '').trim();
  const subject = String(body.subject || 'Kode OTP Pendaftaran Chat Ocong').trim();

  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    return jsonResponse(400, { success: false, ok: false, error: 'Alamat email tujuan tidak valid.' });
  }

  if (!/^\d{6}$/.test(otp)) {
    return jsonResponse(400, { success: false, ok: false, error: 'Kode OTP harus berupa 6 digit angka.' });
  }

  try {
    const info = await sendOtpEmail({ to: recipient, otp, subject });
    return jsonResponse(200, {
      success: true,
      ok: true,
      provider: 'gmail-smtp',
      messageId: info && info.messageId ? info.messageId : undefined,
      message: `Kode OTP berhasil dikirim ke ${recipient}.`,
    });
  } catch (error) {
    const code = error && (error.code || error.responseCode);
    console.error('Error kirim email OTP via Gmail SMTP:', code || '', (error && error.message) || error);

    if (error && error.statusCode === 500) {
      return jsonResponse(500, {
        success: false,
        ok: false,
        error: error.message,
      });
    }

    if (code === 'EAUTH' || code === 535 || /invalid login|username and password not accepted/i.test(String(error && error.message))) {
      return jsonResponse(502, {
        success: false,
        ok: false,
        error: 'Autentikasi Gmail SMTP gagal. Pastikan GMAIL_USER benar dan GMAIL_APP_PASSWORD memakai App Password Google 16 digit.',
      });
    }

    return jsonResponse(502, {
      success: false,
      ok: false,
      error: (error && error.message) || 'Gagal mengirim email OTP melalui Gmail SMTP.',
    });
  }
};