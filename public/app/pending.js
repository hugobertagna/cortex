/* Cortex page — l'écran « À valider » (#pendView, docs/refonte/DESIGN.md) : à gauche ce qui attend un oui, à droite une
   carte à la fois (public/pending-view.js, public/pile.js). Les dépenses ont leur écran : une ligne y mène.
   Les listes viennent de pendState (cartes de l'assistant), mailCards et profileState (public/app/actions.js).
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const waitState = { pile: null, at: null };
registerScreen('pending', {
  title: () => '#pendTitle',
  async open({ key } = {}) {
    if (!await showFull('pending', 'À valider')) return false;
    drawPending();
    if (key) waitState.pile.go(key);
    loadProfile(); // chacune redessine l'écran
    loadMailCards();
    readPending();
    return true;
  },
});
const waitMoney = () => (pendState.data?.spending || 0) + (pendState.data?.tricount || 0);
const waitItems = () => CortexPending.items({ actions: pendState.data?.actions || [], found: mailCards.pending, writable: mailCards.writable, chosen: mailCards.chosen, profile: profileState.suggestions });
const waitSpend = (n) => `${n} ${n > 1 ? 'dépenses' : 'dépense'}`;
function waitEmpty() {
  const n = waitMoney();
  if (!pendState.data) return '<div class="c-void"><p>Lecture…</p></div>';
  if (n) return `<div class="c-void">${icon('coin')}<b>${waitSpend(n)} ${n > 1 ? 'attendent' : 'attend'}</b><p>Trouvées dans tes mails et Tricount. Rien d'autre n'attend ton accord.</p><button type="button" class="c-b main" data-pv-spend>Voir les dépenses</button></div>`;
  return `<div class="c-void">${icon('pile')}<b>Rien à valider</b><p>L'assistant n'envoie et ne change rien sans toi. Ses propositions s'arrêtent ici.</p></div>`;
}
function waitPile() {
  waitState.pile = waitState.pile || CortexPending.pile($('#pvPile'), {
    post: (path, body) => api(path, { method: 'POST', body }), get: (path) => api(path), say: (e) => CortexErrors.explain(e, { where: 'page' }).message,
    hint: 'Rien ne part sans ton clic', empty: waitEmpty,
    onShow: (it) => { waitState.at = it?.key ?? null; listStops($('#pvList'), waitState.at); $('#pvList [aria-current]')?.scrollIntoView({ block: 'nearest' }); },
    openChat: showCard, reload: () => pendingChanged(600),
    changed(what, r) {
      if (what === 'profile') { profileState.exists = profileState.filled = true; renderAiCtx(); } else if (what === 'note') {
        loadNotes();
        toast(`Note « ${r.id.split('/').pop()} » enregistrée`, 7000, { label: 'Ouvrir', run: () => openNote(r.id, { pin: true }) });
      }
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
  paintList($('#pvList'), (n ? row('spend', 'coin', waitSpend(n), 'Trouvées dans tes mails et Tricount', icon('right')) : '')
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
listKeys($('#pvList'));
$('#pvSort').addEventListener('click', onSortClick);
$('#pendView').addEventListener('click', (e) => {
  const row = e.target.closest('[data-k]');
  if (row?.dataset.k === 'spend' || e.target.closest('[data-pv-spend]')) goScreen('spend');
  else if (row) waitState.pile.go(row.dataset.k);
  else { const note = e.target.closest('[data-note]'); if (note) openNote(note.dataset.note); }
});
