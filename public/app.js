/* Cortex front-end — vanilla JS, no build step. */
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
};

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

// ---------------- notes index ----------------
async function loadNotes() {
  const { notes, folders, spaces = [] } = await api('/api/notes');
  HIDDEN_SPACES.clear();
  for (const sp of spaces) {
    if (sp.label) SPACE_NAMES[sp.name] = sp.label;
    if (sp.hidden) HIDDEN_SPACES.add(sp.name);
  }
  state.spaces = spaces;
  state.notes = notes;
  state.folders = folders;
  state.byId = new Map(notes.map((n) => [n.id, n]));
  state.byName = new Map();
  for (const n of notes) {
    const k = n.id.split('/').pop().toLowerCase();
    if (!state.byName.has(k) || n.id.length < state.byName.get(k).id.length) state.byName.set(k, n);
  }
  renderTree();
  renderTags();
  renderRecent();
  if (!$('#viewJournal').classList.contains('hidden')) renderJournal();
}
function resolve(target) {
  if (!target) return null;
  const t = target.trim().replace(/\.md$/i, '').toLowerCase();
  for (const n of state.notes) if (n.id.toLowerCase() === t) return n.id;
  const hit = state.byName.get(t.split('/').pop());
  return hit ? hit.id : null;
}
const linkNameFor = (id) => {
  const name = id.split('/').pop();
  const dup = state.notes.filter((n) => n.id.split('/').pop().toLowerCase() === name.toLowerCase()).length > 1;
  return dup ? id : name;
};

// ---------------- explorer: spaces, then one space as a VS Code-like tree ----------------
// A "space" is a top-level source: '~' = the vault's own notes, '@Cours', '@Obsidian'... (mounted folders).
const LOCAL = '~';
const HIDDEN_LOCAL = new Set(['Hubs', 'Thèmes', '_templates', '_assets']); // still in the brain, not in the explorer
// display names and hidden spaces come from .cortex.json ("label", "hidden") via /api/notes
const HIDDEN_SPACES = new Set();
const SPACE_NAMES = { '~': 'Mes notes' };
const spaceName = (key) => SPACE_NAMES[key] || key.replace(/^@/, '').replace(/-/g, ' ');
const spaceOf = (scope) => (!scope ? '' : scope === LOCAL ? LOCAL : scope.startsWith('@') ? scope.split('/')[0] : LOCAL);
const isLocalId = (id) => !id.startsWith('@') && !HIDDEN_LOCAL.has(id.split('/')[0]);
const scopeTitle = (scope) => (!scope ? 'Notes' : scope === LOCAL || (scope.startsWith('@') && !scope.includes('/')) ? spaceName(spaceOf(scope)) : scope.split('/').pop());
function parentScope(scope) {
  if (!scope || scope === LOCAL) return '';
  if (scope.includes('/')) return scope.slice(0, scope.lastIndexOf('/'));
  return scope.startsWith('@') ? '' : LOCAL;
}

function renderSpaces() {
  const keys = [LOCAL, ...new Set(state.notes.map((n) => n.id.split('/')[0]).filter((k) => k.startsWith('@') && !HIDDEN_SPACES.has(k)))];
  $('#spaces').innerHTML = keys.map((k) => {
    const color = k === LOCAL ? '#ffffff' : hashColor(k);
    return `<div class="space" data-space="${esc(k)}"><i style="background:${color};box-shadow:0 0 6px ${color}"></i>${esc(spaceName(k))}<span class="go">›</span></div>`;
  }).join('') + '<div class="space add" data-volumes>＋ Brancher un dossier (OneDrive, disque…)</div>';
}

// header: "Explorateur" at home, otherwise a clickable path (VS Code breadcrumbs), last 2 levels + "…"
function renderCrumbs() {
  const scope = state.scope;
  const el = $('#spaceTitle');
  el.title = scope && scope !== LOCAL ? prettyPath(scope) : '';
  if (!scope) { el.className = 'view-title'; el.textContent = 'Notes'; return; }
  const segs = [];
  if (scope === LOCAL || !scope.startsWith('@')) segs.push({ label: spaceName(LOCAL), path: LOCAL });
  if (scope !== LOCAL) {
    const parts = scope.split('/');
    parts.forEach((p, i) => segs.push({ label: i === 0 && p.startsWith('@') ? spaceName(p) : p, path: parts.slice(0, i + 1).join('/') }));
  }
  const shown = segs.length > 2 ? [{ label: '…', path: segs[segs.length - 3].path }, ...segs.slice(-2)] : segs;
  el.className = 'crumbs';
  el.innerHTML = shown.map((s, i) => `<span class="crumb-seg ${i === shown.length - 1 ? 'last' : ''}" data-path="${esc(s.path)}">${esc(s.label)}</span>`).join('<span class="crumb-sep">›</span>');
}
$('#spaceTitle').addEventListener('click', (e) => {
  const s = e.target.closest('.crumb-seg:not(.last)');
  if (s) setScope(s.dataset.path);
});

// Explorer roots, like a VS Code multi-root workspace: "Mes notes", then the disks, cloud drives, folders
const ROOT_ORDER = { disk: 0, cloud: 1, folder: 2 };
function rootKeys() {
  const sp = (state.spaces || []).filter((s) => !HIDDEN_SPACES.has(s.name));
  const keys = sp.map((s, i) => ({ k: s.name, o: ROOT_ORDER[s.kind] ?? 2, i })).sort((a, b) => a.o - b.o || a.i - b.i).map((x) => x.k);
  for (const n of state.notes) { const k = n.id.split('/')[0]; if (k.startsWith('@') && !keys.includes(k) && !HIDDEN_SPACES.has(k)) keys.push(k); }
  return [LOCAL, ...keys];
}
const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : p === LOCAL || p.startsWith('@') ? '' : LOCAL);

function renderTree() {
  const scope = state.scope;
  renderCrumbs();
  $('#spaceBack').classList.toggle('hidden', !scope);
  $('#spaces').classList.add('hidden');
  $('#tree').classList.remove('hidden');
  if (!$('#findRow').classList.contains('hidden') && $('#findInput').value.trim()) {
    $('#tree').classList.add('hidden'); // filter results stay on top during live refreshes
  }

  const root = { folders: new Map(), files: [] };
  const ensure = (path) => {
    let node = root;
    if (!path) return node;
    for (const part of path.split('/')) {
      if (!node.folders.has(part)) node.folders.set(part, { folders: new Map(), files: [] });
      node = node.folders.get(part);
    }
    return node;
  };
  state.folders.forEach(ensure);
  for (const n of state.notes) ensure(n.folder).files.push(n);
  // a source inside another one (OneDrive inside C:\): a shortcut at its place in the bigger one
  const links = new Map();
  for (const s of state.spaces || []) {
    if (!s.inside || HIDDEN_SPACES.has(s.name)) continue;
    const at = s.inside.name + '/' + s.inside.rel;
    links.set(at, s.name);
    ensure(at);
  }

  const build = (node, prefix, depth) => {
    let html = '';
    const folders = [...node.folders.keys()]
      .filter((name) => !(prefix === '' && (name.startsWith('@') || HIDDEN_LOCAL.has(name))))
      .sort((a, b) => a.localeCompare(b));
    for (const name of folders) {
      const path = prefix ? prefix + '/' + name : name;
      if (links.has(path)) {
        const to = links.get(path);
        html += `<div class="file vol-link" data-goto="${esc(to)}" title="Dossier branché à part : « ${esc(spaceName(to))} »" style="--d:${depth}"><span class="caret">↪</span>${esc(name)}<span class="meta">${esc(spaceName(to))}</span></div>`;
        continue;
      }
      const open = state.open.has(path);
      html += `<div class="folder ${open ? '' : 'collapsed'}" data-folder="${esc(path)}" style="--d:${depth}">
        <div class="row"><span class="caret">›</span><span class="label">${esc(name)}</span><span class="focus" title="Afficher seulement ce dossier">${icon('target')}</span></div>
        <div class="children">${open ? build(node.folders.get(name), path, depth + 1) : ''}</div></div>`;
    }
    for (const n of node.files.sort((a, b) => a.id.localeCompare(b.id))) {
      const active = state.current?.id === n.id ? 'active' : '';
      const pdf = n.kind === 'pdf';
      const doc = n.kind === 'doc';
      const label = pdf || doc ? n.id.split('/').pop().replace(/\.[^.]+$/, '') : n.id.split('/').pop();
      html += `<div class="file ${active} ${pdf ? 'pdf' : ''} ${doc ? 'doc' : ''}" ${doc ? `data-ext="${esc(n.docType)}"` : ''} draggable="true" data-id="${esc(n.id)}" title="${esc(n.id)}" style="--d:${depth}">${esc(label)}</div>`;
    }
    return html;
  };
  if (!scope) { // home: every root, each one expandable
    if (!state.open.size) state.open.add(LOCAL);
    const rootHtml = (k) => {
      const isLocal = k === LOCAL;
      const node = isLocal ? root : root.folders.get(k) || { folders: new Map(), files: [] };
      const open = state.open.has(k);
      const color = isLocal ? '#ffffff' : hashColor(k);
      const inner = open ? build(node, isLocal ? '' : k, 1) || (isLocal
        ? '<div class="tree-empty">Aucune note pour l\'instant.<button type="button" class="tree-empty-btn" data-first-note>Créer ma première note</button></div>'
        : '<div class="tree-empty">Ce dossier est vide.</div>') : '';
      return `<div class="folder root ${open ? '' : 'collapsed'}" data-folder="${esc(k)}" style="--d:0">
        <div class="row"><span class="caret">›</span><i class="dot" style="background:${color};box-shadow:0 0 6px ${color}"></i><span class="label">${esc(spaceName(k))}</span><span class="focus" title="Afficher seulement ce dossier">${icon('target')}</span></div>
        <div class="children">${inner}</div></div>`;
    };
    $('#tree').innerHTML = rootKeys().map(rootHtml).join('') + '<div class="tree-add" data-volumes>＋ Brancher un dossier (OneDrive, disque…)</div>';
    return;
  }
  let start = root;
  const base = scope === LOCAL ? '' : scope;
  if (base) {
    for (const part of base.split('/')) start = start?.folders.get(part);
    if (!start) { setScope(''); return; }
  }
  $('#tree').innerHTML = build(start, base, 0) || '<div class="muted">Dossier vide</div>';
}
// Accordion: opening a folder closes its siblings (and their subfolders) so the tree stays short.
function toggleFolder(path) {
  if (state.open.has(path)) {
    state.open.delete(path);
  } else {
    const parent = parentOf(path);
    if (parent) { // roots stay open side by side, like VS Code
      for (const p of [...state.open]) {
        const sibling = parentOf(p) === parent && p !== path;
        const insideSibling = [...state.open].some((s) => s !== path && parentOf(s) === parent && p.startsWith(s + '/'));
        if (sibling || insideSibling) state.open.delete(p);
      }
    }
    state.open.add(path);
  }
  store.set('open', [...state.open]);
  renderTree();
}

// ---------------- explorer filter (VS Code "find in explorer") ----------------
const findUi = { items: [], sel: 0 };
function openFind() {
  switchView('files');
  $('#findRow').classList.remove('hidden');
  $('#findInput').value = '';
  renderFind();
  $('#findInput').focus();
}
function closeFind() {
  $('#findRow').classList.add('hidden');
  $('#findResults').classList.add('hidden');
  renderTree();
}
function renderFind() {
  const q = $('#findInput').value.trim();
  const has = Boolean(q);
  $('#findResults').classList.toggle('hidden', !has);
  $('#tree').classList.toggle('hidden', has);
  $('#spaces').classList.add('hidden');
  if (!has) return;
  findUi.items = findEntries(q, state.scope, 60);
  findUi.sel = 0;
  const base = state.scope && state.scope !== LOCAL ? state.scope : '';
  const where = (path) => {
    let parent = path.split('/').slice(0, -1).join('/');
    if (base && parent.startsWith(base)) parent = parent.slice(base.length + 1);
    return prettyPath(parent).split(' / ').slice(-2).join(' · ');
  };
  $('#findResults').innerHTML = findUi.items.length
    ? findUi.items.map((it, i) => {
      const path = it.folder || it.id;
      return `<div class="find-item ${i === 0 ? 'sel' : ''} ${it.folder ? 'is-folder' : ''}" data-i="${i}" title="${esc(prettyPath(path))}">${it.folder ? FOLDER_ICON : NOTE_ICON}<span class="r-title">${esc(path.split('/').pop())}</span><span class="r-where">${esc(where(path))}</span></div>`;
    }).join('')
    : '<div class="empty">Rien trouvé ici</div>';
}
function pickFind(i) {
  const it = findUi.items[i];
  if (!it) return;
  $('#findRow').classList.add('hidden');
  $('#findResults').classList.add('hidden');
  if (it.folder) setScope(it.folder);
  else { revealInTree(it.id); renderTree(); openNote(it.id); }
}
$('#btnFind').addEventListener('click', () => ($('#findRow').classList.contains('hidden') ? openFind() : closeFind()));
$('#findInput').addEventListener('input', renderFind);
$('#findInput').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!findUi.items.length) return;
    findUi.sel = (findUi.sel + (e.key === 'ArrowDown' ? 1 : -1) + findUi.items.length) % findUi.items.length;
    $$('#findResults .find-item').forEach((el, i) => el.classList.toggle('sel', i === findUi.sel));
    $$('#findResults .find-item')[findUi.sel]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') { e.preventDefault(); pickFind(findUi.sel); }
  else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
$('#findResults').addEventListener('click', (e) => { const it = e.target.closest('[data-i]'); if (it) pickFind(Number(it.dataset.i)); });
// open the folders leading to a note (VS Code "reveal in explorer")
function revealInTree(id) {
  const parts = id.split('/').slice(0, -1);
  for (let i = 1; i <= parts.length; i++) state.open.add(parts.slice(0, i).join('/'));
  store.set('open', [...state.open]);
}
$('#spaces').addEventListener('click', (e) => { const s = e.target.closest('[data-space]'); if (s) setScope(s.dataset.space); });
$('#spaceBack').addEventListener('click', () => setScope(parentScope(state.scope)));
$('#btnCollapse').addEventListener('click', () => {
  const base = state.scope === LOCAL ? '' : state.scope;
  for (const p of [...state.open]) if (!base || p.startsWith(base + '/') || p === base) state.open.delete(p);
  store.set('open', [...state.open]);
  renderTree();
});
$('#tree').addEventListener('click', (e) => {
  if (e.target.closest('[data-volumes]')) return openVolumes();
  const go = e.target.closest('[data-goto]');
  if (go) { // jump to the source shown at this place
    const k = go.dataset.goto;
    if (state.scope) setScope('');
    state.open.add(k);
    store.set('open', [...state.open]);
    renderTree();
    $$('#tree .folder.root').find((el) => el.dataset.folder === k)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return;
  }
  const file = e.target.closest('.file');
  if (file && (e.ctrlKey || e.metaKey)) return openSide(file.dataset.id); // Ctrl+click: beside the note of the tab
  if (file) return e.detail > 1 ? undefined : openNote(file.dataset.id); // the second click of a double-click only keeps the tab (below)
  const row = e.target.closest('.folder > .row');
  if (row && e.target.closest('.focus')) return setScope(row.parentElement.dataset.folder);
  if (row) toggleFolder(row.parentElement.dataset.folder);
});
$('#tree').addEventListener('contextmenu', (e) => {
  const file = e.target.closest('.file');
  const folder = e.target.closest('.folder');
  e.preventDefault();
  if (file) {
    const id = file.dataset.id;
    showCtx(e, [
      ['Ouvrir', () => openNote(id)],
      ['Ouvrir à côté', () => openSide(id)],
      ['Renommer / déplacer', () => promptRename(id)],
      ['Copier le lien [[ ]]', () => navigator.clipboard.writeText(`[[${linkNameFor(id)}]]`).then(() => toast('Lien copié'))],
      ['Supprimer', () => deleteNote(id), 'danger'],
    ]);
  } else {
    const path = folder?.dataset.folder || state.scope || '';
    showCtx(e, [
      ...(path ? [['Ne voir que ce dossier', () => setScope(path)], ['Voir ce dossier sur la carte', () => { setScope(path); openGraph(); }]] : []),
      ['Nouvelle note ici', () => openNewModal(path)],
      ['Nouveau sous-dossier', () => newFolder(path)],
      ['Corbeille…', () => openTrash()],
    ]);
  }
});
// drag & drop to move notes between folders
$('#tree').addEventListener('dragstart', (e) => {
  const f = e.target.closest('.file');
  if (f) e.dataTransfer.setData('text/cortex-id', f.dataset.id);
});
$('#tree').addEventListener('dragover', (e) => {
  const target = e.target.closest('.folder') || $('#tree');
  e.preventDefault();
  $$('.drop', $('#tree')).forEach((x) => x.classList.remove('drop'));
  target.classList.add('drop');
});
$('#tree').addEventListener('dragleave', (e) => { if (e.target === $('#tree')) $('#tree').classList.remove('drop'); });
$('#tree').addEventListener('drop', async (e) => {
  e.preventDefault();
  $$('.drop').forEach((x) => x.classList.remove('drop'));
  const id = e.dataTransfer.getData('text/cortex-id');
  if (!id) return;
  const folder = e.target.closest('.folder')?.dataset.folder || '';
  const to = (folder ? folder + '/' : '') + id.split('/').pop();
  if (to !== id) await renameNote(id, to);
});

function showCtx(e, items) {
  const m = $('#ctxMenu');
  m.innerHTML = items.map(([label, , cls], i) => `<div data-i="${i}" class="${cls || ''}">${esc(label)}</div>`).join('');
  m.style.left = Math.min(e.clientX, innerWidth - 190) + 'px';
  m.style.top = Math.min(e.clientY, innerHeight - items.length * 30 - 10) + 'px';
  m.classList.remove('hidden');
  m.onclick = (ev) => { const i = ev.target.dataset.i; if (i != null) { m.classList.add('hidden'); items[i][1](); } };
}
document.addEventListener('click', (e) => { if (!e.target.closest('#ctxMenu')) $('#ctxMenu').classList.add('hidden'); });

// ---------------- activity bar: one side view at a time ----------------
function switchView(v) {
  $$('.act[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $('#viewFiles').classList.toggle('hidden', v !== 'files');
  $('#viewSearch').classList.toggle('hidden', v !== 'search');
  $('#viewRecent').classList.toggle('hidden', v !== 'recent');
  $('#viewJournal').classList.toggle('hidden', v !== 'journal');
  store.set('view', v);
  if (v === 'journal') renderJournal();
  if (v === 'search') { renderSearchScope(); setTimeout(() => $('#search').focus(), 0); }
  if (v === 'recent') renderRecent();
}
$$('.act[data-view]').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)));

async function renderTags() { /* tags are searched with #tag in the search view */ }

// ---------------- journal: month calendar of daily notes + what changed that day ----------------
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAILY_RE = /(?:^|\/)(\d{4}-\d{2}-\d{2})$/;
const calState = { month: null, sel: ymd(new Date()) };
function dailyIndex() {
  // a daily note = a note named YYYY-MM-DD (Cortex's Journal/ first, then any source, e.g. an Obsidian vault)
  const notes = new Map();
  const activity = new Map();
  for (const n of state.notes) {
    if (n.isTemplate || HIDDEN_LOCAL.has(n.id.split('/')[0])) continue; // templates, and the index pages Cortex writes
    const m = n.id.match(DAILY_RE);
    if (m && (!notes.has(m[1]) || n.id.startsWith('Journal/'))) notes.set(m[1], n.id);
    if (n.mtime) { const d = ymd(new Date(n.mtime)); if (!activity.has(d)) activity.set(d, []); activity.get(d).push(n); }
  }
  return { notes, activity };
}
let calEvents = { key: '', list: [] };
async function loadMonthEvents(first) {
  const from = new Date(first.getFullYear(), first.getMonth(), -6);
  const to = new Date(first.getFullYear(), first.getMonth() + 1, 7);
  const key = ymd(from) + ymd(to);
  if (calEvents.key === key && Date.now() - (calEvents.at || 0) < 60000) return calEvents.list;
  const list = await api(`/api/agenda?from=${ymd(from)}&to=${ymd(to)}`).catch(() => []);
  calEvents = { key, list, at: Date.now() };
  return list;
}
const evDays = (e) => { // the local days an event covers
  const days = [];
  const s = new Date(e.start);
  const end = e.end ? new Date(new Date(e.end).getTime() - (e.allDay ? 1 : 0)) : s;
  for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d <= end && days.length < 62; d.setDate(d.getDate() + 1)) days.push(ymd(d));
  return days;
};
function renderJournal() {
  const now = new Date();
  if (!calState.month) calState.month = new Date(now.getFullYear(), now.getMonth(), 1);
  const month = calState.month;
  loadMonthEvents(month).then((list) => { if (calState.month === month) renderAgenda(list); }); // events arrive after the grid
  const { notes, activity } = dailyIndex();
  const first = calState.month;
  $('#calMonth').textContent = first.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7)); // back to Monday
  const todayKey = ymd(now);
  let html = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'].map((d) => `<span class="dow">${d}</span>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    if (i === 35 && d.getMonth() !== first.getMonth()) break; // 5 weeks are enough this month
    const k = ymd(d);
    const cls = [d.getMonth() !== first.getMonth() && 'out', k === todayKey && 'today', k === calState.sel && 'sel',
      notes.has(k) ? 'has-note' : activity.has(k) && 'has-activity'].filter(Boolean).join(' ');
    const n = (activity.get(k) || []).length;
    const tip = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) + (notes.has(k) ? ' · note du jour' : '') + (n ? ` · ${n} note${n > 1 ? 's' : ''} modifiée${n > 1 ? 's' : ''}` : '');
    html += `<button class="${cls}" data-day="${k}" title="${esc(tip)}" aria-label="${esc(tip)}">${d.getDate()}</button>`;
  }
  $('#calGrid').innerHTML = html;
  renderAgenda(calEvents.list);
  // the selected day: its daily note + every note modified that day
  const sel = new Date(calState.sel + 'T12:00:00');
  $('#calDayTitle').textContent = sel.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  $('#calOpenDay').textContent = notes.has(calState.sel) ? 'Ouvrir la note du jour' : (calState.sel > todayKey ? 'Préparer la note de ce jour' : 'Créer la note de ce jour');
  const list = (activity.get(calState.sel) || []).filter((n) => n.id !== notes.get(calState.sel)).sort((a, b) => b.mtime - a.mtime);
  $('#calDayList').innerHTML = list.length
    ? `<div class="muted" style="padding:0 14px 4px">Notes modifiées ce jour-là</div>` + list.map((n) => `<div class="file ${state.current?.id === n.id ? 'active' : ''}" data-id="${esc(n.id)}" title="${esc(n.id)}">${esc(n.id.split('/').pop())}<span class="r-where" style="margin-left:auto">${new Date(n.mtime).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span></div>`).join('')
    : '<div class="muted" style="padding:0 14px">Aucune autre note modifiée ce jour-là.</div>';
}
// calendar events of the accounts: a green dot on the days, the list of the selected day
function renderAgenda(list) {
  const byDay = new Map();
  for (const e of list || []) for (const d of evDays(e)) { if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(e); }
  $$('#calGrid [data-day]').forEach((b) => {
    const evs = byDay.get(b.dataset.day);
    b.classList.toggle('has-event', Boolean(evs));
    if (evs && !b.title.includes('événement')) b.title += ` · ${evs.length} événement${evs.length > 1 ? 's' : ''}`;
  });
  const day = (byDay.get(calState.sel) || []).slice().sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1));
  let box = $('#calAgenda');
  if (!box) { box = document.createElement('div'); box.id = 'calAgenda'; $('#calDayList').before(box); }
  box.innerHTML = day.length
    ? `<div class="muted" style="padding:0 14px 4px">Agenda</div><div class="cal-events">${day.map((e) => `<div class="cal-ev" data-id="${esc(e.id)}"><span class="t">${e.allDay ? 'journée' : new Date(e.start).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span><span class="w">${esc(e.title)}${e.location ? `<small>${esc(e.location)}</small>` : ''}</span></div>`).join('')}</div>`
    : '';
}
document.addEventListener('click', (e) => { const ev = e.target.closest('.cal-ev[data-id]'); if (ev) openNote(ev.dataset.id); });
async function openDayNote(day) {
  const { notes } = dailyIndex();
  if (notes.has(day)) return openNote(notes.get(day));
  const { id } = await api('/api/daily', { method: 'POST', body: { date: day } });
  await loadNotes();
  openNote(id);
}
$('#calGrid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-day]');
  if (!b) return;
  const day = b.dataset.day;
  if (calState.sel === day) { openDayNote(day); return; } // second click opens / creates the note
  calState.sel = day;
  const d = new Date(day + 'T12:00:00');
  if (d.getMonth() !== calState.month.getMonth()) calState.month = new Date(d.getFullYear(), d.getMonth(), 1);
  renderJournal();
  const { notes } = dailyIndex();
  if (notes.has(day)) openNote(notes.get(day));
});
$('#calOpenDay').addEventListener('click', () => openDayNote(calState.sel));
$('#calDayList').addEventListener('click', (e) => { const f = e.target.closest('.file'); if (f) openNote(f.dataset.id); });
const calShift = (n) => { const m = calState.month; calState.month = new Date(m.getFullYear(), m.getMonth() + n, 1); renderJournal(); };
$('#calPrev').addEventListener('click', () => calShift(-1));
$('#calNext').addEventListener('click', () => calShift(1));
$('#calToday').addEventListener('click', () => { const t = new Date(); calState.month = new Date(t.getFullYear(), t.getMonth(), 1); calState.sel = ymd(t); renderJournal(); });
function renderRecent() {
  state.recent = state.recent.filter((id) => state.byId.has(id));
  $('#recentList').innerHTML = state.recent.map((id) => `<div class="file ${state.current?.id === id ? 'active' : ''}" data-id="${esc(id)}" title="${esc(id)}">${esc(id.split('/').pop())}</div>`).join('') || '<div class="muted">Les notes que tu ouvres apparaîtront ici.</div>';
}
$('#recentList').addEventListener('click', (e) => { const f = e.target.closest('.file'); if (f) openNote(f.dataset.id); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-first-note]')) $('#btnNew').click(); });

// ---------------- search (syntax: lib/search.js) ----------------
let searchTimer;
$('#search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 120);
});
$('#search').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('#search').value = ''; runSearch(); }
  if (e.key === 'Enter') { const first = $('#searchResults .result'); if (first) openNote(first.dataset.id); }
});
function searchFor(q) { switchView('search'); $('#search').value = q; runSearch(); }
function renderSearchScope() {
  const s = state.scope;
  $('#searchScope').classList.toggle('hidden', !s);
  $('#searchScope').innerHTML = s ? `dans <b>${esc(scopeTitle(s))}</b><button id="searchAll" title="Chercher partout">✕</button>` : '';
}
$('#searchScope').addEventListener('click', (e) => { if (e.target.closest('#searchAll')) setScope(''); });
// ---------- search by meaning (local model, off until turned on) ----------
const sense = { on: store.get('searchSense', false), status: null };
async function senseStatus() { sense.status = await api('/api/semantic/status').catch(() => null); return sense.status; }
function renderSenseBtn() { $('#searchSense').setAttribute('aria-pressed', String(sense.on)); $('#search').placeholder = sense.on ? 'Décris ce que tu cherches…' : 'Mots, "phrase", #tag, dossier:…'; }
$('#searchSense').addEventListener('click', async () => {
  sense.on = !sense.on; store.set('searchSense', sense.on); renderSenseBtn();
  if (sense.on) await senseStatus();
  $('#search').focus(); runSearch();
});
function senseCard(st) {
  if (!st) return '<div class="sense-card">Recherche par le sens indisponible.</div>';
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  if (!st.enabled || st.state === 'off') {
    return `<div class="sense-card"><b>Chercher par le sens</b>
      Retrouve une note par son sujet, même si elle utilise d'autres mots : « est-ce que j'ai déjà parlé de sauvegarde ? » trouve ta note sur restic et ton NAS.
      L'assistant s'en sert aussi pour répondre.<small>Tout reste sur ton PC : un modèle d'IA (~${st.modelSizeMb} Mo) est téléchargé une seule fois depuis Hugging Face, puis tes notes sont analysées en arrière-plan.</small>
      <button class="btn-primary" id="senseEnable">Activer</button></div>`;
  }
  if (st.state === 'error') return `<div class="sense-card"><b>Recherche par le sens en erreur</b>${esc(st.error || '')}<button class="btn-primary" id="senseEnable">Réessayer</button></div>`;
  if (st.state === 'loading') {
    const d = st.download;
    return `<div class="sense-card"><b>${d ? 'Téléchargement du modèle…' : 'Chargement du modèle…'}</b>${d ? `${Math.round(d.loaded / 1048576)} / ${Math.round(d.total / 1048576)} Mo` : 'Quelques secondes.'}
      <div class="sense-bar"><i style="width:${d ? pct(d.loaded, d.total) : 15}%"></i></div></div>`;
  }
  return '';
}
function senseStatusLine(st) {
  if (!st || st.state !== 'indexing') return `<div class="sense-status">Par le sens · ${st?.indexed ?? 0} notes analysées · <button class="link-btn" id="senseOff">désactiver</button></div>`;
  return `<div class="sense-status">Analyse de tes notes : ${st.indexed} / ${st.total} (les résultats s'améliorent pendant l'analyse)<div class="sense-bar"><i style="width:${st.total ? Math.round((st.indexed / st.total) * 100) : 0}%"></i></div></div>`;
}
async function runSenseSearch(q, box) {
  const st = sense.status || await senseStatus();
  const card = senseCard(st);
  if (card) { box.innerHTML = card; return; }
  if (!q) { box.innerHTML = senseStatusLine(st) + '<div class="empty">Décris ce que tu cherches, avec tes mots : « mes idées d\'appli mobile », « ce que je sais sur la sécurité OAuth »…</div>'; return; }
  const s = state.scope;
  const folder = s && s !== LOCAL ? '&folder=' + encodeURIComponent(s + '/') : '';
  let res;
  try { res = await api('/api/semantic/search?limit=40&q=' + encodeURIComponent(q) + folder); }
  catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if ($('#search').value.trim() !== q || !sense.on) return;
  if (s === LOCAL) res = res.filter((r) => isLocalId(r.id));
  res = res.slice(0, 25);
  // relevance bar: relative to the best hit (raw scores of this model sit in a narrow band)
  const hi = res[0]?.score || 1; const lo = res[res.length - 1]?.score || 0;
  const rel = (x) => Math.max(8, Math.round(((x - lo) / Math.max(hi - lo, 1e-6)) * 100));
  box.innerHTML = senseStatusLine(st) + (res.length
    ? res.map((r) => `<div class="result" data-id="${esc(r.id)}" title="${esc(r.id)}"><span class="r-title">${esc(r.id.split('/').pop())}${r.kind === 'pdf' ? `<span class="r-kind">PDF${r.page ? ' p.' + r.page : ''}</span>` : r.kind === 'doc' ? `<span class="r-kind">${esc(r.id.split('.').pop().toUpperCase())}</span>` : ''}</span><span class="r-score" title="Proximité de sens"><i style="width:${rel(r.score)}%"></i></span><span class="r-snip">${esc(r.excerpt)}</span></div>`).join('')
    : '<div class="empty">Rien d\'analysé pour l\'instant.</div>');
}
$('#searchResults').addEventListener('click', async (e) => {
  if (e.target.closest('#senseEnable')) { sense.status = await api('/api/semantic/enable', { method: 'POST' }).catch(() => sense.status); runSearch(); }
  if (e.target.closest('#senseOff')) {
    if (!confirm('Désactiver la recherche par le sens ?\n(L\'analyse déjà faite est gardée pour une prochaine activation.)')) return;
    sense.status = await api('/api/semantic/disable', { method: 'POST' }).catch(() => sense.status);
    sense.on = false; store.set('searchSense', false); renderSenseBtn(); runSearch();
  }
});
let senseRefresh = null;
// The assistant finds more with the search by meaning. Offered in its panel, with what it costs (one
// download) ; never switched on by Cortex itself, and « Plus tard » is remembered.
function renderAiSense() {
  const st = sense.status;
  const box = $('#aiSense');
  const off = st && (!st.enabled || st.state === 'off');
  const busy = sense.fromAi && st && st.enabled && ['loading', 'indexing', 'error'].includes(st.state);
  const ready = !$('#aiCompose').classList.contains('hidden'); // the assistant is connected and can be asked
  const offer = off && ready && !store.get('senseLater', false);
  box.classList.toggle('hidden', !(offer || busy));
  if (offer) {
    box.innerHTML = `<b>Mieux retrouver tes notes</b>Avec la recherche par le sens, l'assistant trouve une note par son sujet, même écrite avec d'autres mots.
      <small>Un modèle (~${st.modelSizeMb} Mo) est téléchargé une seule fois depuis Hugging Face. Ensuite tout reste sur ton PC.</small>
      <span class="ai-sense-acts"><button class="btn-primary" id="aiSenseOn">Activer</button><button class="link-btn" id="aiSenseLater">Plus tard</button></span>`;
  } else if (busy && st.state === 'error') {
    box.innerHTML = `<b>La recherche par le sens n'a pas démarré</b>${esc(st.error || '')}<span class="ai-sense-acts"><button class="btn-primary" id="aiSenseOn">Réessayer</button></span>`;
  } else if (busy) {
    const d = st.download;
    const pct = st.state === 'indexing' ? (st.total ? Math.round((st.indexed / st.total) * 100) : 0) : d && d.total ? Math.round((d.loaded / d.total) * 100) : 15;
    const what = st.state === 'indexing' ? `Analyse de tes notes : ${st.indexed} / ${st.total}` : d ? `Téléchargement du modèle : ${Math.round(d.loaded / 1048576)} / ${Math.round(d.total / 1048576)} Mo` : 'Chargement du modèle…';
    box.innerHTML = `<b>${what}</b>Tu peux continuer à poser tes questions.<div class="sense-bar"><i style="width:${pct}%"></i></div>`;
  }
}
$('#aiSense').addEventListener('click', async (e) => {
  if (e.target.closest('#aiSenseLater')) { store.set('senseLater', true); renderAiSense(); return; }
  if (!e.target.closest('#aiSenseOn')) return;
  sense.fromAi = true;
  sense.status = await api('/api/semantic/enable', { method: 'POST' }).catch(() => sense.status);
  renderAiSense();
});
function onSemanticEvent(st) {
  sense.status = st;
  renderAiSense();
  if (!sense.on || $('#viewSearch').classList.contains('hidden')) return;
  // live progress (download / indexing), without hammering the search
  clearTimeout(senseRefresh);
  senseRefresh = setTimeout(() => { if (st.state !== 'ready' || !$('#search').value.trim()) runSearch(); }, 250);
}

async function runSearch() {
  const q = $('#search').value.trim();
  const box = $('#searchResults');
  renderSearchScope();
  renderSenseBtn();
  if (sense.on) return runSenseSearch(q, box);
  if (!q) { box.innerHTML = SEARCH_HELP; return; }
  const s = state.scope;
  const folder = s && s !== LOCAL ? '&folder=' + encodeURIComponent(s + '/') : '';
  let res = await api('/api/search?hits=1&limit=80&q=' + encodeURIComponent(q) + folder);
  if ($('#search').value.trim() !== q) return; // a newer search is on its way
  if (s === LOCAL) res = res.filter((r) => isLocalId(r.id));
  res = res.filter((r) => !r.id.startsWith('_templates/')).slice(0, 40);
  // highlight the matched terms (accent-insensitive) in the note name
  const hlName = (name, terms) => {
    const f = foldText(name);
    const ranges = [];
    for (const t of terms || []) for (let i = f.out.indexOf(t); i >= 0 && t; i = f.out.indexOf(t, i + t.length)) ranges.push([f.map[i], f.map[i + t.length]]);
    return markRanges(name, ranges);
  };
  const snip = (h) => h ? `<span class="r-snip">${markRanges(h.text, h.ranges)}</span>` : '';
  // only the note name; its location is a faint hint on the right (top folder) and the full path on hover
  const hint = (id) => {
    let parts = id.split('/').slice(0, -1);
    const base = s && s !== LOCAL ? s.split('/') : [];
    if (base.length && parts.slice(0, base.length).join('/') === s) {
      parts = parts.slice(base.length); // inside a space: show where in it, e.g. "clear · agents"
      return parts.slice(-2).join(' · ');
    }
    if (!parts.length) return '';
    const top = parts[0].startsWith('@') ? spaceName(parts[0]) : parts[0];
    return parts.length > 1 ? `${top} · ${parts[parts.length - 1]}` : top;
  };
  box.innerHTML = res.length
    ? res.map((r) => `<div class="result" data-id="${esc(r.id)}" title="${esc(r.id)}"><span class="r-title">${hlName(r.kind === 'mail' || r.kind === 'event' || r.kind === 'remote' || r.kind === 'drive' ? r.title : r.id.split('/').pop(), r.terms)}${r.kind === 'pdf' || r.kind === 'doc' ? `<span class="r-kind">${esc(r.id.split('.').pop().toUpperCase())}</span>` : r.kind === 'mail' ? '<span class="r-kind">MAIL</span>' : r.kind === 'event' ? '<span class="r-kind">AGENDA</span>' : r.kind === 'remote' ? '<span class="r-kind">AUTRE PC</span>' : r.kind === 'drive' ? '<span class="r-kind">DRIVE</span>' : ''}</span><span class="r-where">${esc(hint(r.id))}</span>${snip(r.hits?.[0])}</div>`).join('')
    : '<div class="empty">Aucun résultat<br><small>Astuce : vérifie le dossier sélectionné, ou retire un filtre.</small></div>';
}
const SEARCH_HELP = `<div class="search-help"><b>Chercher dans tes notes</b><br>
  Accents, majuscules et petites fautes de frappe sont ignorés.<br>
  <code data-ex='"reverse proxy"'>"phrase exacte"</code> <code data-ex="docker -kubernetes">-exclure</code> <code data-ex="#cours">#tag</code>
  <code data-ex="titre:tp">titre:mot</code> <code data-ex="dossier:Projets">dossier:nom</code> <code data-ex="type:pdf">type:pdf</code>
  <code data-ex="type:mail facture">type:mail</code> <code data-ex="type:agenda">type:agenda</code>
  <code data-ex="apres:2026-11-01">apres:2026-11-01</code> <code data-ex="avant:2026-06-30">avant:…</code></div>`;
// fold accents/case like the server, keeping a map back to the original characters
function foldText(s) {
  let out = '';
  const map = [];
  for (let i = 0; i < s.length; i++) { const f = s[i].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); for (let k = 0; k < f.length; k++) map.push(i); out += f; }
  map.push(s.length);
  return { out, map };
}
function markRanges(text, ranges) {
  const rs = [...(ranges || [])].sort((a, b) => a[0] - b[0]);
  let html = ''; let at = 0;
  for (const [a, b] of rs) { if (a < at) continue; html += esc(text.slice(at, a)) + '<mark>' + esc(text.slice(a, b)) + '</mark>'; at = b; }
  return html + esc(text.slice(at));
}
$('#searchResults').addEventListener('click', (e) => {
  const ex = e.target.closest('[data-ex]');
  if (ex) { $('#search').value = ex.dataset.ex; $('#search').focus(); runSearch(); }
});
function restoreSideTab() { /* kept for compatibility */ }

