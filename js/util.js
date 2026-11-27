// Shared helpers: money (integer cents), dates (Asia/Singapore), ids, escaping.
// No floating-point arithmetic is used for money anywhere in the app.

export const TIMEZONE = 'Asia/Singapore';
export const CURRENCY = 'SGD';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/* ---------------- Money ---------------- */

export const MAX_CENTS = 100_000_000_00; // $100M safety ceiling

/**
 * Parse a user-typed amount into integer cents using string logic only.
 * Accepts: 6.5, 6.50, $6.50, S$6.50, 6.50sgd, 1,200, .50, 12
 * Returns null if not a valid amount.
 */
export function parseAmountToCents(input) {
  if (input == null) return null;
  let s = String(input).trim().toLowerCase();
  s = s.replace(/^s\$/, '').replace(/^\$/, '').replace(/sgd$/, '').replace(/^sgd/, '').trim();
  if (!s) return null;
  // thousands separators: only accept well-formed groups like 1,200 or 12,345.60
  if (s.includes(',')) {
    if (!/^\d{1,3}(,\d{3})+(\.\d{0,2})?$/.test(s)) return null;
    s = s.replace(/,/g, '');
  }
  const m = /^(\d*)(?:\.(\d{0,2}))?$/.exec(s);
  if (!m) return null;
  const whole = m[1] || '';
  const frac = m[2] ?? '';
  if (!whole && !frac) return null;
  if (whole.length > 9) return null;
  const cents = Number(whole || '0') * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return null;
  return cents;
}

/** Format integer cents as "$1,234.50" (SGD). */
export function formatMoney(cents, { sign = false } = {}) {
  const n = Math.trunc(Number(cents) || 0);
  const neg = n < 0;
  const abs = Math.abs(n);
  const dollars = Math.floor(abs / 100);
  const c = abs % 100;
  const withCommas = String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const prefix = neg ? '−' : (sign && n > 0 ? '+' : '');
  return `${prefix}$${withCommas}.${String(c).padStart(2, '0')}`;
}

/** Plain editable string, e.g. 650 -> "6.50" */
export function centsToInput(cents) {
  const abs = Math.abs(Math.trunc(cents || 0));
  return `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function sumCents(list, pick = (x) => x) {
  let total = 0;
  for (const item of list) total += Math.trunc(pick(item) || 0);
  return total;
}

/* ---------------- Dates (calendar dates as 'YYYY-MM-DD' in SGT) ---------------- */

const sgDateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Today's calendar date in Singapore as 'YYYY-MM-DD'. */
export function todayISO(now = new Date()) {
  return sgDateFmt.format(now); // en-CA yields YYYY-MM-DD
}

export function isValidISODate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= daysInMonth(y, m);
}

export function daysInMonth(year, month1) {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

export function toISO(y, m1, d) {
  return `${String(y).padStart(4, '0')}-${String(m1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Add days to an ISO date using UTC arithmetic (no DST/timezone drift). */
export function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return toISO(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function weekdayOf(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** 'YYYY-MM-DD' -> '27 Nov 2026' */
export function formatDate(iso) {
  if (!isValidISODate(iso)) return iso || '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`;
}

/** Friendly heading: 'Today', 'Yesterday', or 'Wed, 25 Nov 2026' */
export function formatDayHeading(iso, today = todayISO()) {
  if (iso === today) return 'Today';
  if (iso === addDays(today, -1)) return 'Yesterday';
  return `${WEEKDAYS[weekdayOf(iso)]}, ${formatDate(iso)}`;
}

/* Month keys are 'YYYY-MM' */
export function monthOf(iso) { return iso.slice(0, 7); }
export function currentMonthKey() { return monthOf(todayISO()); }
export function shiftMonth(key, delta) {
  const [y, m] = key.split('-').map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}
export function monthRange(key) {
  const [y, m] = key.split('-').map(Number);
  return { start: toISO(y, m, 1), end: toISO(y, m, daysInMonth(y, m)) };
}
export function formatMonth(key) {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS_LONG[m - 1]} ${y}`;
}
export function formatMonthShort(key) {
  const [, m] = key.split('-').map(Number);
  return MONTHS[m - 1];
}

export const MONTH_INDEX = Object.fromEntries(
  MONTHS_LONG.flatMap((name, i) => [
    [name.toLowerCase(), i + 1],
    [name.slice(0, 3).toLowerCase(), i + 1],
  ]).concat([['sept', 9]])
);

/* ---------------- Misc ---------------- */

export function uid(prefix = '') {
  if (globalThis.crypto?.randomUUID) return prefix + crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function nowISO() { return new Date().toISOString(); }

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function normalise(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
