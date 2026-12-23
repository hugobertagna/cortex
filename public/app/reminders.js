/* Rappels (lib/reminders.js): an appointment that comes, the summary of the morning, the eve of a test, shown as
   notifications of this PC while Cortex is open (even minimized). The server says which ones are due (GET
   /api/reminders: the next 24 hours, read again every 5 minutes and when the home page changes); the page keeps one
   timer per reminder and shows each one once: before showing it, the page asks the server (POST /api/reminders/shown,
   ids kept 48 h in the local data of this folder of notes), which answers first: false when another page showed it
   (another tab, the application and a browser together, a page on another port); the page also keeps its own ids
   in memory (Cortex not answering: shown here rather than missed, never twice here). In the application (Electron)
   a notification needs no permission; in a browser, it is asked only by the button « Activer » of Réglages, never
   by itself. Refused or impossible: a discreet toast while the page is on screen. A click brings Cortex to the front and opens the home
   page, or the note of the homework, or the weekly review. Settings: section #prefsReminders of Réglages (settings.json of this PC). */
'use strict';
// The page of a server, in the window of the Cortex application of a PC: that application shows the reminders itself
// (lib/reminders-app.js) and says so in its user agent (electron/main.js); the page only sets them (?app=1).
const REM_APP = /\bCortexRappels\/1\b/.test(navigator.userAgent);
const REM_OLD_APP = !REM_APP && /\bElectron\//.test(navigator.userAgent);
// shown: the ids this page showed (or another page did, said by the server), never shown again by this page
const remState = { list: [], settings: null, remote: false, elsewhere: false, timers: [], poll: null, again: null, toasts: [], shown: new Set() };
const canNotify = () => typeof Notification === 'function' && Notification.permission === 'granted';

async function loadReminders() {
  let r;
  try { r = await api('/api/reminders'); } catch { return; } // Cortex is restarting: the next round reads them
  remState.list = Array.isArray(r.reminders) ? r.reminders : [];
  remState.settings = r.settings || null;
  remState.remote = Boolean(r.remote);
  scheduleReminders();
}
// the page or the agenda changed (SSE): read them again, once for a burst of changes
function refreshReminders() { clearTimeout(remState.again); remState.again = setTimeout(loadReminders, 1500); }

function scheduleReminders() {
  remState.timers.forEach(clearTimeout);
  remState.timers = [];
  for (const r of remState.list) {
    if (remState.shown.has(r.id)) continue;
    remState.timers.push(setTimeout(() => fireReminder(r), Math.max(0, Date.parse(r.at) - Date.now())));
  }
}
async function fireReminder(r) {
  // missed by more than 10 minutes (the PC was asleep), or the morning is over: not any more
  if (Date.now() > Date.parse(r.until) || remState.shown.has(r.id)) return;
  // nowhere to show it now (no notification, the page hidden): tried again when the page comes back on screen
  if (!canNotify() && document.visibilityState !== 'visible') return;
  remState.shown.add(r.id); // before the request: two rounds of this page never both show it
  let first = true;
  try { first = (await api('/api/reminders/shown', { method: 'POST', body: { id: r.id } })).first !== false; } catch { /* Cortex does not answer: shown here rather than missed */ }
  if (first) showReminder(r); // else another page of this PC showed it
}
// a notification of the system, else a toast while the page is on screen; false: shown nowhere
function showReminder(r) {
  if (canNotify()) {
    try {
      const n = new Notification(r.title, { body: r.body || '', tag: r.id, icon: '/icon-180.png' });
      n.onclick = (e) => { e.preventDefault?.(); n.close(); openReminder(r.target); };
      return true;
    } catch { /* no notification here: the toast */ }
  }
  if (document.visibilityState !== 'visible') return false;
  remState.toasts.push(r);
  if (remState.toasts.length === 1) remToast();
  return true;
}
// one toast after the other: two reminders due together (the morning and an appointment) are both read
function remToast() {
  const r = remState.toasts[0];
  if (!r) return;
  toast(r.title + (r.body ? ' · ' + r.body.replace(/\n/g, ' · ') : ''), 8000, { label: 'Voir', run: () => openReminder(r.target) });
  setTimeout(() => { remState.toasts.shift(); remToast(); }, 8500);
}
// a click: Cortex in front (restored if minimized), then what the reminder is about
function openReminder(target) {
  try { window.cortexApp?.showWindow?.(); } catch { /* a browser */ }
  window.focus();
  if (target?.note && state.byId.has(target.note)) openNote(target.note, { pin: true });
  else goHome();
  if (target?.weekly) openWeekly(target.weekly); // the weekly review of Sunday, over the home page
}
function startReminders() {
  loadReminders();
  clearInterval(remState.poll);
  remState.poll = setInterval(loadReminders, 5 * 60e3);
  // back on screen: what waited for the page is shown (if still in time), and the PC may have slept meanwhile
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadReminders(); });
}

