// Cortex sur téléphone : le bilan de la semaine (lib/weekly.js), et ceux d'avant. Comme sur le PC (public/app/weekly.js) :
// un brouillon sur une carte « Note » (POST /api/weekly/card), enregistré au toucher seulement (/api/actions/note),
// « Copier », et « Demander » à l'assistant, qui lit le bilan lui-même et n'écrit rien.
'use strict';
const weekBox = $('#weekBox');
const wk = { week: null, action: null, review: null, seq: 0, busy: false };

function weekOpen(week = weekShown()) {
  openPanel('week', weekBox, weekClose);
  weekLoad(week);
}
function weekClose() { wk.seq++; closePanel('week', weekBox); }
async function weekLoad(week) {
  const seq = ++wk.seq;
  Object.assign(wk, { week, action: null, review: null });
  $('#weekIn').innerHTML = '<p class="dnote">Chargement…</p>';
  weekDraw();
  try {
    const r = await post('/api/weekly/card', { week });
    if (seq !== wk.seq) return; // une autre semaine est demandée
    Object.assign(wk, { week: r.review.week.start, action: r.action, review: r.review });
    $('#weekIn').innerHTML = (r.action.renamed ? `<p class="dnote">Un bilan de cette semaine est déjà enregistré : celui-ci s'appellera « ${esc(r.action.target.split('/').pop())} ».</p>` : '')
      + `<div class="nbody">${noteHtml({ content: r.action.body.replace(/^# .*\n+/, ''), tasks: true })}</div>`;
    $('#weekIn').scrollTop = 0;
  } catch (e) {
    if (seq !== wk.seq || e.status === 401) return;
    $('#weekIn').innerHTML = info('Le bilan ne se prépare pas', said(e).message, ' <button type="button" data-wretry>Réessayer</button>');
  }
  weekDraw();
}
function weekDraw() {
  const r = wk.review;
  if (r) $('#weekLabel').textContent = r.week.label.replace(/^semaine /, '');
  $('#weekNext').disabled = !r || r.week.current;
  for (const b of ['#weekSave', '#weekCopy', '#weekAsk']) $(b).disabled = !r || wk.busy;
}
const weekShift = (days) => { if (!wk.busy) weekLoad(T.ymd(T.addDays(T.fromYmd(wk.week), days))); };
async function weekSave() {
  const a = wk.action;
  if (!a || wk.busy) return;
  wk.busy = true;
  weekDraw();
  try {
    const r = await post('/api/actions/note', { id: a.id });
    const name = r.id.split('/').pop();
    if (wk.action !== a || weekBox.hidden) { toast('Bilan enregistré dans tes notes.', 4000); return; }
    goScreen('notes');
    openNoteView(r.id);
    added.done({ head: 'Bilan enregistré', title: name, lines: r.renamed ? ['Une autre note porte déjà ce titre.'] : [] });
  } catch (e) {
    if (e.status === 401) return;
    toast(said(e).message, 6000);
    // la carte n'est plus là (Cortex redémarré, ou déjà enregistrée) : une neuve, qui dit si le bilan existe déjà
    if (e.status === 404 && wk.action === a) weekLoad(wk.week);
  } finally { wk.busy = false; weekDraw(); }
}

$('#weekBack').addEventListener('click', weekClose);
$('#weekPrev').addEventListener('click', () => weekShift(-7));
$('#weekNext').addEventListener('click', () => weekShift(7));
$('#weekSave').addEventListener('click', weekSave);
$('#weekCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(wk.action.body); toast('Copié'); } catch { toast('Ton téléphone refuse la copie : garde le doigt sur le texte pour le sélectionner.', 5000); }
});
$('#weekAsk').addEventListener('click', () => askHere(window.CortexWeekly.question(wk.review)));
$('#weekIn').addEventListener('click', (e) => {
  if (e.target.closest('[data-wretry]')) { weekLoad(wk.week); return; }
  const a = e.target.closest('a.wl');
  if (!a) return;
  e.preventDefault();
  goScreen('notes');
  openNoteView(a.dataset.wl);
});
