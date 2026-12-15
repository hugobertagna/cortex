// La voix de Cortex : la synthèse vocale Piper (OHF-Voice/piper1-gpl, libre, hors ligne) qui tourne à côté de Cortex
// sur le serveur (service cortex-voice, scripts/vm/setup.sh), en HTTP sur la boucle locale seulement. Cortex lui passe
// le texte d'une réponse et renvoie le son (WAV) au téléphone. Absente (pas installée, arrêtée) : la page garde la voix
// du téléphone (speechSynthesis). Rien ne part sur internet.
'use strict';
const http = require('http');

const MAX_TEXT = 1500; // un morceau de réponse (le mode vocal lit phrase par phrase) ; au-delà, refusé
const BASE = new URL(process.env.CORTEX_TTS_URL || 'http://127.0.0.1:5050');
// la boucle locale seulement : une adresse réglée ailleurs est ignorée (le texte des réponses ne sort pas du serveur)
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const usable = BASE.protocol === 'http:' && LOCAL.has(BASE.hostname);

function request(path, { method = 'GET', body = null, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const r = http.request({
      host: BASE.hostname.replace(/^\[|\]$/g, ''), port: BASE.port || 80, path, method, agent: false, timeout,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, (res) => {
      const parts = [];
      let size = 0;
      res.on('data', (d) => { size += d.length; if (size > 30 * 1024 * 1024) r.destroy(new Error('trop long')); else parts.push(d); });
      res.on('end', () => resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), body: Buffer.concat(parts) }));
    });
    r.on('timeout', () => r.destroy(new Error('La voix de Cortex ne répond pas.')));
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

// le service répond-il ? Gardé 30 s (une page qui s'ouvre ne relance pas la question à chaque phrase)
let known = { at: 0, ok: false };
async function available() {
  if (!usable) return false;
  if (Date.now() - known.at < 30000) return known.ok;
  let ok = false;
  try { ok = (await request('/health', { timeout: 1500 })).status === 200; } catch { ok = false; }
  known = { at: Date.now(), ok };
  return ok;
}

// le texte → un WAV ; speed : 1 = normal, 1.1 = un peu plus vite (length_scale de Piper = l'inverse)
async function synthesize(text, { speed = 1.05 } = {}) {
  const t = String(text || '').trim();
  if (!t) throw Object.assign(new Error('Rien à dire.'), { status: 400 });
  if (t.length > MAX_TEXT) throw Object.assign(new Error('Texte trop long pour la voix.'), { status: 413 });
  if (!(await available())) throw Object.assign(new Error("La voix de Cortex n'est pas installée sur ce serveur."), { status: 503 });
  const s = Math.min(Math.max(Number(speed) || 1, 0.6), 1.6);
  let r;
  try { r = await request('/synthesize', { method: 'POST', body: { text: t, length_scale: Math.round((1 / s) * 100) / 100 } }); } catch (e) {
    known = { at: 0, ok: false };
    throw Object.assign(new Error(e.message || 'La voix de Cortex ne répond pas.'), { status: 503 });
  }
  // un WAV commence par « RIFF » : autre chose (une page d'erreur) n'est jamais renvoyé comme du son
  if (r.status !== 200 || r.body.subarray(0, 4).toString('latin1') !== 'RIFF') throw Object.assign(new Error('La voix de Cortex a échoué.'), { status: 502 });
  return r.body;
}

module.exports = { available, synthesize, MAX_TEXT, usable };