// ---------------- folder focus (scope) = the space / folder shown in the explorer ----------------
function setScope(path) {
  state.scope = path || '';
  store.set('scope', state.scope);
  renderTree();
  renderSearchScope();
  if ($('#search').value.trim()) runSearch();
  refreshGraph(true);
}
$('#tree').addEventListener('dblclick', (e) => {
  const file = e.target.closest('.file');
  if (file) return keepTab(file.dataset.id, { later: true }); // double-click: the tab is no longer a preview
  const row = e.target.closest('.folder > .row');
  if (row) setScope(row.parentElement.dataset.folder);
});
$('#searchResults').addEventListener('click', (e) => { const r = e.target.closest('.result'); if (r) openNote(r.dataset.id); });

// ---------------- open / save ----------------
// What is on screen is saved and its editors are closed. False when the user stays on it: a Word, Excel
// or PowerPoint document whose edits could not be written (the address goes back to it).
async function leaveCurrent(nextId = null) {
  rememberScroll();
  if (state.current?.dirty) await save();
  let stay = null;
  if (!await closeDocEditor()) stay = docState.id; // a Word document being left: its edits are saved first
  else if (window.OfficeEdit && OfficeEdit.current() !== nextId && !await OfficeEdit.leave()) stay = OfficeEdit.current(); // the same for an Excel / PowerPoint file in its editor
  if (stay == null) return true;
  const back = '#/' + encodeURI(stay);
  if (location.hash !== back) history.replaceState(null, '', back);
  return false;
}
let openSeq = 0;
// `pin`: the tab stays (a note just created, picked by name, double-clicked); otherwise it opens as a
// preview, replaced by the next one until it is edited or kept.
async function openNote(id, { push = true, pin = false } = {}) {
  const seq = ++openSeq;
  if (!await leaveCurrent(id)) return;
  let note;
  try { note = await api('/api/note?id=' + encodeURIComponent(id)); }
  catch {
    toast('Note introuvable : ' + id);
    if (seq === openSeq) dropTab(id); // a tab that leads nowhere goes away
    return;
  }
  if (seq !== openSeq) return; // another one was asked for meanwhile: the last click wins
  state.current = { id: note.id, saved: note.content, dirty: false, data: note };
  const item = note.kind === 'mail' || note.kind === 'event' || note.kind === 'remote' || note.kind === 'drive';
  Tabs.open(tabs, note.id, { pin, title: item ? note.title : '' });
  if (tabState.keep === note.id) Tabs.pin(tabs, note.id); // double-clicked while it was opening: it took the preview's place, and stays
  tabState.keep = null;
  if (push && location.hash !== '#/' + encodeURI(note.id)) history.pushState(null, '', '#/' + encodeURI(note.id));
  state.recent = [note.id, ...state.recent.filter((x) => x !== note.id)].slice(0, 20);
  if (state.scope && inScope(note.id, state.scope)) revealInTree(note.id);
  store.set('recent', state.recent);
  showView('note');
  showPdf(note);
  $('#editor').value = note.content;
  $('#title').value = item ? note.title : note.id.split('/').pop(); // a mail, an event, a Drive file: its own title, not the technical id
  const crumbParts = note.folder ? note.folder.split('/') : [];
  if (crumbParts[0]?.startsWith('@')) crumbParts[0] = spaceName(crumbParts[0]);
  $('#crumb').textContent = crumbParts.join(' / ');
  setSaveState('saved');
  renderPreview();
  restoreScroll(note.id); // back on a tab: where it was left ; a new one: the top
  renderTabs();
  renderSidePanels(note);
  renderTree();
  renderRecent();
  document.title = (item ? note.title : note.id.split('/').pop()) + ' — Cortex';
  aiState.useNote = true;
  renderAiCtx();
}
function setSaveState(s) {
  const el = $('#saveState');
  el.className = 'save-state ' + (s === 'dirty' ? 'dirty' : '');
  el.textContent = s === 'dirty' ? '●' : s === 'saving' ? '…' : '';
  el.title = s === 'dirty' ? 'Modifié, sauvegarde auto' : '';
}
let saveTimer;
async function save() {
  clearTimeout(saveTimer);
  const cur = state.current;
  if (!cur || !cur.dirty) return;
  keepTab(cur.id); // whatever changed it (typing, a ticked box, the toolbar): no longer a preview
  const content = $('#editor').value;
  setSaveState('saving');
  try {
    await api('/api/note', { method: 'PUT', body: { id: cur.id, content } });
    cur.saved = content;
    cur.dirty = $('#editor').value !== content;
    setSaveState(cur.dirty ? 'dirty' : 'saved');
  } catch (e) { setSaveState('dirty'); toastError(e, () => { if (state.current === cur) save(); }, 'Note pas encore enregistrée : '); }
}
let previewTimer;
$('#editor').addEventListener('input', () => {
  if (!state.current) return;
  state.current.dirty = true;
  keepTab(state.current.id); // edited: no longer a preview
  setSaveState('dirty');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 700);
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, 120);
  updateAutocomplete();
  updateWordCount();
});
window.addEventListener('beforeunload', (e) => {
  if (state.current?.dirty) { save(); e.preventDefault(); }
  if (docState.dirty || docState.saving) { flushDocSave(); e.preventDefault(); }
  if (window.OfficeEdit?.isDirty()) { OfficeEdit.save(); e.preventDefault(); }
});

async function refreshCurrentMeta() {
  if (!state.current) return;
  try {
    const note = await api('/api/note?id=' + encodeURIComponent(state.current.id));
    state.current.data = note;
    renderSidePanels(note);
  } catch { /* deleted */ }
}

// ---------------- version history ----------------
// bin: 'docx' | 'xlsx' | 'pptx' | 'pdf' for a Word, Excel or PowerPoint file or a PDF (versions of the file, no diff), null for a note
const histState = { id: null, versions: [], sel: null, mode: 'diff', content: '', bin: null, currentHash: null, view: null };
const fmtWhen = (ms) => {
  const d = new Date(ms);
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return "à l'instant";
  if (mins < 60) return `il y a ${mins} min`;
  const hm = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const day = (x) => new Date(x).toDateString();
  if (day(ms) === day(Date.now())) return `aujourd'hui ${hm}`;
  if (day(ms) === day(Date.now() - 864e5)) return `hier ${hm}`;
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) + ' ' + hm;
};
const HIST_WHY = { ai: 'modifiée par l\'IA', restore: 'avant restauration', links: 'avant renommage d\'un lien', external: 'modifiée hors de Cortex' };
// Word / Excel / PowerPoint / PDF: a version is a state of the file, labelled by what produced it
const HIST_WHY_FILE = { open: 'à l\'ouverture dans Cortex', edit: 'modifié dans Cortex', ai: 'modifié par Claude', external: 'modifié hors de Cortex', restore: 'restauré', export: 'exporté en PDF' };

// line diff (LCS); falls back to "too big" for very large notes
function lineDiff(a, b) {
  const A = a.split('\n'); const B = b.split('\n');
  let s = 0; while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0; while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const a2 = A.slice(s, A.length - e); const b2 = B.slice(s, B.length - e);
  if (a2.length * b2.length > 4e6) return null;
  const n = a2.length; const m = b2.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a2[i] === b2[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = A.slice(0, s).map((t) => ({ t, k: 'same' }));
  let i = 0; let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a2[i] === b2[j]) { out.push({ t: a2[i], k: 'same' }); i++; j++; }
    else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) { out.push({ t: b2[j], k: 'add' }); j++; }
    else { out.push({ t: a2[i], k: 'del' }); i++; }
  }
  return out.concat(A.slice(A.length - e).map((t) => ({ t, k: 'same' })));
}
function renderDiff(rows) {
  if (!rows) return '<div class="hist-empty">Note trop longue pour afficher les différences : regarde la version complète.</div>';
  if (!rows.some((r) => r.k !== 'same')) return '<div class="hist-empty">Identique à la version actuelle.</div>';
  const keep = new Set();
  rows.forEach((r, i) => { if (r.k !== 'same') for (let k = i - 3; k <= i + 3; k++) keep.add(k); });
  let html = ''; let skipped = 0;
  rows.forEach((r, i) => {
    if (!keep.has(i)) { skipped++; return; }
    if (skipped) { html += `<div class="ln gap">… ${skipped} ligne${skipped > 1 ? 's' : ''} identique${skipped > 1 ? 's' : ''}</div>`; skipped = 0; }
    html += `<div class="ln ${r.k}">${esc(r.t) || ' '}</div>`;
  });
  if (skipped) html += `<div class="ln gap">… ${skipped} ligne${skipped > 1 ? 's' : ''} identique${skipped > 1 ? 's' : ''}</div>`;
  return html;
}
async function openHistory() {
  const cur = state.current;
  if (!cur) return;
  const d = cur.data || {};
  const bin = d.kind === 'pdf' ? 'pdf' : d.kind === 'doc' && ['docx', 'xlsx', 'pptx'].includes(d.docType) ? d.docType : null;
  if (d.kind === 'doc' && !bin) return; // LibreOffice, text...: no versions kept
  if (cur.dirty) await save();
  if (bin === 'docx') await flushDocSave(); // the edits in the editor become the current version
  const r = await api('/api/history?id=' + encodeURIComponent(cur.id)).catch(() => ({ versions: [] }));
  closeHistView();
  const versions = (r.versions || []).filter((v) => !bin || v.ext !== 'md');
  Object.assign(histState, { id: cur.id, versions, sel: null, content: '', bin, currentHash: r.currentHash || null });
  $('#histTitle').textContent = cur.id.split('/').pop();
  $('#histMode').classList.toggle('hidden', !!bin);
  $('#histPreview').classList.toggle('bin', !!bin);
  $('#histModal').classList.remove('hidden');
  renderHistList();
  // a file: its current state is in the list, so show the newest older one
  const first = bin ? versions.find((v) => !isCurrentVersion(v)) || versions[0] : versions[0];
  if (first) selectVersion(first.ts);
  else {
    const changes = {
      pdf: 'export, restauration ou modification hors de Cortex',
      docx: 'enregistrement (au plus une version toutes les 10 minutes pendant que tu écris), Claude, Word ou une restauration',
      xlsx: 'Claude, Excel ou une restauration',
      pptx: 'Claude, PowerPoint ou une restauration',
    }[bin];
    $('#histPreview').innerHTML = bin
      ? `<div class="hist-empty">Pas encore d'ancienne version.<br>Cortex garde une copie de ce ${bin === 'pdf' ? 'PDF' : 'document'} dès qu'il l'ouvre, puis à chaque changement : ${changes}.</div>`
      : '<div class="hist-empty">Pas encore d\'ancienne version.<br>Cortex garde automatiquement la version précédente d\'une note quand tu la modifies (au plus une toutes les 10 minutes pendant que tu écris), quand l\'assistant la modifie ou quand elle change hors de Cortex.</div>';
    $('#histRestore').disabled = true;
    $('#histLegend').textContent = '';
  }
}
const isCurrentVersion = (v) => !!(histState.currentHash && v.hash === histState.currentHash);
function renderHistList() {
  const item = (v, why, extra = '') => `<button class="hist-item${v.ts === histState.sel ? ' active' : ''}" data-ts="${esc(v.ts)}">
    ${esc(fmtWhen(v.time || v.created))}${extra}<small>${why ? `<span class="why">${esc(why)}</span> · ` : ''}${fmtSize(v.size)}</small></button>`;
  let html;
  if (histState.bin) { // a file: every kept state of the file, the one on the disk marked
    html = histState.versions.length ? '<div class="hist-group">Versions</div>' : '';
    html += histState.versions.map((v) => item(v, HIST_WHY_FILE[v.reason], isCurrentVersion(v) ? '<span class="hist-cur">version actuelle</span>' : '')).join('');
  } else {
    html = '<div class="hist-group">Actuelle</div><button class="hist-item" disabled>Version actuelle<small>en cours d\'édition</small></button>';
    if (histState.versions.length) html += '<div class="hist-group">Versions précédentes</div>';
    html += histState.versions.map((v) => item(v, HIST_WHY[v.reason])).join('');
  }
  $('#histList').innerHTML = html;
}
async function selectVersion(ts) {
  histState.sel = ts;
  renderHistList();
  if (histState.bin) return showFileVersion(ts);
  $('#histRestore').disabled = false;
  try { histState.content = (await api(`/api/history/version?id=${encodeURIComponent(histState.id)}&ts=${encodeURIComponent(ts)}`)).content; }
  catch (e) { $('#histPreview').innerHTML = `<div class="hist-empty">${esc(e.message)}</div>`; return; }
  renderHistPreview();
}
// a version of a Word document (the editor, read-only), of a PDF (the PDF viewer),
// of an Excel / PowerPoint file (its preview, converted on this PC)
async function showFileVersion(ts) {
  const v = histState.versions.find((x) => x.ts === ts);
  const current = v && isCurrentVersion(v);
  $('#histRestore').disabled = !!current;
  $('#histLegend').textContent = current ? 'C\'est la version actuelle du fichier' : 'Aperçu de cette version (lecture seule)';
  closeHistView();
  const url = `/api/history/file?id=${encodeURIComponent(histState.id)}&ts=${encodeURIComponent(ts)}`;
  const box = $('#histPreview');
  if (histState.bin === 'pdf') { box.innerHTML = `<iframe class="hist-file" title="Version du PDF" src="${esc(url)}#view=FitH"></iframe>`; return; }
  if (PREVIEW_TYPES.includes(histState.bin)) return showPreviewVersion(ts, current);
  box.innerHTML = '<div class="hist-empty">Chargement de la version…</div>';
  try {
    const [lib, res] = await Promise.all([loadDocxEditor(), fetch(url, { cache: 'no-store' })]);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const bytes = await res.arrayBuffer();
    if (histState.sel !== ts || $('#histModal').classList.contains('hidden')) return; // another version was chosen meanwhile
    closeHistView();
    box.innerHTML = '<div class="hist-file"></div>';
    histState.view = lib.mount(box.firstChild, bytes, { readOnly: true, title: histState.id.split('/').pop(), colorMode: DOCX_THEME });
  } catch (e) { if (histState.sel === ts) box.innerHTML = `<div class="hist-empty">${esc(e.message)}</div>`; }
}
// the PDF is made first (a 501 or a 409 is JSON), then shown from the server's cache; restoring works without it
async function showPreviewVersion(ts, current) {
  const box = $('#histPreview');
  box.innerHTML = '<div class="hist-empty">Préparation de l\'aperçu de cette version… (quelques secondes)</div>';
  const url = previewUrl(histState.id, 'ts=' + encodeURIComponent(ts));
  let res = null;
  let data = {};
  try {
    res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) data = await res.json().catch(() => ({}));
  } catch (e) { data = { error: e.message }; }
  const stale = histState.sel !== ts || $('#histModal').classList.contains('hidden'); // another version was chosen meanwhile
  if (res?.ok) res.body?.cancel().catch(() => {});
  if (stale) return;
  if (res?.ok) { box.innerHTML = `<iframe class="hist-file" title="Version du document" src="${esc(url)}#view=FitH"></iframe>`; return; }
  const why = data.error || (res ? res.statusText : '') || 'erreur inconnue';
  box.innerHTML = `<div class="hist-empty">Pas d'aperçu pour cette version.<br>${esc(why)}${current ? '' : '<br>Tu peux quand même la restaurer.'}</div>`;
}
function closeHistView() {
  if (!histState.view) return;
  try { histState.view.destroy(); } catch { /* already gone */ }
  histState.view = null;
}
function closeHistory() {
  $('#histModal').classList.add('hidden');
  closeHistView();
}
function renderHistPreview() {
  $$('#histMode [data-hm]').forEach((b) => b.classList.toggle('active', b.dataset.hm === histState.mode));
  if (histState.mode === 'full') {
    $('#histLegend').textContent = 'Contenu de cette version';
    $('#histPreview').innerHTML = `<div class="ln">${esc(histState.content)}</div>`;
  } else {
    $('#histLegend').innerHTML = 'Comparé à maintenant : <span class="del">− retiré depuis</span> · <span class="add">+ ajouté depuis</span>';
    $('#histPreview').innerHTML = renderDiff(lineDiff(histState.content, $('#editor').value));
  }
}
$('#histList').addEventListener('click', (e) => { const b = e.target.closest('[data-ts]'); if (b) selectVersion(b.dataset.ts); });
$('#histMode').addEventListener('click', (e) => { const b = e.target.closest('[data-hm]'); if (b) { histState.mode = b.dataset.hm; renderHistPreview(); } });
$('#histRestore').addEventListener('click', async () => {
  if (!histState.sel || histState.id !== state.current?.id) return;
  if (histState.bin === 'docx' && docState.id === histState.id) { // the state being replaced is kept with its last edits
    await flushDocSave();
    if (docState.dirty || docState.conflict) { toast('Restauration annulée : le document n\'a pas pu être enregistré' + (docState.lastError ? ' (' + docState.lastError + ')' : ''), 4000); return; }
  }
  try { await api('/api/history/restore', { method: 'POST', body: { id: histState.id, ts: histState.sel } }); }
  catch (e) { toast('Restauration impossible : ' + e.message, 4000); return; }
  closeHistory();
  await openNote(histState.id, { push: false });
  toast('Version restaurée (la version remplacée reste dans l\'historique)', 3200);
});
$('#histModal').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeHistory(); });
$('#histModal').addEventListener('click', (e) => { if (e.target.id === 'histModal' || e.target.closest('[data-close]')) closeHistory(); });
$('#btnHistory').addEventListener('click', openHistory);
$('#docHistory').addEventListener('click', openHistory);
$('#pdfHistory').addEventListener('click', openHistory);
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'h' && state.current) { e.preventDefault(); openHistory(); }
});

// ---------------- markdown rendering ----------------
marked.setOptions({ gfm: true, breaks: false });
function splitFrontmatter(src) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { fm: null, body: src };
  const fm = [];
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w\-. ]+):\s*(.*)$/);
    if (kv) fm.push([kv[1], kv[2]]);
    else if (/^\s*-\s+/.test(line) && fm.length) fm[fm.length - 1][1] += (fm[fm.length - 1][1] ? ', ' : '') + line.replace(/^\s*-\s+/, '');
  }
  return { fm, body: src.slice(m[0].length) };
}
function preprocess(body) {
  // protect code from wikilink / tag substitution
  const stash = [];
  const keep = (s) => { stash.push(s); return `\u0000${stash.length - 1}\u0000`; };
  let out = body.replace(/(```|~~~)[\s\S]*?\1/g, keep).replace(/`[^`\n]+`/g, keep);
  out = out.replace(/(!?)\[\[([^\]|#\n]+)(#[^\]|\n]*)?(\|[^\]\n]*)?\]\]/g, (_, bang, target, anchor, alias) => {
    target = target.trim();
    if (bang) {
      if (IMG_EXT.test(target)) {
        // resolved later against the note's real folder (fixLocalRefs), Obsidian-style names included
        const width = alias ? alias.slice(1).trim() : '';
        return `<img data-local="${esc(target)}" alt="${esc(target)}"${/^\d+$/.test(width) ? ` width="${width}"` : ''}>`;
      }
      const id = resolve(target);
      return id ? `\n\n<div class="embed" data-embed="${esc(id)}">Chargement…</div>\n\n` : `<a class="wikilink unresolved" data-target="${esc(target)}">${esc(target)}</a>`;
    }
    const id = resolve(target);
    const label = alias ? alias.slice(1).trim() : target + (anchor || '');
    return `<a class="wikilink${id ? '' : ' unresolved'}" data-target="${esc(id || target)}" data-anchor="${esc((anchor || '').slice(1))}">${esc(label)}</a>`;
  });
  out = out.replace(/(^|[\s(])#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu, (_, pre, tag) => `${pre}<a class="tag" data-tag="${esc(tag.toLowerCase())}">#${esc(tag)}</a>`);
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[i]);
}
const CALLOUT_ICONS = { note: 'ℹ', info: 'ℹ', tip: '💡', success: '✓', warning: '⚠', question: '?', danger: '⛔', bug: '🐞', example: '▸', quote: '❝', critical: '●', high: '●', medium: '●', low: '●' };
function renderMarkdown(src) {
  const { fm, body } = splitFrontmatter(src);
  let html = marked.parse(preprocess(body));
  html = DOMPurify.sanitize(html, { ADD_ATTR: ['data-target', 'data-tag', 'data-embed', 'data-anchor', 'data-local'] });
  const tpl = document.createElement('div');
  tpl.innerHTML = html;
  // callouts: > [!type] Title
  for (const bq of tpl.querySelectorAll('blockquote')) {
    const p = bq.querySelector('p');
    const m = p && p.innerHTML.match(/^\[!(\w+)\]([+-]?)\s*([^\n<]*)(?:\n|<br>)?/);
    if (!m) continue;
    const type = m[1].toLowerCase();
    p.innerHTML = p.innerHTML.slice(m[0].length);
    if (!p.innerHTML.trim()) p.remove();
    const div = document.createElement('div');
    div.className = 'callout callout-' + type;
    const title = m[3].trim() || type.charAt(0).toUpperCase() + type.slice(1);
    div.innerHTML = `<div class="callout-title"><span>${CALLOUT_ICONS[type] || '▸'}</span>${esc(title)}</div>`;
    while (bq.firstChild) div.appendChild(bq.firstChild);
    bq.replaceWith(div);
  }
  tpl.querySelectorAll('input[type=checkbox]').forEach((cb, i) => { cb.removeAttribute('disabled'); cb.dataset.task = i; });
  tpl.querySelectorAll('pre').forEach((pre) => pre.insertAdjacentHTML('beforeend', '<button class="btn copy">copier</button>'));
  tpl.querySelectorAll('a[href]').forEach((a) => { if (/^https?:/i.test(a.getAttribute('href'))) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } });
  tpl.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => { h.id = 'h-' + slug(h.textContent); });
  let props = '';
  if (fm && fm.length) props = `<table class="props-table">${fm.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v.replace(/^\[|\]$/g, ''))}</td></tr>`).join('')}</table>`;
  return props + tpl.innerHTML;
}
const slug = (s) => s.toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

// Images and local links in a note point to files next to THAT note (its real folder on disk),
// which for mounted sources is not the vault: route them through the server's resolver.
const isExternal = (u) => /^(https?:|data:|blob:|mailto:|#|\/api\/|\/file\/|\/vendor\/)/i.test(u);
function localFileUrl(fromId, src, extra = '') {
  return `/api/file?from=${encodeURIComponent(fromId)}&src=${encodeURIComponent(src)}${extra}`;
}
function fixLocalRefs(root, fromId) {
  root.querySelectorAll('img').forEach((img) => {
    const src = img.dataset.local || img.getAttribute('src') || '';
    if (!src || isExternal(src)) return;
    img.setAttribute('src', localFileUrl(fromId, src));
    img.loading = 'lazy';
    img.onerror = () => { img.replaceWith(Object.assign(document.createElement('span'), { className: 'img-missing', textContent: 'Image introuvable : ' + src })); };
  });
  root.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href');
    if (!href || isExternal(href) || /^[a-z]+:/i.test(href)) return;
    a.dataset.localHref = href; // handled on click: open the note/PDF inside Cortex
    a.dataset.from = fromId;
    a.setAttribute('href', '#');
  });
}

function renderPreview() {
  if (!state.current) return;
  const el = $('#preview');
  el.innerHTML = renderMarkdown($('#editor').value);
  fixLocalRefs(el, state.current.id);
  fillEmbeds(el);
  renderOutline();
  updateWordCount();
}
// transclusions ![[note]] (one level deep)
function fillEmbeds(el) {
  el.querySelectorAll('.embed[data-embed]').forEach(async (box) => {
    try {
      const n = await api('/api/note?id=' + encodeURIComponent(box.dataset.embed));
      if (n.kind === 'pdf') {
        box.innerHTML = `<div class="embed-title" data-target="${esc(n.id)}">↳ ${esc(n.id.split('/').pop())}</div><iframe class="pdf-embed" src="${esc(n.fileUrl)}#view=FitH"></iframe>`;
        return;
      }
      const inner = splitFrontmatter(n.content).body.replace(/!\[\[[^\]]+\]\]/g, '');
      box.innerHTML = `<div class="embed-title" data-target="${esc(n.id)}">↳ ${esc(n.id)}</div>` + DOMPurify.sanitize(marked.parse(preprocess(inner)), { ADD_ATTR: ['data-target', 'data-tag', 'data-local'] });
      fixLocalRefs(box, n.id);
    } catch { box.textContent = 'Note introuvable'; }
  });
}
$('#preview').addEventListener('click', async (e) => {
  const wl = e.target.closest('.wikilink, .embed-title');
  if (wl) {
    e.preventDefault();
    const target = wl.dataset.target;
    const id = state.byId.has(target) ? target : resolve(target);
    if (id && (e.ctrlKey || e.metaKey)) openSide(id); // Ctrl+click: beside this note
    else if (id) openNote(id);
    else if (confirm(`Créer la note « ${target} » ?`)) createNote(target);
    return;
  }
  const local = e.target.closest('a[data-local-href]');
  if (local) {
    e.preventDefault();
    const href = decodeURIComponent(local.dataset.localHref.split('#')[0]);
    // a link to another note (.md) or an indexed PDF opens inside Cortex; other files open in a new view
    const asNote = resolve(href.replace(/^\.?\//, '')) || resolve(href.split('/').pop());
    if (asNote && !/\.(png|jpe?g|gif|webp|svg)$/i.test(href)) return openNote(asNote);
    try {
      const r = await api(localFileUrl(local.dataset.from, href, '&as=id'));
      if (r.indexed) return openNote(r.id);
      window.open(localFileUrl(local.dataset.from, href), '_blank', 'noopener');
    } catch { toast('Fichier introuvable : ' + href); }
    return;
  }
  const tag = e.target.closest('.tag');
  if (tag) return searchFor('#' + tag.dataset.tag);
  const cb = e.target.closest('input[data-task]');
  if (cb) return toggleTask(Number(cb.dataset.task));
  const copy = e.target.closest('.copy');
  if (copy) {
    navigator.clipboard.writeText(copy.parentElement.querySelector('code')?.textContent || '');
    copy.textContent = 'copié ✓';
    setTimeout(() => (copy.textContent = 'copier'), 1200);
  }
});
function toggleTask(index) {
  const ed = $('#editor');
  let i = -1;
  let inCode = false;
  const lines = ed.value.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    if (inCode) return line;
    const m = line.match(/^(\s*[-*+]\s+\[)([ xX])(\].*)$/);
    if (m && ++i === index) return m[1] + (m[2] === ' ' ? 'x' : ' ') + m[3];
    return line;
  });
  ed.value = lines.join('\n');
  ed.dispatchEvent(new Event('input'));
}

// ---------------- side panels ----------------
function renderSidePanels(note) {
  const bl = note.backlinks || [];
  $('#blCount').textContent = bl.length;
  $('#backlinks').innerHTML = bl.length ? bl.map((b) => `<div class="item" data-id="${esc(b.id)}">${esc(b.id.split('/').pop())}${b.context.map((c) => `<div class="bl-ctx">${esc(c)}</div>`).join('')}</div>`).join('') : '<div class="none">Aucune note ne pointe ici</div>';
  const seen = new Set();
  const ol = (note.outgoing || []).filter((l) => { const k = l.id || 'ghost:' + l.target; if (seen.has(k)) return false; seen.add(k); return true; });
  $('#olCount').textContent = ol.length;
  $('#outlinks').innerHTML = ol.length ? ol.map((l) => l.id
    ? `<div class="item" data-id="${esc(l.id)}">${esc(l.id.split('/').pop())}</div>`
    : `<div class="item ghost" data-create="${esc(l.target)}" title="Cliquer pour créer">${esc(l.target)} (à créer)</div>`).join('') : '<div class="none">Aucun lien</div>';
  const fm = note.frontmatter || {};
  const rows = Object.entries(fm);
  $('#props').innerHTML = rows.length || note.tags.length ? `<table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(Array.isArray(v) ? v.join(', ') : v)}</td></tr>`).join('')}
    <tr><td>tags</td><td>${note.tags.map((t) => `<span class="tag" data-tag="${esc(t)}">#${esc(t)}</span>`).join(' ')}</td></tr>
    <tr><td>mots</td><td>${note.words}</td></tr></table>` : '<div class="none">Pas de frontmatter</div>';
  renderLocalGraph();
}
for (const sel of ['#backlinks', '#outlinks']) {
  $(sel).addEventListener('click', (e) => {
    const it = e.target.closest('.item');
    if (!it) return;
    if (it.dataset.id) openNote(it.dataset.id);
    else if (it.dataset.create) createNote(it.dataset.create);
  });
}
$('#props').addEventListener('click', (e) => { const t = e.target.closest('[data-tag]'); if (t) searchFor('#' + t.dataset.tag); });

function renderOutline() {
  const lines = $('#editor').value.split('\n');
  const out = [];
  let inCode = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    const m = !inCode && line.match(/^(#{1,6})\s+(.+)$/);
    if (m) out.push({ level: m[1].length, text: m[2], line: i });
  });
  $('#outline').innerHTML = out.length ? out.map((h) => `<div data-line="${h.line}" data-slug="${esc(slug(h.text))}" style="padding-left:${(h.level - 1) * 12 + 6}px">${esc(h.text)}</div>`).join('') : '<div class="none">Aucun titre</div>';
}
$('#outline').addEventListener('click', (e) => {
  const d = e.target.closest('[data-line]');
  if (!d) return;
  if (state.mode !== 'edit') {
    const h = $('#preview').querySelector('#h-' + CSS.escape(d.dataset.slug));
    if (h) h.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  if (state.mode !== 'read') gotoLine(Number(d.dataset.line));
});
function gotoLine(line) {
  const ed = $('#editor');
  const pos = ed.value.split('\n').slice(0, line).join('\n').length + (line ? 1 : 0);
  ed.focus();
  ed.setSelectionRange(pos, pos);
  const { top } = caretCoords(ed, pos);
  ed.scrollTop = top - 60;
}
function updateWordCount() {
  const txt = $('#editor').value;
  const words = splitFrontmatter(txt).body.split(/\s+/).filter(Boolean).length;
  $('#sbWords').textContent = state.current ? `${words} mots` : '';
}

// ---------------- brain: starfield graph ----------------
// Notes are stars, links are constellation lines, the background is a twinkling sky.
const STAR_TINTS = ['#c9c3ff', '#9fd4ff', '#ffd6a5', '#b9f5e1', '#ffc2d6', '#e3d9ff', '#a8c5ff', '#fff1b8', '#c2f0ff', '#ffcfb0'];
const hashColor = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return STAR_TINTS[h % STAR_TINTS.length]; };
const hexA = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const sourceKey = (n) => (n.id.startsWith('Hubs/') ? n.id.split('/')[1] || 'Hubs' : n.id.startsWith('Thèmes/') ? 'Thèmes' : (n.folder || '').split('/')[0]);

function starColor(n) {
  if (n.type === 'ghost') return '#56565f';
  if (n.type === 'tag') return '#8fd8c0';
  if (n.id.startsWith('Thèmes/')) return '#ffffff';
  if (n.kind === 'pdf') return '#ffb38a'; // PDFs: warm stars
  if (n.kind === 'doc') return '#9cc8ff'; // documents: cool blue stars
  const key = sourceKey(n);
  return key ? hashColor(key) : '#e8e8ea';
}

const glowCache = new Map();
function glowSprite(color) {
  if (glowCache.has(color)) return glowCache.get(color);
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, hexA(color, 1));
  gr.addColorStop(0.1, hexA(color, 0.9));
  gr.addColorStop(0.28, hexA(color, 0.28));
  gr.addColorStop(0.6, hexA(color, 0.06));
  gr.addColorStop(1, hexA(color, 0));
  x.fillStyle = gr;
  x.fillRect(0, 0, s, s);
  glowCache.set(color, c);
  return c;
}

function makeSky(count) {
  return Array.from({ length: count }, () => ({
    x: Math.random(), y: Math.random(),
    r: Math.random() < 0.06 ? 1.3 + Math.random() * 0.8 : 0.25 + Math.random() * 0.8,
    a: 0.15 + Math.random() * 0.6, ph: Math.random() * Math.PI * 2, sp: 0.4 + Math.random() * 1.6,
    depth: 0.05 + Math.random() * 0.25,
  }));
}

function drawSky(g, ctx, sky, t, nebula) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const dpr = window.devicePixelRatio || 1;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  if (nebula) {
    const neb = (cx, cy, rad, col) => {
      const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      gr.addColorStop(0, col);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, w, h);
    };
    const m = Math.max(w, h);
    neb(w * 0.22, h * 0.28, m * 0.5, 'rgba(76,52,150,0.12)');
    neb(w * 0.82, h * 0.78, m * 0.45, 'rgba(28,78,150,0.10)');
    neb(w * 0.6, h * 0.15, m * 0.3, 'rgba(150,60,120,0.05)');
  }
  const c = g._center || { x: 0, y: 0 };
  ctx.fillStyle = '#fff';
  for (const s of sky) {
    const px = (((s.x * w - c.x * s.depth * dpr) % w) + w) % w;
    const py = (((s.y * h - c.y * s.depth * dpr) % h) + h) % h;
    ctx.globalAlpha = s.a * (0.6 + 0.4 * Math.sin(t * 0.001 * s.sp + s.ph));
    ctx.beginPath();
    ctx.arc(px, py, s.r * dpr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function makeGraph(el, { onClick, small = false, getHighlightCenter = () => null }) {
  const g = new ForceGraph(el);
  const sky = makeSky(small ? 70 : 420);
  let hover = null;
  let neighbors = new Set();
  let linksOn = new Set();
  let now = 0;
  const computeHighlight = (node) => {
    neighbors = new Set();
    linksOn = new Set();
    if (!node) return;
    neighbors.add(node.id);
    for (const l of g.graphData().links) {
      const s = l.source.id ?? l.source;
      const t = l.target.id ?? l.target;
      if (s === node.id || t === node.id) { neighbors.add(s); neighbors.add(t); linksOn.add(l); }
    }
  };
  g.backgroundColor('rgba(0,0,0,0)')
    .autoPauseRedraw(false) // keep the sky twinkling
    .nodeId('id')
    .nodeLabel((n) => `${esc(n.title)}${n.type === 'note' ? ` <span style="opacity:.5">· ${n.degree}</span>` : ''}`)
    .linkColor((l) => (hover ? (linksOn.has(l) ? 'rgba(220,215,255,0.65)' : 'rgba(160,170,255,0.025)') : l.kind === 'tag' ? 'rgba(143,216,192,0.10)' : 'rgba(170,180,255,0.085)'))
    .linkWidth((l) => (linksOn.has(l) ? 1.1 : 0.5))
    .linkDirectionalParticles((l) => (linksOn.has(l) ? 2 : 0))
    .linkDirectionalParticleWidth(1.6)
    .linkDirectionalParticleColor(() => '#ffffff')
    .linkDirectionalParticleSpeed(0.006)
    .cooldownTicks(small ? 80 : 140)
    .minZoom(0.15)
    .maxZoom(small ? 3 : 6)
    .onRenderFramePre((ctx) => { now = performance.now(); g._center = g.centerAt(); drawSky(g, ctx, sky, now, !small); })
    .onEngineStop(() => { if (g._fitPending) { g._fitPending = false; g.zoomToFit(500, small ? 20 : 80); } })
    .onNodeHover((n) => { hover = n; computeHighlight(n); el.style.cursor = n ? 'pointer' : 'grab'; })
    .onNodeClick((n) => onClick(n))
    .nodeCanvasObject((n, ctx, scale) => {
      const deg = n.degree || 0;
      if (n._ph === undefined) n._ph = Math.random() * Math.PI * 2;
      const core = n.type === 'ghost' ? 1 : 1.2 + Math.sqrt(deg) * 0.55;
      const dim = (hover && !neighbors.has(n.id)) || (g._filter && !n._match);
      const twinkle = 0.82 + 0.18 * Math.sin(now * 0.0018 + n._ph);
      ctx.globalAlpha = (dim ? 0.1 : 1) * twinkle;
      const color = starColor(n);
      const glow = core * (n.type === 'ghost' ? 3 : 5.5 + Math.min(deg, 60) * 0.06) * (hover === n ? 1.6 : 1);
      ctx.drawImage(glowSprite(color), n.x - glow, n.y - glow, glow * 2, glow * 2);
      ctx.fillStyle = n.type === 'ghost' ? '#77777f' : '#ffffff';
      ctx.beginPath();
      ctx.arc(n.x, n.y, core * 0.5, 0, Math.PI * 2);
      ctx.fill();
      if (n.id === getHighlightCenter() || n.id === state.current?.id) {
        ctx.globalAlpha = 0.7;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.8 / scale;
        ctx.beginPath();
        ctx.arc(n.x, n.y, core * 2.6, 0, Math.PI * 2);
        ctx.stroke();
      }
      const showLabel = (small && deg > 0) || scale > 2.4 || hover === n || (hover && neighbors.has(n.id)) || deg >= (g._labelDegree || 8) || (g._filter && n._match);
      if (showLabel && !dim) {
        ctx.globalAlpha = hover && hover !== n && !neighbors.has(n.id) ? 0.15 : hover === n ? 1 : 0.7;
        ctx.font = `${(small ? 9.5 : 11) / scale}px Inter, Segoe UI, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#e6e6ee';
        const t = n.title.length > 34 ? n.title.slice(0, 32) + '…' : n.title;
        ctx.fillText(t, n.x, n.y + core * 1.6 + 2 / scale);
      }
      ctx.globalAlpha = 1;
    })
    .nodePointerAreaPaint((n, color, ctx) => {
      const r = Math.max(3.5, 1.2 + Math.sqrt(n.degree || 0) * 0.55) * 2.2;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      ctx.fill();
    });
  g.d3Force('charge').strength(small ? -35 : -48).distanceMax(small ? 200 : 420);
  g.d3Force('link').distance(small ? 26 : 34);
  el.style.cursor = 'grab';
  return g;
}

let webglSupport;
function webglOk() {
  if (webglSupport === undefined) {
    try { const c = document.createElement('canvas'); webglSupport = Boolean(c.getContext('webgl2') || c.getContext('webgl')); } catch { webglSupport = false; }
  }
  return webglSupport;
}
const use3d = () => $('#g3d').checked && Boolean(window.Brain3D) && webglOk();
const sourceLabel = (k) => (!k ? 'Mes notes' : k.startsWith('@') ? spaceName(k) : k);

async function openGraph() { // the map is a tab like the others (never a preview)
  rememberScroll();
  Tabs.open(tabs, Tabs.GRAPH, { pin: true });
  showView('graph');
  renderTabs();
  document.title = 'Carte — Cortex';
  await refreshGraph(true);
}

