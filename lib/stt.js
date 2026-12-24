// L'oreille de Cortex : la reconnaissance de la parole Whisper (faster-whisper, libre, hors ligne) qui tourne à côté
// de Cortex sur le serveur (service cortex-ears, scripts/vm/stt_server.py), en HTTP sur la boucle locale seulement.
// Le mode vocal du téléphone lui envoie ce que tu as dit (le son enregistré) et reçoit le texte. Absente : la page
// garde la reconnaissance du téléphone (Web Speech). Rien ne part sur internet.
'use strict';
const http = require('http');

const MAX_AUDIO = 8 * 1024 * 1024; // ~ plusieurs minutes d'opus : bien au-delà d'une question
const BASE = new URL(process.env.CORTEX_STT_URL || 'http://127.0.0.1:5051');
// la boucle locale seulement : une adresse réglée ailleurs est ignorée (ta voix ne sort pas du serveur)
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const usable = BASE.protocol === 'http:' && LOCAL.has(BASE.hostname);

function request(path, { method = 'GET', body = null, timeout = 60000, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({
      host: BASE.hostname.replace(/^\[|\]$/g, ''), port: BASE.port || 80, path, method, agent: false, timeout,
      headers: { ...headers, ...(body ? { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length } : {}) },
    }, (res) => {
      const parts = [];
      let size = 0;
      res.on('data', (d) => { size += d.length; if (size > 1024 * 1024) r.destroy(new Error('trop long')); else parts.push(d); });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { json = null; }
        resolve({ status: res.statusCode, json });
      });
    });
    r.on('timeout', () => r.destroy(new Error("L'oreille de Cortex ne répond pas.")));
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

let known = { at: 0, ok: false };
async function available() {
  if (!usable) return false;
  if (Date.now() - known.at < 30000) return known.ok;
  let ok = false;
  try { ok = (await request('/health', { timeout: 1500 })).status === 200; } catch { ok = false; }
  known = { at: Date.now(), ok };
  return ok;
}

// les noms que Cortex connaît (matières, personnes, lieux : knownWords de lib/assist.js) aident Whisper à les écrire ;
// ils ne vont qu'à lui, sur la boucle locale
const MAX_WORDS = 500; // caractères : au-delà, Whisper n'en lit que la fin
const wordsHeader = (words) => {
  let s = '';
  for (const w of words || []) { if (s.length + w.length + 2 > MAX_WORDS) break; s += (s ? ', ' : '') + w; }
  return s ? { 'X-Cortex-Words': Buffer.from(s, 'utf8').toString('base64') } : {};
};

// le son (Buffer) → le texte entendu ('' : rien de clair)
async function transcribe(audio, { words = [] } = {}) {
  if (!Buffer.isBuffer(audio) || !audio.length) throw Object.assign(new Error('Aucun son reçu.'), { status: 400 });
  if (audio.length > MAX_AUDIO) throw Object.assign(new Error('Enregistrement trop long.'), { status: 413 });
  if (!(await available())) throw Object.assign(new Error("La reconnaissance de la parole n'est pas installée sur ce serveur."), { status: 503 });
  let r;
  try { r = await request('/transcribe', { method: 'POST', body: audio, headers: wordsHeader(words) }); } catch (e) {
    known = { at: 0, ok: false };
    throw Object.assign(new Error(e.message || "L'oreille de Cortex ne répond pas."), { status: 503 });
  }
  if (r.status !== 200 || typeof r.json?.text !== 'string') throw Object.assign(new Error("Je n'ai pas pu lire l'enregistrement."), { status: r.status === 400 ? 400 : 502 });
  return r.json.text.trim().slice(0, 4000);
}

module.exports = { available, transcribe, MAX_AUDIO, usable };
