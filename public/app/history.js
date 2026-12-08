/* Cortex page — version history.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- version history ----------------
// bin: 'docx' | 'xlsx' | 'pptx' | 'pdf' for a Word, Excel or PowerPoint file or a PDF (versions of the file, no diff), null for a note
const histState = { id: null, versions: [], sel: null, mode: 'diff', content: '', bin: null, currentHash: null, view: null };
const fmtWhen = (ms) => {
  const d = new Date(ms);
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return "à l'instant";
  if (mins < 60) return `il y a ${mins} min`;
  const hm = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const day = (x) => new Date(x).toDateString();
  if (day(ms) === day(Date.now())) return `aujourd'hui ${hm}`;
  if (day(ms) === day(Date.now() - 864e5)) return `hier ${hm}`;
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) + ' ' + hm;
};
const HIST_WHY = { ai: 'modifiée par l\'IA', restore: 'avant restauration', capture: 'avant une note rapide', links: 'avant renommage d\'un lien', external: 'modifiée hors de Cortex', revision: 'avant une révision de fiches' };
// Word / Excel / PowerPoint / PDF: a version is a state of the file, labelled by what produced it
const HIST_WHY_FILE = { open: 'à l\'ouverture dans Cortex', edit: 'modifié dans Cortex', ai: 'modifié par Claude', external: 'modifié hors de Cortex', restore: 'restauré', export: 'exporté en PDF' };

// line diff (LCS); falls back to "too big" for very large notes
function lineDiff(a, b) {
  const A = a.split('\n'); const B = b.split('\n');
  let s = 0; while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0; while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const a2 = A.slice(s, A.length - e); const b2 = B.slice(s, B.length - e);
  if (a2.length * b2.length > 4e6) return null;
  const n = a2.length; const m = b2.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a2[i] === b2[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = A.slice(0, s).map((t) => ({ t, k: 'same' }));
  let i = 0; let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a2[i] === b2[j]) { out.push({ t: a2[i], k: 'same' }); i++; j++; }
    else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) { out.push({ t: b2[j], k: 'add' }); j++; }
    else { out.push({ t: a2[i], k: 'del' }); i++; }
  }
  return out.concat(A.slice(A.length - e).map((t) => ({ t, k: 'same' })));
}
function renderDiff(rows) {
  if (!rows) return '<div class="hist-empty">Note trop longue pour afficher les différences : regarde la version complète.</div>';
  if (!rows.some((r) => r.k !== 'same')) return '<div class="hist-empty">Identique à la version actuelle.</div>';
  const keep = new Set();
  rows.forEach((r, i) => { if (r.k !== 'same') for (let k = i - 3; k <= i + 3; k++) keep.add(k); });
  let html = ''; let skipped = 0;
  rows.forEach((r, i) => {
    if (!keep.has(i)) { skipped++; return; }
    if (skipped) { html += `<div class="ln gap">… ${skipped} ligne${skipped > 1 ? 's' : ''} identique${skipped > 1 ? 's' : ''}</div>`; skipped = 0; }
    html += `<div class="ln ${r.k}">${esc(r.t) || ' '}</div>`;
  });
  if (skipped) html += `<div class="ln gap">… ${skipped} ligne${skipped > 1 ? 's' : ''} identique${skipped > 1 ? 's' : ''}</div>`;
  return html;
}
async function openHistory() {
  const cur = state.current;
  if (!cur) return;
  const d = cur.data || {};
  const bin = d.kind === 'pdf' ? 'pdf' : d.kind === 'doc' && ['docx', 'xlsx', 'pptx', 'excalidraw'].includes(d.docType) ? d.docType : null;
  if (d.kind === 'doc' && !bin) return; // LibreOffice, text...: no versions kept
  if (cur.dirty) await save();
  if (bin === 'docx') await flushDocSave(); // the edits in the editor become the current version
  if (bin === 'excalidraw' && drawState.id === cur.id) await flushDrawSave(); // the same for a drawing
  const r = await api('/api/history?id=' + encodeURIComponent(cur.id)).catch(() => ({ versions: [] }));
  closeHistView();
  const versions = (r.versions || []).filter((v) => !bin || v.ext !== 'md');
  Object.assign(histState, { id: cur.id, versions, sel: null, content: '', bin, currentHash: r.currentHash || null });
  $('#histTitle').textContent = cur.id.split('/').pop();
  $('#histMode').classList.toggle('hidden', !!bin);
  $('#histPreview').classList.toggle('bin', !!bin);
  $('#histModal').classList.remove('hidden');
  renderHistList();
  // a file: its current state is in the list, so show the newest older one
  const first = bin ? versions.find((v) => !isCurrentVersion(v)) || versions[0] : versions[0];
  if (first) selectVersion(first.ts);
  else {
    const changes = {
      pdf: 'export, restauration ou modification hors de Cortex',
      docx: 'enregistrement (au plus une version toutes les 10 minutes pendant que tu écris), Claude, Word ou une restauration',
      xlsx: 'Claude, Excel ou une restauration',
      pptx: 'Claude, PowerPoint ou une restauration',
      excalidraw: 'enregistrement (au plus une version toutes les 10 minutes pendant que tu dessines), un autre PC ou une restauration',
    }[bin];
    $('#histPreview').innerHTML = bin
      ? `<div class="hist-empty">Pas encore d'ancienne version.<br>Cortex garde une copie de ce ${bin === 'pdf' ? 'PDF' : bin === 'excalidraw' ? 'schéma' : 'document'} dès qu'il l'ouvre, puis à chaque changement : ${changes}.</div>`
      : '<div class="hist-empty">Pas encore d\'ancienne version.<br>Cortex garde automatiquement la version précédente d\'une note quand tu la modifies (au plus une toutes les 10 minutes pendant que tu écris), quand l\'assistant la modifie ou quand elle change hors de Cortex.</div>';
    $('#histRestore').disabled = true;
    $('#histLegend').textContent = '';
  }
}
const isCurrentVersion = (v) => !!(histState.currentHash && v.hash === histState.currentHash);
function renderHistList() {
  const item = (v, why, extra = '') => `<button class="hist-item${v.ts === histState.sel ? ' active' : ''}" data-ts="${esc(v.ts)}">
    ${esc(fmtWhen(v.time || v.created))}${extra}<small>${why ? `<span class="why">${esc(why)}</span> · ` : ''}${fmtSize(v.size)}</small></button>`;
  let html;
  if (histState.bin) { // a file: every kept state of the file, the one on the disk marked
    html = histState.versions.length ? '<div class="hist-group">Versions</div>' : '';
    html += histState.versions.map((v) => item(v, HIST_WHY_FILE[v.reason], isCurrentVersion(v) ? '<span class="hist-cur">version actuelle</span>' : '')).join('');
  } else {
    html = '<div class="hist-group">Actuelle</div><button class="hist-item" disabled>Version actuelle<small>en cours d\'édition</small></button>';
    if (histState.versions.length) html += '<div class="hist-group">Versions précédentes</div>';
    html += histState.versions.map((v) => item(v, HIST_WHY[v.reason])).join('');
  }
  $('#histList').innerHTML = html;
}
async function selectVersion(ts) {
  histState.sel = ts;
  renderHistList();
  if (histState.bin) return showFileVersion(ts);
  $('#histRestore').disabled = false;
  try { histState.content = (await api(`/api/history/version?id=${encodeURIComponent(histState.id)}&ts=${encodeURIComponent(ts)}`)).content; }
  catch (e) { $('#histPreview').innerHTML = `<div class="hist-empty">${esc(e.message)}</div>`; return; }
  renderHistPreview();
}
// a version of a Word document (the editor, read-only), of a PDF (the PDF viewer),
// of an Excel / PowerPoint file (its preview, converted on this PC)
async function showFileVersion(ts) {
  const v = histState.versions.find((x) => x.ts === ts);
  const current = v && isCurrentVersion(v);
  $('#histRestore').disabled = !!current;
  $('#histLegend').textContent = current ? 'C\'est la version actuelle du fichier' : 'Aperçu de cette version (lecture seule)';
  closeHistView();
  const url = `/api/history/file?id=${encodeURIComponent(histState.id)}&ts=${encodeURIComponent(ts)}`;
  const box = $('#histPreview');
  if (histState.bin === 'pdf') { box.innerHTML = `<iframe class="hist-file" title="Version du PDF" src="${esc(url)}#view=FitH"></iframe>`; return; }
  if (PREVIEW_TYPES.includes(histState.bin)) return showPreviewVersion(ts, current);
  if (histState.bin === 'excalidraw') return showDrawingVersion(ts, url);
  box.innerHTML = '<div class="hist-empty">Chargement de la version…</div>';
  try {
    const [lib, res] = await Promise.all([loadDocxEditor(), fetch(url, { cache: 'no-store' })]);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const bytes = await res.arrayBuffer();
    if (histState.sel !== ts || $('#histModal').classList.contains('hidden')) return; // another version was chosen meanwhile
    closeHistView();
    box.innerHTML = '<div class="hist-file"></div>';
    histState.view = lib.mount(box.firstChild, bytes, { readOnly: true, title: histState.id.split('/').pop(), colorMode: DOCX_THEME });
  } catch (e) { if (histState.sel === ts) box.innerHTML = `<div class="hist-empty">${esc(e.message)}</div>`; }
}
// the PDF is made first (a 501 or a 409 is JSON), then shown from the server's cache; restoring works without it
async function showPreviewVersion(ts, current) {
  const box = $('#histPreview');
  box.innerHTML = '<div class="hist-empty">Préparation de l\'aperçu de cette version… (quelques secondes)</div>';
  const url = previewUrl(histState.id, 'ts=' + encodeURIComponent(ts));
  let res = null;
  let data = {};
  try {
    res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) data = await res.json().catch(() => ({}));
  } catch (e) { data = { error: e.message }; }
  const stale = histState.sel !== ts || $('#histModal').classList.contains('hidden'); // another version was chosen meanwhile
  if (res?.ok) res.body?.cancel().catch(() => {});
  if (stale) return;
  if (res?.ok) { box.innerHTML = `<iframe class="hist-file" title="Version du document" src="${esc(url)}#view=FitH"></iframe>`; return; }
  const why = data.error || (res ? res.statusText : '') || 'erreur inconnue';
  box.innerHTML = `<div class="hist-empty">Pas d'aperçu pour cette version.<br>${esc(why)}${current ? '' : '<br>Tu peux quand même la restaurer.'}</div>`;
}
// a version of a drawing: its picture, made and cleaned as in a note (public/app/drawing.js)
async function showDrawingVersion(ts, url) {
  const box = $('#histPreview');
  box.innerHTML = '<div class="hist-empty">Chargement de la version…</div>';
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const scene = JSON.parse(await res.text());
    const lib = await loadDrawEditor();
    const svg = cleanSvg(await lib.toSvg(scene, { theme: drawTheme() }));
    if (histState.sel !== ts || $('#histModal').classList.contains('hidden')) return; // another version was chosen meanwhile
    box.innerHTML = `<div class="hist-file draw-version">${svg || '<div class="hist-empty">Schéma vide</div>'}</div>`;
  } catch (e) { if (histState.sel === ts) box.innerHTML = `<div class="hist-empty">${esc(e.message)}</div>`; }
}
function closeHistView() {
  if (!histState.view) return;
  try { histState.view.destroy(); } catch { /* already gone */ }
  histState.view = null;
}
function closeHistory() {
  $('#histModal').classList.add('hidden');
  closeHistView();
}
function renderHistPreview() {
  $$('#histMode [data-hm]').forEach((b) => b.classList.toggle('active', b.dataset.hm === histState.mode));
  if (histState.mode === 'full') {
    $('#histLegend').textContent = 'Contenu de cette version';
    $('#histPreview').innerHTML = `<div class="ln">${esc(histState.content)}</div>`;
  } else {
    $('#histLegend').innerHTML = 'Comparé à maintenant : <span class="del">− retiré depuis</span> · <span class="add">+ ajouté depuis</span>';
    $('#histPreview').innerHTML = renderDiff(lineDiff(histState.content, $('#editor').value));
  }
}
$('#histList').addEventListener('click', (e) => { const b = e.target.closest('[data-ts]'); if (b) selectVersion(b.dataset.ts); });
$('#histMode').addEventListener('click', (e) => { const b = e.target.closest('[data-hm]'); if (b) { histState.mode = b.dataset.hm; renderHistPreview(); } });
$('#histRestore').addEventListener('click', async () => {
  if (!histState.sel || histState.id !== state.current?.id) return;
  if (histState.bin === 'excalidraw' && drawState.id === histState.id) { // the same for a drawing
    await flushDrawSave();
    if (drawState.dirty) { toast('Restauration annulée : le schéma n\'a pas pu être enregistré' + (drawState.lastError ? ' (' + drawState.lastError + ')' : ''), 4000); return; }
    drawState.dirty = false;
  }
  if (histState.bin === 'docx' && docState.id === histState.id) { // the state being replaced is kept with its last edits
    await flushDocSave();
    if (docState.dirty || docState.conflict) { toast('Restauration annulée : le document n\'a pas pu être enregistré' + (docState.lastError ? ' (' + docState.lastError + ')' : ''), 4000); return; }
  }
  try { await api('/api/history/restore', { method: 'POST', body: { id: histState.id, ts: histState.sel } }); }
  catch (e) { toast('Restauration impossible : ' + e.message, 4000); return; }
  closeHistory();
  await openNote(histState.id, { push: false });
  toast('Version restaurée (la version remplacée reste dans l\'historique)', 3200);
});
$('#histModal').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeHistory(); });
$('#histModal').addEventListener('click', (e) => { if (e.target.id === 'histModal' || e.target.closest('[data-close]')) closeHistory(); });
$('#btnHistory').addEventListener('click', openHistory);
$('#docHistory').addEventListener('click', openHistory);
$('#pdfHistory').addEventListener('click', openHistory);
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'h' && state.current) { e.preventDefault(); openHistory(); }
});
