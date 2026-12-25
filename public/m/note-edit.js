// Cortex sur téléphone : écrire une note (POST /api/phone-note/edit, /new, /undo, lib/phone-note.js). Le crayon d'une note
// du dossier de notes, ou « Nouvelle note ». Rien ne s'enregistre sans le toucher sur « Enregistrer » ; le texte tapé
// est gardé sur ce téléphone jusque-là (réseau coupé, page fermée), et se reprend en haut de Notes. Si la note a changé
// ailleurs, les deux textes sont réunis (public/note-merge.js), ou c'est l'utilisateur qui choisit : rien n'est écrasé.
'use strict';
const writeBox = $('#writeBox');
const wTitle = $('#wTitle');
const wText = $('#wText');
const wSay = $('#wSay');
const NOTES_KEPT = 'cortexNotes';
let wr = null; // la note à l'écran : { key, id (null : nouvelle), title, head, text, saved, mtime, crlf, once, clash, busy, sure }

const lf = (s) => String(s ?? '').replace(/\r\n/g, '\n');
// les propriétés (--- … ---) ne sont pas à l'écran : elles restent devant, telles quelles
function splitHead(s) {
  const m = /^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/.exec(s);
  return m ? [m[0], s.slice(m[0].length)] : ['', s];
}
// la version du disque dont on part
const fromDisk = ({ content, mtime }) => ({ saved: lf(content), mtime, crlf: /\r\n/.test(content) && !/[^\r]\n/.test(content) });
const wholeOf = (r) => (r.id ? r.head + r.text : r.text);
const isChanged = (r) => (r.id ? wholeOf(r) !== r.saved : Boolean(r.text.trim() || r.title.trim()));

// ---------- gardé sur ce téléphone ----------
const keptNotes = () => { try { return JSON.parse(store.get(NOTES_KEPT)) || {}; } catch { return {}; } };
function keepNote(r, on = isChanged(r)) {
  const all = keptNotes();
  if (on) all[r.key] = { key: r.key, id: r.id, title: r.title, head: r.head, text: r.text, saved: r.saved, mtime: r.mtime, crlf: r.crlf, once: r.once, at: Date.now() };
  else delete all[r.key];
  if (Object.keys(all).length) store.set(NOTES_KEPT, JSON.stringify(all)); else forgetKey(NOTES_KEPT);
}
// en haut de Notes : ce qui attend, à reprendre
function drawKept() {
  const list = Object.values(keptNotes()).sort((a, b) => b.at - a.at);
  $('#nkept').innerHTML = list.map((r) => `<button type="button" class="goline" data-wkept="${esc(r.key)}">${MI('pen')}<span class="grow">${esc(r.title || 'Sans titre')}<small>Pas enregistrée</small></span>${MI('right')}</button>`).join('');
}
// la session finie pendant la saisie : la page d'écriture se rouvre après la connexion (kept.js)
registerKept('note', { save: () => (wr && isChanged(wr) ? { key: wr.key } : null), restore: (v) => { const r = keptNotes()[v.key]; if (r) openWrite(r); } });

// ---------- la page ----------
function openAs(r) {
  wr = { clash: null, busy: false, sure: false, ...r };
  $('#writeTitle').textContent = wr.id ? wr.title : 'Nouvelle note';
  wTitle.hidden = Boolean(wr.id);
  wTitle.value = wr.title;
  wText.value = wr.text;
  wSay.innerHTML = '';
  drawWrite();
}
function openWrite(r) {
  if (!writeBox.hidden) return;
  added.close(); // l'« Annuler » de l'écriture d'avant ne se lit pas comme celui de cette page
  openAs(r);
  openPanel('write', writeBox, closeWrite, r.id ? $('#writeTitle') : wTitle);
  wText.scrollTop = 0;
}
function editNote() {
  const n = nstate.open;
  if (!n?.writable || nbody.dataset.id !== n.id) return;
  const d = fromDisk(n);
  const [head, text] = splitHead(d.saved);
  openWrite(keptNotes()[n.id] || { key: n.id, id: n.id, title: n.title || n.id.split('/').pop(), head, text, ...d, once: null });
}
const newNote = () => { const once = newOnce(); openWrite({ key: 'new ' + once, id: null, title: '', head: '', text: '', saved: '', mtime: null, crlf: false, once }); };
function closeWrite() {
  const r = wr;
  wr = null;
  if (r && !r.done) { keepNote(r); if (isChanged(r)) toast('Pas enregistrée. Ton texte est gardé dans Notes.', 4000); }
  closePanel('write', writeBox);
  drawKept();
}
function drawWrite() {
  const r = wr;
  if (!r) return;
  const save = $('#wSave');
  save.disabled = r.busy || Boolean(r.clash) || !r.text.trim() || !isChanged(r) || (!r.id && !r.title.trim());
  save.textContent = r.busy ? 'Un instant…' : 'Enregistrer';
  wText.readOnly = wTitle.readOnly = r.busy;
  $('#wDrop').hidden = r.busy || !isChanged(r);
  $('#wDrop').textContent = r.sure ? 'Abandonner ce texte ?' : 'Abandonner';
}
function wTyped() {
  if (!wr) return;
  Object.assign(wr, { title: wr.id ? wr.title : wTitle.value, text: wText.value, sure: false });
  keepNote(wr);
  drawWrite();
}
wText.addEventListener('input', wTyped);
wTitle.addEventListener('input', wTyped);
wTitle.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); wText.focus(); } });