// ---------- Réglages → Rappels ----------
const REM_BEFORE = [[0, 'aucun rappel'], [5, '5 min avant'], [10, '10 min avant'], [15, '15 min avant'], [30, '30 min avant'], [60, '1 h avant']];
function remPermText() {
  if (remState.elsewhere) return { text: 'Cette fenêtre est faite pour le Cortex de ton serveur : tes rappels viennent de lui et se règlent dans sa page.' };
  if (remState.remote && REM_APP) return { text: 'L\'application les affiche dans les notifications de Windows, même fenêtre fermée avec son icône près de l\'horloge, tant qu\'elle joint le serveur. Ces réglages valent pour chaque PC dont l\'application ouvre ce Cortex.' };
  if (remState.remote && REM_OLD_APP) return { text: 'Mets à jour l\'application Cortex de ce PC pour recevoir les rappels ici.' };
  if (remState.remote) return { text: 'Les rappels ne s\'affichent que sur le PC où Cortex tourne : un téléphone ne les reçoit pas.' };
  if (window.cortexApp) return { text: 'Les rappels s\'affichent dans les notifications de Windows, tant que Cortex tourne : fenêtre ouverte, réduite, ou fermée avec son icône près de l\'horloge.' };
  if (typeof Notification !== 'function') return { text: 'Ce navigateur n\'affiche pas de notifications : les rappels apparaissent en bas de la page quand elle est à l\'écran.' };
  if (Notification.permission === 'granted') return { text: 'Notifications autorisées dans ce navigateur, tant que la page de Cortex est ouverte.' };
  if (Notification.permission === 'denied') return { text: 'Ce navigateur bloque les notifications de Cortex : autorise-les dans les réglages du site (à gauche de l\'adresse). En attendant, les rappels apparaissent en bas de la page.' };
  return { text: 'Ce navigateur demande ton accord pour afficher les notifications ; sans lui, les rappels apparaissent en bas de la page.', allow: true };
}
onPrefsOpen('#prefsReminders', async (section) => {
  const r = await api('/api/reminders');
  remState.settings = r.settings; remState.remote = Boolean(r.remote); remState.elsewhere = Boolean(r.elsewhere);
  const locked = remState.elsewhere || (remState.remote && !REM_APP); // set elsewhere
  section.innerHTML = `<h4 id="remTitle">Rappels</h4>
    <p class="prefs-help">Cortex te prévient sans que tu ouvres l'accueil : un rendez-vous qui approche, ta journée chaque matin, la veille d'un contrôle, le bilan de ta semaine. Il ne fait que lire ton agenda et tes tâches ; ${remState.remote ? 'ils ne vont que du serveur à tes PC' : 'rien ne quitte ce PC'}.</p>
    <div class="prefs-row"><label><input type="checkbox" id="remOn"> Me prévenir</label></div>
    <div id="remOpts">
      <div class="prefs-row"><label>Rendez-vous de l'agenda <select id="remBefore">${REM_BEFORE.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
        <label title="Un contrôle écrit dans l'emploi du temps a toujours son rappel"><input type="checkbox" id="remLessons"> aussi pour chaque cours de l'emploi du temps</label></div>
      <div class="prefs-row"><label><input type="checkbox" id="remMorning"> Le résumé de ma journée, à</label><input type="time" id="remMorningAt" aria-label="Heure du résumé du matin"></div>
      <div class="prefs-row"><label><input type="checkbox" id="remEve"> La veille d'un contrôle, à</label><input type="time" id="remEveAt" aria-label="Heure du rappel de la veille d'un contrôle"></div>
      <div class="prefs-row"><label><input type="checkbox" id="remWeekly"> Le bilan de la semaine, le dimanche à</label><input type="time" id="remWeeklyAt" aria-label="Heure du rappel du bilan de la semaine"></div>
    </div>
    <div class="prefs-row"><button type="button" class="btn-ghost small" id="remTry">Essayer</button><button type="button" class="btn-ghost small hidden" id="remAllow">Activer</button></div>
    <p class="prefs-help" id="remPerm"></p>`;
  const fill = (s) => {
    $('#remOn').checked = s.on; $('#remBefore').value = String(s.before); $('#remLessons').checked = s.lessons;
    $('#remMorning').checked = s.morning; $('#remMorningAt').value = s.morningAt; $('#remEve').checked = s.eve; $('#remEveAt').value = s.eveAt;
    $('#remWeekly').checked = s.weekly; $('#remWeeklyAt').value = s.weeklyAt;
    const off = locked || !s.on;
    $('#remOn').disabled = locked;
    for (const el of $$('#remOpts input, #remOpts select')) el.disabled = off;
    if (!off) { $('#remLessons').disabled = !s.before; $('#remMorningAt').disabled = !s.morning; $('#remEveAt').disabled = !s.eve; $('#remWeeklyAt').disabled = !s.weekly; }
    const p = remPermText();
    $('#remPerm').textContent = p.text;
    $('#remAllow').classList.toggle('hidden', !p.allow);
    $('#remTry').classList.toggle('hidden', remState.remote || remState.elsewhere); // nothing shown by this page
  };
  fill(r.settings);
  const save = async () => {
    const want = {
      on: $('#remOn').checked, before: Number($('#remBefore').value), lessons: $('#remLessons').checked,
      morning: $('#remMorning').checked, morningAt: $('#remMorningAt').value || remState.settings.morningAt,
      eve: $('#remEve').checked, eveAt: $('#remEveAt').value || remState.settings.eveAt,
      weekly: $('#remWeekly').checked, weeklyAt: $('#remWeeklyAt').value || remState.settings.weeklyAt,
    };
    try {
      const out = await api('/api/reminders/settings' + (remState.remote ? '?app=1' : ''), { method: 'POST', body: want });
      remState.settings = out.settings;
      remState.list = remState.remote ? [] : out.reminders || []; // the application shows those of a server
      scheduleReminders();
      fill(out.settings);
    } catch (e) { toastError(e); fill(remState.settings); }
  };
  for (const el of $$('#prefsReminders input, #prefsReminders select')) el.addEventListener('change', save);
  $('#remTry').addEventListener('click', () => {
    if (canNotify()) showReminder({ id: 'cortex-essai', title: 'Cortex : essai de rappel', body: 'Tes rappels s\'afficheront comme ceci.', target: { home: true } });
    else toast('Essai de rappel : sans notification, il apparaît ici. ' + remPermText().text, 6000);
  });
  $('#remAllow').addEventListener('click', async () => {
    try { await Notification.requestPermission(); } catch { /* an old browser */ }
    fill(remState.settings);
    if (canNotify()) scheduleReminders();
  });
});