function ensure2d() {
  const el = $('#graphCanvas');
  if (!state.graph) {
    state.graph = makeGraph(el, {
      onClick: (n) => {
        if (n.type === 'note') openNote(n.id);
        else if (n.type === 'tag') searchFor(n.title);
        else if (n.type === 'ghost' && confirm(`Créer la note « ${n.title} » ?`)) createNote(n.title);
      },
    });
    new ResizeObserver(() => state.graph.width(el.clientWidth).height(el.clientHeight)).observe(el);
  }
  state.graph.resumeAnimation?.();
  state.graph.width(el.clientWidth).height(el.clientHeight);
  return state.graph;
}

// ---------- note panel of the selected star: read and navigate without leaving the brain ----------
let brainNoteSeq = 0;
async function brainNote(n) {
  const box = $('#brainNote');
  state.brainSel = n ? n.id : null;
  if (!n) { box.classList.add('hidden'); return; }
  const seq = ++brainNoteSeq;
  box.classList.remove('hidden');
  const parts = (n.folder || '').split('/').filter(Boolean);
  if (parts[0]?.startsWith('@')) parts[0] = spaceName(parts[0]);
  $('.bn-src', box).textContent = parts.join(' / ') || (n.type === 'tag' ? 'tag' : n.type === 'ghost' ? 'note pas encore créée' : 'Mes notes');
  $('.bn-title', box).textContent = n.type === 'note' ? n.id.split('/').pop().replace(/\.pdf$/i, '') : n.title;
  const body = $('.bn-body', box);
  const links = $('.bn-links', box);
  const isNote = n.type === 'note';
  $('.bn-open', box).textContent = isNote ? 'Ouvrir la note' : n.type === 'tag' ? 'Chercher ce tag' : 'Créer la note';
  $('.bn-open', box).onclick = () => { if (isNote) openNote(n.id); else if (n.type === 'tag') searchFor(n.title); else createNote(n.title); };
  $('.bn-ask', box).classList.toggle('hidden', !isNote);
  $('.bn-ask', box).onclick = async () => { await openNote(n.id); setPanel(true); setRightTab('ai'); };
  if (!isNote) { links.innerHTML = ''; body.innerHTML = `<div class="bn-empty">${n.type === 'tag' ? 'Les notes qui portent ce tag sont reliées à cette étoile.' : 'Cette note est citée mais n\'existe pas encore.'}</div>`; return; }
  body.innerHTML = '<div class="bn-empty">Chargement…</div>';
  links.innerHTML = '';
  let note;
  try { note = await api('/api/note?id=' + encodeURIComponent(n.id)); } catch { body.innerHTML = '<div class="bn-empty">Note introuvable.</div>'; return; }
  if (seq !== brainNoteSeq) return; // another star was selected meanwhile
  const chip = (id, dir) => `<span class="lk ${dir}" data-id="${esc(id)}" title="${esc(prettyPath(id))}">${esc(id.split('/').pop().replace(/\.pdf$/i, ''))}</span>`;
  const outs = [...new Set((note.outgoing || []).map((l) => l.id).filter(Boolean))];
  const ins = (note.backlinks || []).map((b) => b.id);
  links.innerHTML = [...ins.slice(0, 20).map((id) => chip(id, 'in')), ...outs.slice(0, 20).map((id) => chip(id, 'out'))].join('');
  if (note.kind === 'pdf') {
    body.innerHTML = `<iframe src="${esc(note.fileUrl)}#view=FitH&toolbar=0" title="PDF"></iframe>`;
  } else if (note.kind === 'doc') {
    body.innerHTML = docHtml(note);
  } else {
    body.innerHTML = renderMarkdown(note.content || '') || '<div class="bn-empty">Note vide.</div>';
    fixLocalRefs(body, note.id);
  }
  body.scrollTop = 0;
}
// links inside the panel fly to the linked star (or open the note if it's not in the brain)
function brainGoTo(id) {
  if (state.graph3d && state.graph3d.select(id, { fly: true })) return;
  openNote(id); // in its own tab: the map stays open beside it
}
$('#brainNote').addEventListener('click', (e) => {
  if (e.target.closest('.bn-close')) { state.graph3d?.select(null); return; }
  const lk = e.target.closest('.lk[data-id]');
  if (lk) { brainGoTo(lk.dataset.id); return; }
  const wl = e.target.closest('.wikilink');
  if (wl) {
    e.preventDefault();
    const id = state.byId.has(wl.dataset.target) ? wl.dataset.target : resolve(wl.dataset.target);
    if (id) brainGoTo(id);
    return;
  }
  const tag = e.target.closest('.tag');
  if (tag) searchFor('#' + tag.dataset.tag);
});

// "✦" in a note's header: show that note in the brain
$('#btnBrain').addEventListener('click', async () => {
  const id = state.current?.id;
  if (!id) return;
  if (!inScope(id, state.scope)) { state.scope = ''; store.set('scope', ''); renderTree(); } // make sure the note is in the brain view
  state.pendingBrainId = id;
  await openGraph();
});

function ensure3d() {
  const el = $('#graph3d');
  if (!state.graph3d) {
    state.graph3d = window.Brain3D.create(el, {
      colorOf: (n) => starColor(n),
      onOpen: (n) => {
        if (n.type === 'note') openNote(n.id);
        else if (n.type === 'tag') searchFor(n.title);
        else if (n.type === 'ghost' && confirm(`Créer la note « ${n.title} » ?`)) createNote(n.title);
      },
      onSelect: (n) => brainNote(n),
    });
    new ResizeObserver(() => state.graph3d.resize(el.clientWidth, el.clientHeight)).observe(el);
  }
  state.graph3d.resume();
  state.graph3d.resize(el.clientWidth, el.clientHeight);
  return state.graph3d;
}

function inScope(id, scope) {
  if (scope === LOCAL) return isLocalId(id);
  return !scope || id === scope || id.startsWith(scope + '/') || id === 'Hubs/' + scope || id.startsWith('Hubs/' + scope + '/');
}

async function refreshGraph(fit = false) {
  if ($('#graphView').classList.contains('hidden')) return;
  const three = use3d();
  $('#graphCanvas').classList.toggle('hidden', three);
  $('#graph3d').classList.toggle('hidden', !three);
  if (!three) $('#brainCard').classList.add('hidden');
  if (three) state.graph?.pauseAnimation?.(); else state.graph3d?.pause();

  const data = await api(`/api/graph?tags=${$('#gTags').checked ? 1 : 0}&ghosts=${$('#gGhosts').checked ? 1 : 0}`);
  const scope = state.scope;
  let nodes = data.nodes.filter((n) => n.type !== 'note' || inScope(n.id, scope));
  if (!$('#gHubs').checked) nodes = nodes.filter((n) => !n.id.startsWith('Hubs/'));
  let keep = new Set(nodes.map((n) => n.id));
  let links = data.links.filter((l) => keep.has(l.source) && keep.has(l.target));
  // degree inside the current view (so a folder view isn't sized by outside links)
  const deg = new Map();
  for (const l of links) { deg.set(l.source, (deg.get(l.source) || 0) + 1); deg.set(l.target, (deg.get(l.target) || 0) + 1); }
  // tags / ghosts only when attached to a visible note
  nodes = nodes.filter((n) => n.type === 'note' || deg.get(n.id));
  if (!$('#gOrphans').checked) nodes = nodes.filter((n) => deg.get(n.id));
  keep = new Set(nodes.map((n) => n.id));
  links = links.filter((l) => keep.has(l.source) && keep.has(l.target));
  $('#graphScope').innerHTML = (scope ? `<b>${esc(scopeTitle(scope))}</b> · ` : '') + `${nodes.length} étoiles · ${links.length} liens`;
  renderLegend(nodes);

  if (three) {
    const g3 = ensure3d();
    // galaxies = sources, or sub-folders when a folder is focused
    const galaxyOf = (n) => {
      if (n.type !== 'note') return 'Hubs';
      if (!scope) return sourceKey(n) || '';
      const rel = scope === LOCAL ? n.folder : n.folder.slice(scope.length + 1);
      return rel.split('/')[0] || '·';
    };
    const sig = [scope, nodes.length, links.length, $('#gTags').checked, $('#gGhosts').checked, $('#gOrphans').checked, $('#gHubs').checked].join('|');
    if (fit || sig !== state.g3sig) { // a live refresh with the same data keeps the camera where it is
      state.g3sig = sig;
      const n3 = nodes.map((n) => {
        const g = galaxyOf(n);
        return { ...n, degree: deg.get(n.id) || 0, source: g, sourceName: scope ? g : sourceLabel(g), isHub: n.id.startsWith('Hubs/') || n.id.startsWith('Thèmes/') };
      });
      const byId = new Map(n3.map((n) => [n.id, n]));
      // threads: inside a galaxy = its color, dimmed; between galaxies = faint violet bridges
      const dim = (hex, f) => {
        const v = parseInt(String(hex).replace('#', '').padEnd(6, 'f').slice(0, 6), 16);
        const c = (sh) => Math.round(((v >> sh) & 255) * f).toString(16).padStart(2, '0');
        return '#' + c(16) + c(8) + c(0);
      };
      const l3 = links.map((l) => {
        const a = byId.get(l.source);
        const b = byId.get(l.target);
        const cross = (a?.source || '') !== (b?.source || '');
        return {
          source: l.source, target: l.target, kind: l.kind,
          sourceSrc: a?.source, targetSrc: b?.source,
          color: cross || a?.isHub || b?.isHub ? '#2c2858' : dim(starColor(a || {}), 0.55),
        };
      });
      // permanent labels: one per galaxy only (its "✦" core when it has one, else its brightest star);
      // small galaxies (<= 3 stars) and themes stay unlabeled, everything else shows its name on hover
      const sizeOf = new Map();
      for (const n of n3) sizeOf.set(n.source, (sizeOf.get(n.source) || 0) + 1);
      const perGalaxy = new Map();
      for (const n of [...n3].sort((a, b) => (/^Hubs\/@[^/]+$/.test(b.id) - /^Hubs\/@[^/]+$/.test(a.id)) || b.degree - a.degree)) {
        if (n.type !== 'note' || n.id.startsWith('Thèmes/') || sizeOf.get(n.source) <= 3 || perGalaxy.has(n.source)) continue;
        perGalaxy.set(n.source, n.id);
      }
      const labelIds = [...perGalaxy.values()];
      for (const n of n3) if (/^Hubs\/@[^/]+$/.test(n.id)) n.title = '✦ ' + spaceName(n.id.slice(5)); // galaxy cores
      g3.setData({ nodes: n3, links: l3, labelIds });
      state.g3fresh = true;
    } else state.g3fresh = false;
    applyGraphFilter();
    if (state.pendingBrainId) { // "✦" from a note: fly to it once the galaxies are in place
      const id = state.pendingBrainId;
      state.pendingBrainId = null;
      setTimeout(() => { if (!g3.select(id, { fly: true })) toast('Cette note n\'est pas affichée sur la carte en ce moment'); }, state.g3fresh ? 2500 : 60);
    }
    return;
  }

  const g2 = ensure2d();
  // keep positions of existing nodes so a live refresh doesn't explode the layout
  const prev = new Map(g2.graphData().nodes.map((n) => [n.id, n]));
  nodes = nodes.map((n) => {
    const fresh = { ...n, degree: deg.get(n.id) || 0 };
    const p = prev.get(n.id);
    return p ? Object.assign(p, fresh) : fresh;
  });
  g2._labelDegree = nodes.length > 400 ? 22 : nodes.length > 150 ? 12 : 5;
  g2.graphData({ nodes, links });
  applyGraphFilter();
  if (fit) { g2._fitPending = true; setTimeout(() => g2.zoomToFit(400, 80), 400); }
}

function applyGraphFilter() {
  const q = $('#graphFilter').value.trim().toLowerCase();
  if (use3d() && state.graph3d) { state.graph3d.filter(q); return; }
  if (!state.graph) return;
  state.graph._filter = q || null;
  for (const n of state.graph.graphData().nodes) {
    n._match = !q || n.title.toLowerCase().includes(q) || n.id.toLowerCase().includes(q) || (n.tags || []).some((t) => t.includes(q.replace(/^#/, '')));
  }
}

function renderLegend(nodes) {
  const keys = new Map();
  for (const n of nodes) {
    if (n.type !== 'note' || n.id.startsWith('Hubs/') || n.id.startsWith('Thèmes/')) continue;
    const s = state.scope;
    const rel = !s ? null : s === LOCAL ? n.folder : n.folder.slice(s.length + 1);
    const k = s ? rel.split('/')[0] || '·' : sourceKey(n) || '·';
    keys.set(k, (keys.get(k) || 0) + 1);
  }
  $('#graphLegend').innerHTML = [...keys].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, c]) => {
    const s = state.scope;
    const folder = k === '·' ? '' : !s || s === LOCAL ? k : s + '/' + k;
    const color = s ? '#c9c3ff' : k === '·' ? '#e8e8ea' : hashColor(k);
    const label = k === '·' ? '(racine)' : k.startsWith('@') ? spaceName(k) : k;
    return `<div data-scope="${esc(folder)}" title="Ne voir que ce dossier"><i style="background:${color};box-shadow:0 0 6px ${color}"></i>${esc(label)} <span>${c}</span></div>`;
  }).join('');
}
$('#graphLegend').addEventListener('click', (e) => {
  const d = e.target.closest('[data-scope]');
  if (d && d.dataset.scope) setScope(d.dataset.scope);
});
$('#graphFilter').addEventListener('input', applyGraphFilter);
['#gTags', '#gGhosts', '#gOrphans', '#gHubs'].forEach((s) => $(s).addEventListener('change', () => refreshGraph()));
$('#g3d').checked = store.get('graph3d', true);
$('#g3d').addEventListener('change', () => { store.set('graph3d', $('#g3d').checked); refreshGraph(true); });
window.addEventListener('brain3d-ready', () => { if (!$('#graphView').classList.contains('hidden')) refreshGraph(true); });
$('#gFit').addEventListener('click', () => (use3d() ? state.graph3d?.fit() : state.graph?.zoomToFit(500, 80)));
$('#gClose').addEventListener('click', closeGraph);
function closeGraph() { return closeTab(Tabs.GRAPH); }
function pauseGraph() { // the map is no longer on screen: it stops moving
  state.graph?.pauseAnimation?.();
  state.graph3d?.pause();
  $('#brainCard').classList.add('hidden');
  $('#brainNote').classList.add('hidden');
}

async function renderLocalGraph() {
  if (!state.current || !state.panel) return;
  const el = $('#localGraph');
  if (!state.localGraph) {
    state.localGraph = makeGraph(el, { small: true, onClick: (n) => n.type === 'note' && openNote(n.id), getHighlightCenter: () => state.current?.id });
    new ResizeObserver(() => state.localGraph.width(el.clientWidth).height(el.clientHeight)).observe(el);
  }
  state.localGraph.width(el.clientWidth).height(el.clientHeight);
  const data = await api(`/api/neighbors?id=${encodeURIComponent(state.current.id)}&depth=${$('#localDepth').value}`);
  state.localGraph._fitPending = true;
  state.localGraph.graphData({ nodes: data.nodes, links: data.links });
  setTimeout(() => state.localGraph.zoomToFit(300, 20), 350);
}
$('#localDepth').addEventListener('change', renderLocalGraph);

// ---------------- tabs ----------------
// What is open in the main area ; public/tabs.js holds the model. One content is loaded at a time:
// going to a tab opens its note again, where it was left. No tab on screen: the dashboard.
const TAB_X = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
function rememberScroll() {
  const cur = state.current;
  if (!cur || $('#noteView').classList.contains('hidden')) return;
  tabState.scroll.set(cur.id, { ed: $('#editor').scrollTop, pv: $('#preview').scrollTop });
}
function restoreScroll(id) {
  const s = tabState.scroll.get(id);
  $('#editor').scrollTop = s?.ed || 0;
  $('#preview').scrollTop = s?.pv || 0;
}
function renderTabs() {
  for (const id of [...tabState.scroll.keys()]) if (!Tabs.has(tabs, id)) tabState.scroll.delete(id);
  const list = $('#tabList');
  const focused = list.contains(document.activeElement) ? document.activeElement.closest('.tab')?.dataset.id : null;
  const rows = Tabs.labels(tabs);
  const stop = rows.some((l) => l.active) ? null : rows[0]?.id; // the keyboard always reaches one tab
  $('#tabBar').classList.toggle('hidden', !rows.length);
  $('#tabHome').classList.toggle('active', tabs.active == null);
  list.innerHTML = rows.map((l) => {
    const where = l.id === Tabs.GRAPH ? 'Carte du cerveau' : Tabs.find(tabs, l.id).title || l.id;
    const tip = l.preview ? where + ' · aperçu : double-clic pour le garder ouvert' : where;
    return `<div class="tab${l.active ? ' active' : ''}${l.preview ? ' tab-preview' : ''}" role="tab" aria-selected="${l.active}" tabindex="${l.active || l.id === stop ? 0 : -1}" data-id="${esc(l.id)}" title="${esc(tip)}" draggable="true">`
      + `<span class="tab-name">${esc(l.text)}</span>${l.hint ? `<span class="tab-hint">${esc(l.hint)}</span>` : ''}`
      + `<button class="tab-x" tabindex="-1" aria-label="Fermer ${esc(l.text)}" title="Fermer (Ctrl+W)">${TAB_X}</button></div>`;
  }).join('');
  const el = (id) => [...list.children].find((x) => x.dataset.id === id);
  el(tabs.active)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (focused != null) (el(focused) || el(tabs.active) || list.firstElementChild)?.focus();
  if (tabState.ready) store.set('tabs', { vault: state.vaultPath, list: Tabs.serialize(tabs) });
}
// the preview becomes a tab that stays (edited, double-clicked). `later`: asked while it is still opening
function keepTab(id, { later = false } = {}) {
  if (Tabs.pin(tabs, id)) renderTabs();
  else if (later && !Tabs.has(tabs, id)) tabState.keep = id;
}
function activateTab(id) {
  if (id === Tabs.GRAPH) return openGraph();
  if (id !== state.current?.id) return openNote(id);
  Tabs.open(tabs, id); // still loaded under the map: shown as it was
  showView('note');
  restoreScroll(id);
  renderTabs();
  document.title = id.split('/').pop() + ' — Cortex';
}
function showHome() { // the dashboard ; the tabs stay open, none is on screen
  tabs.active = null;
  showView('empty');
  renderTabs();
  document.title = 'Cortex';
}
const setHash = (id) => { const h = '#/' + encodeURI(id || ''); if (location.hash !== h && (id || location.hash.replace(/^#\/?/, ''))) history.replaceState(null, '', h); };
// after a tab went away: its neighbour comes on screen, or the dashboard when nothing is left
function landOn(next) {
  if (next == null) { setHash(''); showHome(); renderTree(); return; }
  if (next === Tabs.GRAPH) { if (!state.current) { setHash(''); renderTree(); } return openGraph(); }
  if (next === state.current?.id) return activateTab(next);
  setHash(next); // in the place of the closed one, so that Back does not open it again
  return openNote(next, { push: false });
}
// the tab goes away without a question: its note was deleted, or cannot be found
function dropTab(id, { gone = true } = {}) {
  if (!Tabs.has(tabs, id)) return;
  const shown = tabs.active === id;
  const loaded = state.current?.id === id;
  if (loaded) { closeDocPreview(); state.current = null; }
  const next = Tabs.close(tabs, id, { gone });
  if (shown) return landOn(next);
  if (loaded) { setHash(''); renderTree(); }
  renderTabs();
}
async function closeTab(id) {
  if (!Tabs.has(tabs, id)) return;
  if (state.current?.id === id && !await leaveCurrent()) return; // edits that could not be written: it stays open
  dropTab(id, { gone: false }); // closed by hand: Ctrl+Shift+T brings it back
}
function reopenTab() { // the last closed tab, back in its row (a kept one: it was asked for)
  const id = Tabs.reopen(tabs);
  if (id == null) return toast('Aucun onglet fermé à rouvrir');
  if (id === Tabs.GRAPH) return openGraph();
  return openNote(id, { pin: true });
}
function closeActiveTab() { if (tabs.active != null) closeTab(tabs.active); } // Ctrl+W, and the application's menu
async function closeTabs(keep = null) { // all of them, or all but one
  const cur = state.current?.id;
  if (cur && cur !== keep) {
    if (!await leaveCurrent()) return;
    closeDocPreview();
    state.current = null;
  }
  if (keep == null) Tabs.closeAll(tabs); else Tabs.closeOthers(tabs, keep);
  landOn(keep);
}
$('#tabHome').addEventListener('click', () => goHome());
$('#tabList').addEventListener('click', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  if (e.target.closest('.tab-x')) return closeTab(tab.dataset.id);
  if (tab.dataset.id !== tabs.active) activateTab(tab.dataset.id);
});
$('#tabList').addEventListener('dblclick', (e) => { const tab = e.target.closest('.tab'); if (tab && !e.target.closest('.tab-x')) keepTab(tab.dataset.id); });
$('#tabList').addEventListener('mousedown', (e) => { if (e.button === 1 && e.target.closest('.tab')) e.preventDefault(); }); // the wheel click closes, it does not scroll
$('#tabList').addEventListener('auxclick', (e) => { const tab = e.target.closest('.tab'); if (tab && e.button === 1) closeTab(tab.dataset.id); });
$('#tabList').addEventListener('contextmenu', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  e.preventDefault();
  const id = tab.dataset.id;
  showCtx(e, [
    ...(Tabs.find(tabs, id)?.preview ? [['Garder ouvert', () => keepTab(id)]] : []),
    ...(id !== Tabs.GRAPH ? [['Ouvrir à côté', () => openSide(id)]] : []),
    ['Fermer', () => closeTab(id)],
    ...(tabs.list.length > 1 ? [['Fermer les autres', () => closeTabs(id)], ['Tout fermer', () => closeTabs()]] : []),
    ...(tabs.closed.length ? [['Rouvrir l\'onglet fermé', () => reopenTab()]] : []),
  ]);
});
$('#tabList').addEventListener('keydown', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab || e.ctrlKey || e.metaKey || e.altKey) return;
  const go = { ArrowRight: tab.nextElementSibling, ArrowLeft: tab.previousElementSibling, Home: tab.parentElement.firstElementChild, End: tab.parentElement.lastElementChild }[e.key];
  if (go) { e.preventDefault(); go.focus(); }
  else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (tab.dataset.id !== tabs.active) activateTab(tab.dataset.id); }
  else if (e.key === 'Delete') { e.preventDefault(); closeTab(tab.dataset.id); }
});
// drag a tab to another place in the row: a line shows where it will land
const tabDrag = { id: null };
const tabDropSpot = (e) => { // the tab before which it lands (null: at the end)
  const over = e.target.closest('.tab');
  if (!over) return null;
  const r = over.getBoundingClientRect();
  return e.clientX < r.left + r.width / 2 ? over.dataset.id : over.nextElementSibling?.dataset.id ?? null;
};
const tabDropMark = (before) => {
  const list = $('#tabList');
  for (const x of list.children) x.classList.remove('drop-before', 'drop-after');
  if (before === undefined) return;
  const el = before == null ? list.lastElementChild : [...list.children].find((x) => x.dataset.id === before);
  el?.classList.add(before == null ? 'drop-after' : 'drop-before');
};
$('#tabList').addEventListener('dragstart', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  tabDrag.id = tab.dataset.id;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', tab.querySelector('.tab-name').textContent);
});
$('#tabList').addEventListener('dragover', (e) => {
  if (tabDrag.id == null) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  tabDropMark(tabDropSpot(e));
});
$('#tabList').addEventListener('dragleave', (e) => { if (!e.currentTarget.contains(e.relatedTarget)) tabDropMark(); });
$('#tabList').addEventListener('drop', (e) => {
  if (tabDrag.id == null) return;
  e.preventDefault();
  if (Tabs.move(tabs, tabDrag.id, tabDropSpot(e))) renderTabs(); else tabDropMark();
});
$('#tabList').addEventListener('dragend', () => { tabDrag.id = null; tabDropMark(); });
$('#tabList').addEventListener('wheel', (e) => { // the wheel moves along the tabs
  const list = e.currentTarget;
  if (list.scrollWidth <= list.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  e.preventDefault();
  list.scrollLeft += e.deltaY;
}, { passive: false });

// ---------------- a second note beside the first ----------------
// Read-only: the note of the tab stays the one that is edited. Opened by Ctrl+click or « Ouvrir à côté »,
// it stays there while the tabs change (a lesson to read, a PDF, while writing in another note).
const sideState = { id: null, seq: 0 };
async function openSide(id, { keep = false } = {}) {
  const seq = ++sideState.seq;
  let note;
  try { note = await api('/api/note?id=' + encodeURIComponent(id)); }
  catch {
    if (seq !== sideState.seq) return;
    if (sideState.id === id) closeSide(); else toast('Note introuvable : ' + id);
    return;
  }
  if (seq !== sideState.seq) return; // another one was asked for meanwhile
  const body = $('#sideBody');
  const top = keep && sideState.id === note.id ? body.scrollTop : 0;
  sideState.id = note.id;
  const item = note.kind === 'mail' || note.kind === 'event' || note.kind === 'remote' || note.kind === 'drive';
  $('#sideTitle').textContent = item ? note.title : note.id.split('/').pop();
  const parts = !item && note.folder ? note.folder.split('/') : [];
  if (parts[0]?.startsWith('@')) parts[0] = spaceName(parts[0]);
  $('#sideCrumb').textContent = parts.join(' / ');
  const pdf = note.kind === 'pdf';
  body.className = 'side-body' + (pdf ? ' fill' : ' markdown');
  if (pdf) body.innerHTML = `<iframe src="${esc(note.fileUrl)}#view=FitH" title="PDF"></iframe>`;
  else if (note.kind === 'doc') {
    body.innerHTML = docHtml(note);
    body.querySelector('[data-cloud-read]')?.replaceWith('Ouvre-le dans un onglet pour le lire.'); // never downloaded from here
  } else {
    body.innerHTML = renderMarkdown(note.content || '') || '<div class="side-empty">Note vide.</div>';
    fixLocalRefs(body, note.id);
    fillEmbeds(body);
  }
  body.querySelectorAll('input[type=checkbox]').forEach((c) => { c.disabled = true; }); // ticked in its own tab
  $('#sideView').classList.remove('hidden');
  body.scrollTop = top;
  store.set('side', { vault: state.vaultPath, id: note.id });
}
function closeSide() {
  sideState.seq++;
  sideState.id = null;
  $('#sideView').classList.add('hidden');
  $('#sideBody').innerHTML = '';
  store.set('side', null);
}
$('#sideClose').addEventListener('click', closeSide);
$('#sideSwap').addEventListener('click', async () => { // it becomes the note of the tab, the other one comes beside
  const side = sideState.id;
  const main = state.current?.id;
  if (!side) return;
  await openNote(side, { pin: true });
  if (state.current?.id !== side) return; // the one on the left could not be left
  if (main && main !== side) openSide(main); else closeSide();
});
$('#sideBody').addEventListener('click', (e) => {
  const beside = e.ctrlKey || e.metaKey; // Ctrl+click: the link opens here, beside
  const wl = e.target.closest('.wikilink, .embed-title');
  if (wl) {
    e.preventDefault();
    const id = state.byId.has(wl.dataset.target) ? wl.dataset.target : resolve(wl.dataset.target);
    if (!id) toast('Note introuvable : ' + wl.dataset.target); else if (beside) openSide(id); else openNote(id);
    return;
  }
  const local = e.target.closest('a[data-local-href]');
  if (local) {
    e.preventDefault();
    const href = decodeURIComponent(local.dataset.localHref.split('#')[0]);
    const id = IMG_EXT.test(href) ? null : resolve(href.replace(/^\.?\//, '')) || resolve(href.split('/').pop());
    if (!id) toast('Ce lien s\'ouvre depuis l\'onglet de la note'); else if (beside) openSide(id); else openNote(id);
    return;
  }
  const tag = e.target.closest('.tag');
  if (tag) searchFor('#' + tag.dataset.tag);
});
$('#sideGrip').addEventListener('mousedown', (e) => { // drag the edge: the width of the note beside
  e.preventDefault();
  const side = $('#sideView');
  const stage = side.parentElement;
  stage.classList.add('resizing');
  const move = (ev) => {
    const r = stage.getBoundingClientRect();
    side.style.setProperty('--side-w', Math.round(Math.min(Math.max(r.right - ev.clientX, 260), r.width * 0.7)) + 'px');
  };
  const up = () => {
    removeEventListener('mousemove', move);
    removeEventListener('mouseup', up);
    stage.classList.remove('resizing');
    store.set('sideW', side.style.getPropertyValue('--side-w'));
  };
  addEventListener('mousemove', move);
  addEventListener('mouseup', up);
});

// ---------------- views & modes ----------------
function showView(v) {
  if (v !== 'graph' && $('#layout').dataset.main === 'graph') pauseGraph();
  $('#noteView').classList.toggle('hidden', v !== 'note');
  $('#emptyView').classList.toggle('hidden', v !== 'empty');
  $('#graphView').classList.toggle('hidden', v !== 'graph');
  $('#btnGraph').classList.toggle('active', v === 'graph');
  $('#actHome').classList.toggle('active', v === 'empty');
  $('#layout').dataset.main = v; // style.css hides the write / read switch outside a note
  if (v === 'empty') renderStats();
  window.Dashboard?.shown(v === 'empty'); // the home page is the dashboard (public/dashboard.js)
}
function setMode(m) {
  state.mode = m;
  store.set('mode', m);
  const pdf = ['pdf', 'doc', 'mail', 'event', 'remote', 'drive'].includes(state.current?.data?.kind);
  $('#panes').className = 'panes mode-' + m + (pdf ? ' hidden' : '');
  $$('#modeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
  $('#modeSeg').classList.toggle('hidden', pdf); // a PDF, a document, a mail: nothing to switch
  $('#toolbar').classList.toggle('hidden', pdf || m === 'read' || !state.format);
}

// ---------------- PDF notes ----------------
const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' Mo' : Math.max(1, Math.round(b / 1024)) + ' Ko');
function showPdf(note) {
  const pdf = note.kind === 'pdf';
  const file = pdf || ['doc', 'mail', 'event', 'remote', 'drive'].includes(note.kind);
  const item = note.kind === 'mail' || note.kind === 'event' || note.kind === 'remote' || note.kind === 'drive'; // read-only, not a file of the vault
  $('#title').readOnly = item;
  if (item) $('#title').value = note.title; // the subject / event title, not the technical id
  $('#btnDelete').classList.toggle('hidden', item);
  $('#btnBrain').classList.toggle('hidden', item);
  $('#pdfPane').classList.toggle('hidden', !pdf);
  showDoc(note);
  ['#btnCopy', '#btnPrint', '#btnFormat', '#btnHistory'].forEach((s) => $(s).classList.toggle('hidden', file));
  setMode(state.mode); // hides the editor panes for a PDF
  if (!pdf) { if ($('#pdfFrame').getAttribute('src')) $('#pdfFrame').setAttribute('src', 'about:blank'); return; }
  $('#pdfFrame').setAttribute('src', note.fileUrl + '#view=FitH');
  renderPdfInfo(note);
}
function renderPdfInfo(note) {
  const status = {
    ok: `texte lisible par Claude${note.numPages ? '' : ''}`,
    pending: '<span class="warn">extraction du texte en cours…</span>',
    empty: '<span class="warn">PDF scanné : Claude le lira en images</span>',
    error: '<span class="warn">texte illisible</span>',
  }[note.textStatus] || '';
  $('#pdfInfo').innerHTML = `<b>${note.numPages ? note.numPages + ' pages' : 'PDF'}</b> · ${fmtSize(note.size || 0)} · ${status}`;
  $('#sbWords').textContent = '';
}
$('#pdfAsk').addEventListener('click', () => {
  aiState.useNote = true;
  setPanel(true);
  setRightTab('ai');
  renderAiCtx();
  $('#aiInput').placeholder = 'Ex : résume ce PDF, explique la p. 12, fais-moi des fiches…';
  $('#aiInput').focus();
});
$('#pdfReveal').addEventListener('click', () => {
  const f = state.current?.data?.filePath;
  if (!f) return;
  const dir = f.replace(/[\\/][^\\/]+$/, '');
  if (desktop) desktop.reveal(dir); else toast(dir, 4000);
});

// ---------------- documents: Word, Excel, PowerPoint, LibreOffice, text (read-only) ----------------
const DOC_APP = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', odt: 'LibreOffice', ods: 'LibreOffice', odp: 'LibreOffice', txt: 'le bloc-notes', csv: 'Excel' };
function docHtml(note) {
  if (note.textStatus === 'cloud') {
    return `<div class="doc-cloud"><div class="big">${icon('cloud')}</div><b>Fichier en ligne uniquement</b>
      Il est dans ton OneDrive / Google Drive mais pas sur ce PC. Cortex ne télécharge rien sans te le demander.
      <br><button class="btn-primary" data-cloud-read>Lire ce fichier (le télécharger)</button>
      <small>Pour tout un dossier OneDrive : clic droit dessus dans l'Explorateur Windows → « Toujours conserver sur cet appareil ». Cortex le lira tout seul. Sur Google Drive, Cortex lit les fichiers un par un, quand tu le demandes ici.</small></div>`;
  }
  if (note.textStatus === 'pending') return '<div class="doc-cloud"><b>Lecture du document…</b>Quelques secondes.</div>';
  if (note.textStatus === 'error') return `<div class="doc-cloud"><b>Document illisible</b>${esc(note.textError || '')}</div>`;
  if (note.textStatus === 'empty' || !note.content) return '<div class="doc-cloud"><b>Aucun texte dans ce document</b>(images seulement ?)</div>';
  const t = note.docType;
  if (t === 'xlsx' || t === 'ods' || t === 'csv' || t === 'txt') {
    // spreadsheets: one block per sheet, columns aligned by tabs
    return note.content.split(/\n?--- feuille (.+?) ---\n/).map((part, i, all) => (i % 2 === 1 ? `<div class="doc-sheet-title">${esc(part)}</div>` : part.trim() || (all.length === 1) ? `<pre class="doc-sheet">${esc(part)}</pre>` : '')).join('');
  }
  // Word / PowerPoint / LibreOffice text: headings and lists were kept as Markdown
  // the document's own "<" are text, not HTML (else "ACME <SAS>" would lose "<SAS>")
  // one line of the document = one paragraph (Markdown would glue single lines together), list items stay grouped
  const md = note.content.replace(/</g, '&lt;').replace(/\n(?!- )/g, '\n\n').replace(/^--- diapo (\d+) ---$/gm, '\n---\n\n<small>Diapo $1</small>\n').replace(/^\s*---\n/, '');
  return renderMarkdown(md);
}
function showDoc(note) {
  if (pvState.id && pvState.id !== note.id) closeDocPreview(); // another note: the Excel / PowerPoint file is left
  if (note.kind === 'mail' || note.kind === 'event' || note.kind === 'remote' || note.kind === 'drive') return showItem(note);
  const doc = note.kind === 'doc';
  $('#docPane').classList.toggle('hidden', !doc);
  $('#docReveal').classList.remove('hidden');
  window.OfficeEdit?.toolbar(note);
  if (!doc) return;
  $('#docView').textContent = pvState.view === 'pdf' ? 'Tableau' : 'Aperçu';
  $('#docView').title = pvState.view === 'pdf' ? 'Revenir à la grille, pour modifier les cellules' : "Voir le classeur comme Excel l'imprimerait (graphiques, mise en page)";
  renderDocInfo(note);
  $('#docOpen').textContent = 'Ouvrir dans ' + (DOC_APP[note.docType] || 'son application');
  $('#docOpen').classList.toggle('hidden', !desktop?.openFile);
  const word = note.docType === 'docx';
  const office = word || PREVIEW_TYPES.includes(note.docType); // versions kept, PDF export
  $('#docHistory').classList.toggle('hidden', !office);
  $('#docExport').classList.toggle('hidden', !office || note.textStatus === 'cloud');
  $('#sbWords').textContent = '';
  // Word: in the editor, except a file still online only (its text view and « Lire ce fichier »)
  if (word && note.textStatus !== 'cloud') {
    if (docState.id === note.id && (docState.handle || docState.loading)) return; // already open (or opening)
    openDocEditor(note);
    return;
  }
  // Excel: the grid, where cells are typed in (or the faithful preview, by « Aperçu »). PowerPoint: the faithful preview.
  // Online only: the text view and « Lire ce fichier », nothing is converted
  if (PREVIEW_TYPES.includes(note.docType)) {
    pvState.id = note.id; // Claude may edit it while it is open: released when it is left
    if (window.OfficeEdit?.isOpen(note.id)) { OfficeEdit.onDiskChange(note); return; } // in its editor: it stays, and takes the disk's version if it can
    if (note.textStatus !== 'cloud' && note.docType === 'xlsx' && pvState.view !== 'pdf' && window.SheetGrid) { showSheetGrid(note); return; }
    if (note.textStatus !== 'cloud') { showDocPreview(note); return; }
    pvState.gen++;
    Object.assign(pvState, { mtime: 0, mode: 'cloud', notice: '' });
  }
  showDocText(docHtml(note), note);
}
function renderDocInfo(note) {
  const status = { ok: 'texte lisible par Claude', pending: '<span class="warn">lecture en cours…</span>', cloud: '<span class="warn">en ligne uniquement</span>', error: '<span class="warn">illisible</span>', empty: '<span class="warn">pas de texte</span>' }[note.textStatus] || '';
  $('#docInfo').innerHTML = `<b>${esc(note.typeLabel || note.docType)}</b> · ${fmtSize(note.size || 0)}${note.words ? ' · ' + note.words + ' mots' : ''} · ${status}`;
}
// the text view (all documents but Word, Excel and PowerPoint, and those while they cannot be shown otherwise)
function showDocText(html, note) {
  $('#docEditor').classList.add('hidden');
  window.SheetGrid?.hide();
  $('#docBanner').classList.toggle('hidden', !(pvState.claudeBusy && note?.id === pvState.id)); // Claude may be editing the Excel / PowerPoint file shown as text
  hideDocPreviewFrame();
  const body = $('#docBody');
  body.classList.remove('hidden');
  body.className = 'doc-body' + (note && ['docx', 'odt', 'pptx', 'odp'].includes(note.docType) ? ' markdown preview' : '');
  body.innerHTML = html;
  body.scrollTop = 0;
}

// ---------------- Excel / PowerPoint: faithful preview (the file converted to PDF on this PC) ----------------
// id: the .xlsx / .pptx shown (Claude may edit it); mtime: the state of the file previewed; gen: the latest load
// mode: 'grid' (a workbook in its grid, public/sheet-grid.js), 'pdf' (the preview), 'text' (no converter: the text with a notice),
// 'cloud' (online only), null while loading; view: 'pdf' when the preview of a workbook was asked for instead of its grid
// notice: why the text is shown; claudeBusy: the assistant is answering about it (reloaded when it is done)
const PREVIEW_TYPES = ['xlsx', 'pptx'];
const pvState = { id: null, mtime: 0, gen: 0, mode: null, view: null, notice: '', claudeBusy: false };
// a workbook in its grid: the cells are typed in there, each one written to the file at once
function showSheetGrid(note) {
  pvState.gen++; // a preview being made is dropped
  Object.assign(pvState, { mtime: 0, mode: 'grid', notice: '' });
  $('#docEditor').classList.add('hidden');
  $('#docBody').classList.add('hidden');
  hideDocPreviewFrame();
  $('#docBanner').classList.toggle('hidden', !pvState.claudeBusy);
  SheetGrid.show(note);
}
// « Aperçu » / « Tableau »: the workbook as Excel would print it, or back to its grid
$('#docView').addEventListener('click', async () => {
  const id = pvState.id;
  if (!id || state.current?.id !== id) return;
  await window.SheetGrid?.settle(); // what was typed is in the file the preview is made from
  if (pvState.id !== id || state.current?.id !== id) return;
  pvState.view = pvState.view === 'pdf' ? 'grid' : 'pdf';
  showDoc(state.current.data);
});
const previewUrl = (id, q) => '/api/office/preview?id=' + encodeURIComponent(id) + '&' + q;
function hideDocPreviewFrame() {
  const f = $('#docPreview');
  f.classList.add('hidden');
  if (f.getAttribute('src')) f.setAttribute('src', 'about:blank');
  $('#docPreviewBanner').classList.add('hidden');
}
const previewNotice = (msg) => `<div class="doc-notice">${esc(msg)}</div>`;
// the PDF is made first (a fetch: a 501 or a 409 is JSON, not something to show in the viewer), then the viewer
// loads the same URL, which the server answers from its cache. A change of the file -> a new mtime -> a new URL
async function showDocPreview(note) {
  const same = pvState.id === note.id && pvState.mtime === note.mtime && pvState.mode !== 'cloud';
  if (same && pvState.mode === 'text') { showDocText(previewNotice(pvState.notice) + docHtml(note), note); return; } // its text may just have been read
  if (same) return; // shown or being made
  window.SheetGrid?.hide();
  if (pvState.claudeBusy && pvState.mtime) return; // Claude is answering: reloaded once it is done
  const shown = pvState.mode; // a reload keeps what is shown under the banner meanwhile
  const gen = ++pvState.gen;
  Object.assign(pvState, { id: note.id, mtime: note.mtime, mode: null, notice: '' });
  $('#docEditor').classList.add('hidden');
  $('#docPreviewBanner').classList.remove('hidden');
  if (!shown) { // first load: nothing under the banner yet
    $('#docBody').innerHTML = '';
    $('#docBody').classList.add('hidden');
  }
  const url = previewUrl(note.id, 'v=' + encodeURIComponent(note.mtime));
  let res = null;
  let data = {};
  try {
    res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) data = await res.json().catch(() => ({}));
  } catch (e) { data = { error: e.message }; }
  if (gen !== pvState.gen) { if (res?.ok) res.body?.cancel().catch(() => {}); return; } // another file or another state meanwhile
  $('#docPreviewBanner').classList.add('hidden');
  if (res?.ok) {
    res.body?.cancel().catch(() => {}); // the viewer reads it below
    pvState.mode = 'pdf';
    $('#docBody').classList.add('hidden');
    const frame = $('#docPreview');
    frame.setAttribute('src', url + '#view=FitH');
    frame.classList.remove('hidden');
    return;
  }
  if (data.cloud) { // online only (the attributes say so even if its text was read): « Lire ce fichier »
    pvState.mode = 'cloud';
    showDocText(docHtml({ ...note, textStatus: 'cloud' }), note);
    return;
  }
  // no Office nor LibreOffice (501), or the conversion failed: the text, with why
  Object.assign(pvState, { mode: 'text', notice: data.fallback === 'text' ? data.error : 'Aperçu impossible : ' + (data.error || res?.statusText || 'erreur inconnue') });
  showDocText(previewNotice(pvState.notice) + docHtml(note), note);
}
// the Excel / PowerPoint file is left (another note, none, deleted): Claude may not edit it any more
function closeDocPreview() {
  const id = pvState.id;
  if (!id) return;
  window.OfficeEdit?.drop(); // its editor goes with it (what it had to write was written by OfficeEdit.leave)
  window.SheetGrid?.close(); // its grid too: what was typed in it is sent
  api('/api/office/release', { method: 'POST', body: { chatId: aiState.chatId, id } }).catch(() => {});
  pvState.gen++;
  Object.assign(pvState, { id: null, mtime: 0, mode: null, view: null, notice: '', claudeBusy: false });
  hideDocPreviewFrame();
  $('#docBanner').classList.add('hidden');
}

// ---------------- Word editor (.docx): autosave, changes from the disk, Claude, history ----------------
// handle: the CortexDocx instance; dirty: edits not written yet; saving: a PUT in progress;
// claudeBusy: the assistant is editing the file (read-only meanwhile); mtime: the file's as last read or written by this page
// conflict: the « Garder / Prendre » dialog is open; diskMtime: the mtime found on the disk then; lastError / lastConflict: why the last save failed
const docState = { id: null, handle: null, dirty: false, saving: false, claudeBusy: false, mtime: 0, loading: false, recheck: false, edits: 0, timer: null, retry: null, savingP: null, gen: 0, conflict: false, diskMtime: 0, lastError: '', lastConflict: false, reask: false, leaving: false };
let docxLib = null;
const DOCX_THEME = 'light';
// the editor bundle (~8 MB, an ES module) is loaded the first time a .docx opens, never at startup
function loadDocxEditor() {
  if (!docxLib) {
    if (!$('link[href="/vendor/docx-editor.css"]')) document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="/vendor/docx-editor.css">');
    docxLib = import('/vendor/docx-editor.js').then(() => {
      if (!window.CortexDocx) throw new Error('Éditeur Word indisponible');
      return window.CortexDocx;
    }).catch((e) => { docxLib = null; throw e; });
  }
  return docxLib;
}
function setDocSave(s) {
  const el = $('#docSave');
  el.className = 'doc-save' + (s ? ' ' + s : '');
  el.textContent = { saving: 'Enregistrement…', saved: 'Enregistré', error: 'Erreur', dirty: 'Modifié' }[s] || '';
}
const bufToB64 = (buf) => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, ''));
  fr.onerror = () => reject(fr.error);
  fr.readAsDataURL(new Blob([buf]));
});
async function fetchDocBytes(id) {
  const res = await fetch('/api/office?id=' + encodeURIComponent(id), { cache: 'no-store' });
  if (!res.ok) { const data = await res.json().catch(() => ({})); throw Object.assign(new Error(data.error || res.statusText), { status: res.status, data }); }
  return { bytes: await res.arrayBuffer(), mtime: Number(res.headers.get('X-Mtime')) || 0 };
}
async function openDocEditor(note) {
  const id = note.id;
  const gen = ++docState.gen;
  if (docState.handle) destroyDocEditor();
  Object.assign(docState, { id, dirty: false, saving: false, claudeBusy: false, loading: true, recheck: false, conflict: false, edits: 0, lastError: '', lastConflict: false, reask: false });
  setDocSave('');
  showDocText(`<div class="doc-cloud"><b>${docxLib ? 'Ouverture du document…' : 'Chargement de l\'éditeur Word…'}</b></div>`, null);
  let lib, file;
  try { [lib, file] = await Promise.all([loadDocxEditor(), fetchDocBytes(id)]); }
  catch (e) {
    if (gen !== docState.gen) return;
    docState.loading = false;
    if (e.data?.pending) { // the text is still being read: the 'change' event for this id opens it
      showDocText(docHtml({ ...note, textStatus: 'pending' }), note);
      if (docState.recheck) { docState.recheck = false; openDocEditor(note); }
      return;
    }
    if (e.data?.cloud) { showDocText(docHtml({ ...note, textStatus: 'cloud' }), note); return; }
    showDocText(`<div class="doc-cloud"><b>Impossible d'ouvrir ce document dans Cortex</b>${esc(e.message)}</div>`, note);
    return;
  }
  if (gen !== docState.gen) return; // another note was opened meanwhile
  $('#docBody').classList.add('hidden');
  const host = $('#docEditor');
  host.innerHTML = '<div class="doc-editor-host"></div>';
  host.classList.remove('hidden');
  Object.assign(docState, { loading: false, mtime: file.mtime });
  docState.handle = lib.mount(host.firstChild, file.bytes, { onChange: onDocEdit, onSave: () => flushDocSave(), title: id.split('/').pop(), colorMode: DOCX_THEME });
}
function destroyDocEditor() {
  clearTimeout(docState.timer);
  clearInterval(docState.retry);
  docState.retry = null;
  if (docState.handle) { try { docState.handle.destroy(); } catch { /* already gone */ } }
  docState.handle = null;
  $('#docEditor').innerHTML = '';
  $('#docEditor').classList.add('hidden');
  $('#docBanner').classList.add('hidden');
}
/// leaving the document: its edits are written, then the editor goes. false: not written and the user stays
async function closeDocEditor() {
  if (!docState.id) return true;
  docState.leaving = true; // a conflict found now is asked below, not in the dialog
  try {
    if (docState.conflict && docState.handle) { // left without choosing: « Garder ma version » (the disk's is in the history)
      $('#docConflict').classList.add('hidden');
      docState.conflict = false;
      docState.dirty = true;
      await putDoc({ typing: false, base: docState.diskMtime });
    }
    await flushDocSave();
    if (docState.handle && docState.dirty) { // never thrown away silently (open in Word, conflict, server error...)
      const name = docState.id.split('/').pop();
      const why = docState.lastConflict ? 'il a changé sur le disque' : docState.lastError;
      if (!confirm(`« ${name} » n'a pas pu être enregistré${why ? ' (' + why + ')' : ''}.\n\nQuitter sans enregistrer ? Tes dernières modifications seront perdues.\nAnnuler pour rester sur le document.`)) {
        if (docState.lastConflict) askDocConflict();
        return false;
      }
    }
  } finally { docState.leaving = false; }
  dropDocEditor();
  return true;
}
// the editor goes, edits included (after closeDocEditor, or the document was deleted)
function dropDocEditor() {
  // no longer open in Cortex: Claude may not edit it any more, even in an answer still running
  if (docState.id) api('/api/office/release', { method: 'POST', body: { chatId: aiState.chatId, id: docState.id } }).catch(() => {});
  docState.gen++;
  destroyDocEditor();
  $('#docConflict').classList.add('hidden');
  Object.assign(docState, { id: null, dirty: false, loading: false, claudeBusy: false, conflict: false, lastError: '', lastConflict: false, reask: false });
  setDocSave('');
}
function onDocEdit() {
  if (!docState.handle || docState.claudeBusy) return;
  docState.dirty = true;
  keepTab(docState.id);
  docState.edits++;
  setDocSave('dirty');
  clearTimeout(docState.timer);
  docState.timer = setTimeout(flushDocSave, 1000);
}
// write the pending edits now (also used before Claude edits, before an export, when leaving the document)
function flushDocSave() {
  clearTimeout(docState.timer);
  if (docState.savingP) return docState.savingP.then(() => (docState.dirty && !docState.savingP ? flushDocSave() : undefined));
  if (!docState.handle || !docState.dirty || docState.conflict) return Promise.resolve();
  docState.savingP = putDoc({ typing: true }).finally(() => { docState.savingP = null; });
  return docState.savingP;
}
// « Exporter en PDF »: CV.docx -> CV.pdf next to it (Word, else LibreOffice, else Cortex's own preview),
// Ventes.xlsx / Deck.pptx -> Ventes.pdf / Deck.pdf (Excel / PowerPoint, else LibreOffice). Opens nothing.
const EXPORT_HOW = { word: 'PDF créé avec Word', excel: 'PDF créé avec Excel', powerpoint: 'PDF créé avec PowerPoint', libreoffice: 'PDF créé avec LibreOffice', print: 'PDF créé depuis l’aperçu de Cortex' };
async function exportDocPdf() {
  const btn = $('#docExport');
  const id = docState.id || (pvState.id && pvState.id === state.current?.id ? pvState.id : null);
  if (!id || btn.disabled) return;
  const word = id === docState.id;
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Conversion en PDF… (jusqu’à une minute)';
  try {
    if (window.OfficeEdit?.isOpen(id) && !await OfficeEdit.save()) { toast('Export annulé : le fichier n’a pas pu être enregistré', 4000); return; }
    if (window.SheetGrid?.isOpen(id)) await SheetGrid.settle(); // the cell being typed in the grid is in the file
    if (word) { // the PDF shows what is on the screen (Excel / PowerPoint: the file, written just above if its editor is open)
      await flushDocSave();
      if (docState.dirty || docState.conflict) { toast('Export annulé : le document n’a pas pu être enregistré' + (docState.lastError ? ' (' + docState.lastError + ')' : ''), 4000); return; }
    }
    const res = await fetch('/api/office/export-pdf', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) { toast(EXPORT_HOW[data.method] || 'PDF créé', 3500); return; }
    if (data.fallback !== 'print') { toast('Export impossible : ' + (data.error || res.statusText), 4500); return; }
    if (desktop?.printDocx) { // the app: a hidden window prints the document and the PDF is saved through the server
      const r = await desktop.printDocx(id);
      toast(r?.ok ? EXPORT_HOW.print : 'Export impossible : ' + (r?.error || 'erreur inconnue'), r?.ok ? 3500 : 4500);
    } else { // the browser: the print dialog (Enregistrer au format PDF); nothing is saved in the brain
      window.open('/print-docx.html?id=' + encodeURIComponent(id) + '&print=1', '_blank');
    }
  } catch (e) {
    toast('Export impossible : ' + e.message, 4500);
  } finally { btn.disabled = false; btn.textContent = label; }
}
$('#docExport').addEventListener('click', exportDocPdf);
// the editor's bytes -> PUT /api/office, only over the file they come from (base: its mtime).
// Never throws: false when not written, the reason in #docSave, a toast or the conflict dialog
async function putDoc({ typing, base = docState.mtime }) {
  const { id, handle } = docState;
  const edits = docState.edits;
  docState.saving = true;
  setDocSave('saving');
  try {
    const data = await bufToB64(await handle.save());
    const r = await api('/api/office', { method: 'PUT', body: { id, data, typing, baseMtime: base } });
    if (docState.id !== id) return true;
    Object.assign(docState, { mtime: r.mtime, lastError: '', lastConflict: false });
    if (docState.edits === edits) docState.dirty = false; // else: typed during the save, the timer saves again
    clearInterval(docState.retry);
    docState.retry = null;
    setDocSave(docState.dirty ? 'dirty' : 'saved');
    return true;
  } catch (e) {
    if (docState.id !== id) return false;
    docState.lastError = e.message;
    if (e.status === 409 && e.data?.conflict) { // changed on the disk (Word, OneDrive...) since the editor read it: nothing written
      Object.assign(docState, { diskMtime: e.data.mtime, lastConflict: true });
      setDocSave('dirty');
      if (docState.conflict) docState.reask = true; // the dialog is being answered: asked again when done
      else if (!docState.leaving) askDocConflict();
      return false;
    }
    setDocSave('error');
    if (e.status === 423) { // open in Word: the edits stay here, saved again at the next edit or every 10 s
      toastError(e);
      if (!docState.retry) docState.retry = setInterval(() => { if (docState.dirty && !docState.claudeBusy) flushDocSave(); }, 10000);
    } else toast('Erreur d\'enregistrement : ' + e.message, 4000);
    return false;
  } finally { docState.saving = false; }
}
// reload the file into the editor (changed by Claude, Word, a sync...)
async function reloadDoc() {
  const id = docState.id;
  let file;
  try { file = await fetchDocBytes(id); } catch (e) { toast('Rechargement impossible : ' + e.message, 4000); return false; }
  if (docState.id !== id || !docState.handle) return false;
  docState.handle.load(file.bytes);
  Object.assign(docState, { mtime: file.mtime, dirty: false });
  setDocSave('');
  return true;
}
// a 'change' event for the open .docx: our own save (same mtime), or a change made elsewhere
async function onDocDiskChange(note) {
  if (!docState.handle || docState.id !== note.id || docState.conflict) return;
  if (docState.savingP) await docState.savingP;
  let fresh;
  try { fresh = await api('/api/note?id=' + encodeURIComponent(note.id)); } catch { return; }
  if (docState.id !== note.id || !docState.handle || docState.conflict) return;
  renderDocInfo(fresh);
  if (fresh.mtime === docState.mtime) return; // written by this page
  if (fresh.textStatus === 'cloud') return; // went online only: nothing is read
  if (fresh.textStatus === 'pending') return; // being read: the server refuses it until then, another 'change' event follows
  if (!docState.dirty) {
    if (await reloadDoc() && !docState.claudeBusy) toast('Document mis à jour depuis le disque');
    return;
  }
  docState.diskMtime = fresh.mtime;
  if (docState.claudeBusy) return; // decided when Claude is done
  askDocConflict();
}
// edits waiting + the file changed on the disk: « Garder ma version / Prendre celle du disque »
// (the dialog cannot be dismissed: Escape and the backdrop leave it open, see data-sticky)
function askDocConflict() {
  docState.conflict = true;
  clearTimeout(docState.timer);
  $('#docConflictName').textContent = docState.id.split('/').pop();
  $('#docConflict').classList.remove('hidden');
}
$('#docConflict').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-doc-keep]');
  if (!b || !docState.handle) return;
  $('#docConflict').classList.add('hidden');
  // docState.conflict stays set until the writes below are done: their own 'change' events are not a new conflict
  try {
    if (b.dataset.docKeep === 'mine') { // over the disk's version, which is already in the history (the watcher kept it)
      docState.dirty = true;
      await putDoc({ typing: false, base: docState.diskMtime });
      return;
    }
    // take the disk's: the edits set aside are written first so that they stay in the history, then the disk's comes back
    let disk;
    try { disk = await fetchDocBytes(docState.id); } catch (err) { toast('Lecture impossible : ' + err.message, 4000); return; }
    if (!await putDoc({ typing: false, base: disk.mtime })) return; // not written (locked, changed again...): the edits stay
    try {
      const r = await api('/api/office', { method: 'PUT', body: { id: docState.id, data: await bufToB64(disk.bytes), typing: false, baseMtime: docState.mtime, fromDisk: true } });
      docState.mtime = r.mtime;
    } catch (err) {
      if (err.data?.conflict) { docState.diskMtime = err.data.mtime; docState.reask = true; return; }
      toast('Erreur d\'enregistrement : ' + err.message, 4000);
      return;
    }
    docState.handle.load(disk.bytes);
    docState.dirty = false;
    setDocSave('saved');
    toast('Version du disque reprise (la tienne est dans l\'historique)', 3200);
  } finally {
    docState.conflict = false;
    if (docState.reask) { docState.reask = false; if (docState.handle) askDocConflict(); } // it changed again meanwhile
  }
});
// Claude edits the open file (id: the note sent with the message). Word: edits saved first, read-only with a banner,
// reloaded when it is done. Excel / PowerPoint: nothing to save, the banner, then the preview of the new state
async function docClaudeStart(id) {
  if (id && window.OfficeEdit?.isOpen(id)) return OfficeEdit.claudeStart(); // in its editor: saved first, then read-only
  if (id && id === pvState.id) {
    if (pvState.mode === 'cloud') return false; // online only: Claude cannot edit it, no banner
    if (pvState.mode === 'grid') { await SheetGrid.settle(); SheetGrid.readonly(true); } // what was typed is written first, then no typing
    pvState.claudeBusy = true;
    $('#docBanner').classList.remove('hidden');
    return true;
  }
  if (!id || id !== docState.id) return false;
  await flushDocSave();
  if (!docState.handle) return false;
  docState.claudeBusy = true;
  docState.handle.setReadOnly(true);
  $('#docBanner').classList.remove('hidden');
  return true;
}
async function docClaudeEnd() {
  if (window.OfficeEdit?.isClaudeBusy()) return OfficeEdit.claudeEnd();
  if (pvState.claudeBusy) return previewClaudeEnd();
  if (!docState.claudeBusy) return;
  docState.claudeBusy = false;
  $('#docBanner').classList.add('hidden');
  if (!docState.handle) return;
  docState.handle.setReadOnly(false);
  let fresh;
  try { fresh = await api('/api/note?id=' + encodeURIComponent(docState.id)); } catch { return; }
  if (!docState.handle || fresh.mtime === docState.mtime) return;
  renderDocInfo(fresh);
  if (fresh.textStatus === 'pending' || fresh.textStatus === 'cloud') return; // pending: its 'change' event reloads it
  if (docState.dirty) { docState.diskMtime = fresh.mtime; askDocConflict(); } else await reloadDoc();
}
async function previewClaudeEnd() {
  pvState.claudeBusy = false;
  window.SheetGrid?.readonly(false);
  $('#docBanner').classList.add('hidden');
  const id = pvState.id;
  let fresh;
  try { fresh = await api('/api/note?id=' + encodeURIComponent(id)); } catch { return; }
  if (pvState.id !== id || pvState.claudeBusy || state.current?.id !== id) return; // left, or asked again meanwhile
  state.current.data = fresh;
  showDoc(fresh); // a new mtime: the preview of the new state (the same: nothing to do)
}
// a mail or a calendar event: header + text, read-only
const driveTexts = new Map(); // id → what « Lire le contenu » returned, for this session only

