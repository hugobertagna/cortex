// La voix de Cortex : la synthèse vocale Piper (OHF-Voice/piper1-gpl, libre, hors ligne) qui tourne à côté de Cortex
// sur le serveur (service cortex-voice, scripts/vm/setup.sh), en HTTP sur la boucle locale seulement. Cortex lui passe
// le texte d'une réponse et renvoie le son (WAV) au téléphone. Absente (pas installée, arrêtée) : la page garde la voix
// du téléphone (speechSynthesis). Rien ne part sur internet.
//
// Si elle est installée (scripts/vm/narrator.sh), une voix plus vive passe avant Piper : le « narrateur »
// (Supertonic 3, service cortex-narrator, 127.0.0.1:5052), sur le serveur elle aussi. Ses paroles sont générées.
//
// En option, la voix « narrateur » des vidéos IA (ElevenLabs, Brian par défaut) : seulement si l'utilisateur a mis
// sa clé dans CORTEX_ELEVENLABS_KEY (sur la VM : /etc/cortex/cortex.env). Le texte des réponses part alors chez
// ElevenLabs ; en cas d'échec (crédit épuisé, réseau), la voix du serveur prend le relais.
'use strict';
const http = require('http');
const https = require('https');
const { spoken } = require('./say-fr'); // les nombres en toutes lettres

const MAX_TEXT = 1500; // un morceau de réponse (le mode vocal lit phrase par phrase) ; au-delà, refusé
// la boucle locale seulement : une adresse réglée ailleurs est ignorée (le texte des réponses ne sort pas du serveur)
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

// un service de voix du serveur : GET /health, POST /synthesize → un WAV
class Service {
  constructor(url) {
    this.base = new URL(url);
    this.usable = this.base.protocol === 'http:' && LOCAL.has(this.base.hostname);
    this.known = { at: 0, ok: false };
  }

  request(path, { method = 'GET', body = null, timeout = 15000, signal } = {}) {
    return new Promise((resolve, reject) => {
      const data = body ? Buffer.from(JSON.stringify(body)) : null;
      const r = http.request({
        host: this.base.hostname.replace(/^\[|\]$/g, ''), port: this.base.port || 80, path, method, agent: false, timeout, signal,
        headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
      }, (res) => {
        const parts = [];
        let size = 0;
        res.on('data', (d) => { size += d.length; if (size > 30 * 1024 * 1024) r.destroy(new Error('trop long')); else parts.push(d); });
        res.on('error', reject);
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(parts) }));
      });
      r.on('timeout', () => r.destroy(new Error('La voix de Cortex ne répond pas.')));
      r.on('error', reject);
      if (data) r.write(data);
      r.end();
    });
  }

  // répond-il ? Gardé 30 s (une page qui s'ouvre ne relance pas la question à chaque phrase)
  async available() {
    if (!this.usable) return false;
    if (Date.now() - this.known.at < 30000) return this.known.ok;
    let ok = false;
    try { ok = (await this.request('/health', { timeout: 1500 })).status === 200; } catch { ok = false; }
    this.known = { at: Date.now(), ok };
    return ok;
  }

  async say(body, { timeout, signal } = {}) {
    let r;
    try { r = await this.request('/synthesize', { method: 'POST', body, timeout, signal }); } catch (e) {
      if (signal?.aborted) throw Object.assign(new Error('Coupé.'), { status: 499 }); // le téléphone n'écoute plus
      this.known = { at: 0, ok: false };
      throw Object.assign(new Error(e.message || 'La voix de Cortex ne répond pas.'), { status: 503 });
    }
    // un WAV commence par « RIFF » : autre chose (une page d'erreur) n'est jamais renvoyé comme du son
    if (r.status !== 200 || r.body.subarray(0, 4).toString('latin1') !== 'RIFF') throw Object.assign(new Error('La voix de Cortex a échoué.'), { status: 502 });
    return r.body;
  }
}
const piper = new Service(process.env.CORTEX_TTS_URL || 'http://127.0.0.1:5050');
const narrator = new Service(process.env.CORTEX_NARRATOR_URL || 'http://127.0.0.1:5052');
const available = () => piper.available();
const pace = (speed) => Math.min(Math.max(Number(speed) || 1, 0.6), 1.6);

function checked(text) {
  const t = String(text || '').trim();
  if (!t) throw Object.assign(new Error('Rien à dire.'), { status: 400 });
  if (t.length > MAX_TEXT) throw Object.assign(new Error('Texte trop long pour la voix.'), { status: 413 });
  return t;
}

// Piper : le texte → un WAV ; speed : 1 = normal, 1.1 = un peu plus vite (length_scale de Piper = l'inverse)
async function synthesize(text, { speed = 1.05, signal } = {}) {
  const t = checked(text);
  if (!(await available())) throw Object.assign(new Error("La voix de Cortex n'est pas installée sur ce serveur."), { status: 503 });
  return piper.say({ text: spoken(t), length_scale: Math.round((1 / pace(speed)) * 100) / 100 }, { signal });
}

// le narrateur : en échec ou trop lent, Piper pendant 5 minutes, sans réessayer à chaque phrase
let narratorDown = 0;
const narratorOn = async () => Date.now() > narratorDown && narrator.available();
// ce qu'on lui laisse pour une phrase : au-delà, on attendrait dans le silence
const patience = (t) => Number(process.env.CORTEX_NARRATOR_MS) || 4000 + t.length * 30;

