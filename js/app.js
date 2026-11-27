import * as db from './db.js';
import { parseEntry } from './parser.js';
import { categoryBadge, categoryStyle, accountBadge, accountTypeStyle } from './theme.js';
import { FREQUENCIES, describeSchedule, describeNext, monthlyEquivalentCents } from './recurring.js';
import {
  formatMoney, formatDate, formatDayHeading, formatMonth, formatMonthShort, monthRange,
  shiftMonth, currentMonthKey, monthOf, todayISO, escapeHtml as h, parseAmountToCents,
  centsToInput, daysInMonth, normalise, addDays, isValidISODate,
} from './util.js';

export const APP_VERSION = '1.4.0';

const state = {
  month: currentMonthKey(),
  accounts: [],
  categories: [],
  historyQuery: '',
  historyLimit: 150,
  historyFilter: null, // { kind: 'account'|'category', id, month }
  insightsView: 'category',
  route: 'home',
  persistAsked: false,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $view = $('#view');
const $title = $('#view-title');
const $overlay = $('#overlay-root');

const ROUTES = {
  home: { title: 'Home', render: renderHome },
  history: { title: 'History', render: renderHistory },
  insights: { title: 'Insights', render: renderInsights },
  accounts: { title: 'Accounts', render: renderAccounts },
};

const ICONS = {
  prev: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  next: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M9.5 5.5 16 12l-6.5 6.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  send: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
};

/* ================= Reference data ================= */

async function loadRefs() {
  [state.accounts, state.categories] = await Promise.all([db.listAccounts(), db.listCategories()]);
}
const catById = (id) => state.categories.find((c) => c.id === id);
const accById = (id) => state.accounts.find((a) => a.id === id);
const catName = (id) => catById(id)?.name || 'Other';
const accName = (id) => accById(id)?.name || 'Unknown account';
const catBadge = (id, size) => categoryBadge(id, catName(id), size);
const activeAccounts = () => state.accounts.filter((a) => !a.archived);
const defaultAccount = () => activeAccounts().find((a) => a.isDefault) || activeAccounts()[0] || null;

function paymentsLabel(payments) {
  if (!payments?.length) return '';
  if (payments.length === 1) return accName(payments[0].accountId);
  return payments.map((p) => `${accName(p.accountId)} ${formatMoney(p.amountCents)}`).join(' + ');
}

/* ================= Routing ================= */

function currentRoute() {
  const key = location.hash.replace(/^#/, '');
  return ROUTES[key] ? key : 'home';
}

let renderSeq = 0;
async function render() {
  const route = currentRoute();
  const changed = route !== state.route;
  if (changed && route !== 'history') state.historyFilter = null; // drill-down filters are temporary
  state.route = route;
  $title.textContent = ROUTES[route].title;
  document.querySelectorAll('.tab').forEach((t) => {
    if (t.dataset.tab === route) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  const seq = ++renderSeq;
  try {
    await ROUTES[route].render(seq);
  } catch (err) {
    console.error(err);
    if (seq === renderSeq) $view.innerHTML = `<div class="card empty"><strong>Something went wrong</strong>${h(err.message)}</div>`;
  }
  if (changed) window.scrollTo(0, 0);
}

/** Re-render the active tab without losing the quick-entry focus on Home. */
async function refresh() {
  if (state.route === 'home' && $('#entry-input')) return refreshHomeData();
  if (state.route === 'history' && $('#history-list')) return refreshHistoryList();
  return render();
}

/* ================= Shared pieces ================= */

function monthNav(id, extraClass = '') {
  const atCurrent = state.month >= currentMonthKey();
  return `
    <div class="month-nav ${extraClass}" id="${id}">
      <button class="icon-btn" data-month="-1" type="button" aria-label="Previous month">${ICONS.prev}</button>
      <button class="label" data-month="0" type="button" aria-label="Go to current month">${h(formatMonth(state.month))}</button>
      <button class="icon-btn" data-month="1" type="button" aria-label="Next month" ${atCurrent ? 'disabled' : ''}>${ICONS.next}</button>
    </div>`;
}

function bindMonthNav(root, onChange) {
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-month]');
    if (!btn || btn.disabled) return;
    const d = Number(btn.dataset.month);
    const next = d === 0 ? currentMonthKey() : shiftMonth(state.month, d);
    if (next > currentMonthKey()) return;
    state.month = next;
    onChange();
  });
}

function txRow(tx, { showDate = true } = {}) {
  const cat = catName(tx.categoryId);
  const parts = [cat, paymentsLabel(tx.payments)];
  if (showDate) parts.push(formatDayHeading(tx.date));
  return `
    <li>
      <button class="tx" type="button" data-tx="${h(tx.id)}">
        ${catBadge(tx.categoryId)}
        <span class="tx-main">
          <span class="tx-title" style="display:block">${h(tx.description)}</span>
          <span class="tx-sub" style="display:block">${h(parts.join(' · '))}${tx.source === 'recurring' ? ' · <span class="rec-mark">Recurring</span>' : ''}</span>
        </span>
        <span class="tx-amount">${formatMoney(tx.amountCents)}</span>
      </button>
    </li>`;
}

function bindTxClicks(root) {
  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-tx]');
    if (!btn) return;
    const tx = await db.getOne(db.STORES.transactions, btn.dataset.tx);
    if (tx) openTxEditor(tx);
  });
}

/* ================= Home ================= */

let placeholderTimer = null;

async function renderHome(seq) {
  if (seq !== renderSeq) return;
  clearInterval(placeholderTimer);
  $view.innerHTML = `
    <div class="stack">
      <form class="card entry" id="entry-form" autocomplete="off" novalidate>
        <div class="entry-row">
          <input id="entry-input" class="entry-input" type="text" inputmode="text"
            placeholder="Lunch 6.50" enterkeyhint="send" autocomplete="off"
            autocorrect="off" autocapitalize="sentences" spellcheck="false" maxlength="200"
            aria-label="Quick expense entry" aria-describedby="entry-preview">
          <button class="entry-submit" id="entry-submit" type="submit" aria-label="Add expense" disabled>${ICONS.send}</button>
        </div>
        <div class="preview" id="entry-preview" aria-live="polite"></div>
        <div class="entry-foot">
          <span class="faint entry-tip" id="entry-tip"></span>
          <button type="button" class="link link-subtle" id="entry-details">Add with details</button>
        </div>
      </form>
      <section class="hero" aria-label="Month summary">
        ${monthNav('home-month', 'on-dark')}
        <div class="hero-top">
          <div>
            <div class="summary-label">Spent this month</div>
            <div class="summary-total" id="home-total">—</div>
          </div>
          <div class="summary-count" id="home-count"></div>
        </div>
        <div class="spark" id="home-spark" aria-hidden="true"></div>
        <div class="hero-foot" id="home-foot"></div>
      </section>
    </div>
    <h2 class="section-title"><span>Recent</span><a class="link" href="#history">View all</a></h2>
    <div class="card card-flush" id="home-recent"></div>
    <div class="card card-flush" id="home-recurring" style="margin-top:14px"></div>
  `;
  $('#home-recurring').addEventListener('click', (e) => { if (e.target.closest('[data-open-recurring]')) openRecurringList(); });
  refreshRecurringCard();
  bindMonthNav($('#home-month'), homeMonthChanged);
  bindQuickEntry();
  bindTxClicks($('#home-recent'));
  await refreshHomeData();
}

function homeMonthChanged() {
  updateMonthLabel('#home-month');
  refreshHomeData();
}

function updateMonthLabel(sel) {
  const nav = $(sel);
  if (!nav) return;
  nav.outerHTML = monthNav(sel.slice(1), nav.classList.contains('on-dark') ? 'on-dark' : '');
  bindMonthNav($(sel), homeMonthChanged);
}

async function refreshHomeData() {
  const { start, end } = monthRange(state.month);
  const txs = await db.listTransactionsBetween(start, end);
  const total = txs.reduce((s, t) => s + t.amountCents, 0);
  const totalEl = $('#home-total');
  if (!totalEl) return;
  totalEl.textContent = formatMoney(total);
  $('#home-count').textContent = `${txs.length} ${txs.length === 1 ? 'expense' : 'expenses'}`;
  const isCurrent = state.month === currentMonthKey();
  const label = $('.summary-label');
  if (label) label.textContent = isCurrent ? 'Spent this month' : 'Spent that month';
  // Daily spending bars for the month.
  const [yy, mm] = state.month.split('-').map(Number);
  const dim = daysInMonth(yy, mm);
  const perDay = new Array(dim).fill(0);
  for (const t of txs) perDay[Number(t.date.slice(8, 10)) - 1] += t.amountCents;
  const max = Math.max(...perDay, 1);
  const today = todayISO();
  const todayIdx = isCurrent ? Number(today.slice(8, 10)) - 1 : dim - 1;
  $('#home-spark').innerHTML = perDay.map((c, i) => `<span class="${i > todayIdx ? 'future' : ''}${isCurrent && i === todayIdx ? ' today' : ''}" style="height:${c ? Math.max(8, Math.round((c / max) * 100)) : 4}%"></span>`).join('');
  const daysSoFar = todayIdx + 1;
  const todayCents = isCurrent ? perDay[todayIdx] : 0;
  $('#home-foot').innerHTML = txs.length
    ? (isCurrent
      ? `<span>Today <strong class="num">${formatMoney(todayCents)}</strong></span><span>Avg <strong class="num">${formatMoney(Math.round(total / daysSoFar))}</strong>/day</span>`
      : `<span>Avg <strong class="num">${formatMoney(Math.round(total / dim))}</strong>/day</span><span>Biggest day <strong class="num">${formatMoney(Math.max(...perDay))}</strong></span>`)
    : `<span>${isCurrent ? 'A fresh month. Nothing spent yet.' : 'Nothing recorded this month.'}</span>`;
  const recent = $('#home-recent');
  recent.innerHTML = txs.length
    ? `<ul class="tx-list">${txs.slice(0, 8).map((t) => txRow(t)).join('')}</ul>`
    : `<div class="empty"><strong>No expenses ${isCurrent ? 'yet this month' : 'in ' + h(formatMonth(state.month))}</strong>Type one in the box above, e.g. “Coffee 4.20”.</div>`;
}