// ---------- a mail's attachments: listed by the sync, fetched from the mailbox at the click ----------
const ATT_MIME = {
  'application/pdf': '.pdf', 'text/plain': '.txt', 'text/csv': '.csv', 'text/html': '.html', 'text/markdown': '.md',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx', 'application/vnd.oasis.opendocument.text': '.odt',
  'application/vnd.oasis.opendocument.spreadsheet': '.ods', 'application/vnd.oasis.opendocument.presentation': '.odp', 'application/json': '.json',
};
const ATT_KNOWN = /^\.(pdf|docx|xlsx|pptx|odt|ods|odp|txt|csv|md|json|html?)$/; // as lib/docs.js READABLE_EXT
// the same rule as lib/docs.js attachmentExt: the end of the name when Cortex knows it, else the MIME type
const attExt = (a) => {
  const e = ((/\.[^./\\]+$/.exec(a.name) || [])[0] || '').toLowerCase();
  return ATT_KNOWN.test(e) ? e : ATT_MIME[String(a.type || '').toLowerCase()] || e;
};
const ATT_KINDS = { '.pdf': 'PDF', '.docx': 'Word', '.xlsx': 'Excel', '.pptx': 'PowerPoint', '.odt': 'LibreOffice', '.ods': 'LibreOffice', '.odp': 'LibreOffice', '.txt': 'Texte', '.csv': 'CSV', '.md': 'Markdown', '.zip': 'Archive', '.ics': 'Invitation' };
const attKind = (a) => ATT_KINDS[attExt(a)] || (/^image\//.test(a.type) ? 'Image' : /^\.[a-z0-9]{1,6}$/.test(attExt(a)) ? attExt(a).slice(1).toUpperCase() : 'Fichier');
const canReadAtt = (a) => ATT_KNOWN.test(attExt(a)) || /^text\//.test(a.type);
const canKeepAtt = (a) => /^\.(pdf|docx|xlsx|pptx|odt|ods|odp|txt|csv|md)$/.test(attExt(a)); // as lib/accounts.js attachmentSave
const attTexts = new Map(); // « mail id|n » → what « Lire » returned, for this session only (never on the disk)
function wireAttachments(note) {
  const list = $('#docBody .mail-att');
  const out = $('#attText');
  const here = () => state.current?.id === note.id && out.isConnected;
  const show = (n, r) => {
    out.classList.remove('hidden');
    out.innerHTML = `<div class="mail-att-title">${icon('clip')}<b>${esc(r.name)}</b><button type="button" class="btn-ghost small" data-att-close>Fermer</button></div>`
      + (r.note ? `<i>${esc(r.note)}</i>\n\n` : '') + esc(r.text || '') + (r.truncated ? '\n\n<i>Texte coupé ici : la fin est trop longue pour être affichée.</i>' : '');
    list.querySelectorAll('.mail-att-row').forEach((row) => row.classList.toggle('on', row.dataset.n === String(n)));
  };
  out.addEventListener('click', (e) => {
    if (!e.target.closest('[data-att-close]')) return;
    out.classList.add('hidden');
    list.querySelectorAll('.mail-att-row.on').forEach((row) => row.classList.remove('on'));
  });
  list.addEventListener('click', async (e) => {
    const row = e.target.closest('.mail-att-row');
    const btn = e.target.closest('button');
    if (!row || !btn || btn.disabled) return;
    const n = Number(row.dataset.n);
    const att = note.mail.att[n];
    const label = btn.innerHTML;
    if (btn.matches('[data-att-read]')) {
      const key = note.id + '|' + n;
      if (attTexts.has(key)) return show(n, attTexts.get(key));
      btn.disabled = true;
      btn.textContent = 'Lecture…';
      try {
        const r = await api('/api/mail/attachment/read', { method: 'POST', body: { id: note.id, n } });
        attTexts.set(key, r);
        if (attTexts.size > 20) attTexts.delete(attTexts.keys().next().value);
        if (here()) show(n, r);
      } catch (err) {
        if (here()) show(n, { name: att.name, note: err.message });
      } finally { btn.disabled = false; btn.innerHTML = label; }
    } else if (btn.matches('[data-att-save]')) {
      btn.disabled = true;
      btn.textContent = 'Rangement…';
      try {
        const r = await api('/api/mail/attachment/save', { method: 'POST', body: { id: note.id, n } });
        await loadNotes();
        const name = r.id.split('/').pop();
        toast(`« ${name} » est rangée dans ${r.folder}${r.renamed ? ' (sous ce nom : le sien était déjà pris)' : ''}.`, 7000, { label: 'Ouvrir', run: () => openNote(r.id, { pin: true }) });
        btn.textContent = 'Rangée dans tes notes';
      } catch (err) {
        toastError(err, null, 'Pas rangée : ');
        btn.disabled = false; btn.innerHTML = label;
      }
    }
  });
}
function showItem(note) {
  $('#docPane').classList.remove('hidden');
  $('#docHistory').classList.add('hidden');
  $('#docExport').classList.add('hidden');
  $('#docEditor').classList.add('hidden');
  $('#docBanner').classList.add('hidden');
  $('#docBody').classList.remove('hidden');
  $('#docOpen').classList.add('hidden');
  $('#docReveal').classList.add('hidden');
  const body = $('#docBody');
  body.className = 'doc-body';
  const row = (k, v) => (v ? `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>` : '');
  if (note.kind === 'remote') {
    const r = note.remote || {};
    $('#docInfo').innerHTML = `<b>Sur un autre PC</b> · ${esc(r.machine || '')}`;
    const text = note.content.split('\n\n').slice(1).join('\n\n');
    body.innerHTML = `<dl class="mail-head">${row('PC', r.machine)}${row('Chemin', r.path)}${row('Modifié', note.mtime ? new Date(note.mtime).toLocaleDateString('fr-FR', { dateStyle: 'long' }) : '')}${row('Liste publiée', r.seen ? new Date(r.seen).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '')}</dl>
      <div class="mail-body">${text ? esc(text) + '…' : `<i>Ce fichier n'est pas sur ce PC. Ouvre-le depuis « ${esc(r.machine || 'l\'autre PC')} ».</i>`}</div>`;
  } else if (note.kind === 'drive') {
    const d = { ...note.drive };
    if (!/^https:\/\/(drive|docs)\.google\.com\//.test(d.link || '')) d.link = '';
    $('#docInfo').innerHTML = `<b>Google Drive</b> · ${esc(d.account || '')}${d.shared ? ' · partagé avec toi' : ''}`;
    body.innerHTML = `<dl class="mail-head">${row('Type', d.type)}${row('Propriétaire', d.owner)}${row('Partagé par', d.shared ? d.sharedBy : '')}${row('Dossier', d.folder)}${row('Modifié', d.modified ? new Date(d.modified).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' }) : '')}${row('Taille', d.size ? fmtSize(d.size) : '')}</dl>
      <div class="drive-act"><button type="button" class="btn-primary" id="driveRead">Lire le contenu</button>${d.link ? '<button type="button" class="btn-ghost" id="driveOpen">Ouvrir dans Google Drive</button>' : ''}</div>
      <div class="mail-body" id="driveText"><i>Le contenu de ce fichier n'est pas dans Cortex : il se lit chez Google, quand tu le demandes.</i></div>`;
    const show = (r) => {
      $('#driveText').innerHTML = (r.note ? `<i>${esc(r.note)}</i>\n\n` : '') + (esc(r.text) || (r.note ? '' : '<i>(aucun texte dans ce fichier)</i>')) + (r.truncated ? '\n\n<i>Texte coupé : la suite se lit dans Google Drive.</i>' : '');
      $('#driveRead').textContent = 'Relire';
    };
    if (driveTexts.has(note.id)) show(driveTexts.get(note.id)); // read earlier in this session: kept in memory only
    if (d.link) $('#driveOpen').onclick = () => (desktop ? desktop.openExternal(d.link) : window.open(d.link, '_blank', 'noopener'));
    $('#driveRead').onclick = async () => {
      const btn = $('#driveRead');
      btn.disabled = true;
      btn.textContent = 'Lecture…';
      try {
        const r = await api('/api/drive/read', { method: 'POST', body: { id: note.id } });
        driveTexts.set(note.id, r);
        if (driveTexts.size > 20) driveTexts.delete(driveTexts.keys().next().value);
        if (state.current?.id === note.id && $('#driveText')) show(r);
      } catch (err) {
        if (state.current?.id === note.id && $('#driveText')) { $('#driveText').innerHTML = `<i>${esc(err.message)}</i>`; btn.textContent = 'Lire le contenu'; }
      } finally { btn.disabled = false; }
    };
  } else if (note.kind === 'mail') {
    const m = note.mail || {};
    $('#docInfo').innerHTML = `<b>Mail</b> · ${esc(m.account || '')} · ${esc(new Date(m.date).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }))}`;
    const text = note.content.split('\n\n').slice(1).join('\n\n'); // after the header lines
    const att = m.att || [];
    body.innerHTML = `<dl class="mail-head">${row('De', m.from)}${row('À', m.to)}${row('Date', new Date(m.date).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' }))}${row('Libellés', (m.labels || []).join(', '))}</dl>
      ${att.length ? `<div class="mail-att" aria-label="Pièces jointes">${att.map((a, n) => `<div class="mail-att-row" data-n="${n}">${icon('clip')}<div class="mail-att-text"><b title="${esc(a.name)}">${esc(a.name)}</b><small>${esc(attKind(a))} · ${fmtSize(a.size || 0)}</small></div>
        ${canReadAtt(a) ? '<button type="button" class="btn-ghost small" data-att-read>Lire</button>' : ''}${canKeepAtt(a) ? `<button type="button" class="btn-ghost small" data-att-save>${icon('note')}Ranger dans mes notes</button>` : ''}</div>`).join('')}</div>
      <div class="mail-body mail-att-body hidden" id="attText"></div>` : ''}
      <div class="mail-body">${esc(text) || '<i>(pas de texte)</i>'}</div>`;
    if (att.length) wireAttachments(note);
  } else {
    const ev = note.event || {};
    $('#docInfo').innerHTML = `<b>Événement</b> · ${esc(ev.calendar || '')}`;
    const s = new Date(ev.start);
    const when = ev.allDay ? s.toLocaleDateString('fr-FR', { dateStyle: 'full' }) + ' (journée)' : s.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' }) + (ev.end ? ' → ' + new Date(ev.end).toLocaleTimeString('fr-FR', { timeStyle: 'short' }) : '');
    const desc = note.content.split('\n\n').slice(1).join('\n\n');
    body.innerHTML = `<dl class="mail-head">${row('Quand', when)}${row('Où', ev.location)}${row('Agenda', ev.calendar)}</dl><div class="mail-body">${esc(desc)}</div>`;
  }
  body.scrollTop = 0;
  $('#sbWords').textContent = '';
}
$('#docAsk').addEventListener('click', () => {
  aiState.useNote = true;
  setPanel(true);
  setRightTab('ai');
  renderAiCtx();
  $('#aiInput').placeholder = { // Claude edits the open Word, Excel or PowerPoint file
    docx: 'Ex : raccourcis mon expérience chez X, mets les dates en gris…',
    xlsx: 'Ex : mets la colonne C en euros, ajoute un total en bas…',
    pptx: 'Ex : résume la diapo 3 en trois puces, corrige les fautes…',
  }[state.current?.data?.docType] || 'Ex : résume ce document, quels montants y figurent, qu\'est-ce que je dois faire…';
  $('#aiInput').focus();
});
$('#docOpen').addEventListener('click', () => { const f = state.current?.data?.filePath; if (f && desktop?.openFile) desktop.openFile(f); });
$('#docReveal').addEventListener('click', () => {
  const f = state.current?.data?.filePath;
  if (!f) return;
  const dir = f.replace(/[\\/][^\\/]+$/, '');
  if (desktop) desktop.reveal(dir); else toast(dir, 4000);
});
async function readCloudFile(id) {
  try { await api('/api/cloud-read', { method: 'POST', body: { id } }); } catch (e) { toastError(e); return; }
  toast('Téléchargement et lecture en cours… (le texte arrive tout seul)', 3000);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cloud-read]');
  if (b && state.current) { b.disabled = true; b.textContent = 'Téléchargement…'; readCloudFile(state.current.id); }
});

// drop a PDF anywhere (except on the editor) -> added to the folder you're looking at
async function importFiles(files) {
  for (const file of files) {
    if (!/\.pdf$/i.test(file.name)) { toast('Seuls les PDF s\'importent ici (les images se collent dans une note)'); continue; }
    if (file.size > 60 * 1024 * 1024) { toast(`${file.name} : trop gros (max 60 Mo)`); continue; }
    const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
    try {
      const r = await api('/api/import', { method: 'POST', body: { folder: currentFolder(), name: file.name, data } });
      toast(`« ${file.name} » ajouté au cerveau`);
      await loadNotes();
      openNote(r.id);
    } catch (e) { toast('Import impossible : ' + e.message, 3500); }
  }
}
const hasPdf = (e) => [...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file' && (i.type === 'application/pdf' || i.type === ''));
document.addEventListener('dragover', (e) => {
  if (!hasPdf(e) || e.target.closest?.('#editor')) return;
  e.preventDefault();
  document.body.classList.add('drop-pdf');
});
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop-pdf'); });
document.addEventListener('drop', (e) => {
  document.body.classList.remove('drop-pdf');
  if (e.defaultPrevented || e.target.closest?.('#editor')) return;
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  importFiles(files);
});
$$('#modeSeg button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
async function renderStats() {
  const s = await api('/api/stats');
  const mine = state.notes.filter((n) => !n.isTemplate && !HIDDEN_LOCAL.has(n.id.split('/')[0])).length; // without the index pages Cortex writes
  $('#stats').innerHTML = mine ? `<span><b>${mine}</b> note${mine > 1 ? 's' : ''}</span><span><b>${s.links}</b> lien${s.links > 1 ? 's' : ''}</span><span><b>${s.tags.length}</b> tag${s.tags.length > 1 ? 's' : ''}</span>` : '';
}

// sync scroll editor -> preview in split mode
$('#editor').addEventListener('scroll', () => {
  if (state.mode !== 'split') return;
  const ed = $('#editor');
  const pv = $('#preview');
  const ratio = ed.scrollTop / Math.max(1, ed.scrollHeight - ed.clientHeight);
  pv.scrollTop = ratio * (pv.scrollHeight - pv.clientHeight);
});

// ---------------- create / rename / delete ----------------
async function createNote(name, { folder = null, template = null } = {}) {
  let id = name.trim().replace(/\.md$/i, '');
  if (!id.includes('/') && folder) id = folder + '/' + id;
  try {
    await api('/api/note', { method: 'POST', body: { id, template } });
  } catch (e) {
    if (!/existe/.test(e.message)) return toastError(e);
  }
  await loadNotes();
  await openNote(id, { pin: true });
  const ed = $('#editor');
  if (state.current?.id === id && state.mode !== 'read' && ed.offsetParent) { // a new note: the caret is in it, ready to type
    ed.focus();
    ed.setSelectionRange(ed.value.length, ed.value.length);
  }
}
async function openNewModal(folder) {
  state.templates = await api('/api/templates');
  const curFolder = folder ?? state.current?.data?.folder ?? '';
  $('#newFolder').innerHTML = ['', ...state.folders.filter((f) => !f.startsWith('_'))].map((f) => `<option value="${esc(f)}" ${f === curFolder ? 'selected' : ''}>${f ? esc(f) : 'Mes notes (sans dossier)'}</option>`).join('');
  $('#newTemplate').innerHTML = '<option value="">— Aucun —</option>' + state.templates.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  $('#newTemplate').closest('label').classList.toggle('hidden', !state.templates.length); // no template yet: one field less
  $('#newName').value = '';
  $('#newModal').classList.remove('hidden');
  $('#newName').focus();
}
$('#newForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#newModal').classList.add('hidden');
  await createNote($('#newName').value, { folder: $('#newFolder').value, template: $('#newTemplate').value || null });
});
$$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('.modal').classList.add('hidden')));
$$('.modal:not([data-sticky])').forEach((m) => m.addEventListener('mousedown', (e) => { if (e.target === m) m.classList.add('hidden'); })); // data-sticky: a choice is required

// A name to type. The application (Electron) shows no prompt(): it returns nothing and the button seems dead,
// so the page asks itself. Resolves to the trimmed text, or null (Annuler, Échap, click beside).
let askDone = null;
// type: 'password' for a secret (emptied when the window closes), 'url'
function askText({ title, label = '', value = '', ok = 'OK', hint = '', placeholder = '', type = 'text' }) {
  if (askDone) askDone(null); // one question at a time
  $('#askHeading').textContent = title;
  $('#askLabel').textContent = label;
  $('#askLabel').classList.toggle('hidden', !label);
  $('#askHint').textContent = hint;
  $('#askHint').classList.toggle('hidden', !hint);
  $('#askOk').textContent = ok;
  const input = $('#askInput');
  input.type = type;
  input.autocomplete = type === 'password' ? 'new-password' : 'off';
  input.value = value;
  input.placeholder = placeholder;
  const back = document.activeElement;
  $('#askModal').classList.remove('hidden');
  input.focus();
  // the name is selected, not the folder before it nor an extension after it
  const start = value.lastIndexOf('/') + 1;
  const ext = /\.[A-Za-z0-9]{2,5}$/.exec(value.slice(start));
  if (type !== 'url') input.setSelectionRange(start, value.length - (ext ? ext[0].length : 0)); // (a url field has no selection)
  return new Promise((resolve) => {
    askDone = (v) => {
      askDone = null;
      $('#askModal').classList.add('hidden');
      input.value = ''; // a password typed here does not stay in the page
      input.type = 'text';
      if (back && back !== document.body && document.contains(back)) back.focus();
      resolve(v);
    };
  });
}
$('#askForm').addEventListener('submit', (e) => { e.preventDefault(); askDone?.($('#askInput').value.trim() || null); });
$('#askCancel').addEventListener('click', () => askDone?.(null));
$('#askModal').addEventListener('mousedown', (e) => { if (e.target.id === 'askModal') askDone?.(null); });
$('#askModal').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); askDone?.(null); } }); // the window behind stays open

