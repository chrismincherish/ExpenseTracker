// Local-only IndexedDB storage with versioned, additive migrations.
//
// Rules for future schema changes:
//   1. Bump DB_VERSION by 1.
//   2. Append a new entry to MIGRATIONS for that version.
//   3. Migrations must only ADD or TRANSFORM — never delete user data or the database.
// Opening the database never clears it; refreshes, app updates and service-worker
// updates leave existing records untouched.

import { uid, nowISO, isValidISODate, MAX_CENTS, todayISO } from './util.js';
import { dueOccurrences, firstOnOrAfter } from './recurring.js';

export const DB_NAME = 'pocket-ledger';
export const DB_VERSION = 2;

export const ACCOUNT_TYPES = [
  ['credit_card', 'Credit Card'],
  ['debit_card', 'Debit Card'],
  ['bank', 'Bank Account'],
  ['ewallet', 'E-wallet'],
  ['cash', 'Cash'],
  ['other', 'Other'],
];
const ACCOUNT_TYPE_IDS = new Set(ACCOUNT_TYPES.map(([id]) => id));

/** Map free text like "Credit Card", "credit", "bank account" to a type id. */
export function normaliseAccountType(value) {
  const v = String(value || '').toLowerCase().replace(/[^a-z]/g, '');
  if (ACCOUNT_TYPE_IDS.has(value)) return value;
  if (v.startsWith('credit')) return 'credit_card';
  if (v.startsWith('debit')) return 'debit_card';
  if (v.startsWith('bank') || v === 'savings' || v === 'current') return 'bank';
  if (v.startsWith('ewallet') || v === 'wallet' || v.startsWith('digitalwallet')) return 'ewallet';
  if (v === 'cash') return 'cash';
  return 'other';
}

export const STORES = {
  meta: 'meta',
  accounts: 'accounts',
  categories: 'categories',
  transactions: 'transactions',
  recurring: 'recurring',
};

// Default categories (reference data, not transactions). Keywords drive local
// auto-categorisation; they are matched against words in the description.
const V1_CATEGORIES = [
  ['food', 'Food & Drink', ['lunch', 'dinner', 'breakfast', 'brunch', 'supper', 'snack', 'snacks', 'coffee', 'kopi', 'teh', 'tea', 'bubble', 'boba', 'hawker', 'kopitiam', 'cafe', 'restaurant', 'mcdonalds', 'mcd', 'kfc', 'starbucks', 'toast', 'grabfood', 'foodpanda', 'deliveroo', 'chicken', 'rice', 'noodles', 'mee', 'prata', 'nasi', 'drinks', 'drink', 'bakery', 'bread', 'dessert', 'food', 'meal', 'pizza', 'sushi', 'ramen', 'yakun', 'bbt', 'juice']],
  ['groceries', 'Groceries', ['groceries', 'grocery', 'fairprice', 'ntuc', 'sheng', 'siong', 'giant', 'cold', 'storage', 'donki', 'market', 'wet', 'supermarket', 'redmart', 'fruits', 'fruit', 'vegetables', 'milk', 'eggs']],
  ['transport', 'Transport', ['grab', 'gojek', 'taxi', 'cab', 'tada', 'ryde', 'cdg', 'comfort', 'mrt', 'bus', 'ezlink', 'simplygo', 'train', 'petrol', 'fuel', 'parking', 'erp', 'transport', 'car', 'toll']],
  ['shopping', 'Shopping', ['shopee', 'lazada', 'amazon', 'taobao', 'uniqlo', 'ikea', 'daiso', 'shopping', 'clothes', 'shoes', 'shirt', 'bag', 'decathlon', 'muji', 'courts', 'challenger', 'gadget']],
  ['bills', 'Bills & Utilities', ['bill', 'bills', 'utilities', 'electricity', 'water', 'sp', 'singtel', 'starhub', 'm1', 'circles', 'simba', 'gomo', 'phone', 'mobile', 'internet', 'broadband', 'wifi', 'rent', 'insurance', 'conservancy', 'subscription', 'icloud']],
  ['health', 'Health', ['clinic', 'doctor', 'gp', 'dental', 'dentist', 'medicine', 'pharmacy', 'guardian', 'watsons', 'hospital', 'polyclinic', 'physio', 'vitamins', 'gym', 'optical']],
  ['entertainment', 'Entertainment', ['movie', 'movies', 'cinema', 'gv', 'cathay', 'shaw', 'netflix', 'spotify', 'disney', 'youtube', 'game', 'games', 'steam', 'concert', 'karaoke', 'ktv', 'bowling', 'books', 'book']],
  ['personal', 'Personal Care', ['haircut', 'hair', 'salon', 'barber', 'skincare', 'cosmetics', 'laundry', 'spa', 'massage']],
  ['giving', 'Giving & Gifts', ['gift', 'gifts', 'present', 'tithe', 'tithes', 'offering', 'donation', 'donate', 'charity', 'angpao', 'angbao', 'hongbao', 'wedding', 'birthday']],
  ['travel', 'Travel', ['flight', 'flights', 'hotel', 'airbnb', 'agoda', 'booking', 'trip', 'travel', 'visa', 'luggage', 'ferry']],
  ['education', 'Education', ['course', 'class', 'tuition', 'school', 'fees', 'udemy', 'stationery', 'exam']],
  ['other', 'Other', []],
];

