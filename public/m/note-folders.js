// Cortex sur téléphone : les notes par dossier, un niveau à la fois (GET /api/notes?folder=, lib/note-folders.js).
// À la place de la liste de Notes ; chaque dossier ouvert est une couche du bouton Retour, qui remonte d'un niveau.
'use strict';
const ndir = $('#ndir');
const dirs = []; // les dossiers ouverts, du premier au dernier : { path, name, top (défilement) }
let dirAsk = 0;

function openDir(path, name) {
  if (dirs.length) dirs[dirs.length - 1].top = ndir.scrollTop;
  dirs.push({ path, name, top: 0 });
  const n = dirs.length;
  openLayer('dir' + n, () => closeDir(n));
  $('#ndirList').innerHTML = '<p class="dnote">Chargement…</p>';
  showList();
  $('#ndirName').focus({ preventScroll: true });
  drawDir();
}
function closeDir(n) {
  if (dirs.length < n) return;
  dirs.length = n - 1;
  dropLayer('dir' + n);
  if (dirs.length) $('#ndirList').innerHTML = '<p class="dnote">Chargement…</p>';
  showList();
  if (dirs.length) drawDir(); else $('#nfolders').focus({ preventScroll: true });
}
const manyNotes = (n) => `${n} note${n > 1 ? 's' : ''}`;
async function drawDir() {
  const at = dirs[dirs.length - 1];
  const seq = ++dirAsk;
  $('#ndirName').textContent = at.name;
  let r;
  try { r = await getJson('/api/notes?folder=' + encodeURIComponent(at.path)); } catch (e) {
    if (seq !== dirAsk || e.name === 'AbortError') return;
    $('#ndirList').innerHTML = e.status === 404 ? info('Dossier introuvable', 'Il a été renommé, déplacé ou vidé.') : info('Ce dossier ne se charge pas', said(e).message, ' <button type="button" data-dretry>Réessayer</button>');
    return;
  }
  if (seq !== dirAsk) return; // un autre dossier est demandé
  $('#ndirList').innerHTML = r.folders.map((f) => `<button type="button" class="goline" data-dir="${esc(f.path)}" data-name="${esc(f.name)}">${MI('folder')}<span class="grow">${esc(f.name)}<small>${manyNotes(f.count)}</small></span>${MI('right')}</button>`).join('')
    + r.notes.map((n) => itemHtml({ ...n, where: kindLabel(n.kind, n.id), when: dayTime(n.mtime) })).join('')
    + (r.more ? `<p class="dnote">Et ${manyNotes(r.more)} de plus : cherche-les par leur nom.</p>` : '')
    || '<p class="dnote">Aucune note pour l\'instant.</p>';
  ndir.scrollTop = at.top;
}
// ce qui défile est retenu : la note lue, Retour ramène au même endroit
ndir.addEventListener('scroll', () => { if (!ndir.hidden && dirs.length) dirs[dirs.length - 1].top = ndir.scrollTop; }, { passive: true });
$('#nfolders').addEventListener('click', () => openDir('', 'Dossiers'));
$('#ndirBack').addEventListener('click', () => closeDir(dirs.length));
$('#ndirList').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b?.dataset.nid) openNoteView(b.dataset.nid);
  else if (b && 'dir' in b.dataset) openDir(b.dataset.dir, b.dataset.name);
  else if (b && 'dretry' in b.dataset) drawDir();
});