function parseCtx() {
  return { accounts: state.accounts, categories: state.categories, defaultAccountId: defaultAccount()?.id, today: todayISO() };
}

/** Example entries built from the user's own accounts, to teach the syntax. */
function entryExamples() {
  const accs = activeAccounts();
  const word = (a) => (a ? (extraAliases(a)[0] || a.name.toLowerCase()) : '');
  const card = accs.find((a) => a.type === 'credit_card') || accs.find((a) => !a.isDefault) || accs[0];
  const other = accs.find((a) => a !== card && a.type !== 'credit_card') || accs.find((a) => a !== card);
  const ex = [
    { text: `Lunch 6.50${card ? ' ' + word(card) : ''}`, tip: 'Add an account shortcut' },
    { text: 'Grab 14.20 yesterday', tip: 'Add a date: yesterday, mon, 12/11' },
    { text: 'Kopi 1.40', tip: 'No account? Your default is used' },
  ];
  if (card && other) ex.push({ text: `Dinner ${word(card)} 30 ${word(other)} 12`, tip: 'Split across two accounts' });
  ex.push({ text: 'Book 18 #education', tip: 'Choose a category with #' });
  ex.push({ text: 'Fairprice 52.30 12/11', tip: 'Dates are day/month' });
  return ex;
}