export const FALLBACK_CATEGORY_ID = 'cat_other';

// Current default categories: [key, name, examples, keywords].
// Existing ids are reused so older transactions keep pointing at the right category.
export const DEFAULT_CATEGORIES = [
  ['food', 'Food & Drinks', 'Meals, coffee, restaurants, delivery', ['lunch', 'dinner', 'breakfast', 'brunch', 'supper', 'snack', 'snacks', 'coffee', 'kopi', 'teh', 'tea', 'bubble', 'boba', 'bbt', 'hawker', 'kopitiam', 'cafe', 'restaurant', 'mcdonalds', 'mcd', 'kfc', 'starbucks', 'toast', 'yakun', 'grabfood', 'foodpanda', 'deliveroo', 'chicken', 'rice', 'noodles', 'mee', 'prata', 'nasi', 'drinks', 'drink', 'bakery', 'bread', 'dessert', 'food', 'meal', 'pizza', 'sushi', 'ramen', 'juice']],
  ['groceries', 'Groceries', 'Supermarkets, household groceries', ['groceries', 'grocery', 'fairprice', 'ntuc', 'sheng', 'siong', 'giant', 'cold', 'storage', 'donki', 'market', 'wet', 'supermarket', 'redmart', 'fruits', 'fruit', 'vegetables', 'milk', 'eggs', 'household']],
  ['transport', 'Transport', 'Grab, MRT, bus, taxi, petrol', ['grab', 'gojek', 'taxi', 'cab', 'tada', 'ryde', 'cdg', 'comfort', 'mrt', 'bus', 'ezlink', 'simplygo', 'train', 'petrol', 'fuel', 'parking', 'erp', 'transport', 'toll']],
  ['shopping', 'Shopping', 'Clothes, electronics, online shopping', ['shopee', 'lazada', 'amazon', 'taobao', 'temu', 'uniqlo', 'ikea', 'daiso', 'shopping', 'clothes', 'shoes', 'shirt', 'bag', 'muji', 'courts', 'challenger', 'gadget', 'electronics', 'phone case', 'charger', 'cable']],
  ['entertainment', 'Entertainment', 'Movies, games, leisure activities', ['movie', 'movies', 'cinema', 'gv', 'cathay', 'shaw', 'game', 'games', 'steam', 'concert', 'karaoke', 'ktv', 'bowling', 'leisure', 'zoo', 'museum', 'escape room']],
  ['travel', 'Travel', 'Flights, hotels, overseas activities', ['flight', 'flights', 'hotel', 'airbnb', 'agoda', 'booking', 'trip', 'travel', 'visa', 'luggage', 'ferry', 'overseas', 'klook']],
  ['health', 'Health & Medical', 'Doctor, dental, medication', ['clinic', 'doctor', 'gp', 'dental', 'dentist', 'medicine', 'medication', 'pharmacy', 'hospital', 'polyclinic', 'physio', 'vitamins', 'optical', 'specialist']],
  ['insurance', 'Insurance', 'Insurance premiums', ['insurance', 'premium', 'premiums', 'aia', 'prudential', 'great eastern', 'income', 'manulife', 'aviva', 'singlife', 'fwd']],
  ['bills', 'Housing & Utilities', 'Utilities, maintenance, property expenses', ['rent', 'mortgage', 'utilities', 'utility', 'electricity', 'water', 'gas', 'sp', 'conservancy', 'town council', 'maintenance', 'repair', 'repairs', 'plumber', 'aircon', 'servicing', 'property', 'singtel', 'starhub', 'm1', 'circles', 'simba', 'gomo', 'phone bill', 'mobile', 'internet', 'broadband', 'wifi', 'bill', 'bills']],
  ['subscriptions', 'Subscriptions', 'Netflix, Spotify, ChatGPT', ['subscription', 'subscriptions', 'netflix', 'spotify', 'disney', 'youtube', 'chatgpt', 'openai', 'claude', 'icloud', 'apple music', 'google one', 'prime', 'hbo', 'viu', 'membership']],
  ['education', 'Education', 'Courses, books, tuition', ['course', 'courses', 'class', 'tuition', 'school', 'fees', 'udemy', 'stationery', 'exam', 'book', 'books', 'kinokuniya', 'popular']],
  ['personal', 'Personal Care', 'Haircut, skincare, toiletries', ['haircut', 'hair', 'salon', 'barber', 'skincare', 'cosmetics', 'toiletries', 'shampoo', 'toothpaste', 'guardian', 'watsons', 'laundry', 'spa', 'massage']],
  ['family', 'Family & Gifts', 'Gifts, family allowance', ['gift', 'gifts', 'present', 'allowance', 'parents', 'mum', 'mom', 'dad', 'family', 'angpao', 'angbao', 'hongbao', 'birthday', 'wedding']],
  ['giving', 'Giving & Donations', 'Tithes, offerings, charity', ['tithe', 'tithes', 'offering', 'offerings', 'donation', 'donations', 'donate', 'charity', 'missions', 'mission', 'church', 'pledge']],
  ['sports', 'Sports & Fitness', 'Badminton, gym, sports equipment', ['badminton', 'gym', 'fitness', 'sports', 'sport', 'swim', 'swimming', 'pool', 'tennis', 'futsal', 'football', 'basketball', 'running', 'decathlon', 'racket', 'shuttlecock', 'yoga', 'activesg']],
  ['pets', 'Pets', 'Pet food, vet, grooming', ['pet', 'pets', 'vet', 'grooming', 'petfood', 'kibble', 'dog', 'puppy', 'kitten', 'litter']],
  ['other', 'Others', 'Uncategorised expenses', []],
];

