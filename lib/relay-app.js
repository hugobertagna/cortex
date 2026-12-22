// « Copies de ce PC » : ce que l'appli décide, sans Electron (electron/main.js fait, lib/relay-client.js envoie).
// Réglages gardés dans config.json de l'appli (clé relay) : { answered, origin, token (chiffré), onedrive, outlook }.
'use strict';

const ADDRESS = /^[^\s@/\\]+@[^\s@/\\]+\.[^\s@/\\]+$/;
const ONEDRIVE_EVERY = 15 * 60e3;
const OUTLOOK_EVERY = 2 * 60e3;
const FIRST = 60e3; // le premier passage : une minute après le démarrage de l'appli
// les tâches planifiées de l'ancienne méthode (scripts/*.ps1, par SSH) : retirées quand l'appli prend le relais
const TASKS = { onedrive: 'Cortex - OneDrive ecole', outlook: 'Cortex - Outlook du PC' };

const strings = (list) => [...new Set([].concat(list || []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))];
const addresses = (list) => strings(list).map((a) => a.toLowerCase()).filter((a) => ADDRESS.test(a));

function settingsOf(config) {
  const c = config && typeof config === 'object' ? config : {};
  return {
    answered: Boolean(c.answered),
    origin: typeof c.origin === 'string' && c.origin ? c.origin : null,
    token: typeof c.token === 'string' && c.token ? c.token : null,
    onedrive: strings(c.onedrive),
    outlook: addresses(c.outlook),
  };
}

/** Proposer la fenêtre : connecté au serveur, quelque chose à copier, et pas encore de réponse pour ce serveur. */
function shouldOffer({ settings, found, brainOn, signedIn }) {
  if (!brainOn || !signedIn) return false;
  if (settings.answered && settings.origin === brainOn) return false;
  return Boolean(found && ((found.onedrive || []).length || found.outlook));
}

/** Le jeton ne sert que pour le serveur qui l'a donné, et seulement s'il reste quelque chose à copier. */
function mayUse({ settings, brainOn }) {
  return Boolean(settings.token && brainOn && settings.origin === brainOn && (settings.onedrive.length || settings.outlook.length));
}

function dueNow({ last, now }) {
  if (now - (last.start || 0) < FIRST) return { onedrive: false, outlook: false };
  return { onedrive: now - (last.onedrive || 0) >= ONEDRIVE_EVERY, outlook: now - (last.outlook || 0) >= OUTLOOK_EVERY };
}

/** Ce que la fenêtre a coché, réduit à ce que le PC a vraiment (have : { onedrive: [{ org }], addresses }). */
function choiceOf(input, have) {
  const c = input && typeof input === 'object' ? input : {};
  const orgs = new Set((have.onedrive || []).map((o) => o.org));
  const boxes = new Set(addresses(have.addresses));
  return { onedrive: strings(c.onedrive).filter((o) => orgs.has(o)), outlook: addresses(c.outlook).filter((a) => boxes.has(a)), login: Boolean(c.login) };
}

const tasksToRemove = (choice) => [choice.onedrive.length ? TASKS.onedrive : null, choice.outlook.length ? TASKS.outlook : null].filter(Boolean);

/**
 * Un passage de chaque genre demandé et libre (busy : { genre: true pendant le sien }). Le verrou est pris avant toute
 * attente et rendu à la fin de ce genre-là, même si l'autre échoue. before(genres) prépare ; rien rendu : rien à faire.
 */
async function runKinds({ busy, kinds, before, run }) {
  const mine = kinds.filter((k) => !busy[k]);
  if (!mine.length) return;
  for (const k of mine) busy[k] = true;
  let ready = null;
  try { ready = await before(mine); } finally { if (!ready) for (const k of mine) busy[k] = false; }
  if (!ready) return;
  const ends = await Promise.allSettled(mine.map(async (k) => { try { await run(k, ready); } finally { busy[k] = false; } }));
  const bad = ends.find((e) => e.status === 'rejected');
  if (bad) throw bad.reason;
}

module.exports = { runKinds, settingsOf, shouldOffer, mayUse, dueNow, choiceOf, tasksToRemove, TASKS, ONEDRIVE_EVERY, OUTLOOK_EVERY, FIRST };
