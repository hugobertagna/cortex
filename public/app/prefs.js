/* « Réglages » (menu du dossier de notes → Réglages…, Ctrl+,) : the settings of this PC that belong to no
   other window. Each section of #prefsModal (index.html) belongs to one script, loaded before boot.js, which
   registers what draws it: onPrefsOpen('#prefsReminders', async (section) => { … }). A section shows once
   something has drawn it. */
'use strict';
const prefsSections = [];
function onPrefsOpen(sel, draw) { prefsSections.push({ sel, draw }); }
async function openPrefs() {
  $('#prefsModal').classList.remove('hidden');
  for (const { sel, draw } of prefsSections) {
    const el = $(sel);
    try { await draw(el); } catch (e) { el.innerHTML = `<p class="prefs-help">${esc(e.message)}</p>`; }
    el.hidden = !el.firstChild; // a section that drew nothing (not for this Cortex) stays hidden
  }
  $('#prefsEmpty').hidden = $$('#prefsBody .prefs-sec').some((s) => !s.hidden);
  $('#prefsModal [data-close]').focus();
}