const MIGRATIONS = {
  // v1: initial schema
  1(db, tx) {
    db.createObjectStore(STORES.meta, { keyPath: 'key' });

    const accounts = db.createObjectStore(STORES.accounts, { keyPath: 'id' });
    accounts.createIndex('sortOrder', 'sortOrder');

    const categories = db.createObjectStore(STORES.categories, { keyPath: 'id' });
    categories.createIndex('sortOrder', 'sortOrder');

    const txs = db.createObjectStore(STORES.transactions, { keyPath: 'id' });
    txs.createIndex('date', 'date');
    txs.createIndex('categoryId', 'categoryId');
    txs.createIndex('accountIds', 'accountIds', { multiEntry: true });
    txs.createIndex('updatedAt', 'updatedAt');

    // Reference data only — no sample transactions are ever created.
    const now = nowISO();
    V1_CATEGORIES.forEach(([key, name, keywords], i) => {
      tx.objectStore(STORES.categories).put({
        id: `cat_${key}`, name, keywords, sortOrder: i, createdAt: now, updatedAt: now,
      });
    });
    tx.objectStore(STORES.accounts).put({
      id: 'acc_cash', name: 'Cash', aliases: ['cash'], type: 'cash', isDefault: true, archived: false,
      sortOrder: 0, createdAt: now, updatedAt: now,
    });
    tx.objectStore(STORES.meta).put({ key: 'createdAt', value: now });
  },

  // v2: (a) accounts gain a `type`; (b) categories move to the new default set.
  // Existing records are only extended or renamed — never removed — and category ids
  // are kept, so every existing transaction still points at a valid category.
  2(db, tx) {
    // (c) recurring expense rules
    if (!db.objectStoreNames.contains(STORES.recurring)) {
      const rec = db.createObjectStore(STORES.recurring, { keyPath: 'id' });
      rec.createIndex('nextDate', 'nextDate');
    }
    tx.objectStore(STORES.transactions).createIndex('recurringId', 'recurringId');

    const cats = tx.objectStore(STORES.categories);
    const now = nowISO();
    DEFAULT_CATEGORIES.forEach(([key, name, examples, keywords], i) => {
      const id = `cat_${key}`;
      cats.get(id).onsuccess = (e) => {
        const old = e.target.result;
        cats.put({
          ...(old || { createdAt: now }),
          id, name, examples, keywords, sortOrder: i, archived: false, builtIn: true, updatedAt: now,
        });
      };
    });

    const store = tx.objectStore(STORES.accounts);
    store.openCursor().onsuccess = (e) => {
      const cursor = e.target.result;
      if (!cursor) return;
      const acc = cursor.value;
      if (!acc.type) {
        cursor.update({ ...acc, type: acc.name.toLowerCase() === 'cash' ? 'cash' : 'other' });
      }
      cursor.continue();
    };
  },
};