function bindQuickEntry() {
  const form = $('#entry-form');
  const input = $('#entry-input');
  const submit = $('#entry-submit');
  const preview = $('#entry-preview');
  const tip = $('#entry-tip');
  let overrides = {}; // choices made by tapping chips: { categoryId, accountId, date }

  // Rotate example placeholders while the box is empty.
  const examples = entryExamples();
  let exIdx = 0;
  const showExample = () => {
    const ex = examples[exIdx % examples.length];
    input.placeholder = ex.text;
    if (!input.value.trim()) tip.textContent = ex.tip;
  };
  showExample();
  placeholderTimer = setInterval(() => {
    if (!document.body.contains(input)) { clearInterval(placeholderTimer); return; }
    if (input.value) return;
    exIdx++;
    showExample();
  }, 3500);

  const parse = () => {
    const r = parseEntry(input.value, parseCtx());
    if (!r.ok) return r;
    if (overrides.categoryId && catById(overrides.categoryId)) { r.categoryId = overrides.categoryId; r.categoryExplicit = true; }
    if (overrides.accountId && accById(overrides.accountId) && r.payments.length === 1) {
      r.payments = [{ accountId: overrides.accountId, amountCents: r.amountCents }];
      r.accountExplicit = true;
    }
    if (overrides.date) { r.date = overrides.date; r.dateExplicit = true; }
    return r;
  };

  const chipBtn = (kind, label, set) =>
    `<button type="button" class="chip chip-pick${set ? ' chip-set' : ''}" data-pick="${kind}" aria-label="Change ${kind}: ${h(label)}">${h(label)}<svg viewBox="0 0 12 8" width="9" height="6" aria-hidden="true"><path d="M1 1.5 6 6.5l5-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;

  const update = () => {
    const text = input.value;
    if (!text.trim()) overrides = {};
    const r = parse();
    submit.disabled = !r.ok;
    if (!text.trim()) {
      preview.innerHTML = '';
      showExample();
      return r;
    }
    tip.textContent = r.ok ? 'Tap a chip to change it' : '';
    const chips = [];
    if (r.amountCents != null && r.amountCents > 0) chips.push(`<span class="chip chip-strong num">${formatMoney(r.amountCents)}</span>`);
    if (r.description) chips.push(`<span class="chip">${h(r.description)}</span>`);
    if (r.ok) {
      chips.push(chipBtn('category', catName(r.categoryId), !!overrides.categoryId));
      chips.push(r.payments.length === 1
        ? chipBtn('account', paymentsLabel(r.payments), !!overrides.accountId)
        : `<span class="chip">${h(paymentsLabel(r.payments))}</span>`);
      chips.push(chipBtn('date', formatDayHeading(r.date), !!overrides.date));
    }
    if (r.unknownAccount) {
      chips.push(`<button type="button" class="chip chip-btn" data-add-account="${h(r.unknownAccount)}">+ Add “${h(r.unknownAccount)}” as account</button>`);
    }
    if (r.error && r.error !== 'empty') chips.push(`<span class="preview-error">${h(r.error)}</span>`);
    preview.innerHTML = chips.join('');
    return r;
  };

  input.addEventListener('input', () => { clearReceipt(); update(); });

  // Inline "sent" receipt with Undo, shown inside the entry card so nothing covers the box.
  let receiptTimer = null;
  const clearReceipt = () => { clearTimeout(receiptTimer); preview.querySelector('.receipt')?.remove(); };
  const showReceipt = (tx) => {
    clearReceipt();
    const when = tx.date === todayISO() ? '' : ` · ${formatDate(tx.date)}`;
    preview.innerHTML = `<div class="receipt" role="status">
      <span class="receipt-msg"><span class="receipt-tick" aria-hidden="true">✓</span>Added ${formatMoney(tx.amountCents)} ${h(tx.description)} · ${h(catName(tx.categoryId))}${h(when)}</span>
      <button type="button" class="receipt-undo">Undo</button></div>`;
    const undo = preview.querySelector('.receipt-undo');
    undo.addEventListener('pointerdown', (e) => { if (document.activeElement === input) e.preventDefault(); });
    undo.addEventListener('click', async () => {
      clearReceipt();
      await db.deleteTransaction(tx.id);
      await refresh();
      update();
      toast('Expense removed');
    }, { once: true });
    receiptTimer = setTimeout(clearReceipt, 6000);
  };

  // Keep the keyboard open when tapping the add button (like a chat app).
  submit.addEventListener('pointerdown', (e) => { if (document.activeElement === input) e.preventDefault(); });

  preview.addEventListener('pointerdown', (e) => {
    if (e.target.closest('[data-add-account]') && document.activeElement === input) e.preventDefault();
  });
  let pendingAccount = null;
  preview.addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      const r = parse();
      if (!r.ok) return;
      const kind = pick.dataset.pick;
      let chosen = null;
      if (kind === 'category') {
        chosen = await openChoice({
          title: 'Category',
          selected: r.categoryId,
          options: state.categories.filter((c) => !c.archived).map((c) => ({ id: c.id, label: c.name, sub: c.examples, badge: catBadge(c.id, 34) })),
        });
        if (chosen) overrides.categoryId = chosen;
      } else if (kind === 'account') {
        chosen = await openChoice({
          title: 'Paid with',
          selected: r.payments[0].accountId,
          options: activeAccounts().map((a) => ({ id: a.id, label: a.name, sub: TYPE_LABEL[a.type || 'other'], badge: accountBadge(a.type, 34) })),
        });
        if (chosen) overrides.accountId = chosen;
      } else if (kind === 'date') {
        const t = todayISO();
        chosen = await openChoice({
          title: 'Date',
          selected: r.date,
          options: [0, 1, 2, 3, 4, 5, 6].map((d) => {
            const iso = addDays(t, -d);
            return { id: iso, label: formatDayHeading(iso), sub: d < 2 ? formatDate(iso) : '' };
          }),
          customDate: true,
        });
        if (chosen) overrides.date = chosen;
      }
      update();
      input.focus();
      return;
    }
    const btn = e.target.closest('[data-add-account]');
    if (!btn || pendingAccount) return;
    const name = btn.dataset.addAccount;
    pendingAccount = (async () => {
      try {
        const saved = await db.saveAccount({ name, type: guessAccountType(name), aliases: [name.toLowerCase()], isDefault: false });
        await loadRefs();
        update();
        toast(`Added account “${name}”`, { action: 'Edit', onAction: () => openAccountEditor(accById(saved.id)) });
      } catch (err) { toast(err.message); }
    })().finally(() => { pendingAccount = null; });
  });

  let busy = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    if (pendingAccount) await pendingAccount; // make sure a just-added account is used
    const text = input.value.trim();
    const r = update();
    if (!r.ok) return;
    busy = true;
    try {
      const tx = await db.addTransaction({
        date: r.date,
        description: r.description,
        categoryId: r.categoryId,
        amountCents: r.amountCents,
        payments: r.payments,
        source: 'quick_entry',
        rawInput: text,
      });
      input.value = '';
      overrides = {};
      update();
      if (monthOf(tx.date) !== state.month) {
        state.month = monthOf(tx.date);
        updateMonthLabel('#home-month');
      }
      await refreshHomeData();
      showReceipt(tx);
      askPersistenceOnce();
    } catch (err) {
      toast(err.message || 'Could not save.');
    } finally {
      busy = false;
    }
  });

  $('#entry-details').addEventListener('click', () => {
    const r = parse();
    const hasText = input.value.trim().length > 0;
    openTxEditor(null, {
      date: r.date,
      description: hasText ? r.description : '',
      categoryId: hasText ? r.categoryId : undefined,
      amountCents: r.amountCents && r.amountCents > 0 ? r.amountCents : null,
      payments: r.payments,
      rawInput: input.value.trim(),
    }, () => { input.value = ''; overrides = {}; update(); });
  });

  update();
}

/**
 * Bottom-sheet picker. Resolves with the chosen id, or null if dismissed.
 * @param {{title:string, selected?:string, options:{id:string,label:string,sub?:string,badge?:string}[], customDate?:boolean}} cfg
 */
function openChoice({ title, selected, options, customDate = false }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'confirm-backdrop';
    wrap.innerHTML = `
      <div class="confirm-card choice-card" role="dialog" aria-modal="true" aria-label="${h(title)}">
        <div class="choice-head"><span class="confirm-title">${h(title)}</span>
          <button type="button" class="icon-btn" data-choice-close aria-label="Close">${ICONS.close}</button></div>
        <div class="choice-list" role="listbox">
          ${options.map((o) => `
            <button type="button" class="row-btn choice${o.id === selected ? ' selected' : ''}" role="option" aria-selected="${o.id === selected}" data-choice="${h(o.id)}">
              ${o.badge || ''}
              <span class="row-main"><span class="row-title">${h(o.label)}</span>${o.sub ? `<span class="row-sub" style="display:block">${h(o.sub)}</span>` : ''}</span>
              ${o.id === selected ? '<span class="choice-check" aria-hidden="true">✓</span>' : ''}
            </button>`).join('')}
        </div>
        ${customDate ? `<label class="field" style="margin-top:12px"><span class="field-label">Another date</span>
          <input class="input" type="date" data-choice-date max="${todayISO()}"></label>` : ''}
      </div>`;
    const done = (v) => { wrap.remove(); resolve(v); };
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap || e.target.closest('[data-choice-close]')) return done(null);
      const b = e.target.closest('[data-choice]');
      if (b) done(b.dataset.choice);
    });
    wrap.querySelector('[data-choice-date]')?.addEventListener('change', (e) => {
      if (isValidISODate(e.target.value)) done(e.target.value);
    });
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); });
    $overlay.appendChild(wrap);
    wrap.querySelector('.choice.selected')?.scrollIntoView({ block: 'center' });
  });
}

/* ================= History ================= */

async function renderHistory(seq) {
  if (seq !== renderSeq) return;
  $view.innerHTML = `
    <div class="search">
      <input id="history-search" type="search" placeholder="Search description, category, account"
        value="${h(state.historyQuery)}" enterkeyhint="search" autocomplete="off" autocorrect="off" aria-label="Search transactions">
    </div>
    <div id="history-filter"></div>
    <div id="history-list"></div>`;
  $('#history-filter').addEventListener('click', (e) => {
    if (!e.target.closest('[data-clear-filter]')) return;
    state.historyFilter = null;
    refreshHistoryList();
  });
  let timer;
  $('#history-search').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { state.historyQuery = e.target.value; state.historyLimit = 150; refreshHistoryList(); }, 150);
  });
  $('#history-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  bindTxClicks($('#history-list'));
  $('#history-list').addEventListener('click', (e) => {
    if (e.target.closest('#history-more')) { state.historyLimit += 150; refreshHistoryList(); }
  });
  await refreshHistoryList();
}

function matchesQuery(tx, q) {
  if (!q) return true;
  const hay = normalise([
    tx.description, catName(tx.categoryId), ...tx.payments.map((p) => accName(p.accountId)),
    centsToInput(tx.amountCents), formatDate(tx.date),
  ].join(' '));
  return q.split(' ').every((w) => hay.includes(w));
}

async function refreshHistoryList() {
  const list = $('#history-list');
  if (!list) return;
  const all = await db.listAllTransactions();
  const q = normalise(state.historyQuery);
  const f = state.historyFilter;
  const filterBox = $('#history-filter');
  if (filterBox) {
    filterBox.innerHTML = f ? `<div class="filter-chip">
      <span>${h(f.kind === 'account' ? accName(f.id) : catName(f.id))} · ${h(formatMonth(f.month))}</span>
      <button type="button" data-clear-filter aria-label="Clear filter">${ICONS.close}</button></div>` : '';
  }
  const inFilter = (t) => !f || (monthOf(t.date) === f.month
    && (f.kind === 'account' ? t.payments.some((p) => p.accountId === f.id) : t.categoryId === f.id));
  const rows = all.filter((t) => inFilter(t) && matchesQuery(t, q));
  if (!all.length) {
    list.innerHTML = '<div class="card empty"><strong>No transactions yet</strong>Expenses you add on Home will appear here.</div>';
    return;
  }
  if (!rows.length) {
    list.innerHTML = '<div class="card empty"><strong>No matches</strong>Try a different word.</div>';
    return;
  }
  const shown = rows.slice(0, state.historyLimit);
  // Totals per month/day are computed over all matching rows, not just those shown.
  const monthTotals = new Map();
  const dayTotals = new Map();
  for (const t of rows) {
    const m = monthOf(t.date);
    monthTotals.set(m, (monthTotals.get(m) || 0) + t.amountCents);
    dayTotals.set(t.date, (dayTotals.get(t.date) || 0) + t.amountCents);
  }
  let html = '';
  let month = null;
  let day = null;
  for (const t of shown) {
    const m = monthOf(t.date);
    if (m !== month) {
      if (day) html += '</ul></div>';
      html += `<div class="month-head"><span>${h(formatMonth(m))}</span><span class="num">${formatMoney(monthTotals.get(m))}</span></div>`;
      month = m; day = null;
    }
    if (t.date !== day) {
      if (day) html += '</ul></div>';
      html += `<div class="day-head"><strong>${h(formatDayHeading(t.date))}</strong><span class="num">${formatMoney(dayTotals.get(t.date))}</span></div><div class="card card-flush"><ul class="tx-list">`;
      day = t.date;
    }
    html += txRow(t, { showDate: false });
  }
  if (day) html += '</ul></div>';
  if (rows.length > shown.length) {
    html += `<div style="margin-top:16px"><button class="btn btn-block" id="history-more" type="button">Show more (${rows.length - shown.length} left)</button></div>`;
  }
  list.innerHTML = html;
}

/* ================= Insights ================= */

async function renderInsights(seq) {
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(state.month, i - 5));
  const txs = await db.listTransactionsBetween(monthRange(months[0]).start, monthRange(state.month).end);
  if (seq !== renderSeq) return;

  const byMonth = new Map(months.map((m) => [m, 0]));
  for (const t of txs) {
    const m = monthOf(t.date);
    if (byMonth.has(m)) byMonth.set(m, byMonth.get(m) + t.amountCents);
  }
  const monthTx = txs.filter((t) => monthOf(t.date) === state.month);
  const total = byMonth.get(state.month);
  const prevTotal = byMonth.get(months[4]);

  const [y, mo] = state.month.split('-').map(Number);
  const today = todayISO();
  const isCurrent = state.month === currentMonthKey();
  const daysCounted = isCurrent ? Number(today.slice(8, 10)) : daysInMonth(y, mo);
  const dailyAvg = Math.round(total / daysCounted);

  const byCat = new Map();
  const byAcc = new Map();
  const accCount = new Map();
  const catCount = new Map();
  let largest = null;
  for (const t of monthTx) {
    byCat.set(t.categoryId, (byCat.get(t.categoryId) || 0) + t.amountCents);
    for (const p of t.payments) {
      byAcc.set(p.accountId, (byAcc.get(p.accountId) || 0) + p.amountCents);
      accCount.set(p.accountId, (accCount.get(p.accountId) || 0) + 1);
    }
    catCount.set(t.categoryId, (catCount.get(t.categoryId) || 0) + 1);
    if (!largest || t.amountCents > largest.amountCents) largest = t;
  }

  let deltaText = '—';
  let deltaNote = 'No spending last month';
  if (prevTotal > 0) {
    const diff = total - prevTotal;
    deltaText = formatMoney(diff, { sign: true });
    const pct = Math.round((Math.abs(diff) * 100) / prevTotal);
    deltaNote = `${pct}% ${diff > 0 ? 'more' : diff < 0 ? 'less' : 'change'} than ${formatMonthShort(months[4])}${isCurrent ? ' (full month)' : ''}`;
  }

  const bars = (map, nameOf, { withIcon = false, counts, kind } = {}) => {
    const entries = [...map].sort((a, b) => b[1] - a[1]);
    const top = entries[0]?.[1] || 1;
    return `<ul class="bars">${entries.map(([id, cents]) => {
      const pct = total > 0 ? Math.round((cents * 100) / total) : 0;
      const color = withIcon ? categoryStyle(id).fg : 'var(--accent)';
      const n = counts?.get(id) || 0;
      return `<li class="${withIcon ? 'with-icon' : ''}">
        <button type="button" class="bar-btn" ${kind ? `data-drill="${kind}" data-id="${h(id)}"` : ''}>
        ${withIcon ? catBadge(id, 34) : ''}
        <div class="bar-body">
          <div class="bar-row"><span class="name">${h(nameOf(id))}${counts ? `<span class="count">${n}</span>` : ''}</span><span class="val">${formatMoney(cents)}<span class="pct">${pct}%</span></span></div>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.max(Math.round((cents * 100) / top), 2)}%;background:${color}"></div></div>
        </div>
        </button>
      </li>`;
    }).join('')}</ul>`;
  };
  // Stacked strip showing the month's category mix at a glance.
  const mix = [...byCat].sort((a, b) => b[1] - a[1])
    .map(([id, c]) => `<span style="flex:${c};background:${categoryStyle(id).fg}" title="${h(catName(id))}"></span>`).join('');

  const maxMonth = Math.max(...byMonth.values(), 1);

  $view.innerHTML = `
    <div class="stack">
      ${monthNav('ins-month')}
      ${monthTx.length === 0 ? `<div class="card empty"><strong>No expenses in ${h(formatMonth(state.month))}</strong>Insights appear once you add expenses.</div>` : `
      <div class="stat-grid">
        <div class="card stat"><div class="stat-label">Total spent</div><div class="stat-value">${formatMoney(total)}</div><div class="stat-note">${monthTx.length} ${monthTx.length === 1 ? 'transaction' : 'transactions'}</div></div>
        <div class="card stat"><div class="stat-label">Daily average</div><div class="stat-value">${formatMoney(dailyAvg)}</div><div class="stat-note">over ${daysCounted} ${daysCounted === 1 ? 'day' : 'days'}</div></div>
        <div class="card stat"><div class="stat-label">vs last month</div><div class="stat-value">${deltaText}</div><div class="stat-note">${h(deltaNote)}</div></div>
        <div class="card stat"><div class="stat-label">Largest expense</div><div class="stat-value">${formatMoney(largest.amountCents)}</div><div class="stat-note">${h(largest.description)}</div></div>
      </div>`}
    </div>
    ${monthTx.length ? `
    <div class="segmented" role="tablist" aria-label="Breakdown" id="ins-seg">
      <button type="button" role="tab" data-view="category" aria-selected="${state.insightsView === 'category'}">By category</button>
      <button type="button" role="tab" data-view="account" aria-selected="${state.insightsView === 'account'}">By account</button>
    </div>
    <div id="ins-breakdown">${state.insightsView === 'account'
      ? accountBreakdown(byAcc, accCount, total)
      : `<div class="card"><div class="mix">${mix}</div>${bars(byCat, catName, { withIcon: true, counts: catCount, kind: 'category' })}</div>`}</div>
    <p class="note">Tap a row to see its transactions.</p>` : ''}
    <h2 class="section-title"><span>Last 6 months</span></h2>
    <div class="card">
      <div class="trend" role="img" aria-label="Spending over the last six months">
        ${months.map((m) => `
          <div class="trend-col ${m === state.month ? 'current' : ''}">
            <div class="trend-bar" style="height:${Math.round((byMonth.get(m) / maxMonth) * 100)}%"></div>
            <div class="trend-label">${h(formatMonthShort(m))}</div>
          </div>`).join('')}
      </div>
      <ul class="bars" style="margin-top:12px">
        ${months.slice().reverse().map((m) => `<li><div class="bar-row"><span class="name">${h(formatMonth(m))}</span><span class="val">${formatMoney(byMonth.get(m))}</span></div></li>`).join('')}
      </ul>
    </div>`;
  bindMonthNav($('#ins-month'), render);
  $('#ins-seg')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]');
    if (!b || b.dataset.view === state.insightsView) return;
    state.insightsView = b.dataset.view;
    const y = window.scrollY;
    render().then(() => window.scrollTo(0, y));
  });
  $('#ins-breakdown')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-drill]');
    if (!b) return;
    state.historyFilter = { kind: b.dataset.drill, id: b.dataset.id, month: state.month };
    state.historyQuery = '';
    location.hash = '#history';
  });
}

/** Insights: spending per account, grouped by account type. Split payments count per account. */
function accountBreakdown(byAcc, accCount, total) {
  const typeOf = (id) => accById(id)?.type || 'other';
  const groups = db.ACCOUNT_TYPES
    .map(([type]) => {
      const rows = [...byAcc].filter(([id]) => typeOf(id) === type).sort((a, b) => b[1] - a[1]);
      return { type, rows, sum: rows.reduce((s, [, c]) => s + c, 0) };
    })
    .filter((g) => g.rows.length)
    .sort((a, b) => b.sum - a.sum);
  const top = Math.max(...byAcc.values(), 1);
  const pctOf = (c) => (total > 0 ? Math.round((c * 100) / total) : 0);
  const strip = groups.map((g) => `<span style="flex:${g.sum};background:${accountTypeStyle(g.type).fg}"></span>`).join('');
  const legend = groups.map((g) => `<span class="legend-item"><i style="background:${accountTypeStyle(g.type).fg}"></i>${h(TYPE_GROUP_LABEL[g.type])} ${pctOf(g.sum)}%</span>`).join('');
  return `
    <div class="card">
      <div class="mix">${strip}</div>
      <div class="legend">${legend}</div>
    </div>
    ${groups.map((g) => `
      <h2 class="section-title"><span>${h(TYPE_GROUP_LABEL[g.type])}</span><span class="num" style="text-transform:none;letter-spacing:0">${formatMoney(g.sum)}</span></h2>
      <div class="card"><ul class="bars">${g.rows.map(([id, cents]) => `
        <li class="with-icon">
          <button type="button" class="bar-btn" data-drill="account" data-id="${h(id)}">
            ${accountBadge(g.type, 34)}
            <div class="bar-body">
              <div class="bar-row"><span class="name">${h(accName(id))}<span class="count">${accCount.get(id) || 0}</span></span><span class="val">${formatMoney(cents)}<span class="pct">${pctOf(cents)}%</span></span></div>
              <div class="bar-track"><div class="bar-fill" style="width:${Math.max(Math.round((cents * 100) / top), 2)}%;background:${accountTypeStyle(g.type).fg}"></div></div>
            </div>
          </button>
        </li>`).join('')}</ul></div>`).join('')}`;
}

/* ================= Accounts ================= */

const TYPE_LABEL = Object.fromEntries(db.ACCOUNT_TYPES);
const TYPE_GROUP_LABEL = {
  credit_card: 'Credit cards', debit_card: 'Debit cards', bank: 'Bank accounts',
  ewallet: 'E-wallets', cash: 'Cash', other: 'Other',
};

async function renderAccounts(seq) {
  const { start, end } = monthRange(state.month);
  const txs = await db.listTransactionsBetween(start, end);
  if (seq !== renderSeq) return;
  const spend = new Map();
  for (const t of txs) for (const p of t.payments) spend.set(p.accountId, (spend.get(p.accountId) || 0) + p.amountCents);

  const row = (a) => `
    <button class="row-btn" type="button" data-acc="${h(a.id)}">
      <span class="row-main">
        <span class="row-title">${h(a.name)}${a.isDefault ? '<span class="pill">Default</span>' : ''}</span>
        ${extraAliases(a).length ? `<span class="row-sub" style="display:block">Shortcuts: ${h(extraAliases(a).join(', '))}</span>` : ''}
      </span>
      <span class="row-end">${formatMoney(spend.get(a.id) || 0)}</span>
    </button>`;

  const active = activeAccounts();
  const archived = state.accounts.filter((a) => a.archived);
  const groups = db.ACCOUNT_TYPES.map(([type]) => [type, active.filter((a) => (a.type || 'other') === type)])
    .filter(([, list]) => list.length);
  const monthTotal = txs.reduce((s, t) => s + t.amountCents, 0);

  $view.innerHTML = `
    <div class="stack">${monthNav('acc-month')}</div>
    <div id="acc-groups">
      ${groups.map(([type, list]) => `
        <h2 class="section-title"><span>${h(TYPE_GROUP_LABEL[type])}</span><span class="num" style="text-transform:none;letter-spacing:0">${formatMoney(list.reduce((s, a) => s + (spend.get(a.id) || 0), 0))}</span></h2>
        <div class="card card-flush rows">${list.map(row).join('')}</div>`).join('') || '<div class="card empty">No active accounts</div>'}
    </div>
    <p class="note">Spending in ${h(formatMonth(state.month))}: ${formatMoney(monthTotal)}. Type an account name or shortcut in quick entry, e.g. “Lunch 6.50 citi”.</p>
    <div class="btn-row" style="margin-top:18px">
      <button class="btn" id="acc-add" type="button">Add account</button>
      <button class="btn" id="acc-paste" type="button">Paste list</button>
    </div>
    ${archived.length ? `<h2 class="section-title"><span>Archived</span></h2><div class="card card-flush rows" id="acc-archived">${archived.map(row).join('')}</div>` : ''}
  `;
  bindMonthNav($('#acc-month'), render);
  $('#acc-groups').addEventListener('click', onAccountClick);
  $('#acc-archived')?.addEventListener('click', onAccountClick);
  $('#acc-add').addEventListener('click', () => openAccountEditor(null));
  $('#acc-paste').addEventListener('click', openAccountPaste);
}

/**
 * Parse rows copied from a spreadsheet (tab-separated) or CSV.
 * Recognises headers: Account Name / Name, Account Type / Type, Aliases / Shortcuts, Active.
 * An ID column (e.g. A001) is ignored.
 */
function parseAccountTable(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const splitLine = (line) => {
    if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
    // CSV with optional quotes (aliases may contain commas when quoted)
    const out = []; let cur = ''; let q = false;
    for (const ch of line) {
      if (ch === '"') q = !q;
      else if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const rows = lines.map(splitLine);
  const head = rows[0].map((c) => c.toLowerCase());
  const find = (...names) => head.findIndex((c) => names.some((n) => c === n || c.includes(n)));
  let cols;
  const hasHeader = head.some((c) => /name|type|alias|active|shortcut/.test(c));
  if (hasHeader) {
    cols = { name: find('account name', 'name'), type: find('type'), aliases: find('alias', 'shortcut'), active: find('active') };
    rows.shift();
  } else {
    const n = rows[0].length;
    const idFirst = /^[a-z]?\d+$/i.test(rows[0][0] || '');
    const o = idFirst ? 1 : 0;
    cols = { name: o, type: n > o + 1 ? o + 1 : -1, aliases: n > o + 2 ? o + 2 : -1, active: n > o + 3 ? o + 3 : -1 };
  }
  return rows.map((r) => {
    const activeText = cols.active >= 0 ? (r[cols.active] || '').toLowerCase() : '';
    return {
      name: (r[cols.name] || '').trim(),
      type: cols.type >= 0 ? r[cols.type] : undefined,
      aliases: cols.aliases >= 0 ? (r[cols.aliases] || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean) : [],
      active: !['false', 'no', 'n', '0', 'inactive'].includes(activeText),
    };
  }).filter((r) => r.name);
}

function openAccountPaste() {
  const body = `
    <p class="note" style="margin-top:0">Copy the rows from your spreadsheet (including the header row) and paste them here. Columns: Account Name, Account Type, Aliases, Active. Accounts with the same name are updated, not duplicated.</p>
    <label class="field" style="margin-top:12px">
      <textarea class="input" id="paste-text" rows="7" style="padding:12px 14px;min-height:150px;font-size:15px;line-height:1.4" placeholder="Account Name	Account Type	Aliases	Active" autocapitalize="none" autocorrect="off" spellcheck="false"></textarea>
    </label>
    <h2 class="section-title"><span>Preview</span><span id="paste-count"></span></h2>
    <div class="card card-flush rows" id="paste-preview"><div class="empty">Nothing pasted yet</div></div>
    <p class="form-error" hidden></p>`;
  const sheet = openSheet({ title: 'Paste accounts', right: 'Import', body, onRight: () => doImport() });
  const el = sheet.el;
  let parsed = [];
  const ta = el.querySelector('#paste-text');
  ta.addEventListener('input', () => {
    parsed = parseAccountTable(ta.value);
    el.querySelector('#paste-count').textContent = parsed.length ? `${parsed.length} ${parsed.length === 1 ? 'account' : 'accounts'}` : '';
    el.querySelector('#paste-preview').innerHTML = parsed.length ? parsed.map((r) => {
      const exists = state.accounts.some((a) => a.name.toLowerCase() === r.name.toLowerCase());
      return `<div class="kv"><span class="k" style="color:var(--text)">${h(r.name)}${exists ? ' <span class="faint">(update)</span>' : ''}<br><span class="faint" style="font-size:13px">${h(r.aliases.join(', ') || 'no shortcuts')}</span></span><span class="v">${h(TYPE_LABEL[db.normaliseAccountType(r.type)])}${r.active ? '' : '<br><span class="faint">archived</span>'}</span></div>`;
    }).join('') : '<div class="empty">Nothing recognised yet</div>';
  });
  setTimeout(() => ta.focus(), 60);
  async function doImport() {
    showFormError(el, '');
    if (!parsed.length) return showFormError(el, 'Paste at least one account.');
    try {
      const r = await db.importAccounts(parsed);
      await loadRefs();
      sheet.close();
      await render();
      toast(`${r.added} added, ${r.updated} updated${r.droppedAliases.length ? ` · skipped duplicate shortcuts: ${r.droppedAliases.join(', ')}` : ''}`, { duration: 5000 });
    } catch (err) { showFormError(el, err.message); }
  }
}

function guessAccountType(name) {
  const n = name.toLowerCase();
  if (['paylah', 'grabpay', 'shopeepay', 'youtrip', 'revolut', 'wise', 'favepay', 'atome', 'ezlink'].includes(n)) return 'ewallet';
  if (['paynow'].includes(n)) return 'bank';
  if (['amex', 'visa', 'mastercard', 'credit'].includes(n)) return 'credit_card';
  if (n === 'debit' || n === 'nets') return 'debit_card';
  return 'other';
}

function extraAliases(a) {
  return (a.aliases || []).filter((x) => x !== a.name.toLowerCase());
}

function onAccountClick(e) {
  const btn = e.target.closest('[data-acc]');
  if (!btn) return;
  const acc = accById(btn.dataset.acc);
  if (acc) openAccountEditor(acc);
}

/* ================= Sheets (full-screen overlays) ================= */

function openSheet({ title, left = 'Cancel', right = null, body, onRight, onClose }) {
  const el = document.createElement('div');
  el.className = 'sheet';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', title);
  el.innerHTML = `
    <div class="sheet-head">
      <div class="left"><button class="link" type="button" data-sheet="close">${h(left)}</button></div>
      <h2>${h(title)}</h2>
      <div class="right">${right ? `<button class="link strong" type="button" data-sheet="right">${h(right)}</button>` : ''}</div>
    </div>
    <div class="sheet-body"><div class="inner">${body}</div></div>`;
  $overlay.appendChild(el);
  document.body.style.overflow = 'hidden';
  const close = () => {
    el.remove();
    if (!$overlay.children.length) document.body.style.overflow = '';
    onClose?.();
  };
  el.querySelector('[data-sheet="close"]').addEventListener('click', close);
  el.querySelector('[data-sheet="right"]')?.addEventListener('click', () => onRight?.(close));
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  return { el, close };
}

/** In-app confirmation (native confirm() is blocked in some hosts and looks out of place). */
function confirmSheet(title, detail = '', action = 'Delete') {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'confirm-backdrop';
    wrap.innerHTML = `
      <div class="confirm-card" role="alertdialog" aria-modal="true" aria-label="${h(title)}">
        <div class="confirm-title">${h(title)}</div>
        ${detail ? `<div class="confirm-detail">${h(detail)}</div>` : ''}
        <div class="btn-row" style="margin-top:18px">
          <button class="btn" type="button" data-c="no">Cancel</button>
          <button class="btn btn-danger" type="button" data-c="yes">${h(action)}</button>
        </div>
      </div>`;
    const done = (v) => { wrap.remove(); resolve(v); };
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap) return done(false);
      const b = e.target.closest('[data-c]');
      if (b) done(b.dataset.c === 'yes');
    });
    $overlay.appendChild(wrap);
    wrap.querySelector('[data-c="no"]').focus();
  });
}

function showFormError(el, msg) {
  const box = el.querySelector('.form-error');
  if (!box) return;
  box.textContent = msg;
  box.hidden = !msg;
  if (msg) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/* ---------- Transaction editor ---------- */

function openTxEditor(tx, draft = {}, onSaved) {
  const isNew = !tx;
  const data = tx || {
    date: draft.date || todayISO(),
    description: draft.description || '',
    categoryId: draft.categoryId,
    amountCents: draft.amountCents ?? null,
    payments: draft.payments?.length ? draft.payments : (defaultAccount() ? [{ accountId: defaultAccount().id, amountCents: draft.amountCents || 0 }] : []),
  };
  const usedIds = new Set((data.payments || []).map((p) => p.accountId));
  const selectable = state.accounts.filter((a) => !a.archived || usedIds.has(a.id));

  const accountOptions = (selected) => selectable.map((a) =>
    `<option value="${h(a.id)}" ${a.id === selected ? 'selected' : ''}>${h(a.name)}${a.archived ? ' (archived)' : ''}</option>`).join('');

  const splitRow = (p) => `
    <div class="split-row">
      <select class="select" data-split-acc aria-label="Account">${accountOptions(p.accountId)}</select>
      <input class="input input-amount" data-split-amt type="text" inputmode="decimal" placeholder="0.00"
        value="${p.amountCents ? centsToInput(p.amountCents) : ''}" aria-label="Amount from this account" autocomplete="off">
      <button class="icon-btn" type="button" data-split-remove aria-label="Remove">${ICONS.close}</button>
    </div>`;

  const body = `
    <form id="tx-form" novalidate autocomplete="off">
      <label class="field">
        <span class="field-label">Amount (SGD)</span>
        <input class="input input-amount" id="tx-amount" type="text" inputmode="decimal" placeholder="0.00"
          value="${data.amountCents ? centsToInput(data.amountCents) : ''}" autocomplete="off">
      </label>
      <label class="field">
        <span class="field-label">Description</span>
        <input class="input" id="tx-desc" type="text" maxlength="200" value="${h(data.description)}" autocapitalize="sentences" autocomplete="off">
      </label>
      <label class="field">
        <span class="field-label">Category</span>
        <select class="select" id="tx-cat">
          ${categoryOptions(data.categoryId)}
        </select>
      </label>
      <label class="field">
        <span class="field-label">Date</span>
        <input class="input" id="tx-date" type="date" value="${h(data.date)}" required>
        <span class="field-help" id="tx-date-help">${h(formatDate(data.date))}</span>
      </label>
      <div class="field">
        <span class="field-label">Paid with</span>
        <div id="tx-splits">${(data.payments.length ? data.payments : [{ accountId: defaultAccount()?.id }]).map(splitRow).join('')}</div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px">
          <button class="link" type="button" id="tx-split-add">+ Split across accounts</button>
          <span class="field-help num" id="tx-split-sum" style="margin:0"></span>
        </div>
      </div>
      <p class="form-error" hidden></p>
      ${!isNew ? `
        <div class="note" style="margin-top:22px">
          Added ${h(formatDate(todayISOFrom(tx.createdAt)))}${tx.updatedAt !== tx.createdAt ? ` · Edited ${h(formatDate(todayISOFrom(tx.updatedAt)))}` : ''} · ${tx.source === 'quick_entry' ? 'Quick entry' : tx.source === 'recurring' ? 'Recurring' : tx.source === 'import' ? 'Imported' : 'Manual entry'}
          ${tx.rawInput ? `<br>Typed: “${h(tx.rawInput)}”` : ''}
        </div>
        <div style="margin-top:18px"><button class="btn btn-danger btn-block" type="button" id="tx-delete">Delete expense</button></div>` : ''}
      <button type="submit" hidden></button>
    </form>`;

  const sheet = openSheet({
    title: isNew ? 'New expense' : 'Edit expense',
    right: 'Save',
    body,
    onRight: () => save(),
  });
  const el = sheet.el;
  const splits = el.querySelector('#tx-splits');

  const syncSplitUI = () => {
    const rows = [...splits.querySelectorAll('.split-row')];
    const single = rows.length === 1;
    rows.forEach((r) => {
      r.querySelector('[data-split-amt]').hidden = single;
      r.querySelector('[data-split-remove]').hidden = single;
    });
    const sumEl = el.querySelector('#tx-split-sum');
    if (single) { sumEl.textContent = ''; return; }
    const total = parseAmountToCents(el.querySelector('#tx-amount').value) || 0;
    const sum = rows.reduce((s, r) => s + (parseAmountToCents(r.querySelector('[data-split-amt]').value) || 0), 0);
    const diff = total - sum;
    sumEl.textContent = diff === 0 ? 'Balanced' : diff > 0 ? `${formatMoney(diff)} left` : `${formatMoney(-diff)} over`;
    sumEl.style.color = diff === 0 ? 'var(--accent)' : 'var(--danger)';
  };

  el.querySelector('#tx-split-add').addEventListener('click', () => {
    const used = new Set([...splits.querySelectorAll('[data-split-acc]')].map((s) => s.value));
    const next = selectable.find((a) => !a.archived && !used.has(a.id));
    if (!next) { toast('Add another account first (Accounts tab).'); return; }
    const rows = splits.querySelectorAll('.split-row');
    if (rows.length === 1) {
      // Pre-fill the first row with the whole amount so the user just adjusts.
      const amt = rows[0].querySelector('[data-split-amt]');
      if (!amt.value) amt.value = el.querySelector('#tx-amount').value;
    }
    splits.insertAdjacentHTML('beforeend', splitRow({ accountId: next.id }));
    syncSplitUI();
  });
  splits.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-split-remove]');
    if (!rm) return;
    rm.closest('.split-row').remove();
    syncSplitUI();
  });
  el.addEventListener('input', (e) => {
    if (e.target.id === 'tx-date') el.querySelector('#tx-date-help').textContent = formatDate(e.target.value);
    syncSplitUI();
  });
  el.querySelector('#tx-form').addEventListener('submit', (e) => { e.preventDefault(); save(); });
  syncSplitUI();

  el.querySelector('#tx-delete')?.addEventListener('click', async () => {
    if (!await confirmSheet('Delete this expense?', 'You can undo straight after.')) return;
    try {
      const record = await db.getOne(db.STORES.transactions, tx.id);
      await db.deleteTransaction(tx.id);
      sheet.close();
      await refresh();
      toast('Expense deleted', { action: 'Undo', onAction: async () => { await db.restoreTransaction(record); await refresh(); } });
    } catch (err) { showFormError(el, err.message); }
  });

  if (isNew) setTimeout(() => el.querySelector(data.amountCents ? '#tx-desc' : '#tx-amount').focus(), 60);

  async function save() {
    showFormError(el, '');
    const amountCents = parseAmountToCents(el.querySelector('#tx-amount').value);
    if (!amountCents) return showFormError(el, 'Please enter a valid amount, e.g. 6.50');
    const rows = [...splits.querySelectorAll('.split-row')];
    if (!rows.length) return showFormError(el, 'Please choose a payment account.');
    let payments;
    if (rows.length === 1) {
      payments = [{ accountId: rows[0].querySelector('[data-split-acc]').value, amountCents }];
    } else {
      payments = rows.map((r) => ({
        accountId: r.querySelector('[data-split-acc]').value,
        amountCents: parseAmountToCents(r.querySelector('[data-split-amt]').value),
      }));
      if (payments.some((p) => !p.amountCents)) return showFormError(el, 'Enter an amount for each account in the split.');
    }
    const values = {
      date: el.querySelector('#tx-date').value,
      description: el.querySelector('#tx-desc').value,
      categoryId: el.querySelector('#tx-cat').value,
      amountCents,
      payments,
    };
    try {
      if (isNew) {
        const saved = await db.addTransaction({ ...values, source: 'manual', rawInput: draft.rawInput || undefined });
        if (state.route === 'home') state.month = monthOf(saved.date);
        onSaved?.(saved);
        sheet.close();
        if (state.route === 'home') updateMonthLabel('#home-month');
        await refresh();
        toast(`Added ${formatMoney(saved.amountCents)} ${saved.description}`);
        askPersistenceOnce();
      } else {
        await db.updateTransaction(tx.id, values);
        sheet.close();
        await refresh();
        toast('Changes saved');
      }
    } catch (err) {
      showFormError(el, err.message);
    }
  }
}

function categoryOptions(selectedId) {
  const sel = selectedId || db.FALLBACK_CATEGORY_ID;
  return state.categories.filter((c) => !c.archived || c.id === sel)
    .map((c) => `<option value="${h(c.id)}" ${c.id === sel ? 'selected' : ''}>${h(c.name)}${c.archived ? ' (archived)' : ''}</option>`).join('');
}

function accountOptions(selectedId) {
  return state.accounts.filter((a) => !a.archived || a.id === selectedId)
    .map((a) => `<option value="${h(a.id)}" ${a.id === selectedId ? 'selected' : ''}>${h(a.name)}${a.archived ? ' (archived)' : ''}</option>`).join('');
}

/* ---------- Recurring expenses ---------- */

async function openRecurringList() {
  const rules = await db.listRecurring();
  const active = rules.filter((r) => r.active && r.nextDate);
  const perMonth = active.reduce((sum, r) => sum + monthlyEquivalentCents(r), 0);
  const row = (r) => `
    <button class="row-btn" type="button" data-rec="${h(r.id)}">
      ${catBadge(r.categoryId)}
      <span class="row-main">
        <span class="row-title">${h(r.description)}</span>
        <span class="row-sub" style="display:block">${h(describeSchedule(r))} · ${h(paymentsLabel(r.payments))}</span>
        <span class="row-sub" style="display:block">${h(describeNext(r))}</span>
      </span>
      <span class="row-end">${formatMoney(r.amountCents)}</span>
    </button>`;
  const body = `
    ${rules.length ? `
      <div class="card hero-mini">
        <div class="stat-label">About ${formatMoney(perMonth)} a month</div>
        <div class="stat-note">${active.length} active ${active.length === 1 ? 'expense' : 'expenses'} · added automatically when due</div>
      </div>
      <div class="card card-flush rows" id="rec-list" style="margin-top:14px">${rules.map(row).join('')}</div>`
    : `<div class="card empty"><strong>No recurring expenses</strong>Add things like subscriptions, insurance or allowances once, and they’ll be recorded automatically each time they’re due.</div>`}
    <div style="margin-top:16px"><button class="btn btn-primary btn-block" type="button" id="rec-add">Add recurring expense</button></div>
    <p class="note">Each one is added to your history on its due date — even if the app was closed, it catches up the next time you open it. Deleting a recurring expense keeps the entries it already added.</p>`;
  const sheet = openSheet({ title: 'Recurring', left: 'Done', body });
  const reopen = () => { sheet.close(); openRecurringList(); };
  sheet.el.querySelector('#rec-add').addEventListener('click', () => openRecurringEditor(null, reopen));
  sheet.el.querySelector('#rec-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rec]');
    const rule = btn && rules.find((r) => r.id === btn.dataset.rec);
    if (rule) openRecurringEditor(rule, reopen);
  });
}

async function openRecurringEditor(rule, onDone) {
  const isNew = !rule;
  const r = rule || {
    description: '', amountCents: null, categoryId: 'cat_subscriptions', frequency: 'monthly',
    startDate: todayISO(), endDate: null, active: true, payments: [{ accountId: defaultAccount()?.id }],
  };
  const used = rule ? await db.recurringUsageCount(rule.id) : 0;
  const body = `
    <form id="rec-form" novalidate autocomplete="off">
      <label class="field">
        <span class="field-label">Amount (SGD)</span>
        <input class="input input-amount" id="rec-amount" type="text" inputmode="decimal" placeholder="0.00" value="${r.amountCents ? centsToInput(r.amountCents) : ''}">
      </label>
      <label class="field">
        <span class="field-label">Description</span>
        <input class="input" id="rec-desc" type="text" maxlength="200" placeholder="e.g. Netflix" value="${h(r.description)}" autocapitalize="sentences">
      </label>
      <label class="field">
        <span class="field-label">Category</span>
        <select class="select" id="rec-cat">${categoryOptions(r.categoryId)}</select>
      </label>
      <label class="field">
        <span class="field-label">Paid with</span>
        <select class="select" id="rec-acc">${accountOptions(r.payments[0]?.accountId)}</select>
      </label>
      <label class="field">
        <span class="field-label">Repeats</span>
        <select class="select" id="rec-freq">${FREQUENCIES.map(([id, label]) => `<option value="${id}" ${id === r.frequency ? 'selected' : ''}>${label}</option>`).join('')}</select>
      </label>
      <label class="field">
        <span class="field-label">${isNew ? 'First payment date' : 'Started'}</span>
        <input class="input" id="rec-start" type="date" value="${h(r.startDate)}">
        <span class="field-help" id="rec-schedule"></span>
      </label>
      <label class="field">
        <span class="field-label">Ends (optional)</span>
        <input class="input" id="rec-end" type="date" value="${h(r.endDate || '')}">
      </label>
      ${!isNew ? `
      <div class="card card-flush" style="margin-top:18px">
        <label class="toggle-row" style="padding:0 16px">
          <span>Active</span>
          <span class="switch"><input type="checkbox" id="rec-active" ${r.active ? 'checked' : ''}><span></span></span>
        </label>
      </div>` : ''}
      <p class="form-error" hidden></p>
      ${!isNew ? `
        <p class="note">${used} ${used === 1 ? 'entry' : 'entries'} added so far. Changes apply to future entries only.</p>
        <div style="margin-top:18px"><button class="btn btn-danger btn-block" type="button" id="rec-delete">Delete recurring expense</button></div>` : ''}
      <button type="submit" hidden></button>
    </form>`;
  const sheet = openSheet({ title: isNew ? 'New recurring' : 'Edit recurring', right: 'Save', body, onRight: () => save() });
  const el = sheet.el;
  const updateSchedule = () => {
    const start = el.querySelector('#rec-start').value;
    const help = el.querySelector('#rec-schedule');
    if (!start) { help.textContent = ''; return; }
    const desc = describeSchedule({ frequency: el.querySelector('#rec-freq').value, startDate: start });
    help.textContent = isNew && start < todayISO()
      ? `${desc}. Past dates from ${formatDate(start)} will be added right away.`
      : `${desc}, from ${formatDate(start)}.`;
  };
  el.addEventListener('input', updateSchedule);
  el.addEventListener('change', updateSchedule);
  updateSchedule();
  el.querySelector('#rec-form').addEventListener('submit', (e) => { e.preventDefault(); save(); });
  if (isNew) setTimeout(() => el.querySelector('#rec-amount').focus(), 60);

  el.querySelector('#rec-delete')?.addEventListener('click', async () => {
    if (!await confirmSheet(`Delete “${r.description}”?`, 'Entries it already added will stay in your history.')) return;
    await db.deleteRecurring(r.id);
    sheet.close();
    toast('Recurring expense deleted');
    onDone?.();
  });

  async function save() {
    showFormError(el, '');
    const amountCents = parseAmountToCents(el.querySelector('#rec-amount').value);
    if (!amountCents) return showFormError(el, 'Please enter a valid amount, e.g. 18.98');
    const accountId = el.querySelector('#rec-acc').value;
    try {
      await db.saveRecurring({
        id: rule?.id,
        description: el.querySelector('#rec-desc').value,
        amountCents,
        categoryId: el.querySelector('#rec-cat').value,
        payments: [{ accountId, amountCents }],
        frequency: el.querySelector('#rec-freq').value,
        startDate: el.querySelector('#rec-start').value,
        endDate: el.querySelector('#rec-end').value || null,
        active: el.querySelector('#rec-active') ? el.querySelector('#rec-active').checked : true,
      });
      sheet.close();
      const ran = await runRecurringNow({ quiet: true });
      toast(ran ? `Saved · ${ran} past ${ran === 1 ? 'entry' : 'entries'} added` : 'Recurring expense saved');
      onDone?.();
    } catch (err) { showFormError(el, err.message); }
  }
}

/** Add any due recurring expenses, then refresh the view if anything was added. */
async function runRecurringNow({ quiet = false } = {}) {
  try {
    const r = await db.runRecurring();
    if (r.created) {
      await refresh();
      if (!quiet) toast(`Added ${r.created} recurring ${r.created === 1 ? 'expense' : 'expenses'}: ${[...new Set(r.rules)].join(', ')}`, { duration: 4000 });
    } else if (state.route === 'home') {
      refreshRecurringCard();
    }
    return r.created;
  } catch (err) {
    console.error('Recurring run failed', err);
    return 0;
  }
}

async function refreshRecurringCard() {
  const box = $('#home-recurring');
  if (!box) return;
  const rules = (await db.listRecurring()).filter((r) => r.active && r.nextDate);
  if (!rules.length) {
    box.innerHTML = `<button class="row-btn" type="button" data-open-recurring>
      <span class="row-main"><span class="row-title">Recurring expenses</span><span class="row-sub" style="display:block">Subscriptions, insurance, allowances — added automatically</span></span>
      <span class="row-end link">Set up</span></button>`;
    return;
  }
  const perMonth = rules.reduce((s, r) => s + monthlyEquivalentCents(r), 0);
  const next = rules.slice().sort((a, b) => a.nextDate.localeCompare(b.nextDate))[0];
  box.innerHTML = `<button class="row-btn" type="button" data-open-recurring>
    <span class="row-main"><span class="row-title">Recurring · ${rules.length} active</span>
    <span class="row-sub" style="display:block">Next: ${h(next.description)} ${formatMoney(next.amountCents)} on ${h(formatDate(next.nextDate))}</span></span>
    <span class="row-end">${formatMoney(perMonth)}<span class="row-sub" style="display:block;font-weight:400">per month</span></span></button>`;
}

/* ---------- Categories ---------- */

async function openCategoryList() {
  const counts = new Map();
  for (const t of await db.listAllTransactions()) counts.set(t.categoryId, (counts.get(t.categoryId) || 0) + 1);
  const row = (c) => `
    <button class="row-btn" type="button" data-cat="${h(c.id)}">
      ${catBadge(c.id)}
      <span class="row-main">
        <span class="row-title">${h(c.name)}</span>
        <span class="row-sub" style="display:block">${h(c.examples || (c.keywords || []).slice(0, 5).join(', ') || 'No keywords')}</span>
      </span>
      <span class="row-end faint" style="font-weight:400">${counts.get(c.id) || ''}</span>
    </button>`;
  const active = state.categories.filter((c) => !c.archived);
  const archived = state.categories.filter((c) => c.archived);
  const body = `
    <div class="card card-flush rows" id="cat-list">${active.map(row).join('')}</div>
    <div style="margin-top:16px"><button class="btn btn-block" type="button" id="cat-add">Add category</button></div>
    ${archived.length ? `<h2 class="section-title"><span>Archived</span></h2><div class="card card-flush rows" id="cat-archived">${archived.map(row).join('')}</div>` : ''}
    <p class="note">Each category has keywords. When a word you type matches one, quick entry picks that category automatically. You can always type #category to choose it yourself.</p>`;
  const sheet = openSheet({ title: 'Categories', left: 'Done', body });
  const reopen = () => { sheet.close(); openCategoryList(); };
  const onClick = (e) => {
    const btn = e.target.closest('[data-cat]');
    const cat = btn && catById(btn.dataset.cat);
    if (cat) openCategoryEditor(cat, reopen);
  };
  sheet.el.querySelector('#cat-list').addEventListener('click', onClick);
  sheet.el.querySelector('#cat-archived')?.addEventListener('click', onClick);
  sheet.el.querySelector('#cat-add').addEventListener('click', () => openCategoryEditor(null, reopen));
}

