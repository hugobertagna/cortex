// Le mode vocal du téléphone quand ça se passe mal (public/voice-mode.js, public/m/voice.js) : micro refusé, fermé ou coupé,
// silence, son bloqué par l'iPhone, voix du serveur absente ou muette, réseau perdu, Cortex interrompu en pleine
// réponse, écran verrouillé et retour. À chaque fois, l'écran dit la vérité et un toucher suffit pour repartir.
// Dans Chromium, avec un faux micro (un vrai flux audio réglé par l'essai) et un faux serveur vocal : aucun son joué.
/* global window, document, AudioContext, HTMLMediaElement, Window, addEventListener, state, talk, drawDirect, onLive */ // dans les page.evaluate
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const V = require(repo + '/public/voice.js');

// ---------- la fin de phrase, entendue au micro (V.vad) ----------
function hear(steps, opts) { // [[niveau, durée ms], …] → [événement, instant] du premier qui arrête
  const v = V.vad(opts);
  let now = 0;
  let started = 0;
  for (const [lvl, ms] of steps) {
    for (let i = 0; i < ms; i += 50) {
      now += 50;
      const e = v.push(lvl, now);
      if (e === 'start') started = now;
      if (['end', 'none', 'long'].includes(e)) return { e, now, started };
    }
  }
  return { e: '', now, started };
}
assert.ok(hear([[0.1, 2000]]).started <= 300, 'parler dès la première seconde est entendu (la voix n\'est pas prise pour du bruit)');
let h = hear([[0.003, 1000], [0.1, 3000], [0.003, 3000]]);
assert.strictEqual(h.e, 'end');
assert.ok(h.now >= 5100 && h.now <= 5400, 'une phrase finie part après ~1,2 s de silence : ' + h.now);
assert.strictEqual(hear([[0.003, 500], [0.1, 1000], [0.003, 1400], [0.1, 800]]).e, '', 'une hésitation après un début court ne coupe pas la phrase');
assert.strictEqual(hear([[0.003, 500], [0.1, 2000], [0.014, 1500], [0.1, 500]]).e, '', 'une fin de phrase dite plus bas n\'est pas un silence');
assert.strictEqual(hear([[0.003, 21000]]).e, 'none', 'personne ne parle');
assert.strictEqual(hear([[0.05, 30000]]).e !== 'long', true, 'un bruit de fond constant ne passe pas pour une minute de parole');
assert.strictEqual(hear([[0.003, 500], [0.003, 100], [0.1, 50], [0.003, 21000]]).started, 0, 'un claquement n\'est pas une phrase');

// ---------- ce qui est dit : pas coupé au mauvais endroit, pas de signes lus ----------
assert.strictEqual(V.speechCut('Tu vois M. Dupont', false), 0, '« M. » ne finit pas une phrase');
assert.strictEqual(V.speechCut('Oui. Tu vois le Dr. Martin', false), 'Oui.'.length);
assert.strictEqual(V.speechCut('Voici :\n1. Réviser', false), 'Voici :\n'.length, 'le numéro d\'une liste reste avec sa ligne');
assert.deepStrictEqual(V.chunks('Tu vois M. Dupont à 9 h. Puis Mme. Roy.', 26), ['Tu vois M. Dupont à 9 h.', 'Puis Mme. Roy.']);
assert.strictEqual(V.speakable('Super 🎉 ! **Demain'), 'Super ! Demain.', 'ni emoji ni étoile orpheline');
assert.strictEqual(V.speakable('🎉'), '', 'rien à dire : rien');

