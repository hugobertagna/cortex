// public/print-docx.html. Fallback of « Exporter en PDF » when neither Word nor LibreOffice is installed: the
// document is shown read-only by the same editor as in Cortex, and printed (Electron: printToPDF by the main
// process, which reads __printReady; browser: ?print=1 opens the print dialog).
const q = new URLSearchParams(location.search);
const id = q.get('id') || '';
window.__printReady = false;
window.__printError = null;
try {
  const [, res] = await Promise.all([
    import('/vendor/docx-editor.js'),
    fetch('/api/office?id=' + encodeURIComponent(id), { cache: 'no-store' }),
  ]);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  const bytes = await res.arrayBuffer();
  document.getElementById('msg').remove();
  window.CortexDocx.mount(document.getElementById('host'), bytes, { readOnly: true, colorMode: 'light', title: id.split('/').pop() });
  await document.fonts.ready;
  await new Promise((r) => setTimeout(r, 1500)); // the pages are laid out after the first paint
  window.__printReady = true;
  if (q.get('print') === '1') window.print();
} catch (e) {
  window.__printError = String((e && e.message) || e);
  const m = document.getElementById('msg');
  if (m) m.textContent = 'Impossible de préparer le PDF : ' + window.__printError;
}