async function openCategoryEditor(cat, onDone) {
  const isNew = !cat;
  const c = cat || { name: '', examples: '', keywords: [], archived: false };
  const used = cat ? await db.categoryUsageCount(cat.id) : 0;
  const isFallback = c.id === db.FALLBACK_CATEGORY_ID;
  const body = `
    <form id="cat-form" novalidate autocomplete="off">
      <label class="field">
        <span class="field-label">Name</span>
        <input class="input" id="cat-name" type="text" maxlength="40" value="${h(c.name)}" placeholder="e.g. Car" autocapitalize="words">
      </label>
      <label class="field">
        <span class="field-label">Examples</span>
        <input class="input" id="cat-examples" type="text" maxlength="120" value="${h(c.examples || '')}" placeholder="e.g. Parking, servicing, road tax">
      </label>
      <label class="field">
        <span class="field-label">Keywords</span>
        <textarea class="input" id="cat-keywords" rows="4" style="padding:12px 14px;min-height:110px;line-height:1.4" autocapitalize="none" autocorrect="off" placeholder="parking, servicing, road tax">${h((c.keywords || []).join(', '))}</textarea>
        <span class="field-help">Words in a quick entry that should pick this category. Separate with commas.</span>
      </label>
      ${!isNew && !isFallback ? `
      <div class="card card-flush" style="margin-top:18px">
        <label class="toggle-row" style="padding:0 16px">
          <span>Archived</span>
          <span class="switch"><input type="checkbox" id="cat-archived" ${c.archived ? 'checked' : ''}><span></span></span>
        </label>
      </div>
      <p class="note">Archived categories keep their history but are hidden from new entries.</p>` : ''}
      <p class="form-error" hidden></p>
      ${!isNew && !isFallback ? (used === 0
        ? '<div style="margin-top:18px"><button class="btn btn-danger btn-block" type="button" id="cat-delete">Delete category</button></div>'
        : `<p class="note">Used by ${used} ${used === 1 ? 'expense' : 'expenses'}, so it can be archived but not deleted.</p>`) : ''}
      <button type="submit" hidden></button>
    </form>`;
  const sheet = openSheet({ title: isNew ? 'New category' : 'Edit category', right: 'Save', body, onRight: () => save() });
  const el = sheet.el;
  el.querySelector('#cat-form').addEventListener('submit', (e) => { e.preventDefault(); save(); });
  if (isNew) setTimeout(() => el.querySelector('#cat-name').focus(), 60);
  el.querySelector('#cat-delete')?.addEventListener('click', async () => {
    if (!await confirmSheet(`Delete “${c.name}”?`)) return;
    try { await db.deleteCategory(c.id); await loadRefs(); sheet.close(); onDone?.(); toast('Category deleted'); }
    catch (err) { showFormError(el, err.message); }
  });
  async function save() {
    showFormError(el, '');
    try {
      await db.saveCategory({
        id: cat?.id,
        name: el.querySelector('#cat-name').value,
        examples: el.querySelector('#cat-examples').value,
        keywords: el.querySelector('#cat-keywords').value.split(',').map((k) => k.trim()),
        archived: !!el.querySelector('#cat-archived')?.checked,
      });
      await loadRefs();
      sheet.close();
      onDone?.();
      toast(isNew ? 'Category added' : 'Category saved');
    } catch (err) { showFormError(el, err.message); }
  }
}

