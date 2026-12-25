/* Cortex page — l'écran « À valider » (#pendView, docs/refonte/DESIGN.md) : à gauche ce qui attend un oui, à droite une
   carte à la fois (public/pending-view.js, public/pile.js). Les dépenses ont leur écran : une ligne y mène.
   Les listes : pendState (cartes de l'assistant), mailCards et profileState (ici ; public/app/ai-settings.js).
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------- ce que Cortex propose de retenir, et son tri par Claude (lib/profile-sort.js) : ce qu'il a fait, chaque chose avec « Annuler », et pourquoi le reste attend ----------
const SORT_KINDS = [['added', 'Ajouté à ton profil'], ['removed', 'Retiré de ton profil, en double'], ['dropped', 'Écarté'], ['left', 'Laissé pour toi']];
const sortCount = (n, one, many) => `${n} ${n > 1 ? many : one}`;
function sortHtml(run, open) {
  // a card left then answered has nothing to do here any more
  const waits = (x) => (x.kind === 'tache' ? mailCards.pending : profileState.suggestions).some((c) => c.id === x.id);
  const items = run.items.filter((x) => x.did !== 'left' || waits(x));
  const n = (did) => items.filter((x) => x.did === did).length;
  const head = run.auto ? sortCount(n('dropped'), 'carte en double retirée', 'cartes en double retirées')
    : `Tri : ${sortCount(n('added'), 'ajoutée', 'ajoutées')}, ${sortCount(n('dropped'), 'écartée', 'écartées')}, ${n('removed') ? sortCount(n('removed'), 'ligne en double retirée', 'lignes en double retirées') + ', ' : ''}${sortCount(n('left'), 'laissée', 'laissées')}`;
  const line = (x) => `<li><span><b>${esc(x.text)}</b>${x.why ? `<small>${esc(x.why)}</small>` : ''}</span>${x.did === 'left' ? '' : `<button type="button" class="c-b text" data-sort-undo="${esc(x.id)}" aria-label="Annuler : ${esc(x.text)}">Annuler</button>`}</li>`;
  return `<details class="sort-run" data-run="${esc(run.id)}"${open ? ' open' : ''}><summary>${head}</summary>
    ${SORT_KINDS.filter(([did]) => n(did)).map(([did, label]) => `<h4>${label}</h4><ul>${items.filter((x) => x.did === did).map(line).join('')}</ul>`).join('')}
    ${run.removals ? `<p>${run.removals > 1 ? `${run.removals} lignes de ton profil se répètent : leur retrait est proposé` : 'Une ligne de ton profil en répète une autre : son retrait est proposé'} dans les cartes.</p>` : ''}
    <div class="c-row">${n('added') + n('dropped') + n('removed') ? '<button type="button" class="c-b text" data-sort-all>Tout annuler</button>' : ''}<span class="c-grow"></span><button type="button" class="c-b text" data-sort-close>Fermer le bilan</button></div></details>`;
}
async function onSortClick(e) {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const run = b.closest('.sort-run')?.dataset.run;
  b.disabled = true;
  try {
    if (b.matches('[data-sort-go]')) {
      if (profileState.sorting) return;
      profileState.sorting = true;
      drawPending();
      try {
        const r = await api('/api/profile/sort', { method: 'POST' });
        if (!r.run) toast('Rien à trier');
      } finally { profileState.sorting = false; await loadProfile(); await loadMailCards(); }
    } else if (b.hasAttribute('data-sort-close')) {
      profileState.sorts = (await api('/api/profile/sort/close', { method: 'POST', body: { run } })).sorts;
    } else {
      const r = await api('/api/profile/sort/undo', { method: 'POST', body: { run, item: b.dataset.sortUndo } });
      profileState.sorts = r.sorts;
      toast(r.gone ? `${sortCount(r.gone, 'ligne a changé', 'lignes ont changé')} dans ton profil depuis : laissée telle quelle` : r.undone ? 'Annulé : c\'est revenu' : 'Déjà annulé', 3500);
    }
  } catch (err) { toastError(err); }
  drawPending();
}
// une nouvelle proposition : dite là où l'on est, avec de quoi aller la voir
function toldPending(text) { if (screenState.name !== 'pending') toast(text, 6000, { label: 'Voir', run: () => goScreen('pending') }); }
function onProfileEvent(suggestions, sorts, sorting) {
  if (sorting !== undefined) profileState.sorting = sorting;
  if (sorts) profileState.sorts = sorts;
  if (screenState.name === 'pending') waitMany().load();
  const before = profileState.suggestions.length;
  profileState.suggestions = suggestions || [];
  drawPending();
  renderProfileBox();
  if (profileState.suggestions.length > before && !aiProposed()) toldPending("Claude propose d'ajouter quelque chose à ton profil");
}

// ---------- ce que les mails contenaient (lib/mail-actions.js) : des rendez-vous et des tâches à ajouter ----------
const mailCards = { pending: [], writable: [], chosen: null };
function mailWhen(c) {
  if (c.type === 'task') return c.due ? 'avant le ' + new Date(c.due + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : 'sans date';
  if (c.allDay) return new Date(c.start + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) + " · pas d'heure dans le mail (9 h par défaut)";
  const s = new Date(c.start); const e = c.end ? new Date(c.end) : null;
  return s.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + (e ? ' → ' + e.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
}
async function loadMailCards() {
  try { const r = await api('/api/mail-actions'); Object.assign(mailCards, { pending: r.pending || [], writable: r.writable || [], chosen: r.chosen || null }); } catch { return; /* older server */ }
  mailFound(); // the line under the mail itself (public/app/mails.js)
  drawPending();
}
async function onMailActionsEvent(msg) {
  const before = mailCards.pending.length;
  mailCards.pending = msg.pending || [];
  mailFound();
  drawPending();
  if (msg.added && msg.added.length) {
    const { history } = await api('/api/mail-actions').catch(() => ({ history: [] }));
    for (const label of msg.added) {
      const d = (history || []).find((x) => x.label === label);
      toast(`Lu dans un mail : ${label}`, 8000, d && d.undo ? { label: 'Annuler', run: async () => { try { await api('/api/mail-actions/undo', { method: 'POST', body: { id: d.id } }); toast('Annulé', 2500); } catch (err) { toastError(err); } } } : null);
    }
  }
  if (mailCards.pending.length > before) toldPending('Cortex a trouvé un rendez-vous ou une tâche dans tes mails');
}

