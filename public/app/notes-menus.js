/* Cortex page — les menus ⋯ de l'écran Notes : la colonne, la note ouverte, la barre d'écriture (docs/refonte/DESIGN.md,
   « Notes »). Les gestes d'une note restent des boutons cachés (#noteCmds) : chaque script montre ou cache le sien selon
   ce qui est ouvert, le menu ne propose que ceux qui valent, et le menu de l'application les appelle par leur id.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------- la colonne ----------
menuButton('#btnTreeMore', () => {
  const files = !$('#viewFiles').classList.contains('hidden');
  const here = state.scope === LOCAL ? '' : state.scope;
  openFrameMenu($('#btnTreeMore'), 'Dossiers et notes', [
    state.scope && { icon: 'left', label: 'Voir tous les dossiers', run: () => setScope('') },
    { icon: 'folder', label: 'Nouveau dossier', run: () => newFolder(here) },
    { icon: 'pen', label: 'Nouveau schéma', run: () => newDrawing(here) },
    { icon: 'search', label: 'Filtrer cette liste', sub: 'Ctrl+Alt+F', run: openFind },
    files && { icon: 'fold', label: 'Tout replier', run: foldTree },
    extraOn('map') && { icon: 'map', label: 'Carte du cerveau', sub: 'Ctrl+G', run: () => openGraph() },
    { icon: 'plug', label: 'Dossiers branchés', sub: 'OneDrive, disque, autre dossier', run: () => openVolumes() },
    { icon: 'trash', label: 'Corbeille', run: () => openTrash() },
  ].filter(Boolean));
});
menuButton('#vaultBtn', vaultMenu); // public/app/vaults.js

// ---------- la note, le PDF ou le document ouvert ----------
// le premier de ces boutons qui vaut pour ce qui est ouvert
function noteCmd(...sels) {
  const open = { pdf: !$('#pdfPane').classList.contains('hidden'), doc: !$('#docPane').classList.contains('hidden') };
  return sels.map((s) => $(s)).find((b) => !b.disabled && !b.classList.contains('hidden') && (!b.dataset.of || open[b.dataset.of]));
}
menuButton('#btnNoteMore', () => {
  const id = state.current?.id;
  if (!id) return;
  const cmd = (ic, label, ...sels) => { const b = noteCmd(...sels); return b && { icon: ic, label: label || b.textContent, run: () => b.click() }; };
  const own = !$('#title').readOnly; // un mail, un événement, un fichier Drive : rien à renommer
  openFrameMenu($('#btnNoteMore'), 'Cette note', [
    cmd('help', 'Interroge-moi', '#btnQuiz'),
    cmd('star', 'Demander à l\'assistant', '#pdfAsk', '#docAsk'),
    cmd('clock', 'Historique', '#btnHistory', '#pdfHistory', '#docHistory'),
    cmd('update', 'Exporter en PDF', '#btnPrint', '#docExport'),
    cmd('copy', 'Copier', '#btnCopy'),
    cmd('note', '', '#docOpen'),
    cmd('folder', 'Ouvrir le dossier du fichier', '#pdfReveal', '#docReveal'),
    { icon: 'side', label: 'Ouvrir à côté', run: () => openSide(id) },
    extraOn('map') && cmd('map', 'Voir sur la carte', '#btnBrain'),
    cmd('help', 'À propos de l\'éditeur', '#docEditAbout'),
    own && { icon: 'pen', label: 'Renommer', run: () => { $('#title').focus(); $('#title').select(); } },
    own && { icon: 'right', label: 'Déplacer', run: () => promptRename(id) },
    { ...cmd('trash', 'Supprimer', '#btnDelete'), danger: true },
  ].filter((i) => i?.run));
});

// ---------- la barre d'écriture : ce qui sert aux rapports de sécurité ----------
menuButton('#btnFmtMore', () => openFrameMenu($('#btnFmtMore'), 'Autres mises en forme', [
  ...[['critical', 'Crit'], ['high', 'High'], ['medium', 'Med'], ['low', 'Low']].map(([type, name]) => ({ icon: 'flag', label: 'Encadré ' + name, run: () => insertCallout(type) })),
  { icon: 'copy', label: 'Copier pour HackerOne', sub: 'YesWeHack, Intigriti : sans propriétés ni [[liens]]', run: copyForPlatform },
]));
