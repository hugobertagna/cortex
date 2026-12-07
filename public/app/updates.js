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
// an action of the band or of Réglages (btn: the button clicked, disabled while it runs)
async function updDo(act, btn) {
  if (!act || !updApi) return;
  const v = updState.view;
  if (act === 'notes') { updState.notes = !updState.notes; renderUpdates(v); return; }
  if (act === 'open') { window.cortexApp.openExternal(v?.latest?.url || v?.releases); return; }
  if (act === 'later') { updState.notes = false; renderUpdates(await updApi.later()); return; }
  if (btn) btn.disabled = true; // never twice
  if (act === 'download') {
    // the progress comes through onChange; refused (nothing newer after all, already downloading): the state as it is
    if (!await updApi.download()) renderUpdates(await updApi.state());
    return;
  }
  if (act === 'install') {
    // what waits is written first (a note, a Word document…); a document that could not be: nothing is installed now
    if (!await leaveCurrent()) {
      toast('Le document ouvert n\'a pas pu être enregistré : enregistre-le, puis clique à nouveau sur « Redémarrer pour installer ».', 6000);
      if (btn) btn.disabled = false;
      return;
    }
    if (!await updApi.install()) renderUpdates(await updApi.state());
  }
}
$('#updActs').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-upd]');
  if (btn && !btn.disabled) updDo(btn.dataset.upd, btn);
});

// ---------- Réglages → Mises à jour ----------
function renderUpdPrefs() {
  const v = updState.view;
  if (!v || !$('#updState')) return;
  $('#updVersion').textContent = `Cortex ${v.current} (${v.modeLabel})`;
  $('#updAuto').checked = v.enabled;
  $('#updAuto').disabled = v.mode === 'source';
  $('#updCheck').disabled = !v.canCheck;
  $('#updGo').hidden = !v.action; // the band's action, even when « Plus tard » hid it
  $('#updGo').textContent = v.action?.label || '';
  $('#updGo').dataset.upd = v.action?.act || '';
  $('#updGo').disabled = false;
  $('#updState').textContent = v.status;
  $('#updState').classList.toggle('warn', Boolean(v.error));
  $('#updHow').textContent = v.how;
  $('#updHow').hidden = !v.how;
}
if (updApi) {
  onPrefsOpen('#prefsUpdates', async (section) => {
    section.innerHTML = `<h4 id="updTitle">Mises à jour</h4>
      <div class="prefs-row">Version actuelle : <b id="updVersion"></b></div>
      <div class="prefs-row"><label><input type="checkbox" id="updAuto"> Chercher les mises à jour</label><button type="button" class="btn-ghost small" id="updCheck">Chercher maintenant</button><button type="button" class="upd-go" id="updGo" hidden></button></div>
      <p class="prefs-help" id="updState" role="status"></p>
      <p class="prefs-help" id="updHow"></p>
      <p class="prefs-help">Cortex ne demande qu'à GitHub, où il est publié, s'il existe une version plus récente, sans rien envoyer sur toi.</p>`;
    $('#updAuto').addEventListener('change', async () => renderUpdates(await updApi.setEnabled($('#updAuto').checked)));
    $('#updGo').addEventListener('click', (e) => updDo(e.currentTarget.dataset.upd, e.currentTarget));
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
