/* Cortex front-end — vanilla JS, no build step.
   The page is made of the classic scripts of public/app/, loaded by public/index.html in this order:
   core.js first (helpers, shared state, api), boot.js last. They share their top-level names, but a const, let
   or class is out of reach (TDZ) until its script has run, and a function is only declared once its script has
   run: what runs while a script loads (a listener given by name, a call, an initializer) only uses what this
   script or an earlier one declares. Inside a function or a callback, any name of the page can be used.
   This file: helpers ($, $$, esc, store), drawn icons, the shared state of the page, api(), toasts. */
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('cortex.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('cortex.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
};
const IMG_EXT = /\.(png|jpe?g|gif|webp|svg)$/i;
// Drawn icons, in the stroke of the rail: no emoji in what Cortex itself displays.
const ICON_PATHS = {
  draw: 'M4.5 19.5l1.2-4.3L15.6 5.3a1.5 1.5 0 0 1 2.1 0l1 1a1.5 1.5 0 0 1 0 2.1l-9.9 9.9zM13.8 7.1l3.1 3.1',
  cloud: 'M7 18.5h10a4 4 0 0 0 .6-7.96A5.5 5.5 0 0 0 7 9.6a4.5 4.5 0 0 0 0 8.9z',
  folder: 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z',
  disk: 'M4 14.5h16v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 14.5 6.6 5.7a1 1 0 0 1 1-.7h8.8a1 1 0 0 1 1 .7L20 14.5M16.5 17h.01',
  plug: 'M9 3v5M15 3v5M7 8h10v4a5 5 0 0 1-10 0zM12 17v4',
  globe: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M3 12h18M12 3c2.4 2.6 3.5 5.6 3.5 9s-1.1 6.4-3.5 9c-2.4-2.6-3.5-5.6-3.5-9s1.1-6.4 3.5-9z',
  pc: 'M4 5h16v11H4zM9 20h6M12 16v4',
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  calendar: 'M5 6h14v14H5zM5 10h14M9 3.5v4M15 3.5v4',
  note: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5',
  target: 'M4.5 12a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0-15 0M9.5 12a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
  trash: 'M4.5 7h15M9.5 7V5.2a1.2 1.2 0 0 1 1.2-1.2h2.6a1.2 1.2 0 0 1 1.2 1.2V7M6.5 7l.8 11.1a1.6 1.6 0 0 0 1.6 1.4h6.2a1.6 1.6 0 0 0 1.6-1.4L17.5 7',
  restore: 'M4 9h10.5a5 5 0 0 1 0 10H8M4 9l4-4M4 9l4 4',
  update: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14',
  clip: 'M19.5 11.6l-7.4 7.4a4.6 4.6 0 0 1-6.5-6.5l7.8-7.8a3 3 0 0 1 4.3 4.3l-7.8 7.8a1.5 1.5 0 0 1-2.2-2.2l7.1-7.1',
};
const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON_PATHS[name]}"/></svg>`;

const Tabs = window.CortexTabs; // the model of the tabs (public/tabs.js)
let tabs = Tabs.create(); // what is open in the main area, and which one is on screen
const tabState = { ready: false, keep: null, scroll: new Map() }; // keep: a tab to keep as soon as it opens ; scroll: where each tab was left
const state = {
  notes: [], folders: [], byId: new Map(), byName: new Map(),
  current: null, // { id, saved, dirty }
  mode: store.get('mode', 'split'),
  open: new Set(store.get('open', [])), // expanded folders in the explorer (collapsed by default)
  recent: store.get('recent', []),
  templates: [],
  graph: null, localGraph: null,
  scope: store.get('scope', ''), // folder focus: only this folder in tree, search and brain
  panel: store.get('panel', false), // right panel (links, constellation, outline)
  relayHere: false, // this Cortex receives the copies of PCs (lib/relay.js): « Mes PC » of Réglages
  appName: 'Cortex', // the window's title, with the version once /api/info answered (« Cortex 1.8.0 (ad1c445) »)
};
// the window's title: « Ma note — Cortex 1.8.0 (ad1c445) », or the name alone on the dashboard
function setTitle(name) { document.title = name ? `${name} — ${state.appName}` : state.appName; }

// ---------------- API ----------------
async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) { // Cortex itself did not answer (« Failed to fetch »): said in French, worth trying again
    throw Object.assign(new Error(CortexErrors.explain(e, { where: 'page' }).message), { status: 0, retry: true });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { status: res.status, data, retry: Boolean(data.retry) });
  return data;
}
// a short message at the bottom. It stays long enough to be read (longer for a longer text, paused under the
// mouse); action: { label, run } adds a button (« Réessayer », « Annuler »)
function toast(msg, ms = 2200, action = null) {
  const t = $('#toast');
  const text = String(msg ?? '');
  t.textContent = text;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-act';
    b.textContent = action.label;
    b.addEventListener('click', () => { t.classList.add('hidden'); clearTimeout(toast._t); action.run(); });
    t.append(b);
  }
  t.classList.toggle('with-act', Boolean(action));
  t.classList.remove('hidden');
  const wait = Math.min(Math.max(ms, 1200 + text.length * 45, action ? 6000 : 0), 12000);
  const hide = (after) => { clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), after); };
  t.onmouseenter = () => clearTimeout(toast._t);
  t.onmouseleave = () => hide(2000);
  hide(wait);
}
// an error, in French (public/errors.js), shown at least 5 s; retry: what « Réessayer » does, offered when trying
// again may work (no network, a busy service…)
function toastError(e, retry = null, prefix = '') {
  const x = CortexErrors.explain(e, { where: 'page' });
  const again = retry && (x.retry || e?.retry);
  toast(prefix + x.message, 5000, again ? { label: 'Réessayer', run: retry } : null);
}