let dbPromise = null;
const listeners = new Set();

/** Subscribe to 'versionchange' (another tab opened a newer schema). */
export function onDbEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(type) { listeners.forEach((fn) => fn(type)); }

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) {
      reject(new Error('IndexedDB is not available in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const tx = req.transaction;
      const from = event.oldVersion;
      const to = event.newVersion ?? DB_VERSION;
      for (let v = from + 1; v <= to; v++) {
        const migrate = MIGRATIONS[v];
        if (!migrate) throw new Error(`Missing migration for schema v${v}`);
        migrate(db, tx);
      }
      tx.objectStore(STORES.meta).put({ key: 'schemaVersion', value: to, migratedAt: nowISO() });
    };
    req.onblocked = () => emit('blocked');
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; emit('versionchange'); };
      db.onclose = () => { dbPromise = null; };
      resolve(db);
    };
  });
  return dbPromise;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Run fn inside a transaction; resolves only after the transaction commits. */
async function withStores(names, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    Promise.resolve(fn(tx)).then((r) => { result = r; }, (err) => {
      try { tx.abort(); } catch { /* already finished */ }
      reject(err);
    });
  });
}

/* ---------------- Generic reads ---------------- */

export async function getAll(store) {
  return withStores([store], 'readonly', (tx) => reqToPromise(tx.objectStore(store).getAll()));
}

export async function getOne(store, id) {
  return withStores([store], 'readonly', (tx) => reqToPromise(tx.objectStore(store).get(id)));
}

export async function count(store) {
  return withStores([store], 'readonly', (tx) => reqToPromise(tx.objectStore(store).count()));
}

export async function getMeta(key) {
  const row = await getOne(STORES.meta, key);
  return row ? row.value : undefined;
}

export async function setMeta(key, value) {
  return withStores([STORES.meta], 'readwrite', (tx) => {
    tx.objectStore(STORES.meta).put({ key, value });
  });
}

/* ---------------- Transactions ---------------- */

export function sortTransactions(list) {
  return list.sort((a, b) =>
    (b.date.localeCompare(a.date)) || (b.createdAt.localeCompare(a.createdAt)));
}

export async function listTransactionsBetween(startISO, endISO) {
  const rows = await withStores([STORES.transactions], 'readonly', (tx) =>
    reqToPromise(tx.objectStore(STORES.transactions).index('date')
      .getAll(IDBKeyRange.bound(startISO, endISO))));
  return sortTransactions(rows);
}

export async function listAllTransactions() {
  return sortTransactions(await getAll(STORES.transactions));
}

