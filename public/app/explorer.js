/* Cortex page — the notes index, the explorer (spaces, tree, context menu, drag and drop), its filter, the activity bar.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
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
  for (const n of notes) { // a drawing is also found by its name without « .excalidraw » (![[Schéma]]), after a note of that name
    const k = /\.excalidraw$/i.test(n.id) ? n.id.split('/').pop().toLowerCase().replace(/\.excalidraw$/, '') : '';
    if (k && !state.byName.has(k)) state.byName.set(k, n);
  }
  renderTree();
  renderTags();
  renderRecent();
  journalChanged(); // the calendar of the journal, once the changes stop (public/app/journal.js)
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
    const color = k === LOCAL ? 'var(--dot)' : hashColor(k);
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
      const color = isLocal ? 'var(--dot)' : hashColor(k);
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
      ['Nouveau schéma ici', () => newDrawing(path)],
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
