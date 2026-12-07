/* « Près de l'horloge » de Réglages (section #prefsTray): the icon of Cortex in the notification area of Windows,
   the start with Windows and the shortcut of the quick capture (lib/tray.js, electron/main.js). Only in the
   application (window.cortexApp.tray): a browser, or a device of the server mode, shows nothing. The main process
   checks every change and answers the state as it is (the shortcut taken by another application, start with
   Windows not offered by the portable version). A classic script of public/index.html (see public/app/core.js). */
'use strict';
const trayApi = window.cortexApp?.tray || null;

function renderTrayPrefs(v) {
  if (!v || !$('#trayKeep')) return;
  $('#trayKeep').checked = v.keep;
  $('#trayKeep').disabled = !v.trayReady;
  $('#trayKeepHow').textContent = v.trayReady
    ? 'La fenêtre fermée, Cortex continue près de l\'horloge : tes rappels arrivent et la saisie rapide reste à portée. Clic droit sur l\'icône → Quitter Cortex pour le fermer.'
    : 'L\'icône près de l\'horloge n\'a pas pu être créée : fermer la fenêtre quitte Cortex.';
  $('#trayLogin').checked = v.login;
  $('#trayLogin').disabled = !v.loginOffered;
  $('#trayLoginHow').textContent = v.loginHow;
  $('#trayLoginHow').hidden = !v.loginHow;
  const sel = $('#trayShortcut');
  if (!sel.options.length) sel.innerHTML = v.choices.map((c) => `<option value="${esc(c.value)}">${esc(c.label)}</option>`).join('');
  sel.value = v.shortcut;
  $('#trayShortcutState').textContent = v.error || v.shortcutStatus;
  $('#trayShortcutState').classList.toggle('warn', Boolean(v.error || v.shortcutTaken));
}
if (trayApi) {
  onPrefsOpen('#prefsTray', async (section) => {
    section.innerHTML = `<h4 id="trayTitle">Près de l'horloge</h4>
      <div class="prefs-row"><label><input type="checkbox" id="trayKeep"> Garder Cortex près de l'horloge quand je ferme la fenêtre</label></div>
      <p class="prefs-help" id="trayKeepHow"></p>
      <div class="prefs-row"><label><input type="checkbox" id="trayLogin"> Lancer Cortex au démarrage de Windows (fenêtre cachée)</label></div>
      <p class="prefs-help" id="trayLoginHow"></p>
      <div class="prefs-row"><label for="trayShortcut">Saisie rapide depuis n'importe quelle application</label><select id="trayShortcut"></select></div>
      <p class="prefs-help" id="trayShortcutState" role="status"></p>
      <p class="prefs-help">La saisie rapide ajoute une tâche (« Appeler Paul demain ») ou une note rapide au journal du jour, sans ouvrir la fenêtre de Cortex.</p>`;
    const set = async (patch) => renderTrayPrefs(await trayApi.set(patch));
    $('#trayKeep').addEventListener('change', () => set({ keep: $('#trayKeep').checked }));
    $('#trayLogin').addEventListener('change', () => set({ login: $('#trayLogin').checked }));
    $('#trayShortcut').addEventListener('change', () => set({ shortcut: $('#trayShortcut').value }));
    renderTrayPrefs(await trayApi.state());
  });
}