// ---------- ElevenLabs (facultatif) ----------
// la clé : réglée depuis le téléphone (menu ⋯ → Voix de Cortex, gardée chiffrée dans les données de Cortex) ou par
// CORTEX_ELEVENLABS_KEY
let storedKey = '';
const ELEVEN = {
  key: () => String(process.env.CORTEX_ELEVENLABS_KEY || storedKey || '').trim(),
  voice: () => String(process.env.CORTEX_ELEVENLABS_VOICE || 'nPczCjzI2devNBz1zQrb').replace(/[^\w-]/g, ''), // Brian
  model: () => String(process.env.CORTEX_ELEVENLABS_MODEL || 'eleven_multilingual_v2').replace(/[^\w.-]/g, ''),
};
// l'adresse d'ElevenLabs, ou une adresse locale pour les tests ; rien d'autre
function elevenBase() {
  const u = new URL(process.env.CORTEX_ELEVENLABS_URL || 'https://api.elevenlabs.io');
  const ok = (u.protocol === 'https:' && u.hostname === 'api.elevenlabs.io') || (u.protocol === 'http:' && LOCAL.has(u.hostname));
  return ok ? u : null;
}
const elevenOn = () => Boolean(ELEVEN.key() && elevenBase());

function eleven(text, speed, signal) {
  const base = elevenBase();
  const body = Buffer.from(JSON.stringify({
    text, model_id: ELEVEN.model(),
    voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.25, use_speaker_boost: true, speed: Math.min(Math.max(speed, 0.7), 1.2) },
  }));
  const lib = base.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const r = lib.request({
      host: base.hostname.replace(/^\[|\]$/g, ''), port: base.port || (base.protocol === 'https:' ? 443 : 80),
      path: `/v1/text-to-speech/${ELEVEN.voice()}?output_format=mp3_44100_128`, method: 'POST', timeout: 8000, signal,
      headers: { 'xi-api-key': ELEVEN.key(), 'Content-Type': 'application/json', Accept: 'audio/mpeg', 'Content-Length': body.length },
    }, (res) => {
      const parts = [];
      let size = 0;
      res.on('data', (d) => { size += d.length; if (size > 20 * 1024 * 1024) r.destroy(new Error('trop long')); else parts.push(d); });
      res.on('end', () => {
        const out = Buffer.concat(parts);
        if (res.statusCode !== 200 || !/audio\/mpeg/.test(String(res.headers['content-type']))) return reject(Object.assign(new Error(`ElevenLabs : ${res.statusCode}`), { status: res.statusCode }));
        resolve(out);
      });
    });
    r.on('timeout', () => r.destroy(new Error('ElevenLabs ne répond pas.')));
    r.on('error', reject);
    r.end(body);
  });
}

// la voix d'une réponse : ElevenLabs si l'utilisateur l'a branché, sinon le narrateur du serveur,
// sinon Piper ; chacun prend le relais du précédent en échec.
// Renvoie { audio, type } : audio/mpeg ou audio/wav
let elevenDown = 0; // un échec (crédit épuisé…) : Piper pendant 10 minutes, sans réessayer à chaque phrase
// home : une réponse sur l'argent de l'utilisateur (lib/money-answer.js) ne va pas chez ElevenLabs
async function speak(text, { speed = 1.05, signal, home = false } = {}) {
  const t = checked(text);
  if (!home && elevenOn() && Date.now() > elevenDown) {
    try { return { audio: await eleven(t, Number(speed) || 1, signal), type: 'audio/mpeg' }; } catch (e) {
      if (signal?.aborted) throw Object.assign(new Error('Coupé.'), { status: 499 });
      elevenDown = Date.now() + 10 * 60e3;
      console.error('[voix] ElevenLabs en échec, la voix du serveur prend le relais :', e.message);
    }
  }
  if (await narratorOn()) {
    const say = spoken(t);
    try { return { audio: await narrator.say({ text: say, speed: pace(speed) }, { signal, timeout: patience(say) }), type: 'audio/wav' }; } catch (e) {
      if (e.status === 499) throw e;
      narratorDown = Date.now() + 5 * 60e3;
      console.error('[voix] narrateur en échec, Piper prend le relais :', e.message);
    }
  }
  return { audio: await synthesize(t, { speed, signal }), type: 'audio/wav' };
}
async function anyVoice() { return elevenOn() || (await narratorOn()) || available(); }
// la voix qu'on entend maintenant : elevenlabs, narrateur ou piper
async function voiceName() {
  if (elevenOn() && Date.now() > elevenDown) return 'elevenlabs';
  return (await narratorOn()) ? 'narrateur' : 'piper';
}
const resetEleven = () => { elevenDown = 0; };
function setKey(k) { storedKey = String(k || '').trim(); elevenDown = 0; }
// une clé essayée avant d'être gardée : une phrase courte dite par ElevenLabs, ou l'erreur
async function tryKey(k) {
  const before = storedKey;
  const env = process.env.CORTEX_ELEVENLABS_KEY;
  delete process.env.CORTEX_ELEVENLABS_KEY;
  storedKey = String(k || '').trim();
  try {
    if (!elevenBase()) throw new Error('Adresse ElevenLabs refusée.');
    return await eleven('Salut !', 1);
  } catch (e) {
    throw Object.assign(new Error(e.status === 401 ? 'ElevenLabs refuse cette clé : vérifie-la (ou ses droits « Text to Speech »).' : `ElevenLabs n'a pas répondu (${e.message}).`), { status: 400 });
  } finally {
    storedKey = before;
    if (env !== undefined) process.env.CORTEX_ELEVENLABS_KEY = env;
  }
}
const keyFromEnv = () => Boolean(String(process.env.CORTEX_ELEVENLABS_KEY || '').trim());

module.exports = { available, anyVoice, voiceName, synthesize, speak, elevenOn, resetEleven, setKey, tryKey, keyFromEnv, MAX_TEXT, usable: piper.usable };
