/* Cortex page — « Rechercher », the only search (Ctrl+P, Ctrl+Maj+F, the bar at the top ; docs/refonte/DESIGN.md) : notes,
   mails, appointments, tasks, files, folders and commands in one window (#switcher). The names known here show at once,
   then what /api/search finds; public/search-view.js, shared with the phone, says the order and draws a line.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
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
  { label: 'Nouveau schéma', words: ['nouveau', 'schema', 'dessin', 'dessiner', 'croquis', 'excalidraw', 'carte mentale'], icon: 'draw', go: true, run: () => newDrawing() },
  { label: 'Carte du cerveau', words: ['carte', 'graphe', 'etoiles', 'cerveau'], icon: 'map', go: () => extraOn('map'), run: () => useExtra('map', openGraph) },
  { label: 'Journal du jour', words: ['journal', 'jour', 'aujourdhui'], icon: 'pen', go: true, run: () => openDaily() },
  { label: 'Calendrier du journal', words: ['calendrier', 'journal', 'mois'], icon: 'cal', run: () => goScreen('notes', { view: 'journal' }) },
  { label: 'Terminal', words: ['terminal', 'console'], icon: 'term', go: () => extraOn('term'), when: () => state.terminal, run: () => useExtra('term', () => toggleTerminal(true)) },
  { label: 'Argent', words: ['argent', 'depenses', 'budget', 'banque', 'groupes', 'remboursement'], icon: 'coin', go: () => moneyThere(), run: () => (moneyThere() ? goScreen('spend') : openPrefs('money')) }, // rien de branché : ce qui se branche
  { label: 'Corbeille', words: ['corbeille', 'supprimees', 'poubelle'], icon: 'trash', go: true, run: () => openTrash() },
  { label: 'Réglages', words: ['reglages', 'parametres'], icon: 'gear', run: () => openPrefs() },
  { label: 'Apparence', words: ['reglages', 'apparence', 'theme', 'clair', 'sombre'], icon: 'sun', run: () => openPrefs('look') },
  { label: 'Rappels', words: ['reglages', 'rappels', 'notifications'], icon: 'bell', run: () => openPrefs('reminders') },
  { label: 'Ce PC', words: ['reglages', 'pc', 'distance', 'mises', 'jour'], icon: 'pc', run: () => openPrefs('pc') },
  { label: 'Mails et agendas', words: ['mails', 'agendas', 'comptes', 'ecole', 'pronote', 'tricount', 'depenses'], icon: 'mail', run: () => openAccounts() },
  { label: 'Outils en plus', words: ['outils', 'plus', 'reglages', 'cacher', 'montrer', 'rapports', 'securite', 'modeles', 'hackerone'], icon: 'gear', run: () => openPrefs('look', { to: '#prefsExtras' }) },
  { label: 'Siri', words: ['siri', 'iphone', 'reglages'], icon: 'gear', run: () => openPrefs('ai', { to: '#prefsSiri' }) },
  { label: 'Reconnaissance du texte', words: ['reconnaissance', 'texte', 'scan', 'photo', 'ocr', 'reglages'], icon: 'gear', run: () => openPrefs('ai', { to: '#prefsOcr' }) },
  { label: 'Compléter mon profil avec mes dossiers', words: ['completer', 'profil', 'dossiers', 'documents', 'apprendre', 'lire'], icon: 'folder', when: () => learnSt.ask?.length > 0, run: () => $('#dashLearnOpen').click() },
  { label: 'Santé de Cortex', words: ['sante', 'cortex', 'panne', 'reparer'], icon: 'heart', run: () => openHealth() },
  { label: 'Aide et raccourcis', words: ['aide', 'raccourcis', 'clavier'], icon: 'help', run: () => toggleHelp(true) },
];
const moneyThere = () => !$('#actSpend').classList.contains('hidden');
const swShown = (c) => !c.when || c.when();
const SW_SMALL = new Set(['de', 'du', 'des', 'le', 'la', 'les', 'un', 'une', 'en', 'mon', 'ma', 'mes', 'avec']); // le nom entier d'une commande la trouve aussi
const swCommands = (q) => {
  const w = q.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/\s+/).filter((x) => x && !SW_SMALL.has(x));
  return w.length && w[0].length >= 3 ? SW_COMMANDS.filter((c) => swShown(c) && w.every((x) => c.words.some((k) => k.startsWith(x)))) : [];
};

// ---------------- the window ----------------
// moved : l'utilisateur a pris une ligne (flèches, souris) : ce qui arrive ensuite va dessous. enter : Entrée tapée avant la réponse
const sw = { items: [], sel: 0, kind: 'all', recent: false, here: false, busy: false, seq: 0, timer: null, back: null, moved: false, enter: null, order: [], answer: null, near: null, failed: '' };
const swQuery = () => $('#switcherInput').value.trim();
function openSwitcher({ q = '', kind = 'all' } = {}) {
  if ($('#switcher').classList.contains('hidden')) sw.back = document.activeElement;
  $('#switcher').classList.remove('hidden');
  Object.assign(sw, { kind, recent: false, here: false });
  $('#switcherInput').value = q;
  $('#swTips').open = false;
  $('#switcherInput').focus();
  $('#switcherInput').select();
  swAsk(0);
  senseStatus().then(renderTips);
}
function searchFor(q) { openSwitcher({ q }); }
function closeSwitcher() {
  clearTimeout(sw.timer);
  sw.seq++;
  sw.busy = false;
  $('#switcher').classList.add('hidden');
  const b = sw.back;
  (b?.isConnected && b !== document.body && b.getClientRects().length ? b : $('#btnSwitcher')).focus({ preventScroll: true });
}
const swScope = () => (sw.here && !['mails', 'events'].includes(sw.kind) ? state.scope : ''); // aucun mail n'est dans un dossier
// une recherche neuve : les noms connus ici tout de suite, la réponse du serveur ensuite
function swAsk(wait = 150) {
  clearTimeout(sw.timer);
  const seq = ++sw.seq;
  const q = swQuery();
  const { kind, recent } = sw;
  Object.assign(sw, { moved: false, enter: null, answer: null, near: null, failed: '', sel: 0 });
  sw.busy = Boolean(q || recent || kind !== 'all');
  swDraw();
  if (!sw.busy) return;
  sw.timer = setTimeout(async () => {
    const scope = swScope();
    try {
      const [found, tasks] = await Promise.all([
        api(CortexSearch.url(q, { kind, recent, folder: scope && scope !== LOCAL ? scope + '/' : '' })),
        kind === 'all' && q && !scope ? api('/api/tasks?q=' + encodeURIComponent(q)).then((r) => CortexSearch.fromTasks(r.tasks), () => []) : [],
      ]);
      if (seq !== sw.seq) return;
      sw.answer = CortexSearch.arrange(scope === LOCAL ? found.filter((r) => isLocalId(r.id)) : found, tasks);
    } catch (e) {
      if (seq !== sw.seq) return;
      sw.failed = CortexErrors.explain(e, { where: 'page' }).message;
    }
    sw.busy = false;
    const enter = sw.enter;
    swDraw();
    if (enter && !sw.items[0]?.create && !sw.items[0]?.sense) swPick(0, enter);
  }, wait);
}
const swSyntax = (q) => /(^|\s)-?\w+:|[#"]|(^|\s)-\S/.test(q); // lib/search.js : ce n'est pas un nom
// les noms qui répondent à ce qui est tapé, sans rien demander
function swNames(q) {
  if (!q || sw.recent || swSyntax(q) || ['mails', 'events'].includes(sw.kind)) return [];
  const kindOf = (id) => state.byId.get(id)?.kind || 'md';
  return findEntries(q, swScope(), 40).map((x) => (x.folder ? { id: x.folder, kind: 'folder', folder: x.folder } : { id: x.id, kind: kindOf(x.id), mtime: state.byId.get(x.id)?.mtime }))
    .filter((x) => sw.kind === 'all' || (x.kind !== 'folder' && (sw.kind === 'notes') === (x.kind === 'md'))).slice(0, 8);
}
// « Mail/Moi/2026-09-04 Attestation · 12 » : ce qu'on peut en dire sans le relire (lib/items.js)
function swItemOf(id) {
  const m = /^(Mail|Agenda|Drive)\/.*?([^/]*?)(?: · [^·]*)?$/.exec(id);
  if (!m) return null;
  const d = /^(\d{4}-\d\d-\d\d)(?: \d\d[h:]?\d\d)? (.*)$/.exec(m[2]);
  return { id, kind: { Mail: 'mail', Agenda: 'event', Drive: 'drive' }[m[1]], title: d ? d[2] : m[2], when: d ? new Date(d[1] + 'T12:00:00') : null }; // le jour seulement : son heure n'est pas dans le nom
}
function swGroups(q) {
  if (!q && sw.kind === 'all' && !sw.recent) {
    const last = state.recent.map((id) => { const n = state.byId.get(id); return n ? { id, kind: n.kind || 'md' } : swItemOf(id); }).filter(Boolean).slice(0, 5);
    return [{ label: 'Ouverts récemment', items: last }, { label: 'Aller à', items: SW_COMMANDS.filter((c) => (typeof c.go === 'function' ? c.go() : c.go) && swShown(c)).map((cmd) => ({ cmd })) }].filter((g) => g.items.length);
  }
  const names = swNames(q);
  const found = new Map((sw.answer || []).map((g) => [g.key, g]));
  const known = new Map((found.get('notes')?.items || []).map((r) => [r.id, r]));
  const inNames = new Set(names.map((x) => x.id));
  // un nom déjà montré garde sa place ; il ne prend son extrait que si personne n'est dessus
  const notes = [...names.map((x) => (!sw.moved && known.get(x.id)) || x), ...[...known.values()].filter((r) => !inNames.has(r.id))];
  const cmds = sw.kind === 'all' && !sw.recent ? swCommands(q).map((cmd) => ({ cmd })) : [];
  const groups = new Map([['go', { label: 'Aller à', items: cmds }], ['notes', { label: CortexSearch.LABEL.notes, items: notes.slice(0, 40) }]]);
  for (const key of ['mails', 'when']) if (found.has(key)) { const g = found.get(key); const more = sw.kind === 'all' && g.items.length > CortexSearch.MOST; groups.set(key, { label: g.label, items: more ? [...g.items.slice(0, CortexSearch.MOST), { more: key }] : g.items }); }
  if (sw.near) groups.set('near', { label: 'Par le sens', items: sw.near });
  if (!sw.moved) {
    const best = [...found.keys()];
    if (names.length && (!best.length || CortexSearch.exact(names[0].id.split('/').pop(), q))) best.unshift('notes');
    // une commande passe devant les textes qui contiennent le mot, jamais devant un titre qui le porte
    const top = groups.get(best[0])?.items[0];
    const first = top && foldText(CortexSearch.nameOf(top)).out.includes(foldText(q).out);
    sw.order = [...new Set([...(first ? [best[0]] : []), 'go', ...best, 'notes'])];
  }
  return [...new Set([...sw.order, ...groups.keys()])].map((k) => groups.get(k)).filter((g) => g?.items.length);
}
const swId = (it) => (it.cmd ? 'cmd ' + it.cmd.label : it.create ? 'create' : it.sense ? 'sense' : it.more ? 'more ' + it.more : it.id);
const swPlain = (ic, label, small = '') => `<span class="w"></span><span class="t"><b>${esc(label)}</b>${small ? `<small>${esc(small)}</small>` : ''}</span>${icon(ic)}`;
function swRow(it) {
  if (it.cmd) return ['cmd', swPlain(it.cmd.icon || 'calendar', it.cmd.label)];
  if (it.create) return ['create', swPlain('plus', `Créer la note « ${it.create} »`)];
  if (it.sense) return ['sense', swPlain('star', 'Chercher par le sens', 'Les notes du même sujet, même avec d\'autres mots')];
  if (it.more) return ['more', swPlain('right', it.more === 'mails' ? 'Tous les mails trouvés' : 'Tous les rendez-vous trouvés')];
  const where = prettyPath(it.id.split('/').slice(0, -1).join('/'));
  if (it.excerpt !== undefined) return ['', CortexSearch.line({ ...it, hits: [{ text: it.excerpt, ranges: [] }] }, { where })];
  return ['', CortexSearch.line(it.when ? { ...it, mtime: it.when, day: true } : it, { where })];
}
function swDraw() {
  const q = swQuery();
  const held = sw.moved && sw.items[sw.sel] ? swId(sw.items[sw.sel]) : null;
  const groups = swGroups(q);
  const count = groups.reduce((n, g) => n + g.items.filter((x) => !x.cmd && !x.more).length, 0);
  const done = !sw.busy && Boolean(q);
  const last = [];
  if (done && !sw.near && !sw.failed && count < 5 && senseReady() && !swSyntax(q) && !['mails', 'events'].includes(sw.kind)) last.push({ sense: q });
  if (done && !swSyntax(q) && ['all', 'notes'].includes(sw.kind) && !resolve(q)) last.push({ create: q }); // toujours la dernière, jamais avant la réponse
  sw.items = [...groups.flatMap((g) => g.items), ...last];
  sw.sel = Math.max(0, held ? sw.items.findIndex((x) => swId(x) === held) : sw.sel);
  if (sw.sel >= sw.items.length) sw.sel = 0;
  let i = 0;
  const row = (it) => { const [cls, html] = swRow(it); const n = i++; return `<div class="c-ln sw-item ${cls}${n === sw.sel ? ' sel' : ''}" role="option" id="sw-${n}" aria-selected="${n === sw.sel}" data-i="${n}">${html}</div>`; };
  $('#switcherList').innerHTML = groups.map((g) => `<div role="group" aria-label="${esc(g.label)}"><span class="c-sec sw-hint" aria-hidden="true">${esc(g.label)}</span>${g.items.map(row).join('')}</div>`).join('') + last.map(row).join('');
  $('#swSpin').classList.toggle('hidden', !sw.busy);
  $('#swMsg').innerHTML = sw.failed ? `<div class="c-say bad">${icon('warn')}<div class="c-grow"><b>La recherche ne répond pas.</b> ${esc(sw.failed)}</div><button type="button" class="c-b" data-sw="retry">Réessayer</button></div>`
    : sw.busy || count || (!q && sw.kind === 'all' && !sw.recent) || groups.length ? ''
    : `<div class="c-void"><b>${q ? `Rien avec « ${esc(q)} »` : sw.kind === 'mails' ? (hasBox() ? 'Pas encore de mail' : 'Aucune boîte branchée') : 'Rien ici pour l\'instant'}</b><p>${q ? `Essaie moins de mots${sw.kind !== 'all' || sw.here ? ', ou cherche partout' : ''}.` : sw.kind === 'mails' ? (hasBox() ? 'La première lecture de ta boîte est en cours.' : 'Branche Gmail, Outlook ou iCloud dans Réglages, « Mails et agendas ».') : ''}</p>${q && (sw.kind !== 'all' || sw.here) ? '<button type="button" class="c-b" data-sw="all">Chercher partout</button>' : ''}</div>`;
  $('#swSay').textContent = sw.busy ? '' : sw.failed ? 'La recherche ne répond pas.' : q ? (count ? `${count} résultat${count > 1 ? 's' : ''}` : 'Aucun résultat') : '';
  $('#swFilters').innerHTML = CortexSearch.KINDS.map(([k, label]) => `<button type="button" class="c-chip" data-k="${k}" aria-pressed="${sw.kind === k}">${label}</button>`).join('')
    + `<span class="c-grow"></span>${state.scope && !['mails', 'events'].includes(sw.kind) ? `<button type="button" class="c-chip" id="swHere" aria-pressed="${sw.here}" title="Seulement dans le dossier choisi dans Notes"><span class="c-cut">Dans ${esc(scopeTitle(state.scope))}</span></button>` : ''}<button type="button" class="c-chip" id="swRecent" aria-pressed="${sw.recent}">Plus récents</button>`;
  swMark();
}
function swMark() {
  $$('#switcherList .sw-item').forEach((el, i) => { el.classList.toggle('sel', i === sw.sel); el.setAttribute('aria-selected', String(i === sw.sel)); });
  const el = $('#sw-' + sw.sel);
  if (el) $('#switcherInput').setAttribute('aria-activedescendant', el.id); else $('#switcherInput').removeAttribute('aria-activedescendant');
}
// la syntaxe, et la recherche par le sens : son état, son coût, de quoi l'activer ou l'arrêter
const SW_HELP = [['"reverse proxy"', '"phrase exacte"'], ['-', '-exclure'], ['#', '#étiquette'], ['titre:', 'titre:mot'], ['dossier:', 'dossier:nom'], ['type:pdf', 'type:pdf'], ['apres:2026-11-01', 'apres:2026-11-01'], ['avant:2026-06-30', 'avant:2026-06-30']];
function renderTips() {
  const box = $('#swTips > div');
  const held = box.contains(document.activeElement) ? document.activeElement.id : null;
  box.innerHTML = `<p>Les accents, les majuscules et les petites fautes de frappe ne comptent pas.</p><div class="c-chips">${SW_HELP.map(([v, t]) => `<button type="button" class="c-chip" data-ex="${esc(v)}">${esc(t)}</button>`).join('')}</div>${senseCard(sense.status) || senseStatusLine(sense.status)}`;
  if (held) $('#' + held)?.focus();
}
async function swSense(q) {
  const seq = sw.seq;
  const scope = swScope();
  sw.busy = true;
  swDraw();
  try {
    const res = await api('/api/semantic/search?limit=20&q=' + encodeURIComponent(q) + (scope && scope !== LOCAL ? '&folder=' + encodeURIComponent(scope + '/') : ''));
    if (seq !== sw.seq) return;
    const have = new Set(sw.items.map((x) => x.id));
    const n = sw.items.filter((x) => !x.sense && !x.create).length;
    sw.near = res.filter((r) => !have.has(r.id) && (scope !== LOCAL || isLocalId(r.id))).slice(0, 12);
    sw.sel = n;
    if (!sw.near.length) toast('Aucune note proche de ce sujet.');
  } catch (e) { if (seq !== sw.seq) return; toastError(e); }
  sw.busy = false;
  sw.moved = false;
  swDraw();
  $('#sw-' + sw.sel)?.scrollIntoView({ block: 'nearest' });
}
function swKind(k) { sw.kind = k; swAsk(0); $('#switcherInput').focus(); }
// ce qu'on vient de choisir reçoit le clavier : la case où écrire, sinon le texte à faire défiler
function focusOpened(id) {
  if (state.current?.id !== id || !$('#switcher').classList.contains('hidden')) return;
  const el = ['#editor', '#docBody', '#preview'].map((s) => $(s)).find((x) => x && !x.readOnly && x.checkVisibility());
  if (!el) return;
  if (el.id !== 'editor' && !el.hasAttribute('tabindex')) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}
async function swPick(i, { side = false } = {}) {
  const it = sw.items[i];
  if (!it) return;
  if (it.more) return swKind(it.more === 'mails' ? 'mails' : 'events');
  if (it.sense) return swSense(it.sense);
  closeSwitcher();
  if (it.cmd) return it.cmd.run();
  if (it.create) return createNote(it.create, { folder: state.current?.data?.folder });
  if (it.folder) { await switchView('files'); return setScope(it.folder); }
  if (side && it.kind !== 'task') return openSide(it.id);
  await openNote(it.kind === 'task' ? it.note : it.id, { pin: true }); // choisi : un onglet qui reste
  focusOpened(it.kind === 'task' ? it.note : it.id);
  if (it.kind !== 'task') return;
  if (state.current?.id === it.note && state.mode !== 'read') gotoLine(Number(it.id.slice(it.id.lastIndexOf('#') + 1)));
}
$('#switcherInput').addEventListener('input', () => swAsk());
$('#switcher').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSwitcher(); return; }
  if (e.key === 'Tab') { // le focus reste dans la fenêtre
    const all = $$('#switcher :is(input, button, summary)').filter((x) => x.checkVisibility({ contentVisibilityAuto: true }) && !x.closest('details:not([open]) > :not(summary)'));
    const edge = e.shiftKey ? all[0] : all.at(-1);
    if (e.ctrlKey || document.activeElement !== edge) { if (e.ctrlKey) { e.preventDefault(); e.stopPropagation(); } return; }
    e.preventDefault();
    (e.shiftKey ? all.at(-1) : all[0]).focus();
    return;
  }
  if (e.target.id !== 'switcherInput') return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = sw.items.length;
    if (!n) return;
    sw.moved = true;
    sw.sel = (sw.sel + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
    swMark();
    $('#sw-' + sw.sel).scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    const how = { side: e.ctrlKey || e.metaKey };
    // avant la réponse, le premier nom venu n'est pas forcément le bon : le mail « test » peut encore arriver
    const sure = sw.moved || (sw.items[0]?.id && CortexSearch.exact(CortexSearch.nameOf(sw.items[0]), swQuery()));
    if (sw.busy && !sure) sw.enter = how; else swPick(sw.sel, how);
  }
});
$('#switcher').addEventListener('mousedown', (e) => { if (e.target.id === 'switcher') { e.preventDefault(); closeSwitcher(); } });
$('#switcherList').addEventListener('mousedown', (e) => e.preventDefault()); // la frappe continue dans le champ
$('#switcherList').addEventListener('pointermove', (e) => {
  const it = e.target.closest('[data-i]');
  if (!it || (!e.movementX && !e.movementY)) return; // une liste qui bouge sous une souris immobile
  sw.moved = true;
  if (sw.sel !== Number(it.dataset.i)) { sw.sel = Number(it.dataset.i); swMark(); }
});
$('#switcherList').addEventListener('click', (e) => { const it = e.target.closest('[data-i]'); if (it) swPick(Number(it.dataset.i), { side: e.ctrlKey || e.metaKey }); });
$('#swFilters').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const on = b.dataset.k ? `[data-k="${b.dataset.k}"]` : '#' + b.id;
  if (b.dataset.k) sw.kind = b.dataset.k; else if (b.id === 'swRecent') sw.recent = !sw.recent; else sw.here = !sw.here;
  swAsk(0);
  $('#swFilters ' + on)?.focus();
});
$('#swMsg').addEventListener('click', (e) => {
  const act = e.target.closest('[data-sw]')?.dataset.sw;
  if (act === 'all') { sw.here = false; swKind('all'); } else if (act) { swAsk(0); $('#switcherInput').focus(); }
});
$('#swTips').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'senseEnable') senseTurn(true);
  else if (b.id === 'senseOff') senseTurn(false);
  else if (b.dataset.ex) { const i = $('#switcherInput'); const v = b.dataset.ex; i.value = `${i.value.trim()} ${v}`.trim() + (/[-#:]$/.test(v) ? '' : ' '); i.focus(); swAsk(0); }
});
