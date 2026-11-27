// Local, rule-based parser for quick entries. No network, no AI.
//
// Examples:
//   "Lunch 6.50 DBS"            -> $6.50, Food & Drink, DBS, today
//   "Grab 14.20 yesterday"      -> $14.20, Transport, default account, yesterday
//   "Dinner DBS 25 Cash 15"     -> $40.00 split: DBS $25 + Cash $15
//   "Dinner 40 DBS 25 Cash"     -> $40.00 split: DBS $25 + Cash $15 (remainder)
//   "Fairprice 52.30 12/11"     -> dated 12 Nov (DD/MM)
//   "Book 18 #education"        -> category forced with a #tag

import {
  parseAmountToCents, todayISO, addDays, weekdayOf, toISO, isValidISODate,
  MONTH_INDEX, normalise,
} from './util.js';

export const FALLBACK_CATEGORY_ID = 'cat_other';

const WEEKDAY_WORDS = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const RELATIVE_WORDS = { today: 0, tdy: 0, yesterday: -1, ytd: -1, yday: -1, yest: -1 };
const FILLER = new Set(['on', 'at', 'for', 'via', 'with', 'using', 'paid', 'by', 'from', 'w']);

// Common Singapore payment methods. Used only to suggest "add this as an account"
// when the word is typed but no matching account exists yet.
const KNOWN_PAYMENT_WORDS = new Set([
  'dbs', 'posb', 'ocbc', 'uob', 'hsbc', 'scb', 'citi', 'citibank', 'maybank', 'amex', 'trust',
  'gxs', 'maribank', 'youtrip', 'revolut', 'wise', 'paylah', 'paynow', 'grabpay', 'shopeepay',
  'visa', 'mastercard', 'instarem', 'cimb', 'boc', 'icbc', 'nets', 'favepay', 'atome', 'ezlink',
  'card', 'credit', 'debit',
]);

function isAmountToken(tok) {
  return /\d/.test(tok)
    && /^(s?\$)?(\d{1,3}(,\d{3})+|\d+)?(\.\d{1,2})?(sgd)?$/i.test(tok)
    && parseAmountToCents(tok) !== null;
}

function resolveYear(month, day, today) {
  const ty = Number(today.slice(0, 4));
  let iso = toISO(ty, month, day);
  if (isValidISODate(iso) && iso > today) iso = toISO(ty - 1, month, day); // assume the past
  return isValidISODate(iso) ? iso : null;
}