// ---------- lib/tts.js : Cortex coupé, la synthèse en cours aussi ----------
async function server() {
  let closed = 0;
  let got = 0;
  const slow = http.createServer((req, res) => {
    if (req.url === '/health') { res.end('{}'); return; }
    got++;
    res.on('close', () => { closed++; });
  });
  await new Promise((r) => slow.listen(0, '127.0.0.1', r));
  process.env.CORTEX_TTS_URL = `http://127.0.0.1:${slow.address().port}`;
  delete require.cache[require.resolve(repo + '/lib/tts.js')];
  const srv = await require(repo + '/server').startServer({ vaultDir: fs.mkdtempSync(path.join(scratch, 'vm0-')), port: 0, log: () => {} });
  try {
    const ctrl = new AbortController();
    const ask = fetch(`http://127.0.0.1:${srv.port}/api/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: '{"text":"Bonjour."}', signal: ctrl.signal }).catch(() => {});
    for (let i = 0; i < 60 && !got; i++) await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(got, 1);
    ctrl.abort();
    await ask;
    for (let i = 0; i < 40 && !closed; i++) await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(closed, 1, 'le téléphone coupe Cortex : le serveur arrête de fabriquer la phrase');
  } finally { srv.close(); slow.closeAllConnections?.(); slow.close(); delete process.env.CORTEX_TTS_URL; }
}

// ---------- dans la page ----------
function fakes(opt) {
  const W = (window.__t = { asked: [], tts: [], stt: [], said: [], played: [], tracks: [], chats: [], flying: 0, maxFlying: 0, ears: true, voice: true, play: 'ok', ttsMode: 'ok', sttText: 'Quel temps fait-il ?', sttFail: 0, mic: 'ok', ...opt });
  // le micro : un vrai flux audio, au niveau choisi
  let gain = null;
  // choisie dans « Qui m'écoute » ; sinon (t.old) l'ancien réglage, qui disait Apple d'office
  if (opt.apple || opt.rec) localStorage.setItem(opt.old ? 'cortexEar' : 'cortexEarPick', 'apple');
  // dans le geste même d'un toucher, avant toute attente
  let click = false;
  addEventListener('click', () => { click = true; }, true);
  addEventListener('click', () => { click = false; });
  W.opened = []; // chaque micro demandé : dans un geste ?
  W.sounds = []; // et chaque son ouvert par la page
  const AC = window.AudioContext;
  window.AudioContext = class extends AC { constructor() { super(); W.sounds.push(click); } };
  W.level = (v) => { W.lvl = v; if (gain && !gain.mute) gain.gain.value = Math.max(v, 0.001) * 1.414; };
  W.revive = () => { gain.mute = false; W.level(0); };
  W.deaden = () => { gain.mute = true; gain.gain.value = 0; }; // la piste ouverte, muette d'un coup
  navigator.mediaDevices.getUserMedia = async () => {
    W.opened.push(click);
    if (W.mic === 'refus') throw new DOMException('non', 'NotAllowedError');
    if (W.mic === 'pris') throw new DOMException('pris', 'NotReadableError');
    if (W.mic === 'attend') await new Promise((r) => { W.allow = r; });
    const ctx = new AC();
    const osc = ctx.createOscillator();
    gain = ctx.createGain();
    gain.mute = W.mute > 0;
    if (gain.mute) W.mute--;
    gain.gain.value = gain.mute ? 0 : Math.max(W.lvl || 0, 0.001) * 1.414;
    const out = ctx.createMediaStreamDestination();
    osc.connect(gain).connect(out);
    osc.start();
    W.tracks.push(...out.stream.getTracks());
    return out.stream;
  };
  W.micOn = () => W.tracks.some((t) => t.readyState === 'live');
  // le haut-parleur : rien n'est joué, la fin arrive vite
  HTMLMediaElement.prototype.play = function play() {
    const real = W.voiced.has(this.src); // pas le son muet du premier geste
    if (W.play === 'bloque') return Promise.reject(new DOMException('geste', 'NotAllowedError'));
    if (real) { W.played.push(this.src); if (W.play === 'fige') return Promise.resolve(); }
    setTimeout(() => { if (!this.__cut) this.onended?.(); }, W.playMs || 60);
    this.__cut = false;
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function pause() { this.__cut = true; };
  W.voiced = new Set();
  W.wav = new Uint8Array([82, 73, 70, 70, 38, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32, 16, 0, 0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 64, 31, 0, 0, 1, 0, 8, 0, 100, 97, 116, 97, 2, 0, 0, 0, 128, 128]);
  const url = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b) => { const u = url(b); if (b.size === 46) W.voiced.add(u); return u; };
  // l'iPhone : le son d'une page sans geste reste arrêté
  Object.defineProperty(AudioContext.prototype, 'state', { get: () => (W.geste ? 'running' : 'suspended') });
  addEventListener('click', () => { W.geste = true; }, true);
  if (!W.noSynth) {
    window.SpeechSynthesisUtterance = function U(t) { this.text = t; };
    const synth = { speaking: false, pending: false, getVoices: () => [], cancel() { this.speaking = false; }, speak(u) { if (!u.text) return; W.said.push(u.text); this.speaking = true; setTimeout(() => { this.speaking = false; u.onend?.(); }, 60); } };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  } else { delete window.speechSynthesis; delete Window.prototype.speechSynthesis; }
  if (W.rec) {
    window.SpeechRecognition = function R() { W.lastRec = this; this.start = () => { W.recs = (W.recs || 0) + 1; }; this.stop = () => { this.stopped = true; if (W.rec !== 'muet') setTimeout(() => this.onend?.(), 20); }; this.abort = this.stop; };
  } else { window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined; }
  // Safari sur iPhone : une séance après l'autre, chacune selon W.apple ('sourd', 'refus', 'réseau', 'vide' : elle finit seule,
  // sinon ce qu'elle comprend) ;
  // W.live : la séance ouverte ; W.cuts : celles qu'on a coupées
  if (W.apple) {
    W.sessions = 0; W.cuts = 0;
    window.webkitSpeechRecognition = function R() {
      const r = this;
      const close = () => { if (W.live === r) { W.live = null; setTimeout(() => r.onend?.(), 10); } };
      r.start = () => {
        W.live = r;
        r.how = W.apple[Math.min(W.sessions++, W.apple.length - 1)];
        if (r.how === 'refus') setTimeout(() => { r.onerror?.({ error: 'service-not-allowed' }); close(); }, 20);
        if (r.how === 'réseau') setTimeout(() => { r.onerror?.({ error: 'network' }); close(); }, 20);
        if (r.how === 'vide') setTimeout(() => { r.onerror?.({ error: 'no-speech' }); close(); }, 60);
      };
      r.stop = r.abort = () => { if (W.live === r) W.cuts++; close(); };
      // tu parles : des mots provisoires, la phrase finie, puis Safari ferme lui-même
      r.speak = async () => {
        if (r.how === 'sourd') return;
        r.onspeechstart?.();
        const res = (t, isFinal) => r.onresult?.({ results: [Object.assign([{ transcript: t }], { isFinal })] });
        res(r.how.slice(0, 6), false);
        await new Promise((ok) => setTimeout(ok, 60));
        res(r.how, true);
        setTimeout(close, 60);
      };
    };
  }
  // caché / visible
  let hid = false;
  Object.defineProperty(document, 'visibilityState', { get: () => (hid ? 'hidden' : 'visible'), configurable: true });
  Object.defineProperty(document, 'hidden', { get: () => hid, configurable: true });
  W.hide = (v) => { hid = v; document.dispatchEvent(new Event('visibilitychange')); };
  // le serveur
  const real = window.fetch.bind(window);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  const wait = (signal) => new Promise((_, no) => signal?.addEventListener('abort', () => no(new DOMException('coupé', 'AbortError'))));
  window.fetch = async (url, o = {}) => {
    const p = String(url);
    if (W.did && p.startsWith('/api/actions?')) return json({ actions: [], done: W.did, running: W.running-- > 0 });
    if (W.did && p === '/api/actions/undo') {
      if (W.stuck) return json({ error: 'Mes Dépenses ne répond pas.' }, 409);
      const { id } = JSON.parse(o.body);
      W.took.push([id, W.asked.length]);
      W.did = W.did.filter((x) => x.id !== id);
      return json({ ok: true, line: 'Annulé' });
    }
    if (p === '/api/actions/web' && JSON.parse(o.body).id === 'x1') return json({ resume: 'Je me suis connecté à Planity.' });
    if (p === '/api/voice/trace') (W.traces ||= []).push(JSON.parse(o.body));
    if (W.down && p.startsWith('/api/')) throw new TypeError('Failed to fetch');
    if (p === '/api/tts' && !o.method) return json({ available: W.voice });
    if (p === '/api/stt' && !o.method) return json({ available: W.ears });
    if (p === '/api/tts') {
      W.tts.push(JSON.parse(o.body).text);
      W.flying++; W.maxFlying = Math.max(W.maxFlying, W.flying);
      try {
        if (W.ttsMode === 'panne') return json({ error: 'absente' }, 503);
        if (W.ttsMode === 'muet') await wait(o.signal);
        await Promise.race([new Promise((r) => setTimeout(r, 30)), wait(o.signal)]);
        return new Response(new Blob([W.wav], { type: 'audio/wav' }));
      } finally { W.flying--; }
    }
    if (p === '/api/stt') {
      W.stt.push(JSON.parse(o.body).audio.length);
      if (W.sttFail > 0) { W.sttFail--; throw new TypeError('Failed to fetch'); }
      return json({ text: W.sttText, fixes: W.fixes || [] });
    }
    if (p === '/api/stt/names') { W.named = JSON.parse(o.body).text; if (W.namesDown) throw new TypeError('Failed to fetch'); return json({ text: W.namesText || W.named, fixes: W.fixes || [] }); }
    if (p === '/api/assistant-money' && o.method === 'POST') {
      if (W.moneyFail > 0) { W.moneyFail--; throw new TypeError('Failed to fetch'); }
      W.moneyOn = JSON.parse(o.body).on;
      return json({ on: W.moneyOn });
    }
    if (p === '/api/ai/chat' && o.method === 'POST') {
      W.asked.push(JSON.parse(o.body));
      if (W.chatFail > 0) { W.chatFail--; throw new TypeError('Failed to fetch'); }
      let c;
      const body = new ReadableStream({ start(x) { c = x; } });
      const enc = new TextEncoder();
      const chat = { event: (ev) => c.enqueue(enc.encode(`data: ${JSON.stringify(ev)}\n\n`)), push: (t) => c.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'text', delta: t })}\n\n`)), end: () => c.close(), cut: () => c.error(new TypeError('network error')) };
      o.signal?.addEventListener('abort', () => { chat.aborted = true; try { c.error(new DOMException('coupé', 'AbortError')); } catch { /* déjà fini */ } });
      W.chats.push(chat);
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return real(url, o);
  };
}

