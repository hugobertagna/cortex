// Cortex sur téléphone : les notes par dossier, un niveau à la fois (GET /api/notes?folder=, lib/note-folders.js), les
// projets (GET /api/projects) et les pages à lire (GET /api/read-later). Rien ne s'écrit d'ici : on touche, la note s'ouvre.
// À la place de la liste de Notes ; chaque dossier ouvert est une couche du bouton Retour, qui remonte d'un niveau.
'use strict';
const ndir = $('#ndir');
const dirs = []; // les dossiers ouverts, du premier au dernier : { path, name, kind, from, top (défilement) }
let dirAsk = 0;

function openDir(path, name, kind = 'dir', from = null) {
  if (dirs.length) dirs[dirs.length - 1].top = ndir.scrollTop;
  dirs.push({ path, name, kind, from, top: 0 });
  const n = dirs.length;
  openLayer('dir' + n, () => closeDir(n));
  $('#ndirList').innerHTML = '<p class="dnote">Chargement…</p>';
  showList();
  $('#ndirName').focus({ preventScroll: true });
  drawDir();
}
function closeDir(n) {
  if (dirs.length < n) return;
  const { from } = dirs[0];
  dirs.length = n - 1;
  dropLayer('dir' + n);
  if (dirs.length) $('#ndirList').innerHTML = '<p class="dnote">Chargement…</p>';
  showList();
  if (dirs.length) drawDir(); else from?.focus({ preventScroll: true });
}
const dayWord = (d) => (d ? T.dueLabel(d).toLowerCase() : '');
const lateWord = (d, text) => `<span${d < T.ymd(new Date()) ? ' class="late"' : ''}>${esc(text)}</span>`;
function projectRow(p) {
  const next = p.next ? `Ensuite : ${esc(p.next.text)}${p.next.due ? ', ' + lateWord(p.next.due, dayWord(p.next.due)) : ''}` : p.total ? 'Toutes les tâches sont faites' : 'Pas encore de tâche';
  const far = [p.total ? `${p.done} sur ${p.total}` : '', p.due ? lateWord(p.due, 'pour ' + dayWord(p.due)) : ''].filter(Boolean).join(' · ');
  return `<button type="button" class="nitem nproj" data-nid="${esc(p.note)}"><b>${esc(p.name)}</b>${far ? `<small>${far}</small>` : ''}<span>${next}</span></button>`;
}
// ce qu'une page demande, et ce qu'elle en montre ('' : rien)
const LISTS = {
  dir: ['Aucune note pour l\'instant.', (at) => '/api/notes?folder=' + encodeURIComponent(at.path), folderHtml],
  projects: ['Pas encore de projet : crée-en un sur le PC, ou une note dans le dossier « Projets ».', () => '/api/projects', (r) => r.projects.filter((p) => !p.archived).map(projectRow).join('')],
  reads: ['Rien à lire : colle un lien dans la case de Notes, Cortex garde la page.', () => '/api/read-later', (r) => r.pages.map((p) => itemHtml({ ...p, where: p.site, when: p.saved ? dayWord(p.saved) : '' })).join('')],
};
const manyNotes = (n) => `${n} note${n > 1 ? 's' : ''}`;
async function drawDir() {
  const at = dirs[dirs.length - 1];
  const seq = ++dirAsk;
  $('#ndirName').textContent = at.name;
  let r;
  const [none, url, html] = LISTS[at.kind];
  try { r = await getJson(url(at)); } catch (e) {
    if (seq !== dirAsk || e.name === 'AbortError') return;
    $('#ndirList').innerHTML = e.status === 404 ? info('Dossier introuvable', 'Il a été renommé, déplacé ou vidé.') : info('Cette liste ne se charge pas', said(e).message, ' <button type="button" data-dretry>Réessayer</button>');
    return;
  }
  if (seq !== dirAsk) return; // un autre dossier est demandé
  $('#ndirList').innerHTML = html(r) || `<p class="dnote">${none}</p>`;
  ndir.scrollTop = at.top;
}
function folderHtml(r) {
  return r.folders.map((f) => `<button type="button" class="goline" data-dir="${esc(f.path)}" data-name="${esc(f.name)}">${MI('folder')}<span class="grow">${esc(f.name)}<small>${manyNotes(f.count)}</small></span>${MI('right')}</button>`).join('')
    + r.notes.map((n) => itemHtml({ ...n, where: kindLabel(n.kind, n.id), when: dayTime(n.mtime) })).join('')
    + (r.more ? `<p class="dnote">Et ${manyNotes(r.more)} de plus : cherche-les par leur nom.</p>` : '');
}
// ce qui défile est retenu : la note lue, Retour ramène au même endroit
ndir.addEventListener('scroll', () => { if (!ndir.hidden && dirs.length) dirs[dirs.length - 1].top = ndir.scrollTop; }, { passive: true });
for (const [id, name, kind] of [['nfolders', 'Dossiers', 'dir'], ['nprojects', 'Projets', 'projects'], ['nreads', 'À lire', 'reads']]) $('#' + id).addEventListener('click', (e) => openDir('', name, kind, e.currentTarget));
$('#ndirBack').addEventListener('click', () => closeDir(dirs.length));
$('#ndirList').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b?.dataset.nid) openNoteView(b.dataset.nid);
  else if (b && 'dir' in b.dataset) openDir(b.dataset.dir, b.dataset.name);
  else if (b && 'dretry' in b.dataset) drawDir();
});
