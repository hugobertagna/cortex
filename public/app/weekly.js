/* Cortex page — the weekly review (« Bilan de la semaine », lib/weekly.js): what was done, what is still open, what
   comes next week. Opened from the home page (its block on Sunday and Monday morning, its link any day), the quick
   switcher (Ctrl+P, « bilan ») and the reminder of Sunday. The draft is a « Note » card (POST /api/weekly/card): name,
   folder and text can be changed, and only « Enregistrer dans mes notes » writes it, through /api/actions/note.
   « Demander à l'assistant » asks for a short comment and priorities: the assistant reads the review itself
   (weekly_review) and proposes; it never writes.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const weeklyState = { week: null, action: null, review: null, seq: 0, armed: false };

// the page's clock is the user's (as the home page's): Sunday, and Monday until noon, put the review forward; the
// week shown then is the one that ends (lib/weekly.js defaultWeek and isReviewTime, the same rules)
const weeklyTime = (d = new Date()) => d.getDay() === 0 || (d.getDay() === 1 && d.getHours() < 12);
function weeklyDefault(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() === 1 && d.getHours() < 12 ? 7 : 0));
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
// week: any day of the week (AAAA-MM-JJ); none: this week, or the one that just ended on Monday morning
async function openWeekly(week = weeklyDefault()) {
  $('#weeklyModal').classList.remove('hidden');
  await loadWeekly(week);
  $('#weeklyModal [data-close]').focus();
}
async function loadWeekly(week) {
  const seq = ++weeklyState.seq;
  weeklyState.armed = false;
  $('#weeklyPreview').innerHTML = '<p class="dash-empty">Chargement…</p>';
  $('#weeklyCard').hidden = true;
  $('#weeklyMoney').hidden = true;
  weeklyMoney(week);
  let r;
  try {
    r = await api('/api/weekly/card', { method: 'POST', body: { week } });
  } catch (e) {
    if (seq === weeklyState.seq) $('#weeklyPreview').innerHTML = `<p class="dash-empty">Le bilan ne se prépare pas (${esc(e.message)}).</p>`;
    return;
  }
  if (seq !== weeklyState.seq) return;
  weeklyState.week = r.review.week.start;
  weeklyState.action = r.action;
  weeklyState.review = r.review;
  $('#weeklyWeek').textContent = r.review.week.label.replace(/^semaine /, '');
  $('#weeklyNext').disabled = r.review.week.current;
  $('#weeklyTitle').value = $('#weeklyTitle').defaultValue = r.action.title;
  $('#weeklyFolder').value = $('#weeklyFolder').defaultValue = r.action.folder;
  $('#weeklyText').value = $('#weeklyText').defaultValue = r.action.body;
  // a review of this week already saved: this one will not replace it
  $('#weeklyWhy').hidden = !r.action.renamed;
  $('#weeklyWhy').textContent = r.action.renamed ? `Une note porte déjà ce nom : celle-ci s'appellera « ${r.action.target.split('/').pop()} », l'autre ne change pas.` : '';
  $('#weeklySave').disabled = false;
  $('#weeklyCard').hidden = false;
  renderWeeklyPreview();
}
function renderWeeklyPreview() {
  // the title is the note's own name: the text below it only
  $('#weeklyPreview').innerHTML = renderMarkdown($('#weeklyText').value.replace(/^# .*\n+/, ''));
}
const weeklyTouched = () => ['#weeklyTitle', '#weeklyFolder', '#weeklyText'].some((s) => $(s).value !== $(s).defaultValue);
// another week: what the user changed would be lost, so a first click only warns
function weeklyShift(days) {
  if (!weeklyState.week) return;
  if (weeklyTouched() && !weeklyState.armed) {
    weeklyState.armed = true;
    toast('Tu as modifié ce bilan : enregistre-le ou copie-le d\'abord. Clique encore pour changer de semaine.', 5000);
    return;
  }
  const d = new Date(weeklyState.week + 'T12:00:00');
  d.setDate(d.getDate() + days);
  loadWeekly(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
}
$('#weeklyPrev').addEventListener('click', () => weeklyShift(-7));
$('#weeklyNext').addEventListener('click', () => weeklyShift(7));
$('#weeklyText').addEventListener('input', renderWeeklyPreview);
$('#weeklyPreview').addEventListener('click', (e) => {
  const a = e.target.closest('a.wikilink[data-target]');
  if (!a) return;
  e.preventDefault();
  $('#weeklyModal').classList.add('hidden');
  openNote(a.dataset.target);
});
$('#weeklySave').addEventListener('click', async (e) => {
  const b = e.currentTarget;
  const a = weeklyState.action;
  if (!a) return;
  b.disabled = true;
  try {
    const r = await api('/api/actions/note', { method: 'POST', body: { id: a.id, title: $('#weeklyTitle').value, folder: $('#weeklyFolder').value, body: $('#weeklyText').value } });
    await loadNotes();
    $('#weeklyModal').classList.add('hidden');
    weeklyState.action = null;
    toast(`Bilan enregistré : « ${r.id.split('/').pop()} »${r.renamed ? ' (ce nom était déjà pris)' : ''}.`, 7000, { label: 'Ouvrir', run: () => openNote(r.id, { pin: true }) });
  } catch (err) {
    b.disabled = false;
    // the card is gone (Cortex restarted, saved from another page): a new one, the user's text kept
    if (err.status === 404) {
      const keep = { title: $('#weeklyTitle').value, folder: $('#weeklyFolder').value, body: $('#weeklyText').value };
      try {
        weeklyState.action = (await api('/api/weekly/card', { method: 'POST', body: { week: weeklyState.week } })).action;
        Object.entries({ '#weeklyTitle': keep.title, '#weeklyFolder': keep.folder, '#weeklyText': keep.body }).forEach(([s, v]) => { $(s).value = v; });
        toast('Le brouillon a été repris : clique encore sur « Enregistrer ».', 4500);
        return;
      } catch { /* told below */ }
    }
    toastError(err);
  }
});
$('#weeklyCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#weeklyText').value); toast('Copié'); } catch (err) { toastError(err); }
});
// the assistant: the week and the counts of the review (the user's own figures), never an event's title; it reads
// the details with weekly_review, where those titles are marked as data
function weeklyPrompt(r) {
  const n = (k, one, many) => (k ? `${k} ${k > 1 ? many : one}` : '');
  const sum = [
    n(r.done.tasks.length, 'tâche cochée', 'tâches cochées'), n(r.done.homework.length, 'devoir fait', 'devoirs faits'),
    n(r.open.late.length, 'tâche en retard', 'tâches en retard'), n(r.open.nextWeek.length, 'chose prévue la semaine suivante', 'choses prévues la semaine suivante'),
    n(r.next.exams.length, 'contrôle la semaine suivante', 'contrôles la semaine suivante'), n(r.flashcards.dueNow, 'fiche à revoir', 'fiches à revoir'),
  ].filter(Boolean).join(', ');
  return `Fais le point sur ma ${r.week.label} : lis-la avec weekly_review (week « ${r.week.start} »)${sum ? ` ; en bref : ${sum}` : ''}. `
    + 'Écris-moi un court commentaire encourageant (trois ou quatre phrases, vraies, sans en rajouter), puis au plus trois priorités pour la semaine suivante, tirées du bilan. '
    + `Propose le tout sur une carte « Note » nommée « ${r.title} », dans le dossier ${r.folder} : le bilan, puis ton commentaire et les priorités. C'est moi qui l'enregistrerai.`;
}
$('#weeklyAsk').addEventListener('click', () => {
  const r = weeklyState.review;
  if (!r) return;
  $('#weeklyModal').classList.add('hidden');
  askAssistant(weeklyPrompt(r));
});