function todayISOFrom(isoTimestamp) {
  try { return todayISO(new Date(isoTimestamp)); } catch { return ''; }
}

/* ---------- Account editor ---------- */

async function openAccountEditor(acc) {
  const isNew = !acc;
  const used = acc ? await db.accountUsageCount(acc.id) : 0;
  const a = acc || { name: '', aliases: [], isDefault: false, archived: false };
  const aliasText = (a.aliases || []).filter((x) => x !== a.name.toLowerCase()).join(', ');
  const body = `
    <form id="acc-form" novalidate autocomplete="off">
      <label class="field">
        <span class="field-label">Account name</span>
        <input class="input" id="acc-name" type="text" maxlength="40" value="${h(a.name)}" placeholder="e.g. DBS Altitude" autocapitalize="words">
      </label>
      <label class="field">
        <span class="field-label">Type</span>
        <select class="select" id="acc-type">
          ${db.ACCOUNT_TYPES.map(([id, label]) => `<option value="${id}" ${id === (a.type || (isNew ? 'credit_card' : 'other')) ? 'selected' : ''}>${h(label)}</option>`).join('')}
        </select>
      </label>
      <label class="field">
        <span class="field-label">Shortcuts</span>
        <input class="input" id="acc-aliases" type="text" maxlength="120" value="${h(aliasText)}" placeholder="e.g. dbs, lf" autocapitalize="none" autocorrect="off">
        <span class="field-help">Words you can type in quick entry to pick this account. Separate with commas. The account name always works.</span>
      </label>
      <div class="card card-flush" style="margin-top:18px">
        <label class="toggle-row" style="padding:0 16px">
          <span>Default account</span>
          <span class="switch"><input type="checkbox" id="acc-default" ${a.isDefault ? 'checked' : ''}><span></span></span>
        </label>
        ${!isNew ? `
        <label class="toggle-row" style="padding:0 16px;border-top:1px solid var(--line)">
          <span>Archived</span>
          <span class="switch"><input type="checkbox" id="acc-archived" ${a.archived ? 'checked' : ''}><span></span></span>
        </label>` : ''}
      </div>
      <p class="note">The default account is used when you don’t mention one. Archived accounts keep their history but are hidden from quick entry.</p>
      <p class="form-error" hidden></p>
      ${!isNew ? `<div style="margin-top:22px">
        ${used === 0
          ? '<button class="btn btn-danger btn-block" type="button" id="acc-delete">Delete account</button>'
          : `<p class="note">Used by ${used} ${used === 1 ? 'transaction' : 'transactions'}. To hide it, archive it instead of deleting.</p>`}
      </div>` : ''}
      <button type="submit" hidden></button>
    </form>`;
  const sheet = openSheet({ title: isNew ? 'New account' : 'Edit account', right: 'Save', body, onRight: () => save() });
  const el = sheet.el;
  el.querySelector('#acc-form').addEventListener('submit', (e) => { e.preventDefault(); save(); });
  if (isNew) setTimeout(() => el.querySelector('#acc-name').focus(), 60);

  el.querySelector('#acc-delete')?.addEventListener('click', async () => {
    if (!await confirmSheet(`Delete “${a.name}”?`)) return;
    try {
      await db.deleteAccount(a.id);
      await loadRefs();
      sheet.close();
      await render();
      toast('Account deleted');
    } catch (err) { showFormError(el, err.message); }
  });

  async function save() {
    showFormError(el, '');
    const name = el.querySelector('#acc-name').value;
    const aliases = el.querySelector('#acc-aliases').value.split(',').map((s) => s.trim()).filter(Boolean);
    const archived = !!el.querySelector('#acc-archived')?.checked;
    if (archived && activeAccounts().filter((x) => x.id !== a.id).length === 0) {
      return showFormError(el, 'You need at least one active account.');
    }
    // Shortcut words must not collide with another account's.
    const others = state.accounts.filter((x) => x.id !== a.id && !x.archived);
    const taken = aliases.concat(name.trim()).map((s) => s.toLowerCase())
      .find((w) => others.some((o) => o.aliases.includes(w) || o.name.toLowerCase() === w));
    if (taken) return showFormError(el, `“${taken}” is already used by another account.`);
    try {
      await db.saveAccount({ id: acc?.id, name, type: el.querySelector('#acc-type').value, aliases, isDefault: el.querySelector('#acc-default').checked, archived });
      await loadRefs();
      sheet.close();
      await render();
      toast(isNew ? 'Account added' : 'Account saved');
    } catch (err) { showFormError(el, err.message); }
  }
}

