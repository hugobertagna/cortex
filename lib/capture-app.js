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

const AddParse = require('../public/add-parse');

const MAX_LINE = 12e3; // one value of the window, in JSON
// how long an answer may take: the server reads the page of a link, or every agenda before writing in one
const WAIT = { task: 20e3, devoir: 20e3, note: 20e3, link: 45e3, event: 60e3, spend: 45e3 };
const SAY = {
  offline: 'Le serveur ne répond pas. Ton texte reste ici : réessaie.',
  signin: 'Ta connexion à Cortex a pris fin. Reconnecte-toi dans sa fenêtre, puis réessaie.',
  lost: 'Pas de réponse du serveur. Réessaie : rien ne sera ajouté deux fois.',
  lostOld: "Pas de réponse : c'est peut-être déjà ajouté. Regarde dans Cortex avant de réessayer.",
};
const no = (error) => ({ ok: false, error });
const refusal = (r) => (r.json && typeof r.json.error === 'string' && r.json.error.slice(0, 300)) || `Cortex a refusé (${r.status}).`;

/**
 * One line of the capture window: its kind and what is understood (public/add-parse.js makes the request, one of its own
 * routes only). -> { ok: true, out } (the server's answer) or { ok: false, error, maybe }
 */
async function sendCapture({ kind, value, id } = {}, ask) {
  let route = null;
  if (AddParse.KINDS.includes(kind) && value && typeof value === 'object' && ID.test(String(id)) && JSON.stringify(value).length <= MAX_LINE && !AddParse.missing(kind, value).length) {
    try { route = AddParse.request(kind, value, id); } catch { /* refused below */ }
  }
  if (!route) return no('Saisie refusée.');
  let hello;
  try { hello = await ask('/api/capture', undefined, 8e3); } catch { return no(SAY.offline); }
  if (hello.status === 401) return no(SAY.signin);
  if (hello.status >= 500 || (hello.status === 200 && !(hello.json && hello.json.id))) return no(SAY.offline); // a proxy, a hotel page
  if (hello.status !== 200 && hello.status !== 404) return no(refusal(hello));
  // an appointment has no id of ours: a lost answer is never said to be safe to send again. An expense always has one.
  const lost = no(kind === 'spend' || (kind !== 'event' && hello.json && hello.json.once) ? SAY.lost : SAY.lostOld);
  let r;
  try { r = await ask(route.path, route.body, WAIT[kind]); } catch { return lost; }
  if (r.status === 401) return no(SAY.signin);
  if (r.status >= 200 && r.status < 300 && r.json && r.json.ok) return { ok: true, out: r.json };
  if (r.status < 400 || r.status >= 500) return lost; // it may have been written before the answer broke
  return { ...no(refusal(r)), ...(Array.isArray(r.json?.maybe) ? { maybe: r.json.maybe } : {}) };
}

/** What the box must know, read on the server (CortexAddParse.context); nothing answered: what a task needs. */
const captureContext = (ask) => AddParse.context(async (p) => {
  const r = await ask(p, undefined, 15e3);
  if (r.status !== 200 || !r.json) throw new Error('Pas de réponse');
  return r.json;
});

module.exports = { sendCapture, captureContext, SAY };