async function renameNote(from, to) {
  try {
    if (state.current?.id === from && state.current.dirty) await save();
    if (docState.id === from) { // a Word document: its edits go to the file before it moves
      await flushDocSave();
      if (docState.dirty) { toast('Renommage annulé : le document n\'a pas pu être enregistré' + (docState.lastError ? ' (' + docState.lastError + ')' : ''), 4000); return; }
    }
    const r = await api('/api/rename', { method: 'POST', body: { from, to } });
    toast(`Renommé${r.updated.length ? ` · ${r.updated.length} lien(s) mis à jour` : ''}`);
    Tabs.rename(tabs, from, to); // its tab follows it
    if (sideState.id === from) openSide(to);
    await loadNotes();
    if (state.current?.id === from) openNote(to, { push: true }); else renderTabs();
  } catch (e) { toast('Erreur : ' + e.message); }
}
async function promptRename(id) {
  const to = await askText({ title: 'Renommer ou déplacer', label: 'Dossier et nom', value: id, ok: 'Renommer', hint: 'Pour la déplacer, écris le dossier devant son nom : « Cours/Maths/Exercices ».' });
  if (to && to !== id) renameNote(id, to.replace(/\.md$/i, ''));
}
$('#title').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('#title').blur(); }
  if (e.key === 'Escape') { if (!$('#title').readOnly) $('#title').value = state.current.id.split('/').pop(); $('#title').blur(); }
});
$('#title').addEventListener('blur', () => {
  if ($('#title').readOnly) return; // a mail, an event, a Drive file: nothing to rename
  const cur = state.current;
  const name = $('#title').value.trim().replace(/[\\/:*?"<>|]/g, '-');
  if (!cur || !name || name === cur.id.split('/').pop()) { if (cur) $('#title').value = cur.id.split('/').pop(); return; }
  renameNote(cur.id, (cur.data.folder ? cur.data.folder + '/' : '') + name);
});
// to the trash at once, without a question: « Annuler » in the message puts it back, and so does the trash
// (menu of the folder of notes → Corbeille)
async function deleteNote(id) {
  // what was typed and not written yet goes into the file first: the trash and « Annuler » give it back
  let unsaved = false;
  if (state.current?.id === id && state.current.dirty) { await save(); unsaved = Boolean(state.current?.dirty); }
  if (docState.id === id) { await flushDocSave(); unsaved ||= Boolean(docState.dirty); }
  if (window.OfficeEdit?.isOpen(id) && OfficeEdit.isDirty()) unsaved ||= !(await OfficeEdit.save());
  if (pvState.id === id) await window.SheetGrid?.settle();
  if (unsaved && !confirm(`« ${id.split('/').pop()} » n'a pas pu être enregistré. Le mettre quand même à la corbeille ? Tes dernières modifications seront perdues, même avec « Annuler ».`)) return;
  let r;
  try { r = await api('/api/note?id=' + encodeURIComponent(id), { method: 'DELETE' }); } catch (e) { toastError(e, null, 'Pas supprimée : '); return; }
  if (docState.id === id) dropDocEditor(); // nothing more to save into a deleted document
  if (pvState.id === id) closeDocPreview();
  dropTab(id); // its tab goes with it: the next one comes on screen, or the dashboard
  if (sideState.id === id) closeSide();
  await loadNotes();
  toast(`« ${id.split('/').pop()} » est dans la corbeille.`, 8000, r.key ? { label: 'Annuler', run: () => restoreFromTrash(r.key) } : null);
}
async function restoreFromTrash(key) {
  try {
    const r = await api('/api/trash/restore', { method: 'POST', body: { key } });
    await loadNotes();
    if (!$('#trashModal').classList.contains('hidden')) renderTrash();
    const name = r.id.split('/').pop();
    const where = r.id.includes('/') ? ` dans ${prettyPath(r.id.slice(0, r.id.lastIndexOf('/')))}` : '';
    toast(r.renamed ? `Remise${where} sous le nom « ${name} » (le nom était repris).` : `« ${name} » est revenue à sa place${where}.`, 6000, { label: 'Ouvrir', run: () => openNote(r.id) });
  } catch (e) { toastError(e); }
}

// ---------- the trash ----------
async function openTrash() {
  $('#trashModal').classList.remove('hidden');
  await renderTrash();
  $('#trashModal [data-close]').focus();
}
async function renderTrash() {
  const list = $('#trashList');
  let items;
  try { items = (await api('/api/trash')).items; } catch (e) { list.innerHTML = `<p class="trash-empty">${esc(e.message)}</p>`; return; }
  $('#trashCount').textContent = items.length ? `${items.length} élément${items.length > 1 ? 's' : ''}` : '';
  $('#trashEmpty').hidden = !items.length;
  if (!items.length) { list.innerHTML = '<p class="trash-empty">La corbeille est vide.</p>'; return; }
  list.innerHTML = items.map((it) => {
    const where = it.placeKnown ? (it.folder ? `dans ${esc(prettyPath(it.folder))}` : 'dans tes notes') : "à la racine (dossier d'origine inconnu)";
    const kind = it.ext && it.ext !== '.md' ? ` · ${esc(it.ext.slice(1).toUpperCase())}` : '';
    return `<div class="trash-row" data-key="${esc(it.key)}">
      ${icon('note')}
      <div class="trash-text"><b title="${esc(it.id)}">${esc(it.name)}</b><small>${ago(it.deleted)} · ${where}${kind}</small></div>
      <button type="button" class="btn-ghost small" data-restore>${icon('restore')}Remettre à sa place</button>
      <button type="button" class="icon-btn small danger" data-forever title="Supprimer définitivement" aria-label="Supprimer définitivement « ${esc(it.name)} »">${icon('trash')}</button>
    </div>`;
  }).join('');
}
$('#trashList').addEventListener('click', async (e) => {
  const row = e.target.closest('.trash-row');
  if (!row) return;
  const key = row.dataset.key;
  if (e.target.closest('[data-restore]')) return restoreFromTrash(key);
  if (e.target.closest('[data-forever]')) {
    const name = row.querySelector('b').textContent;
    if (!confirm(`Supprimer définitivement « ${name} » ?\nCe n'est pas annulable.`)) return;
    try { await api('/api/trash/delete', { method: 'POST', body: { key } }); } catch (err) { toastError(err); }
    renderTrash();
  }
});
$('#trashEmpty').addEventListener('click', async () => {
  const n = $$('#trashList .trash-row').length;
  if (!confirm(`Vider la corbeille ?\n${n > 1 ? `Les ${n} éléments seront supprimés` : "L'élément sera supprimé"} définitivement. Ce n'est pas annulable.`)) return;
  try { const r = await api('/api/trash/delete', { method: 'POST', body: { all: true } }); toast(`Corbeille vidée (${r.deleted} élément${r.deleted > 1 ? 's' : ''}).`); } catch (err) { toastError(err); }
  renderTrash();
});
async function newFolder(parent = '') {
  const name = await askText({ title: parent ? `Nouveau dossier dans « ${parent.split('/').pop()} »` : 'Nouveau dossier', label: 'Nom du dossier', value: parent ? parent + '/' : '', ok: 'Créer', placeholder: 'ex : Cours/Maths' });
  const path = name && name.replace(/\/+$/, '');
  if (!path || path === parent) return;
  try { await api('/api/folder', { method: 'POST', body: { path } }); } catch (e) { toast('Impossible : ' + e.message, 4000); return; }
  await loadNotes();
  toast(`Dossier « ${path.split('/').pop()} » créé`);
}
$('#btnNewFolder').addEventListener('click', () => newFolder());
$('#btnDelete').addEventListener('click', () => state.current && deleteNote(state.current.id));

// ---------------- export ----------------
function cleanForPlatform(src) {
  let { body } = splitFrontmatter(src);
  body = body.replace(/!\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, (_, t) => `[image: ${t.split('/').pop()}]`);
  body = body.replace(/\[\[([^\]|#]+)(#[^\]|]*)?(\|([^\]]*))?\]\]/g, (_, t, a, __, alias) => alias || t.split('/').pop());
  body = body.replace(/^>\s*\[!(\w+)\][+-]?\s*(.*)$/gm, (_, type, title) => `> **${title || type.toUpperCase()}**`);
  return body.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
$('#btnCopy').addEventListener('click', async () => {
  await navigator.clipboard.writeText(cleanForPlatform($('#editor').value));
  toast('Markdown propre copié (sans frontmatter ni [[liens]])');
});
$('#btnPrint').addEventListener('click', () => {
  renderPreview();
  setTimeout(() => window.print(), 150);
});
let themeBeforePrint = null;
window.addEventListener('beforeprint', () => { themeBeforePrint = document.documentElement.dataset.theme; document.documentElement.dataset.theme = 'light'; });
window.addEventListener('afterprint', () => { if (themeBeforePrint) document.documentElement.dataset.theme = themeBeforePrint; });

// ---------------- editor helpers ----------------
function wrapSel(before, after = before, placeholder = '') {
  const ed = $('#editor');
  const { selectionStart: s, selectionEnd: e, value } = ed;
  const sel = value.slice(s, e) || placeholder;
  ed.setRangeText(before + sel + after, s, e, 'end');
  if (!value.slice(s, e)) ed.setSelectionRange(s + before.length, s + before.length + sel.length);
  ed.focus();
  ed.dispatchEvent(new Event('input'));
}
function insertBlock(text) {
  const ed = $('#editor');
  const s = ed.selectionStart;
  const prefix = s > 0 && ed.value[s - 1] !== '\n' ? '\n\n' : '';
  ed.setRangeText(prefix + text, s, ed.selectionEnd, 'end');
  ed.focus();
  ed.dispatchEvent(new Event('input'));
}
function linePrefix(prefix) {
  const ed = $('#editor');
  const s = ed.value.lastIndexOf('\n', ed.selectionStart - 1) + 1;
  ed.setRangeText(prefix, s, s, 'end');
  ed.focus();
  ed.dispatchEvent(new Event('input'));
}
const FORMATS = {
  h2: () => linePrefix('## '),
  bold: () => wrapSel('**', '**', 'gras'),
  italic: () => wrapSel('*', '*', 'italique'),
  code: () => wrapSel('`', '`', 'code'),
  codeblock: () => wrapSel('\n```http\n', '\n```\n', 'GET / HTTP/1.1'),
  link: () => { wrapSel('[[', ']]', ''); updateAutocomplete(); },
  task: () => linePrefix('- [ ] '),
  table: () => insertBlock('| Colonne | Colonne |\n| --- | --- |\n|  |  |\n'),
};
$('#toolbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fmt]');
  if (!b) return;
  const f = b.dataset.fmt;
  if (f.startsWith('callout:')) {
    const type = f.split(':')[1];
    const titles = { critical: 'Sévérité : Critical', high: 'Sévérité : High', medium: 'Sévérité : Medium', low: 'Sévérité : Low', note: 'Note', warning: 'Attention' };
    return insertBlock(`> [!${type}] ${titles[type] || ''}\n> \n`);
  }
  FORMATS[f]?.();
});
$('#editor').addEventListener('keydown', (e) => {
  if (acState.open && handleAcKey(e)) return;
  const ed = e.target;
  if (e.key === 'Tab') {
    e.preventDefault();
    ed.setRangeText('  ', ed.selectionStart, ed.selectionEnd, 'end');
    ed.dispatchEvent(new Event('input'));
  } else if (e.key === 'Enter' && !e.shiftKey) {
    // continue lists / tasks / quotes
    const s = ed.selectionStart;
    const lineStart = ed.value.lastIndexOf('\n', s - 1) + 1;
    const line = ed.value.slice(lineStart, s);
    const m = line.match(/^(\s*)([-*+]\s+\[[ xX]\]\s+|[-*+]\s+|(\d+)\.\s+|>\s?)(.*)$/);
    if (!m) return;
    e.preventDefault();
    if (!m[4].trim()) { ed.setRangeText('', lineStart, s, 'end'); ed.dispatchEvent(new Event('input')); return; }
    let marker = m[2];
    if (m[3]) marker = Number(m[3]) + 1 + '. ';
    else marker = marker.replace(/\[[xX]\]/, '[ ]');
    ed.setRangeText('\n' + m[1] + marker, s, ed.selectionEnd, 'end');
    ed.dispatchEvent(new Event('input'));
  } else if (e.ctrlKey && !e.shiftKey && ['b', 'i', 'k'].includes(e.key.toLowerCase())) {
    e.preventDefault();
    FORMATS[{ b: 'bold', i: 'italic', k: 'link' }[e.key.toLowerCase()]]();
  } else if (e.key === '[' && ed.value[ed.selectionStart - 1] === '[' && ed.selectionStart === ed.selectionEnd) {
    // auto-close [[ ]]
    e.preventDefault();
    const s = ed.selectionStart;
    ed.setRangeText('[]]', s, s, 'start');
    ed.setSelectionRange(s + 1, s + 1);
    ed.dispatchEvent(new Event('input'));
  }
});
// paste / drop images -> _assets
async function uploadImage(file) {
  const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
  const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
  const name = file.name && file.name !== 'image.png' ? file.name : `capture-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.${ext}`;
  const { path } = await api('/api/asset', { method: 'POST', body: { name, data } });
  insertBlock(`![[${path}]]\n`);
  toast('Image ajoutée dans _assets/');
}
$('#editor').addEventListener('paste', (e) => {
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
  if (file) { e.preventDefault(); uploadImage(file); }
});
$('#editor').addEventListener('drop', (e) => {
  const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
  if (file) { e.preventDefault(); uploadImage(file); }
});

// ---------------- autocomplete [[ and # ----------------
const acState = { open: false, items: [], sel: 0, start: 0, kind: 'link' };
function caretCoords(ta, pos) {
  const div = document.createElement('div');
  const cs = getComputedStyle(ta);
  for (const p of ['boxSizing', 'width', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderLeftWidth', 'tabSize', 'wordSpacing', 'textIndent']) div.style[p] = cs[p];
  Object.assign(div.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', top: '0', left: '-9999px' });
  div.textContent = ta.value.slice(0, pos);
  const span = document.createElement('span');
  span.textContent = ta.value.slice(pos, pos + 1) || '.';
  div.appendChild(span);
  document.body.appendChild(div);
  const r = { top: span.offsetTop, left: span.offsetLeft, height: parseFloat(cs.lineHeight) || 20 };
  div.remove();
  return r;
}
function updateAutocomplete() {
  const ed = $('#editor');
  const pos = ed.selectionStart;
  const before = ed.value.slice(Math.max(0, pos - 200), pos);
  let m = before.match(/\[\[([^\]\[\n|#]*)$/);
  if (m) {
    const q = m[1].toLowerCase();
    let items = state.notes.filter((n) => !n.isTemplate && (n.id.toLowerCase().includes(q))).sort((a, b) => {
      const an = a.id.split('/').pop().toLowerCase(); const bn = b.id.split('/').pop().toLowerCase();
      return (bn.startsWith(q) - an.startsWith(q)) || an.length - bn.length;
    }).slice(0, 8).map((n) => ({ label: n.id.split('/').pop(), hint: n.folder, value: linkNameFor(n.id) }));
    if (q && !resolve(m[1])) items.push({ label: `Créer « ${m[1]} »`, value: m[1], create: true });
    return openAc('link', pos - m[1].length, items);
  }
  m = before.match(/(^|\s)#([\p{L}\p{N}_\-/]+)$/u);
  if (m) {
    const q = m[2].toLowerCase();
    api('/api/tags').then((tags) => {
      const items = tags.filter((t) => t.tag.includes(q) && t.tag !== q).slice(0, 8).map((t) => ({ label: '#' + t.tag, hint: t.count + ' notes', value: t.tag }));
      openAc('tag', pos - m[2].length, items);
    });
    return;
  }
  closeAc();
}
function openAc(kind, start, items) {
  if (!items.length) return closeAc();
  Object.assign(acState, { open: true, items, sel: 0, start, kind });
  const ed = $('#editor');
  const c = caretCoords(ed, ed.selectionStart);
  const rect = ed.getBoundingClientRect();
  const box = $('#autocomplete');
  box.innerHTML = items.map((it, i) => `<div class="ac-item ${i === 0 ? 'sel' : ''} ${it.create ? 'create' : ''}" data-i="${i}">${esc(it.label)}${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</div>`).join('');
  box.style.left = Math.min(rect.left + c.left, innerWidth - 300) + 'px';
  box.style.top = Math.min(rect.top + c.top - ed.scrollTop + c.height + 4, innerHeight - 260) + 'px';
  box.classList.remove('hidden');
}
function closeAc() { acState.open = false; $('#autocomplete').classList.add('hidden'); }
function handleAcKey(e) {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    acState.sel = (acState.sel + (e.key === 'ArrowDown' ? 1 : -1) + acState.items.length) % acState.items.length;
    $$('#autocomplete .ac-item').forEach((el, i) => el.classList.toggle('sel', i === acState.sel));
    return true;
  }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickAc(acState.sel); return true; }
  if (e.key === 'Escape') { e.preventDefault(); closeAc(); return true; }
  return false;
}
function pickAc(i) {
  const it = acState.items[i];
  const ed = $('#editor');
  const pos = ed.selectionStart;
  if (acState.kind === 'link') {
    const closing = ed.value.slice(pos, pos + 2) === ']]';
    ed.setRangeText(it.value + (closing ? '' : ']]'), acState.start, pos, 'end');
    ed.setSelectionRange(acState.start + it.value.length + 2, acState.start + it.value.length + 2);
  } else {
    ed.setRangeText(it.value + ' ', acState.start, pos, 'end');
  }
  closeAc();
  ed.focus();
  ed.dispatchEvent(new Event('input'));
  closeAc();
}
$('#autocomplete').addEventListener('mousedown', (e) => { const it = e.target.closest('[data-i]'); if (it) { e.preventDefault(); pickAc(Number(it.dataset.i)); } });
$('#editor').addEventListener('blur', () => setTimeout(closeAc, 150));
$('#editor').addEventListener('click', closeAc);

// ---------------- quick switcher ----------------
const sw = { items: [], sel: 0 };
function openSwitcher() {
  $('#switcher').classList.remove('hidden');
  $('#switcherInput').value = '';
  renderSwitcher();
  $('#switcherInput').focus();
}
function fuzzy(q, s) {
  q = q.toLowerCase(); s = s.toLowerCase();
  if (s.includes(q)) return 100 - s.indexOf(q) - s.length * 0.1;
  let i = 0; let score = 0;
  for (const c of s) { if (c === q[i]) { i++; score++; } }
  return i === q.length ? score : -1;
}
// Folders + notes matching q (VS Code-like: the name counts more than the path).
// base: '' = everywhere, '~' = own notes, otherwise a folder prefix.
const SYSTEM_TOP = new Set(['Hubs', 'Thèmes', '_templates', '_assets']);
function findEntries(q, base = '', limit = 40) {
  const inBase = (path) => !base || (base === LOCAL ? isLocalId(path) : path === base || path.startsWith(base + '/'));
  const visible = (path) => !SYSTEM_TOP.has(path.split('/')[0]) && !HIDDEN_SPACES.has(path.split('/')[0]);
  const ql = q.toLowerCase().trim();
  const words = ql.split(/[\s/]+/).filter(Boolean);
  // name first (exact > prefix > contains > letters in order); several words = all must be in the path
  const score = (path) => {
    const name = path.split('/').pop().toLowerCase();
    const p = path.toLowerCase();
    if (name === ql) return 300;
    if (name.startsWith(ql)) return 200 - name.length * 0.1;
    if (name.includes(ql)) return 150 - name.indexOf(ql) - name.length * 0.1;
    if (words.length > 1 && words.every((w) => p.includes(w)) && words.some((w) => name.includes(w))) return 100 - p.length * 0.05;
    if (ql.length >= 3) {
      let i = 0;
      for (const c of name) if (c === ql[i]) i++;
      if (i === ql.length && name.length <= ql.length * 3) return 40 - name.length * 0.1;
    }
    return -1;
  };
  const out = [];
  for (const f of state.folders) {
    if (!visible(f) || !inBase(f) || f === base) continue;
    const s = score(f);
    if (s >= 0) out.push({ folder: f, s: s + 5 }); // small bonus: folders first on ties
  }
  for (const n of state.notes) {
    if (!visible(n.id) || !inBase(n.id)) continue;
    const s = score(n.id);
    if (s >= 0) out.push({ id: n.id, s });
  }
  return out.sort((x, y) => y.s - x.s || (x.folder || x.id).length - (y.folder || y.id).length).slice(0, limit);
}
const prettyPath = (path) => {
  const parts = path.split('/');
  if (parts[0].startsWith('@')) parts[0] = spaceName(parts[0]);
  return parts.join(' / ');
};
const FOLDER_ICON = '<svg class="ico" viewBox="0 0 24 24"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>';
const NOTE_ICON = '<svg class="ico" viewBox="0 0 24 24"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/></svg>';

function renderSwitcher() {
  const q = $('#switcherInput').value.trim();
  let items;
  if (!q) items = state.recent.filter((id) => state.byId.has(id)).slice(0, 15).map((id) => ({ id }));
  else items = findEntries(q, '', 40);
  if (q && !resolve(q)) items.push({ create: q });
  sw.items = items; sw.sel = 0;
  $('#switcherList').innerHTML = (!q ? '<div class="sw-hint">Récents · tape pour chercher notes et dossiers</div>' : '') + items.map((it, i) => it.create
    ? `<div class="sw-item create ${i === 0 ? 'sel' : ''}" data-i="${i}">+ Créer la note « ${esc(it.create)} »</div>`
    : it.folder
      ? `<div class="sw-item ${i === 0 ? 'sel' : ''}" data-i="${i}">${FOLDER_ICON}${esc(it.folder.split('/').pop())}<small>${esc(prettyPath(it.folder.split('/').slice(0, -1).join('/')))}</small></div>`
      : `<div class="sw-item ${i === 0 ? 'sel' : ''}" data-i="${i}">${NOTE_ICON}${esc(it.id.split('/').pop())}<small>${esc(prettyPath(state.byId.get(it.id)?.folder || ''))}</small></div>`).join('');
}
function pickSwitcher(i) {
  const it = sw.items[i];
  $('#switcher').classList.add('hidden');
  if (!it) return;
  if (it.create) createNote(it.create, { folder: state.current?.data?.folder });
  else if (it.folder) { switchView('files'); setScope(it.folder); }
  else openNote(it.id, { pin: true }); // picked by name: a tab that stays
}
$('#switcherInput').addEventListener('input', renderSwitcher);
$('#switcherInput').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    sw.sel = (sw.sel + (e.key === 'ArrowDown' ? 1 : -1) + sw.items.length) % Math.max(1, sw.items.length);
    $$('#switcherList .sw-item').forEach((el, i) => el.classList.toggle('sel', i === sw.sel));
    $$('#switcherList .sw-item')[sw.sel]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') { e.preventDefault(); pickSwitcher(sw.sel); }
  else if (e.key === 'Escape') $('#switcher').classList.add('hidden');
});
$('#switcherList').addEventListener('click', (e) => { const it = e.target.closest('[data-i]'); if (it) pickSwitcher(Number(it.dataset.i)); });

// ---------------- right panel tabs + AI chat ("Demander au cerveau") ----------------
const aiState = { chatId: newChatId(), mode: 'chat', busy: false, ctrl: null, useNote: true, useScope: true, useProfile: true, configured: null };
const chatsState = { open: false, timer: null, del: null }; // the list of the conversations kept
const profileState = { exists: false, filled: false, suggestions: [] };
function newChatId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

function setRightTab(tab) {
  store.set('rpTab', tab);
  $$('.rp-tabs [data-rp]').forEach((b) => b.classList.toggle('active', b.dataset.rp === tab));
  $('#rpLinks').classList.toggle('hidden', tab !== 'links');
  $('#rpAI').classList.toggle('hidden', tab !== 'ai');
  $('#layout').classList.toggle('ai-wide', tab === 'ai');
  $('#actAI').classList.toggle('active', tab === 'ai' && state.panel);
  if (tab === 'ai') openAI();
  else if (state.current) renderLocalGraph();
}
$$('.rp-tabs [data-rp]').forEach((b) => b.addEventListener('click', () => setRightTab(b.dataset.rp)));
$('#actAI').addEventListener('click', () => {
  const onAI = store.get('rpTab', 'links') === 'ai';
  if (state.panel && onAI) { setPanel(false); $('#actAI').classList.remove('active'); return; }
  setPanel(true);
  setRightTab('ai');
});

async function aiStatus() {
  const s = await api('/api/ai/status').catch(() => ({ engine: null, account: {}, api: {} }));
  aiState.configured = Boolean(s.engine);
  aiState.status = s;
  const plan = s.account?.plan ? ' · ' + s.account.plan.charAt(0).toUpperCase() + s.account.plan.slice(1) : '';
  $('#aiEngine').textContent = s.engine === 'account' ? 'compte Claude' + plan : s.engine === 'api' ? 'clé API' : '';
  renderModelBtn();
  return s;
}
async function openAI() {
  await loadProfile();
  const s = await aiStatus();
  showAISetup(!s.engine);
  renderAiCtx();
  if (!$('#aiLog').children.length) {
    renderAiEmpty();
    if (s.engine) restoreLastChat();
  }
  if (s.engine) setTimeout(() => $('#aiInput').focus(), 0);
}
function renderAccountBox() {
  const a = aiState.status?.account || {};
  const el = $('#aiAccountState');
  if (!a.installed) {
    el.className = 'ai-account-state';
    el.innerHTML = '<i></i>Claude Code n\'est pas installé sur ce PC.';
    $('#aiLogin').textContent = 'Installer Claude Code';
    $('#aiLogin').dataset.mode = 'install';
  } else if (a.loggedIn) {
    el.className = 'ai-account-state ok';
    el.innerHTML = `<i></i>Connecté${a.email ? ' : ' + esc(a.email) : ''}${a.plan ? ' (' + esc(a.plan) + ')' : ''}`;
    $('#aiLogin').textContent = 'Utiliser l\'assistant';
    $('#aiLogin').dataset.mode = 'ready';
  } else {
    el.className = 'ai-account-state';
    el.innerHTML = '<i></i>Aucun compte Claude connecté à Cortex';
    $('#aiLogin').textContent = 'Se connecter avec Claude';
    $('#aiLogin').dataset.mode = 'login';
  }
  $('#aiLogout').classList.toggle('hidden', !a.loggedIn);
  $('#aiLoginHint').classList.toggle('hidden', Boolean(a.loggedIn) || !a.installed);
}
$('#aiLogout').addEventListener('click', async () => {
  if (!confirm('Déconnecter ce compte Claude de Cortex ?\n(Ça ne touche pas aux autres Claude Code de ce PC.)')) return;
  await api('/api/ai/logout', { method: 'POST' }).catch(() => {});
  aiState.chatId = newChatId();
  aiActions = []; renderActions();
  await aiStatus();
  showAISetup(true);
  toast('Compte Claude déconnecté de Cortex');
});
function showAISetup(on) {
  if (on) closeChats();
  $('#aiSetup').classList.toggle('hidden', !on);
  $('#aiLog').classList.toggle('hidden', on);
  $('#aiCompose').classList.toggle('hidden', on);
  renderAiSense(); // offered once the assistant is connected, not during its set-up
  if (!on) { clearInterval(aiState.poll); return; }
  $('#aiSetupMsg').textContent = '';
  $('#aiSetupMsg').className = 'ai-setup-msg';
  renderAccountBox();
  const browserMode = !desktop;
  $('.ai-key-row').classList.toggle('hidden', browserMode);
  if (!browserMode) desktop.hasApiKey().then((has) => $('#aiKeyClear').classList.toggle('hidden', !has));
  loadWebSettings();
  loadDeduce();
}

// ---------- learn from my mails (off by default, one PC): status, trusted senders, journal ----------
let deduceSt = { enabled: false, running: false, done: 0, total: 0, lastRun: 0, error: null, trusted: [], journal: [] };
async function loadDeduce() {
  const s = await api('/api/deduce').catch(() => null);
  if (s) { deduceSt = s; renderDeduce(); }
}
function renderDeduce() {
  const s = deduceSt;
  $('#aiDeduceOn').checked = s.enabled;
  $('#aiDeduceGo').disabled = !s.enabled || s.running;
  $('#aiDeduceStop').classList.toggle('hidden', !s.running);
  $('#aiDeduceState').textContent = s.running ? `Lecture en cours : ${s.done}/${s.total} mails…`
    : s.error ? `Dernier passage : ${s.error}`
      : s.lastRun ? `Dernier passage : ${new Date(s.lastRun).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}` : (s.enabled ? 'Pas encore lancé' : 'Désactivé');
  $('#aiDeduceTrusted').innerHTML = s.trusted.map((d) => `<span class="ai-web-site">${esc(d)}<button data-dom="${esc(d)}" title="Retirer">✕</button></span>`).join('') || '<span class="ai-hint">Aucun pour l\'instant.</span>';
  const j = s.journal || [];
  $('#aiDeduceJournal').innerHTML = j.slice(0, 50).map((e) => `<div class="ai-jline" data-jid="${esc(e.id)}">
    <span class="ai-jwhen">${esc(new Date(e.at).toLocaleDateString('fr-FR'))}</span>
    <span class="ai-jfact"><a href="#" data-open="${esc(e.target)}">${esc(e.target.replace(/^Moi\//, ''))}</a> · ${e.kind ? `<i>${esc(e.kind)}</i> ` : ''}${esc(e.fact)}${e.source ? ` <a href="#" data-open="${esc(e.source)}" title="Mail source">↗</a>` : ''}</span>
    <button data-undo="${esc(e.id)}" class="link-btn">Annuler</button></div>`).join('') || '<span class="ai-hint">Rien pour l\'instant.</span>';
}
function onDeduceEvent(st) { deduceSt = { ...deduceSt, ...st }; if (!st.running) loadDeduce(); else renderDeduce(); }
$('#aiDeduceOn').addEventListener('change', async () => {
  try { deduceSt = { ...deduceSt, ...(await api('/api/deduce/enable', { method: 'POST', body: { enabled: $('#aiDeduceOn').checked } })) }; renderDeduce(); } catch (e) { toastError(e); }
});
$('#aiDeduceGo').addEventListener('click', async () => { try { await api('/api/deduce/run', { method: 'POST' }); } catch (e) { toastError(e); } });
$('#aiDeduceStop').addEventListener('click', () => api('/api/deduce/stop', { method: 'POST' }).catch(() => {}));
async function saveTrusted(domains) {
  try {
    const before = (deduceSt.trusted || []).length;
    deduceSt = { ...deduceSt, ...(await api('/api/deduce/trusted', { method: 'POST', body: { domains } })) };
    renderDeduce();
    if (domains.length > before && deduceSt.trusted.length <= before) toast('Une messagerie publique (gmail.com, outlook.fr…) ne peut pas être de confiance : tout le monde peut écrire depuis', 4500);
  } catch (e) { toastError(e); }
}
$('#aiDeduceTrusted').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-dom]');
  if (b) saveTrusted(deduceSt.trusted.filter((d) => d !== b.dataset.dom));
});
$('#aiDeduceAddBtn').addEventListener('click', async () => {
  const v = $('#aiDeduceAdd').value.trim();
  if (!v) return;
  const before = deduceSt.trusted.length;
  await saveTrusted([...deduceSt.trusted, v]);
  if (deduceSt.trusted.length === before) toast('Ce n\'est pas un nom de domaine valide (ex. maregie.fr), ou il est déjà dans la liste');
  else $('#aiDeduceAdd').value = '';
});
$('#aiDeduceAdd').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#aiDeduceAddBtn').click(); });
$('#aiDeduceJournal').addEventListener('click', async (e) => {
  const o = e.target.closest('[data-open]');
  if (o) { e.preventDefault(); openNote(o.dataset.open); return; }
  const u = e.target.closest('[data-undo]');
  if (!u) return;
  u.disabled = true;
  try { const r = await api('/api/profile/undo', { method: 'POST', body: { id: u.dataset.undo } }); toast(r.removed ? 'Retiré de ton profil' : 'Déjà retiré'); } catch (err) { toastError(err); }
  loadDeduce();
});

// ---------- the assistant on the web: on/off + sites it may read ----------
let webCfg = { enabled: true, sites: [] };
async function loadWebSettings() {
  webCfg = await api('/api/web').catch(() => webCfg);
  renderWebSettings();
}
function renderWebSettings() {
  $('#aiWebOn').checked = webCfg.enabled;
  $('#aiWebSites').innerHTML = webCfg.sites.map((s) => `<span class="ai-web-site">${esc(s)}<button data-site="${esc(s)}" title="Retirer ce site">✕</button></span>`).join('') || '<span class="ai-hint">Aucun site : l\'assistant ne lira aucune page.</span>';
}
async function saveWebSettings(next) {
  try { webCfg = await api('/api/web', { method: 'POST', body: next }); renderWebSettings(); } catch (e) { toastError(e); }
}
$('#aiWebOn').addEventListener('change', () => saveWebSettings({ ...webCfg, enabled: $('#aiWebOn').checked }));
$('#aiWebSites').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-site]');
  if (b) saveWebSettings({ ...webCfg, sites: webCfg.sites.filter((s) => s !== b.dataset.site) });
});
$('#aiWebAddBtn').addEventListener('click', async () => {
  const v = $('#aiWebAdd').value.trim();
  if (!v) return;
  const before = webCfg.sites.length;
  await saveWebSettings({ ...webCfg, sites: [...webCfg.sites, v] });
  if (webCfg.sites.length === before) toast('Ce n\'est pas un nom de site valide (ex. exemple.fr), ou il est déjà dans la liste');
  else $('#aiWebAdd').value = '';
});
$('#aiWebAdd').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#aiWebAddBtn').click(); });
$('#aiLogin').addEventListener('click', async () => {
  const mode = $('#aiLogin').dataset.mode;
  // back to the conversation on screen (its id is kept: emptied, its next questions would go on in it unseen)
  if (mode === 'ready') { showAISetup(false); if (!$('#aiLog .ai-msg')) renderAiEmpty(); $('#aiInput').focus(); return; }
  if (mode === 'install') {
    if (desktop) desktop.openExternal('https://claude.ai/download'); else window.open('https://claude.ai/download', '_blank', 'noopener');
    return;
  }
  let r;
  try { r = await api('/api/ai/login', { method: 'POST' }); } catch (e) { toastError(e); return; }
  await termRun(r.cmd); // sign-in runs in Cortex's terminal, saved in Cortex's own Claude config
  $('#aiAccountState').className = 'ai-account-state wait';
  $('#aiAccountState').innerHTML = '<i></i>Connexion en cours dans le terminal… (suis le lien dans le navigateur)';
  clearInterval(aiState.poll);
  let tries = 0;
  aiState.poll = setInterval(async () => {
    const s = await aiStatus();
    if (s.account?.loggedIn) { clearInterval(aiState.poll); showAISetup(false); if (!$('#aiLog .ai-msg')) renderAiEmpty(); toast('Connecté avec ton compte Claude'); }
    else if (++tries > 100) { clearInterval(aiState.poll); renderAccountBox(); }
  }, 3000);
});
$('#aiSettings').addEventListener('click', () => showAISetup($('#aiSetup').classList.contains('hidden')));
$('#aiConsole').addEventListener('click', (e) => {
  e.preventDefault();
  if (desktop) desktop.openExternal('https://console.anthropic.com/settings/keys');
  else window.open('https://console.anthropic.com/settings/keys', '_blank', 'noopener');
});
$('#aiKeySave').addEventListener('click', async () => {
  const key = $('#aiKey').value.trim();
  if (!key) return;
  const msg = $('#aiSetupMsg');
  const r = await desktop.setApiKey(key);
  $('#aiKey').value = '';
  msg.className = 'ai-setup-msg ' + (r.ok ? 'ok' : 'err');
  msg.textContent = r.ok ? 'Clé enregistrée (chiffrée). Redémarrage du cerveau…' : r.error;
});
$('#aiKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#aiKeySave').click(); });
$('#aiKeyClear').addEventListener('click', async () => {
  if (!confirm('Supprimer la clé API enregistrée sur ce PC ?')) return;
  await desktop.clearApiKey();
});

// ---------- model + effort picker (same feel as the Claude app) ----------
const aiPick = { model: store.get('aiModel', null), effort: store.get('aiEffort', null), effortOpen: false };
const aiModels = () => aiState.status?.models || [];
const aiEfforts = () => aiState.status?.efforts || [];
function aiCurrentModel() {
  const list = aiModels();
  return list.find((m) => m.id === aiPick.model) || list.find((m) => m.isDefault) || list[0] || null;
}
function aiCurrentEffort() {
  const list = aiEfforts();
  return list.find((e) => e.id === aiPick.effort) || list.find((e) => e.id === aiState.status?.defaults?.effort) || list[0] || null;
}
function renderModelBtn() {
  const m = aiCurrentModel();
  const e = aiCurrentEffort();
  $('#aiModelBtn').classList.toggle('hidden', !m);
  $('#aiModelName').textContent = m ? m.label : '';
  $('#aiEffortName').textContent = e ? e.label : '';
}
function renderModelMenu() {
  const cur = aiCurrentModel();
  const eff = aiCurrentEffort();
  const engine = aiState.status?.engine;
  const chev = '<svg class="mi-chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
  const models = aiModels().map((m, i) => {
    const badge = m.badge?.[engine];
    return `<button class="mi" role="menuitemradio" aria-checked="${m.id === cur?.id}" data-model="${esc(m.id)}">
      <span class="mi-main"><span>${esc(m.label)}${m.isDefault ? '<span class="mi-def">Par défaut</span>' : ''}</span>
      ${badge ? `<span class="mi-badge">ⓘ ${esc(badge)}</span>` : `<span class="mi-hint">${esc(m.hint || '')}</span>`}</span>
      <span class="mi-check">${m.id === cur?.id ? '✓' : ''}</span><span class="mi-key">${i + 1}</span></button>`;
  }).join('');
  const efforts = aiPick.effortOpen ? `<div class="mi-sub" role="group" aria-label="Effort">${aiEfforts().map((e) => `
      <button class="mi" role="menuitemradio" aria-checked="${e.id === eff?.id}" data-effort="${esc(e.id)}">
      <span class="mi-main">${esc(e.label)}</span><span class="mi-check">${e.id === eff?.id ? '✓' : ''}</span></button>`).join('')}</div>` : '';
  $('#aiModelMenu').innerHTML = `${models}<div class="mi-sep"></div>
    <button class="mi${aiPick.effortOpen ? ' open' : ''}" data-toggle="effort" aria-expanded="${aiPick.effortOpen}"><span class="mi-main">Effort</span><span class="mi-val">${esc(eff?.label || '')}</span>${chev}</button>${efforts}
    <div class="mi-sep"></div><div class="mi-hint" style="padding:4px 10px 2px">Plus d'effort : réponse plus réfléchie, plus lente et plus chère.</div>`;
}
function setModelMenu(open) {
  $('#aiModelMenu').classList.toggle('hidden', !open);
  $('#aiModelBtn').setAttribute('aria-expanded', String(open));
  if (open) { aiPick.effortOpen = false; renderModelMenu(); $('#aiModelMenu .mi[aria-checked="true"]')?.focus(); }
}
function pickModel(id) {
  aiPick.model = id; store.set('aiModel', id);
  renderModelBtn(); setModelMenu(false); $('#aiInput').focus();
}
$('#aiModelBtn').addEventListener('click', (e) => { e.stopPropagation(); setModelMenu($('#aiModelMenu').classList.contains('hidden')); });
$('#aiModelMenu').addEventListener('click', (e) => {
  e.stopPropagation();
  const b = e.target.closest('.mi');
  if (!b) return;
  if (b.dataset.model) pickModel(b.dataset.model);
  else if (b.dataset.toggle === 'effort') { aiPick.effortOpen = !aiPick.effortOpen; renderModelMenu(); $('#aiModelMenu [data-toggle="effort"]').focus(); }
  else if (b.dataset.effort) {
    aiPick.effort = b.dataset.effort; store.set('aiEffort', b.dataset.effort);
    renderModelBtn(); renderModelMenu(); $(`#aiModelMenu [data-effort="${b.dataset.effort}"]`)?.focus();
  }
});
$('#aiModelMenu').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); setModelMenu(false); $('#aiModelBtn').focus(); return; }
  const n = Number(e.key);
  if (n >= 1 && n <= aiModels().length && !e.ctrlKey && !e.altKey) { e.preventDefault(); pickModel(aiModels()[n - 1].id); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const items = $$('#aiModelMenu .mi');
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  }
});
document.addEventListener('click', () => { if (!$('#aiModelMenu').classList.contains('hidden')) setModelMenu(false); });

