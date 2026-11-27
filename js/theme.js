// Visual identity for categories: a muted colour pair and a simple line icon.
// Custom categories fall back to a neutral badge with their initial.

import { escapeHtml as h } from './util.js';

const P = {
  cup: 'M5 9h11v4.5A5.5 5.5 0 0 1 10.5 19h0A5.5 5.5 0 0 1 5 13.5V9Z M16 10.5h1.2a2.3 2.3 0 0 1 0 4.6H16 M8.5 3.5v2.5 M12.5 3.5v2.5',
  basket: 'M3.5 9.5h17l-1.8 9.5H5.3L3.5 9.5Z M8 9.5l4-5.5 4 5.5 M9.5 13v3 M14.5 13v3',
  car: 'M5 15.5V11l2.2-4.5h9.6L19 11v4.5Z M5 11h14 M7.5 15.5v2.5 M16.5 15.5v2.5 M8 13.2h.01 M16 13.2h.01',
  bag: 'M6 8h12l-1 12H7L6 8Z M9 8V7a3 3 0 0 1 6 0v1',
  play: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17Z M10.2 8.8v6.4l5.3-3.2-5.3-3.2Z',
  plane: 'M10.5 13.5 4 11.5l1.2-1.4 7 .4 3.8-4.2a1.6 1.6 0 0 1 2.3 2.3l-4.2 3.8.4 7-1.4 1.2-2-6.5-3 3v2l-1.2 1-1-3-3-1 1-1.2h2l3-3Z',
  cross: 'M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5V4Z',
  shield: 'M12 3.5 19 6v5.2c0 4.4-3 7.6-7 9.3-4-1.7-7-4.9-7-9.3V6l7-2.5Z M9 12l2.2 2.2L15.5 10',
  house: 'M4 11 12 4l8 7 M6.5 9.5V20h11V9.5 M10 20v-5h4v5',
  repeat: 'M16.5 3.5 19.5 6.5l-3 3 M4.5 11V9.5a3 3 0 0 1 3-3h12 M7.5 20.5l-3-3 3-3 M19.5 13v1.5a3 3 0 0 1-3 3h-12',
  book: 'M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5v-15Z M5 19.5A1.5 1.5 0 0 0 6.5 21H19 M9 7h6',
  sparkle: 'M12 3.5l1.7 5 5 1.7-5 1.7-1.7 5-1.7-5-5-1.7 5-1.7 1.7-5Z M18.5 16v4 M16.5 18h4',
  gift: 'M4.5 11h15v9h-15z M3.5 7.5h17V11h-17z M12 7.5V20 M12 7.5C10.5 4 7 3.8 7 6c0 1.3 1.6 1.5 5 1.5 M12 7.5c1.5-3.5 5-3.7 5-1.5 0 1.3-1.6 1.5-5 1.5',
  heart: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20Z',
  ball: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17Z M4 9.5c3.5.5 6.5 3.5 7 10.8 M20 14.5c-3.5-.5-6.5-3.5-7-10.8',
  paw: 'M12 13c-2.8 0-5 2.7-5 4.8 0 1.4 1.2 2.2 2.6 2.2 1 0 1.6-.5 2.4-.5s1.4.5 2.4.5c1.4 0 2.6-.8 2.6-2.2 0-2.1-2.2-4.8-5-4.8Z M6.5 11.5a1.6 2 0 1 0 0-.01 M10 7.5a1.6 2.1 0 1 0 0-.01 M14 7.5a1.6 2.1 0 1 0 0-.01 M17.5 11.5a1.6 2 0 1 0 0-.01',
  dots: 'M6.5 12h.01 M12 12h.01 M17.5 12h.01',
};