/* ---------- Settings ---------- */

async function openSettings() {
  const [status, txCount, lastExport, schema] = await Promise.all([
    db.storageStatus(), db.count(db.STORES.transactions), db.getMeta('lastExportAt'), db.getMeta('schemaVersion'),
  ]);
  const persistLabel = !status.supported ? 'Not supported' : status.persisted ? 'On' : 'Not granted yet';
  const fmtBytes = (b) => (b == null ? '—' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  const body = `
    <h2 class="section-title" style="margin-top:4px"><span>Manage</span></h2>
    <div class="card card-flush rows">
      <button class="row-btn" type="button" id="set-recurring"><span class="row-main"><span class="row-title">Recurring expenses</span></span><span class="row-end faint">›</span></button>
      <button class="row-btn" type="button" id="set-categories"><span class="row-main"><span class="row-title">Categories</span></span><span class="row-end faint">›</span></button>
      <a class="row-btn" href="#accounts" id="set-accounts" style="text-decoration:none"><span class="row-main"><span class="row-title">Payment accounts</span></span><span class="row-end faint">›</span></a>
    </div>

    <h2 class="section-title"><span>Appearance</span></h2>
    <div class="segmented" role="radiogroup" aria-label="Appearance" id="set-theme" style="margin-top:0">
      ${[['system', 'Match iPhone'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) =>
        `<button type="button" role="radio" data-theme-choice="${v}" aria-selected="${(window.pocketTheme?.get() || 'system') === v}" aria-checked="${(window.pocketTheme?.get() || 'system') === v}">${l}</button>`).join('')}
    </div>

    <h2 class="section-title"><span>Your data</span></h2>
    <div class="card card-flush">
      <div class="kv"><span class="k">Stored on</span><span class="v">This device only</span></div>
      <div class="kv"><span class="k">Transactions</span><span class="v">${txCount}</span></div>
      <div class="kv"><span class="k">Persistent storage</span><span class="v" id="set-persist">${persistLabel}</span></div>
      <div class="kv"><span class="k">Storage used</span><span class="v">${fmtBytes(status.usage)}</span></div>
      <div class="kv"><span class="k">Last backup</span><span class="v">${lastExport ? h(formatDate(todayISOFrom(lastExport))) : 'Never'}</span></div>
    </div>
    ${status.supported && !status.persisted ? '<div style="margin-top:12px"><button class="btn btn-block" type="button" id="set-persist-btn">Request persistent storage</button></div>' : ''}
    <p class="note">${standalone ? '' : 'Tip: add this app to your Home Screen (Share → Add to Home Screen). On iPhone, the Home Screen app keeps its own storage, separate from Safari. '}Export a backup regularly — if the app is deleted from your iPhone, its data is deleted too.</p>

    <h2 class="section-title"><span>Backup</span></h2>
    <div class="btn-row">
      <button class="btn" type="button" id="set-export">Export backup</button>
      <button class="btn" type="button" id="set-import">Import backup</button>
    </div>
    <input type="file" id="set-import-file" accept="application/json,.json" hidden>
    <p class="note">Backups are JSON files you keep yourself. Importing merges records and never deletes existing ones.</p>

    <h2 class="section-title"><span>Quick entry</span></h2>
    <div class="card card-flush">
      <div class="kv"><span class="k">Lunch 6.50 DBS</span><span class="v faint">account</span></div>
      <div class="kv"><span class="k">Grab 14.20 yesterday</span><span class="v faint">date</span></div>
      <div class="kv"><span class="k">Groceries 52.30 12/11</span><span class="v faint">DD/MM</span></div>
      <div class="kv"><span class="k">Dinner DBS 25 Cash 15</span><span class="v faint">split</span></div>
      <div class="kv"><span class="k">Book 18 #education</span><span class="v faint">category</span></div>
    </div>

    <h2 class="section-title"><span>About</span></h2>
    <div class="card card-flush">
      <div class="kv"><span class="k">Version</span><span class="v">${APP_VERSION}</span></div>
      <div class="kv"><span class="k">Database schema</span><span class="v">v${schema ?? db.DB_VERSION}</span></div>
      <div class="kv"><span class="k">Currency · Time zone</span><span class="v">SGD · Asia/Singapore</span></div>
    </div>
    <p class="note">No accounts, no servers, no analytics. Nothing you enter leaves this device unless you export it.</p>`;

  const sheet = openSheet({ title: 'Settings', left: 'Done', body });
  const el = sheet.el;
  el.querySelector('#set-recurring').addEventListener('click', openRecurringList);
  el.querySelector('#set-theme')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-choice]');
    if (!b || !window.pocketTheme) return;
    window.pocketTheme.set(b.dataset.themeChoice);
    el.querySelectorAll('[data-theme-choice]').forEach((x) => {
      const on = x === b;
      x.setAttribute('aria-selected', on); x.setAttribute('aria-checked', on);
    });
  });
  el.querySelector('#set-categories').addEventListener('click', openCategoryList);
  el.querySelector('#set-accounts').addEventListener('click', () => sheet.close());

  el.querySelector('#set-persist-btn')?.addEventListener('click', async (e) => {
    const ok = await db.requestPersistence();
    el.querySelector('#set-persist').textContent = ok ? 'On' : 'Not granted yet';
    if (ok) e.target.remove();
    else toast('Not granted. Installing to the Home Screen and using the app regularly helps.');
  });

  el.querySelector('#set-export').addEventListener('click', async () => {
    try {
      const data = await db.exportAll();
      const json = JSON.stringify(data, null, 2);
      const name = `pocket-ledger-backup-${todayISO()}.json`;
      const file = new File([json], name, { type: 'application/json' });
      let done = false;
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'Pocket Ledger backup' }); done = true; }
        catch (err) { if (err.name === 'AbortError') return; }
      }
      if (!done) {
        const url = URL.createObjectURL(file);
        const a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
      await db.setMeta('lastExportAt', new Date().toISOString());
      toast(`Exported ${data.transactions.length} transactions`);
    } catch (err) { toast(`Export failed: ${err.message}`); }
  });

  const fileInput = el.querySelector('#set-import-file');
  el.querySelector('#set-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const r = await db.importBackup(data);
      await loadRefs();
      sheet.close();
      await render();
      toast(`Imported: ${r.added} new, ${r.updated} updated, ${r.skipped} unchanged`);
    } catch (err) { toast(err instanceof SyntaxError ? 'That file is not valid JSON.' : err.message); }
  });
}