/** Try to read a date starting at token i. Returns { date, length } or null. */
function readDate(tokens, i, today) {
  const t = tokens[i].toLowerCase();
  const next = tokens[i + 1]?.toLowerCase();

  if (t in RELATIVE_WORDS) return { date: addDays(today, RELATIVE_WORDS[t]), length: 1 };
  if (t === 'last' && next in WEEKDAY_WORDS) {
    const back = ((weekdayOf(today) - WEEKDAY_WORDS[next] + 7) % 7) || 7;
    return { date: addDays(today, -back), length: 2 };
  }
  if (t in WEEKDAY_WORDS) {
    const back = (weekdayOf(today) - WEEKDAY_WORDS[t] + 7) % 7; // most recent, today included
    return { date: addDays(today, -back), length: 1 };
  }
  let m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(t); // DD/MM[/YYYY]
  if (m) {
    const d = Number(m[1]); const mo = Number(m[2]);
    if (m[3]) {
      const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      const iso = toISO(y, mo, d);
      return isValidISODate(iso) ? { date: iso, length: 1 } : null;
    }
    const iso = resolveYear(mo, d, today);
    return iso ? { date: iso, length: 1 } : null;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return isValidISODate(t) ? { date: t, length: 1 } : null;
  m = /^(\d{1,2})([a-z]{3,9})$/.exec(t); // 12nov
  if (m && MONTH_INDEX[m[2]]) {
    const iso = resolveYear(MONTH_INDEX[m[2]], Number(m[1]), today);
    return iso ? { date: iso, length: 1 } : null;
  }
  m = /^([a-z]{3,9})(\d{1,2})$/.exec(t); // nov12
  if (m && MONTH_INDEX[m[1]]) {
    const iso = resolveYear(MONTH_INDEX[m[1]], Number(m[2]), today);
    return iso ? { date: iso, length: 1 } : null;
  }
  if (/^\d{1,2}$/.test(t) && next && MONTH_INDEX[next]) { // 12 nov
    const iso = resolveYear(MONTH_INDEX[next], Number(t), today);
    return iso ? { date: iso, length: 2 } : null;
  }
  if (MONTH_INDEX[t] && next && /^\d{1,2}$/.test(next)) { // nov 12
    const iso = resolveYear(MONTH_INDEX[t], Number(next), today);
    return iso ? { date: iso, length: 2 } : null;
  }
  return null;
}

/** Account phrases (lowercase, possibly multi-word), longest first. */
function buildAccountIndex(accounts) {
  const phrases = [];
  for (const acc of accounts) {
    if (acc.archived) continue;
    const names = new Set([acc.name.toLowerCase(), ...(acc.aliases || [])]);
    for (const n of names) {
      const words = n.trim().split(/\s+/).filter(Boolean);
      if (words.length) phrases.push({ words, account: acc });
    }
  }
  return phrases.sort((a, b) => b.words.length - a.words.length);
}

function readAccount(tokens, i, phrases) {
  for (const { words, account } of phrases) {
    if (i + words.length > tokens.length) continue;
    let ok = true;
    for (let k = 0; k < words.length; k++) {
      if (tokens[i + k].toLowerCase().replace(/^@/, '') !== words[k]) { ok = false; break; }
    }
    if (ok) return { account, length: words.length };
  }
  return null;
}

/** Pick a category from description words using each category's keyword list. */
export function categorise(description, categories) {
  const words = normalise(description).split(' ').filter(Boolean);
  if (!words.length) return FALLBACK_CATEGORY_ID;
  const joined = ` ${words.join(' ')} `;
  let best = null;
  let bestScore = 0;
  for (const cat of categories) {
    if (cat.archived) continue;
    let score = 0;
    for (const kw of cat.keywords || []) {
      const k = normalise(kw);
      if (!k) continue;
      if (joined.includes(` ${k} `)) score += 2 + (words[0] === k ? 0.5 : 0);
      else if (k.length >= 5 && words.some((w) => w.startsWith(k))) score += 1;
    }
    if (score > bestScore) { bestScore = score; best = cat; }
  }
  return best ? best.id : FALLBACK_CATEGORY_ID;
}

function matchCategoryTag(tag, categories) {
  const t = normalise(tag).replace(/\s/g, '');
  if (!t) return null;
  categories = categories.filter((c) => !c.archived);
  for (const c of categories) {
    const name = normalise(c.name).replace(/\s/g, '');
    if (name === t || name.startsWith(t) || c.id === `cat_${t}`) return c.id;
  }
  for (const c of categories) if ((c.keywords || []).includes(t)) return c.id;
  return null;
}

function tidyDescription(wordItems) {
  const words = wordItems.sort((a, b) => a.pos - b.pos).map((w) => w.value);
  while (words.length && FILLER.has(words[0].toLowerCase())) words.shift();
  while (words.length && FILLER.has(words[words.length - 1].toLowerCase())) words.pop();
  const text = words.join(' ').replace(/\s+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

function mergePayments(payments) {
  const map = new Map();
  for (const p of payments) map.set(p.accountId, (map.get(p.accountId) || 0) + p.amountCents);
  return [...map].map(([accountId, amountCents]) => ({ accountId, amountCents }));
}

/**
 * Parse a quick-entry string into a draft transaction.
 * Never throws; problems are reported in `error`.
 */
export function parseEntry(text, { accounts = [], categories = [], defaultAccountId, today = todayISO() } = {}) {
  const out = {
    ok: false, error: null, amountCents: null, description: '', categoryId: FALLBACK_CATEGORY_ID,
    categoryExplicit: false, date: today, dateExplicit: false, payments: [],
    accountExplicit: false, unknownAccount: null,
  };
  const raw = String(text || '').trim();
  if (!raw) { out.error = 'empty'; return out; }

  const tokens = raw.split(/\s+/).filter(Boolean);
  const phrases = buildAccountIndex(accounts);

  // Pass 1 — classify tokens.
  const items = [];
  for (let i = 0; i < tokens.length;) {
    const tok = tokens[i];
    const pos = i;
    if (/^#\w/.test(tok)) { items.push({ type: 'tag', value: tok.slice(1), pos }); i++; continue; }
    const acc = readAccount(tokens, i, phrases);
    if (acc) { items.push({ type: 'account', account: acc.account, pos }); i += acc.length; continue; }
    const d = readDate(tokens, i, today);
    if (d) { items.push({ type: 'date', date: d.date, pos }); i += d.length; continue; }
    if (isAmountToken(tok)) { items.push({ type: 'amount', cents: parseAmountToCents(tok), raw: tok, pos }); i++; continue; }
    items.push({ type: 'word', value: tok, pos });
    i++;
  }

  // Pass 2 — pair "ACCOUNT AMOUNT" into split allocations where the entry has
  // more than one amount/account (otherwise "Taxi DBS 12" is just DBS paying $12).
  const allocations = [];
  const bareAccounts = [];
  const bareAmounts = [];
  const words = [];
  const laterHasMoney = (from) => items.slice(from).some((x) => x.type === 'account' || x.type === 'amount');

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const nxt = items[i + 1];
    if (it.type === 'account') {
      if (nxt?.type === 'amount' && (bareAmounts.length > 0 || allocations.length > 0 || laterHasMoney(i + 2))) {
        allocations.push({ account: it.account, cents: nxt.cents });
        i++;
      } else {
        bareAccounts.push(it);
      }
    } else if (it.type === 'amount') bareAmounts.push(it);
    else if (it.type === 'date') { out.date = it.date; out.dateExplicit = true; }
    else if (it.type === 'tag') {
      const cat = matchCategoryTag(it.value, categories);
      if (cat) { out.categoryId = cat; out.categoryExplicit = true; } else words.push({ value: `#${it.value}`, pos: it.pos });
    } else words.push({ value: it.value, pos: it.pos });
  }

  // Choose the total from loose amounts. Prefer one with decimals or "$", else the last.
  let total = null;
  if (bareAmounts.length) {
    const marked = bareAmounts.filter((a) => /[.$]/.test(a.raw));
    const chosen = (marked.length ? marked : bareAmounts).at(-1);
    total = chosen.cents;
    for (const a of bareAmounts) if (a !== chosen) words.push({ value: a.raw, pos: a.pos }); // "2 coffees 9.40"
  }

  // Extra accounts beyond the first stay in the description so nothing silently vanishes.
  for (const extra of bareAccounts.slice(1)) words.push({ value: extra.account.name, pos: extra.pos });

  const unknown = words.find((w) => KNOWN_PAYMENT_WORDS.has(w.value.toLowerCase()));
  if (unknown) out.unknownAccount = unknown.value.toUpperCase() === unknown.value ? unknown.value : capitalise(unknown.value);

  out.description = tidyDescription(words);

  const defaultAccount = accounts.find((a) => a.id === defaultAccountId && !a.archived)
    || accounts.find((a) => a.isDefault && !a.archived) || accounts.find((a) => !a.archived);
  const firstBare = bareAccounts[0]?.account;

  if (allocations.length) {
    out.accountExplicit = true;
    const allocated = allocations.reduce((s, a) => s + a.cents, 0);
    if (total == null) total = allocated;
    const payments = allocations.map((a) => ({ accountId: a.account.id, amountCents: a.cents }));
    const remainder = total - allocated;
    if (remainder < 0) {
      out.amountCents = total;
      out.error = 'Split amounts add up to more than the total.';
      return out;
    }
    if (remainder > 0) {
      const target = firstBare || defaultAccount;
      if (!target) { out.amountCents = total; out.error = 'Add a payment account first.'; return out; }
      payments.push({ accountId: target.id, amountCents: remainder });
    }
    out.payments = mergePayments(payments);
  } else if (total != null) {
    const acc = firstBare || defaultAccount;
    out.accountExplicit = !!firstBare;
    if (!acc) { out.amountCents = total; out.error = 'Add a payment account first.'; return out; }
    out.payments = [{ accountId: acc.id, amountCents: total }];
  }

  out.amountCents = total;
  if (total == null) { out.error = 'Add an amount, e.g. “Lunch 6.50”.'; return out; }
  if (total <= 0) { out.error = 'Amount must be more than $0.00.'; return out; }

  if (!out.categoryExplicit) out.categoryId = categorise(out.description, categories);
  if (!out.description) {
    const cat = categories.find((c) => c.id === out.categoryId);
    out.description = cat ? cat.name : 'Expense';
  }
  out.ok = true;
  return out;
}

function capitalise(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
