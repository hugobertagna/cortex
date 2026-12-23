// Cortex sur téléphone : la révision des fiches.
'use strict';
// ---------- fiches de révision : la même révision que sur le PC (public/app/flashcards.js), au doigt ----------
// each answer is written in its note at once (POST /api/flashcards/review): leaving loses nothing
const F = window.CortexFlash;
const rv = { seq: 0, deck: null, name: '', cards: [], i: 0, shown: false, busy: false, counts: {}, error: null, loading: false };
const review = $('#review');
async function openReview(deck, name) {
  const seq = ++rv.seq;
  Object.assign(rv, { deck, name, cards: [], i: 0, shown: false, busy: false, counts: {}, error: null });
  closeConvs();
  log.hidden = true; day.hidden = true; notes.hidden = true; $('#f').hidden = true;
  review.hidden = false;
  openLayer('review', closeReview);
  $('#rtitle').textContent = name ? `Révision · ${name}` : 'Révision';
  await loadReview(seq);
}
async function loadReview(seq = rv.seq) {
  rv.loading = true;
  renderReview();
  try {
    const r = await getJson('/api/flashcards/session' + (rv.deck === null ? '' : '?deck=' + encodeURIComponent(rv.deck)), { headers: { 'X-Cortex': '1' } });
    if (seq !== rv.seq) return;
    Object.assign(rv, { cards: r.cards || [], i: 0, shown: false, error: null });
  } catch (e) {
    if (seq !== rv.seq || e.name === 'AbortError') return;
    rv.error = said(e).message;
  }
  rv.loading = false;
  renderReview();
}
function closeReview() {
  if (review.hidden) return;
  rv.seq++;
  review.hidden = true;
  dropLayer('review');
  $('#f').hidden = false;
  log.hidden = state.view !== 'chat';
  day.hidden = state.view !== 'day';
  notes.hidden = state.view !== 'notes';
  if (state.view === 'day') loadDay();
}
function renderReview() {
  const c = rv.loading || rv.error ? null : rv.cards[rv.i];
  const end = !c && !rv.loading;
  $('#rcard').hidden = end;
  $('#rend').hidden = !end;
  $('#rshow').hidden = !c || rv.shown;
  $('#rgrades').hidden = !c || !rv.shown;
  $('#rprog').textContent = c ? `${rv.i + 1} / ${rv.cards.length}` : '';
  if (rv.loading) { $('#rmeta').textContent = ''; $('#rq').innerHTML = '<p class="dnote">Chargement des fiches…</p>'; $('#ra').hidden = true; return; }
  if (end) {
    const done = Object.values(rv.counts).reduce((s, n) => s + n, 0);
    $('#rend').innerHTML = rv.error ? `<p>Les fiches ne se chargent pas : ${esc(rv.error)}</p><button type="button" data-rretry>Réessayer</button>`
      : done ? `<b>Terminé</b><p>${esc(F.summary(rv.counts))}</p><p class="dnote">Chaque fiche reviendra au bon moment : plus tôt celles que tu as trouvées difficiles.</p><button type="button" data-rdone>Retour à aujourd'hui</button>`
        : `<b>Rien à revoir</b><p class="dnote">Aucune fiche n'attend aujourd'hui${rv.name ? ' dans ce paquet' : ''}. Reviens demain !</p><button type="button" data-rdone>Retour à aujourd'hui</button>`;
    return;
  }
  $('#rmeta').innerHTML = `${esc(c.deckName || '')}${c.isNew ? ' · <span class="rnew">nouvelle</span>' : ''} · ${esc(c.note.split('/').pop())}`;
  $('#rq').innerHTML = F.toHtml(c.question);
  $('#ra').innerHTML = rv.shown ? F.toHtml(c.answer) : '';
  $('#ra').hidden = !rv.shown;
  $('#rgrades').innerHTML = F.GRADES.map((g) => `<button type="button" class="g-${g.id}" data-grade="${g.id}"${rv.busy ? ' disabled' : ''}><b>${esc(g.label)}</b><small>${esc(F.inDays(c.next[g.id]))}</small></button>`).join('');
}
function revealCard() {
  if (!rv.cards[rv.i] || rv.shown || rv.loading) return;
  rv.shown = true;
  renderReview();
}
async function answerCard(grade) {
  const c = rv.cards[rv.i];
  if (!c || !rv.shown || rv.busy) return;
  const seq = rv.seq;
  rv.busy = true;
  review.querySelectorAll('#rgrades button').forEach((b) => { b.disabled = true; });
  try {
    await post('/api/flashcards/review', { note: c.note, key: c.key, grade });
    if (seq !== rv.seq) return;
    rv.counts[grade] = (rv.counts[grade] || 0) + 1;
    rv.i++;
    rv.shown = false;
  } catch (err) {
    if (seq !== rv.seq) return;
    rv.busy = false;
    if (err.status === 409 && /en ligne/.test(err.message)) { toast(err.message, 5000); rv.i++; rv.shown = false; } // this card waits for its note
    else if (err.status === 409 || err.status === 404) { toast('Une fiche a changé entre-temps : les fiches du jour sont relues.', 4000); return loadReview(seq); }
    else toast(said(err).message, 5000);
  }
  rv.busy = false;
  renderReview();
}
// a touch on the card shows the answer too (the button « Voir la réponse » is what a screen reader says); a link of a
// card opens in another tab, never in place of the review
$('#rcard').addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (a) {
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) window.open(href, '_blank', 'noopener');
    return;
  }
  if (!e.target.closest('button')) revealCard();
});
$('#rshow').addEventListener('click', revealCard);
$('#rgrades').addEventListener('click', (e) => { const b = e.target.closest('[data-grade]'); if (b) answerCard(b.dataset.grade); });
$('#rend').addEventListener('click', (e) => {
  if (e.target.closest('[data-rretry]')) loadReview();
  if (e.target.closest('[data-rdone]')) closeReview();
});
$('#rclose').addEventListener('click', closeReview);

function listen() {
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    let ev;
    try { ev = JSON.parse(m.data); } catch { return; }
    if (ev.type === 'actions' && ev.chatId === state.chatId) { state.actions = ev.actions || []; renderActions(); }
    if ((ev.type === 'tasks' || ev.type === 'change' || ev.type === 'accounts') && state.view === 'day') { clearTimeout(listen.t); listen.t = setTimeout(loadDay, 300); }
    if ((ev.type === 'tasks' || ev.type === 'change') && state.view === 'notes') notesChanged(ev.ids);
  };
}

