/* La saisie rapide (public/capture.html), ouverte par le raccourci global ou l'icône près de l'horloge
   (electron/main.js, lib/tray.js). Deux modes, Tab pour passer de l'un à l'autre :
   - « Tâche » : la phrase est lue comme sur la barre de l'accueil (parseQuick de public/task-parse.js : « Appeler
     Paul demain », « DM de maths pour jeudi ») et ajoutée par la même route, POST /api/tasks { quick } ;
   - « Note rapide » : une ligne sous « ## Notes rapides » du journal du jour, POST /api/capture.
   Entrée ajoute et ferme, Échap ferme. Dans l'application, la fenêtre est cachée et rouverte (window.cortexCapture
   de electron/capture-preload.js) ; ouverte dans un navigateur, la page reste et dit ce qui a été ajouté. */
'use strict';
(function () {
  const T = window.CortexTasks;
  const bridge = window.cortexCapture || null;
  const $ = (s) => document.querySelector(s);
  const input = $('#capInput');
  const preview = $('#capPreview');
  const MODES = {
    task: { label: 'Nouvelle tâche', placeholder: 'Une tâche : « Appeler Paul demain », « DM de maths pour jeudi »…', button: '#capTask' },
    note: { label: 'Note rapide dans le journal du jour', placeholder: 'Une note rapide, ajoutée au journal du jour…', button: '#capNote' },
  };
  const KEY = 'cortexCaptureMode';
  let mode = 'task';
  let busy = false;
  try { if (localStorage.getItem(KEY) === 'note') mode = 'note'; } catch { /* private window */ }

  function say(text, kind = '') {
    preview.textContent = text;
    preview.className = kind;
  }
  // what will be added, read as the home bar reads it
  function describe() {
    const raw = input.value.trim();
    if (!raw) { say(mode === 'task' ? 'Tâche' : 'Note rapide · journal du jour'); return; }
    if (mode === 'note') { say('Note rapide · journal du jour'); return; }
    const q = T.parseQuick(raw, new Date());
    const what = q.kind === 'devoir' ? 'Devoir' + (q.subject ? ' de ' + q.subject : '') : 'Tâche';
    say([what, q.due ? T.dueLabel(q.due).toLowerCase() : 'sans date', q.important ? 'importante' : ''].filter(Boolean).join(' · '));
  }
  function setMode(m) {
    mode = m === 'note' ? 'note' : 'task';
    try { localStorage.setItem(KEY, mode); } catch { /* private window */ }
    for (const [k, v] of Object.entries(MODES)) $(v.button).setAttribute('aria-pressed', String(k === mode));
    $('#capLabel').textContent = MODES[mode].label;
    input.placeholder = MODES[mode].placeholder;
    document.body.dataset.mode = mode;
    describe(); // read aloud (role=status): the line starts with the mode
  }

  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify(body) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || 'Cortex ne répond pas (' + r.status + ').');
    return out;
  }
  async function save() {
    const raw = input.value.trim();
    if (!raw || busy) return;
    busy = true;
    input.setAttribute('aria-busy', 'true');
    let message;
    try {
      if (mode === 'task') {
        const { task } = await post('/api/tasks', { quick: raw });
        message = `Ajouté dans ${task.noteTitle || task.note}${task.subject ? ' · ' + task.subject : ''}${task.due ? ' · ' + T.dueLabel(task.due).toLowerCase() : ''}`;
      } else {
        const r = await post('/api/capture', { text: raw });
        message = `Note rapide ajoutée au journal du jour (${r.time || 'maintenant'})`;
      }
    } catch (e) {
      say(e.message || 'Impossible d\'ajouter.', 'err');
      busy = false;
      input.removeAttribute('aria-busy');
      input.focus();
      return;
    }
    busy = false;
    input.removeAttribute('aria-busy');
    input.value = '';
    say(message, 'ok');
    if (bridge) bridge.done(message);
  }
  function close() {
    input.value = '';
    describe();
    if (bridge) bridge.close(); else window.close();
  }

  $('#capForm').addEventListener('submit', (e) => { e.preventDefault(); save(); });
  input.addEventListener('input', describe);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) { e.preventDefault(); setMode(mode === 'task' ? 'note' : 'task'); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  for (const b of document.querySelectorAll('.cap-modes button')) b.addEventListener('click', () => { setMode(b.dataset.mode); input.focus(); });
  $('#capClose').addEventListener('click', close);
  // shown again by the shortcut: the field ready, the date of today read again (the window stays open for days)
  if (bridge) bridge.onOpen(() => { if (!busy) describe(); input.focus(); input.select(); });
  window.addEventListener('focus', () => input.focus());

  setMode(mode);
  input.focus();
})();
