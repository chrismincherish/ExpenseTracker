// Runs before the page draws (classic script in <head>) so there is no flash of the
// wrong theme. Preference: 'system' (default, follows the iPhone), 'light' or 'dark'.
// It is a display preference only, kept in localStorage; no financial data here.
(function () {
  var KEY = 'pocket-ledger-theme';
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var listeners = [];

  function pref() {
    try { var v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'system'; }
    catch (e) { return 'system'; }
  }
  function isDark() { return root.getAttribute('data-theme') === 'dark'; }
  function apply() {
    var p = pref();
    var dark = p === 'dark' || (p === 'system' && !!(mq && mq.matches));
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#151413' : '#F6F3EE');
    for (var i = 0; i < listeners.length; i++) { try { listeners[i](dark, p); } catch (e) { /* ignore */ } }
  }
  function set(value) {
    try {
      if (value === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, value);
    } catch (e) { /* storage unavailable: still switch for this session */ }
    root.classList.add('theme-anim');
    apply();
    if (value !== 'system' && !(pref() === value)) {
      // localStorage failed; force the attribute directly for this session
      root.setAttribute('data-theme', value);
    }
    setTimeout(function () { root.classList.remove('theme-anim'); }, 300);
  }

  apply();
  if (mq) {
    var onChange = function () { if (pref() === 'system') apply(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
  window.pocketTheme = {
    get: pref, set: set, isDark: isDark,
    onChange: function (fn) { listeners.push(fn); },
  };
})();