// ---------- enregistrer ----------
async function saveNote(aside) {
  const r = wr;
  if (!r || r.busy) return;
  r.busy = true;
  wSay.innerHTML = '';
  drawWrite();
  try {
    let out;
    for (let i = 0; !out; i++) {
      const whole = wholeOf(r);
      try {
        out = r.id ? await post('/api/phone-note/edit', { id: r.id, content: r.crlf ? whole.replace(/\n/g, '\r\n') : whole, baseMtime: r.mtime, aside })
          : await post('/api/phone-note/new', { title: r.title, content: r.text, once: r.once });
      } catch (e) {
        if (!(e.status === 409 && e.data?.conflict) || i > 4) throw e;
        const theirs = fromDisk(e.data);
        const both = CortexMerge.merge(r.saved, whole, theirs.saved);
        if (both === null) { r.clash = theirs; break; }
        const [head, text] = splitHead(both);
        Object.assign(r, theirs, { head, text });
        if (wr === r) wText.value = text;
      }
    }
    if (out) { written(r, out); return; }
    if (wr === r) wSay.innerHTML = clashHtml(r); else toast('Note pas enregistrée : elle a changé ailleurs. Ton texte est gardé dans Notes.', 8000);
  } catch (e) {
    if (e.name === 'AbortError') return; // la page de connexion : le texte est gardé
    const text = said(e).message;
    if (wr === r) wSay.innerHTML = mailSay('Pas enregistrée.', `${text} Ton texte est gardé ici.`, r.id && e.status === 404 ? ' <button type="button" class="c-b" data-wnew>En faire une nouvelle note</button>' : '', true); else toast(`Note pas enregistrée. ${text} Ton texte est gardé dans Notes.`, 8000);
  } finally {
    r.busy = false;
    if (!r.done) keepNote(r);
    drawWrite();
  }
}
const clashHtml = (r) => `<div class="c-say">${MI('warn')}<div class="c-grow"><b>Cette note a changé ailleurs, au même endroit.</b> Rien n'est écrasé : choisis.<details><summary>Voir l'autre version</summary><pre>${esc(splitHead(r.clash.saved)[1])}</pre></details>
  <div class="wpick"><button type="button" class="c-b" data-wpick="mine">La mienne</button><button type="button" class="c-b" data-wpick="theirs">L'autre</button><button type="button" class="c-b" data-wpick="both">Les deux</button></div></div></div>`;
// la version laissée part dans l'historique, avec l'écriture (aside)
wSay.addEventListener('click', (e) => {
  if (e.target.closest('[data-wnew]') && wr) { // la note a disparu : son texte devient une nouvelle note
    keepNote(wr, false);
    const once = newOnce();
    openAs({ key: 'new ' + once, id: null, title: wr.title, head: '', text: wr.text, saved: '', mtime: null, crlf: false, once });
    return;
  }
  const k = e.target.closest('[data-wpick]')?.dataset.wpick;
  if (!k || !wr?.clash || wr.busy) return;
  const mine = wholeOf(wr);
  const theirs = wr.clash.saved;
  const [head, text] = splitHead(k === 'mine' ? mine : k === 'theirs' ? theirs : CortexMerge.both(mine, theirs));
  Object.assign(wr, wr.clash, { clash: null, head, text });
  wText.value = text;
  saveNote(k === 'mine' ? theirs : k === 'theirs' ? mine : undefined);
});

// enregistrée : la note à l'écran, et « Annuler »
function written(r, out) {
  r.done = true;
  keepNote(r, false);
  const here = wr === r;
  if (here) closeWrite(); else drawKept();
  const name = out.id.split('/').pop();
  const fresh = !r.id;
  added.done({ head: fresh ? 'Note créée' : 'Note enregistrée', title: name, lines: out.renamed ? ['Une autre note porte déjà ce titre.'] : [], undone: fresh ? 'Note retirée' : 'Version d\'avant remise' }, out.undo && (async () => {
    try { await post('/api/phone-note/undo', { undo: out.undo }); } catch (e) { throw Object.assign(new Error(said(e).message), { status: e.status }); }
    if (reading() && nbody.dataset.id === out.id) { if (fresh) $('#nback').click(); else openNoteView(out.id, { push: false, quiet: true }); }
    if (!reading() && !nstate.find) findNotes();
  }));
  if (!here) return; // il est ailleurs : dit seulement
  if (fresh) openNoteView(out.id); else if (reading() && nbody.dataset.id === out.id) openNoteView(out.id, { push: false, quiet: true }); else if (!reading() && !nstate.find) findNotes();
}

$('#nedit').addEventListener('click', editNote);
$('#nnew').addEventListener('click', newNote);
$('#nkept').addEventListener('click', (e) => { const b = e.target.closest('[data-wkept]'); const r = b && keptNotes()[b.dataset.wkept]; if (r) openWrite(r); });
$('#wClose').addEventListener('click', closeWrite);
$('#wSave').addEventListener('click', () => saveNote());
$('#wDrop').addEventListener('click', () => {
  if (!wr || wr.busy) return;
  if (!wr.sure) { wr.sure = true; drawWrite(); return; }
  wr.done = true;
  keepNote(wr, false);
  closeWrite();
});
drawKept();
