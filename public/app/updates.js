/* Mises à jour de l'application (lib/updates.js, electron/main.js, electron/preload.js). Only in the application
   (window.cortexApp.updates): a browser, or a device of the server mode, has no such bridge and shows nothing.
   The main process decides everything and sends a ready view: the band above the notes (#updBar: « Cortex X.Y.Z
   est disponible », « Mettre à jour », the progress, « Redémarrer pour installer », « Plus tard », the release
   notes) and the line of Réglages → Mises à jour. What comes from GitHub is shown as text, never as HTML. */
'use strict';
const updApi = window.cortexApp?.updates || null;
const updState = { view: null, notes: false }; // notes: the release notes unfolded under the band

function renderUpdates(v) {
  if (!v) return;
  updState.view = v;
  const b = v.band;
  $('#updBar').classList.toggle('hidden', !b);
  if (b) {
    $('#updBar').dataset.kind = b.kind;
    $('#updIcon').innerHTML = icon('update');
    $('#updText').textContent = b.text;
    $('#updText').title = b.text;
    const acts = [...(b.notes ? [{ act: 'notes', label: updState.notes ? 'Masquer les nouveautés' : 'Nouveautés' }] : []), ...b.actions];
    $('#updActs').innerHTML = acts.map((a) => `<button type="button" class="${['download', 'install', 'open'].includes(a.act) ? 'upd-go' : 'link-btn small'}" data-upd="${esc(a.act)}">${esc(a.label)}</button>`).join('');
    $('#updNotes').textContent = b.notes || ''; // text: white-space keeps its lines
    $('#updNotes').classList.toggle('hidden', !(b.notes && updState.notes));
    $('#updProgress').classList.toggle('hidden', b.kind !== 'downloading');
    $('#updProgress i').style.width = (b.kind === 'downloading' ? b.progress : 0) + '%';
  }
  renderUpdPrefs();
}
$('#updActs').addEventListener('click', async (e) => {
  const act = e.target.closest('[data-upd]')?.dataset.upd;
  if (!act || !updApi) return;
  const v = updState.view;
  if (act === 'notes') { updState.notes = !updState.notes; renderUpdates(v); return; }
  if (act === 'open') { window.cortexApp.openExternal(v?.band?.url || v?.releases); return; }
  if (act === 'later') { updState.notes = false; renderUpdates(await updApi.later()); return; }
  if (act === 'download') { e.target.disabled = true; updApi.download(); return; } // the progress comes through onChange
  if (act === 'install') {
    // what waits is written first (a note, a Word document…); a document that could not be: nothing is installed now
    if (!await leaveCurrent()) { toast('Le document ouvert n\'est pas encore enregistré : Cortex redémarrera après.', 4000); return; }
    updApi.install();
  }
});

// ---------- Réglages → Mises à jour ----------
function renderUpdPrefs() {
  const v = updState.view;
  if (!v || !$('#updState')) return;
  $('#updVersion').textContent = `Cortex ${v.current} (${v.modeLabel})`;
  $('#updAuto').checked = v.enabled;
  $('#updAuto').disabled = v.mode === 'source';
  $('#updCheck').disabled = !v.canCheck;
  $('#updState').textContent = v.status;
  $('#updState').classList.toggle('warn', Boolean(v.error));
  $('#updHow').textContent = v.how;
  $('#updHow').hidden = !v.how;
}
if (updApi) {
  onPrefsOpen('#prefsUpdates', async (section) => {
    section.innerHTML = `<h4 id="updTitle">Mises à jour</h4>
      <div class="prefs-row">Version actuelle : <b id="updVersion"></b></div>
      <div class="prefs-row"><label><input type="checkbox" id="updAuto"> Chercher les mises à jour</label><button type="button" class="btn-ghost small" id="updCheck">Chercher maintenant</button></div>
      <p class="prefs-help" id="updState" role="status"></p>
      <p class="prefs-help" id="updHow"></p>
      <p class="prefs-help">Cortex ne demande qu'à GitHub, où il est publié, s'il existe une version plus récente, sans rien envoyer sur toi.</p>`;
    $('#updAuto').addEventListener('change', async () => renderUpdates(await updApi.setEnabled($('#updAuto').checked)));
    $('#updCheck').addEventListener('click', async () => {
      $('#updCheck').disabled = true;
      $('#updState').textContent = 'Recherche d\'une nouvelle version…';
      renderUpdates(await updApi.check());
    });
    renderUpdates(await updApi.state());
  });
}
// at the start of the page (boot.js): the state as it is, then each change the main process sends
function startUpdates() {
  if (!updApi) return;
  updApi.onChange(renderUpdates);
  updApi.state().then(renderUpdates, () => {});
}