export const CATEGORY_STYLE = {
  cat_food: { fg: '#B0612C', bg: '#F6E8DC', icon: P.cup },
  cat_groceries: { fg: '#5A8546', bg: '#E7EFE0', icon: P.basket },
  cat_transport: { fg: '#3D6C97', bg: '#E1EAF3', icon: P.car },
  cat_shopping: { fg: '#97507A', bg: '#F2E4ED', icon: P.bag },
  cat_entertainment: { fg: '#7559A3', bg: '#EBE5F4', icon: P.play },
  cat_travel: { fg: '#28798A', bg: '#DDEEF1', icon: P.plane },
  cat_health: { fg: '#AE4A48', bg: '#F5E2E0', icon: P.cross },
  cat_insurance: { fg: '#4D6375', bg: '#E4E9ED', icon: P.shield },
  cat_bills: { fg: '#8A6B37', bg: '#F1E9D9', icon: P.house },
  cat_subscriptions: { fg: '#575CA3', bg: '#E6E6F4', icon: P.repeat },
  cat_education: { fg: '#3B775B', bg: '#DFEEE6', icon: P.book },
  cat_personal: { fg: '#AD557C', bg: '#F5E3EB', icon: P.sparkle },
  cat_family: { fg: '#BC7235', bg: '#F7E9DB', icon: P.gift },
  cat_giving: { fg: '#2F7470', bg: '#E0EDEB', icon: P.heart },
  cat_sports: { fg: '#4B863E', bg: '#E4EFDE', icon: P.ball },
  cat_pets: { fg: '#8A684C', bg: '#EFE7DF', icon: P.paw },
  cat_other: { fg: '#6B675F', bg: '#ECE8E1', icon: P.dots },
};

const NEUTRAL = { fg: '#6B675F', bg: '#ECE8E1' };

export function categoryStyle(id) {
  return CATEGORY_STYLE[id] || NEUTRAL;
}

/** Round badge with icon (or initial for custom categories). */
export function categoryBadge(id, name = '', size = 38) {
  const st = categoryStyle(id);
  const inner = st.icon
    ? `<svg viewBox="0 0 24 24" width="${Math.round(size * 0.55)}" height="${Math.round(size * 0.55)}" aria-hidden="true"><path d="${st.icon}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`
    : h((name || '?').charAt(0).toUpperCase());
  return `<span class="cat-badge" style="width:${size}px;height:${size}px;--c:${st.fg};--cb:${st.bg}" aria-hidden="true">${inner}</span>`;
}

// Account types get their own icon and colour (used in Insights and Accounts).
const A = {
  credit_card: 'M3.5 7a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7Z M3.5 9.5h17 M7 15h3',
  debit_card: 'M3.5 7a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7Z M7 14.5h2.5 M7 9.5h3v2.5H7z',
  bank: 'M3.5 9.5 12 4.5l8.5 5 M5 10v7 M9.7 10v7 M14.3 10v7 M19 10v7 M3.5 19.5h17',
  ewallet: 'M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3 M4 7.5V17a2 2 0 0 0 2 2h13.5V8H6.5A2.5 2.5 0 0 1 4 7.5Z M16 13.5h.01',
  cash: 'M3 7h18v10H3z M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z M6 10v4 M18 10v4',
  other: 'M6.5 12h.01 M12 12h.01 M17.5 12h.01',
};

export const ACCOUNT_TYPE_STYLE = {
  credit_card: { fg: '#3D6C97', bg: '#E1EAF3', icon: A.credit_card },
  debit_card: { fg: '#5A6FA8', bg: '#E5E9F5', icon: A.debit_card },
  bank: { fg: '#2F7470', bg: '#E0EDEB', icon: A.bank },
  ewallet: { fg: '#97507A', bg: '#F2E4ED', icon: A.ewallet },
  cash: { fg: '#5A8546', bg: '#E7EFE0', icon: A.cash },
  other: { fg: '#6B675F', bg: '#ECE8E1', icon: A.other },
};

export function accountTypeStyle(type) {
  return ACCOUNT_TYPE_STYLE[type] || ACCOUNT_TYPE_STYLE.other;
}

export function accountBadge(type, size = 38) {
  const st = accountTypeStyle(type);
  return `<span class="cat-badge" style="width:${size}px;height:${size}px;--c:${st.fg};--cb:${st.bg}" aria-hidden="true"><svg viewBox="0 0 24 24" width="${Math.round(size * 0.55)}" height="${Math.round(size * 0.55)}"><path d="${st.icon}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
}