// ---------- "Moi": the user's profile note; the assistant proposes facts, the user decides ----------
const PROFILE_PROMPTS = {
  interview: "Complète mon profil : regarde ce que tu sais déjà de moi et pose-moi une question à la fois sur ce qui manque.",
  // everything Cortex knows, not only the notes: the mailboxes, calendars and Drive connected since the profile was written
  brain: "Complète mon profil avec tout ce que tu peux lire de moi, source par source : 1) mes notes et mes dossiers branchés (vue d'ensemble, recherches, lectures ciblées) ; 2) mes mails, boîte par boîte (list_mails, puis search_notes avec type:mail sur les sujets qui reviennent : inscriptions, abonnements, école, clubs, achats) ; 3) mon agenda (list_events sur les trois derniers mois et les trois prochains : ce qui revient chaque semaine, clubs, cours, engagements) ; 4) mon Google Drive s'il est connecté (search_drive sur mes études, mes projets, mes activités, puis read_drive_file avec query sur les documents utiles). Le profil joint te dit ce qui est déjà noté : ne propose rien en double. Propose avec propose_profile_update les faits durables que tu trouves (études et compétences, matériel et outils, projets en cours, objectifs, activités et clubs, logement, habitudes, préférences), chacun avec sa source dans reason ; quand une source récente contredit une ligne du profil, propose la correction avec replaces. Au plus 15 propositions, les plus sûres d'abord, rien sur d'autres personnes. Termine par un court résumé : ce que tu as proposé, d'où ça vient, et ce que tu n'as pas pu lire.",
};
const DEDUCE_TIP = "L'assistant relit tes notes, tes mails, ton agenda et ton Google Drive, et propose ce qu'il y apprend sur toi : tu acceptes ou non chaque ligne";
async function loadProfile() {
  const p = await api('/api/profile').catch(() => null);
  if (!p) return;
  Object.assign(profileState, { exists: p.exists, filled: p.filled, suggestions: p.suggestions || [] });
  renderProfileSuggestions();
}
function renderProfileSuggestions() {
  const box = $('#aiProfileSugg');
  const list = profileState.suggestions;
  box.classList.toggle('hidden', !list.length);
  box.innerHTML = list.map((s) => `<div class="psugg" data-sid="${esc(s.id)}">
    <div class="psugg-head"><span>${s.replaces ? 'Mettre à jour' : 'Ajouter à'} ton profil · ${s.fiche ? esc(s.fiche.slice(4)) + ' · ' : ''}${esc(s.section)}</span></div>
    <div class="psugg-fact">${esc(s.fact)}</div>${s.replaces ? `<div class="psugg-why">Remplace la ligne : « ${esc(s.replaces)} »</div>` : ''}${s.reason ? `<div class="psugg-why">${esc(s.reason)}</div>` : ''}
    <div class="psugg-actions"><button data-pact="accept">${s.replaces ? 'Remplacer' : 'Ajouter'}</button><button data-pact="edit">Modifier</button><button data-pact="dismiss">Ignorer</button></div></div>`).join('');
}
$('#aiProfileSugg').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-pact]');
  if (!b) return;
  const card = b.closest('.psugg');
  const id = card.dataset.sid;
  if (b.dataset.pact === 'edit') {
    const fact = card.querySelector('.psugg-fact');
    if (!fact.querySelector('input')) {
      fact.innerHTML = `<input value="${esc(fact.textContent)}" aria-label="Fait à ajouter">`;
      const inp = fact.querySelector('input');
      inp.focus(); inp.select();
      inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') card.querySelector('[data-pact="accept"]').click(); if (ev.key === 'Escape') renderProfileSuggestions(); });
    }
    return;
  }
  card.querySelectorAll('button').forEach((x) => { x.disabled = true; });
  try {
    if (b.dataset.pact === 'accept') {
      const edited = card.querySelector('.psugg-fact input')?.value.trim();
      const r = await api('/api/profile/accept', { method: 'POST', body: { id, fact: edited || undefined } });
      toast(r.added ? `Ajouté à ton profil (${r.section})` : 'Déjà dans ton profil');
      profileState.exists = profileState.filled = true;
      renderAiCtx();
    } else {
      await api('/api/profile/dismiss', { method: 'POST', body: { id } });
    }
  } catch (err) { toastError(err); }
  profileState.suggestions = profileState.suggestions.filter((s) => s.id !== id);
  renderProfileSuggestions();
});
$('#aiProfile').addEventListener('click', async () => {
  if (!profileState.exists) { await api('/api/profile/create', { method: 'POST' }); await loadNotes(); profileState.exists = true; }
  openNote('Moi');
});
// ---------- actions prepared by the assistant (a mail, mails to tidy, an agenda event, a note): the user decides ----------
let aiActions = [];
let aiAllBusy = false; // « Tout modifier » under way: the bar, redrawn meanwhile, stays disabled
const eventSent = new Set(); // cards already posted to /api/actions/event (released if it fails)
const SEND_DELAY = 5; // seconds to change one's mind after « Envoyer »
const TIDY_LABEL = { read: 'Marquer comme lus', archive: 'Archiver', trash: 'Mettre à la corbeille' };
const actWhen = (iso) => new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const actBlocked = (a) => (a.blocked ? `<div class="warn">${esc(a.blocked)}</div>` : '');
function actionCard(a) {
  const open = `<div class="psugg" data-aid="${esc(a.id)}">`;
  const ignore = '<button data-act="dismiss">Ignorer</button>';
  if (a.type === 'event') {
    return `${open}<div class="psugg-head"><span>Agenda · ${esc(actWhen(a.start))}</span></div>
      <div class="psugg-fact"><b>${esc(a.title)}</b>${a.place ? ` · ${esc(a.place)}` : ''}</div>${a.notes ? `<div class="psugg-why">${esc(a.notes)}</div>` : ''}
      <div class="psugg-actions">${(a.targets || []).map((t) => `<button data-act="cal" data-acct="${esc(t.id)}" class="go">Ajouter à ${esc(t.label)}</button>`).join('')}<button data-act="google">Google Agenda</button><button data-act="ics">Fichier .ics</button>${ignore}</div></div>`;
  }
  if (a.type === 'event_update' || a.type === 'event_delete') {
    const del = a.type === 'event_delete';
    const row = (label, from, to) => (to === undefined || to === from ? '' : `<div class="psugg-change"><span>${label}</span><s>${esc(from || '—')}</s> → <b>${esc(to || '—')}</b></div>`);
    const changes = del ? '' : row('Titre', a.current.title, a.title) + row('Début', actWhen(a.current.start), a.start && actWhen(a.start))
      + row('Fin', a.current.end ? actWhen(a.current.end) : '', a.end && actWhen(a.end)) + row('Lieu', a.current.place, a.place) + (a.notes !== undefined ? row('Notes', '…', a.notes) : '');
    return `${open}<div class="psugg-head"><span>${del ? 'Supprimer de l\'agenda' : 'Modifier l\'agenda'} · ${esc(a.current.calendar)}</span></div>
      <div class="psugg-fact"><b>${esc(a.current.title)}</b> · ${esc(actWhen(a.current.start))}</div>${changes}
      ${a.current.recurring && !a.blocked ? '<div class="psugg-why">Il se répète : seule cette fois change, pas les autres.</div>' : ''}${actBlocked(a)}
      <div class="psugg-actions">${a.blocked ? '' : `<button data-act="event" class="${del ? 'danger' : 'go'}">${del ? (a.current.recurring ? 'Supprimer cette fois' : 'Supprimer') : (a.current.recurring ? 'Modifier cette fois' : 'Modifier')}</button>`}${ignore}</div></div>`;
  }
  if (a.type === 'note') {
    const where = a.folder ? `${prettyPath(a.folder)}${a.newFolder ? ' (nouveau dossier)' : ''}` : 'dossier de notes';
    return `${open}<div class="psugg-head"><span>Note · ${esc(where)}</span></div>
      <input data-f="title" value="${esc(a.title)}" aria-label="Nom de la note" placeholder="Nom de la note">
      <textarea data-f="body" class="psugg-note" aria-label="Texte de la note">${esc(a.body)}</textarea>
      ${a.renamed ? `<div class="psugg-why">Une note porte déjà ce nom : celle-ci s'appellera « ${esc(a.target.split('/').pop())} », l'autre ne change pas.</div>` : ''}
      <div class="psugg-actions"><button data-act="note" class="go">Enregistrer dans mes notes</button><button data-act="copy-note">Copier</button>${ignore}</div></div>`;
  }
  if (a.type === 'mail_tidy') {
    const who = (f) => String(f || '').replace(/<[^>]*>/, '').trim() || f;
    return `${open}<div class="psugg-head"><span>${TIDY_LABEL[a.op]} · ${a.items.length} mail${a.items.length > 1 ? 's' : ''}</span></div>
      <div class="psugg-list">${a.items.map((it) => `<label><input type="checkbox" data-mid="${esc(it.id)}" checked><span><b>${esc(who(it.from))}</b> ${esc(it.subject)}</span><time>${esc(new Date(it.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }))}</time></label>`).join('')}</div>
      ${a.op === 'trash' ? '<div class="psugg-why">La corbeille de ta boîte mail garde ces mails 30 jours.</div>' : ''}${actBlocked(a)}
      <div class="psugg-actions">${a.blocked ? '' : `<button data-act="tidy" class="${a.op === 'trash' ? 'danger' : 'go'}">${TIDY_LABEL[a.op]}</button>`}${ignore}</div></div>`;
  }
  return `${open}<div class="psugg-head"><span>${a.reply ? 'Réponse' : 'Mail'}${a.from ? ` · depuis ${esc(a.from)}` : ''}</span></div>
      ${a.reply ? `<div class="psugg-why">En réponse à ${esc(a.reply.from)} : « ${esc(a.reply.subject)} » (cité sous ton texte)</div>` : ''}
      <input data-f="to" value="${esc(a.to)}" aria-label="Destinataire" placeholder="Destinataire">
      ${a.cc ? `<input data-f="cc" value="${esc(a.cc)}" aria-label="Copie" placeholder="Copie" style="margin-top:4px">` : ''}
      <input data-f="subject" value="${esc(a.subject)}" aria-label="Objet" placeholder="Objet" style="margin-top:4px">
      <textarea data-f="body" aria-label="Texte">${esc(a.body)}</textarea>
      ${a.files?.length ? `<div class="psugg-files">${a.files.map((f) => `<span>Joint : ${esc(f.name)} · ${fmtSize(f.size)}</span>`).join('')}</div>` : ''}
      ${a.unknown?.length ? `<div class="warn">⚠ Jamais vu dans tes mails : ${esc(a.unknown.join(', '))}. Vérifie l'adresse.</div>` : ''}${actBlocked(a)}
      <div class="psugg-actions">${a.canSend ? '<button data-act="send" class="go">Envoyer</button><button data-act="draft">Brouillon</button>' : ''}<button data-act="copy">Copier</button>${ignore}</div></div>`;
}
function renderActions() {
  const box = $('#aiActions');
  // a card being edited or counting down before sending is never redrawn under the user's hands, nor one
  // they changed and left (a click on another card would put the assistant's text back)
  const touched = (c) => [...c.querySelectorAll('[data-f]')].some((f) => f.value !== f.defaultValue)
    || [...c.querySelectorAll('input[type=checkbox]')].some((x) => x.checked !== x.defaultChecked);
  const busy = new Set([...box.querySelectorAll('[data-aid]')].filter((c) => c.dataset.sending || c.contains(document.activeElement) || touched(c)).map((c) => c.dataset.aid));
  box.classList.toggle('hidden', !aiActions.length);
  const keep = new Map([...box.querySelectorAll('[data-aid]')].filter((c) => busy.has(c.dataset.aid) && aiActions.some((a) => a.id === c.dataset.aid)).map((c) => [c.dataset.aid, c]));
  const next = document.createElement('div');
  // several changes of the agenda (the times of a season's matches…): one click may validate them all
  const ready = aiActions.filter((a) => a.type === 'event_update' && !a.blocked);
  const allBar = ready.length > 1 || aiAllBusy ? `<div class="psugg"><div class="psugg-head"><span>Agenda · ${aiAllBusy ? 'modification en cours' : `${ready.length} changements prêts`}</span></div>
    <div class="psugg-why">Vérifie les cartes ci-dessous, puis valide-les une par une ou toutes d'un coup.</div>
    <div class="psugg-actions"><button data-act-all="event_update" class="go"${aiAllBusy ? ' disabled' : ''}>${aiAllBusy ? 'Modification…' : `Tout modifier (${ready.length})`}</button></div></div>` : '';
  next.innerHTML = allBar + aiActions.map(actionCard).join('');
  for (const card of [...next.children]) if (keep.has(card.dataset.aid)) card.replaceWith(keep.get(card.dataset.aid));
  box.replaceChildren(...next.children);
}
function onActionsEvent(msg) { if (msg.chatId === aiState.chatId) { aiActions = msg.actions || []; renderActions(); } }
// « Envoyer » leaves a few seconds to cancel, then sends; a recipient never seen asks for one more click
function sendMailCard(card, a, b, confirmUnknown = false) {
  const field = (f) => card.querySelector(`[data-f="${f}"]`)?.value;
  const reset = () => { clearInterval(card._tick); delete card.dataset.sending; b.textContent = 'Envoyer'; b.classList.remove('wait'); };
  if (card.dataset.sending) { reset(); return; }
  let left = SEND_DELAY;
  card.dataset.sending = '1';
  b.classList.add('wait');
  const show = () => { b.textContent = `Annuler (${left} s)`; };
  show();
  card._tick = setInterval(async () => {
    if (--left > 0) return show();
    clearInterval(card._tick);
    b.textContent = 'Envoi…';
    b.disabled = true;
    try {
      const r = await api('/api/actions/send', { method: 'POST', body: { id: a.id, to: field('to'), cc: field('cc'), subject: field('subject'), body: field('body'), confirmUnknown } });
      delete card.dataset.sending;
      toast(`Mail envoyé à ${r.to}`, 4000);
      renderActions();
    } catch (err) {
      b.disabled = false;
      reset();
      if (err.status === 409) { b.textContent = 'Confirmer l\'envoi'; b.dataset.confirm = '1'; }
      toastError(err);
    }
  }, 1000);
}
$('#aiActions').addEventListener('click', async (e) => {
  const all = e.target.closest('button[data-act-all]');
  if (all) {
    if (aiAllBusy) return;
    aiAllBusy = true;
    all.disabled = true;
    all.textContent = 'Modification…';
    let done = 0;
    const failed = [];
    try {
      for (const a of aiActions.filter((x) => x.type === 'event_update' && !x.blocked)) {
        if (eventSent.has(a.id)) continue; // already sent by its own button
        eventSent.add(a.id);
        try { await api('/api/actions/event', { method: 'POST', body: { id: a.id } }); done++; } catch (err) { eventSent.delete(a.id); failed.push(`« ${a.current.title} » : ${err.message}`); }
      }
    } finally { aiAllBusy = false; }
    toast(failed.length ? `${done} modifié${done > 1 ? 's' : ''}, ${failed.length} en échec. ${failed[0]}` : `${done} événement${done > 1 ? 's' : ''} modifié${done > 1 ? 's' : ''}`, failed.length ? 9000 : 3500);
    renderActions(); // what failed is still there, with the bar to try again
    return;
  }
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const card = b.closest('[data-aid]');
  const a = aiActions.find((x) => x.id === card.dataset.aid);
  if (!a) return;
  const field = (f) => card.querySelector(`[data-f="${f}"]`)?.value;
  const act = b.dataset.act;
  if (aiAllBusy && a.type === 'event_update') return; // « Tout modifier » is already writing it
  // « Brouillon » or « Ignorer » during the countdown: the mail must not leave afterwards
  if (card.dataset.sending && (act === 'draft' || act === 'dismiss')) { clearInterval(card._tick); delete card.dataset.sending; }
  try {
    if (act === 'google') window.open(a.google, '_blank', 'noopener');
    else if (act === 'ics') {
      const r = await api('/api/actions/ics?id=' + encodeURIComponent(a.id));
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([r.ics], { type: 'text/calendar' }));
      link.download = (r.name || 'evenement').replace(/[\\/:*?"<>|]/g, '').slice(0, 60) + '.ics';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    } else if (act === 'copy') {
      await navigator.clipboard.writeText(`À : ${field('to')}\nObjet : ${field('subject')}\n\n${field('body')}`);
      toast('Copié');
    } else if (act === 'send') sendMailCard(card, a, b, b.dataset.confirm === '1');
    else if (act === 'note') {
      b.disabled = true;
      const r = await api('/api/actions/note', { method: 'POST', body: { id: a.id, title: field('title'), body: field('body') } });
      await loadNotes();
      const name = r.id.split('/').pop();
      toast(`Note « ${name} » enregistrée${r.renamed ? ' (sous ce nom : le sien était déjà pris)' : ''}.`, 7000, { label: 'Ouvrir', run: () => openNote(r.id, { pin: true }) });
    } else if (act === 'copy-note') {
      await navigator.clipboard.writeText(field('body'));
      toast('Copié');
    } else if (act === 'draft') {
      b.disabled = true;
      const r = await api('/api/actions/draft', { method: 'POST', body: { id: a.id, to: field('to'), cc: field('cc'), subject: field('subject'), body: field('body') } });
      toast(`Brouillon enregistré dans « ${r.box} » : il t'attend dans ta boîte mail`, 4500);
    } else if (act === 'tidy') {
      b.disabled = true;
      const only = [...card.querySelectorAll('input[data-mid]:checked')].map((i) => i.dataset.mid);
      const r = await api('/api/actions/tidy', { method: 'POST', body: { id: a.id, only } });
      toast(`${TIDY_LABEL[a.op]} : ${r.done} mail${r.done > 1 ? 's' : ''}`, 4000);
    } else if (act === 'cal' || act === 'event') {
      if (eventSent.has(a.id)) return;
      b.disabled = true;
      eventSent.add(a.id);
      await api('/api/actions/event', { method: 'POST', body: { id: a.id, accountId: b.dataset.acct } });
      toast(a.type === 'event' ? 'Ajouté à ton agenda' : a.type === 'event_delete' ? 'Événement supprimé' : 'Événement modifié', 3500);
    } else if (act === 'dismiss') {
      clearInterval(card._tick);
      delete card.dataset.sending;
      await api('/api/actions/dismiss', { method: 'POST', body: { id: a.id } });
    }
  } catch (err) { eventSent.delete(a.id); b.disabled = false; toastError(err); }
});

function onProfileEvent(suggestions) {
  const before = profileState.suggestions.length;
  profileState.suggestions = suggestions || [];
  renderProfileSuggestions();
  if (profileState.suggestions.length > before && $('#rpAI').classList.contains('hidden')) toast("Claude propose d'ajouter quelque chose à ton profil (panneau Assistant)", 3500);
}

// ---------------- connected accounts: Gmail, Google / Outlook / iCloud calendars ----------------
const ACC_ICON = { gmail: icon('mail'), ics: icon('calendar'), caldav: icon('cloud'), outlook: icon('mail'), google: icon('folder'), gcal: icon('calendar') };
const ACC_FORMS = {
  gmail: { type: 'gmail', html: `<ol>
      <li>Active la <b>validation en deux étapes</b> de ton compte Google (obligatoire pour l'étape suivante).</li>
      <li>Crée un <b>mot de passe d'application</b> nommé « Cortex » : <a href="#" data-ext="https://myaccount.google.com/apppasswords">myaccount.google.com/apppasswords</a></li>
      <li>Colle-le ci-dessous (16 lettres). Ce n'est pas ton mot de passe Google : tu peux le révoquer à tout moment.</li></ol>
    <label>Adresse Gmail<input name="user" type="email" required placeholder="prenom.nom@gmail.com"></label>
    <label>Mot de passe d'application<input name="password" type="password" required placeholder="abcd efgh ijkl mnop"></label>
    <label>Nom affiché<input name="label" value="Gmail"></label>
    <div class="warn">Toute la boîte est récupérée en arrière-plan, les plus récents d'abord (pièces jointes ignorées). Une grosse boîte peut prendre une heure ou plus la première fois.</div>` },
  google: { type: 'ics', html: `<ol>
      <li>Ouvre <a href="#" data-ext="https://calendar.google.com/calendar/r/settings">Google Agenda → Paramètres</a> sur ordinateur.</li>
      <li>À gauche, clique ton agenda, puis <b>Intégrer l'agenda</b>.</li>
      <li>Copie l'<b>adresse secrète au format iCal</b> (elle finit par <code>basic.ics</code>). Un lien par agenda.</li></ol>
    <label>Adresse secrète iCal<input name="url" required placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics"></label>
    <label>Nom affiché<input name="label" value="Google Agenda"></label>
    <div class="warn">Par ce lien, l'agenda est en lecture seule : l'assistant le lit mais ne peut rien y changer.</div>
    <div class="alt">Pour que l'assistant puisse aussi <b>modifier</b> ton agenda : <a href="#" data-acc-switch="gcal">connexion officielle Google</a>.</div>` },
  // Google Agenda with Google's own sign-in: read through the API, and changed when the user validates a card of the assistant
  gcal: { type: 'google', what: 'calendar', html: `<div>Tes agendas Google avec la connexion officielle Google : tu te connectes sur le site de Google, Cortex ne voit jamais ton mot de passe. Cortex lit tes événements, et <b>l'assistant peut en ajouter, en déplacer ou en supprimer</b> : il te montre chaque changement sur une carte, et rien ne bouge dans ton agenda sans ton clic.</div>
    <details id="gdGuide"><summary><b>Avant de te connecter : autoriser l'agenda chez Google</b> (≈ 2 min, une seule fois)</summary><ol>
      <li>Si Cortex n'est pas encore inscrit chez Google, fais d'abord les étapes de <a href="#" data-acc-switch="gdrive">Google Drive</a> (projet, écran d'autorisation, client « Application de bureau »).</li>
      <li>Dans ton projet, ouvre <a href="#" data-ext="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">la fiche « Google Calendar API »</a> et clique <b>Activer</b>.</li>
      <li>Si l'agenda est sur une autre adresse Google que celle déjà connectée, ajoute cette adresse aux <b>utilisateurs de test</b> : <a href="#" data-ext="https://console.cloud.google.com/auth/audience">Google Auth Platform → Audience</a>.</li>
      <li>Clique « Se connecter avec Google », choisis le compte de l'agenda et <b>laisse cochées les cases de l'agenda</b> sur la page Google.</li></ol></details>
    <label id="gdFileRow">Fichier téléchargé chez Google (JSON)<input name="clientFile" type="file" accept=".json,application/json"></label>
    <label>Nom affiché<input name="label" value="Google Agenda"></label>
    <div class="psugg-why">Déjà branché par son lien iCal ? Cortex ne montrera ses événements qu'une fois, par la connexion Google ; tu pourras retirer l'ancien lien.</div>
    <div class="alt"><a href="#" data-acc-switch="google">← Lecture seule, sans connexion Google : par le lien iCal de l'agenda</a></div>`, submit: 'Se connecter avec Google' },
  gdrive: { type: 'google', html: `<div>Les fichiers de ton Google Drive, <b>y compris ceux qu'on t'a partagés</b>, avec la connexion officielle Google : tu te connectes sur le site de Google, Cortex ne voit jamais ton mot de passe. <b>Lecture seule</b> : Cortex ne modifie et ne supprime rien dans ton Drive.</div>
    <details id="gdGuide"><summary><b>Première fois : inscrire Cortex chez Google</b> (≈ 10 min, une seule fois, gratuit)</summary><ol>
      <li>Ouvre <a href="#" data-ext="https://console.cloud.google.com/projectcreate">console.cloud.google.com</a> avec ton compte Google et crée un projet nommé <code>Cortex</code>.</li>
      <li>Dans ce projet, ouvre <a href="#" data-ext="https://console.cloud.google.com/apis/library/drive.googleapis.com">la fiche « Google Drive API »</a> et clique <b>Activer</b>.</li>
      <li>Ouvre <a href="#" data-ext="https://console.cloud.google.com/auth/overview">Google Auth Platform</a> → <b>Premiers pas</b> : nom <code>Cortex</code>, ton adresse, type d'utilisateurs <b>Externe</b>. Puis, dans <b>Audience</b>, ajoute ta propre adresse aux <b>utilisateurs de test</b>.</li>
      <li>Dans <b>Clients</b> → <b>Créer un client</b> : type <b>Application de bureau</b>, nom au choix. Clique <b>Télécharger au format JSON</b> et garde ce fichier pour toi.</li>
      <li>Choisis ce fichier ci-dessous.</li></ol></details>
    <label id="gdFileRow">Fichier téléchargé chez Google (JSON)<input name="clientFile" type="file" accept=".json,application/json"></label>
    <label>Nom affiché<input name="label" value="Google Drive"></label>
    <label class="check"><input name="mine" type="checkbox"> Aussi mes propres fichiers (sans cette case : seulement ceux qu'on m'a partagés)</label>
    <div class="warn">Cortex garde la liste des fichiers (nom, propriétaire, date), pas leur contenu : un fichier n'est lu chez Google que quand tu cliques « Lire le contenu », ou quand l'assistant en a besoin pour te répondre.</div>`, submit: 'Se connecter avec Google' },
  outlook: { type: 'microsoft', html: `<div>Mails <b>et</b> calendriers Outlook.com / Hotmail / Live, avec la connexion officielle Microsoft : tu te connectes sur le site de Microsoft, Cortex ne voit jamais ton mot de passe.</div>
    <details id="msGuide"><summary><b>Première fois : inscrire Cortex chez Microsoft</b> (≈ 15 min, une seule fois, gratuit)</summary><ol>
      <li><b>Un annuaire Microsoft est nécessaire</b> (un compte Outlook seul ne peut pas inscrire d'application) : crée un <a href="#" data-ext="https://azure.microsoft.com/free">compte Azure gratuit</a> avec ton compte Outlook. Microsoft demande une carte bancaire pour vérifier ton identité, sans la débiter ; rien n'est payant ici.</li>
      <li>Ouvre <a href="#" data-ext="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade">entra.microsoft.com → Inscriptions d'applications</a> → <b>Nouvelle inscription</b>.</li>
      <li>Nom : <code>Cortex</code>. Types de comptes : <b>Comptes Microsoft personnels uniquement</b>. URI de redirection : plateforme <b>Client public/natif (mobile et bureau)</b>, valeur <code>https://login.microsoftonline.com/common/oauth2/nativeclient</code>. Clique <b>Inscrire</b>.</li>
      <li>Menu <b>Authentification</b> : « Autoriser les flux de clients publics » → <b>Oui</b> → Enregistrer.</li>
      <li>Menu <b>Autorisations d'API</b> → Ajouter → Microsoft Graph → Autorisations déléguées : <code>Mail.ReadWrite</code>, <code>Mail.Send</code>, <code>Calendars.ReadWrite</code>, <code>User.Read</code>, <code>offline_access</code> (lire, et, seulement quand tu valides une carte de l'assistant, envoyer un mail, ranger ta boîte ou modifier ton agenda).</li>
      <li>Menu <b>Vue d'ensemble</b> : copie l'<b>ID d'application (client)</b> et colle-le ci-dessous.</li></ol></details>
    <label>ID d'application (client)<input name="clientId" required placeholder="00000000-0000-0000-0000-000000000000" pattern="[0-9a-fA-F-]{36}"></label>
    <label>Nom affiché<input name="label" value="Outlook"></label>
    <div class="warn">Toute la boîte est récupérée en arrière-plan (sauf courrier indésirable et éléments supprimés), plus tous tes calendriers.</div>
    <div class="alt">Sans inscription : <a href="#" data-acc-switch="outlookIcs">brancher seulement le calendrier par son lien ICS</a>.</div>`, submit: 'Se connecter avec Microsoft' },
  outlookIcs: { type: 'ics', html: `<ol>
      <li>Ouvre <a href="#" data-ext="https://outlook.live.com/calendar/0/options/calendar/SharedCalendars">Outlook → Paramètres → Calendrier → Calendriers partagés</a>.</li>
      <li>Sous <b>Publier un calendrier</b>, choisis ton calendrier et « Peut afficher tous les détails », puis <b>Publier</b>.</li>
      <li>Copie le lien <b>ICS</b>.</li></ol>
    <label>Lien ICS<input name="url" required placeholder="https://outlook.live.com/owa/calendar/…/calendar.ics"></label>
    <label>Nom affiché<input name="label" value="Outlook"></label>
    <div class="alt"><a href="#" data-acc-switch="outlook">← Mails et calendriers avec la connexion Microsoft</a></div>` },
  // school: the holidays of a zone (the official calendar, public), the public holidays (computed by Cortex), a timetable
  school: { type: 'ics', html: `<div>Les <b>vacances scolaires</b> de ta zone, tirées du calendrier officiel de l'Éducation nationale : un fichier public, le même pour tous, Cortex n'envoie rien sur toi. Elles s'affichent sur l'accueil et l'assistant les connaît.</div>
    <label>Ta zone<select name="zone" required>${Object.entries(window.CortexSchool.ZONES).map(([z, l]) => `<option value="${z}">${esc(l)}</option>`).join('')}</select></label>
    <label>Jours fériés sur l'accueil<select id="accHolidays" aria-describedby="accHolidaysWhy">${Object.entries(window.CortexSchool.REGIONS).map(([r, l]) => `<option value="${r}">${esc(l)}</option>`).join('')}</select></label>
    <div class="psugg-why" id="accHolidaysWhy">Calculés par Cortex sur ce PC (Pâques, Ascension, Pentecôte…), sans rien demander à Internet. Ce choix s'enregistre tout de suite.</div>
    <div class="alt">Ton emploi du temps : <a href="#" data-acc-switch="pronote">Pronote, par son lien iCal</a></div>`, submit: 'Ajouter les vacances' },
  pronote: { type: 'ics', html: `<ol>
      <li>Ouvre Pronote sur ordinateur, puis ton <b>emploi du temps</b>.</li>
      <li>Clique l'icône d'<b>export iCal</b> (en haut de l'emploi du temps) et copie le lien proposé.</li>
      <li>Colle-le ci-dessous. Ce lien suffit : Cortex ne te demande jamais ton mot de passe Pronote ni celui de l'ENT.</li></ol>
    <label>Lien iCal de Pronote<input name="url" required placeholder="https://….index-education.net/pronote/ical/…"></label>
    <label>Nom affiché<input name="label" value="Pronote"></label>
    <input type="hidden" name="timetable" value="1">
    <div class="warn">Pas d'icône d'export ? Ton établissement ne l'a pas activé : Cortex ne peut alors pas lire ton emploi du temps. Tes cours apparaissent regroupés sur l'accueil (« 6 cours jusqu'à 16:30 ») ; un contrôle écrit dans l'emploi du temps (« DS Maths ») reste en vue.</div>
    <div class="alt"><a href="#" data-acc-switch="school">← Vacances scolaires et jours fériés</a></div>` },
  icloud: { type: 'caldav', html: `<ol>
      <li>Va sur <a href="#" data-ext="https://account.apple.com/account/manage">ton compte Apple</a> → <b>Connexion et sécurité</b> → <b>Mots de passe pour app</b>.</li>
      <li>Génère un mot de passe nommé « Cortex » et colle-le ci-dessous.</li></ol>
    <label>Identifiant Apple (e-mail)<input name="user" type="email" required placeholder="prenom@icloud.com"></label>
    <label>Mot de passe pour app<input name="password" type="password" required placeholder="abcd-efgh-ijkl-mnop"></label>
    <label>Nom affiché<input name="label" value="iCloud"></label>` },
};
const accState = { kind: 'gmail', list: [] };
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : new Date(ms).toLocaleDateString('fr-FR'); };
function renderAccounts() {
  const list = accState.list;
  $('#accList').innerHTML = list.length ? list.map((a) => {
    const s = a.syncing;
    const n = (k, word) => `${k.toLocaleString('fr-FR')} ${word}${k > 1 ? 's' : ''}`;
    const what = a.type === 'gmail' ? 'mails' : a.type === 'google' ? 'fichiers' : 'événements';
    const counts = a.type === 'outlook' && a.mails != null ? `${n(a.mails, 'mail')}, ${n(a.events, 'événement')}`
      : a.type === 'google' ? `${n(a.files ?? a.count, 'fichier')}${a.mine ? '' : ' partagés avec toi'}${a.truncated ? ' (liste coupée : le Drive en contient davantage)' : ''}` : n(a.count, what.slice(0, -1));
    const st = s ? `Synchronisation… ${s.total ? `${s.done.toLocaleString('fr-FR')} / ${s.total.toLocaleString('fr-FR')} nouveaux ${what}` : 'connexion'}`
      : a.error ? `⚠ ${a.error}` : a.shownBy ? `Cet agenda est aussi connecté par Google (« ${a.shownBy} ») : ses événements ne sont montrés qu'une fois, par la connexion Google. Tu peux retirer ce lien.`
        : a.lastSync ? `À jour · ${counts} · ${ago(a.lastSync)}${a.type === 'outlook' && !a.write ? ' · lecture seule : reconnecte ce compte (Ajouter → Outlook) pour envoyer des mails et modifier l\'agenda' : ''}` : 'En attente de la première synchro';
    return `<div class="acc-item" data-aid="${esc(a.id)}"><span class="ico">${ACC_ICON[a.type] || '•'}</span>
      <div class="main"><div class="name">${esc(a.label)}<small>${esc(a.typeLabel)}${a.user ? ' · ' + esc(a.user) : ''}</small></div>
      <div class="st ${a.error && !s ? 'err' : ''}">${esc(st)}</div>${s && s.total ? `<div class="bar"><i style="width:${Math.round((s.done / s.total) * 100)}%"></i></div>` : ''}</div>
      ${a.relogin && !s ? '<button data-aact="reconnect" class="go">Reconnecter</button>' : ''}${a.renewable && a.error && !s ? `<button data-aact="renew"${a.renew ? ' class="go"' : ''}>${a.renewable === 'url' ? 'Changer le lien' : 'Changer le mot de passe'}</button>` : ''}<button data-aact="sync" ${s ? 'disabled' : ''}>Synchroniser</button><button data-aact="remove">Retirer</button></div>`;
  }).join('') : '<div class="acc-empty">Aucun compte connecté. Branche tes mails et tes agendas : l\'assistant pourra répondre à « qu\'est-ce que j\'ai demain ? » ou « est-ce que j\'ai reçu la facture de… ».</div>';
}
function renderAccForm() {
  const tab = { gcal: 'google', outlookIcs: 'outlook', pronote: 'school' }[accState.kind] || accState.kind;
  $$('#accTypes [data-acc]').forEach((b) => b.classList.toggle('active', b.dataset.acc === tab));
  const f = ACC_FORMS[accState.kind];
  $('#accForm').innerHTML = f.html + `<div class="row"><button class="btn-primary" type="submit">${f.submit || 'Vérifier et ajouter'}</button><span class="msg" id="accMsg"></span></div>`;
  if (accState.kind === 'school') {
    // the zones already added are not offered again; the public holidays: this PC's choice, saved at once
    const have = new Set(accState.list.map((a) => a.zone).filter(Boolean));
    $$('#accForm [name=zone] option').forEach((o) => { if (have.has(o.value)) { o.disabled = true; o.textContent += ' (déjà ajoutée)'; } });
    const free = $$('#accForm [name=zone] option').find((o) => !o.disabled);
    if (free) $('#accForm [name=zone]').value = free.value;
    else { $('#accForm [type=submit]').disabled = true; $('#accMsg').textContent = 'Toutes les zones sont déjà branchées.'; }
    api('/api/school').then((s) => { $('#accHolidays').value = s.holidays; }).catch(() => {});
    $('#accHolidays').addEventListener('change', async (e) => {
      try {
        await api('/api/school', { method: 'POST', body: { holidays: e.target.value } });
        toast(e.target.value === 'none' ? 'Les jours fériés ne s\'affichent plus sur l\'accueil' : `Jours fériés : ${window.CortexSchool.REGIONS[e.target.value]}`, 2500);
        window.Dashboard?.changed();
      } catch (err) { toastError(err); }
    });
  }
  if (accState.kind === 'outlook') {
    api('/api/accounts/settings').then((s) => {
      const inp = $('#accForm [name=clientId]');
      if (inp && s.msClientId && !inp.value) inp.value = s.msClientId; // registered once, reused
      if (!s.msClientId) $('#msGuide')?.setAttribute('open', '');
    }).catch(() => {});
  }
  if (accState.kind === 'gdrive' || accState.kind === 'gcal') {
    // already registered with Google: the file kept with the first account (Drive or Agenda) is used again
    const known = accState.list.some((a) => a.type === 'google' || a.type === 'gcal');
    if (known) $('#gdFileRow').firstChild.textContent = 'Fichier téléchargé chez Google (facultatif : celui du compte déjà connecté est repris)';
    else $('#accForm [name=clientFile]').required = true;
    // the calendar needs one more step at Google the first time, even when the Drive is already connected
    if (!known || (accState.kind === 'gcal' && !accState.list.some((a) => a.type === 'gcal'))) $('#gdGuide').setAttribute('open', '');
  }
}
// Google Drive: the sign-in happens on Google's page, which answers to Cortex on this PC
// account: the one to sign in again (« Reconnecter »), with the client kept with it
// what: 'calendar' for a Google Agenda (read, and changed at the user's click), else the Drive (read only)
async function googleSignIn({ client, label, mine, account, what }) {
  const flow = await api('/api/accounts/google', { method: 'POST', body: { client, label, mine, account, what } });
  const agenda = what === 'calendar';
  accState.flow = flow.flowId;
  const open = () => (desktop ? desktop.openExternal(flow.url) : window.open(flow.url, '_blank', 'noopener'));
  $('#accForm').innerHTML = `<div class="ms-code"><b>Connecte-toi sur la page Google</b>
    <div class="row" style="margin-top:12px"><button type="button" class="btn-primary" id="gdOpen">Ouvrir la page Google</button><button type="button" class="link-btn" id="gdCancel">Annuler</button></div>
    <small>Choisis ton compte. Si Google affiche « Google n'a pas validé cette application », clique <b>Continuer</b> : c'est ta propre inscription. Puis ${agenda ? 'laisse cochées les cases de l\'agenda et autorise Cortex' : 'autorise Cortex à consulter ton Drive'}. Cette fenêtre se met à jour toute seule.</small></div>`;
  $('#gdOpen').onclick = open;
  $('#gdCancel').onclick = () => { api('/api/accounts/google/cancel', { method: 'POST', body: { flowId: flow.flowId } }).catch(() => {}); accState.flow = null; renderAccForm(); };
  open();
  while (accState.flow === flow.flowId) {
    await new Promise((r) => setTimeout(r, 2000));
    if (accState.flow !== flow.flowId) return;
    const st = await api('/api/accounts/google?flow=' + flow.flowId).catch(() => null);
    if (!st || st.status === 'waiting') continue;
    accState.flow = null;
    if (st.status === 'done') {
      $('#accForm').innerHTML = `<div class="ms-code"><b>Connecté${st.user ? ' : ' + esc(st.user) : ''}</b><small>${agenda ? 'Cortex récupère tes événements. S\'il était déjà branché par un lien iCal, ses événements ne seront montrés qu\'une fois : tu peux retirer l\'ancien lien.' : 'Cortex récupère la liste de tes fichiers Google Drive.'}</small></div>`;
      accState.list = await api('/api/accounts').catch(() => accState.list);
      renderAccounts();
      setTimeout(renderAccForm, agenda ? 12000 : 4000);
    } else {
      renderAccForm();
      if (st.status === 'error') { $('#accMsg').className = 'msg err'; $('#accMsg').textContent = st.error; }
    }
    return;
  }
}
// Outlook: show the code to type on Microsoft's page, then wait for the sign-in
async function microsoftSignIn(body) {
  const flow = await api('/api/accounts/microsoft', { method: 'POST', body: { clientId: body.clientId, label: body.label } });
  accState.flow = flow.flowId;
  const open = () => (desktop ? desktop.openExternal(flow.url) : window.open(flow.url, '_blank', 'noopener'));
  $('#accForm').innerHTML = `<div class="ms-code">Ouvre la page Microsoft et tape ce code :
    <div class="code">${esc(flow.userCode)}</div>
    <div class="row"><button type="button" class="btn-primary" id="msOpen">Ouvrir la page Microsoft</button><button type="button" class="btn-ghost small" id="msCopy">Copier le code</button><button type="button" class="link-btn" id="msCancel">Annuler</button></div>
    <small id="msWait">En attente de ta connexion sur ${esc(flow.url.replace(/^https?:\/\//, ''))}… (connecte-toi avec ton compte Outlook et accepte les autorisations)</small></div>`;
  $('#msOpen').onclick = open;
  $('#msCopy').onclick = () => navigator.clipboard.writeText(flow.userCode).then(() => toast('Code copié'));
  $('#msCancel').onclick = () => { api('/api/accounts/microsoft/cancel', { method: 'POST', body: { flowId: flow.flowId } }).catch(() => {}); accState.flow = null; renderAccForm(); };
  open();
  while (accState.flow === flow.flowId) {
    await new Promise((r) => setTimeout(r, 2000));
    if (accState.flow !== flow.flowId) return;
    const st = await api('/api/accounts/microsoft?flow=' + flow.flowId).catch(() => null);
    if (!st || st.status === 'waiting') continue;
    accState.flow = null;
    if (st.status === 'done') {
      $('#accForm').innerHTML = `<div class="ms-code"><b>Connecté${st.user ? ' : ' + esc(st.user) : ''}</b><small>Synchronisation des mails et calendriers en cours.</small></div>`;
      accState.list = await api('/api/accounts').catch(() => accState.list);
      renderAccounts();
      setTimeout(renderAccForm, 4000);
    } else if (st.status === 'error') {
      renderAccForm();
      $('#accMsg').className = 'msg err';
      $('#accMsg').textContent = st.error;
    }
    return;
  }
}
$('#accForm').addEventListener('click', (e) => {
  const sw = e.target.closest('[data-acc-switch]');
  if (sw) { e.preventDefault(); accState.kind = sw.dataset.accSwitch; renderAccForm(); }
});
// ---------- the same accounts on all the user's PCs (encrypted in the vault with a passphrase) ----------
async function renderShare() {
  const st = await api('/api/accounts/share').catch(() => null);
  const box = $('#accShare');
  if (!st) { box.innerHTML = ''; return; }
  const pass = (name, ph) => `<input type="password" name="${name}" placeholder="${ph}" autocomplete="new-password" required minlength="8">`;
  box.className = 'acc-share' + (st.unlocked ? ' ok' : st.enabled ? ' locked' : '');
  if (st.unlocked) {
    box.innerHTML = `✓ <b>Comptes partagés avec tes autres PC</b>, chiffrés par ton <b>mot de passe Cortex</b> (le même sert à ouvrir Cortex depuis ton téléphone). Ajouter ou retirer un compte ici le fait partout. <button class="link-btn" data-share="forget">Ne plus partager sur ce PC</button>`;
  } else if (st.enabled) {
    box.innerHTML = `<b>Tes comptes sont déjà configurés sur un autre PC.</b> Entre ton mot de passe Cortex pour les retrouver ici (chaque PC télécharge ensuite ses mails).
      <form data-share-form="unlock">${pass('p1', 'Mot de passe Cortex')}<button class="btn-primary small" type="submit">Retrouver mes comptes</button><span class="msg"></span></form>
      <button class="link-btn" data-share="reset">Mot de passe oublié ? Repartir des comptes de ce PC</button>`;
  } else {
    box.innerHTML = `<b>Plusieurs PC ?</b> Crée ton <b>compte Cortex</b> : un mot de passe pour retrouver ces comptes sur tes autres PC et ouvrir Cortex depuis ton téléphone. <button class="link-btn" data-share="start">Créer mon compte Cortex…</button>
      <div class="acc-share-have"><b>Tu as déjà un compte Cortex ?</b> Il est enregistré avec tes notes, et le dossier ouvert ici (« ${esc(baseName(state.vaultPath || ''))} ») n'en contient pas. Ouvre ton dossier de notes habituel : Cortex te demandera ton mot de passe. ${desktop ? '<button class="link-btn" data-share="vault">Ouvrir mon dossier de notes…</button>' : ''}</div>`;
  }
}
function shareForm(kind) {
  const box = $('#accShare');
  const pass = (name, ph) => `<input type="password" name="${name}" placeholder="${ph}" autocomplete="new-password" required minlength="8">`;
  box.innerHTML = `<b>${kind === 'reset' ? 'Nouveau mot de passe Cortex' : 'Choisis ton mot de passe Cortex'}</b> (8 caractères minimum, retiens-le : il n'est enregistré nulle part en clair). Tu le taperas une fois sur chaque PC, et pour ouvrir Cortex depuis ton téléphone.${kind === 'reset' ? ' Tes autres PC te le redemanderont.' : ''}
    <form data-share-form="${kind === 'reset' ? 'reset' : 'enable'}">${pass('p1', 'Mot de passe Cortex')}${pass('p2', 'Encore une fois')}<button class="btn-primary small" type="submit">Valider</button><button class="link-btn" type="button" data-share="cancel">Annuler</button><span class="msg"></span></form>`;
  box.querySelector('input').focus();
}
$('#accShare').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-share]');
  if (!b) return;
  const k = b.dataset.share;
  if (k === 'start') shareForm('enable');
  else if (k === 'vault') { $('#accModal').classList.add('hidden'); chooseVaultFolder(); }
  else if (k === 'reset') { if (confirm('Repartir des comptes de ce PC avec un nouveau mot de passe Cortex ?\nTes autres PC et ton téléphone te demanderont le nouveau.')) shareForm('reset'); }
  else if (k === 'cancel') renderShare();
  else if (k === 'forget' && confirm('Ne plus partager les comptes sur ce PC ?\nLes comptes restent ici ; ce PC ne suit plus les changements faits ailleurs.')) {
    await api('/api/accounts/share', { method: 'POST', body: { action: 'forget' } }).catch((err) => toastError(err));
    renderShare();
  }
});
$('#accShare').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target.closest('[data-share-form]');
  const action = f.dataset.shareForm;
  const msg = f.querySelector('.msg');
  const p1 = f.elements.p1.value;
  if (f.elements.p2 && f.elements.p2.value !== p1) { msg.className = 'msg err'; msg.textContent = 'Les deux mots de passe ne sont pas identiques'; return; }
  msg.className = 'msg';
  msg.textContent = action === 'unlock' ? 'Vérification…' : 'Chiffrement…';
  f.querySelectorAll('button, input').forEach((x) => { x.disabled = true; });
  try {
    await api('/api/accounts/share', { method: 'POST', body: { action, passphrase: p1 } });
    toast(action === 'unlock' ? 'Comptes retrouvés : synchronisation en cours' : 'Compte Cortex prêt : comptes partagés avec tes autres PC');
    accState.list = await api('/api/accounts').catch(() => accState.list);
    renderAccounts();
    renderShare();
  } catch (err) {
    f.querySelectorAll('button, input').forEach((x) => { x.disabled = false; });
    msg.className = 'msg err';
    msg.textContent = err.message;
  }
});
// ---------- OneDrive conflict copies ("Note-NOMDUPC.md"): keep one version or merge ----------
const cfState = { list: [] };
async function refreshConflicts() {
  cfState.list = await api('/api/conflicts').catch(() => []);
  const n = cfState.list.length;
  $('#conflictBar').classList.toggle('hidden', !n);
  $('#conflictBar').textContent = n ? `⚠ ${n} note${n > 1 ? 's' : ''} modifiée${n > 1 ? 's' : ''} sur deux PC à la fois : choisir la bonne version` : '';
  if (!$('#cfModal').classList.contains('hidden') && !cfState.open) renderConflictList();
}
function renderConflictList() {
  cfState.open = null;
  const when = (ms) => new Date(ms).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
  $('#cfBody').innerHTML = cfState.list.length ? `<p class="cf-intro">OneDrive a gardé deux versions de ces notes, modifiées sur deux PC avant d'avoir pu se synchroniser. Rien n'est perdu : la version écartée reste dans l'historique de la note.</p>
    <div class="cf-list">${cfState.list.map((c) => `<div class="cf-item" data-cf="${esc(c.id)}"><span>${icon('note')}</span><div><div>${esc(c.original)}</div>
      <div class="sub">copie de « ${esc(c.machine)} » · ${when(c.mtime)}${c.same ? ' · identique à l\'originale' : ''}</div></div></div>`).join('')}</div>`
    : '<p class="cf-intro">Aucun conflit : tout est synchronisé.</p>';
}
// the lines one side has and the other does not, highlighted
function cfPre(text, other) {
  const have = new Set(other.split('\n').map((l) => l.trim()));
  return text.split('\n').map((l) => (l.trim() && !have.has(l.trim()) ? `<span class="only">${esc(l) || ' '}</span>` : esc(l))).join('\n');
}
async function openConflict(id) {
  let c;
  try { c = await api('/api/conflicts/one?id=' + encodeURIComponent(id)); } catch (e) { toastError(e); return refreshConflicts(); }
  cfState.open = c;
  const when = (ms) => new Date(ms).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
  $('#cfBody').innerHTML = `<button class="link-btn" data-cfback>‹ Tous les conflits</button>
    <h4 style="margin:6px 0 0">${esc(c.original)}</h4>
    <div class="cf-cols"><div><h4>Version A<small>${when(c.originalMtime)}</small></h4><pre>${cfPre(c.originalContent, c.copyContent)}</pre></div>
      <div><h4>Version B<small>copie de « ${esc(c.machine)} » · ${when(c.mtime)}</small></h4><pre>${cfPre(c.copyContent, c.originalContent)}</pre></div></div>
    <div class="cf-actions"><button class="btn-primary small" data-cfkeep="original">Garder A</button><button class="btn-primary small" data-cfkeep="copy">Garder B</button><button class="btn-ghost small" data-cfmerge>Fusionner…</button></div>
    <div class="cf-merge hidden"><textarea id="cfText"></textarea><div class="cf-actions"><button class="btn-primary small" data-cfkeep="merged">Enregistrer la fusion</button><span class="cf-intro">A, puis les lignes que seule B contient. Corrige si besoin.</span></div></div>`;
  $('#cfText').value = c.draft;
}
async function resolveConflict(keep) {
  const c = cfState.open;
  const body = { id: c.id, keep, content: keep === 'merged' ? $('#cfText').value : undefined };
  try {
    await api('/api/conflicts/resolve', { method: 'POST', body });
    toast(keep === 'merged' ? 'Versions fusionnées' : 'Version gardée · l\'autre est dans l\'historique');
  } catch (e) { toastError(e); }
  cfState.open = null;
  await refreshConflicts();
  renderConflictList();
}
$('#conflictBar').addEventListener('click', () => { $('#cfModal').classList.remove('hidden'); if (cfState.list.length === 1) openConflict(cfState.list[0].id); else renderConflictList(); });
$('#cfBody').addEventListener('click', (e) => {
  const it = e.target.closest('[data-cf]');
  if (it) return openConflict(it.dataset.cf);
  if (e.target.closest('[data-cfback]')) return renderConflictList();
  if (e.target.closest('[data-cfmerge]')) { $('.cf-merge').classList.remove('hidden'); $('#cfText').focus(); return; }
  const k = e.target.closest('[data-cfkeep]');
  if (k) resolveConflict(k.dataset.cfkeep);
});
$('#cfModal').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#cfModal').classList.add('hidden'); });
$('#cfModal').addEventListener('click', (e) => { if (e.target.id === 'cfModal') $('#cfModal').classList.add('hidden'); });

