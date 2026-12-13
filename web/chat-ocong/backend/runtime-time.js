// Shared Dynamic Runtime Date & Time Helper for Chat Ocong AI
// Compatible with both Cloudflare Workers and Node.js.
// Primary timezone: Asia/Jakarta (WIB, UTC+7).

export const DEFAULT_RUNTIME_TIMEZONE = 'Asia/Jakarta';

const ID_DAYS = Object.freeze({
  Sunday: 'Minggu',
  Monday: 'Senin',
  Tuesday: 'Selasa',
  Wednesday: 'Rabu',
  Thursday: 'Kamis',
  Friday: 'Jumat',
  Saturday: 'Sabtu'
});

const ID_MONTHS = Object.freeze([
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
]);

const EN_MONTHS = Object.freeze([
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
]);

/**
 * Shift a calendar YYYY-MM-DD by +/- deltaDays using UTC calendar arithmetic.
 * @param {number} year
 * @param {number} month 1..12
 * @param {number} day 1..31
 * @param {number} deltaDays
 * @returns {string} YYYY-MM-DD
 */
function shiftCalendarDate(year, month, day, deltaDays) {
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Resolve runtime date and time in the configured IANA timezone (default: Asia/Jakarta).
 * Uses actual runtime clock (`new Date()`) unless an explicit Date/timestamp is supplied for deterministic testing.
 *
 * @param {Date | number | string} [now]
 * @param {string} [timeZone]
 * @returns {{
 *   currentDate: string,
 *   currentDay: string,
 *   currentDayId: string,
 *   currentTime: string,
 *   currentYear: string,
 *   currentMonthNumber: string,
 *   currentMonthName: string,
 *   currentMonthNameId: string,
 *   currentDayNumber: string,
 *   currentTimezone: string,
 *   yesterdayDate: string,
 *   tomorrowDate: string,
 *   isoTimestamp: string
 * }}
 */
/**
 * Validate an IANA timezone string and fall back to DEFAULT_RUNTIME_TIMEZONE if invalid.
 * @param {string} [timeZone]
 * @returns {string}
 */
export function normalizeRuntimeTimeZone(timeZone) {
  const candidate = String(timeZone || '').trim();
  if (!candidate) return DEFAULT_RUNTIME_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_RUNTIME_TIMEZONE;
  }
}

export function getRuntimeDateTimeContext(now = new Date(), timeZone = DEFAULT_RUNTIME_TIMEZONE) {
  let safeZone = normalizeRuntimeTimeZone(timeZone);
  const parsedDate = now instanceof Date ? now : new Date(now ?? Date.now());
  const dateObj = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

  let year = '';
  let month = '';
  let day = '';
  let weekday = '';
  let hour = '';
  let minute = '';
  let second = '';

  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: safeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });
    const parts = formatter.formatToParts(dateObj);
    const map = {};
    for (const part of parts) {
      if (part && part.type && part.type !== 'literal') {
        map[part.type] = part.value;
      }
    }
    year = String(map.year || '');
    month = String(map.month || '');
    day = String(map.day || '');
    weekday = String(map.weekday || '');
    hour = String(map.hour === '24' ? '00' : (map.hour || '00')).padStart(2, '0');
    minute = String(map.minute || '00').padStart(2, '0');
    second = String(map.second || '00').padStart(2, '0');
  } catch {
    safeZone = DEFAULT_RUNTIME_TIMEZONE;
    // Fallback manual UTC+7 conversion if Intl timezone data is unavailable
    const jakartaMs = dateObj.getTime() + 7 * 60 * 60 * 1000;
    const jDate = new Date(jakartaMs);
    const enDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    year = String(jDate.getUTCFullYear());
    month = String(jDate.getUTCMonth() + 1).padStart(2, '0');
    day = String(jDate.getUTCDate()).padStart(2, '0');
    weekday = enDays[jDate.getUTCDay()] || 'Monday';
    hour = String(jDate.getUTCHours()).padStart(2, '0');
    minute = String(jDate.getUTCMinutes()).padStart(2, '0');
    second = String(jDate.getUTCSeconds()).padStart(2, '0');
  }

  const numYear = Number.parseInt(year, 10) || dateObj.getUTCFullYear();
  const numMonth = Number.parseInt(month, 10) || (dateObj.getUTCMonth() + 1);
  const numDay = Number.parseInt(day, 10) || dateObj.getUTCDate();

  const currentMonthName = EN_MONTHS[numMonth - 1] || 'January';
  const currentMonthNameId = ID_MONTHS[numMonth - 1] || 'Januari';
  const currentDayId = ID_DAYS[weekday] || weekday;
  const currentDate = `${String(numYear).padStart(4, '0')}-${String(numMonth).padStart(2, '0')}-${String(numDay).padStart(2, '0')}`;

  return {
    currentDate,
    currentDay: weekday,
    currentDayId,
    currentTime: `${hour}:${minute}:${second}`,
    currentYear: String(numYear),
    currentMonthNumber: String(numMonth).padStart(2, '0'),
    currentMonthName,
    currentMonthNameId,
    currentDayNumber: String(numDay).padStart(2, '0'),
    currentTimezone: safeZone,
    yesterdayDate: shiftCalendarDate(numYear, numMonth, numDay, -1),
    tomorrowDate: shiftCalendarDate(numYear, numMonth, numDay, 1),
    isoTimestamp: dateObj.toISOString()
  };
}

