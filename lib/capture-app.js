// The quick capture (public/capture.html) when the window of the application is for the Cortex of a server: the line is
// written there, with the session of the window, so that its home page shows it at once; written on this PC it would only
// arrive with OneDrive, minutes later, and could end in a conflict copy. Decided here without Electron
// (test/test_capture_app.js); electron/main.js gives ask(path, body, ms) -> { status, json } (throws: no answer).
//   - the server is asked first (GET /api/capture): out of reach or signed out, nothing was sent;
//   - then one write, with the id of the line (lib/once.js): sent again after a lost answer, it is not written twice. An
//     older server does not know the id (no `once` in its answer): the user is told to look before trying again;
//   - never written on this PC instead: the text stays in the window, which says why.
'use strict';
const { ID } = require('./once');

const ROUTES = {
  task: { path: '/api/tasks', body: (text) => ({ quick: text }), ms: 20e3 },
  note: { path: '/api/capture', body: (text) => ({ text }), ms: 20e3 },
  read: { path: '/api/read-later', body: (text) => ({ url: text }), ms: 45e3 }, // the server fetches the page meanwhile
};
const MAX_TEXT = 4000; // the field of the window
const SAY = {
  offline: 'Le serveur ne répond pas. Ton texte reste ici : réessaie avec Entrée.',
  signin: 'Ta connexion à Cortex a pris fin. Reconnecte-toi dans sa fenêtre, puis réessaie avec Entrée.',
  lost: 'Pas de réponse du serveur. Réessaie avec Entrée : rien ne sera ajouté deux fois.',
  lostOld: "Pas de réponse : c'est peut-être déjà ajouté. Regarde dans Cortex avant de réessayer.",
};
const no = (error) => ({ ok: false, error });
const refusal = (r) => (r.json && typeof r.json.error === 'string' && r.json.error.slice(0, 300)) || `Cortex a refusé (${r.status}).`;

/** One line of the capture window. -> { ok: true, out } (the server's answer) or { ok: false, error } */
async function sendCapture({ mode, text, id } = {}, ask) {
  const route = Object.prototype.hasOwnProperty.call(ROUTES, mode) ? ROUTES[mode] : null;
  if (!route || typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT || !ID.test(String(id))) return no('Saisie refusée.');
  let hello;
  try { hello = await ask('/api/capture', undefined, 8e3); } catch { return no(SAY.offline); }
  if (hello.status === 401) return no(SAY.signin);
  if (hello.status >= 500 || (hello.status === 200 && !(hello.json && hello.json.id))) return no(SAY.offline); // a proxy, a hotel page
  if (hello.status !== 200 && hello.status !== 404) return no(refusal(hello));
  const lost = no(hello.json && hello.json.once ? SAY.lost : SAY.lostOld);
  let r;
  try { r = await ask(route.path, { ...route.body(text), once: id }, route.ms); } catch { return lost; }
  if (r.status === 401) return no(SAY.signin);
  if (r.status >= 200 && r.status < 300 && r.json && r.json.ok) return { ok: true, out: r.json };
  if (r.status < 400 || r.status >= 500) return lost; // it may have been written before the answer broke
  return no(refusal(r));
}

module.exports = { sendCapture, SAY };
