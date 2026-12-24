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

// ---------- la reconnaissance d'Apple : ce qu'elle vaut sur ce téléphone, appris en l'essayant ----------
{
  const step = (e) => [e.step, e.bad];
  const fresh = V.earNow(null, 'iPhone A');
  assert.deepStrictEqual([...step(fresh), V.earLost(fresh)], ['plain', 0, false], 'jamais essayée : telle quelle');
  const one = V.earAfter(fresh, 'deaf');
  assert.deepStrictEqual([...step(one), V.earLost(one)], ['plain', 1, false], 'une phrase perdue : rien ne change encore');
  const two = V.earAfter(one, 'deaf');
  assert.deepStrictEqual([...step(two), V.earLost(two)], ['cue', 2, true], 'deux de suite : on le dit, et une courte phrase la réveille');
  assert.deepStrictEqual([V.earAfter(two, 'ok').bad, V.earLost(V.earAfter(two, 'ok'))], [0, false], 'elle réentend : oublié');
  assert.strictEqual(V.earLost(V.earAfter(V.earAfter(one, 'ok'), 'deaf')), false, 'pas de suite : pas compté');
  assert.deepStrictEqual(step(V.earAfter(V.earAfter(fresh, 'refused'), 'refused')), ['plain', 2], 'Siri coupé : une phrase avant n\'y changerait rien');
  assert.deepStrictEqual(step(V.earNow(two, 'iPhone A')), ['cue', 2], 'retenu');
  assert.deepStrictEqual(step(V.earNow(two, 'iPhone B')), ['plain', 0], 'l\'iPhone mis à jour : tout est à revoir');
  for (const old of [{ step: 'off', bad: 2 }, { step: 'cue', bad: 1 }]) assert.deepStrictEqual(step(V.earNow({ ua: 'iPhone A', at: Date.now(), ...old }, 'iPhone A')), ['plain', 0], 'appris d\'un silence, avant : oublié');
  assert.strictEqual(V.earNow({ ...two, step: 'autre' }, 'iPhone A').step, 'plain', 'un état illisible ne bloque rien');
}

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
  W.level = (v) => { W.lvl = v; if (gain) gain.gain.value = v * 1.414; };
  navigator.mediaDevices.getUserMedia = async () => {
    if (W.mic === 'refus') throw new DOMException('non', 'NotAllowedError');
    if (W.mic === 'pris') throw new DOMException('pris', 'NotReadableError');
    if (W.mic === 'attend') await new Promise((r) => { W.allow = r; });
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    gain = ctx.createGain();
    gain.gain.value = (W.lvl || 0) * 1.414;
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
  // 'rien' : tu parles, elle finit sans un mot ; sinon ce qu'elle comprend) ;
  // W.live : la séance ouverte ; W.cuts : celles qu'on a coupées
  if (W.apple) {
    W.sessions = 0; W.cuts = 0; W.starts = [];
    window.webkitSpeechRecognition = function R() {
      const r = this;
      const close = () => { if (W.live === r) { W.live = null; setTimeout(() => r.onend?.(), 10); } };
      r.start = () => {
        W.live = r;
        W.starts.push(Date.now());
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
        if (r.how === 'rien') { setTimeout(close, 60); return; }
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
  const srv = await require(repo + '/server').startServer({ vaultDir: fs.mkdtempSync(path.join(scratch, 'vm-')), port: 0, log: () => {} });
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
      await m.evaluate(() => { const L = window.CortexTalk?.LIMITS; if (L) Object.assign(L, { TTS_MS: 700, STALL_MS: 700, NOBODY_MS: 900, SLOW_MS: 700, REC_QUIET_MS: 400, REC_STOP_MS: 300, REC_FINAL_MS: 200, REC_AGAIN_MS: 80, CUE_MS: 400, FIX_MS: 400, WAKE_MS: 400 }); });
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
        ear: () => m.evaluate(() => { const k = JSON.parse(localStorage.getItem('cortexEarTried') || 'null'); return k && [k.step, k.bad]; }),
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
      await t.says('micro s.est coupé');
      await t.in('idle');
      await t.tap();
      await t.in('listen');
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
    ['iPhone : Apple écoute d\'abord, tour après tour', { apple: ['Envoie un mail à Claire Perin', 'Et demain ?'], namesText: 'Envoie un mail à Claire Perrin', fixes: [{ from: 'Perin', to: 'Perrin' }] }, async (t) => {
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
      await t.ev(() => { window.__t.namesDown = true; window.__t.chats[0].push('C\'est fait.'); window.__t.chats[0].end(); });
      await t.apple(2);
      await t.chat(2);
      assert.strictEqual(await t.ev(() => window.__t.asked[1].text), 'Et demain ?', 'Cortex ne répond pas pour les noms : le texte tel quel');
      assert.strictEqual(await t.m.isVisible('#vnames'), false);
      assert.deepStrictEqual(await t.ear(), ['plain', 0]);
    }],
    ['iPhone : un long silence, puis ta phrase', { apple: ['Bonjour toi'] }, async (t) => {
      await t.ev(() => { window.CortexTalk.LIMITS.NOBODY_MS = 3000; });
      await t.open();
      await t.in('listen');
      await t.watch();
      await t.m.waitForTimeout(1500); // la moitié du temps permis, comme 10 s sur 20
      assert.deepStrictEqual(await t.lines(), ['Je t\'écoute…'], 'il attend, sans rien dire');
      await t.apple(1);
      await t.chat(1);
      assert.deepStrictEqual(await t.ev(() => [window.__t.sessions, window.__t.cuts, window.__t.tracks.length, window.__t.said]), [1, 0, 0, []], 'la même écoute, celle d\'Apple');
    }],
    ['iPhone : Safari finit seul sur deux silences, on réécoute', { apple: ['vide', 'vide', 'Bonjour toi'] }, async (t) => {
      await t.ev(() => { window.CortexTalk.LIMITS.NOBODY_MS = 4000; });
      await t.open();
      await t.in('listen');
      await t.watch();
      await t.until(() => window.__t.sessions >= 3 && window.__t.live, 'troisième écoute');
      assert.deepStrictEqual(await t.lines(), ['Je t\'écoute…'], 'ni erreur, ni autre écran');
      const gaps = await t.ev(() => window.__t.starts.slice(1).map((x, i) => x - window.__t.starts[i]));
      assert.ok(gaps.every((g) => g >= 140), 'une pause entre la fin de l\'une et l\'autre : ' + gaps);
      assert.strictEqual(await t.m.innerText('#vear'), 'Apple écoute');
      await t.apple(3);
      await t.chat(1);
      assert.deepStrictEqual(await t.ev(() => [window.__t.asked[0].text, window.__t.cuts, window.__t.tracks.length, window.__t.said]), ['Bonjour toi', 0, 0, []]);
      assert.deepStrictEqual(await t.ear(), ['plain', 0]);
    }],
    ['iPhone : personne ne parle, il s\'arrête calmement', { apple: ['vide'] }, async (t) => {
      await t.open();
      await t.in('listen');
      const from = Date.now();
      await t.in('idle');
      assert.ok(Date.now() - from < 2500, 'le temps en tout, pas à chaque écoute');
      assert.strictEqual(await t.text(), 'Touche pour parler');
      const n = await t.ev(() => window.__t.sessions);
      assert.ok(n >= 2 && n <= 8, 'réécouté, sans boucle rapide : ' + n);
      await t.m.waitForTimeout(400);
      assert.deepStrictEqual([await t.ear(), await t.ev(() => window.__t.sessions), await t.ev(() => window.__t.tracks.length)], [null, n, 0], 'Apple n\'est pas jugée, et plus rien n\'écoute');
      assert.strictEqual(await t.m.locator('#voice[data-trouble]').count(), 0);
    }],
    ['iPhone : un toucher sans avoir parlé n\'apprend rien', { apple: ['sourd', 'sourd', 'Bonjour toi'], sttText: '' }, async (t) => {
      await t.ev(() => { window.CortexTalk.LIMITS.NOBODY_MS = 3000; });
      await t.open();
      await t.until(() => window.__t.live, 'Apple');
      await t.tap();
      await t.until(() => window.__t.sessions === 2 && window.__t.live, 'Apple réécoute');
      assert.deepStrictEqual([await t.phase(), await t.text()], ['listen', 'Je t\'écoute…']);
      await t.tap(); // deux de suite : Cortex écoute, mais n'entend personne non plus
      await t.until(() => window.__t.micOn(), 'Cortex');
      await t.in('listen');
      await t.tap();
      await t.until(() => window.__t.sessions === 3 && window.__t.live, 'Apple de nouveau');
      assert.strictEqual(await t.ear(), null, 'rien de retenu contre Apple');
    }],
    ['iPhone : Apple vraiment sourde, Cortex prend cette phrase', { apple: ['sourd', 'rien', 'Quel jour ?', 'sourd', 'sourd', 'sourd', 'sourd', 'sourd', 'Et demain ?'] }, async (t) => {
      const answer = (n) => t.ev((i) => { window.__t.chats[i].push('Bien.'); window.__t.chats[i].end(); }, n);
      await t.ev(() => { window.CortexTalk.LIMITS.NOBODY_MS = 4000; });
      await t.open();
      await t.apple(1); // tu parles : rien ne vient, aucune erreur ; tu touches
      await t.tap();
      await t.apple(2); // tu répètes : elle finit sans un mot
      await t.watch();
      await t.until(() => window.__t.micOn(), 'Cortex');
      await t.in('listen');
      assert.deepStrictEqual((await t.lines()).filter((x) => x !== 'Je t\'écoute…'), ['Répète, je t\'écoute.'], 'court, et rien d\'autre');
      assert.deepStrictEqual(await t.ev(() => window.__t.said), ['Répète, je t\'écoute.']);
      assert.strictEqual(await t.m.innerText('#vear'), 'Cortex écoute', 'une seule fois : pas de reproche à Apple');
      await t.speak();
      await t.chat(1);
      assert.deepStrictEqual(await t.ear(), ['plain', 1]);
      await answer(0);
      await t.apple(3); // la suivante revient à Apple
      assert.ok(await t.ev(() => !window.__t.micOn()), 'le micro rendu');
      await t.chat(2);
      assert.strictEqual(await t.ev(() => window.__t.asked[1].text), 'Quel jour ?');
      assert.deepStrictEqual(await t.ear(), ['plain', 0], 'elle entend : oublié');
      // deux phrases perdues de suite : dit à l'écran
      for (const n of [3, 4]) {
        await answer(n - 2);
        for (let k = 0; k < 2; k++) { await t.apple(4 + (n - 3) * 2 + k); await t.tap(); }
        await t.until(() => window.__t.micOn(), 'Cortex');
        await t.speak();
        await t.chat(n);
      }
      assert.strictEqual(await t.m.innerText('#vear'), 'Cortex écoute, Apple n\'entend pas');
      assert.deepStrictEqual(await t.ear(), ['cue', 2]);
      await answer(3);
      await t.apple(8); // réessayée quand même, après une courte phrase ; un seul raté suffit alors
      assert.ok(await t.ev(() => window.__t.said.some((x) => /À toi/.test(x))));
      await t.tap();
      await t.until(() => window.__t.micOn(), 'Cortex');
      await t.speak();
      await t.chat(5);
      await answer(4);
      await t.apple(9);
      await t.chat(6);
      assert.deepStrictEqual([await t.m.innerText('#vear'), await t.ear()], ['Apple écoute', ['cue', 0]], 'effacé au premier succès d\'Apple');
    }],
    ['iPhone : le réseau coupé une fois', { apple: ['réseau', 'Bonjour toi'] }, async (t) => {
      await t.open();
      await t.in('listen');
      await t.watch();
      await t.apple(2);
      await t.chat(1);
      assert.deepStrictEqual(await t.ev(() => [window.__t.asked[0].text, window.__t.tracks.length, window.__t.said]), ['Bonjour toi', 0, []]);
      assert.ok((await t.lines()).every((x) => /écoute…|réfléchis/.test(x)), 'aucun message');
    }],
    ['iPhone : le réseau coupé deux fois de suite, Cortex prend la suite', { apple: ['réseau', 'réseau', 'Et demain ?'] }, async (t) => {
      await t.open();
      await t.until(() => window.__t.micOn(), 'Cortex');
      await t.speak();
      await t.chat(1);
      assert.strictEqual(await t.ear(), null, 'le réseau n\'est pas la faute d\'Apple');
      await t.ev(() => { window.__t.chats[0].push('Un.'); window.__t.chats[0].end(); });
      await t.apple(3);
      await t.chat(2);
    }],
    ['iPhone : Siri coupé, l\'oreille de Cortex sans attendre', { apple: ['refus'] }, async (t) => {
      await t.open();
      const cortex = (k) => t.until((x) => window.__t.sessions === x && !window.__t.live && window.__t.micOn(), `${k} essais d'Apple, puis Cortex`, k); // deux essais, puis un seul par phrase
      for (let n = 1; n <= 3; n++) {
        await cortex([2, 4, 5][n - 1]);
        await t.speak();
        await t.chat(n);
        await t.ev((i) => { window.__t.chats[i].push('Un.'); window.__t.chats[i].end(); }, n - 1);
      }
      await cortex(6);
      assert.deepStrictEqual(await t.ev(() => window.__t.said), [], 'jamais « Répète » : elle n\'avait rien écouté');
      assert.strictEqual(await t.m.innerText('#vear'), 'Cortex écoute, Apple n\'entend pas');
    }],
    ['iPhone : écran verrouillé pendant qu\'Apple écoute', { apple: ['Bonjour toi'] }, async (t) => {
      await t.open();
      await t.in('listen');
      await t.ev(() => window.__t.hide(true));
      await t.until(() => !window.__t.live, 'Apple arrêtée');
      await t.m.waitForTimeout(700);
      assert.deepStrictEqual([await t.phase(), await t.ev(() => window.__t.micOn())], ['idle', false], 'rien n\'écoute, écran verrouillé');
      await t.ev(() => window.__t.hide(false));
      await t.apple(2);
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
      await t.until(() => window.__t.sessions >= 2 && window.__t.live, 'il réécoute');
      await t.ev(() => talk.tell('Mail envoyé à Paul.'));
      await t.until(() => window.__t.tts.includes('Mail envoyé à Paul.'), 'dit');
      await t.apple(3);
      await t.chat(2);
    }],
    ['iPhone : « Cortex » choisi, jamais Apple', { apple: ['Bonjour toi'] }, async (t) => {
      await t.open();
      await t.in('listen');
      await t.m.click('#vear');
      await t.until(() => window.__t.micOn(), 'l\'oreille de Cortex');
      assert.strictEqual(await t.m.innerText('#vear'), 'Cortex écoute');
      await t.shot('oreille-cortex-choisi');
      await t.speak();
      await t.chat(1);
      await t.ev(() => { window.__t.chats[0].push('Un.'); window.__t.chats[0].end(); });
      await t.in('listen');
      const n = await t.ev(() => window.__t.sessions);
      await t.m.click('#vclose');
      await t.ev(async () => { window.__t.ears = false; await vout.check(); }); // eslint-disable-line no-undef
      await t.open();
      await t.says('oreille du serveur ne répond pas');
      assert.strictEqual(await t.ev(() => window.__t.sessions), n, 'même en panne : sa voix ne part pas chez Apple');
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
  return true;
}

(async () => {
  await server();
  const shown = await browser();
  console.log('voice mode: OK' + (shown ? '' : ' (navigateur sauté : Playwright absent)'));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