async function openAccounts() {
  $('#accModal').classList.remove('hidden');
  renderShare();
  accState.list = await api('/api/accounts').catch(() => []);
  renderAccounts();
  renderAccForm();
}
$('#actAccounts').addEventListener('click', openAccounts);
$('#accTypes').addEventListener('click', (e) => { const b = e.target.closest('[data-acc]'); if (b) { accState.kind = b.dataset.acc; renderAccForm(); } });
$('#accForm').addEventListener('click', (e) => {
  const a = e.target.closest('[data-ext]');
  if (!a) return;
  e.preventDefault();
  if (desktop) desktop.openExternal(a.dataset.ext); else window.open(a.dataset.ext, '_blank', 'noopener');
});
$('#accForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData($('#accForm'));
  const body = { type: ACC_FORMS[accState.kind].type };
  for (const [k, v] of form) body[k] = String(v);
  const btn = $('#accForm [type=submit]');
  btn.disabled = true;
  $('#accMsg').className = 'msg';
  $('#accMsg').textContent = 'Vérification…';
  if (body.type === 'microsoft') {
    try { await microsoftSignIn(body); } catch (err) { btn.disabled = false; $('#accMsg').className = 'msg err'; $('#accMsg').textContent = err.message; }
    return;
  }
  if (body.type === 'google') {
    try {
      const file = form.get('clientFile'); // read here, sent once to Cortex on this PC, which keeps it encrypted
      if (file && file.size > 100 * 1024) throw new Error('Ce fichier est trop gros pour être celui de Google : choisis le JSON téléchargé à la création du client.');
      await googleSignIn({ client: file && file.size ? await file.text() : '', label: body.label, mine: form.has('mine'), what: ACC_FORMS[accState.kind].what });
    } catch (err) { btn.disabled = false; $('#accMsg').className = 'msg err'; $('#accMsg').textContent = err.message; }
    return;
  }
  try {
    await api('/api/accounts', { method: 'POST', body });
    $('#accMsg').className = 'msg ok';
    $('#accMsg').textContent = 'Ajouté ! Synchronisation en cours.';
    accState.list = await api('/api/accounts');
    renderAccounts();
    setTimeout(renderAccForm, 1500); // the password field is cleared
  } catch (err) {
    $('#accMsg').className = 'msg err';
    $('#accMsg').textContent = err.message;
  } finally { btn.disabled = false; }
});
$('#accList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-aact]');
  if (!b) return;
  const id = b.closest('[data-aid]').dataset.aid;
  const a = accState.list.find((x) => x.id === id);
  if (b.dataset.aact === 'sync') await api('/api/accounts/sync', { method: 'POST', body: { id } }).catch((err) => toastError(err));
  else if (b.dataset.aact === 'reconnect') reconnectAccount(id); // Google or Microsoft ended the access
  else if (b.dataset.aact === 'renew') renewAccount(id); // a new app password or link
  else if (confirm(a?.type === 'google' ? `Retirer « ${a.label} » ?\nLa liste de ses fichiers est effacée de Cortex (rien n'est touché dans Google Drive).`
    : `Retirer « ${a?.label} » ?\nSes mails / événements sont effacés de Cortex (rien n'est touché sur ${a?.type === 'gmail' ? 'Gmail' : 'l\'agenda'}).`)) {
    await api('/api/accounts?id=' + encodeURIComponent(id), { method: 'DELETE' }).catch((err) => toastError(err));
    accState.list = await api('/api/accounts').catch(() => []);
    renderAccounts();
  }
});
$('#accModal').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#accModal').classList.add('hidden'); });
$('#accModal').addEventListener('click', (e) => { if (e.target.id === 'accModal') $('#accModal').classList.add('hidden'); });
function onAccountsEvent(list) {
  accState.list = list || [];
  if (!$('#accModal').classList.contains('hidden')) renderAccounts();
  renderHealth();
  calEvents.at = 0; // new events: the journal reloads its month
  if (!$('#viewJournal').classList.contains('hidden')) renderJournal();
}

// ---------- accounts that need the user (public/errors.js troubles): a dot on « Comptes », a line on the home page ----------
function renderHealth() {
  const list = CortexErrors.troubles(accState.list);
  const btn = $('#actAccounts');
  btn.classList.toggle('alert', list.length > 0);
  btn.title = list.length ? `Comptes : ${list.length > 1 ? `${list.length} comptes ont besoin de toi` : 'un compte a besoin de toi'}` : 'Comptes : mails et agendas';
  if (list.length) btn.setAttribute('aria-label', btn.title); else btn.removeAttribute('aria-label');
  window.Dashboard?.health(list);
}
// Google or Microsoft ended Cortex's access: the same sign-in again, in the Accounts window
async function reconnectAccount(id) {
  if ($('#accModal').classList.contains('hidden')) await openAccounts();
  const a = accState.list.find((x) => x.id === id);
  if (!a) return;
  const failed = (err) => { renderAccForm(); $('#accMsg').className = 'msg err'; $('#accMsg').textContent = err.message; };
  if (a.type === 'outlook') {
    accState.kind = 'outlook';
    renderAccForm();
    $('#accForm').scrollIntoView({ block: 'nearest' });
    const s = await api('/api/accounts/settings').catch(() => ({}));
    if (s.msClientId) microsoftSignIn({ clientId: s.msClientId, label: a.label }).catch(failed); // else the form asks for the app id
    return;
  }
  // the file chosen the first time is kept with the account: not asked again
  accState.kind = a.type === 'gcal' ? 'gcal' : 'gdrive';
  renderAccForm();
  $('#accForm').scrollIntoView({ block: 'nearest' });
  googleSignIn({ account: id, what: a.type === 'gcal' ? 'calendar' : undefined }).catch(failed);
}
// a new app password (Gmail, iCloud) or link (iCal) for an account whose old one is refused
async function renewAccount(id) {
  const a = accState.list.find((x) => x.id === id);
  if (!a || !a.renewable) return;
  const url = a.renewable === 'url';
  const value = await askText({
    title: url ? `Nouveau lien pour « ${a.label} »` : `Nouveau mot de passe pour « ${a.label} »`,
    label: url ? 'Lien de l\'agenda (iCal)' : a.type === 'gmail' ? `Mot de passe d'application de ${a.user || 'ce compte'}` : `Mot de passe pour app de ${a.user || 'ce compte'}`,
    hint: url ? 'Copie le lien secret au format iCal depuis les réglages de ton agenda.'
      : a.type === 'gmail' ? 'Crée-le sur ton compte Google → Sécurité → Mots de passe des applications (16 lettres). Pas ton mot de passe Google habituel.'
        : 'Crée-le sur ton compte Apple → Connexion et sécurité → Mots de passe pour app.',
    placeholder: url ? 'https://…/basic.ics' : a.type === 'gmail' ? 'abcd efgh ijkl mnop' : 'abcd-efgh-ijkl-mnop',
    ok: 'Vérifier et enregistrer', type: url ? 'url' : 'password',
  });
  if (!value) return;
  toast('Vérification…', 8000);
  try {
    await api('/api/accounts/renew', { method: 'POST', body: { id, value } });
    toast(`« ${a.label} » est réparé : synchronisation en cours.`, 4000);
  } catch (e) { toast(CortexErrors.explain(e, { where: 'page' }).message, 6000, { label: 'Recommencer', run: () => renewAccount(id) }); } // typed again
}

// ---------------- "Dossiers branchés": pick the OneDrive, disks and folders the brain can read ----------------
const VOL_ICON = { onedrive: icon('cloud'), gdrive: icon('cloud'), dropbox: icon('cloud'), icloud: icon('cloud'), folder: icon('folder'), picked: icon('folder'), disk: icon('disk'), removable: icon('plug'), network: icon('globe') };
const VOL_GROUPS = [['Cloud', ['onedrive', 'gdrive', 'dropbox', 'icloud']], ['Dossiers', ['folder']], ['Disques', ['disk', 'removable', 'network']], ['Dossiers choisis', ['picked']], ['Pas sur ce PC', ['away']]];
// a source saved by another PC (its disk), or in a cloud drive this PC does not have
function volAwayRow(p) {
  const why = p.status === 'other-pc' ? `sur « ${esc(p.machine || 'un autre PC')} » · ${esc(p.detail)}`
    : p.status === 'no-cloud' ? `${esc(p.detail)} · ce cloud n'est pas connecté sur ce PC`
      : `introuvable sur ce PC · ${esc(p.detail)}`;
  return `<div class="vol-node"><div class="vol-row away"><span class="exp"></span><span class="ico">${icon(p.status === 'other-pc' ? 'pc' : 'cloud')}</span>
    <div class="main"><div class="name">${esc(p.label)}</div><div class="sub">${why}</div></div>
    <button class="rm" data-vrm="${esc(p.name)}" title="Débrancher sur tous mes PC">✕</button></div></div>`;
}
async function volMachines() {
  const r = await api('/api/machines').catch(() => null);
  if (!r) return;
  $('#volPcName').textContent = r.me.name;
  const others = r.machines.filter((x) => !x.me);
  $('#volPcOthers').textContent = others.length ? 'Mes autres PC : ' + others.map((x) => x.name).join(', ') : 'Ouvre Cortex sur tes autres PC (même dossier de notes) : ils apparaîtront ici.';
}
function volSub(p) {
  const bits = [];
  if (p.mounted) {
    const n = state.notes.filter((x) => x.id.startsWith(p.mounted + '/')).length;
    bits.push(`<span class="on">branché · ${n.toLocaleString('fr-FR')} élément${n > 1 ? 's' : ''}</span>`);
    if (p.stats?.truncated) bits.push('<span class="warn">trop gros : lecture limitée, choisis des dossiers plus précis</span>');
  } else if (p.includedIn) bits.push(`dans « ${esc(p.includedIn)} » · coche pour l'avoir aussi comme dossier à part`);
  if (p.hasVault) bits.push('contient ton dossier de notes (ses notes restent à part)');
  if (p.contains?.length) bits.push(`contient ${p.contains.map((c) => '« ' + esc(c) + ' »').join(', ')}, affiché${p.contains.length > 1 ? 's' : ''} à part`);
  bits.push(esc(p.detail || p.path));
  return bits.join(' · ');
}
function volRow(p, lvl = 0) {
  return `<div class="vol-node" data-path="${esc(p.path)}" data-mounted="${esc(p.mounted || '')}"><div class="vol-row" style="--lvl:${lvl}">
    <button class="exp" data-vexp title="Voir les sous-dossiers">▸</button>
    <input type="checkbox" data-vchk ${p.mounted ? 'checked' : ''} aria-label="Brancher ${esc(p.label || p.name)}">
    <span class="ico">${VOL_ICON[p.kind] || icon('folder')}</span>
    <div class="main"><div class="name">${esc(p.label || p.name)}</div><div class="sub">${volSub(p)}</div></div></div>
    <div class="vol-children"></div></div>`;
}
const volState = { list: [], busy: false };
// a cloud this PC does not synchronise is not in the list: say why, and what to do (a mail account gives no access to its files)
const VOL_CLOUDS = { onedrive: 'OneDrive', gdrive: 'Google Drive', dropbox: 'Dropbox', icloud: 'iCloud Drive' };
function volCloudHelp(list) {
  const missing = Object.keys(VOL_CLOUDS).filter((k) => !list.some((p) => p.kind === k)).map((k) => VOL_CLOUDS[k]);
  if (!missing.length) return '';
  const names = missing.length > 1 ? missing.slice(0, -1).join(', ') + ' ou ' + missing[missing.length - 1] : missing[0];
  return `<details class="vol-help"><summary>${esc(names)} n'est pas dans la liste ?</summary>
    <p>Cortex lit les fichiers qui sont sur ce PC. Installe l'application du cloud (« Google Drive pour ordinateur », OneDrive, Dropbox, iCloud pour Windows) et connecte-toi : son dossier apparaît dans l'Explorateur de fichiers. Rouvre ensuite cette fenêtre et coche-le.</p>
    <p>Une adresse Gmail ou Outlook ajoutée dans Comptes donne les mails et l'agenda, pas les fichiers du Drive.</p></details>`;
}
async function openVolumes(fresh = false) {
  $('#volModal').classList.remove('hidden');
  $('#volList').innerHTML = '<div class="acc-empty">Recherche de tes disques et de tes clouds…</div>';
  volMachines();
  volState.list = await api('/api/places' + (fresh ? '?fresh=1' : '')).catch(() => []);
  $('#volList').innerHTML = VOL_GROUPS.map(([title, kinds]) => {
    const items = volState.list.filter((p) => kinds.includes(p.kind));
    return items.length ? `<div class="vol-group">${title}</div>` + items.map((p) => (p.kind === 'away' ? volAwayRow(p) : volRow(p))).join('') : '';
  }).join('') || '<div class="acc-empty">Aucun disque ni cloud trouvé : utilise « Choisir un autre dossier… ».</div>';
  $('#volList').insertAdjacentHTML('beforeend', volCloudHelp(volState.list));
}
async function volExpand(node, force = false) {
  const box = node.querySelector(':scope > .vol-children');
  const btn = node.querySelector(':scope > .vol-row .exp');
  if (box.innerHTML && !force) { box.innerHTML = ''; btn.classList.remove('open'); return; }
  btn.classList.add('open');
  const lvl = Number(node.querySelector(':scope > .vol-row').style.getPropertyValue('--lvl') || 0) + 1;
  let kids;
  try { kids = await api('/api/places/children?path=' + encodeURIComponent(node.dataset.path)); } catch (e) { toastError(e); return; }
  box.innerHTML = kids.length ? kids.map((k) => volRow({ ...k, kind: 'folder', label: k.name, detail: ' ' }, lvl)).join('') : `<div class="vol-row" style="--lvl:${lvl}"><span class="sub">Pas de sous-dossier</span></div>`;
}
async function volToggle(input) {
  const node = input.closest('.vol-node');
  const dir = node.dataset.path;
  const label = node.querySelector('.name').textContent;
  const mounted = node.dataset.mounted; // name of the source when this row is plugged in
  if (!input.checked) {
    if (!mounted || !confirm(`Débrancher « ${label} » ?\nSes notes et documents sortent du cerveau ; les fichiers ne sont pas touchés.`)) { input.checked = true; return; }
    await api('/api/mounts?name=' + encodeURIComponent(mounted), { method: 'DELETE' }).catch((e) => toastError(e));
  } else {
    if (/^[A-Za-z]:[\\/]?$/.test(dir) && !confirm(`Brancher tout le disque ${dir} ?\nCortex lira tes notes, PDF et documents de tout le disque (hors dossiers système). Ça peut prendre un moment ; un dossier plus précis est souvent plus utile.`)) { input.checked = false; return; }
    $('#volBusy').textContent = `Lecture de « ${label} »…`;
    $$('#volList input').forEach((x) => { x.disabled = true; });
    try {
      const r = await api('/api/mounts', { method: 'POST', body: { path: dir, label } });
      toast(`« ${label} » branché · ${r.notes} élément${r.notes > 1 ? 's' : ''}${r.replaced?.length ? ' (remplace ' + r.replaced.map((n) => spaceName(n)).join(', ') + ')' : ''}${r.truncated ? ' · trop gros, lecture limitée' : ''}`, 4000);
    } catch (e) { toast('Impossible : ' + e.message, 4000); }
  }
  $('#volBusy').textContent = '';
  await loadNotes();
  await openVolumes();
}
$('#btnVolumes').addEventListener('click', () => openVolumes());
$('#spaces').addEventListener('click', (e) => { if (e.target.closest('[data-volumes]')) { e.stopPropagation(); openVolumes(); } }, true);
$('#volPcRename').addEventListener('click', async () => {
  const name = await askText({ title: 'Nom de ce PC', label: 'Affiché sur tes autres PC', value: $('#volPcName').textContent, ok: 'Enregistrer' });
  if (!name) return;
  try { await api('/api/machines', { method: 'POST', body: { name } }); volMachines(); } catch (e) { toastError(e); }
});
$('#volList').addEventListener('click', async (e) => {
  const rm = e.target.closest('[data-vrm]');
  if (rm) {
    if (!confirm('Débrancher ce dossier sur tous tes PC ?\nLes fichiers ne sont pas touchés.')) return;
    await api('/api/mounts?name=' + encodeURIComponent(rm.dataset.vrm), { method: 'DELETE' }).catch((err) => toastError(err));
    await loadNotes();
    return openVolumes();
  }
  const exp = e.target.closest('[data-vexp]');
  if (exp) volExpand(exp.closest('.vol-node'));
});
$('#volList').addEventListener('change', (e) => { const c = e.target.closest('[data-vchk]'); if (c) volToggle(c); });
$('#volPick').addEventListener('click', async () => {
  const dir = desktop ? await desktop.pickFolder('Brancher un dossier au cerveau') : await askText({ title: 'Brancher un dossier', label: 'Chemin complet du dossier', ok: 'Brancher', placeholder: 'ex : D:\\Cours' });
  if (!dir) return;
  $('#volBusy').textContent = 'Lecture du dossier…';
  try { const r = await api('/api/mounts', { method: 'POST', body: { path: dir.trim() } }); toast(`Branché · ${r.notes} éléments`); } catch (err) { toast('Impossible : ' + err.message, 4000); }
  $('#volBusy').textContent = '';
  await loadNotes();
  openVolumes();
});
$('#volModal').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#volModal').classList.add('hidden'); });
$('#volModal').addEventListener('click', (e) => { if (e.target.id === 'volModal') $('#volModal').classList.add('hidden'); });

function renderAiEmpty() {
  const sugg = state.current
    ? ['Résume cette note en 5 points', 'Quelles notes sont liées à celle-ci et pourquoi ?', 'Quelles pistes restent à tester ici ?']
    : ["Qu'est-ce que je sais sur OAuth ? Cite mes notes", 'Quels findings ai-je confirmés, par programme ?', 'Quels liens entre mes cours et mes hunts ?'];
  const intro = profileState.filled
    ? `<div class="ai-profile-intro"><div class="row"><button class="btn-ghost small" data-interview="1" title="L'assistant te pose des questions sur ce qui manque à ton profil et note tes réponses">Compléter mon profil</button><button class="btn-ghost small" data-q="${esc(PROFILE_PROMPTS.brain)}" title="${DEDUCE_TIP}">Déduire de mon cerveau</button></div></div>`
    : `<div class="ai-profile-intro"><b>Apprends-lui qui tu es</b>Ta note « Moi » dit à l'assistant ce que tu sais faire, ce que tu as, tes projets et tes objectifs : il s'en sert pour te répondre. Il propose des ajouts, tu décides.
      <div class="row"><button class="btn-ghost small" data-interview="1">Compléter mon profil</button><button class="btn-ghost small" data-q="${esc(PROFILE_PROMPTS.brain)}" title="${DEDUCE_TIP}">Déduire de mon cerveau</button></div></div>`;
  $('#aiLog').innerHTML = `<div class="ai-empty"><b>Demande à ton cerveau</b>Claude cherche dans tes notes, les lit et répond en citant ses sources.
    <div class="ai-sugg">${sugg.map((s) => `<button data-q="${esc(s)}">${esc(s)}</button>`).join('')}</div>${intro}</div>`;
}
function renderAiCtx() {
  const chips = [];
  if (state.current && aiState.useNote) chips.push(`<span title="${esc(state.current.id)}">Note <b>${esc(state.current.id.split('/').pop())}</b><button data-drop="note" title="Ne pas l'utiliser">✕</button></span>`);
  if (state.scope && aiState.useScope) chips.push(`<span title="${esc(state.scope)}">Dossier <b>${esc(scopeTitle(state.scope))}</b><button data-drop="scope" title="Chercher partout">✕</button></span>`);
  if (profileState.filled && aiState.useProfile) chips.push('<span title="Ta note « Moi » est envoyée à Claude avec tes questions">Profil <b>Moi</b><button data-drop="profile" title="Ne pas l\'utiliser dans cette conversation">✕</button></span>');
  $('#aiCtx').innerHTML = chips.join('');
}
$('#aiCtx').addEventListener('click', (e) => {
  const b = e.target.closest('[data-drop]');
  if (!b) return;
  if (b.dataset.drop === 'note') aiState.useNote = false; else if (b.dataset.drop === 'profile') aiState.useProfile = false; else aiState.useScope = false;
  renderAiCtx();
});
$('#aiNew').addEventListener('click', () => {
  if (aiState.busy) aiState.ctrl?.abort();
  api('/api/ai/reset', { method: 'POST', body: { chatId: aiState.chatId } }).catch(() => {});
  aiState.chatId = newChatId();
  aiActions = []; renderActions();
  aiState.mode = 'chat';
  aiState.useNote = true;
  aiState.useScope = true;
  aiState.useProfile = true;
  store.set(lastChatKey(), null); // the one left stays in « Conversations »
  closeChats();
  renderAiEmpty();
  renderAiCtx();
  $('#aiInput').focus();
});

