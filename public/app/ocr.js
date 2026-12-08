/* Reconnaissance du texte (lib/ocr.js, lib/routes/ocr.js) : the section of Réglages (install the language data on a
   click, the pass in the background on or off, what it is reading, remove), the state line and the button
   « Reconnaître le texte (sur ce PC) » of a scanned PDF (renderPdfInfo of public/app/documents.js), and the view of a
   picture whose text was recognized (docHtml). Live state: the SSE event 'ocr' (onOcrEvent, called by boot.js).
   A classic script of public/index.html, loaded before boot.js (see public/app/core.js). */
'use strict';
const ocrState = { st: null, want: null }; // st: GET /api/ocr ; want: the file to read once the languages are installed

async function ocrStatus(fresh = false) {
  if (!ocrState.st || fresh) { try { ocrState.st = await api('/api/ocr'); } catch { /* the line waits for the next event */ } }
  return ocrState.st;
}
ocrStatus();

// ---------- a scanned PDF: the state line and its button ----------
// -> { status: html | '' (the usual line), button: label | null }
function ocrPdfInfo(note) {
  const st = ocrState.st;
  if (!note || note.kind !== 'pdf') return { status: '', button: null };
  const read = note.ocr?.pages || [];
  if (read.length) {
    const which = read.length === note.numPages ? 'texte reconnu sur ce PC' : `pages ${read.join(', ')} : texte reconnu sur ce PC`;
    return { status: `texte lisible par Claude · <span class="warn" title="Reconnu à partir des images du scan : un nom ou un chiffre peut être mal lu">${esc(which)}, peut contenir des erreurs</span>${note.ocr.limited ? ` <span class="warn">(les ${note.ocr.limited} premières pages scannées seulement)</span>` : ''}`, button: null };
  }
  if (note.ocr) return { status: note.textStatus === 'empty' ? '<span class="warn">PDF scanné : aucun texte reconnu</span>' : '', button: null };
  if (!note.blankPages) return { status: '', button: null };
  const cur = st?.current?.id === note.id ? st.current : null;
  if (cur) return { status: `<span class="warn">reconnaissance du texte${cur.total ? ` : page ${Math.min(cur.done + 1, cur.total)} sur ${cur.total}` : '…'}</span>`, button: null };
  const scan = note.textStatus === 'empty' ? 'PDF scanné' : `${note.blankPages} page${note.blankPages > 1 ? 's' : ''} scannée${note.blankPages > 1 ? 's' : ''}`;
  if (st?.installed && st.auto) return { status: `<span class="warn">${scan} : texte bientôt reconnu sur ce PC</span>`, button: 'Reconnaître maintenant' };
  return { status: `<span class="warn">${scan} : pas de texte</span>`, button: 'Reconnaître le texte (sur ce PC)' };
}

async function ocrRecognize(id) {
  const st = await ocrStatus(true);
  if (!st?.installed) {
    if (st?.remote) { toast('La reconnaissance du texte s\'installe sur le PC où Cortex tourne.', 4000); return; }
    ocrState.want = id; // read as soon as the languages are there
    await openPrefs();
    $('#prefsOcr').scrollIntoView({ block: 'nearest' });
    $('#ocrInstall')?.focus();
    return;
  }
  try {
    ocrState.st = await api('/api/ocr/recognize', { method: 'POST', body: { id } });
    toast('Reconnaissance du texte lancée, sur ce PC : quelques secondes par page.', 3500);
  } catch (e) { toastError(e); }
  if (state.current?.data?.id === id) renderPdfInfo(state.current.data);
}
$('#pdfOcr').addEventListener('click', () => { const n = state.current?.data; if (n) ocrRecognize(n.id); });

// ---------- a picture: itself, then its text ----------
function ocrImageHtml(note) {
  return `<figure class="ocr-figure"><img src="${esc(note.fileUrl || '/api/file?id=' + encodeURIComponent(note.id))}" alt="${esc(note.title)}"></figure>
    <div class="ocr-head">Texte reconnu sur ce PC · peut contenir des erreurs</div>
    <pre class="ocr-text">${esc(note.content || '')}</pre>`;
}

// ---------- live state ----------
function onOcrEvent(msg) {
  const { type, justInstalled, cancelled, error, ...st } = msg;
  ocrState.st = { ...(ocrState.st || {}), ...st };
  if (justInstalled) {
    toast('Reconnaissance du texte installée.', 3000);
    const want = ocrState.want;
    ocrState.want = null;
    if (want) ocrRecognize(want);
  } else if (cancelled) toast('Installation annulée : rien n\'a été gardé.', 3000);
  else if (error) toastError(new Error(error));
  const cur = state.current?.data;
  if (cur?.kind === 'pdf') renderPdfInfo(cur);
  if (!$('#prefsModal').classList.contains('hidden') && $('#ocrState')) renderOcrPrefs();
}