/* ================= Toast ================= */

let toastTimer;
function toast(message, { action, onAction, duration = action ? 5000 : 2600 } = {}) {
  const el = $('#toast');
  clearTimeout(toastTimer);
  el.innerHTML = `<span class="toast-msg">${h(message)}</span>${action ? `<button type="button">${h(action)}</button>` : ''}`;
  el.hidden = false;
  if (action) {
    const btn = el.querySelector('button');
    btn.addEventListener('pointerdown', (e) => e.preventDefault()); // don't steal input focus
    btn.addEventListener('click', async () => {
      el.hidden = true;
      try { await onAction(); } catch (err) { toast(err.message); }
    }, { once: true });
  }
  if (duration) toastTimer = setTimeout(() => { el.hidden = true; }, duration);
}

/* ================= Platform glue ================= */

function setupKeyboardHandling() {
  const isTextField = (el) => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'file', 'button', 'submit'].includes(el.type)));
  document.addEventListener('focusin', (e) => { if (isTextField(e.target)) document.body.classList.add('kb-open'); });
  document.addEventListener('focusout', () => {
    setTimeout(() => { if (!isTextField(document.activeElement)) document.body.classList.remove('kb-open'); }, 80);
  });
  const vv = window.visualViewport;
  if (vv) {
    const setVVH = () => document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
    vv.addEventListener('resize', setVVH);
    setVVH();
  }
}

