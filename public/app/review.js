/* « Réviser ce document » and « Interroge-moi » (buttons #btnReview, #btnQuiz of the note's head): one click from a
   PDF, a Word / PowerPoint / text document, a picture whose text was recognized, or a Markdown note (a photo of a
   handout in the journal) to the assistant's summary and its « Note » card of flashcards. What is asked: public/review.js
   (CortexReview); where the document stands: GET /api/flashcards/document (lib/review.js).
   No text yet (a scan, a picture, the photos of a note): « Reconnaître le texte et réviser » asks the recognition of
   this file (lib/ocr.js, the user's click on it), then the review starts once its text is there (SSE 'ocr':
   reviewOnOcr, called by boot.js). A file « en ligne uniquement »: « Lire ce fichier » first, never downloaded from here.
   A classic script of public/index.html, loaded before boot.js (see public/app/core.js). */
'use strict';
// st: the state of the document on screen; seq: the latest asked; after: { id, quiz, ids } a review waiting for the text
const reviewState = { st: null, seq: 0, after: null };
const Review = window.CortexReview;
const REVIEW_KINDS = ['md', 'pdf', 'doc'];

async function reviewStateOf(id) {
  try { return await api('/api/flashcards/document?id=' + encodeURIComponent(id)); } catch (e) { return e.status === 404 ? { id, state: 'gone' } : null; }
}
// called by showPdf (public/app/documents.js) for every note shown
async function renderReview(note) {
  const seq = ++reviewState.seq;
  if (!note || !REVIEW_KINDS.includes(note.kind || 'md')) { reviewState.st = null; drawReview(); return; }
  if (reviewState.st?.id !== note.id) { reviewState.st = null; drawReview(); } // another document: nothing of the last one meanwhile
  const st = await reviewStateOf(note.id);
  if (seq !== reviewState.seq || state.current?.id !== note.id) return;
  reviewState.st = st;
  drawReview();
}
function drawReview() {
  const st = reviewState.st;
  const b = st ? Review.button(st, { after: reviewState.after?.id === st.id }) : { show: false };
  const btn = $('#btnReview');
  btn.classList.toggle('hidden', !b.show);
  btn.textContent = b.label || 'Réviser';
  btn.title = b.title || '';
  btn.disabled = Boolean(b.disabled);
  $('#btnQuiz').classList.toggle('hidden', !b.quiz);
}

// the assistant asked; not set up yet: its panel opens on its settings, the request waits in its box
async function askReview(st, quiz) {
  const s = await aiStatus();
  await askAssistant(quiz ? Review.quizPrompt(st) : Review.reviewPrompt(st));
  if (!s.engine) toast("L'assistant n'est pas encore réglé : connecte ton compte Claude ou une clé API dans son panneau, à droite (Réglages de l'assistant). Ta demande t'attend dans sa case.", 7000);
}

async function startReview(quiz) {
  const cur = state.current;
  if (!cur) return;
  if (cur.dirty) await save(); // the assistant reads what is on the disk
  const st = await reviewStateOf(cur.id); // as it is now (its text may have just been read)
  if (state.current !== cur) return;
  if (!st) { toast('Cortex ne répond pas : réessaie dans un instant.', 3500); return; }
  reviewState.st = st;
  drawReview();
  if (st.state === 'empty') { toast(st.kind === 'md' ? 'Cette note est vide : rien à réviser pour l\'instant.' : 'Aucun texte dans ce document : rien à réviser.', 4000); return; }
  if (st.state === 'error') { toast('Ce document est illisible : rien à réviser.', 4000); return; }
  const b = Review.button(st);
  if (b.act === 'cloud') {
    toast('Ce fichier est « en ligne uniquement » : clique d\'abord « Lire ce fichier » (Cortex le télécharge alors), puis « Réviser ».', 6000);
    const read = $('#noteView [data-cloud-read]:not(.hidden)') || $$('[data-cloud-read]').find((x) => x.offsetParent);
    read?.scrollIntoView({ block: 'center' });
    read?.focus();
    return;
  }
  if (b.act === 'recognize') { recognizeThenReview(st, quiz); return; }
  if (b.act === 'review') askReview(st, quiz);
}
$('#btnReview').addEventListener('click', () => startReview(false));
$('#btnQuiz').addEventListener('click', () => startReview(true));

// ---------- no text yet: the recognition of this file (or of the note's photos), then the review ----------
async function recognizeThenReview(st, quiz) {
  const ids = st.waiting?.length ? st.waiting : [st.id];
  reviewState.after = { id: st.id, quiz, ids };
  const ocr = await ocrStatus(true);
  if (!ocr?.installed) { // Réglages opens on « Installer »: the first file is read once installed (ocr.js), the others by reviewOnOcr
    toast('Pour lire ce document, Cortex a besoin des données de langue de la reconnaissance du texte : installe-les, la révision suivra.', 6000);
    await ocrRecognize(ids[0]);
    if (ocrState.st?.remote) reviewState.after = null;
    drawReview();
    return;
  }
  let ok = 0;
  for (const id of ids) {
    try { await api('/api/ocr/recognize', { method: 'POST', body: { id } }); ok++; } catch (e) { toastError(e); }
  }
  if (!ok) { reviewState.after = null; drawReview(); return; }
  toast('Reconnaissance du texte lancée, sur ce PC : la révision commencera dès que le texte sera là.', 4000);
  if (reviewState.st?.id === st.id) { reviewState.st = { ...reviewState.st, state: 'ocr' }; drawReview(); }
  if (state.current?.data?.kind === 'pdf') renderPdfInfo(state.current.data);
}

// an event of the recognition (boot.js): the review waiting for this text starts once it is there
async function reviewOnOcr(msg) {
  const a = reviewState.after;
  const cur = reviewState.st;
  if (!a) { // nothing waits: the button of the document on screen follows (« Texte en cours… » → « Réviser »)
    if (cur && ['ocr', 'scan'].includes(cur.state) && !(msg.current && msg.current.id === cur.id) && state.current?.data) renderReview(state.current.data);
    return;
  }
  if (msg.cancelled || msg.error) { reviewState.after = null; drawReview(); return; }
  if (msg.justInstalled) { // the first file is asked by ocr.js (ocrState.want); the note's other photos here
    for (const id of a.ids.slice(1)) api('/api/ocr/recognize', { method: 'POST', body: { id } }).catch(() => {});
    return;
  }
  if (msg.installing || !msg.installed) return; // Réglages: still to install
  if (msg.current && a.ids.includes(msg.current.id)) return; // being read
  const st = await reviewStateOf(a.id);
  if (reviewState.after !== a) return; // already handled by an earlier event
  if (st?.state === 'ready') {
    reviewState.after = null;
    if (state.current?.id === st.id) { reviewState.st = st; drawReview(); }
    toast('Texte reconnu : l\'assistant prépare ta révision.', 3000);
    askReview(st, a.quiz);
    return;
  }
  if (st && st.state === 'ocr') return; // still in line
  if (msg.working && st?.state !== 'gone' && st?.state !== 'empty') return; // the pass reads another file first
  reviewState.after = null;
  if (state.current?.id === a.id) renderReview(state.current.data);
  toast(st?.state === 'gone' || st?.state === 'empty' ? 'Aucun texte reconnu dans ce document : rien à réviser.' : 'Le texte de ce document n\'a pas pu être reconnu.', 5000);
}
