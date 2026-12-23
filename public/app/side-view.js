/* Cortex page — a second note beside the first (#sideView), views and modes.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- a second note beside the first ----------------
// Read-only: the note of the tab stays the one that is edited. Opened by Ctrl+click or « Ouvrir à côté »,
// it stays there while the tabs change (a lesson to read, a PDF, while writing in another note).
const sideState = { id: null, seq: 0 };
async function openSide(id, { keep = false } = {}) {
  const seq = ++sideState.seq;
  let note;
  try { note = await api('/api/note?id=' + encodeURIComponent(id)); }
  catch {
    if (seq !== sideState.seq) return;
    if (sideState.id === id) closeSide(); else toast('Note introuvable : ' + id);
    return;
  }
  if (seq !== sideState.seq) return; // another one was asked for meanwhile
  const body = $('#sideBody');
  const top = keep && sideState.id === note.id ? body.scrollTop : 0;
  sideState.id = note.id;
  const item = note.kind === 'mail' || note.kind === 'event' || note.kind === 'remote' || note.kind === 'drive';
  $('#sideTitle').textContent = item ? note.title : note.id.split('/').pop();
  const parts = !item && note.folder ? note.folder.split('/') : [];
  if (parts[0]?.startsWith('@')) parts[0] = spaceName(parts[0]);
  $('#sideCrumb').textContent = parts.join(' / ');
  const pdf = note.kind === 'pdf';
  body.className = 'side-body' + (pdf ? ' fill' : ' markdown');
  if (pdf && note.fileUrl) body.innerHTML = `<iframe src="${esc(note.fileUrl)}#view=FitH" title="PDF"></iframe>`;
  else if (pdf) body.innerHTML = '<div class="side-empty">PDF « en ligne uniquement » : ouvre-le dans un onglet pour le lire.</div>'; // never downloaded from here
  else if (note.kind === 'doc') {
    body.innerHTML = docHtml(note);
    body.querySelector('[data-cloud-read]')?.replaceWith('Ouvre-le dans un onglet pour le lire.'); // never downloaded from here
  } else if (note.kind === 'mail') { // its attachments are read from its own tab
    body.className = 'side-body';
    const att = note.mail?.att || [];
    body.innerHTML = `<article class="mv">${CortexMail.head(note.mail, note.content)}${att.length ? `<ul class="mv-files" aria-label="Pièces jointes">${att.map((a) => `<li>${esc(a.name)} <small>${fmtSize(a.size || 0)}</small></li>`).join('')}</ul>` : ''}${CortexMail.body(note.content, { subject: note.mail?.subject })}</article>`;
    CortexMail.wire(body, note.content);
  } else {
    body.innerHTML = renderMarkdown(note.content || '', { note: note.id }) || '<div class="side-empty">Note vide.</div>';
    onWebImagesShown(body, () => openSide(note.id, { keep: true }));
    fixLocalRefs(body, note.id);
    fillEmbeds(body);
    fillQueries(body, note.id, { readOnly: true }); // its boxes are ticked in its own tab
  }
  body.querySelectorAll('input[type=checkbox]').forEach((c) => { c.disabled = true; }); // ticked in its own tab
  $('#sideView').classList.remove('hidden');
  body.scrollTop = top;
  store.set('side', { vault: state.vaultPath, id: note.id });
}
function closeSide() {
  sideState.seq++;
  sideState.id = null;
  $('#sideView').classList.add('hidden');
  $('#sideBody').innerHTML = '';
  store.set('side', null);
}
$('#sideClose').addEventListener('click', closeSide);
$('#sideSwap').addEventListener('click', async () => { // it becomes the note of the tab, the other one comes beside
  const side = sideState.id;
  const main = state.current?.id;
  if (!side) return;
  await openNote(side, { pin: true });
  if (state.current?.id !== side) return; // the one on the left could not be left
  if (main && main !== side) openSide(main); else closeSide();
});
$('#sideBody').addEventListener('click', (e) => {
  const beside = e.ctrlKey || e.metaKey; // Ctrl+click: the link opens here, beside
  const wl = e.target.closest('.wikilink, .embed-title');
  if (wl) {
    e.preventDefault();
    const id = state.byId.has(wl.dataset.target) ? wl.dataset.target : resolve(wl.dataset.target);
    if (!id) toast('Note introuvable : ' + wl.dataset.target); else if (beside) openSide(id); else openNote(id);
    return;
  }
  const local = e.target.closest('a[data-local-href]');
  if (local) {
    e.preventDefault();
    const href = decodeURIComponent(local.dataset.localHref.split('#')[0]);
    const id = IMG_EXT.test(href) ? null : resolve(href.replace(/^\.?\//, '')) || resolve(href.split('/').pop());
    if (!id) toast('Ce lien s\'ouvre depuis l\'onglet de la note'); else if (beside) openSide(id); else openNote(id);
    return;
  }
  const tag = e.target.closest('.tag');
  if (tag) searchFor('#' + tag.dataset.tag);
});
$('#sideGrip').addEventListener('mousedown', (e) => { // drag the edge: the width of the note beside
  e.preventDefault();
  const side = $('#sideView');
  const stage = side.parentElement;
  stage.classList.add('resizing');
  const move = (ev) => {
    const r = stage.getBoundingClientRect();
    side.style.setProperty('--side-w', Math.round(Math.min(Math.max(r.right - ev.clientX, 260), r.width * 0.7)) + 'px');
  };
  const up = () => {
    removeEventListener('mousemove', move);
    removeEventListener('mouseup', up);
    stage.classList.remove('resizing');
    store.set('sideW', side.style.getPropertyValue('--side-w'));
  };
  addEventListener('mousemove', move);
  addEventListener('mouseup', up);
});

// ---------------- views & modes ----------------
function showView(v) {
  if (v !== 'graph' && $('#layout').dataset.main === 'graph') pauseGraph();
  $('#noteView').classList.toggle('hidden', v !== 'note');
  $('#emptyView').classList.toggle('hidden', v !== 'empty');
  $('#graphView').classList.toggle('hidden', v !== 'graph');
  $('#voidView').classList.toggle('hidden', v !== 'void');
  $('#spendView').classList.toggle('hidden', v !== 'spend');
  $('#pendView').classList.toggle('hidden', v !== 'pending');
  $('#prefsView').classList.toggle('hidden', v !== 'prefs');
  $('#btnGraph').classList.toggle('active', v === 'graph');
  $('#layout').dataset.main = v; // frame.css hides the write / read switch outside a note
  syncScreen(v); // the button lit in the bar, the column on the left (public/app/screens.js)
  window.Dashboard?.shown(v === 'empty'); // the home page is the dashboard (public/dashboard.js)
}
function setMode(m) {
  state.mode = m;
  store.set('mode', m);
  const pdf = ['pdf', 'doc', 'mail', 'event', 'remote', 'drive'].includes(state.current?.data?.kind);
  $('#panes').className = 'panes mode-' + m + (pdf ? ' hidden' : '');
  $$('#modeSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  $('#modeSeg').classList.toggle('hidden', pdf); // a PDF, a document, a mail: nothing to switch
  $('#toolbar').classList.toggle('hidden', pdf || m === 'read');
  for (const s of ['#saveState', '#sbWords']) $(s).classList.toggle('hidden', pdf);
}