// ---------- Réglages → Reconnaissance du texte ----------
function ocrLine(st) {
  if (st.current) {
    const name = st.current.id.split('/').pop();
    return `Lecture de « ${esc(name)} »${st.current.total ? ` : page ${Math.min(st.current.done + 1, st.current.total)} sur ${st.current.total}` : '…'}${st.waiting ? ` · ${st.waiting} fichier${st.waiting > 1 ? 's' : ''} en attente` : ''}`;
  }
  if (st.waiting && st.auto) return `${st.waiting} fichier${st.waiting > 1 ? 's' : ''} en attente : un à la fois, en arrière-plan.`;
  if (!st.auto) return 'Lecture automatique arrêtée : seuls les PDF où tu cliques « Reconnaître le texte » sont lus.';
  return 'À jour' + (st.done ? ` : ${st.done} fichier${st.done > 1 ? 's' : ''} lu${st.done > 1 ? 's' : ''} depuis le démarrage.` : '.');
}
function renderOcrPrefs() {
  const st = ocrState.st;
  const box = $('#ocrState');
  if (!st || !box) return;
  const mb = String(st.source?.downloadMb ?? '').replace('.', ',');
  let html = '';
  if (st.remote) html = '<p>La reconnaissance du texte s\'installe et se règle sur le PC où Cortex tourne.</p>';
  else if (st.installing) {
    html = `<p>Téléchargement des données de langue… ${st.percent || 0} %</p>
      <div class="oo-progress" role="progressbar" aria-label="Téléchargement des données de langue" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${st.percent || 0}"><div style="width:${st.percent || 0}%"></div></div>
      <div class="prefs-row"><button type="button" class="btn-ghost small" data-ocr="cancel">Annuler</button></div>`;
  } else if (!st.installed) {
    html = `<p>Il faut d'abord les données de langue (français et anglais, ${mb} Mo), téléchargées une fois et vérifiées, depuis <a href="${esc(st.source?.page || '#')}" target="_blank" rel="noopener">tessdata_fast</a> (licence ${esc(st.source?.license || '')}).</p>
      ${st.error ? `<p class="warn">${esc(st.error)}</p>` : ''}
      <div class="prefs-row"><button type="button" class="btn-primary small" id="ocrInstall" data-ocr="install">Installer (${mb} Mo)</button></div>`;
  } else {
    html = `<div class="prefs-row"><label><input type="checkbox" id="ocrAuto"${st.auto ? ' checked' : ''}> Lire les nouveaux scans et images en arrière-plan</label></div>
      <p class="ocr-line" aria-live="polite">${ocrLine(st)}</p>
      ${st.skippedCloud ? `<p>${st.skippedCloud} fichier${st.skippedCloud > 1 ? 's' : ''} « en ligne uniquement » (OneDrive, Google Drive) laissé${st.skippedCloud > 1 ? 's' : ''} de côté : Cortex ne les télécharge pas. Ouvre un PDF et clique « Lire ce fichier », puis « Reconnaître le texte ».</p>` : ''}
      ${st.failed ? `<p class="warn">${st.failed} fichier${st.failed > 1 ? 's' : ''} illisible${st.failed > 1 ? 's' : ''} : réessayé${st.failed > 1 ? 's' : ''} au prochain démarrage.</p>` : ''}
      <p class="prefs-help">Au plus ${st.limits?.pdfPages} pages par PDF, et des images de ${st.limits?.imageMb} Mo au plus. Une image sans texte (une photo de vacances) ne rejoint pas le cerveau.</p>
      ${st.external ? '' : '<div class="prefs-row"><button type="button" class="btn-ghost small" data-ocr="remove">Retirer les données de langue</button></div>'}`;
  }
  box.innerHTML = html;
  $('#ocrAuto')?.addEventListener('change', async (e) => {
    try { ocrState.st = await api('/api/ocr/settings', { method: 'POST', body: { auto: e.target.checked } }); } catch (err) { toastError(err); }
    renderOcrPrefs();
  });
}
onPrefsOpen('#prefsOcr', async (section) => {
  section.innerHTML = `<h4>Reconnaissance du texte</h4>
    <p class="prefs-help">Cortex lit le texte des PDF scannés et des images (photo d'un tableau, polycopié, capture d'écran) du dossier de notes et des dossiers branchés, pour que la recherche et l'assistant les trouvent. Tout se fait sur ce PC : rien n'est envoyé. Le texte reconnu reste sur ce PC, hors du dossier de notes ; il peut contenir des erreurs.</p>
    <div id="ocrState"></div>`;
  await ocrStatus(true);
  renderOcrPrefs();
  section.onclick = async (e) => {
    const btn = e.target.closest('[data-ocr]');
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    const act = btn.dataset.ocr;
    try {
      if (act === 'remove' && !confirm('Retirer les données de langue ? Le texte déjà reconnu reste ; pour en reconnaître d\'autre, il faudra les télécharger à nouveau.')) { btn.disabled = false; return; }
      ocrState.st = await api('/api/ocr/' + act, { method: 'POST', body: {} });
      if (act === 'remove') toast('Données de langue retirées.', 2500);
    } catch (err) { toastError(err); btn.disabled = false; return; }
    if (act !== 'cancel') renderOcrPrefs();
  };
});
