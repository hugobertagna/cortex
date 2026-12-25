// Cortex sur téléphone : sous la note lue, les notes qui la citent (backlinks de GET /api/note) et « Copier le texte ».
'use strict';
const nmore = $('#nmore');
const CITED = 20; // montrées d'abord ; les autres au toucher
const plainLine = (s) => s.replace(/^\s*(?:[-*+>]\s+|#{1,6}\s+|\d+[.)]\s+)*(?:\[.\]\s+)?/, '').replace(/\[\[(?:[^\]|\n]*\|)?([^\]|\n]*)\]\]/g, '$1');
const citedRow = (b) => itemHtml({ ...b, title: b.title || b.id.split('/').pop() }, b.context.length ? esc(b.context.map(plainLine).join(' … ')) : '');

function noteMore(n, all = false) {
  if (!n) { nmore.innerHTML = ''; return; }
  const cited = n.backlinks || [];
  const left = all ? 0 : Math.max(0, cited.length - CITED);
  nmore.innerHTML = (cited.length ? `<h2 class="nhead">Cité par ${cited.length} note${cited.length > 1 ? 's' : ''}</h2><div class="nlist">${cited.slice(0, all ? cited.length : CITED).map(citedRow).join('')}</div>${left ? `<button type="button" class="c-b" data-allcited>Voir les ${left} autres</button> ` : ''}` : '')
    + (n.content?.trim() ? '<button type="button" class="c-b" data-copynote>Copier le texte</button>' : '');
}
nmore.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  const n = nstate.open;
  if (!b || !n) return;
  if (b.dataset.nid) { openNoteView(b.dataset.nid); return; }
  if ('allcited' in b.dataset) { noteMore(n, true); nmore.querySelectorAll('.nitem')[CITED]?.focus({ preventScroll: true }); return; }
  // le texte de la note, sans ses propriétés
  try {
    await navigator.clipboard.writeText(splitHead(lf(n.content))[1].trim());
    toast(n.truncated ? 'Début du texte copié : la suite est sur le PC.' : 'Texte copié', n.truncated ? 5000 : 2600);
  } catch { toast('Ton téléphone refuse la copie : garde le doigt sur le texte pour le sélectionner.', 5000); }
});
