// Le téléphone (public/m.html) quand la session du serveur se termine pendant une saisie : la page de connexion s'ouvre,
// et ce qui était tapé ou dit revient après, là où l'on était (registerKept de public/m/core.js). Une vraie session et une
// vraie connexion, dans Chromium en iPhone 13 ; faux Gmail et faux SMTP, faux agenda, faux Mes Dépenses, faux assistant.
// Rien ne part tout seul, rien ne part deux fois ; gardé peu de temps, jamais montré avant la connexion, effacé par
// « Verrouiller ». Sauté sans Playwright. CORTEX_KEPT_SCENE filtre les scènes, CORTEX_SHOTS = dossier des captures.
/* global window, document, AudioContext, HTMLMediaElement, PageTransitionEvent, MediaRecorder, state, checkLock -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const T = require(repo + '/public/task-parse');
const base = fs.mkdtempSync(path.join(scratch, 'phone-kept-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
const PW = 'mot de passe du serveur';
const KEY = 'cortexTyped'; // public/m/core.js
const plain = (s) => 'plain:' + Buffer.from(s).toString('base64');
const b64 = (s) => `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;
const eml = ({ from, subject, date, id, text, to = 'moi@gmail.com' }) => Buffer.from([`From: ${from}`, `To: ${to}`, `Subject: ${b64(subject)}`, `Date: ${date.toUTCString()}`, `Message-ID: ${id}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text, ''].join('\r\n'));
const withPdfs = (o, names) => { const [head, ...rest] = eml(o).toString().split('\r\nContent-Type: text/plain'); return Buffer.from([head, 'Content-Type: multipart/mixed; boundary="bb"', '', '--bb', 'Content-Type: text/plain' + rest.join(''), ...names.flatMap((n) => ['--bb', `Content-Type: application/pdf; name="${n}"`, `Content-Disposition: attachment; filename="${n}"`, 'Content-Transfer-Encoding: base64', '', Buffer.from('%PDF-1.4 essai').toString('base64')]), '--bb--', ''].join('\r\n')); };
const dayN = (n) => T.ymd(T.addDays(new Date(), n));
const local = (n, h, m = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m).toISOString(); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

// ---------- dans la page : le faux assistant, l'oreille, le micro et la voix ; W.out : la session est finie, tout va au serveur ----------
function fakes() {
  const W = (window.__t = { asked: [], stt: 0, heard: 'Rappelle-moi de rendre le livre', level: 0 });
  const real = window.fetch.bind(window);
  // un vrai son (un échantillon muet) : des octets vides sont refusés par le lecteur, et la page passe à la voix du téléphone
  const wav = new Uint8Array([82, 73, 70, 70, 38, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32, 16, 0, 0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 64, 31, 0, 0, 1, 0, 8, 0, 100, 97, 116, 97, 2, 0, 0, 0, 128, 128]);
  const json = (o) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url, o = {}) => {
    const p = String(url);
    if (W.out) return real(url, o);
    if ((p === '/api/tts' || p === '/api/stt') && !o.method) return json({ available: true });
    if (p === '/api/stt') { W.stt++; if (W.deaf) throw new TypeError('Failed to fetch'); return json({ text: W.heard }); }
    if (p === '/api/tts') return new Response(new Blob([wav], { type: 'audio/wav' }));
    if (p === '/api/ai/chat' && o.method === 'POST') {
      W.asked.push(JSON.parse(o.body));
      return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: {"type":"text","delta":"Oui."}\n\n')); c.close(); } }), { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return real(url, o);
  };
  let gain = null;
  W.speak = (v) => { W.level = v; if (gain) gain.gain.value = v * 1.414; };
  // le son vraiment enregistré : sous une machine chargée, un délai fixe touchait la bulle avant le premier morceau
  const record = MediaRecorder.prototype.start;
  MediaRecorder.prototype.start = function start(...a) {
    W.recorded = 0;
    this.addEventListener('dataavailable', (e) => { W.recorded += e.data.size; });
    return record.apply(this, a);
  };
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    gain = ctx.createGain();
    gain.gain.value = W.level * 1.414;
    const out = ctx.createMediaStreamDestination();
    osc.connect(gain).connect(out);
    osc.start();
    return out.stream;
  };
  HTMLMediaElement.prototype.play = function play() { setTimeout(() => this.onended?.(), 60); return Promise.resolve(); };
  HTMLMediaElement.prototype.pause = () => {};
  window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined;
}

(async () => {
  let pw;
  const must = process.env.CORTEX_TEST_BROWSER === '1';
  try { pw = require('./browser'); } catch (e) { if (must) throw e; console.log('phone kept: OK (sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { if (must) throw e; console.log('phone kept: OK (sauté : ' + e.message.split('\n')[0] + ')'); return; }

  // ---------- un Cortex ----------
  const vaultDir = path.join(base, 'coffre');
  const file = (id) => path.join(vaultDir, id + '.md');
  const put = (id, text) => { fs.mkdirSync(path.dirname(file(id)), { recursive: true }); fs.writeFileSync(file(id), text); };
  const read = (id) => { try { return fs.readFileSync(file(id), 'utf8'); } catch { return ''; } };
  const everything = () => fs.readdirSync(vaultDir, { recursive: true }).filter((f) => f.endsWith('.md') && !f.startsWith('_brain')).map((f) => fs.readFileSync(path.join(vaultDir, f), 'utf8')).join('\n');
  put('Tâches', `# Tâches\n\n- [ ] Appeler mamie 📅 ${dayN(0)}\n`);
  put(`Journal/${dayN(0)}`, `# ${dayN(0)}\n\n## Notes rapides\n\n- 08:12 Penser au gâteau\n`);
  const SUBJECT = 'Attestation à rendre avant vendredi';
  const messages = [
    { raw: eml({ from: 'moi@gmail.com', to: 'claire.durand@ecole.exemple', subject: 'Dossier', date: new Date(local(-9, 9)), id: '<s1@gmail.com>', text: 'Bonjour' }), 'X-GM-LABELS': ['\\Sent'] },
    { raw: withPdfs({ from: 'Claire Durand <claire.durand@ecole.exemple>', subject: SUBJECT, date: new Date(local(0, 0, 1)), id: '<a1@ecole.exemple>', text: 'Peux-tu me renvoyer ton attestation ?' }, ['programme.pdf', 'prive.pdf']), 'X-GM-LABELS': ['\\Inbox'] },
  ];
  const imap = env.hoodiecrow()({ plugins: ['SPECIAL-USE', 'X-GM-EXT-1', 'UIDPLUS'], users: { 'moi@gmail.com': { password: 'testpass' } }, storage: { INBOX: { messages: [] }, '': { separator: '/', folders: { '[Gmail]': { flags: ['\\Noselect'], folders: { Brouillons: { 'special-use': '\\Drafts', messages: [] }, 'Tous les messages': { 'special-use': '\\All', messages } } } } } } });
  await new Promise((r) => { imap.listen(0, '127.0.0.1', r); });
  const smtp = await require('./fakes/smtp').fakeSmtp();
  const { fakeApp, WRITE } = require('./fakes/mes-depenses');
  const money = await fakeApp();
  const dir = require(repo + '/lib/items').dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'calendar'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([
    { id: 'g1', type: 'gmail', label: 'Gmail', user: 'moi@gmail.com', secret: plain('testpass'), host: '127.0.0.1', port: imap.address().port, secure: false, smtpHost: '127.0.0.1', smtpPort: smtp.port, smtpSecure: false },
    { id: 'c1', type: 'caldav', label: 'iCloud', user: 'lea@exemple.fr', server: 'http://127.0.0.1:9/', secret: plain('abcd') },
  ]));
  const agenda = [{ uid: 'u2', start: local(1, 10), end: local(1, 11, 30), summary: 'Dentiste', location: 'Lyon', calendar: 'Perso' }];
  const written = [];
  fs.writeFileSync(path.join(dir, 'calendar', 'c1.json'), JSON.stringify({ synced: 1, events: agenda }));
  await new (require(repo + '/lib/mes-depenses').MesDepenses)({ dir }).connect({ url: money.url, key: WRITE });
  const { Chats } = require(repo + '/lib/chats');
  new Chats(dir).record('cgarde0001', { q: 'Une question gardée', a: 'Une réponse gardée.' });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, remote: true });
  srv.accounts.deps.calendar = { ...srv.accounts.deps.calendar, syncCalDav: async () => ({ events: agenda, calendars: ['Perso'] }), calDavCreate: async (o) => { written.push(o.ics); }, calDavUpdate: async (o) => { written.push(o); } };
  const at = `http://localhost:${srv.port}`;
  const pc = async (p, body, more = {}) => { const r = await fetch(at + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...more }, body: JSON.stringify(body) }); assert.ok(r.ok, p + ' ' + await r.clone().text()); return r.json(); };
  await pc('/api/remote/password', { password: PW });
  await srv.accounts.sync('g1');
  assert.strictEqual(srv.accounts.list().find((a) => a.id === 'g1').error, null);
  const propose = (o, chat = 'cgarde0001') => pc('/api/actions/propose', o, { 'X-Cortex-Chat': chat });

  // ---------- un téléphone, à distance : connecté par la page de connexion ----------
  const shots = process.env.CORTEX_SHOTS;
  const errors = [];
  let far = 0;
  async function login(m) {
    await m.fill('#pw', PW);
    await m.click('#go');
    await m.waitForURL(/\/m\.html/);
    await m.waitForSelector('#tabs', { state: 'attached' });
  }
  async function open() {
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], deviceScaleFactor: 1, reducedMotion: 'reduce', extraHTTPHeaders: { 'X-Forwarded-For': `100.64.1.${++far}` } });
    const m = await ctx.newPage();
    m.setDefaultTimeout(20000);
    m.on('pageerror', (e) => errors.push(e.message));
    m.posts = [];
    m.on('request', (r) => { if (r.method() === 'POST') m.posts.push({ path: new URL(r.url()).pathname, body: r.postData() }); });
    await m.addInitScript(fakes);
    await m.goto(at + '/', { waitUntil: 'load' });
    await login(m);
    await m.waitForSelector('#day .c-page [data-i], #day .dayvoid');
    return m;
  }
  // la session finit : son cookie ne vaut plus rien
  const out = async (m) => { await m.evaluate(() => { window.__t.out = true; }); await m.context().clearCookies(); };
  // un geste une fois la session finie : refusé, il mène à la connexion. Une demande de fond (la journée relue, un compte)
  // a pu être refusée juste avant et y mener déjà : le geste n'a alors plus rien à toucher, et ce qui est tapé est gardé pareil
  const last = async (m, gesture) => {
    const left = m.waitForURL(/login\.html/);
    left.catch(() => {}); // dit plus bas
    const done = gesture();
    await Promise.race([done, left.catch(() => {})]).catch(() => {}); // un geste raté sans départ : l'attente d'après le dit
    done.catch(() => {});
    await left;
  };
  // la page voit que la session est finie, et part : sa réponse n'est pas attendue, elle partirait avec elle. Une autre
  // demande refusée a pu la faire partir avant : seul compte l'écran de connexion
  const seen = async (m) => {
    await m.evaluate(() => { if (typeof checkLock === 'function') checkLock(); }).catch((e) => { if (!/context was destroyed|navigat/i.test(e.message)) throw e; });
    await m.waitForURL(/login\.html/);
  };
  const kept = (m) => m.evaluate((k) => localStorage.getItem(k), KEY);
  // la page de connexion, où rien de ce qui était tapé n'est montré, puis la connexion ; rien ne part tout seul
  const WRITES = /^\/api\/(tasks|calendar|spending\/(add|photo|send)|capture|mail\/(reply|tidy)|read-later|ai\/chat|actions)/;
  async function again(m, secret) {
    await m.waitForURL(/login\.html/);
    if (secret) assert.ok(!(await m.content()).includes(secret), 'rien de tapé sur la page de connexion');
    const raw = await kept(m);
    if (raw) assert.ok(![PW, 'cortex_session', srv.token, WRITE, 'testpass'].some((x) => raw.includes(x)), 'ni mot de passe ni jeton gardé');
    m.posts.length = 0;
    await login(m);
    await m.waitForTimeout(700);
    assert.deepStrictEqual(m.posts.filter((x) => WRITES.test(x.path) && !/"check":true/.test(x.body || '')).map((x) => x.path), [], 'rien ne part tout seul');
    assert.deepStrictEqual(await m.evaluate(() => window.__t.asked), [], 'aucune question posée toute seule');
    assert.strictEqual(await kept(m), null, 'le brouillon est rendu une fois, puis effacé');
  }
  const snap = async (m, name) => { if (shots) await m.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const told = (m, re) => m.waitForFunction((x) => new RegExp(x).test(document.getElementById('toast').innerText), re.source);
  const until = async (f, what) => { for (let i = 0; i < 200; i++) { if (await f()) return; await new Promise((r) => { setTimeout(r, 50); }); } assert.fail(what); };
  const value = (m, sel) => m.inputValue(sel);
  const becomes = async (m, sel, want) => { await m.waitForFunction(([s, v]) => document.querySelector(s)?.value === v, [sel, want]).catch(() => {}); assert.strictEqual(await value(m, sel), want); };
  const vis = (m, sel) => m.waitForSelector(sel, { state: 'visible' });
  const SP = (n) => `#spendBody [name=${n}]`;
  async function spend(m, more = {}) {
    await m.click('#day [data-spend-add]');
    await m.waitForFunction(() => document.querySelectorAll('#spendBody [name=category] option').length > 2);
    const v = { phrase: 'café 2,50 hier', amount: '12,40', date: dayN(-3), desc: 'Goûter du club', category: 'Loisirs', note: 'avec les parents', eventId: 'ev1', shared: true, myShare: '6,20', sharedWith: 'Inès', ...more };
    await m.fill(SP('phrase'), v.phrase);
    for (const n of ['amount', 'date', 'desc']) await m.fill(SP(n), v[n]);
    await m.selectOption(SP('category'), v.category);
    if (v.shared) { await m.check(SP('shared')); await m.fill(SP('myShare'), v.myShare); await m.fill(SP('sharedWith'), v.sharedWith); }
    await m.click('#spendBody summary');
    await m.selectOption(SP('eventId'), v.eventId);
    await m.fill(SP('note'), v.note);
    return v;
  }
  async function spendBack(m, v) {
    await vis(m, '#spendBox');
    await m.waitForFunction(() => document.querySelectorAll('#spendBody [name=category] option').length > 2);
    for (const [n, x] of Object.entries(v)) if (n === 'shared') assert.strictEqual(await m.isChecked(SP(n)), x); else assert.strictEqual(await value(m, SP(n)), x, n);
  }
  const sentIds = (m, p) => m.posts.filter((x) => x.path === p).map((x) => JSON.parse(x.body).id || JSON.parse(x.body).once);
  async function mail(m) { await m.click('#mailsTab'); await m.locator('#mlist [data-mid]', { hasText: SUBJECT }).click(); await vis(m, '#mReply'); }
  async function reply(m, text) { await mail(m); await m.click('#mReply'); await m.waitForFunction(() => document.querySelector('#rToLine').textContent.includes('@')); await m.fill('#rBody', text); }
  async function voice(m) { if (await m.isVisible('#chatTab')) await m.click('#chatTab'); await m.click('#talk'); await m.waitForFunction(() => document.getElementById('voice').dataset.phase === 'listen'); await m.evaluate(() => window.__t.speak(0.2)); await m.waitForFunction(() => window.__t.recorded > 0); }

  const SCENES = {
    async 'une dépense de sa feuille : tous les champs, le même numéro'(m) {
      const v = await spend(m);
      await out(m);
      await last(m, () => m.click('#spendBody [type=submit]'));
      const [id] = sentIds(m, '/api/spending/add');
      await again(m, v.desc);
      await spendBack(m, v);
      await snap(m, 'depense-revenue');
      const n = money.db.expenses.length;
      m.posts.length = 0;
      await m.click('#spendBody [type=submit]');
      await m.waitForSelector('#spendBox', { state: 'hidden' });
      assert.deepStrictEqual(sentIds(m, '/api/spending/add'), [id], 'le même numéro : le serveur ne l\'ajoute pas deux fois');
      assert.strictEqual(money.db.expenses.length, n + 1);
      // partie : une autre fin de session ne la rend pas
      await out(m);
      await seen(m);
      await again(m);
      assert.ok(await m.isHidden('#spendBox'));
    },
    async 'une dépense, la session finie par une autre demande ; « Tout effacer » l\'oublie'(m) {
      const v = await spend(m, { desc: 'Piles pour la lampe', amount: '7,10', shared: false, myShare: '', sharedWith: '' });
      await out(m);
      await seen(m);
      await again(m, v.desc);
      await spendBack(m, v);
      await m.fill(SP('phrase'), 'pain 1,20');
      assert.strictEqual(await value(m, SP('desc')), v.desc, 'la phrase ne change pas un champ déjà tapé');
      await m.click('#spendBody [data-spa=clear]');
      await out(m);
      await seen(m);
      await again(m);
      assert.strictEqual(await m.evaluate(() => document.querySelector('#spendBody [name=desc]')?.value || ''), '');
    },
    async 'une dépense écrite dont la réponse s\'est perdue, puis la session finie : une seule dans Mes Dépenses'(m) {
      await spend(m, { desc: 'Cahier perdu', amount: '3,33', shared: false });
      await m.route('**/api/spending/add', async (r) => { await r.fetch(); await r.abort(); });
      await m.click('#spendBody [type=submit]');
      await m.waitForSelector('#spendBody .spa-msg:not([hidden])');
      await m.unroute('**/api/spending/add');
      await out(m);
      await last(m, () => m.click('#spendBody [type=submit]'));
      await again(m, 'Cahier perdu');
      await m.click('#spendBody [type=submit]');
      await told(m, /déjà/);
      assert.strictEqual(money.db.expenses.filter((e) => e.desc === 'Cahier perdu').length, 1);
    },
    async 'une dépense partie, sa photo refusée : seule la photo est à reprendre'(m) {
      await spend(m, { desc: 'Ticket photo', amount: '4,44', shared: false });
      await m.setInputFiles('#spendBody [data-spa-file=gallery]', { name: 'ticket.png', mimeType: 'image/png', buffer: PNG });
      await vis(m, '#spendBody .spa-pic');
      await m.route('**/api/spending/photo', async (r) => { await m.context().clearCookies(); await r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Connexion requise."}' }); });
      await m.click('#spendBody [type=submit]');
      await m.waitForURL(/login\.html/);
      await m.unroute('**/api/spending/photo');
      await again(m, 'Ticket photo');
      await vis(m, '#spendBody .spa-after');
      assert.match(await m.innerText('#spendBody .spa-after'), /dans Mes Dépenses[\s\S]*reprends/);
      await snap(m, 'depense-photo');
      await m.setInputFiles('#spendBody [data-spa-file=gallery]', { name: 'ticket.png', mimeType: 'image/png', buffer: PNG });
      await m.waitForSelector('#spendBox', { state: 'hidden' });
      const mine = money.db.expenses.filter((e) => e.desc === 'Ticket photo');
      assert.strictEqual(mine.length, 1);
      assert.ok(money.db.photos[mine[0].id], 'la photo a rejoint la même dépense');
    },
    async '＋ : un rendez-vous, son type et ce qui a été corrigé'(m) {
      await m.click('#plus');
      await m.fill('#addInput', 'Voir le prof de piano');
      await m.click('#addBox [data-k=event]');
      for (const [f, n, v] of [['date', 'date', dayN(4)], ['time', 'time', '17:15'], ['place', 'place', 'Salle 12']]) { await m.click(`#addBox button[data-f=${f}]`); await m.fill(`#addBox [name=${n}]`, v); await m.press(`#addBox [name=${n}]`, 'Enter'); }
      const facts = await m.innerText('#addBox .c-facts');
      await out(m);
      await last(m, () => m.click('#addBox [data-go]'));
      await again(m, 'prof de piano');
      await vis(m, '#addBox');
      assert.strictEqual(await value(m, '#addInput'), 'Voir le prof de piano');
      assert.strictEqual(await m.getAttribute('#addBox [data-k=event]', 'aria-pressed'), 'true');
      await m.waitForFunction((x) => document.querySelector('#addBox .c-facts').innerText === x, facts).catch(() => {});
      assert.strictEqual(await m.innerText('#addBox .c-facts'), facts);
      await snap(m, 'plus-rendez-vous');
    },
    async '＋ : une tâche d\'un mail, écrite mais la réponse perdue : une seule ligne'(m) {
      await mail(m);
      await m.click('#mTask');
      await m.fill('#addInput', 'Rendre l\'attestation signée');
      await m.route('**/api/tasks', async (r) => { await r.fetch(); await r.abort(); });
      await m.click('#addBox [data-go]');
      await m.waitForSelector('#addBox .c-add-note .c-say');
      await m.unroute('**/api/tasks');
      await out(m);
      await last(m, () => m.click('#addBox [data-go]'));
      await again(m, 'attestation signée');
      await vis(m, '#addBox');
      await m.click('#addBox [data-go]');
      await m.waitForSelector('#addBox', { state: 'hidden' });
      const lines = everything().split('\n').filter((l) => l.includes('attestation signée'));
      assert.strictEqual(lines.length, 1, lines.join('\n'));
      assert.match(lines[0], /\[\[Mail\//, 'elle mène toujours au mail');
    },
    async 'une note rapide, dans le journal ouvert'(m) {
      await m.click('#notesBtn'); await m.click('#ntoday');
      await m.waitForFunction((d) => document.getElementById('nbody').dataset.id === 'Journal/' + d && !document.getElementById('f').hidden, dayN(0));
      await m.fill('#q', 'Idée : un exposé sur les abeilles');
      await out(m);
      await last(m, () => m.click('#send'));
      await again(m, 'abeilles');
      await vis(m, '#nread');
      await m.waitForFunction((d) => document.getElementById('nbody').dataset.id === 'Journal/' + d, dayN(0));
      await becomes(m, '#q', 'Idée : un exposé sur les abeilles');
      await vis(m, '#q');
      await m.click('#send');
      await until(() => read(`Journal/${dayN(0)}`).includes('abeilles'), 'notée');
      assert.strictEqual(read(`Journal/${dayN(0)}`).split('abeilles').length, 2);
    },
    async 'une photo du journal : la connexion s\'ouvre, sa légende revient, la photo est à reprendre'(m) {
      await m.click('#notesBtn');
      await m.fill('#q', 'Le tableau du cours');
      await out(m);
      await last(m, () => m.setInputFiles('#galIn', { name: 'tableau.png', mimeType: 'image/png', buffer: PNG }));
      await again(m, 'Le tableau du cours');
      await becomes(m, '#q', 'Le tableau du cours');
      await told(m, /photo[\s\S]*reprends-la/);
      await snap(m, 'photo-a-reprendre');
    },
    async 'une réponse à un mail : le mail, la feuille, la consigne à l\'assistant'(m) {
      await reply(m, 'Bonjour Madame,\n\nVoici mon attestation.');
      await m.fill('#rAsk', 'plus poli');
      await out(m);
      await last(m, () => m.click('#rWrite'));
      await again(m, 'Voici mon attestation');
      await vis(m, '#replyBox');
      assert.strictEqual(await value(m, '#rBody'), 'Bonjour Madame,\n\nVoici mon attestation.');
      assert.strictEqual(await value(m, '#rAsk'), 'plus poli');
      await m.waitForFunction(() => document.querySelector('#rToLine').textContent.includes('claire.durand'));
      await snap(m, 'reponse-revenue');
      await m.click('#replyClose');
      await vis(m, '#mailBox');
      assert.match(await m.innerText('#mailTitle'), /Attestation/);
      assert.strictEqual(smtp.mails.length, 0);
    },
    async 'une réponse qui partait : rien n\'est parti, elle part une fois au toucher'(m) {
      const n = smtp.mails.length;
      await reply(m, 'Je passe vous voir lundi.');
      await m.waitForFunction(() => !document.getElementById('rSend').disabled);
      await m.click('#rSend');
      await out(m);
      await again(m, 'Je passe vous voir');
      await vis(m, '#replyBox');
      assert.match(await m.innerText('#rSay'), /pas.*(envoy|parti)|session/i);
      await m.waitForTimeout(6000);
      assert.strictEqual(smtp.mails.length, n, 'le compte à rebours ne reprend pas tout seul');
      await m.waitForFunction(() => !document.getElementById('rSend').disabled);
      await m.click('#rSend');
      await until(() => smtp.mails.length > n, 'partie');
      await m.waitForSelector('#replyBox', { state: 'hidden' });
      assert.strictEqual(smtp.mails.length, n + 1);
      assert.strictEqual(await m.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('cortexReplies') || '{}')).length), 0, 'effacée une fois partie');
    },
    async 'un transfert dont seule l\'adresse est tapée ; une pièce décochée le reste'(m) {
      await mail(m);
      await m.click('#mMore'); await m.click('#mFwd');
      await m.fill('#rTo', 'papa@exemple.fr');
      await m.locator('#rParts label', { hasText: 'prive.pdf' }).click();
      const parts = () => m.locator('#rParts input').evaluateAll((l) => l.map((x) => x.checked));
      assert.deepStrictEqual(await parts(), [true, false]);
      await out(m);
      await seen(m);
      await again(m, 'papa@exemple.fr');
      await vis(m, '#replyBox');
      assert.match(await m.innerText('#replyTitle'), /Transférer/);
      await becomes(m, '#rTo', 'papa@exemple.fr');
      await m.waitForFunction(() => document.querySelectorAll('#rParts input').length === 2);
      assert.deepStrictEqual(await parts(), [true, false], 'ce qui était décoché ne part pas');
      await snap(m, 'transfert-revenu');
    },
    async 'une question à l\'assistant, et le mail dont elle parle'(m) {
      await mail(m);
      await m.click('#mAsk');
      await m.fill('#q', 'Que me demande-t-elle ?');
      await out(m);
      await last(m, () => m.click('#send'));
      await again(m, 'Que me demande');
      await becomes(m, '#q', 'Que me demande-t-elle ?');
      await vis(m, '#about');
      assert.match(await m.innerText('#about'), /Attestation/);
      await m.click('#send');
      await m.waitForFunction(() => window.__t.asked.length);
      assert.match(await m.evaluate(() => window.__t.asked[0].context.note), /^Mail\//);
    },
    async 'la voix : dite, pas encore transcrite'(m) {
      await voice(m);
      await out(m);
      await last(m, () => m.click('#vorb', { force: true }));
      await again(m);
      await becomes(m, '#q', 'Rappelle-moi de rendre le livre');
      assert.strictEqual(await m.evaluate(() => window.__t.stt), 1);
      await vis(m, '#q');
      await snap(m, 'voix-revenue');
    },
    async 'la voix : au retour, Cortex ne répond pas ; la phrase attend la prochaine ouverture'(m) {
      await voice(m);
      await out(m);
      await last(m, () => m.click('#vorb', { force: true }));
      const at0 = JSON.parse(await kept(m)).at;
      await m.addInitScript(() => { if (!sessionStorage.getItem('entend')) window.__t.deaf = true; });
      await login(m);
      await told(m, /rouvriras/);
      assert.strictEqual(JSON.parse(await kept(m)).at, at0, 'son âge ne repart pas de zéro');
      assert.strictEqual(await value(m, '#q'), '');
      await m.evaluate(() => sessionStorage.setItem('entend', '1'));
      await m.reload();
      await becomes(m, '#q', 'Rappelle-moi de rendre le livre');
      assert.strictEqual(await kept(m), null);
      assert.deepStrictEqual(await m.evaluate(() => window.__t.asked), []);
    },
    async 'la voix : transcrite, la question refusée ; ce qui était déjà dans la case reste'(m) {
      await m.click('#chatTab');
      await m.fill('#q', 'Un début écrit');
      await m.evaluate(() => { const f = window.fetch; window.fetch = (u, o = {}) => { if (u === '/api/ai/chat' && o.method === 'POST') window.__t.out = true; return f(u, o); }; });
      await voice(m);
      await m.context().clearCookies();
      await m.click('#vorb', { force: true });
      await again(m, 'rendre le livre');
      const text = await value(m, '#q');
      assert.ok(text.includes('Rappelle-moi de rendre le livre') && text.includes('Un début écrit'), text);
    },
    async 'le texte d\'une tâche et l\'heure d\'un rendez-vous, dans leur feuille'(m) {
      await m.locator('#day .trow', { hasText: 'Appeler mamie' }).first().locator('.ttext').click();
      await m.click('#daySheet [data-act=text]');
      await m.fill('#daySheet [name=text]', 'Appeler mamie pour Noël');
      await out(m);
      await last(m, () => m.click('#daySheet [type=submit]'));
      await again(m, 'mamie pour Noël');
      await vis(m, '#daySheet');
      assert.strictEqual(await value(m, '#daySheet [name=text]'), 'Appeler mamie pour Noël');
      await m.click('#daySheet [data-act=back]');
      await m.evaluate(() => { document.querySelector('#daySheet').click(); });
      await m.waitForSelector('#daySheet', { state: 'hidden' });
      await m.locator('#day [data-ev]', { hasText: 'Dentiste' }).first().click();
      await m.click('#daySheet [data-act=time]');
      await m.fill('#daySheet [name=start]', '14:20');
      await m.fill('#daySheet [name=end]', '15:05');
      await out(m);
      await seen(m);
      await again(m, '14:20');
      await vis(m, '#daySheet');
      assert.deepStrictEqual([await value(m, '#daySheet [name=start]'), await value(m, '#daySheet [name=end]')], ['14:20', '15:05']);
      assert.match(read('Tâches'), /- \[ \] Appeler mamie 📅/);
      assert.deepStrictEqual(written, []);
    },
    async 'une carte d\'« À valider » et une carte du chat, modifiées'(m) {
      const n = smtp.mails.length;
      await propose({ type: 'mail', to: 'claire.durand@ecole.exemple', subject: 'Sortie', body: 'Texte proposé.' });
      await m.evaluate(() => window.openPending());
      await m.click('#pvPile [data-pv=more]');
      await m.click('#pvPile [data-pv=edit]');
      await m.fill('#pvPile [name=body]', 'Texte que j\'ai refait.');
      await out(m);
      await seen(m);
      await again(m, 'refait');
      await vis(m, '#pvPile [name=body]');
      assert.strictEqual(await value(m, '#pvPile [name=body]'), 'Texte que j\'ai refait.');
      await snap(m, 'carte-revenue');
      await m.click('#pendBack');
      // la même, dans la conversation
      await m.click('#chatTab'); await m.click('#chats'); await m.click('#clist [data-open=cgarde0001]');
      await m.click('#log .card [data-act=more]');
      await m.click('#log .card [data-act=edit]');
      await m.fill('#log .card [data-f=body]', 'Écrit dans le chat.');
      await out(m);
      await seen(m);
      await again(m, 'dans le chat');
      await vis(m, '#log .card [data-f=body]');
      assert.strictEqual(await value(m, '#log .card [data-f=body]'), 'Écrit dans le chat.');
      assert.strictEqual(smtp.mails.length, n);
    },
    async 'trop vieux : effacé, jamais rendu'(m) {
      await m.click('#plus'); await m.fill('#addInput', 'Une vieille idée');
      await out(m);
      await last(m, () => m.click('#addBox [data-go]'));
      await m.evaluate((k) => { const v = JSON.parse(localStorage.getItem(k)); v.at -= 6.1 * 3600e3; localStorage.setItem(k, JSON.stringify(v)); }, KEY);
      await m.reload();
      assert.strictEqual(await kept(m), null, 'la page de connexion efface déjà un brouillon trop vieux');
      await again(m);
      assert.ok(await m.isHidden('#addBox'));
      await m.click('#plus');
      assert.strictEqual(await value(m, '#addInput'), '');
    },
    async 'la page rendue par Retour après la fin de session : relue'(m) {
      await Promise.all([m.waitForNavigation(), m.evaluate(() => { state.leaving = true; window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); })]);
      assert.ok(!(await m.evaluate(() => state.leaving)));
    },
    async '« Verrouiller » efface tout, après l\'avoir dit'(m) {
      await reply(m, 'Une réponse jamais finie');
      await m.click('#replyClose'); await m.click('#mailBack'); await m.click('#today');
      await m.click('#plus'); await m.fill('#addInput', 'Une idée en cours'); await m.click('#addClose');
      await m.click('#more');
      await vis(m, '#lockBtn');
      await m.click('#lockBtn');
      assert.match(await m.innerText('#lockBtn'), /effac/);
      assert.match(m.url(), /m\.html/);
      await snap(m, 'verrouiller');
      await m.click('#lockBtn');
      await m.waitForURL(/login\.html/);
      assert.deepStrictEqual(await m.evaluate(() => ['cortexTyped', 'cortexReplies'].map((k) => localStorage.getItem(k))), [null, null]);
      await login(m);
      await m.click('#plus');
      assert.strictEqual(await value(m, '#addInput'), '');
      await m.click('#addClose'); await m.click('#mailsTab');
      await m.waitForSelector('#mlist [data-mid]');
      assert.strictEqual(await m.locator('#mlist [data-kept]').count(), 0);
    },
    async 'une autre personne se connecte ici : rien ne lui est montré'(m) {
      let me = 'Camille';
      await m.route('**/hub/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ user: me.toLowerCase(), label: me }) }));
      await m.reload();
      await m.waitForFunction(() => document.getElementById('hubLine').textContent === 'Camille');
      await m.click('#plus'); await m.fill('#addInput', 'Le secret de Camille');
      await out(m);
      await last(m, () => m.click('#addBox [data-go]'));
      me = 'Sacha';
      await again(m, 'secret de Camille');
      await m.waitForTimeout(500);
      assert.ok(await m.isHidden('#addBox'));
      assert.ok(!(await m.evaluate(() => document.querySelector('#addInput').value + JSON.stringify(localStorage))).includes('Camille'));
    },
  };
  const only = process.env.CORTEX_KEPT_SCENE;
  const failed = [];
  const list = Object.entries(SCENES).filter(([n]) => !only || n.includes(only));
  for (const [n, f] of list) { // l'une après l'autre : elles comptent les mails et les dépenses
    const m = await open();
    try { await f(m); } catch (e) { await snap(m, 'rouge-' + n.replace(/[^\p{L}\d]+/gu, '-').slice(0, 50)); failed.push(`${n} : ${only ? e.stack : e.message.split('\n').slice(0, 8).join('\n')}`); } finally { await m.context().close(); }
  }
  await chrome.close();
  if (failed.length || errors.length || !list.length) { console.error(failed.join('\n\n')); console.error([...new Set(errors)]); console.error(`${failed.length} sur ${list.length} en échec`); process.exit(1); }
  console.log('phone kept: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
