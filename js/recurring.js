// Pure schedule maths for recurring expenses (no storage, no DOM).
// Dates are 'YYYY-MM-DD' calendar dates in Asia/Singapore.

import { addDays, daysInMonth, toISO, isValidISODate, formatDate } from './util.js';

export const FREQUENCIES = [
  ['monthly', 'Monthly'],
  ['weekly', 'Weekly'],
  ['yearly', 'Yearly'],
];

const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function addMonthsAnchored(iso, months, anchorDay) {
  const [y, m] = iso.split('-').map(Number);
  const idx = y * 12 + (m - 1) + months;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return toISO(ny, nm, Math.min(anchorDay, daysInMonth(ny, nm)));
}

/**
 * The n-th occurrence (0-based) of a rule. Monthly/yearly keep the original day of
 * month, falling back to the month's last day (31st -> 28/29 Feb -> 31 Mar).
 */
export function occurrence(rule, n) {
  const start = rule.startDate;
  const anchorDay = Number(start.slice(8, 10));
  const every = Math.max(1, rule.interval || 1);
  switch (rule.frequency) {
    case 'weekly': return addDays(start, 7 * every * n);
    case 'yearly': return addMonthsAnchored(start, 12 * every * n, anchorDay);
    case 'monthly':
    default: return addMonthsAnchored(start, every * n, anchorDay);
  }
}

/** First occurrence on or after `fromISO`, or null if past the end date. */
export function firstOnOrAfter(rule, fromISO) {
  for (let n = 0; n < 5000; n++) {
    const d = occurrence(rule, n);
    if (rule.endDate && d > rule.endDate) return null;
    if (d >= fromISO) return { date: d, index: n };
  }
  return null;
}

/**
 * All occurrences that are due: from `rule.nextDate` up to and including `today`.
 * Capped to avoid creating hundreds of entries from a mistyped start date.
 */
export function dueOccurrences(rule, today, cap = 60) {
  if (!rule.active || !rule.nextDate || !isValidISODate(rule.nextDate)) return { dates: [], nextDate: rule.nextDate };
  const first = firstOnOrAfter(rule, rule.nextDate);
  if (!first) return { dates: [], nextDate: null };
  const dates = [];
  let n = first.index;
  let d = first.date;
  while (d && d <= today && dates.length < cap) {
    if (rule.endDate && d > rule.endDate) { d = null; break; }
    dates.push(d);
    n++;
    d = occurrence(rule, n);
    if (rule.endDate && d > rule.endDate) d = null;
  }
  return { dates, nextDate: d };
}

/** Approximate monthly cost in integer cents (for the summary line). */
export function monthlyEquivalentCents(rule) {
  const every = Math.max(1, rule.interval || 1);
  switch (rule.frequency) {
    case 'weekly': return Math.round((rule.amountCents * 52) / (12 * every));
    case 'yearly': return Math.round(rule.amountCents / (12 * every));
    default: return Math.round(rule.amountCents / every);
  }
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** e.g. "Monthly on the 5th", "Weekly on Monday", "Yearly on 12 Mar" */
export function describeSchedule(rule) {
  const day = Number(rule.startDate.slice(8, 10));
  if (rule.frequency === 'weekly') {
    const [y, m, d] = rule.startDate.split('-').map(Number);
    return `Weekly on ${WEEKDAYS_LONG[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}`;
  }
  if (rule.frequency === 'yearly') {
    return `Yearly on ${day} ${MONTHS[Number(rule.startDate.slice(5, 7)) - 1]}`;
  }
  return day >= 29 ? `Monthly on the ${ordinal(day)} (or last day)` : `Monthly on the ${ordinal(day)}`;
}

export function describeNext(rule) {
  if (!rule.active) return 'Paused';
  if (!rule.nextDate) return 'Ended';
  return `Next ${formatDate(rule.nextDate)}`;
}