// ---------- the conversations kept (lib/chats.js): the list, one reopened, the last one back after a restart ----------
const CHAT_BACK_MS = 6 * 3600e3; // reopened by itself when the page comes back within this time
// one per folder of notes, like `tabs` and `side`: its conversations are kept with its local data
const lastChatKey = () => 'lastChat:' + (state.vaultPath || '');
function rememberChat() { store.set(lastChatKey(), { id: aiState.chatId, at: Date.now() }); }
const chatWhen = (t) => {
  const d = new Date(t);
  const day = new Date(t).setHours(0, 0, 0, 0);
  const today = new Date().setHours(0, 0, 0, 0);
  const hour = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (day === today) return `aujourd'hui à ${hour}`;
  if (today - day <= 864e5 + 3600e3) return `hier à ${hour}`; // a change of hour in between
  return 'le ' + d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) + ` à ${hour}`;
};
function turnHtml(t) {
  const steps = (t.steps || []).map((s) => (s.err
    ? `<div class="ai-step err"><i></i>${esc(s.label)} — ${esc(s.err)}</div>`
    : `<div class="ai-step" ${s.id ? `data-note="${esc(s.id)}"` : ''}><i></i>${esc(s.label)}</div>`)).join('');
  return `<div class="ai-msg user">${esc(t.q)}</div><div class="ai-msg bot"><div class="ai-steps">${steps}</div><div class="ai-body markdown" data-answer="1"></div>`
    + `<div class="ai-sources">${(t.sources || []).map(sourceChip).join('')}</div>${t.error ? `<div class="ai-error">${esc(t.error)}</div>` : t.stopped && !t.a ? '<div class="ai-error">Réponse arrêtée.</div>' : ''}</div>`;
}
function renderChatTurns(c) {
  const log = $('#aiLog');
  log.innerHTML = `<div class="ai-resumed">Conversation commencée ${esc(chatWhen(c.created || c.updated))}</div>` + c.turns.map(turnHtml).join('');
  const bodies = log.querySelectorAll('[data-answer]');
  c.turns.forEach((t, i) => { if (bodies[i]) fillAnswer(bodies[i], t.a || ''); });
  log.scrollTop = log.scrollHeight;
}
async function openChat(id, { quiet = false } = {}) {
  // the one on screen: only back to it, its answer still coming, its cards and what was left out untouched
  if (!quiet && id === aiState.chatId && $('#aiLog .ai-msg')) { closeChats(); return true; }
  let c;
  try { c = await api('/api/ai/chat?id=' + encodeURIComponent(id)); } catch (e) {
    if (quiet) store.set(lastChatKey(), null); else toastError(e);
    return false;
  }
  if (!c?.turns?.length) return false;
  // brought back by itself: never over a question asked meanwhile (« Interroge-moi » opens the assistant too)
  if (quiet && (aiState.busy || $('#aiLog .ai-msg') || aiState.mode !== 'chat')) return false;
  if (aiState.busy) aiState.ctrl?.abort();
  if (aiState.chatId !== id) api('/api/ai/reset', { method: 'POST', body: { chatId: aiState.chatId } }).catch(() => {});
  aiState.chatId = id;
  aiState.mode = 'chat'; // never the profile interview: it is not kept
  aiState.useNote = true;
  aiState.useScope = true;
  aiState.useProfile = true;
  aiActions = []; renderActions();
  // the cards it prepared and not yet validated, while this run of Cortex keeps them
  api('/api/actions?chat=' + encodeURIComponent(id)).then((r) => { if (aiState.chatId === id) { aiActions = r.actions || []; renderActions(); } }).catch(() => {});
  closeChats();
  renderChatTurns(c);
  renderAiCtx();
  rememberChat();
  return true;
}
function closeChats() {
  if (!chatsState.open) return;
  chatsState.open = false;
  $('#aiChats').classList.add('hidden');
  $('#rpAI').classList.remove('listing');
  $('#aiConvs').setAttribute('aria-expanded', 'false');
}
async function renderChats() {
  const q = $('#aiChatsQ').value.trim();
  const list = $('#aiChatsList');
  let r;
  try { r = await api('/api/ai/chats?q=' + encodeURIComponent(q)); } catch (e) { list.innerHTML = `<div class="ai-chats-empty">${esc(CortexErrors.explain(e, { where: 'page' }).message)}</div>`; return; }
  if ($('#aiChatsQ').value.trim() !== q) return; // typed more meanwhile
  const chats = r.chats || [];
  list.innerHTML = chats.length ? chats.map((c) => `<div class="ai-chat-item${c.id === aiState.chatId ? ' on' : ''}">`
    + `<button type="button" class="ai-chat-open" data-open="${esc(c.id)}"><b>${esc(c.title)}</b><small>${esc(chatWhen(c.updated))} · ${c.turns} ${c.turns > 1 ? 'questions' : 'question'}</small><span>${esc(c.preview)}</span></button>`
    + `<button type="button" class="ai-chat-del" data-del="${esc(c.id)}" title="Supprimer cette conversation" aria-label="Supprimer la conversation « ${esc(c.title)} »">${icon('trash')}</button></div>`).join('')
    : `<div class="ai-chats-empty">${q ? 'Aucune conversation ne contient ces mots.' : 'Pas encore de conversation gardée : tes échanges avec l\'assistant apparaîtront ici.'}</div>`;
}
$('#aiConvs').addEventListener('click', () => {
  if (chatsState.open) { closeChats(); return; }
  if (!$('#aiSetup').classList.contains('hidden')) { toast("Connecte d'abord l'assistant pour rouvrir une conversation.", 3500); return; }
  chatsState.open = true;
  chatsState.del = null;
  $('#aiChats').classList.remove('hidden');
  $('#rpAI').classList.add('listing'); // the conversation, its cards and the box step aside (style.css)
  $('#aiConvs').setAttribute('aria-expanded', 'true');
  $('#aiChatsQ').value = '';
  renderChats();
  $('#aiChatsQ').focus();
});
$('#aiChatsClose').addEventListener('click', () => { closeChats(); $('#aiConvs').focus(); });
$('#aiChatsQ').addEventListener('input', () => { clearTimeout(chatsState.timer); chatsState.timer = setTimeout(renderChats, 200); });
$('#aiChats').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeChats(); $('#aiConvs').focus(); } });
$('#aiChatsList').addEventListener('click', async (e) => {
  const open = e.target.closest('[data-open]');
  if (open) { if (await openChat(open.dataset.open)) $('#aiInput').focus(); return; }
  const del = e.target.closest('[data-del]');
  if (!del) return;
  // a second click confirms: deleted for good, from this PC (never in the folder of notes)
  if (chatsState.del !== del.dataset.del) {
    chatsState.del = del.dataset.del;
    del.classList.add('sure');
    del.innerHTML = 'Supprimer ?';
    setTimeout(() => { if (chatsState.del === del.dataset.del) { chatsState.del = null; del.classList.remove('sure'); del.innerHTML = icon('trash'); } }, 4000);
    return;
  }
  chatsState.del = null;
  try {
    // the one on screen still answering: stopped first (the server drops it too, never kept after the deletion)
    if (del.dataset.del === aiState.chatId && aiState.busy) aiState.ctrl?.abort();
    await api('/api/ai/chat?id=' + encodeURIComponent(del.dataset.del), { method: 'DELETE' });
    if (del.dataset.del === aiState.chatId) { // the one on screen: a new one starts
      aiState.chatId = newChatId(); aiActions = []; renderActions(); store.set(lastChatKey(), null); renderAiEmpty();
    }
    toast('Conversation supprimée');
    renderChats();
  } catch (err) { toastError(err); }
});
// the page reopened (Cortex restarted, the window reloaded): the last conversation comes back if it is recent
async function restoreLastChat() {
  const last = store.get(lastChatKey(), null);
  if (!last?.id || Date.now() - (last.at || 0) > CHAT_BACK_MS) return;
  if ($('#aiLog .ai-msg')) return; // something asked meanwhile
  await openChat(last.id, { quiet: true });
}

const aiInput = $('#aiInput');
aiInput.addEventListener('input', () => { aiInput.style.height = 'auto'; aiInput.style.height = Math.min(aiInput.scrollHeight, 160) + 'px'; });
aiInput.addEventListener('focus', renderAiCtx);
aiInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); aiSubmit(); }
});
$('#aiSend').addEventListener('click', () => (aiState.busy ? aiState.ctrl?.abort() : aiSubmit()));
$('#aiLog').addEventListener('keydown', (e) => { // a source is opened with Enter too
  if (e.key === 'Enter' && e.target.matches('.ai-sources [role="link"]')) { e.preventDefault(); e.target.click(); }
});
$('#aiLog').addEventListener('click', (e) => {
  if (e.target.closest('[data-interview]')) {
    if (aiState.busy) return;
    // on a new id, never on a kept conversation's: the interview is not kept, and its rights stay with it
    api('/api/ai/reset', { method: 'POST', body: { chatId: aiState.chatId } }).catch(() => {});
    aiState.chatId = newChatId(); aiActions = []; renderActions();
    aiState.mode = 'interview'; aiInput.value = PROFILE_PROMPTS.interview; aiSubmit(); return;
  }
  const q = e.target.closest('[data-q]');
  if (q) { aiInput.value = q.dataset.q; aiSubmit(); return; }
  const page = e.target.closest('.ai-sources [data-url]');
  if (page) { window.open(page.dataset.url, '_blank', 'noopener'); return; } // the app opens it in the browser
  const link = e.target.closest('.wikilink, [data-note]');
  if (link) {
    e.preventDefault();
    const target = link.dataset.note || link.dataset.target;
    const id = state.byId.has(target) ? target : resolve(target);
    if (id) openNote(id); else if (/^(Mail|Agenda|Drive)\//.test(target)) openNote(target); else toast('Note introuvable : ' + target);
  }
  const tag = e.target.closest('.tag');
  if (tag) searchFor('#' + tag.dataset.tag);
});

// an answer that failed: what happened, in French, and the way out (« Réessayer » asks the same question again)
function aiShowError(bot, message, { update = false, again = null } = {}) {
  const box = document.createElement('div');
  box.className = 'ai-error';
  box.textContent = message;
  if (update) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ai-update', textContent: 'Mettre à jour Claude Code' });
    b.addEventListener('click', async () => {
      try { const r = await api('/api/ai/update', { method: 'POST' }); await termRun(r.cmd); toast('Mise à jour lancée dans le terminal : repose ta question quand elle est finie', 4000); } catch (e) { toastError(e); }
    });
    box.append(' ', b);
  }
  if (again) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ai-retry', textContent: 'Réessayer' });
    b.addEventListener('click', () => {
      if (aiState.busy) { toast('Attends la fin de la réponse en cours, ou arrête-la.'); return; }
      // the failed question and its answer go: the same question is asked again in their place
      const mine = bot.previousElementSibling;
      if (mine?.classList.contains('user')) mine.remove();
      bot.remove();
      aiAsk(again, { retry: true }); // the server replaces the failed answer it kept, as here
    });
    box.append(' ', b);
  }
  bot.append(box);
}

function aiSubmit() {
  const text = aiInput.value.trim();
  if (!text || aiState.busy) return;
  aiInput.value = '';
  aiInput.style.height = 'auto';
  aiState.waiting = null;
  aiAsk(text);
}
// a question asked from elsewhere in the page (« Interroge-moi » of a test, on the home page): the assistant opens
// and answers, without touching what the user is typing in its box; not set up yet, or busy, the question waits in
// the box (aiState.waiting) when it is empty or holds an older question put there the same way
async function askAssistant(text) {
  setPanel(true);
  setRightTab('ai');
  closeChats(); // the list of conversations steps aside: the question, its answer and the box must show
  const s = aiState.configured === null ? await aiStatus() : aiState.status || {};
  if (aiState.busy && text === aiState.asked) return; // the second click of a double click: already being answered
  if (aiState.mode === 'interview') { // never inside the profile interview, even while it answers (stopped then)
    $('#aiNew').click();
    for (let i = 0; aiState.busy && i < 250; i++) await new Promise((r) => setTimeout(r, 20));
  }
  const draft = aiInput.value.trim();
  const mine = Boolean(draft) && draft !== text && draft !== aiState.waiting; // typed by the user: never touched
  const clear = () => { aiInput.value = ''; aiInput.dispatchEvent(new Event('input')); };
  if (s.engine && !aiState.busy) {
    if (draft && !mine) clear(); // the question that waited goes now: out of the box, Entrée would send it again
    aiState.waiting = null;
    aiState.asked = text;
    aiAsk(text);
    return;
  }
  if (mine) {
    toast(!s.engine ? "Connecte d'abord l'assistant, puis redemande : ta question en cours est restée dans sa case."
      : "L'assistant répond encore et ta question en cours est dans sa case : redemande quand il aura fini.", 4500);
    return;
  }
  aiInput.value = text;
  aiState.waiting = text;
  aiInput.dispatchEvent(new Event('input'));
  if (!s.engine) toast("Connecte d'abord l'assistant : ta demande t'attendra dans sa case.", 4000);
  else toast("L'assistant répond encore : ta demande t'attend dans sa case.", 3500);
}
window.askAssistant = askAssistant;

// what the assistant read, under its answer: a click opens it (a note or an item here, a page in the browser)
const SOURCE_KIND = {
  note: ['note', 'Note'], mail: ['mail', 'Mail'], event: ['calendar', 'Agenda'], drive: ['folder', 'Google Drive'],
  attachment: ['clip', 'Pièce jointe'], web: ['globe', 'Page web'],
};
function sourceChip(s) {
  const [ic, what] = SOURCE_KIND[s.kind] || SOURCE_KIND.note;
  const tip = s.url ? `${what} · ${s.url}` : s.kind === 'attachment' ? `${what} du mail « ${s.of || ''} »` : s.kind === 'note' ? prettyPath(s.id) : `${what} · ${s.label}`;
  const open = s.url ? `data-url="${esc(s.url)}"` : `data-note="${esc(s.id)}"`;
  return `<span ${open} class="src-${esc(s.kind)}" title="${esc(tip)}" role="link" tabindex="0">${icon(ic)}<span>${esc(s.label)}</span></span>`;
}

// an answer of the assistant, written in Markdown: nothing loads from the internet by itself (public/safe-html.js),
// note names shown rather than full paths (the path stays in the tooltip)
function fillAnswer(body, answer) {
  body.innerHTML = neutralizeRemote(renderMarkdown(answer));
  body.querySelectorAll('.wikilink').forEach((a) => {
    if (a.textContent.includes('/') && a.textContent === a.dataset.target) {
      a.title = prettyPath(a.textContent);
      a.textContent = a.textContent.split('/').pop();
    }
  });
}

async function aiAsk(text, { retry = false } = {}) {
  const chatId = aiState.chatId;
  const log = $('#aiLog');
  if (log.querySelector('.ai-empty')) log.innerHTML = '';
  log.insertAdjacentHTML('beforeend', `<div class="ai-msg user">${esc(text)}</div>`);
  const bot = document.createElement('div');
  bot.className = 'ai-msg bot';
  bot.innerHTML = '<div class="ai-steps"></div><div class="ai-body markdown"><div class="ai-thinking"><span></span><span></span><span></span></div></div><div class="ai-sources"></div>';
  log.appendChild(bot);
  const steps = bot.querySelector('.ai-steps');
  const body = bot.querySelector('.ai-body');
  const stick = () => { if (log.scrollHeight - log.scrollTop - log.clientHeight < 120) log.scrollTop = log.scrollHeight; };
  log.scrollTop = log.scrollHeight;

  let answer = '';
  let needBreak = false; // text written after a tool call starts a new paragraph
  let wrote = false; // a task added or a card prepared by this answer: no « Réessayer » (it would be done twice)
  let renderTimer = null;
  const renderAnswer = () => {
    renderTimer = null;
    fillAnswer(body, answer);
    stick();
  };
  const context = {
    note: aiState.useNote && state.current ? state.current.id : null,
    scope: aiState.useScope && state.scope ? state.scope : null,
  };

  aiState.busy = true;
  aiState.ctrl = new AbortController();
  // known before its answer: the window reloaded meanwhile finds it again (the server keeps the turn, even cut)
  if (aiState.mode === 'chat') rememberChat();
  $('#aiSend').classList.add('stop');
  $('#aiSend').title = 'Arrêter';
  // the open Word, Excel or PowerPoint file goes with the message: Claude may edit it. Word is saved, then read-only
  // until the answer ends; all three show the banner and the new state at the end
  let docClaude = false;
  try {
    docClaude = !!(context.note && await docClaudeStart(context.note));
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' },
      body: JSON.stringify({ chatId: aiState.chatId, text, context, model: aiCurrentModel()?.id, effort: aiCurrentEffort()?.id, useProfile: aiState.useProfile, mode: aiState.mode, retry }),
      signal: aiState.ctrl.signal,
    });
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (!chunk.startsWith('data: ')) continue;
        const ev = JSON.parse(chunk.slice(6));
        if (ev.type === 'text') {
          if (!ev.delta) continue;
          if (needBreak && answer.trim()) answer = answer.replace(/\s*$/, '\n\n');
          needBreak = false;
          answer += ev.delta;
          if (!renderTimer) renderTimer = setTimeout(renderAnswer, 60);
        } else if (ev.type === 'tool') {
          needBreak = true;
          if (ev.write) wrote = true;
          steps.insertAdjacentHTML('beforeend', `<div class="ai-step" ${ev.id ? `data-note="${esc(ev.id)}"` : ''}><i></i>${esc(ev.label)}</div>`);
          stick();
        } else if (ev.type === 'tool_error') {
          steps.insertAdjacentHTML('beforeend', `<div class="ai-step err"><i></i>${esc(ev.label)} — ${esc(ev.message)}</div>`); // said in French by Cortex
        } else if (ev.type === 'sources') {
          bot.querySelector('.ai-sources').innerHTML = (ev.items || ev.ids.map((id) => ({ kind: 'note', id, label: id.split('/').pop() }))).map(sourceChip).join('');
        } else if (ev.type === 'error') {
          if (['no-key', 'bad-key', 'login', 'no-cli'].includes(ev.code)) aiStatus().then(() => showAISetup(true));
          aiShowError(bot, ev.message, { update: ev.code === 'update', again: ev.retry ? text : null }); // already said in French by Cortex
          if (docClaude) docClaudeEnd();
        } else if (ev.type === 'done') {
          if (docClaude) docClaudeEnd();
        }
      }
    }
  } catch (e) {
    // cut off: asked again only if nothing was written yet (a task added twice otherwise)
    if (e.name !== 'AbortError') aiShowError(bot, CortexErrors.explain(e, { where: 'page' }).message + (wrote ? ' ' + CortexErrors.WROTE : ''), { again: wrote ? null : text });
  } finally {
    clearTimeout(renderTimer);
    if (answer) renderAnswer(); else body.querySelector('.ai-thinking')?.remove();
    aiState.busy = false;
    aiState.asked = null; // the double-click guard of askAssistant holds only while that question is answered
    aiState.ctrl = null;
    if (aiState.mode === 'chat' && aiState.chatId === chatId) rememberChat(); // kept by the server (lib/chats.js): back after a restart
    if (docClaude) docClaudeEnd(); // stopped, or the stream ended without 'done'
    $('#aiSend').classList.remove('stop');
    $('#aiSend').title = 'Envoyer (Entrée)';
    stick();
  }
}

// ---------------- integrated terminal (VS Code-like bottom panel) ----------------
const termState = { id: null, xterm: null, fit: null, es: null, open: false, queue: '', flushTimer: null, resizeTimer: null };

function ensureXterm() {
  if (termState.xterm) return termState.xterm;
  if (!window.Terminal) { $('#termHost').innerHTML = '<div class="term-msg">Terminal indisponible.</div>'; return null; }
  const t = new window.Terminal({
    fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
    fontSize: 13,
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: 5000,
    allowTransparency: false,
    theme: {
      background: '#000000', foreground: '#d6d6da', cursor: '#c9c3ff', cursorAccent: '#000000', selectionBackground: 'rgba(201,195,255,0.3)',
      black: '#1c1c21', brightBlack: '#5c5c64', red: '#ff5c7a', brightRed: '#ff7a92', green: '#8fd8c0', brightGreen: '#a9e6d2',
      yellow: '#f2cf63', brightYellow: '#f7dc8a', blue: '#6fb2ff', brightBlue: '#94c6ff', magenta: '#c9c3ff', brightMagenta: '#ddd8ff',
      cyan: '#7fd3e8', brightCyan: '#a3e2f0', white: '#d6d6da', brightWhite: '#ffffff',
    },
  });
  const fit = new window.FitAddon.FitAddon();
  t.loadAddon(fit);
  t.open($('#termHost'));
  t.onData((d) => termSend(d));
  // Ctrl+C copies when text is selected, Ctrl+V pastes (like VS Code / Windows Terminal)
  t.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown' || !e.ctrlKey) return true;
    const k = e.key.toLowerCase();
    if (k === 'c' && t.hasSelection()) { navigator.clipboard.writeText(t.getSelection()); t.clearSelection(); return false; }
    if (k === 'v') { navigator.clipboard.readText().then((txt) => txt && termSend(txt)); return false; }
    if (e.code === 'Backquote') return false; // panel toggle, handled globally
    return true;
  });
  termState.xterm = t;
  termState.fit = fit;
  new ResizeObserver(() => termFit()).observe($('#termHost'));
  return t;
}
function termFit() {
  if (!termState.open || !termState.fit) return;
  try { termState.fit.fit(); } catch { return; }
  clearTimeout(termState.resizeTimer);
  termState.resizeTimer = setTimeout(() => {
    if (termState.id) api('/api/term/resize', { method: 'POST', body: { id: termState.id, cols: termState.xterm.cols, rows: termState.xterm.rows } }).catch(() => {});
  }, 120);
}
function termSend(data) {
  if (!termState.id) return;
  termState.queue += data;
  if (termState.flushTimer) return;
  termState.flushTimer = setTimeout(async () => {
    const chunk = termState.queue;
    termState.queue = '';
    termState.flushTimer = null;
    try { await api('/api/term/input', { method: 'POST', body: { id: termState.id, data: chunk } }); }
    catch { termState.xterm?.write('\r\n\x1b[90m[session terminée — clique + pour en ouvrir une autre]\x1b[0m\r\n'); termState.id = null; }
  }, 8);
}
function currentFolder() {
  if (state.scope && state.scope !== '~') return state.scope;
  return state.current?.data?.folder || '';
}
async function termStart(folder = '') {
  const t = ensureXterm();
  if (!t) return false;
  if (termState.id) termKill();
  termFit();
  t.reset();
  let r;
  try { r = await api('/api/term/start', { method: 'POST', body: { folder, cols: t.cols, rows: t.rows } }); }
  catch (e) { t.write('\x1b[31m' + e.message + '\x1b[0m\r\n'); return false; }
  termState.id = r.id;
  $('#termCwd').textContent = r.cwd;
  $('#termCwd').title = r.cwd;
  termState.es?.close();
  const es = new EventSource(`/api/term/stream?id=${encodeURIComponent(r.id)}&token=${encodeURIComponent(state.termToken)}`);
  termState.es = es;
  es.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.t === 'o') t.write(m.d);
    else if (m.t === 'x') {
      t.write(`\r\n\x1b[90m[processus terminé (${m.code})]\x1b[0m\r\n`);
      if (termState.id === r.id) termState.id = null;
      es.close();
    }
  };
  es.onerror = () => es.close(); // no auto-reconnect: it would replay the backlog twice
  t.focus();
  return true;
}
function termKill() {
  if (termState.id) api('/api/term/kill', { method: 'POST', body: { id: termState.id } }).catch(() => {});
  termState.es?.close();
  termState.id = null;
}
async function toggleTerminal(on = !termState.open) {
  termState.open = on;
  $('#termPanel').classList.toggle('hidden', !on);
  $('.main').classList.toggle('term-open', on);
  $('#actTerm').classList.toggle('active', on);
  if (!on) return;
  if (!termState.id) await termStart(currentFolder());
  else { termFit(); termState.xterm?.focus(); }
}
// run a command in the terminal (opens it if needed)
async function termRun(cmd) {
  if (!termState.open) await toggleTerminal(true);
  if (!termState.id) await termStart(currentFolder());
  setTimeout(() => termSend(cmd + '\r'), 600); // let the shell prompt appear first
}
$('#actTerm').addEventListener('click', () => toggleTerminal());
$('#termHide').addEventListener('click', () => toggleTerminal(false));
$('#termNew').addEventListener('click', () => termStart(''));
$('#termHere').addEventListener('click', () => termStart(currentFolder()));
$('#termKill').addEventListener('click', () => { termKill(); toggleTerminal(false); });
// drag the top edge to resize
$('#termResize').addEventListener('mousedown', (e) => {
  e.preventDefault();
  const main = $('.main');
  const startY = e.clientY;
  const startH = $('#termPanel').getBoundingClientRect().height;
  $('#termResize').classList.add('drag');
  const move = (ev) => {
    const h = Math.max(120, Math.min(startH + (startY - ev.clientY), main.clientHeight - 120));
    main.style.setProperty('--term-h', h + 'px');
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    $('#termResize').classList.remove('drag');
    store.set('termH', main.style.getPropertyValue('--term-h'));
    termFit();
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
});

// ---------------- vaults & sources (Obsidian-like switcher + manager) ----------------
const desktop = window.cortexApp || null; // bridge exposed by the desktop app (native folder picker)
const baseName = (p) => String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();

async function addFolderToBrain() {
  let dir = null;
  if (desktop) dir = await desktop.pickFolder('Brancher un dossier au cerveau');
  else dir = await askText({ title: 'Brancher un dossier au cerveau', label: 'Chemin complet du dossier', ok: 'Brancher', placeholder: 'ex : D:\\Cours' });
  if (!dir) return;
  try {
    const r = await api('/api/mounts', { method: 'POST', body: { path: dir.trim() } });
    toast(`« ${spaceName(r.name)} » ajouté · ${r.notes} notes`);
    await loadNotes();
    if (!$('#vaultManager').classList.contains('hidden')) renderVaultManager();
  } catch (e) { toast('Impossible : ' + e.message, 3500); }
}
async function removeSource(name) {
  if (!confirm(`Débrancher « ${spaceName(name)} » du cerveau ?\nLes fichiers ne sont pas touchés.`)) return;
  try {
    await api('/api/mounts?name=' + encodeURIComponent(name), { method: 'DELETE' });
    if (spaceOf(state.scope) === name) setScope('');
    await loadNotes();
    renderVaultManager();
    toast('Dossier débranché');
  } catch (e) { toast('Impossible : ' + e.message, 3500); }
}

async function toggleVaultMenu() {
  const m = $('#vaultMenu');
  if (!m.classList.contains('hidden')) { m.classList.add('hidden'); return; }
  let rec = { current: state.vaultPath, recent: [{ path: state.vaultPath, exists: true }] };
  if (desktop) rec = (await desktop.recentVaults()) || rec;
  const items = rec.recent.slice(0, 6).map((v) => `<div class="vm-item ${v.path === rec.current ? 'current' : ''}" data-open="${esc(v.path)}" title="${esc(v.path)}">${esc(baseName(v.path))}</div>`).join('');
  m.innerHTML = `<div class="vm-label">Dossiers de notes</div>${items}<div class="vm-sep"></div>
    <div class="vm-item" data-act="open">Ouvrir un autre dossier de notes…</div>
    <div class="vm-item" data-act="add">Brancher un dossier…</div>
    <div class="vm-item" data-act="manage">Gérer les dossiers…</div>
    <div class="vm-item" data-act="trash">Corbeille…</div>
    <div class="vm-item" data-act="remote">Accès à distance…</div>`;
  m.classList.remove('hidden');
}
$('#vaultBtn').addEventListener('click', toggleVaultMenu);
$('#btnManage').addEventListener('click', () => openVaultManager());
$('#vaultMenu').addEventListener('click', async (e) => {
  const it = e.target.closest('.vm-item');
  if (!it) return;
  $('#vaultMenu').classList.add('hidden');
  if (it.dataset.open) { if (it.dataset.open !== state.vaultPath && desktop) desktop.openVault(it.dataset.open); return; }
  if (it.dataset.act === 'open') return chooseVaultFolder();
  if (it.dataset.act === 'add') return addFolderToBrain();
  if (it.dataset.act === 'manage') return openVaultManager();
  if (it.dataset.act === 'trash') return openTrash();
  if (it.dataset.act === 'remote') return openRemote();
});

// ---------- mode serveur : réglé depuis ce PC seulement ----------
async function openRemote() {
  $('#remoteBox').classList.remove('hidden');
  try { renderRemote(await api('/api/remote')); } catch (e) { toastError(e); }
}
function renderRemote(s) {
  const st = $('#remoteState');
  const remoteHere = Boolean(s.remote);
  $('#remoteOn').checked = Boolean(s.enabled);
  for (const id of ['#remoteOn', '#remotePw', '#remotePwSave']) $(id).disabled = remoteHere;
  st.classList.toggle('warn', remoteHere || (s.enabled && !s.hasPassword) || s.enabled !== s.active);
  st.textContent = remoteHere ? 'Tu es connecté à distance : ces réglages se changent sur le PC serveur.'
    : !s.hasPassword ? (s.account?.enabled ? 'Tape ton mot de passe Cortex (celui de tes comptes partagés) pour ouvrir ce PC à tes appareils.' : 'Pas encore de compte Cortex : le mot de passe que tu choisis ici le crée.')
    : s.enabled !== s.active ? 'Redémarre Cortex pour appliquer ce changement.'
    : s.active ? `Accès à distance actif · ${s.sessions} appareil(s) connecté(s).` : "Accès à distance désactivé : Cortex ne répond qu'à ce PC.";
}
$('#remoteOn').addEventListener('change', async () => {
  try { renderRemote({ ...(await api('/api/remote/enable', { method: 'POST', body: { enabled: $('#remoteOn').checked } })), remote: false }); } catch (e) { toastError(e); }
});
$('#remotePwSave').addEventListener('click', async () => {
  try {
    await api('/api/remote/password', { method: 'POST', body: { password: $('#remotePw').value } });
    $('#remotePw').value = '';
    toast('Mot de passe Cortex enregistré (les autres appareils doivent se reconnecter)', 3500);
    renderRemote(await api('/api/remote'));
  } catch (e) { toastError(e); }
});
$('#remoteClose').addEventListener('click', () => $('#remoteBox').classList.add('hidden'));
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#vaultMenu, #vaultBtn')) $('#vaultMenu').classList.add('hidden'); });

function chooseVaultFolder() {
  if (desktop) return desktop.chooseVault();
  toast("Ouvrir un autre dossier de notes : disponible dans l'application Cortex, pas dans le navigateur", 3500);
}

function openVaultManager() {
  $('#vaultManager').classList.remove('hidden');
  renderVaultManager();
}
async function renderVaultManager() {
  $('#vmCurrent').textContent = state.vaultPath || '';
  // left: vaults
  let rec = { current: state.vaultPath, recent: [{ path: state.vaultPath, exists: true }] };
  if (desktop) rec = (await desktop.recentVaults()) || rec;
  $('#vmVaults').innerHTML = rec.recent.map((v) => `
    <div class="vm-vault ${v.path === rec.current ? 'current' : ''} ${v.exists ? '' : 'missing'}" data-open="${esc(v.path)}" title="${esc(v.path)}">
      <b>${esc(baseName(v.path))}</b><small>${esc(v.path)}</small>
      ${desktop && v.path !== rec.current ? `<button class="head-btn vm-forget" data-forget="${esc(v.path)}" title="Retirer de la liste">✕</button>` : ''}
    </div>`).join('');
  // right: mounted sources
  const mounts = await api('/api/mounts');
  $('#vmMounts').innerHTML = mounts.length ? mounts.map((m) => `
    <div class="vm-mount ${m.exists ? '' : 'missing'}">
      <i style="background:${hashColor(m.name)};box-shadow:0 0 6px ${hashColor(m.name)}"></i>
      <div><b>${esc(m.label || spaceName(m.name))}</b><small title="${esc(m.path)}">${esc(m.where || m.path)}${m.exists ? '' : m.machine ? ` · sur « ${esc(m.machine)} »` : ' · pas sur ce PC'}</small></div>
      <span class="count">${m.notes} notes</span>
      <button class="head-btn" data-view-space="${esc(m.name)}" title="Afficher dans l'explorateur">${icon('target')}</button>
      ${desktop && m.exists ? `<button class="head-btn" data-reveal="${esc(m.path)}" title="Ouvrir dans l'Explorateur Windows">↗</button>` : ''}
      <button class="head-btn" data-unmount="${esc(m.name)}" title="Débrancher (les fichiers restent)">✕</button>
    </div>`).join('') : '<div class="vm-hint">Aucun dossier branché pour l\'instant.</div>';
  $('#vmHint').textContent = desktop ? '' : 'Dans le navigateur, « Ouvrir un autre dossier de notes » n\'est pas disponible : passe par l\'application Cortex.';
}
$('#vmOpen').addEventListener('click', () => { chooseVaultFolder(); });
$('#vmAdd').addEventListener('click', addFolderToBrain);
$('#vmVaults').addEventListener('click', async (e) => {
  const f = e.target.closest('[data-forget]');
  if (f) { e.stopPropagation(); await desktop.forgetVault(f.dataset.forget); return renderVaultManager(); }
  const v = e.target.closest('[data-open]');
  if (v && v.dataset.open !== state.vaultPath && desktop) desktop.openVault(v.dataset.open);
});
$('#vmMounts').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.unmount) removeSource(b.dataset.unmount);
  else if (b.dataset.reveal) desktop?.reveal(b.dataset.reveal);
  else if (b.dataset.viewSpace) { $('#vaultManager').classList.add('hidden'); switchView('files'); setScope(b.dataset.viewSpace); }
});

// ---------------- global shortcuts & buttons ----------------
async function openDaily() { const { id } = await api('/api/daily', { method: 'POST' }); await loadNotes(); openNote(id, { pin: true }); }
$('#btnSwitcher').addEventListener('click', openSwitcher);
$('#btnNew').addEventListener('click', () => openNewModal());
$('#btnDaily').addEventListener('click', openDaily);
$('#btnGraph').addEventListener('click', () => ($('#graphView').classList.contains('hidden') ? openGraph() : $('#gClose').click()));
$('#emptyView').addEventListener('click', (e) => {
  const a = e.target.closest('[data-action]')?.dataset.action;
  if (a === 'new') openNewModal(); else if (a === 'graph') openGraph(); else if (a === 'daily') openDaily();
});
function setPanel(on) {
  state.panel = on;
  store.set('panel', on);
  $('#layout').classList.toggle('no-panel', !on);
  $('#btnPanel').classList.toggle('active', on);
  const tab = store.get('rpTab', 'links');
  $('#layout').classList.toggle('ai-wide', on && tab === 'ai');
  $('#actAI').classList.toggle('active', on && tab === 'ai');
  if (on && state.current && tab === 'links') renderLocalGraph();
}
$('#btnPanel').addEventListener('click', () => setPanel(!state.panel));
$('#btnFormat').addEventListener('click', () => {
  state.format = !state.format;
  store.set('format', state.format);
  $('#btnFormat').classList.toggle('active', state.format);
  setMode(state.mode);
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.code === 'Backquote') { e.preventDefault(); toggleTerminal(); return; }
  if (e.target.closest && e.target.closest('#termHost')) return; // the terminal keeps its own keys (Ctrl+L, Ctrl+R, Esc...)
  if (!e.ctrlKey && !e.metaKey) {
    if (e.key === 'Escape') {
      const open = $$('.modal:not([data-sticky])').filter((m) => !m.classList.contains('hidden'));
      if (open.length) open.forEach((m) => m.classList.add('hidden'));
      else if (!$('#graphView').classList.contains('hidden') && document.activeElement !== $('#graphFilter')) { if (state.brainSel && state.graph3d) state.graph3d.select(null); else closeGraph(); }
    }
    return;
  }
  const k = e.key.toLowerCase();
  const map = {
    s: () => { save(); flushDocSave(); }, p: openSwitcher, o: openSwitcher, n: () => openNewModal(), g: () => $('#btnGraph').click(), j: openDaily,
    e: () => setMode(state.mode === 'edit' ? 'split' : state.mode === 'split' ? 'read' : 'edit'),
    l: () => setPanel(!state.panel),
  };
  if (k === 'w' && !e.shiftKey && !e.altKey) { e.preventDefault(); closeActiveTab(); return; }
  if (k === 't' && e.shiftKey && !e.altKey) { e.preventDefault(); reopenTab(); return; }
  if (e.key === 'Tab' && !e.altKey) { e.preventDefault(); const id = Tabs.next(tabs, e.shiftKey ? -1 : 1); if (id != null && id !== tabs.active) activateTab(id); return; }
  if (e.shiftKey && k === 'f') { e.preventDefault(); switchView('search'); return; }
  if (e.shiftKey && k === 'e') { e.preventDefault(); switchView('files'); return; }
  if (e.shiftKey && k === 'j') { e.preventDefault(); switchView('journal'); return; }
  if (e.shiftKey && k === 'd') { e.preventDefault(); goHome(); return; }
  if (e.altKey && k === 'f') { e.preventDefault(); openFind(); return; }
  if (e.shiftKey && k === 'm') { e.preventDefault(); openVaultManager(); return; }
  if (e.shiftKey && k === 'a') { e.preventDefault(); setPanel(true); setRightTab('ai'); return; }
  if (map[k] && !e.shiftKey && !e.altKey) { e.preventDefault(); map[k](); }
});
window.addEventListener('popstate', route);
// help: rail button and F1 (Escape and the cross close it like every other window)
function toggleHelp(on = $('#helpModal').classList.contains('hidden')) {
  $('#helpModal').classList.toggle('hidden', !on);
  if (on) $('#helpModal [data-close]').focus();
}
$('#actHelp').addEventListener('click', () => toggleHelp());
$('#helpModal').addEventListener('click', (e) => { if (e.target.id === 'helpModal') toggleHelp(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'F1') { e.preventDefault(); toggleHelp(); } });
// back to the dashboard: the open note is left like with the browser's Back, the tabs stay
function goHome() {
  if (location.hash.replace(/^#\/?/, '')) { history.pushState(null, '', '#/'); route(); } else showHome();
}
$('#actHome').addEventListener('click', goHome);
async function route() {
  const id = decodeURI(location.hash.replace(/^#\/?/, ''));
  if (id) openNote(id, { push: false });
  else {
    if (!await leaveCurrent()) return;
    closeDocPreview();
    state.current = null; showHome(); renderTree();
  }
}

// ---------------- live updates from disk (AI edits) ----------------
function connectEvents() {
  const es = new EventSource('/api/events');
  es.onopen = () => $('#sbLive').classList.remove('off');
  es.onerror = () => $('#sbLive').classList.add('off');
  es.onmessage = async (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'semantic') { onSemanticEvent(msg.status); return; }
    if (msg.type === 'profile') { onProfileEvent(msg.suggestions); return; }
    if (msg.type === 'actions') { onActionsEvent(msg); return; }
    if (msg.type === 'deduce') { onDeduceEvent(msg); return; }
    if (msg.type === 'accounts') { onAccountsEvent(msg.accounts); window.Dashboard?.changed(); return; }
    if (msg.type === 'tasks') { window.Dashboard?.changed(); return; }
    if (msg.type === 'onlyoffice') { window.OfficeEdit?.onEvent(msg); return; }
    if (msg.type !== 'change') return;
    window.Dashboard?.changed();
    await loadNotes();
    clearTimeout(cfState.timer);
    cfState.timer = setTimeout(refreshConflicts, 1500); // OneDrive may just have dropped a conflict copy
    if (msg.ids.includes('Moi')) loadProfile(); // the profile note was edited
    refreshGraph();
    if (sideState.id && msg.ids.includes(sideState.id)) openSide(sideState.id, { keep: true }); // the note beside changed on the disk
    const cur = state.current;
    if (!cur) return;
    if (msg.ids.includes(cur.id)) {
      let note;
      try { note = await api('/api/note?id=' + encodeURIComponent(cur.id)); } catch { if (state.current === cur) toast('La note ouverte a été supprimée sur le disque'); return; }
      if (state.current !== cur) return; // another note was opened meanwhile: never show (nor convert) the old one
      if (note.kind === 'doc' && docState.id === cur.id) { // the Word document in the editor
        cur.data = note;
        if (docState.handle) onDocDiskChange(note);
        else if (docState.loading) docState.recheck = true; // its bytes are being asked for: ask again if the answer is « pending »
        else showPdf(note); // was waiting for its text to be read: opens in the editor now
        return;
      }
      if (note.kind === 'doc' || note.kind === 'pdf') { cur.data = note; showPdf(note); return; }
      if (note.content !== $('#editor').value && note.content !== cur.saved) {
        if (!cur.dirty) {
          const pos = $('#editor').selectionStart;
          $('#editor').value = note.content;
          $('#editor').setSelectionRange(pos, pos);
          cur.saved = note.content;
          renderPreview();
          toast('Note mise à jour depuis le disque');
        } else toast('⚠ Note modifiée ailleurs — tes changements locaux seront sauvegardés par-dessus');
      }
      cur.data = note;
      renderSidePanels(note);
    } else refreshCurrentMeta();
  };
}

// ---------------- boot ----------------
(async function boot() {
  document.documentElement.dataset.theme = 'dark';
  state.format = store.get('format', false);
  $('#btnFormat').classList.toggle('active', state.format);
  setMode(state.mode);
  setPanel(state.panel);
  const info = await api('/api/info');
  state.vaultPath = info.vault;
  state.termToken = info.termToken;
  if (!info.terminal) $('#actTerm').classList.add('hidden');
  const savedTermH = store.get('termH', '');
  if (savedTermH) $('.main').style.setProperty('--term-h', savedTermH);
  $('#vaultName').textContent = baseName(info.vault);
  $('#vaultBtn').title = info.vault;
  await loadNotes();
  const savedTabs = store.get('tabs', null); // the tabs of last time, for this folder of notes only
  tabs = Tabs.restore(savedTabs?.vault === info.vault ? savedTabs.list : [], (id) => state.byId.has(id));
  tabState.ready = true;
  renderTabs();
  const savedSide = store.get('side', null); // the note that was beside, and its width
  if (store.get('sideW', '')) $('#sideView').style.setProperty('--side-w', store.get('sideW', ''));
  if (savedSide?.vault === info.vault && state.byId.has(savedSide.id)) openSide(savedSide.id);
  switchView(store.get('view', 'files'));
  setRightTab(store.get('rpTab', 'links'));
  connectEvents();
  api('/api/accounts').then(onAccountsEvent, () => {}); // an account to repair: the dot on « Comptes », the line on the home page
  senseStatus().then(renderAiSense); // the invitation of the assistant's panel
  route();
  refreshConflicts();
})();