/**
 * Format the standardized Dynamic Date & Time Injection prompt block
 * injected into every AI system prompt across Groq, OpenAI, Gemini, and fallbacks.
 *
 * @param {Date | number | string} [now]
 * @param {string} [timeZone]
 * @returns {string}
 */
export function buildDynamicDateTimePromptSection(now = new Date(), timeZone = DEFAULT_RUNTIME_TIMEZONE) {
  const dt = getRuntimeDateTimeContext(now, timeZone);

  return [
    'KONTEKS WAKTU AKTUAL RUNTIME (WAJIB DIJADIKAN ACUAN UTAMA):',
    `CURRENT_DATE: ${dt.currentDate}`,
    `CURRENT_DAY: ${dt.currentDay}`,
    `CURRENT_DAY_ID: ${dt.currentDayId}`,
    `CURRENT_MONTH: ${dt.currentMonthName} ${dt.currentYear} (${dt.currentMonthNameId} ${dt.currentYear})`,
    `CURRENT_TIME: ${dt.currentTime}`,
    `CURRENT_YEAR: ${dt.currentYear}`,
    `CURRENT_TIMEZONE: ${dt.currentTimezone}`,
    `REFERENSI_WAKTU_RELATIF: kemarin=${dt.yesterdayDate} | hari_ini=${dt.currentDate} | besok=${dt.tomorrowDate} | bulan_ini=${dt.currentYear}-${dt.currentMonthNumber} | tahun_ini=${dt.currentYear}`,
    'ATURAN WAKTU & TANGGAL WAJIB:',
    '- Tanggal, hari, bulan, tahun, dan waktu di atas berasal langsung dari runtime server/Worker saat request ini dibuat dan merupakan SATU-SATUNYA acuan waktu saat ini.',
    '- JANGAN menganggap tahun 2025 (atau tahun masa lalu dari data training) sebagai tahun sekarang.',
    '- JANGAN menggunakan tanggal cutoff data training sebagai tanggal aktual.',
    '- JANGAN mengarang tanggal atau waktu, dan JANGAN meminta pengguna menyebutkan tanggal/tahun saat ini karena backend sudah menyediakannya.',
    '- Pahami istilah "hari ini", "kemarin", "besok", "minggu ini", "bulan ini", dan "tahun ini" berdasarkan CURRENT_DATE dan CURRENT_YEAR di atas.',
    '- Jika ada hasil [WEB SOURCE], bedakan dengan jelas antara tanggal publikasi sumber dengan CURRENT_DATE untuk menilai apakah informasi masih aktual atau sudah lama.'
  ].join('\n');
}
