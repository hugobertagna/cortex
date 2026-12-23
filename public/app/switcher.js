/* Cortex page — the quick switcher (Ctrl+P).
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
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

// the commands the switcher also offers, found by one of their words (typed from the start: « bil », « semaine »)
const SW_COMMANDS = [
  { label: 'Bilan de la semaine', words: ['bilan', 'semaine', 'revue', 'hebdo'], go: true, run: () => openWeekly() },
  { label: 'Lien à lire…', words: ['lire', 'plus', 'tard', 'page', 'web', 'lien', 'article', 'garder'], icon: 'globe', run: () => openReadLater() },
  { label: 'Nouveau projet', words: ['nouveau', 'projet', 'creer'], icon: 'folder', run: () => window.Dashboard.newProject() },
  { label: 'Nouveau schéma', words: ['nouveau', 'schema', 'dessin', 'dessiner', 'croquis', 'excalidraw', 'carte mentale'], run: () => newDrawing(), icon: 'draw' },
  { label: 'Carte du cerveau', words: ['carte', 'graphe', 'etoiles', 'cerveau'], icon: 'map', go: true, run: () => openGraph() },
  { label: 'Journal du jour', words: ['journal', 'jour', 'aujourdhui'], icon: 'pen', go: true, run: () => openDaily() },
  { label: 'Calendrier du journal', words: ['calendrier', 'journal', 'mois'], icon: 'cal', run: () => goScreen('notes', { view: 'journal' }) },
  { label: 'Terminal', words: ['terminal', 'console'], icon: 'term', go: true, when: () => state.terminal, run: () => toggleTerminal(true) },
  { label: 'Corbeille', words: ['corbeille', 'supprimees', 'poubelle'], icon: 'trash', go: true, run: () => openTrash() },
  { label: 'Réglages', words: ['reglages', 'parametres'], icon: 'gear', run: () => openPrefs() },
  { label: 'Apparence', words: ['reglages', 'apparence', 'theme', 'clair', 'sombre'], icon: 'sun', run: () => openPrefs('look') },
  { label: 'Rappels', words: ['reglages', 'rappels', 'notifications'], icon: 'bell', run: () => openPrefs('reminders') },
  { label: 'Ce PC', words: ['reglages', 'pc', 'distance', 'mises', 'jour'], icon: 'pc', run: () => openPrefs('pc') },
  { label: 'Mails et agendas', words: ['mails', 'agendas', 'comptes', 'ecole', 'pronote', 'tricount', 'depenses'], icon: 'mail', run: () => openAccounts() },
  { label: 'Santé de Cortex', words: ['sante', 'cortex', 'panne', 'reparer'], icon: 'heart', run: () => openHealth() },
  { label: 'Aide et raccourcis', words: ['aide', 'raccourcis', 'clavier'], icon: 'help', run: () => toggleHelp(true) },
];
const swShown = (c) => !c.when || c.when();
const swCommands = (q) => {
  const w = q.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/\s+/).filter(Boolean);
  return w.length && w[0].length >= 3 ? SW_COMMANDS.filter((c) => swShown(c) && w.every((x) => c.words.some((k) => k.startsWith(x)))).map((c) => ({ cmd: c })) : [];
};
function renderSwitcher() {
  const q = $('#switcherInput').value.trim();
  let items;
  if (!q) items = state.recent.filter((id) => state.byId.has(id)).slice(0, 8).map((id) => ({ id })).concat(SW_COMMANDS.filter((c) => c.go && swShown(c)).map((cmd) => ({ cmd })));
  else items = [...swCommands(q), ...findEntries(q, '', 40), { text: q }]; // the names, then the words inside
  if (q && !resolve(q)) items.push({ create: q });
  sw.items = items; sw.sel = 0;
  $('#switcherList').innerHTML = (!q ? `<div class="sw-hint">${items[0]?.id ? 'Ouvertes en dernier' : 'Aller à'}</div>` : '') + items.map((it, i) => it.text
    ? `<div class="sw-item ${i === 0 ? 'sel' : ''}" data-i="${i}">${icon('search')}Chercher « ${esc(it.text)} » dans tes notes et tes mails</div>`
    : it.cmd
    ? `${!q && i > 0 && items[i - 1].id ? '<div class="sw-hint">Aller à</div>' : ''}<div class="sw-item cmd ${i === 0 ? 'sel' : ''}" data-i="${i}">${icon(it.cmd.icon || 'calendar')}${esc(it.cmd.label)}<small>Commande</small></div>`
    : it.create
    ? `<div class="sw-item create ${i === 0 ? 'sel' : ''}" data-i="${i}">+ Créer la note « ${esc(it.create)} »</div>`
    : it.folder
      ? `<div class="sw-item ${i === 0 ? 'sel' : ''}" data-i="${i}">${FOLDER_ICON}${esc(it.folder.split('/').pop())}<small>${esc(prettyPath(it.folder.split('/').slice(0, -1).join('/')))}</small></div>`
      : `<div class="sw-item ${i === 0 ? 'sel' : ''}" data-i="${i}">${NOTE_ICON}${esc(it.id.split('/').pop())}<small>${esc(prettyPath(state.byId.get(it.id)?.folder || ''))}</small></div>`).join('');
}
function pickSwitcher(i) {
  const it = sw.items[i];
  $('#switcher').classList.add('hidden');
  if (!it) return;
  if (it.cmd) it.cmd.run();
  else if (it.text) searchFor(it.text);
  else if (it.create) createNote(it.create, { folder: state.current?.data?.folder });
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
