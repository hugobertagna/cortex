// La trace des écoutes du mode vocal (public/voice-mode.js), pour comprendre pourquoi une phrase n'a pas été entendue : une
// ligne par écoute dans voice-trace.jsonl des données locales (0600). Qui écoutait, combien de temps, les événements reçus,
// le niveau le plus fort, et si des mots sont venus. Jamais un mot, jamais un son : tout ce qui n'est pas un nombre ou un
// nom des listes ci-dessous est jeté ici, quoi qu'envoie la page. Effacée après 7 jours, 400 lignes au plus.
'use strict';
const fs = require('fs');
const path = require('path');
const { privateDir, writePrivate } = require('./secrets');

const KEEP_MS = 7 * 24 * 3600 * 1000;
const MAX = 400;
const EARS = new Set(['apple', 'cortex', 'tel']); // tel : la reconnaissance d'un autre téléphone
// mots : compris ; vide : transcrit, rien de clair ; silence : personne ; rien : Apple a fini sans un mot ; attente : Apple n'a
// rien donné à temps ; debut : le début a manqué ; muet : le micro ne donne rien ; quitte : arrêtée par un geste ou l'écran
const GOT = new Set(['mots', 'vide', 'silence', 'rien', 'attente', 'refus', 'reseau', 'debut', 'muet', 'coupe', 'panne', 'quitte']);
const EVENTS = new Set(['start', 'audiostart', 'soundstart', 'speechstart', 'speechend', 'soundend', 'audioend', 'result', 'nomatch', 'end', 'touche', 'parle', 'rouvert', 'garde',
  'muted', 'unmuted', 'ctx:running', 'ctx:suspended', 'ctx:interrupted', // le téléphone coupe ou rend le micro, arrête ou relance le son
  ...['no-speech', 'aborted', 'audio-capture', 'network', 'not-allowed', 'service-not-allowed', 'language-not-supported', 'bad-grammar'].map((e) => 'error:' + e)]);

const READY = new Set(['live', 'ended']);
const CTX = new Set(['running', 'suspended', 'interrupted', 'closed']);

const num = (v, max) => (Number.isFinite(v) ? Math.min(Math.max(v, 0), max) : 0);
function clean(b, now) {
  if (!b || !EARS.has(b.ear) || !GOT.has(b.got)) return null;
  const events = (Array.isArray(b.events) ? b.events : []).slice(0, 24).filter((e) => Array.isArray(e) && EVENTS.has(e[0])).map((e) => [e[0], Math.round(num(e[1], 1e6))]);
  // le micro à la fin de l'écoute : rec est le niveau le plus fort relu dans l'enregistrement, quand max reste à zéro (sinon null)
  const mic = b.ear !== 'cortex' ? {} : {
    muted: b.muted === true, ready: READY.has(b.ready) ? b.ready : '', ctx: CTX.has(b.ctx) ? b.ctx : '', bytes: Math.round(num(b.bytes, 1e9)),
    rec: Number.isFinite(b.rec) ? Math.round(num(b.rec, 1) * 1e4) / 1e4 : null,
  };
  return {
    at: new Date(now).toISOString(), ear: b.ear, touch: b.touch === true, got: b.got, ms: Math.round(num(b.ms, 1e6)),
    max: Math.round(num(b.max, 1) * 1e4) / 1e4, ...mic, events, ios: /^\d{1,3}(\.\d{1,3}){0,2}$/.test(b.ios) ? b.ios : '', app: b.app === true,
  };
}

const fileOf = (dir) => path.join(dir, 'voice-trace.jsonl');
function read(dir, now) {
  let raw = '';
  try { raw = fs.readFileSync(fileOf(dir), 'utf8'); } catch { return { all: 0, rows: [] }; }
  const lines = raw.split('\n').filter(Boolean);
  const rows = lines.filter((l) => { try { const at = Date.parse(JSON.parse(l).at); return now - at < KEEP_MS && at <= now + 60000; } catch { return false; } });
  return { all: lines.length, rows };
}
function keep(dir, rows) {
  if (rows.length) writePrivate(fileOf(dir), rows.slice(-MAX).join('\n') + '\n'); else fs.rmSync(fileOf(dir), { force: true });
}
function add(dir, b, now = Date.now()) {
  const row = clean(b, now);
  if (!row) return false;
  privateDir(dir); // un Cortex tout neuf n'a pas encore ce dossier
  keep(dir, [...read(dir, now).rows, JSON.stringify(row)]);
  return true;
}
// au démarrage puis toutes les demi-heures (server.js) : effacée même si l'on ne parle plus à Cortex
function prune(dir, now = Date.now()) {
  const { all, rows } = read(dir, now);
  if (all !== rows.length) keep(dir, rows);
}

module.exports = { add, prune, clean, KEEP_MS, MAX };
