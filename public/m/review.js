// Cortex sur téléphone : la révision des fiches.
'use strict';
// ---------- fiches de révision : la même révision que sur le PC (public/app/flashcards.js), au doigt ----------
// each answer is written in its note at once (POST /api/flashcards/review): leaving loses nothing
const F = window.CortexFlash;
const rv = { seq: 0, deck: null, name: '', cards: [], i: 0, shown: false, busy: false, counts: {}, error: null, loading: false, list: false, decks: null };
const review = $('#review');
const RSTAR = DI('star').replace('class="i"', 'class="star"');
async function openReview(deck, name) {
  const seq = ++rv.seq;
  Object.assign(rv, { deck, name, cards: [], i: 0, shown: false, busy: false, counts: {}, error: null, list: false });
  review.hidden = false;
  openLayer('review', closeReview);
  drawFrame();
  $('#rtitle').textContent = name || 'Révision';
  $('#rtitle').focus({ preventScroll: true });
  loadDecks();
  await loadReview(seq);
}
// les paquets : en choisir un, reprendre celui mis de côté sur le PC
async function loadDecks() {
  try { rv.decks = await getJson('/api/flashcards', { headers: { 'X-Cortex': '1' } }); } catch { return; }
  if (!review.hidden) renderReview();
}
function decksHtml() {
  const d = rv.decks;
  if (!d) return '<p class="dnote">Les paquets ne se chargent pas.</p>';
  const n = d.due + d.fresh;
  return (d.decks.length > 1 ? `<button type="button" class="gorow" data-deck="all"${n ? '' : ' disabled'}><span class="grow"><b>Tout réviser</b><small>${esc(F.countText(n))}</small></span>${n ? `<span class="c-num">${n}</span>` : ''}${DI('right')}</button>` : '')
    + d.decks.map((k, i) => `<button type="button" class="gorow" data-deck="${i}"${k.due + k.fresh ? '' : ' disabled'}><span class="grow"><b>${esc(k.name)}</b><small>${esc(F.deckLine(k).replaceAll(' · ', ', '))}</small></span>${k.due + k.fresh ? `<span class="c-num">${k.due + k.fresh}</span>` : ''}${DI('right')}</button>`).join('')
    + (d.aside.length ? `<p class="rside-h">${esc(F.asideText(d.aside.length))}</p>` + d.aside.map((k, i) => `<div class="gorow"><span class="grow"><b>${esc(k.name)}</b><small>${esc(plural(k.total, 'fiche'))}</small></span><button type="button" class="c-b" data-fc-back="${i}" aria-label="Reprendre le paquet ${esc(k.name)}">Reprendre</button></div>`).join('') : '');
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
  drawFrame();
  if (state.view === 'day') loadDay();
}
function renderReview() {
  const d = rv.decks;
  $('#rdecks').hidden = !d || d.decks.length + d.aside.length < 2;
  $('#rdecks').setAttribute('aria-expanded', String(rv.list));
  $('#rlist').hidden = !rv.list;
  if (rv.list) {
    $('#rlist').innerHTML = decksHtml();
    for (const id of ['#rcard', '#rend', '#rshow', '#rgrades']) $(id).hidden = true;
    $('#rprog').textContent = '';
    return;
  }
  const c = rv.loading || rv.error ? null : rv.cards[rv.i];
  const end = !c && !rv.loading;
  $('#rcard').hidden = end;
  $('#rend').hidden = !end;
  $('#rshow').hidden = !c || rv.shown;
  $('#rgrades').hidden = !c || !rv.shown;
  $('#rprog').textContent = c ? `${rv.i + 1} sur ${rv.cards.length}` : '';
  if (rv.loading) { $('#rmeta').textContent = ''; $('#rq').innerHTML = '<i class="c-sk" style="width:62%"></i>'; $('#ra').hidden = true; return; }
  if (end) {
    const done = Object.values(rv.counts).reduce((s, n) => s + n, 0);
    const later = d?.decks.some((k) => k.unseen && (rv.deck === null || k.key === rv.deck));
    const back = '<button type="button" class="c-b main" data-rdone>Retour à aujourd\'hui</button>';
    $('#rend').innerHTML = rv.error ? `${DI('warn')}<b>Les fiches ne se chargent pas.</b><p>${esc(rv.error)}</p><button type="button" class="c-b" data-rretry>Réessayer</button>`
      : done ? `${RSTAR}<b>Terminé</b><p>${esc(F.summary(rv.counts))}</p><p>Chaque fiche reviendra au bon moment : plus tôt celles que tu as trouvées difficiles.</p>${back}`
        : `${RSTAR}<b>Rien à revoir</b><p>${later ? 'Tes prochaines fiches reviennent demain.' : `Aucune fiche n'attend aujourd'hui${rv.name ? ' dans ce paquet' : ''}.`}</p>${back}`;
    return;
  }
  $('#rmeta').innerHTML = `${[esc(c.deckName || ''), c.isNew ? '<span class="rnew">nouvelle</span>' : '', esc(c.note.split('/').pop())].filter(Boolean).join(', ')}`;
  $('#rq').innerHTML = F.toHtml(c.question);
  $('#ra').innerHTML = rv.shown ? F.toHtml(c.answer) : '';
  $('#ra').hidden = !rv.shown;
  $('#rgrades').innerHTML = F.GRADES.map((g) => `<button type="button" class="c-b g-${g.id}" data-grade="${g.id}"${rv.busy ? ' disabled' : ''}><b>${esc(g.label)}</b><small>${esc(F.inDays(c.next[g.id]))}</small></button>`).join('');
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
// a touch on the card shows the answer too (the button « Montrer la réponse » is what a screen reader says); a link of a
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
$('#rdecks').addEventListener('click', () => { rv.list = !rv.list; renderReview(); if (rv.list) $('#rlist').scrollTop = 0; });
$('#rlist').addEventListener('click', async (e) => {
  const back = e.target.closest('[data-fc-back]');
  if (back) { // proposé de nouveau, ici et sur le PC
    const k = rv.decks.aside[back.dataset.fcBack];
    back.disabled = true;
    try { await post('/api/flashcards/aside', { deck: k.key, aside: false }); toast(`« ${k.name} » est de nouveau proposé.`, 3500); } catch (err) { toast(said(err).message, 5000); }
    loadDecks();
    return;
  }
  const b = e.target.closest('[data-deck]');
  if (!b) return;
  const k = b.dataset.deck === 'all' ? { key: null, name: '' } : rv.decks.decks[b.dataset.deck];
  openReview(k.key, k.name);
});

function listen() {
  window.CortexLive.connect({ // public/live.js : se rebranche tout seul
    message: onLive, signIn,
    open: (again) => { if (again) readAgain(); else readCards().catch(() => {}); }, // une question posée avant a pu préparer une carte
    lost: (yes) => { $('#live').textContent = yes ? 'Cortex se rebranche…' : ''; },
  });
}
// de nouveau branché : l'écran affiché relit ce qui a pu changer sans être dit ; les autres se relisent en s'ouvrant
function readAgain() {
  for (const type of ['spending', 'groups', 'bank', 'tasks', 'mail-actions']) onLive({ type }); // les attentes se confondent
  if (state.view === 'mails') mailsChanged();
  ruleLine.load();
  pend.batch?.load();
  window.CortexAutoAdd.load();
  readCards().catch(() => {});
}
function onLive(ev) {
  if (ev.type === 'actions' && ev.chatId === state.chatId) { cardsTold++; state.actions = ev.actions || []; renderActions(); drawDirect(ev); if (ev.sent) { sentLine(ev.sent); talk.tell(ev.sent); } }
  if (ev.type === 'spending' || ev.type === 'bank') window.CortexAssistantMoney.changed();
  if (ev.type === 'assistant-money') window.CortexAssistantMoney.event(ev);
  if (ev.type === 'auto-sort') window.CortexAutoSort.event(ev);
  if (ev.type === 'auto-add') window.CortexAutoAdd.load();
  if (ev.type === 'bank') bankChanged();
  if (ev.type === 'bank' || ev.type === 'onedrive') needs.soon();
  if (ev.type === 'accounts' && ev.accounts) needs.accounts(ev.accounts);
  if (ev.type === 'siri') siriChanged();
  groupsChanged(ev);
  if (ev.type === 'spending' || ev.type === 'tricount') moneyReload();
  // une carte validée sur le PC part aussi d'ici : la page « À valider » ouverte, et son nombre sur Aujourd'hui
  if (typeof window.pendChanged === 'function') window.pendChanged(ev);
  if (['tasks', 'change', 'accounts', 'actions', 'mail-actions', 'mail-rules', 'profile', 'spending', 'tricount', 'bank', 'bank-cards'].includes(ev.type) && state.view === 'day') { clearTimeout(onLive.t); onLive.t = setTimeout(loadDay, 300); }
  if (['change', 'accounts', 'mail-rules'].includes(ev.type) && state.view === 'mails') mailsChanged();
  if (ev.type === 'mail-rules') { ruleLine.load(); if (!moreBox.hidden) window.CortexMailRules.load(); }
  if ((ev.type === 'tasks' || ev.type === 'change') && onScreen().el === notes) notesChanged(ev.ids);
}

