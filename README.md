# Pocket Ledger

A private, offline personal expense tracker for iPhone. Type `Lunch 6.50 DBS` and you're done.

- **No servers, no accounts, no analytics.** Everything is stored in IndexedDB on your device.
- **No dependencies.** Plain HTML, CSS and JavaScript (ES modules). Nothing is loaded from other sites.
- **Works offline** through a service worker, and installs to the Home Screen.
- **Recurring expenses** (subscriptions, insurance, allowances) are added automatically when due.
- **Your own accounts and categories**: add, rename, archive; paste your account list from a spreadsheet.
- Money is stored as **integer cents**. Currency SGD, time zone Asia/Singapore, dates shown as `DD MMM YYYY`.

## Deploy (GitHub Pages)

1. Create a new repository and upload everything in this folder (keep the folder structure).
2. In the repo, go to **Settings → Pages**, set **Source** to *Deploy from a branch*, branch `main`, folder `/ (root)`.
3. Open the Pages URL in **Safari** on your iPhone → **Share → Add to Home Screen**.
4. Open the app from the Home Screen icon. Use it from there from now on.

> On iPhone, the Home Screen app has **its own storage**, separate from Safari. Data entered in Safari will not appear in the Home Screen app. Pick one (the Home Screen app is best) and stick with it.

Any static host with HTTPS works (service workers need HTTPS; `localhost` is fine for testing).

## Quick entry

| You type | Result |
|---|---|
| `Lunch 6.50 DBS` | $6.50 · Food & Drink · DBS · today |
| `Grab 14.20 yesterday` | dated yesterday, default account |
| `Kopi 1.4 mon` | most recent Monday (today counts) |
| `Fairprice 52.30 12/11` | 12 Nov (DD/MM). Also `12 nov`, `12nov`, `2026-11-12` |
| `Dinner DBS 25 Cash 15` | $40 split: DBS $25 + Cash $15 |
| `Dinner 40 DBS 25 Cash` | $40 split; Cash pays the remaining $15 |
| `Book 18 #education` | forces the category |

- Account shortcuts work anywhere in the entry: `Lunch 6.50 citi`, `Kopi 1.40 lah`, `Grab 14 uob one`.
- If you type a bank name (DBS, OCBC, UOB, PayLah…) that isn't an account yet, a **+ Add as account** button appears.
- Each account can have **shortcuts** (Accounts → tap an account), e.g. `lf` for "DBS Live Fresh".
- Categories are chosen by keyword matching, all on-device. Tap any transaction to fix it.
- The preview chips under the box are tappable: change the **category**, **account** or **date** before you send.
- The placeholder cycles through examples using your own account shortcuts.
- After adding, a "✓ Added … · Undo" line appears inside the entry box for a few seconds.
- **Light/dark:** tap the moon/sun button (top right) to switch; it remembers your choice. Settings → Appearance → *Match iPhone* goes back to following the phone.

## Accounts

**Accounts tab → Add account** for a new card: name, type (Credit Card, Debit Card, Bank Account, E-wallet, Cash, Other) and shortcuts.

**Accounts tab → Paste list** imports rows copied from a spreadsheet (header row included):

```
Account ID  Account Name    Account Type  Aliases                         Active
A001        Citibank Miles  Credit Card   citi, citibank, citibank miles  TRUE
```

The ID column is ignored. Accounts with the same name are updated, not duplicated; `Active = FALSE` archives an account. Accounts with expenses can be archived but not deleted, so history stays intact.

## Categories

Settings → Categories. Each category has examples and **keywords**; when a word in your entry matches a keyword, that category is chosen. Add your own (e.g. "Car" with `parking, road tax, servicing`). Categories with expenses can be archived but not deleted. "Others" is the fallback and is always kept.

## Recurring expenses

Home → Recurring (or Settings → Recurring expenses). Set amount, category, account, how often it repeats (monthly, weekly, yearly), first payment date and an optional end date.

- Each one is written to your history on its due date. If the app was closed, it catches up next time you open it.
- If the first payment date is in the past, the missed entries are added straight away.
- Monthly on the 31st falls back to the last day of shorter months.
- Each entry has a fixed id, so opening the app many times (or in two windows) never creates duplicates.
- Editing a rule changes future entries only; deleting it keeps entries already added.

## Data safety

- The database is only ever opened, never cleared. Refreshing, closing, or deploying a new version keeps your data.
- No sample transactions are ever created. A first launch only adds the default categories and one "Cash" account.
- The app asks the browser for **persistent storage** (Settings shows the status).
- **Export a backup regularly** (Settings → Export backup). If the Home Screen app is deleted, iOS deletes its data too. Import merges a backup back in and never deletes anything.

## Releasing an update

1. Make your changes.
2. Bump `CACHE_VERSION` in `sw.js` (and `APP_VERSION` in `js/app.js`).
3. Push. Next time the app opens, it shows **"An update is ready · Reload"**.

The service worker only caches app files; it never touches IndexedDB.

## Database versions

- **v1**: accounts, categories, transactions.
- **v2**: account `type`, the new category set (existing category ids kept; e.g. "Bills & Utilities" became "Housing & Utilities"), `recurring` rules, and a `recurringId` index on transactions.

## Changing the database schema

The schema lives in `js/db.js`.

1. Increase `DB_VERSION` by 1.
2. Add a function for that version to `MIGRATIONS` (for example `2(db, tx) { … }`).
3. Migrations should only **add** stores/indexes or **transform** records, never delete data.

The upgrade handler runs every migration between the stored version and the new one in order, so a phone that skipped several releases upgrades safely.

## Transaction record

```js
{
  id: "tx_…",                 // unique id
  date: "2026-11-27",         // calendar date in Asia/Singapore
  description: "Lunch",
  categoryId: "cat_food",
  amountCents: 650,           // integer cents (SGD)
  payments: [{ accountId: "acc_…", amountCents: 650 }], // one or more; must sum to amountCents
  accountIds: ["acc_…"],      // derived, for indexing
  source: "quick_entry",      // quick_entry | manual | recurring
  recurringId: "rec_…",       // only for entries created by a recurring rule
  rawInput: "Lunch 6.50 DBS", // what you typed, kept for reference
  createdAt: "2026-11-27T04:12:00.000Z",
  updatedAt: "2026-11-27T04:12:00.000Z"
}
```

## Files

```
index.html               App shell (strict Content Security Policy: same-origin only)
manifest.webmanifest     Install metadata
sw.js                    Offline cache for app files
css/styles.css           Styles
js/app.js                UI, views, routing
js/db.js                 IndexedDB, migrations, validation, backup
js/parser.js             Quick-entry parser and categoriser
js/util.js               Money (cents), dates (SGT), helpers
js/recurring.js          Recurring schedule maths (month-end, leap years, catch-up)
js/theme.js              Category colours and icons
js/theme-init.js         Applies light/dark before the page draws
icons/                   App icons
tests/*.test.mjs         `node tests/parser.test.mjs` and `node tests/recurring.test.mjs`
```