// ---------- l'écran ----------
const waitState = { pile: null, at: null, many: null };
registerScreen('pending', {
  title: () => '#pendTitle',
  // stay : cet écran, même s'il n'y a que de l'argent (« Tri automatique », dans Argent)
  async open({ key, stay = false } = {}) {
    if (!key && !stay && waitMoney() && waitMoney() === pendState.data.total) return goScreen('spend', { tab: 'account', ask: true }); // droit à la première question
    if (!await showFull('pending', 'À valider')) return false;
    drawPending();
    if (key) waitState.pile.go(key);
    loadProfile(); // chacune redessine l'écran
    loadMailCards();
    readPending();
    waitMany().load();
    return true;
  },
});
const waitMoney = () => CortexPending.money(pendState.data);
const waitHeld = () => pendState.data?.held || 0; // celles qui ne se relisent pas : comptées, pas encore à répondre
const waitItems = () => CortexPending.items({ actions: pendState.data?.actions || [], found: mailCards.pending, writable: mailCards.writable, chosen: mailCards.chosen, profile: profileState.suggestions, rule: pendState.data?.rule });
const waitSpend = () => `${window.CortexAccount.asksText(waitMoney())} sur ton argent`;
const waitFrom = () => (waitHeld() && waitMoney() === waitHeld() ? 'Elles reviennent dès que Cortex peut relire' : `Trouvées ${pendState.data?.bank || waitHeld() ? 'à ta banque, ' : ''}dans tes mails et Tricount`);
function waitEmpty() {
  const n = waitMoney();
  if (!pendState.data) return '<div class="c-void"><p>Lecture…</p></div>';
  if (pendState.data.down && n === waitHeld()) return CortexPending.downEmpty(pendState.data);
  if (n) return `<div class="c-void">${icon('coin')}<b>${waitSpend()} ${n > 1 ? 'attendent' : 'attend'}</b><p>${waitFrom()}. Rien d'autre n'attend ton accord.</p><button type="button" class="c-b main" data-pv-spend>Répondre</button></div>`;
  return `<div class="c-void">${icon('pile')}<b>Rien à valider</b><p>L'assistant n'envoie et ne change rien sans toi. Ses propositions s'arrêtent ici.</p></div>`;
}
function waitPile() {
  waitState.pile = waitState.pile || CortexPending.pile($('#pvPile'), {
    post: (path, body) => api(path, { method: 'POST', body }), get: (path) => api(path), say: (e) => CortexErrors.explain(e, { where: 'page' }).message,
    hint: 'Rien ne part sans ton clic', empty: waitEmpty,
    onShow: (it) => { waitState.at = it?.key ?? null; listStops($('#pvList'), waitState.at); $('#pvList [aria-current]')?.scrollIntoView({ block: 'nearest' }); },
    openChat: showCard, reload: () => pendingChanged(600),
    changed(what, r) {
      if (what === 'profile') { profileState.exists = profileState.filled = true; renderAiCtx(); } else noteSaved(what, r);
    },
  });
  return waitState.pile;
}
function drawPending() {
  if ($('#pendView').classList.contains('hidden')) return;
  const all = waitItems();
  waitPile().set(all);
  const n = waitMoney();
  const row = (k, ic, label, sub, end = '') => `<button type="button" class="pv-row" data-k="${esc(k)}">${icon(ic)}<span class="c-grow"><b>${esc(label)}</b><small>${esc(sub)}</small></span>${end}</button>`;
  $('#pvN').textContent = all.length + n || '';
  const say = CortexPending.downHtml(pendState.data);
  if ($('#pvSay').dataset.was !== say) { $('#pvSay').dataset.was = say; $('#pvSay').innerHTML = say; }
  paintList($('#pvList'), (n ? row('spend', 'coin', waitSpend(), waitFrom(), icon('right')) : '')
    + all.map((it) => row(it.key, it.icon, it.label, it.sub)).join('')
    || `<p class="sorts-none">${pendState.data ? 'Ce que l\'assistant prépare attend ton accord ici.' : '<span class="c-sk"></span>'}</p>`, waitState.at);
  // « Trier pour moi » (lib/profile-sort.js) : les cartes du profil et les tâches, puis ce que le tri a fait
  const cards = profileState.suggestions.length + mailCards.pending.filter((c) => c.type === 'task').length;
  const box = $('#pvSort');
  const open = new Map($$('.sort-run', box).map((d) => [d.dataset.run, d.open]));
  const html = (cards ? `<button type="button" class="c-b" data-sort-go${profileState.sorting ? ' disabled' : ''} title="Claude ajoute les faits sûrs, écarte les doublons et les détails inutiles, et te laisse le reste. Tout s'annule.">${profileState.sorting ? 'Tri en cours…' : 'Trier pour moi'}</button>` : '')
    + profileState.sorts.map((r) => sortHtml(r, open.get(r.id) ?? !r.auto)).join('');
  box.classList.toggle('hidden', !html);
  if (box.dataset.was !== html || box.querySelector('button:disabled:not([data-sort-go])')) { box.dataset.was = html; box.innerHTML = html; }
}
// « Retirer plusieurs » (public/profile-many.js) : à la place de la liste et de la carte
function waitMany() {
  waitState.many = waitState.many || window.CortexProfileMany.mount($('#pvManyIn'), {
    get: (p) => api(p), post: (p, body) => api(p, { method: 'POST', body }), say: (e) => CortexErrors.explain(e, { where: 'page' }).message, toast: (t) => toast(t, 3500),
    onState() {
      const text = waitState.many?.entry() || '';
      $('#pvMany').textContent = text;
      $('#pvMany').classList.toggle('hidden', !text);
    },
  });
  return waitState.many;
}
function showMany(on) {
  $('#pendView').classList.toggle('batching', on);
  (on ? $('#pvBatchT') : $('#pvMany').classList.contains('hidden') ? $('#pendTitle') : $('#pvMany')).focus({ preventScroll: true });
}
$('#pvMany').addEventListener('click', () => showMany(true));
$('#pvManyBack').addEventListener('click', () => showMany(false));
// « Trier tout seul ce qui est sûr » (public/auto-sort.js) : ici, et dans Réglages, rubrique Assistant
const autoSortHost = { get: (p) => api(p), post: (p, body) => api(p, { method: 'POST', body }), say: (e) => e.message, toast: (t) => toast(t, 3500) };
window.CortexAutoSort.mount($('#pvAuto'), autoSortHost);
onPrefsOpen('#prefsAssistantMoney', (section) => { // « L'assistant peut lire mon argent » (public/assistant-money.js)
  section.hidden = false;
  if (section.firstChild) window.CortexAssistantMoney.load(); else window.CortexAssistantMoney.mount(section, autoSortHost);
});
onPrefsOpen('#prefsAutoSort', (section) => {
  section.hidden = false;
  if (!section.firstChild) window.CortexAutoSort.mount(section, autoSortHost, { report: false });
});
onPrefsOpen('#prefsAutoAdd', (section) => { section.hidden = false; window.CortexAutoAdd.mount(section, autoSortHost); }); // « Ajouter tout seul les paiements sûrs »
window.CortexAutoAdd.line($('#spAuto'), autoSortHost);
onPrefsOpen('#prefsTriPart', (section) => window.CortexTricountPart.mount(section, autoSortHost)); // « Quand un ami paie, ma part compte »
const partHost = { ...autoSortHost, changed: () => { drawSpend(); tricountBlock(); } };
window.CortexTricountPart.lost($('#spPart'), partHost);
window.CortexTricountPart.waits($('#spWaits'), { ...autoSortHost, back: (key) => { spendState.done.delete('t:' + key); spendPile().free('t:' + key); tricountBlock(); } });
listKeys($('#pvList'));
// ce qui ne se lit pas, réparé d'ici
async function waitFix(b) {
  if (b.dataset.pvFix !== 'retry') { cortexNeeds.repair(b.dataset.pvFix, b.dataset.pvFix); return; }
  b.disabled = true;
  try { await api('/api/spending/lots?fresh=1'); } catch { /* la raison reste écrite */ }
  await readPending();
  b.disabled = false;
}
$('#pvSort').addEventListener('click', onSortClick);
$('#pendView').addEventListener('click', (e) => {
  const row = e.target.closest('[data-k]');
  const fix = e.target.closest('[data-pv-fix]');
  if (fix) waitFix(fix);
  else if (row?.dataset.k === 'spend' || e.target.closest('[data-pv-spend]')) goScreen('spend');
  else if (row) waitState.pile.go(row.dataset.k);
  else { const note = e.target.closest('[data-note]'); if (note) openNote(note.dataset.note); }
});