async function askPersistenceOnce() {
  if (state.persistAsked) return;
  state.persistAsked = true;
  await db.requestPersistence();
}

function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // Only reload when the user has explicitly accepted an update — never on first install.
  let updateAccepted = false;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateAccepted || reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('./sw.js', { scope: './' }).then((reg) => {
    const promptUpdate = (worker) => {
      toast('An update is ready', {
        action: 'Reload',
        duration: 0,
        onAction: () => { updateAccepted = true; worker.postMessage({ type: 'SKIP_WAITING' }); },
      });
    };
    if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) promptUpdate(worker);
      });
    });
    // Check for updates when the app returns to the foreground.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch((err) => console.warn('Service worker registration failed', err));
}

function setupThemeButton() {
  const btn = $('#theme-btn');
  const theme = window.pocketTheme;
  if (!btn || !theme) { btn?.remove(); return; }
  const label = () => btn.setAttribute('aria-label', theme.isDark() ? 'Switch to light mode' : 'Switch to dark mode');
  label();
  theme.onChange(label);
  btn.addEventListener('click', () => {
    theme.set(theme.isDark() ? 'light' : 'dark');
    label();
  });
}

/* ================= Boot ================= */

async function boot() {
  setupKeyboardHandling();
  db.onDbEvent((type) => {
    if (type === 'versionchange' || type === 'blocked') {
      toast('A newer version is open elsewhere', { action: 'Reload', duration: 0, onAction: () => location.reload() });
    }
  });
  try {
    await db.openDB();
    await loadRefs();
  } catch (err) {
    console.error(err);
    $view.innerHTML = `<div class="card empty"><strong>Storage is unavailable</strong>${h(err.message || '')}<br><br>Private Browsing can block local storage. Open the app in a normal Safari window or from your Home Screen.</div>`;
    return;
  }
  window.addEventListener('hashchange', render);
  $('#settings-btn').addEventListener('click', openSettings);
  setupThemeButton();
  // Re-check the month when the app is reopened on a new day/month.
  let lastMonth = currentMonthKey();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const now = currentMonthKey();
    if (now !== lastMonth) { if (state.month === lastMonth) state.month = now; lastMonth = now; render(); }
    runRecurringNow();
  });
  await render();
  await runRecurringNow();
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) askPersistenceOnce();
  setupServiceWorker();
}

boot();
