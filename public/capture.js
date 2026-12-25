/* La saisie rapide (public/capture.html), ouverte par le raccourci global ou l'icône près de l'horloge
   (electron/main.js, lib/tray.js) : la case unique de Cortex (public/add-box.js). La phrase dit ce que c'est
   (public/add-parse.js) : « Appeler Paul demain » une tâche, « coiffeur vendredi 15h30 » un rendez-vous, « DM de maths
   jeudi » un devoir, « courses 34 € » une dépense, « note : … » une ligne du journal du jour, un lien seul une page à lire
   plus tard ; un clic (ou Tab, puis les flèches) choisit un autre type. Chaque ajout passe par la route de la page
   (CortexAddParse.request). Une dépense ne part que par son bouton.
   Dans l'application dont la fenêtre montre le Cortex d'un serveur, tout est lu et écrit chez lui (bridge.about,
   bridge.save) : s'il ne répond pas, la phrase reste et rien n'est écrit sur ce PC à la place.
   Entrée ajoute et ferme, Échap ferme. Dans l'application, la fenêtre est cachée et rouverte (window.cortexCapture
   de electron/capture-preload.js) ; ouverte dans un navigateur, la page reste et dit ce qui a été ajouté. */
'use strict';
(function () {
  const A = window.CortexAddParse;
  const Added = window.CortexAdded;
  const T = window.CortexTasks;
  const bridge = window.cortexCapture || null;
  const $ = (s) => document.querySelector(s);
  const done = $('#capDone');
  const say = (text) => { done.textContent = text; };

  async function call(url, body) {
    const r = await fetch(url, body === undefined ? { headers: { 'X-Cortex': '1' } } : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify(body) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(out.error || 'Cortex ne répond pas (' + r.status + ').'), { maybe: out.maybe });
    return out;
  }
  // The id of a line, the same until it is added: sent again after a lost answer, the server does not write it twice
  // (lib/once.js, lib/spending.js). Forgotten after 12 hours: the same words may then be another line.
  const ids = new Map();
  function idOf(key) {
    const was = ids.get(key);
    if (was && Date.now() - was.at < 12 * 3600e3) return was.id;
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    ids.set(key, { id, at: Date.now() });
    return id;
  }
  // written on the server when the application's window is for it, else by the page's own route
  async function write(kind, value) {
    const { photo, marks, ...v } = value;
    const key = kind + ' ' + v.raw;
    const id = idOf(key);
    const asked = A.request(kind, v, id); // says at once what does not make sense (an end before its start)
    if (bridge) {
      const r = await bridge.save({ kind, value: v, id });
      if (!r.here) {
        if (!r.ok) throw Object.assign(new Error(r.error), { maybe: r.maybe });
        ids.delete(key);
        return r.out;
      }
    }
    const out = await call(asked.path, asked.body);
    ids.delete(key);
    return out;
  }
  // « Coiffeur ajouté à l'agenda, vendredi 25 décembre à 15:30 »
  function told(kind, v, r) {
    const day = (d) => Added.dayText(d).replace(/^(aujourd'hui|demain), .*/, '$1');
    if (kind === 'event') return `« ${r.title || v.title} » ajouté à l'agenda, ${day(v.date)} à ${v.time}`;
    if (kind === 'spend') return r.already ? `« ${v.title} » était déjà dans Mes Dépenses : rien n'est parti deux fois.` : `« ${v.title} » ajoutée à Mes Dépenses`;
    if (kind === 'note' || (kind === 'link' && !v.keep)) return `Note rapide ${r.again ? 'déjà ajoutée' : 'ajoutée'} au journal du jour (${r.time || 'maintenant'})`;
    if (kind === 'link') return `Page gardée dans Lire plus tard : « ${r.title} »`;
    const t = r.task;
    return `${r.again ? 'Déjà ajouté' : 'Ajouté'} dans ${t.noteTitle || t.note}${t.subject ? ' · ' + t.subject : ''}${t.due ? ' · ' + T.dueLabel(t.due).toLowerCase() : ''}`;
  }

  const box = window.CortexAdd.mount($('#capBox'), {
    id: 'capInput', always: true, hint: 'Entrée ajoute, Échap ferme',
    label: 'Ajouter une tâche, un rendez-vous, une dépense ou une note',
    placeholder: 'Écris comme tu parles : « coiffeur vendredi 15h30 »',
    submit: async (kind, value) => {
      say('');
      const message = told(kind, value, await write(kind, value));
      say(message);
      if (bridge) bridge.done(message);
    },
  });
  $('#capBox').addEventListener('input', () => { if (done.textContent) say(''); });

  // what the box must know (subjects, projects, calendars, Mes Dépenses), read again when the window opens
  const FRESH = 60e3;
  let readAt = 0;
  async function learn() {
    if (Date.now() - readAt < FRESH) return;
    readAt = Date.now();
    const asked = (async () => {
      const r = bridge ? await bridge.about() : { here: true };
      return r.here ? A.context(call) : r;
    })().catch(() => null); // no answer: a task and a note are always possible
    box.context(asked);
    const ctx = await asked;
    if (!ctx || ctx.canEvent === null) readAt = 0; // asked again the next time
  }

  function close() {
    if (!box.busy()) box.clear(); // being sent: the text stays until the answer
    if (bridge) bridge.close(); else window.close();
  }
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    close();
  });
  $('#capClose').addEventListener('click', close);
  // shown again by the shortcut: the field ready, its day named as it is today (the window stays open for days)
  if (bridge) {
    bridge.onOpen(() => {
      say('');
      if (!box.busy() && !box.failed()) box.refresh(); // why it was not added stays on screen
      box.focus();
      $('#capInput').select();
      learn();
    });
  }
  window.addEventListener('focus', () => { if (document.activeElement === document.body) box.focus(); });
  box.focus();
  learn();
})();