async function browser() {
  let pw;
  const must = process.env.CORTEX_TEST_BROWSER === '1';
  try { pw = require('./browser'); } catch (e) { if (must) throw e; return false; }
  let chrome;
  try { chrome = await pw.chromium.launch({ args: ['--autoplay-policy=user-gesture-required'] }); } catch (e) { if (must) throw e; return false; }
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'vm-'));
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const failed = [];
  async function scene(name, opt, run, url = '/m.html') {
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'] });
    const errors = [];
    try {
      await require('./env').browserTrust(ctx, srv);
      const m = await ctx.newPage();
      m.setDefaultTimeout(6000);
      m.on('pageerror', (e) => errors.push(e.message));
      await m.addInitScript(fakes, opt);
      await m.goto(`http://localhost:${srv.port}${url}`, { waitUntil: 'load' });
      // les attentes longues raccourcies pour l'essai
      await m.evaluate(() => { const L = window.CortexTalk?.LIMITS; if (L) Object.assign(L, { TTS_MS: 700, STALL_MS: 700, NOBODY_MS: 900, SLOW_MS: 700, REC_QUIET_MS: 400, REC_STOP_MS: 300, REC_FINAL_MS: 200, APPLE_MS: 600, FREE_MS: 200, OPEN_MS: 400, DEAD_MS: 400, CUE_MS: 400, FIX_MS: 400, WAKE_MS: 400 }); });
      const t = {
        m,
        ev: (f, a) => m.evaluate(f, a),
        phase: () => m.evaluate(() => document.getElementById('voice').dataset.phase),
        text: () => m.textContent('#vstate'),
        until: async (f, what, a) => { try { await m.waitForFunction(f, a, { polling: 40, timeout: 5000 }); } catch { throw new Error(`attendu : ${what} (phase ${await t.phase()}, « ${await t.text()} »)`); } },
        in: (p) => t.until((x) => document.getElementById('voice').dataset.phase === x, 'phase ' + p, p),
        says: (re) => t.until((s) => new RegExp(s, 'i').test(document.getElementById('vstate').textContent), 'état : ' + re, re),
        open: async () => { if (!(await m.isVisible('#talk'))) await m.click('#chatTab'); await m.click('#talk'); },
        tap: () => m.click('#vorb', { force: true }),
        // parler : un son, puis un silence ; toucher la bulle envoie tout de suite
        speak: async () => { await t.in('listen'); await m.evaluate(() => window.__t.level(0.2)); await m.waitForTimeout(350); await m.evaluate(() => window.__t.level(0)); await t.tap(); },
        // parler à Apple, une fois sa séance ouverte
        apple: async (n) => { await t.until((k) => window.__t.sessions >= k && window.__t.live, `séance ${n} d'Apple`, n); await t.in('listen'); await m.evaluate(() => window.__t.live.speak()); },
        // les écoutes, comme la trace les garde
        heard: () => m.evaluate(() => (window.__t.traces || []).map((x) => `${x.ear}${x.touch ? '!' : ''} ${x.got}`)),
        // l'oreille de Cortex écoute vraiment : elle entend le souffle du micro
        alive: () => t.until(() => document.getElementById('voice').dataset.phase === 'listen' && window.__t.micOn() && Number(document.getElementById('vorb').style.getPropertyValue('--lvl')) > 0, 'l\'oreille de Cortex'),
        // parler sans toucher : la fin de phrase au silence
        free: async () => { await t.alive(); await m.evaluate(() => window.__t.level(0.2)); await m.waitForTimeout(400); await m.evaluate(() => window.__t.level(0)); },
        answer: (n, text = 'Bien.') => m.evaluate(([i, x]) => { window.__t.chats[i].push(x); window.__t.chats[i].end(); }, [n, text]),
        // ce que l'écran a dit depuis `watch`
        watch: () => m.evaluate(() => { const el = document.getElementById('vstate'); window.__t.lines = [el.textContent]; new window.MutationObserver(() => window.__t.lines.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true }); }),
        lines: () => m.evaluate(() => [...new Set(window.__t.lines)]),
        shot: async (name) => { if (process.env.CORTEX_SHOTS) await m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, name + '.png') }); },
        chat: async (n) => t.until((k) => window.__t.chats.length >= k, `question ${n} partie`, n),
      };
      await run(t);
      assert.deepStrictEqual(errors, [], 'aucune erreur dans la page');
    } catch (e) { failed.push(`${name} : ${process.env.CORTEX_VOICE_SCENE ? e.stack : e.message.split('\n')[0]}`); } finally { await ctx.close(); }
  }
  const scenes = [
    ['un tour complet, mains libres', {}, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.in('think');
      await t.ev(() => { // le faux son finit aussitôt : « speak » peut passer entre deux coups d'œil
        const el = document.getElementById('voice');
        window.__t.phases = [];
        new window.MutationObserver(() => window.__t.phases.push(el.dataset.phase)).observe(el, { attributeFilter: ['data-phase'] });
        window.__t.chats[0].push('Il fait beau. Tu peux');
      });
      await t.until(() => window.__t.phases.includes('speak'), 'il parle');
      await t.ev(() => { window.__t.chats[0].push(' sortir.'); window.__t.chats[0].end(); });
      await t.in('listen');
      assert.deepStrictEqual(await t.ev(() => window.__t.tts), ['Il fait beau.', 'Tu peux sortir.']);
      assert.deepStrictEqual(await t.ev(() => window.__t.said), [], 'une seule voix');
    }],
    ['son argent pas encore permis : un toucher allume et répond', {}, async (t) => {
      const off = (n) => t.ev((i) => { const c = window.__t.chats[i]; c.push('Je ne peux pas encore lire ton argent.'); c.event({ type: 'sources', items: [{ kind: 'money', label: 'Allumer et répondre', go: { set: true } }] }); c.end(); }, n);
      await t.open();
      await t.speak();
      await t.chat(1);
      await off(0);
      await t.says('Touche le bouton');
      await t.m.waitForTimeout(600);
      assert.deepStrictEqual([await t.phase(), await t.ev(() => window.__t.micOn())], ['idle', false], 'il attend le doigt, micro fermé');
      assert.match(await t.m.innerText('#vmoney'), /son propriétaire peut les voir/);
      if (process.env.CORTEX_SHOTS) await t.m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, 'allumer-voix-iphone.png') });
      await t.ev(() => { window.__t.moneyFail = 1; });
      await t.m.click('#vmoneyGo'); // Cortex ne répond pas : dit, et le bouton reste
      await t.says('Touche pour réessayer');
      assert.strictEqual(await t.ev(() => window.__t.chats.length), 1);
      await t.m.click('#vmoneyGo');
      await t.chat(2);
      assert.deepStrictEqual(await t.ev(() => [window.__t.moneyOn, window.__t.asked[1].text === window.__t.asked[0].text, window.__t.asked[1].retry, document.getElementById('vmoney').hidden]), [true, true, true, true]);
      await t.ev(() => { window.__t.chats[1].push('Tu as dépensé douze euros.'); window.__t.chats[1].end(); });
      await t.in('listen');
      assert.ok((await t.ev(() => window.__t.tts)).includes('Tu as dépensé douze euros.'), 'la réponse est dite');
      assert.strictEqual(await t.m.locator('#log .me').count(), 1, 'la question une seule fois');
      await t.speak(); // et parler, au lieu de toucher le bouton, l'enlève
      await t.chat(3);
      await off(2);
      await t.says('Touche le bouton');
      await t.tap();
      await t.in('listen');
      assert.strictEqual(await t.m.isVisible('#vmoney'), false);
    }],
    ['une carte : il écoute, « ok » suffit', {}, async (t) => {
      const sent = (n) => t.ev((i) => { const b = window.__t.asked[i]; return [b.said, b.context.voice, b.cards]; }, n);
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => {
        state.actions = [{ id: 'c1', rev: 'r1', type: 'event', title: 'Piscine', start: '2030-01-01T10:00:00.000Z', end: '2030-01-01T11:00:00.000Z', targets: [], google: '#' }];
        window.__t.chats[0].push('À valider : ajouter « Piscine », mardi à 11 h. Je valide ?'); window.__t.chats[0].end();
      });
      await t.in('listen'); // les mains prises : jamais arrêté à attendre le doigt
      assert.match(await t.m.innerText('#vcards'), /dis « ok », ou touche-la/);
      if (process.env.CORTEX_SHOTS) await t.m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, 'voix-carte.png') });
      await t.ev(() => { window.__t.sttText = 'Je valide.'; });
      await t.speak();
      await t.chat(2);
      assert.deepStrictEqual(await sent(1), [true, true, []], 'ses mots ; l\'écran vocal cache les cartes, Cortex les a lues');
      await t.ev(() => { state.actions = []; window.__t.chats[1].push('C\'est dans ton agenda : Piscine.'); window.__t.chats[1].end(); });
      await t.in('listen');
      assert.ok((await t.ev(() => window.__t.tts)).some((x) => /dans ton agenda/.test(x)), 'il le dit');
      // un mail parti pendant qu'il écoute : dit, puis il réécoute ; pendant qu'on parle : jamais par-dessus
      await t.ev(() => onLive({ type: 'actions', chatId: state.chatId, actions: [], done: [], undone: [], ask: null, sent: 'Mail envoyé à Paul Martin' }));
      await t.until(() => window.__t.tts.some((x) => /Mail envoyé à Paul Martin/.test(x)), 'le mail parti est dit');
      await t.in('listen');
    }],
    ['Cortex choisit ce qui est dit : tout à l\'écran, peu à l\'oreille', {}, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => {
        const c = window.__t.chats[0];
        c.event({ type: 'say', text: '' });
        c.push('Il fera beau demain. Le vent sera faible. ');
        c.event({ type: 'say', text: 'Il fera beau demain.' });
        c.push('La mer sera calme.');
        c.event({ type: 'say', more: true });
        c.end();
      });
      await t.in('listen');
      assert.deepStrictEqual(await t.ev(() => window.__t.tts), ['Il fera beau demain.', 'La suite est à l\'écran.']);
      assert.match(await t.m.innerText('#vbot'), /Le vent sera faible\. La mer sera calme\./);
    }],
    ['il hésite : des boutons à toucher', {}, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => { window.__t.chats[0].push('Quel jour ?\n\nChoix : Vendredi 25 | Samedi 26'); window.__t.chats[0].end(); });
      await t.m.waitForSelector('#vsay button');
      assert.deepStrictEqual(await t.m.locator('#vsay button').allInnerTexts(), ['Vendredi 25', 'Samedi 26']);
      assert.ok(await t.ev(() => [...document.querySelectorAll('#vsay button')].every((b) => b.getBoundingClientRect().height >= 44)));
      await t.in('listen');
      assert.deepStrictEqual(await t.ev(() => window.__t.tts), ['Quel jour ?'], 'les choix se touchent, ils ne se lisent pas');
      if (process.env.CORTEX_SHOTS) await t.m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, 'voix-choix.png') });
      await t.m.click('#vsay button >> nth=1');
      await t.chat(2);
      assert.match(await t.ev(() => JSON.stringify(window.__t.chats[1].body ?? document.querySelector('#vyou')?.textContent)), /Samedi 26/);
      assert.ok(!await t.m.isVisible('#vsay'), 'les boutons de la question d\'avant s\'en vont');
    }],
    ['fermé pendant la demande du micro', { mic: 'attend' }, async (t) => {
      await t.open();
      await t.until(() => window.__t.allow, 'la demande du micro');
      await t.m.click('#vclose');
      await t.ev(() => window.__t.allow());
      await t.m.waitForTimeout(250);
      assert.strictEqual(await t.ev(() => window.__t.micOn()), false, 'le micro ne reste pas ouvert');
    }],
    ['micro refusé', { mic: 'refus' }, async (t) => { await t.open(); await t.says('micro.*réglages'); await t.in('idle'); }],
    ['micro pris par une autre appli', { mic: 'pris' }, async (t) => { await t.open(); await t.says('autre appli'); await t.in('idle'); }],
    ['micro coupé en route', {}, async (t) => {
      await t.open();
      await t.in('listen');
      await t.ev(() => { const k = window.__t.tracks[0]; k.stop(); k.dispatchEvent(new Event('ended')); });
      await t.until(() => window.__t.tracks.length === 2 && window.__t.micOn(), 'rouvert tout seul');
      await t.in('listen');
      await t.ev(() => { window.__t.mic = 'pris'; const k = window.__t.tracks[1]; k.stop(); k.dispatchEvent(new Event('ended')); });
      await t.says('autre appli'); // un appel : dit
      await t.in('idle');
      await t.ev(() => { window.__t.mic = 'ok'; });
      await t.tap();
      await t.in('listen');
    }],
    ['micro muet : rouvert, puis dit', { mute: 1 }, async (t) => {
      await t.open();
      await t.in('listen');
      await t.until(() => window.__t.tracks.length === 2, 'rouvert');
      await t.free();
      await t.chat(1);
      await t.ev(() => { window.__t.mute = 9; window.__t.deaden(); }); // muet après la voix de Cortex, et pour de bon
      await t.answer(0);
      await t.says('rien du micro. Touche pour parler');
      await t.in('idle');
      assert.strictEqual(await t.ev(() => window.__t.micOn()), false);
      await t.ev(() => { window.__t.mute = 0; });
      await t.tap();
      await t.speak();
      await t.chat(2);
      assert.deepStrictEqual(await t.heard(), ['cortex! mots', 'cortex muet', 'cortex! mots']);
    }],
    ['un téléphone qui rend le silence par des zéros écoute quand même', {}, async (t) => {
      await t.ev(() => { window.CortexTalk.LIMITS.NOBODY_MS = 5000; });
      await t.open();
      for (let i = 1; i <= 3; i++) {
        await t.until((k) => window.__t.tracks.length === k && window.__t.micOn(), 'micro ' + i, i);
        await t.alive();
        await t.ev(() => window.__t.deaden());
      }
      await t.m.waitForTimeout(900);
      assert.deepStrictEqual([await t.phase(), await t.ev(() => window.__t.tracks.length)], ['listen', 3], 'ni boucle, ni fausse panne');
    }],
    ['silence', {}, async (t) => {
      await t.open();
      await t.says('rien entendu');
      await t.in('idle');
      assert.strictEqual(await t.ev(() => window.__t.stt.length), 0, 'un silence n\'est pas envoyé');
      assert.strictEqual(await t.ev(() => window.__t.micOn()), false, 'le micro se ferme quand Cortex n\'écoute plus');
    }],
    ['Cortex coupé en pleine réponse', { playMs: 3000 }, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => window.__t.chats[0].push('Une longue réponse. Et encore'));
      await t.in('speak');
      await t.tap();
      await t.until(() => window.__t.chats[0].aborted, 'la réponse en cours arrêtée');
      await t.speak();
      await t.chat(2);
      await t.in('think');
    }],
    ['ouvert pendant une réponse écrite', {}, async (t) => {
      await t.m.click('#chatTab');
      await t.m.fill('#q', 'Bonjour');
      await t.ev(() => document.getElementById('f').requestSubmit());
      await t.chat(1);
      await t.open();
      await t.says('je finis la réponse');
      await t.ev(() => { window.__t.chats[0].push('Salut.'); window.__t.chats[0].end(); });
      await t.in('listen');
    }],
    ['son bloqué par le téléphone', {}, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => { window.__t.play = 'bloque'; window.__t.chats[0].push('Bonjour à toi.'); window.__t.chats[0].end(); });
      await t.says('bloque le son');
      await t.in('idle');
      await t.ev(() => { window.__t.play = 'ok'; });
      await t.tap();
      await t.in('listen');
      assert.strictEqual(await t.ev(() => window.__t.played.length), 1, 'la phrase est dite après le toucher');
    }],
    ['voix du serveur en panne, puis revenue', {}, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => { window.__t.ttsMode = 'panne'; window.__t.chats[0].push('Un. Deux.'); window.__t.chats[0].end(); });
      await t.until(() => window.__t.said.join(' ') === 'Un. Deux.', 'la voix du téléphone');
      await t.in('listen');
      await t.ev(() => { window.__t.ttsMode = 'ok'; window.CortexTalk.LIMITS.RETRY_MS = 0; });
      await t.speak();
      await t.chat(2);
      await t.ev(() => { window.__t.chats[1].push('Trois.'); window.__t.chats[1].end(); });
      await t.until(() => window.__t.played.length === 1, 'la voix du serveur reprend');
    }],
    ['voix du serveur muette', { ttsMode: 'muet' }, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => { window.__t.chats[0].push('Un. Deux.'); window.__t.chats[0].end(); });
      await t.until(() => window.__t.said.join(' ') === 'Un. Deux.', 'rien de perdu, dit par le téléphone');
    }],
    ['lecteur figé', { play: 'fige' }, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => { window.__t.chats[0].push('Un. Deux.'); window.__t.chats[0].end(); });
      await t.until(() => window.__t.said.join(' ') === 'Un. Deux.', 'dit par le téléphone');
      await t.in('listen');
    }],
    ['aucune voix', { voice: false, noSynth: true }, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => { window.__t.chats[0].push('Un.'); window.__t.chats[0].end(); });
      await t.says('lis ma réponse');
    }],
    ['aucune voix, réponse qui continue', { voice: false, noSynth: true }, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => window.__t.chats[0].push('Un. Deux'));
      await t.says('lis ma réponse');
      await t.ev(() => { window.__t.chats[0].push(' trois.'); window.__t.chats[0].end(); });
      await t.m.waitForTimeout(600);
      await t.says('lis ma réponse'); // le temps de lire : pas de réécoute d'office
    }],
    ['réseau absent au réveil', {}, async (t) => {
      await t.open();
      await t.in('listen');
      await t.ev(() => { window.__t.hide(true); window.__t.down = true; window.__t.hide(false); });
      await t.in('listen');
      await t.m.waitForTimeout(150);
      await t.ev(() => { window.__t.down = false; });
      await t.speak();
      await t.chat(1);
      assert.strictEqual(await t.ev(() => window.__t.stt.length), 1, 'toujours l\'oreille du serveur');
    }],
    ['réponse longue', {}, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      const long = Array.from({ length: 40 }, (_, i) => `Voici la phrase numéro ${i} de la réponse, assez longue pour compter.`).join(' ');
      await t.ev((x) => { window.__t.chats[0].push(x); window.__t.chats[0].end(); }, long);
      await t.in('listen');
      const r = await t.ev(() => ({ tts: window.__t.tts.join(' '), max: window.__t.maxFlying, first: window.__t.tts[0].length }));
      assert.strictEqual(r.tts, long, 'tout est dit, dans l\'ordre');
      assert.ok(r.max <= 2, 'une phrase lue, une seule préparée d\'avance : ' + r.max);
      assert.ok(r.first < 120, 'la première phrase part seule, pour parler vite');
    }],
    ['réseau perdu à la transcription', { sttFail: 1 }, async (t) => {
      await t.open();
      await t.speak();
      await t.says('renvoyer ce que tu as dit');
      await t.tap();
      await t.chat(1);
      const s = await t.ev(() => window.__t.stt);
      assert.strictEqual(s.length, 2);
      assert.strictEqual(s[0], s[1], 'le même enregistrement, sans répéter');
    }],
    ['réseau perdu à la question', { chatFail: 1 }, async (t) => {
      await t.open();
      await t.speak();
      await t.says('reposer la question');
      await t.in('idle');
      await t.tap();
      await t.chat(1);
      const a = await t.ev(() => window.__t.asked);
      assert.strictEqual(a.length, 2);
      assert.strictEqual(a[1].text, a[0].text);
      assert.strictEqual(a[1].retry, true, 'à la place de la réponse ratée');
      assert.deepStrictEqual(a.map((x) => x.said), [true, true], 'dit à la voix : ce sont ses mots (lib/send-asked.js, lib/direct.js)');
      assert.strictEqual(await t.ev(() => document.querySelectorAll('#log .me').length), 1, 'la question écrite une fois');
    }],
    ['réponse vide', {}, async (t) => { await t.open(); await t.speak(); await t.chat(1); await t.ev(() => window.__t.chats[0].end()); await t.says('pas eu de réponse'); await t.in('idle'); }],
    ['réponse qui tarde', {}, async (t) => { await t.open(); await t.speak(); await t.chat(1); await t.says('plus long'); await t.in('think'); }],
    ['écran verrouillé pendant l\'écoute', {}, async (t) => {
      await t.open();
      await t.in('listen');
      await t.ev(() => window.__t.hide(true));
      await t.until(() => !window.__t.micOn(), 'le micro coupé, écran verrouillé');
      assert.strictEqual(await t.phase(), 'idle');
      await t.ev(() => window.__t.hide(false));
      await t.in('listen');
    }],
    ['écran verrouillé pendant la réponse', {}, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => window.__t.hide(true));
      await t.ev(() => window.__t.chats[0].cut());
      await t.m.waitForTimeout(200);
      assert.strictEqual(await t.ev(() => window.__t.micOn()), false, 'jamais d\'écoute écran verrouillé');
      await t.ev(() => window.__t.hide(false));
      await t.says('reposer la question');
    }],
    ['réponse finie écran verrouillé', {}, async (t) => {
      await t.open();
      await t.speak();
      await t.chat(1);
      await t.ev(() => { window.__t.hide(true); window.__t.chats[0].push('Un.'); window.__t.chats[0].end(); });
      await t.in('idle');
      assert.strictEqual(await t.ev(() => window.__t.micOn()), false, 'pas de micro ouvert en cachette');
      await t.ev(() => window.__t.hide(false));
      await t.in('listen');
    }],
    ['reconnaissance du téléphone qui ne finit jamais', { ears: false, rec: 'muet' }, async (t) => {
      await t.open();
      await t.in('listen');
      await t.ev(() => window.__t.lastRec.onresult({ results: [[{ transcript: 'Bonjour toi' }]] }));
      await t.chat(1);
      assert.strictEqual(await t.ev(() => window.__t.asked[0].text), 'Bonjour toi');
    }],
    ['iPhone : Apple après un toucher, l\'oreille de Cortex ensuite', { apple: ['Envoie un mail à Claire Perin', 'Et demain ?'], namesText: 'Envoie un mail à Claire Perrin', fixes: [{ from: 'Perin', to: 'Perrin' }] }, async (t) => {
      await t.open();
      await t.in('listen');
      assert.strictEqual(await t.m.innerText('#vear'), 'Apple écoute');
      await t.apple(1);
      await t.chat(1);
      assert.strictEqual(await t.ev(() => window.__t.named), 'Envoie un mail à Claire Perin');
      assert.strictEqual(await t.ev(() => window.__t.asked[0].text), 'Envoie un mail à Claire Perrin', 'le nom connu, bien écrit');
      assert.strictEqual(await t.m.innerText('#vnames'), 'Perrin (entendu « Perin »)', 'la correction est montrée');
      await t.shot('oreille-nom-corrige');
      assert.deepStrictEqual(await t.ev(() => [window.__t.cuts, window.__t.tracks.length, window.__t.stt.length]), [0, 0, 0], 'jamais coupée, le micro pas pris en plus');
      await t.ev(() => { window.__t.namesDown = true; });
      await t.answer(0);
      await t.free(); // rien touché
      await t.chat(2);
      assert.strictEqual(await t.m.innerText('#vear'), 'Cortex écoute');
      await t.answer(1);
      await t.in('listen');
      await t.m.click('#vear'); // « Cortex écoute » touché : Apple
      await t.apple(2);
      await t.chat(3);
      assert.strictEqual(await t.ev(() => window.__t.asked[2].text), 'Et demain ?', 'Cortex ne répond pas pour les noms : le texte tel quel');
      assert.strictEqual(await t.m.isVisible('#vnames'), false);
      assert.deepStrictEqual(await t.heard(), ['apple! mots', 'cortex mots', 'cortex quitte', 'apple! mots']);
    }],
    ['iPhone : cinq phrases de suite sans rien toucher, Apple sourde dès la 2e', { apple: ['Bonjour toi', 'sourd'] }, async (t) => {
      await t.open();
      await t.apple(1);
      await t.chat(1);
      for (let n = 2; n <= 5; n++) { await t.answer(n - 2); await t.free(); await t.chat(n); }
      assert.deepStrictEqual(await t.heard(), ['apple! mots', 'cortex mots', 'cortex mots', 'cortex mots', 'cortex mots']);
      assert.deepStrictEqual(await t.ev(() => [window.__t.sessions, window.__t.said, window.__t.asked.every((a) => a.said)]), [1, [], true], 'Apple jamais rappelée, aucune phrase d\'excuse');
    }],
    ['iPhone : Apple sourde dès la 1re, l\'oreille de Cortex en silence', { apple: ['sourd'] }, async (t) => {
      await t.ev(() => { window.CortexTalk.LIMITS.NOBODY_MS = 3000; });
      await t.open();
      await t.in('listen');
      await t.watch();
      await t.apple(1); // tu parles : rien ne vient, aucune erreur
      await t.until(() => window.__t.micOn(), 'Cortex');
      await t.m.waitForTimeout(700); // tu réfléchis : sans conséquence
      assert.deepStrictEqual([await t.lines(), await t.ev(() => window.__t.said)], [['Je t\'écoute…'], []], 'même écran, pas une phrase');
      await t.free();
      await t.chat(1);
      assert.deepStrictEqual(await t.heard(), ['apple! attente', 'cortex mots']);
      const [a, c] = await t.ev(() => window.__t.traces);
      assert.ok(a.ms >= 550 && a.ms < 1500 && a.max === 0 && c.max > 0.05 && c.events.some((e) => e[0] === 'parle'), 'la trace : durée, niveau, voix entendue');
      assert.ok(!JSON.stringify([a, c]).includes('temps'), 'jamais un mot');
      await t.answer(0);
      await t.in('listen');
      await t.m.waitForTimeout(200);
      await t.tap(); // « j'ai fini » sans avoir parlé : envoyé tel quel
      await t.chat(2);
    }],
    ['iPhone : tu parlais déjà quand Cortex a pris la suite, la phrase sans son début ne part pas', { apple: ['sourd'] }, async (t) => {
      await t.ev(() => window.__t.level(0.2));
      await t.open();
      await t.until(() => window.__t.micOn(), 'Cortex');
      await t.says('quand tu te tais');
      await t.ev(() => window.__t.level(0));
      await t.until(() => window.__t.said.some((x) => /pas eu le début/.test(x)), 'dit');
      assert.strictEqual(await t.ev(() => window.__t.asked.length), 0);
      await t.free();
      await t.chat(1);
      assert.deepStrictEqual(await t.heard(), ['apple! attente', 'cortex debut', 'cortex mots']);
    }],
    ['iPhone : un silence, Safari finit seul, puis ta phrase', { apple: ['vide'] }, async (t) => {
      await t.ev(() => { window.CortexTalk.LIMITS.NOBODY_MS = 3000; });
      await t.open();
      await t.in('listen');
      await t.watch();
      await t.m.waitForTimeout(1500);
      assert.deepStrictEqual(await t.lines(), ['Je t\'écoute…']);
      await t.free();
      await t.chat(1);
      assert.deepStrictEqual(await t.ev(() => window.__t.said), []);
    }],
    ['iPhone : personne ne parle, il s\'arrête calmement', { apple: ['sourd'] }, async (t) => {
      await t.open();
      await t.in('listen');
      await t.in('idle');
      assert.strictEqual(await t.text(), 'Touche pour parler');
      await t.m.waitForTimeout(400);
      assert.deepStrictEqual(await t.ev(() => [window.__t.sessions, window.__t.micOn(), window.__t.stt.length]), [1, false, 0], 'plus rien n\'écoute, rien d\'envoyé');
      assert.strictEqual(await t.m.locator('#voice[data-trouble]').count(), 0);
      assert.deepStrictEqual(await t.heard(), ['apple! attente', 'cortex silence']);
    }],
    ['iPhone : une longue réponse, puis tu parles ; le micro muet entre-temps est rouvert', { apple: ['Bonjour toi'], playMs: 150 }, async (t) => {
      const long = Array.from({ length: 8 }, (_, i) => `Voici la phrase numéro ${i} de la réponse, assez longue pour compter.`).join(' ');
      await t.open();
      await t.apple(1);
      await t.chat(1);
      await t.answer(0, long);
      await t.free();
      await t.chat(2);
      await t.ev(() => window.__t.deaden()); // la voix de Cortex a rendu la piste muette, toujours « active »
      const n = await t.ev(() => window.__t.tracks.length);
      await t.answer(1, long);
      await t.until((k) => window.__t.tracks.length === k + 1, 'le micro rouvert', n);
      await t.free();
      await t.chat(3);
      const last = (await t.ev(() => window.__t.traces)).at(-1);
      assert.deepStrictEqual([last.got, last.events.map((e) => e[0]).slice(0, 2)], ['mots', ['garde', 'rouvert']]);
    }],
    ['iPhone : Siri coupé, ou sans réseau : l\'oreille de Cortex tout de suite', { apple: ['refus', 'réseau'] }, async (t) => {
      await t.open();
      await t.free();
      await t.chat(1);
      await t.answer(0);
      await t.in('listen');
      await t.m.click('#vear');
      await t.until(() => window.__t.sessions === 2, 'Apple essayée');
      await t.free();
      await t.chat(2);
      assert.deepStrictEqual(await t.heard(), ['apple! refus', 'cortex mots', 'cortex quitte', 'apple! reseau', 'cortex mots']);
      assert.deepStrictEqual(await t.ev(() => window.__t.said), []);
    }],
    ['iPhone : écran verrouillé pendant qu\'Apple écoute', { apple: ['Bonjour toi'] }, async (t) => {
      await t.open();
      await t.in('listen');
      await t.ev(() => window.__t.hide(true));
      await t.until(() => !window.__t.live, 'Apple arrêtée');
      await t.m.waitForTimeout(700);
      assert.deepStrictEqual([await t.phase(), await t.ev(() => window.__t.micOn())], ['idle', false], 'rien n\'écoute, écran verrouillé');
      await t.ev(() => window.__t.hide(false)); // aucun toucher : l'oreille de Cortex
      await t.free();
      await t.chat(1);
    }],
    ['iPhone : un mail parti se dit, puis on réécoute ; jamais par-dessus ta phrase', { apple: ['Bonjour toi'] }, async (t) => {
      await t.open();
      await t.in('listen');
      await t.ev(() => { window.__t.live.onspeechstart(); talk.tell('Mail envoyé à Paul.'); });
      assert.deepStrictEqual(await t.ev(() => [window.__t.cuts, document.getElementById('voice').dataset.phase]), [0, 'listen'], 'tu parles : rien ne te coupe');
      await t.apple(1);
      await t.chat(1);
      await t.ev(() => { window.__t.chats[0].push('Bonjour.'); window.__t.chats[0].end(); });
      await t.until(() => window.__t.micOn(), 'il réécoute');
      await t.in('listen');
      await t.ev(() => talk.tell('Mail envoyé à Paul.'));
      await t.until(() => window.__t.tts.includes('Mail envoyé à Paul.'), 'dit');
      await t.free();
      await t.chat(2);
    }],
    ['iPhone : six phrases, un seul toucher ; un seul micro, ouvert dans ce toucher, jamais Apple', { apple: ['Bonjour toi'], old: true, playMs: 120 }, async (t) => {
      const long = Array.from({ length: 6 }, (_, i) => `Voici la phrase numéro ${i} de la réponse, assez longue pour compter.`).join(' ');
      await t.open();
      assert.strictEqual(await t.m.isVisible('#vear'), false);
      await t.free();
      await t.chat(1);
      await t.shot('oreille-cortex-doffice');
      for (let n = 2; n <= 6; n++) { await t.answer(n - 2, n === 3 ? long : 'Bien.'); await t.free(); await t.chat(n); }
      assert.deepStrictEqual(await t.heard(), ['cortex! mots', ...Array(5).fill('cortex mots')]);
      assert.deepStrictEqual(await t.ev(() => [window.__t.sessions, window.__t.opened, window.__t.sounds]), [0, [true], [true]], 'Apple jamais appelée, même pour essayer');
      await t.answer(5);
      await t.alive();
      await t.ev(() => talk.tell('Mail envoyé à Paul.')); // le micro reste ouvert pendant qu'il le dit
      await t.until(() => window.__t.tts.includes('Mail envoyé à Paul.'), 'dit');
      await t.free();
      await t.chat(7);
      assert.strictEqual(await t.ev(() => window.__t.opened.length), 1);
      await t.m.click('#vclose');
      assert.strictEqual(await t.ev(() => window.__t.micOn()), false, 'fermé avec la conversation');
    }],
    ['iPhone : le serveur met du temps à dire qu\'il a une oreille, le micro est quand même ouvert dans le toucher', { apple: ['Bonjour toi'], old: true }, async (t) => {
      // eslint-disable-next-line no-undef
      await t.ev(() => { vout.ears = null; const c = vout.check; vout.check = async () => { await new Promise((r) => setTimeout(r, 500)); return c(); }; });
      await t.open();
      await t.free();
      await t.chat(1);
      assert.deepStrictEqual(await t.ev(() => [window.__t.sessions, window.__t.opened, window.__t.sounds]), [0, [true], [true]]);
    }],
    ['iPhone : un niveau à zéro ne ferme pas le micro, et la bulle envoie quand même', { apple: ['Bonjour toi'], old: true, mute: 1 }, async (t) => {
      await t.ev(() => { window.CortexTalk.LIMITS.NOBODY_MS = 4000; });
      await t.open();
      await t.says('Je n.entends rien encore. Parle, puis touche la bulle');
      assert.strictEqual(await t.phase(), 'listen');
      await t.shot('oreille-niveau-zero');
      await t.tap(); // le niveau ment peut-être : l'enregistrement part
      await t.chat(1);
      await t.answer(0);
      await t.says('rien encore');
      await t.ev(() => window.__t.revive()); // le son revient : la phrase est entendue
      await t.says('^Je t.écoute');
      await t.free();
      await t.chat(2);
      assert.deepStrictEqual(await t.ev(() => [window.__t.opened, window.__t.sessions]), [[true], 0], 'le même micro');
    }],
    ['iPhone : rien du tout, dit franchement ; le toucher rouvre', { apple: ['Bonjour toi'], old: true, mute: 1 }, async (t) => {
      await t.open();
      await t.says('rien du micro. Touche pour parler');
      await t.in('idle');
      assert.strictEqual(await t.ev(() => window.__t.micOn()), false);
      await t.tap();
      await t.free();
      await t.chat(1);
      assert.deepStrictEqual(await t.heard(), ['cortex! muet', 'cortex! mots']);
      assert.deepStrictEqual(await t.ev(() => window.__t.opened), [true, true]);
    }],
    ['iPhone : appel, écran verrouillé : jamais rouvert sans toucher', { apple: ['Bonjour toi'], old: true }, async (t) => {
      await t.open();
      await t.alive();
      await t.ev(() => { const k = window.__t.tracks[0]; k.stop(); k.dispatchEvent(new Event('ended')); });
      await t.says('micro s.est coupé');
      await t.tap();
      await t.alive();
      await t.ev(() => window.__t.hide(true));
      await t.in('idle');
      assert.strictEqual(await t.ev(() => window.__t.micOn()), false, 'rien n\'écoute, écran verrouillé');
      await t.ev(() => window.__t.hide(false));
      await t.says('Touche la bulle pour parler');
      await t.tap();
      await t.free();
      await t.chat(1);
      await t.ev(() => window.__t.hide(true)); // verrouillé pendant la réponse
      await t.ev(() => window.__t.hide(false));
      await t.answer(0);
      await t.says('Touche');
      await t.in('idle');
      // une phrase corrigée part ; verrouillé juste après, pendant que le micro s'ouvre : la question continue
      await t.ev(() => { window.__t.mic = 'attend'; talk.say('Et demain ?'); window.__t.hide(true); });
      await t.chat(2);
      await t.ev(() => window.__t.hide(false));
      assert.deepStrictEqual(await t.ev(() => [window.__t.opened, window.__t.sessions]), [[true, true, true, false], 0]);
    }],
    ['iPhone : Apple ou Cortex, choisis dans « Qui m\'écoute »', { apple: ['Bonjour toi'] }, async (t) => {
      await t.open();
      await t.in('listen');
      await t.m.click('#vear'); // Apple choisie : touchée, Cortex prend, et le reste
      await t.until(() => window.__t.micOn(), 'l\'oreille de Cortex');
      assert.strictEqual(await t.m.isVisible('#vear'), false);
      await t.speak();
      await t.chat(1);
      await t.answer(0, 'Un.');
      await t.in('listen');
      const n = await t.ev(() => window.__t.sessions);
      await t.m.click('#vclose');
      await t.ev(async () => { window.__t.ears = false; await vout.check(); }); // eslint-disable-line no-undef
      await t.open();
      await t.says('oreille du serveur ne répond pas');
      assert.deepStrictEqual(await t.ev(() => [window.__t.sessions, window.__t.micOn()]), [n, false], 'même en panne : sa voix ne part pas chez Apple');
      await t.m.click('#vclose');
      await t.m.click('#today');
      await t.m.click('#more');
      await t.m.locator('#earPick').scrollIntoViewIfNeeded();
      assert.match(await t.m.innerText('#earWhy'), /rien ne va chez Apple/);
      await t.shot('oreille-reglage');
      await t.m.click('[data-ear="apple"]');
      assert.match(await t.m.innerText('#earWhy'), /peut passer par ses serveurs/);
      assert.strictEqual(await t.m.getAttribute('[data-ear="apple"]', 'aria-pressed'), 'true');
    }],
    ['iPhone sans l\'oreille de Cortex : Apple seule', { apple: ['Bonjour toi'], ears: false }, async (t) => {
      await t.open();
      await t.in('listen');
      await t.m.waitForTimeout(700); // pas de relève possible : elle écoute encore
      await t.apple(1);
      await t.chat(1);
      await t.answer(0);
      await t.says('Touche la bulle pour parler'); // sans toucher, elle n'entendrait pas : jamais « Je t'écoute »
      await t.tap();
      await t.apple(2);
      await t.chat(2);
    }],
    ['mal entendu : corriger, ou répéter', { sttText: 'Quel tan fait-il ?' }, async (t) => {
      await t.open();
      await t.in('listen');
      assert.deepStrictEqual([await t.m.isVisible('#vear'), await t.m.isVisible('#vfix')], [false, false], 'ni Apple hors d\'un iPhone qui l\'a, ni bouton sans phrase');
      await t.speak();
      await t.chat(1);
      await t.shot('oreille-entendu');
      await t.m.click('#vedits');
      await t.until(() => window.__t.chats[0].aborted, 'la réponse à la mauvaise phrase s\'arrête');
      assert.strictEqual(await t.m.inputValue('#veditText'), 'Quel tan fait-il ?');
      await t.shot('oreille-corriger');
      await t.m.fill('#veditText', 'Quel temps fait-il ?');
      await t.m.click('#vedit [type="submit"]');
      await t.chat(2);
      const a = await t.ev(() => window.__t.asked);
      assert.deepStrictEqual([a[1].text, a[1].said], ['Quel temps fait-il ?', true], 'ses mots, tapés');
      assert.strictEqual(await t.m.innerText('#vyou'), 'Quel temps fait-il ?');
      await t.m.click('#vredo');
      await t.until(() => window.__t.chats[1].aborted, 'répéter arrête la réponse');
      await t.speak();
      await t.chat(3);
      await t.ev(() => { window.__t.chats[2].event({ type: 'tool', label: 'Ajouter une tâche', write: true }); window.__t.chats[2].push('Ajouté. Voilà'); });
      await t.in('speak');
      await t.m.click('#vedits');
      await t.m.fill('#veditText', 'ajoute le pain');
      await t.m.click('#vedit [type="submit"]');
      await t.chat(4);
      assert.deepStrictEqual(await t.ev(() => [window.__t.asked[3].text, window.__t.asked[3].said]), ['Je corrige ce que tu as entendu : ajoute le pain', false], 'une carte, rien à annuler : une correction, jamais un second ajout');
    }],
    ['mal entendu, et déjà fait : corriger ou répéter le défait d\'abord', { sttText: 'Ajoute douze euros de resto' }, async (t) => {
      const spent = (id, n) => ({ id, type: 'spend', line: `Ajoutée à Mes Dépenses : resto, ${n} €`, title: 'resto', undo: true, ready: true });
      const did = (list) => t.ev((l) => { Object.assign(window.__t, { did: l, took: window.__t.took || [], running: 0 }); drawDirect({ done: l }); }, list);
      await t.open();
      await t.in('listen');
      await did([spent('avant', 5)]); // la dépense d'avant : jamais touchée
      await t.speak();
      await t.chat(1);
      await t.ev(() => window.__t.chats[0].push('Ajoutée à Mes Dépenses : resto, 12 €'));
      await did([spent('avant', 5), spent('faux', 12)]);
      await t.m.click('#vedits');
      assert.match(await t.m.innerText('#veditWhy'), /annule d'abord : « Ajoutée à Mes Dépenses : resto, 12 € »/, 'dit avant');
      assert.doesNotMatch(await t.m.innerText('#veditWhy'), /5 €/);
      await t.shot('oreille-corriger-depense');
      await t.m.fill('#veditText', 'Ajoute vingt euros de resto');
      await t.ev(() => { window.__t.stuck = true; });
      await t.m.click('#vedit [type="submit"]');
      await t.until(() => /ne répond pas.*Rien de nouveau/.test(document.getElementById('voice').parentNode.textContent) && !document.querySelector('#vedit [type="submit"]').disabled, 'pas annulé : dit');
      assert.deepStrictEqual([await t.ev(() => window.__t.asked.length), await t.m.inputValue('#veditText')], [1, 'Ajoute vingt euros de resto'], 'rien de nouveau, et sa phrase reste');
      await t.ev(() => { window.__t.stuck = false; window.__t.running = 2; }); // le serveur finit encore : attendu
      await t.m.click('#vedit [type="submit"]');
      await t.chat(2);
      assert.deepStrictEqual(await t.ev(() => [window.__t.took, window.__t.asked[1].text, window.__t.asked[1].said]), [[['faux', 1]], 'Ajoute vingt euros de resto', true], 'annulée avant, une seule fois ; ses mots tels quels');
      await did([spent('faux2', 20)]);
      assert.strictEqual(await t.m.innerText('#vredo'), 'Annuler et répéter');
      await t.m.click('#vredo');
      await t.in('listen');
      assert.deepStrictEqual(await t.ev(() => window.__t.took.map((x) => x[0])), ['faux', 'faux2']);
    }],
    ['un site à connecter : un gros bouton, puis la même conversation reprend', {}, async (t) => {
      const chat = await t.ev(() => state.chatId);
      const login = (id) => t.ev(([i, c]) => onLive({ type: 'actions', chatId: c, actions: [{ id: i, type: 'site_login', site: 'Planity', url: 'https://www.planity.com/connexion', chatId: c }] }), [id, chat]);
      const posts = [];
      await t.m.route('**/bureau?*', (r) => r.fulfill({ contentType: 'text/html', body: 'écran du serveur' }));
      await t.m.route('**/api/ai/chat?id=*', (r) => r.fulfill({ json: { id: chat, created: 1, updated: Date.now(), turns: [{ q: 'Mes rendez-vous ?', a: 'Planity te demande de te connecter.' }] } }));
      let down = true;
      await t.m.route('**/api/actions/web', (r) => { posts.push(r.request().postDataJSON()); return down ? r.abort() : r.fulfill({ json: { chatId: chat, resume: 'Je me suis connecté à Planity.' } }); });
      await t.open();
      await t.speak();
      await t.chat(1);
      await login('vieux');
      await t.ev(() => { const c = window.__t.chats[0]; c.event({ type: 'say', text: '' }); c.push('Planity te demande de te connecter.'); c.event({ type: 'say', text: 'Planity te demande de te connecter. Touche le bouton à l\'écran.' }); c.end(); });
      await t.says('Touche le bouton, ou la bulle');
      await t.m.waitForTimeout(500);
      assert.deepStrictEqual([await t.phase(), await t.ev(() => window.__t.micOn())], ['idle', false], 'micro fermé, il attend le doigt');
      assert.strictEqual(await t.m.innerText('#vdeskGo'), 'Se connecter à Planity');
      assert.strictEqual(await t.m.innerText('#vdeskHost'), 'planity.com');
      assert.strictEqual(await t.m.isVisible('#vcards'), false, '« ok » ne vaut rien ici : pas de « dis ok »');
      assert.ok((await t.m.locator('#vdeskGo').boundingBox()).height >= 60);
      await t.shot('site-voix-iphone');
      // une autre question : le bouton d'avant s'en va, et on réécoute après la réponse
      await t.tap(); await t.speak(); await t.chat(2);
      assert.strictEqual(await t.m.isVisible('#vdesk'), false);
      await t.answer(1);
      await t.in('listen');
      // de nouveau, touché pendant qu'il écoute : micro rendu, puis l'écran du serveur
      await login('neuf');
      assert.ok(await t.m.isVisible('#vdeskGo'));
      await t.ev(() => { const s = window.sessionStorage; window.addEventListener('pagehide', () => s.setItem('mic', String(window.__t.micOn()))); });
      await t.m.click('#vdeskGo');
      await t.m.waitForURL(/\/bureau\?/);
      assert.strictEqual(new URL(t.m.url()).search, `?a=neuf&c=${chat}&v=1`);
      assert.strictEqual(await t.ev(() => window.sessionStorage.getItem('mic')), 'false', 'le micro est rendu avant de partir');
      // « C'est fait » : la même conversation, le mode vocal ouvert ; Cortex ne répond pas : dit, un toucher réessaie
      await t.m.goto(new URL(`/m.html?web=neuf&c=${chat}&vocal=1`, t.m.url()).href);
      await t.says('Touche pour réessayer');
      assert.deepStrictEqual([await t.m.isVisible('#voice'), new URL(t.m.url()).search], [true, '']);
      down = false;
      await t.tap();
      await t.chat(1);
      assert.deepStrictEqual(posts, [{ id: 'neuf' }, { id: 'neuf' }]);
      const a = await t.ev(() => window.__t.asked[0]);
      assert.deepStrictEqual([a.chatId, a.text, a.said, a.context.voice], [chat, 'Je me suis connecté à Planity.', false, true], 'la suite, sans qu\'il répète, et pas prise pour ses mots');
      await t.answer(0, 'Tu as rendez-vous jeudi.');
      await t.until(() => window.__t.tts.includes('Tu as rendez-vous jeudi.'), 'la réponse est dite');
      await t.in('listen');
      await t.m.click('#vclose');
      assert.match(await t.m.innerText('#log'), /Mes rendez-vous \?[\s\S]*Tu as rendez-vous jeudi/);
    }],
    ['revenu du site, le son bloqué par l\'iPhone : rien n\'est perdu', { play: 'bloque' }, async (t) => {
      await t.chat(1);
      await t.answer(0, 'Tu as rendez-vous jeudi.');
      await t.says('bloque le son');
      await t.ev(() => { window.__t.play = 'ok'; });
      await t.tap();
      await t.until(() => window.__t.played.length >= 1, 'un toucher, et la réponse s\'entend');
      await t.in('listen');
    }, '/m.html?web=x1&vocal=1'],
    ['ouvert par Siri, sans geste', {}, async (t) => {
      await t.says('touche la bulle');
      assert.notStrictEqual(await t.phase(), 'listen', 'ne dit pas qu\'il écoute');
      await t.tap();
      await t.in('listen');
    }, '/m.html?vocal=1'],
  ];
  // quatre pages à la fois : la suite reste courte sans charger le PC
  const only = process.env.CORTEX_VOICE_SCENE;
  const todo = scenes.filter((s) => !only || s[0].includes(only));
  try {
    await Promise.all(Array.from({ length: 4 }, async () => { while (todo.length) await scene(...todo.shift()); }));
  } finally { await chrome.close(); srv.close(); }
  assert.deepStrictEqual(failed, [], failed.length + ' scène(s) en échec');
  const kept = fs.readFileSync(path.join(require(repo + '/lib/items').dataDir(vaultDir), 'voice-trace.jsonl'), 'utf8');
  assert.ok(/"ear":"cortex"/.test(kept) && !/temps|Bonjour|resto/.test(kept), 'la trace arrive au serveur, sans un mot de ce qui a été dit');
  return true;
}

(async () => {
  await server();
  const shown = await browser();
  console.log('voice mode: OK' + (shown ? '' : ' (navigateur sauté : Playwright absent)'));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
