/* La saisie rapide (public/capture.html), ouverte par le raccourci global ou l'icône près de l'horloge
   (electron/main.js, lib/tray.js). Deux modes, Tab pour passer de l'un à l'autre :
   - « Tâche » : la phrase est lue comme sur la barre de l'accueil (parseQuick de public/task-parse.js : « Appeler
     Paul demain », « DM de maths pour jeudi ») et ajoutée par la même route, POST /api/tasks { quick } ;
   - « Note rapide » : une ligne sous « ## Notes rapides » du journal du jour, POST /api/capture ;
   - « Lire plus tard » : proposé (et choisi d'office) quand le texte n'est qu'un lien http(s) : la page est gardée
     dans « Lire plus tard/ » du dossier de notes, POST /api/read-later (lib/read-later.js).
   Dans l'application dont la fenêtre montre le Cortex d'un serveur, la ligne est écrite chez lui (bridge.save) : s'il ne
   répond pas, le texte reste et rien n'est écrit sur ce PC à la place.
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
    read: { label: 'Lire plus tard : la page de ce lien gardée dans tes notes', placeholder: 'Colle le lien d\'une page…', button: '#capRead' },
  };
  // a text that is only a link http(s): the page may be kept (« Lire plus tard »)
  const isLink = (s) => /^https?:\/\/[^\s<>"]+$/i.test(String(s).trim());
  let linkMode = 'read'; // the mode for a link: « Lire plus tard » until the user picks another one with Tab
  const KEY = 'cortexCaptureMode';
  let mode = 'task';
  let busy = false;
  try { if (localStorage.getItem(KEY) === 'note') mode = 'note'; } catch { /* private window */ }

  function say(text, kind = '') {
    preview.textContent = text;
    preview.className = kind;
  }
  // what will be added, read as the home bar reads it
  // the mode used now: a link proposes « Lire plus tard »
  const current = () => (isLink(input.value) ? linkMode : mode);
  function showMode() {
    const m = current();
    $('#capRead').hidden = !isLink(input.value);
    for (const [k, v] of Object.entries(MODES)) $(v.button).setAttribute('aria-pressed', String(k === m));
    $('#capLabel').textContent = MODES[m].label;
    document.body.dataset.mode = m;
  }
  function describe() {
    const raw = input.value.trim();
    if (!isLink(raw)) linkMode = 'read'; // a new link proposes it again
    showMode();
    const m = current();
    if (m === 'read') { say('Lire plus tard · page gardée dans tes notes'); return; }
    if (!raw) { say(m === 'task' ? 'Tâche' : 'Note rapide · journal du jour'); return; }
    if (m === 'note') { say('Note rapide · journal du jour'); return; }
    const q = T.parseQuick(raw, new Date());
    const what = q.kind === 'devoir' ? 'Devoir' + (q.subject ? ' de ' + q.subject : '') : 'Tâche';
    say([what, q.due ? T.dueLabel(q.due).toLowerCase() : 'sans date', q.important ? 'importante' : ''].filter(Boolean).join(' · '));
  }
  function setMode(m) {
    if (isLink(input.value)) linkMode = MODES[m] ? m : 'read'; // for this link only: the mode kept does not change
    else {
      mode = m === 'note' ? 'note' : 'task';
      try { localStorage.setItem(KEY, mode); } catch { /* private window */ }
      input.placeholder = MODES[mode].placeholder;
    }
    describe(); // read aloud (role=status): the line starts with the mode
  }
  // Tab: the next mode (« Lire plus tard » only for a link)
  const nextMode = () => {
    const order = isLink(input.value) ? ['read', 'task', 'note'] : ['task', 'note'];
    return order[(order.indexOf(current()) + 1) % order.length];
  };

  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify(body) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || 'Cortex ne répond pas (' + r.status + ').');
    return out;
  }
  // The id of a line, the same until it is added: sent again after a lost answer, the server does not write it twice
  // (lib/once.js). Forgotten after 12 hours: the same words may then be another line.
  const ids = new Map();
  function idOf(key) {
    const was = ids.get(key);
    if (was && Date.now() - was.at < 12 * 3600e3) return was.id;
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    ids.set(key, { id, at: Date.now() });
    return id;
  }
  // written on the server when the application's window is for it, else by the page's own route
  async function write(m, raw, url, body) {
    if (bridge) {
      const key = m + ' ' + raw;
      const r = await bridge.save({ mode: m, text: raw, id: idOf(key) });
      if (!r.here) {
        if (!r.ok) throw new Error(r.error);
        ids.delete(key);
        return r.out;
      }
    }
    return post(url, body);
  }
  async function save() {
    const raw = input.value.trim();
    if (!raw || busy) return;
    busy = true;
    input.setAttribute('aria-busy', 'true');
    input.readOnly = true; // what is typed meanwhile would be erased with the line
    let message;
    const m = current();
    say(m === 'read' ? 'Lecture de la page…' : 'Ajout…');
    try {
      if (m === 'read') {
        const r = await write(m, raw, '/api/read-later', { url: raw });
        message = `Page gardée dans Lire plus tard : « ${r.title} »`;
      } else if (m === 'task') {
        const { task, again } = await write(m, raw, '/api/tasks', { quick: raw });
        message = `${again ? 'Déjà ajouté' : 'Ajouté'} dans ${task.noteTitle || task.note}${task.subject ? ' · ' + task.subject : ''}${task.due ? ' · ' + T.dueLabel(task.due).toLowerCase() : ''}`;
      } else {
        const r = await write(m, raw, '/api/capture', { text: raw });
        message = `Note rapide ${r.again ? 'déjà ajoutée' : 'ajoutée'} au journal du jour (${r.time || 'maintenant'})`;
      }
    } catch (e) {
      say(e.message || 'Impossible d\'ajouter.', 'err');
      busy = false;
      input.readOnly = false;
      input.removeAttribute('aria-busy');
      input.focus();
      return;
    }
    busy = false;
    input.readOnly = false;
    input.removeAttribute('aria-busy');
    input.value = '';
    linkMode = 'read';
    showMode();
    say(message, 'ok');
    if (bridge) bridge.done(message);
  }
  function close() {
    if (!busy) { input.value = ''; describe(); } // being sent: the text stays until the answer
    if (bridge) bridge.close(); else window.close();
  }

  $('#capForm').addEventListener('submit', (e) => { e.preventDefault(); save(); });
  input.addEventListener('input', describe);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.repeat) { e.preventDefault(); return; } // held down: one line, one try
    if (busy && e.key === 'Tab') { e.preventDefault(); return; }
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) { e.preventDefault(); setMode(nextMode()); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  for (const b of document.querySelectorAll('.cap-modes button')) b.addEventListener('click', () => { if (!busy) setMode(b.dataset.mode); input.focus(); });
  $('#capClose').addEventListener('click', close);
  // shown again by the shortcut: the field ready, the date of today read again (the window stays open for days)
  if (bridge) bridge.onOpen(() => { if (!busy && !preview.classList.contains('err')) describe(); /* why it was not added stays on screen */ input.focus(); input.select(); });
  window.addEventListener('focus', () => input.focus());

  setMode(mode);
  input.focus();
})();
