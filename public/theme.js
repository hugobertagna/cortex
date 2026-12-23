/* Thème de l'interface : « Sombre » (par défaut), « Clair » ou « Comme le système ».
   The choice is a setting of this PC (localStorage of the page, key cortexTheme), never of the notes folder: nothing
   goes in the vault. Loaded in the <head> of index.html, before the stylesheet is used, so the first paint already
   has the right colors; then <html data-theme="dark|light"> picks the palette of public/css/tokens.css. A page that must follow the system until
   something is chosen says so: <html data-theme-first="system"> (the phone).
   « Comme le système » follows prefers-color-scheme live. Printing always uses the light theme, and the user's own
   theme comes back after it. In the application (Electron), the choice goes to the main process too
   (window.cortexApp.setTheme → nativeTheme.themeSource), for the title bar, the scrollbars and the native menus.
   Shared by require with electron/main.js (CHOICES, BG, resolve) and the tests. */
(function () {
  'use strict';
  const CHOICES = ['dark', 'light', 'system'];
  const LABELS = { dark: 'Sombre', light: 'Clair', system: 'Comme le système' };
  const KEY = 'cortexTheme';
  // --st-app of each palette of public/css/tokens.css (checked by test_theme): the window of the application before the
  // page, the bar of the browser or of the phone
  const BG = { dark: '#15122a', light: '#ebe9f5' };
  const norm = (c) => (CHOICES.includes(c) ? c : 'dark');
  const resolve = (choice, systemDark) => {
    const c = norm(choice);
    return c === 'system' ? (systemDark ? 'dark' : 'light') : c;
  };
  const shared = { CHOICES, LABELS, KEY, BG, norm, resolve };
  if (typeof module === 'object' && module.exports) { module.exports = shared; return; }

  const root = document.documentElement;
  const first = norm(root.dataset.themeFirst); // until something is chosen on this PC or phone
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
  let printing = false;
  const read = () => { try { return norm(localStorage.getItem(KEY) || first); } catch { return first; } };
  let choice = read();
  const current = () => resolve(choice, mq ? mq.matches : true);

  function apply() {
    const theme = printing ? 'light' : current();
    if (root.dataset.theme !== theme) {
      root.dataset.theme = theme;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = BG[theme];
      window.dispatchEvent(new CustomEvent('cortex-theme', { detail: { theme, choice } }));
    }
  }
  function toApp() { try { window.cortexApp?.setTheme?.(choice); } catch { /* the browser: nothing to tell */ } }
  function set(c) {
    choice = norm(c);
    try { localStorage.setItem(KEY, choice); } catch { /* private window: this page only */ }
    apply();
    toApp();
  }

  if (mq) mq.addEventListener('change', () => { if (choice === 'system') apply(); });
  // another page of Cortex on this PC changed it (a second tab, the browser beside the application)
  window.addEventListener('storage', (e) => { if (e.key === KEY) { choice = read(); apply(); } });
  window.addEventListener('beforeprint', () => { printing = true; apply(); });
  window.addEventListener('afterprint', () => { printing = false; apply(); });

  apply();
  toApp(); // the application keeps the same choice as this page (its window color at the next start)
  window.CortexTheme = { ...shared, choice: () => choice, current, set };
})();