/** Validate and normalise a transaction. Throws with a readable message on failure. */
export function validateTransaction(input, accountIdSet) {
  const t = { ...input };
  if (!isValidISODate(t.date)) throw new Error('Please enter a valid date.');
  t.description = String(t.description || '').trim().slice(0, 200);
  if (!t.description) throw new Error('Please enter a description.');
  if (!t.categoryId) t.categoryId = FALLBACK_CATEGORY_ID;
  if (!Number.isSafeInteger(t.amountCents) || t.amountCents <= 0 || t.amountCents > MAX_CENTS) {
    throw new Error('Please enter an amount greater than $0.00.');
  }
  if (!Array.isArray(t.payments) || t.payments.length === 0) {
    throw new Error('Please choose a payment account.');
  }
  const seen = new Set();
  t.payments = t.payments.map((p) => {
    if (!p.accountId || (accountIdSet && !accountIdSet.has(p.accountId))) {
      throw new Error('One of the payment accounts no longer exists.');
    }
    if (seen.has(p.accountId)) throw new Error('Each account can only appear once in a split.');
    seen.add(p.accountId);
    if (!Number.isSafeInteger(p.amountCents) || p.amountCents <= 0) {
      throw new Error('Each payment amount must be greater than $0.00.');
    }
    return { accountId: p.accountId, amountCents: p.amountCents };
  });
  const paid = t.payments.reduce((s, p) => s + p.amountCents, 0);
  if (paid !== t.amountCents) {
    throw new Error('Payment amounts must add up to the total.');
  }
  t.accountIds = t.payments.map((p) => p.accountId);
  return t;
}

async function accountIdSet() {
  const accounts = await getAll(STORES.accounts);
  return new Set(accounts.map((a) => a.id));
}

export async function addTransaction(data) {
  const now = nowISO();
  const record = validateTransaction({
    id: uid('tx_'),
    source: 'quick_entry',
    ...data,
    createdAt: now,
    updatedAt: now,
  }, await accountIdSet());
  await withStores([STORES.transactions], 'readwrite', (tx) => {
    tx.objectStore(STORES.transactions).add(record); // add() never overwrites an existing id
  });
  return record;
}

export async function updateTransaction(id, changes) {
  const ids = await accountIdSet();
  return withStores([STORES.transactions], 'readwrite', async (tx) => {
    const store = tx.objectStore(STORES.transactions);
    const existing = await reqToPromise(store.get(id));
    if (!existing) throw new Error('This transaction no longer exists.');
    const record = validateTransaction({
      ...existing, ...changes, id, createdAt: existing.createdAt, updatedAt: nowISO(),
    }, ids);
    store.put(record);
    return record;
  });
}

/** Re-insert a previously deleted record exactly as it was (used by Undo). */
export async function restoreTransaction(record) {
  return withStores([STORES.transactions], 'readwrite', (tx) => {
    tx.objectStore(STORES.transactions).put(record);
  });
}

export async function deleteTransaction(id) {
  return withStores([STORES.transactions], 'readwrite', (tx) => {
    tx.objectStore(STORES.transactions).delete(id);
  });
}

/* ---------------- Accounts ---------------- */

export function cleanAliases(list, name) {
  const set = new Set();
  for (const a of [...(list || []), name]) {
    const v = String(a || '').trim().toLowerCase();
    if (v) set.add(v);
  }
  return [...set];
}

