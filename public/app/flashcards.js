/* Cortex page — the review of the flashcards (lib/flashcards.js), opened by « Réviser » on the home page
   (public/dashboard.js): one card at a time, its answer (Espace), then the four answers (keys 1 to 4) with when the
   card would come back. Each answer is written in its note at once (POST /api/flashcards/review), so closing the
   window loses nothing; the end tells the count. A card changed meanwhile (409): the cards of the day are read again.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const fcState = { seq: 0, deck: null, name: '', cards: [], i: 0, shown: false, busy: false, counts: {}, error: null };
const fcOpen = () => !$('#fcModal').classList.contains('hidden');

// deck: its key ('' = #flashcards alone), null = every deck; name: what the title says
async function openReview(deck = null, name = '') {
  const seq = ++fcState.seq;
  Object.assign(fcState, { deck, name, cards: [], i: 0, shown: false, busy: false, counts: {}, error: null, loading: true });
  $('#fcHeading').textContent = name ? `Révision · ${name}` : 'Révision';
  $('#fcModal').classList.remove('hidden');
  fcRender();
  await fcLoad(seq);
}
async function fcLoad(seq = fcState.seq) {
  fcState.loading = true;
  try {
    const r = await api('/api/flashcards/session' + (fcState.deck === null ? '' : '?deck=' + encodeURIComponent(fcState.deck)));
    if (seq !== fcState.seq) return;
    Object.assign(fcState, { cards: r.cards || [], i: 0, shown: false, error: null });
  } catch (e) {
    if (seq !== fcState.seq) return;
    fcState.error = CortexErrors.explain(e, { where: 'page' }).message;
  }
  fcState.loading = false;
  fcRender();
}

function fcRender() {
  const F = window.CortexFlash;
  const c = fcState.loading || fcState.error ? null : fcState.cards[fcState.i];
  const end = !c && !fcState.loading;
  $('#fcCard').classList.toggle('hidden', !c && !fcState.loading);
  $('#fcEnd').classList.toggle('hidden', !end);
  $('#fcShow').classList.toggle('hidden', !c || fcState.shown);
  $('#fcGrades').classList.toggle('hidden', !c || !fcState.shown);
  $('#fcClose').classList.toggle('hidden', !end);
  $('#fcProgress').textContent = c ? `${fcState.i + 1} / ${fcState.cards.length}` : '';
  if (!c) $('#fcGrades').innerHTML = '';
  if (fcState.loading) {
    $('#fcMeta').textContent = '';
    $('#fcQuestion').innerHTML = '<p class="fc-wait">Chargement des fiches…</p>';
    $('#fcAnswer').classList.add('hidden');
    return;
  }
  if (end) {
    const reviewed = Object.values(fcState.counts).reduce((s, n) => s + n, 0);
    $('#fcEnd').innerHTML = fcState.error ? `<p>Les fiches ne se chargent pas : ${esc(fcState.error)}</p><button type="button" class="btn-ghost small" data-fc-retry>Réessayer</button>`
      : reviewed ? `<b>Terminé</b><p>${esc(F.summary(fcState.counts))}</p><p class="fc-help">Chaque fiche reviendra au bon moment : plus tôt celles que tu as trouvées difficiles. Le planning est écrit dans tes notes, à côté de chaque fiche.</p>`
        : `<b>Rien à revoir</b><p class="fc-help">Aucune fiche n'attend aujourd'hui${fcState.name ? ' dans ce paquet' : ''}. Reviens demain, ou ajoute des fiches : une ligne <code>Question::Réponse</code> dans une note qui porte <code>#flashcards</code>.</p>`;
    $('#fcClose').focus();
    return;
  }
  const where = c.note.split('/').pop();
  $('#fcMeta').innerHTML = `${esc(c.deckName || '')}${c.isNew ? ' · <span class="fc-new">nouvelle</span>' : ''} · <button type="button" class="fc-note" title="Ouvrir la note" data-fc-note>${esc(where)}</button>`;
  $('#fcQuestion').innerHTML = F.toHtml(c.question);
  $('#fcAnswer').innerHTML = fcState.shown ? F.toHtml(c.answer) : '';
  $('#fcAnswer').classList.toggle('hidden', !fcState.shown);
  $('#fcGrades').innerHTML = F.GRADES.map((g) => `<button type="button" class="fc-grade fc-${g.id}" data-grade="${g.id}"${fcState.busy ? ' disabled' : ''}>`
    + `<b>${esc(g.label)}</b><small>${esc(F.inDays(c.next[g.id]))}</small><kbd>${g.key}</kbd></button>`).join('');
  if (!fcState.shown) $('#fcShow').focus();
}
function fcReveal() {
  if (!fcState.cards[fcState.i] || fcState.shown || fcState.loading) return;
  fcState.shown = true;
  fcRender();
  $('#fcGrades').focus(); // no button under Espace: a second Espace never answers by mistake
}
async function fcAnswer(grade) {
  const c = fcState.cards[fcState.i];
  if (!c || !fcState.shown || fcState.busy) return;
  const seq = fcState.seq;
  fcState.busy = true;
  $$('#fcGrades button').forEach((b) => { b.disabled = true; });
  try {
    await api('/api/flashcards/review', { method: 'POST', body: { note: c.note, key: c.key, grade } });
    if (seq !== fcState.seq) return;
    fcState.counts[grade] = (fcState.counts[grade] || 0) + 1;
    fcState.i++;
    fcState.shown = false;
  } catch (e) {
    if (seq !== fcState.seq) return;
    fcState.busy = false;
    if (e.status === 409 && e.data?.cloud) { toast(e.message, 5000); fcState.i++; fcState.shown = false; } // this card waits for its note
    else if (e.status === 409 || e.status === 404) { toast('Une fiche a changé entre-temps : les fiches du jour sont relues.', 4000); return fcLoad(seq); }
    else toastError(e);
  }
  fcState.busy = false;
  fcRender();
}

$('#fcShow').addEventListener('click', fcReveal);
$('#fcCard').addEventListener('click', (e) => {
  if (e.target.closest('[data-fc-note]')) { const c = fcState.cards[fcState.i]; if (c) { $('#fcModal').classList.add('hidden'); openNote(c.note); } return; }
  if (!e.target.closest('a, button')) fcReveal();
});
$('#fcGrades').addEventListener('click', (e) => { const b = e.target.closest('[data-grade]'); if (b) fcAnswer(b.dataset.grade); });
$('#fcEnd').addEventListener('click', (e) => { if (e.target.closest('[data-fc-retry]')) { fcState.error = null; fcLoad(); } });
$('#fcClose').addEventListener('click', () => $('#fcModal').classList.add('hidden'));
document.addEventListener('keydown', (e) => {
  if (!fcOpen() || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select')) return;
  if (e.key === ' ' || (e.key === 'Enter' && !e.target.closest?.('button'))) {
    if (!fcState.cards[fcState.i] || fcState.loading) return;
    e.preventDefault();
    fcReveal();
    return;
  }
  // the key's place, not its character: on an AZERTY keyboard the row of figures gives « & é " ' » without Maj
  const place = /^(?:Digit|Numpad)([1-4])$/.exec(e.code || '');
  const g = window.CortexFlash.GRADES.find((x) => x.key === (place ? place[1] : e.key));
  if (g && fcState.shown) { e.preventDefault(); fcAnswer(g.id); }
});