export async function listAccounts() {
  const rows = await getAll(STORES.accounts);
  return rows.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

export async function saveAccount(data) {
  const name = String(data.name || '').trim().slice(0, 40);
  if (!name) throw new Error('Please enter an account name.');
  const accounts = await listAccounts();
  const clash = accounts.find((a) => a.id !== data.id && a.name.toLowerCase() === name.toLowerCase());
  if (clash) throw new Error(`An account named "${clash.name}" already exists.`);
  const now = nowISO();
  const existing = accounts.find((a) => a.id === data.id);
  const record = {
    ...(existing || { id: uid('acc_'), createdAt: now, sortOrder: accounts.length, archived: false }),
    name,
    type: normaliseAccountType(data.type ?? existing?.type),
    aliases: cleanAliases(data.aliases, name),
    archived: !!data.archived,
    isDefault: !!data.isDefault,
    updatedAt: now,
  };
  if (record.archived) record.isDefault = false;
  await withStores([STORES.accounts], 'readwrite', (tx) => {
    const store = tx.objectStore(STORES.accounts);
    if (record.isDefault) {
      for (const a of accounts) {
        if (a.id !== record.id && a.isDefault) store.put({ ...a, isDefault: false, updatedAt: now });
      }
    }
    store.put(record);
    // Guarantee there is always a default account.
    if (!record.isDefault && !accounts.some((a) => a.id !== record.id && a.isDefault && !a.archived)) {
      const fallback = accounts.find((a) => a.id !== record.id && !a.archived) || (!record.archived ? record : null);
      if (fallback) store.put({ ...fallback, isDefault: true, updatedAt: now });
    }
  });
  return record;
}

/**
 * Add or update many accounts in ONE transaction (all-or-nothing).
 * Rows are matched to existing accounts by name (case-insensitive).
 * Shortcut words already used by a different account are dropped and reported.
 * @param {{name:string,type?:string,aliases?:string[],active?:boolean}[]} rows
 */
export async function importAccounts(rows) {
  const accounts = await listAccounts();
  const now = nowISO();
  const byName = new Map(accounts.map((a) => [a.name.toLowerCase(), { ...a }]));
  const report = { added: 0, updated: 0, droppedAliases: [] };
  const touched = [];
  let order = accounts.length;

  for (const row of rows) {
    const name = String(row.name || '').trim().slice(0, 40);
    if (!name) continue;
    const key = name.toLowerCase();
    const existing = byName.get(key);
    const rec = existing || { id: uid('acc_'), createdAt: now, sortOrder: order++, isDefault: false };
    rec.name = name;
    rec.type = normaliseAccountType(row.type ?? rec.type);
    rec.archived = row.active === false;
    if (rec.archived) rec.isDefault = false;
    rec.aliases = cleanAliases([...(existing?.aliases || []), ...(row.aliases || [])], name);
    rec.updatedAt = now;
    if (existing) report.updated++; else report.added++;
    byName.set(key, rec);
    touched.push(rec);
  }

  // Resolve shortcut clashes: the first account (in list order) to claim a word keeps it.
  const owner = new Map();
  for (const acc of [...byName.values()].sort((a, b) => a.sortOrder - b.sortOrder)) {
    acc.aliases = acc.aliases.filter((w) => {
      const prev = owner.get(w);
      if (prev && prev !== acc.id) { report.droppedAliases.push(`${w} (${acc.name})`); return false; }
      owner.set(w, acc.id);
      return true;
    });
  }

  const all = [...byName.values()];
  if (!all.some((a) => a.isDefault && !a.archived)) {
    const first = all.find((a) => !a.archived);
    if (first) { first.isDefault = true; if (!touched.includes(first)) touched.push(first); }
  }

  await withStores([STORES.accounts], 'readwrite', (tx) => {
    const store = tx.objectStore(STORES.accounts);
    for (const acc of all) store.put(acc); // aliases may have changed on untouched accounts too
  });
  return report;
}

export async function accountUsageCount(accountId) {
  return withStores([STORES.transactions], 'readonly', (tx) =>
    reqToPromise(tx.objectStore(STORES.transactions).index('accountIds').count(accountId)));
}

/** Delete only accounts with no transactions; otherwise the caller should archive. */
export async function deleteAccount(accountId) {
  if (await accountUsageCount(accountId) > 0) {
    throw new Error('This account has transactions. Archive it instead.');
  }
  const accounts = await listAccounts();
  const remaining = accounts.filter((a) => a.id !== accountId && !a.archived);
  if (remaining.length === 0) throw new Error('You need at least one active account.');
  const wasDefault = accounts.find((a) => a.id === accountId)?.isDefault;
  await withStores([STORES.accounts], 'readwrite', (tx) => {
    const store = tx.objectStore(STORES.accounts);
    store.delete(accountId);
    if (wasDefault) store.put({ ...remaining[0], isDefault: true, updatedAt: nowISO() });
  });
}

/* ---------------- Categories ---------------- */

export async function listCategories() {
  const rows = await getAll(STORES.categories);
  return rows.sort((a, b) => a.sortOrder - b.sortOrder);
}

export function cleanKeywords(list) {
  const set = new Set();
  for (const k of list || []) {
    const v = String(k || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (v) set.add(v);
  }
  return [...set];
}

export async function saveCategory(data) {
  const name = String(data.name || '').trim().slice(0, 40);
  if (!name) throw new Error('Please enter a category name.');
  const cats = await listCategories();
  const clash = cats.find((c) => c.id !== data.id && c.name.toLowerCase() === name.toLowerCase());
  if (clash) throw new Error(`A category named "${clash.name}" already exists.`);
  if (data.id === FALLBACK_CATEGORY_ID && data.archived) throw new Error('“Others” is needed as the fallback category.');
  const now = nowISO();
  const existing = cats.find((c) => c.id === data.id);
  const record = {
    ...(existing || { id: uid('cat_'), createdAt: now, sortOrder: cats.length, builtIn: false }),
    name,
    examples: String(data.examples ?? existing?.examples ?? '').trim().slice(0, 120),
    keywords: cleanKeywords(data.keywords),
    archived: !!data.archived,
    updatedAt: now,
  };
  await withStores([STORES.categories], 'readwrite', (tx) => { tx.objectStore(STORES.categories).put(record); });
  return record;
}

export async function categoryUsageCount(categoryId) {
  return withStores([STORES.transactions], 'readonly', (tx) =>
    reqToPromise(tx.objectStore(STORES.transactions).index('categoryId').count(categoryId)));
}

/** Delete only unused, non-fallback categories; otherwise the caller should archive. */
export async function deleteCategory(categoryId) {
  if (categoryId === FALLBACK_CATEGORY_ID) throw new Error('“Others” cannot be deleted.');
  if (await categoryUsageCount(categoryId) > 0) throw new Error('This category has transactions. Archive it instead.');
  await withStores([STORES.categories], 'readwrite', (tx) => { tx.objectStore(STORES.categories).delete(categoryId); });
}

/* ---------------- Recurring expenses ---------------- */

export async function listRecurring() {
  const rows = await getAll(STORES.recurring);
  return rows.sort((a, b) => (Number(b.active) - Number(a.active))
    || String(a.nextDate || '9999').localeCompare(String(b.nextDate || '9999'))
    || a.description.localeCompare(b.description));
}

export async function saveRecurring(data) {
  const ids = await accountIdSet();
  const existing = data.id ? await getOne(STORES.recurring, data.id) : null;
  if (!['monthly', 'weekly', 'yearly'].includes(data.frequency)) throw new Error('Please choose how often it repeats.');
  if (!isValidISODate(data.startDate)) throw new Error('Please choose a start date.');
  if (data.endDate && (!isValidISODate(data.endDate) || data.endDate < data.startDate)) {
    throw new Error('End date must be after the start date.');
  }
  // Reuse transaction validation for description / amount / payments.
  const base = validateTransaction({
    date: data.startDate, description: data.description, categoryId: data.categoryId,
    amountCents: data.amountCents, payments: data.payments,
  }, ids);
  const now = nowISO();
  const rule = {
    ...(existing || { id: uid('rec_'), createdAt: now, lastGeneratedDate: null }),
    description: base.description,
    categoryId: base.categoryId,
    amountCents: base.amountCents,
    payments: base.payments,
    frequency: data.frequency,
    interval: 1,
    startDate: data.startDate,
    endDate: data.endDate || null,
    active: data.active !== false,
    updatedAt: now,
  };
  // Next due date: first occurrence after anything already generated (never re-create past ones).
  const from = rule.lastGeneratedDate && rule.lastGeneratedDate >= rule.startDate
    ? nextDay(rule.lastGeneratedDate) : rule.startDate;
  rule.nextDate = firstOnOrAfter(rule, from)?.date || null;
  await withStores([STORES.recurring], 'readwrite', (tx) => { tx.objectStore(STORES.recurring).put(rule); });
  return rule;
}

function nextDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return dt.toISOString().slice(0, 10);
}

/** Deletes the rule only. Expenses it already added stay in your history. */
export async function deleteRecurring(id) {
  return withStores([STORES.recurring], 'readwrite', (tx) => { tx.objectStore(STORES.recurring).delete(id); });
}

export async function recurringUsageCount(id) {
  return withStores([STORES.transactions], 'readonly', (tx) =>
    reqToPromise(tx.objectStore(STORES.transactions).index('recurringId').count(id)));
}

/**
 * Add every recurring expense that has fallen due (up to today, SGT).
 * Safe to call any number of times, from any number of open windows: each
 * occurrence has a fixed transaction id, and the rule and its transactions are
 * written in the same database transaction, so nothing is ever added twice.
 * @returns {Promise<{created: number, rules: string[]}>}
 */
export async function runRecurring(today = todayISO()) {
  const rules = await listRecurring();
  const ids = await accountIdSet();
  const result = { created: 0, rules: [] };
  for (const r of rules) {
    if (!r.active || !r.nextDate || r.nextDate > today) continue;
    const created = await withStores([STORES.recurring, STORES.transactions], 'readwrite', async (tx) => {
      const recStore = tx.objectStore(STORES.recurring);
      const txStore = tx.objectStore(STORES.transactions);
      const rule = await reqToPromise(recStore.get(r.id)); // re-read inside the transaction
      if (!rule || !rule.active || !rule.nextDate || rule.nextDate > today) return 0;
      const { dates, nextDate } = dueOccurrences(rule, today);
      let n = 0;
      const now = nowISO();
      for (const date of dates) {
        const id = `tx_${rule.id}_${date}`;
        if (await reqToPromise(txStore.getKey(id))) continue; // already exists
        let record;
        try {
          record = validateTransaction({
            id, date, description: rule.description, categoryId: rule.categoryId,
            amountCents: rule.amountCents, payments: rule.payments,
            source: 'recurring', recurringId: rule.id, createdAt: now, updatedAt: now,
          }, ids);
        } catch { continue; } // e.g. its account was deleted; skip rather than corrupt
        txStore.add(record);
        n++;
      }
      recStore.put({ ...rule, nextDate, lastGeneratedDate: dates.at(-1) || rule.lastGeneratedDate });
      return n;
    });
    if (created) { result.created += created; result.rules.push(r.description); }
  }
  return result;
}

/* ---------------- Backup ---------------- */

export async function exportAll() {
  const [accounts, categories, transactions, recurring] = await Promise.all([
    getAll(STORES.accounts), getAll(STORES.categories), getAll(STORES.transactions), getAll(STORES.recurring),
  ]);
  return {
    app: 'pocket-ledger',
    format: 1,
    schemaVersion: DB_VERSION,
    exportedAt: nowISO(),
    currency: 'SGD',
    accounts, categories, transactions, recurring,
  };
}

/**
 * Merge a backup into the database. Existing records are only replaced when the
 * backup copy is newer (by updatedAt). Nothing is deleted.
 */
export async function importBackup(data) {
  if (!data || data.app !== 'pocket-ledger' || !Array.isArray(data.transactions)) {
    throw new Error('This file is not a Pocket Ledger backup.');
  }
  const result = { added: 0, updated: 0, skipped: 0 };
  await withStores([STORES.accounts, STORES.categories, STORES.transactions, STORES.recurring], 'readwrite', async (tx) => {
    const merge = async (storeName, rows, validate) => {
      const store = tx.objectStore(storeName);
      for (const row of rows || []) {
        if (!row || typeof row.id !== 'string') { result.skipped++; continue; }
        let clean;
        try { clean = validate ? validate(row) : row; } catch { result.skipped++; continue; }
        const existing = await reqToPromise(store.get(row.id));
        if (!existing) { store.put(clean); if (storeName === STORES.transactions) result.added++; }
        else if ((clean.updatedAt || '') > (existing.updatedAt || '')) {
          store.put(clean); if (storeName === STORES.transactions) result.updated++;
        } else if (storeName === STORES.transactions) result.skipped++;
      }
    };
    await merge(STORES.categories, data.categories);
    await merge(STORES.accounts, data.accounts, (a) => {
      if (!a.name) throw new Error('bad account');
      // Imported accounts never steal the default flag silently.
      return { ...a, type: normaliseAccountType(a.type), aliases: cleanAliases(a.aliases, a.name), isDefault: false };
    });
    const accountIds = new Set([
      ...(await reqToPromise(tx.objectStore(STORES.accounts).getAllKeys())),
    ]);
    await merge(STORES.recurring, data.recurring, (r) => {
      if (!r.description || !Number.isSafeInteger(r.amountCents) || !isValidISODate(r.startDate)) throw new Error('bad rule');
      return r;
    });
    await merge(STORES.transactions, data.transactions, (t) => {
      const v = validateTransaction(t, accountIds);
      if (!v.createdAt) v.createdAt = nowISO();
      if (!v.updatedAt) v.updatedAt = v.createdAt;
      return v;
    });
  });
  return result;
}

/* ---------------- Storage persistence ---------------- */

export async function storageStatus() {
  const s = navigator.storage;
  const status = { supported: !!s?.persist, persisted: null, usage: null, quota: null };
  try { if (s?.persisted) status.persisted = await s.persisted(); } catch { /* ignore */ }
  try {
    if (s?.estimate) { const e = await s.estimate(); status.usage = e.usage; status.quota = e.quota; }
  } catch { /* ignore */ }
  return status;
}

export async function requestPersistence() {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch { return false; }
}
