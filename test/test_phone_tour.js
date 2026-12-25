// Le tour du téléphone (public/m.html) dans Chromium : chaque écran, réuni avec les autres, sur le vrai serveur (faux
// Gmail hoodiecrow et faux SMTP, faux agenda iCloud, faux Mes Dépenses, faux assistant), jamais un vrai service.
// 1. chaque écran dans chaque taille : clair et sombre, 390 × 844, 320 × 568, paysage, texte agrandi ; plein puis vide :
//    rien ne déborde, tout ce qui se touche fait 44 px, l'action du bas est à l'écran ;
// 2. les parcours au doigt et le geste Retour ; 3. clavier ouvert, réseau coupé puis revenu, session finie ; 4. la voix.
// Sauté sans Playwright. CORTEX_TOUR_SCENE filtre les scènes, CORTEX_TOUR_SIZE les tailles ; CORTEX_SHOTS = dossier des captures.
/* global window, document, AudioContext, HTMLMediaElement, innerWidth, innerHeight, getComputedStyle, state, onLive, history -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const T = require(repo + '/public/task-parse');
const base = fs.mkdtempSync(path.join(scratch, 'phone-tour-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
const plain = (s) => 'plain:' + Buffer.from(s).toString('base64');
const b64 = (s) => `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;
const eml = ({ from, subject, date, id, text, file, to = 'moi@gmail.com' }) => Buffer.from([`From: ${from}`, `To: ${to}`, `Subject: ${b64(subject)}`, `Date: ${date.toUTCString()}`, `Message-ID: ${id}`, 'MIME-Version: 1.0',
  ...(file ? ['Content-Type: multipart/mixed; boundary=XX', '', '--XX'] : []), 'Content-Type: text/plain; charset=utf-8', '', text,
  ...(file ? ['--XX', `Content-Type: text/plain; name="${b64(file[0])}"`, `Content-Disposition: attachment; filename="${b64(file[0])}"`, 'Content-Transfer-Encoding: base64', '', Buffer.from(file[1]).toString('base64').replace(/.{76}/g, '$&\r\n'), '--XX--'] : []), ''].join('\r\n'));
const dayN = (n) => T.ymd(T.addDays(new Date(), n));
const local = (n, h, m = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m).toISOString(); };
const LONG = 'Rédiger le compte rendu de la visite du musée des Confluences avec les photos et les légendes';

// ---------- dans la page : le faux assistant, le faux micro, la fausse voix ----------
function fakes() {
  const W = (window.__t = { asked: [], chats: [], tts: [], tracks: [], heard: 'Ajoute un rendez-vous chez le dentiste', level: 0 });
  const real = window.fetch.bind(window);
  // un vrai son (un échantillon muet) : des octets vides sont refusés par le lecteur, et la page passe à la voix du téléphone
  const wav = new Uint8Array([82, 73, 70, 70, 38, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32, 16, 0, 0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 64, 31, 0, 0, 1, 0, 8, 0, 100, 97, 116, 97, 2, 0, 0, 0, 128, 128]);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url, o = {}) => {
    const p = String(url);
    if (W.down && p.startsWith('/')) throw new TypeError('Failed to fetch');
    // une écriture seulement : une lecture de fond, refusée avant le toucher, mènerait à la connexion sans lui
    if (W.out && p.startsWith('/api/') && o.method && o.method !== 'GET') return json({ error: 'Session finie.' }, 401);
    if (p === '/api/tts' && !o.method) return json({ available: true });
    if (p === '/api/stt' && !o.method) return json({ available: true });
    if (p === '/api/stt') return json({ text: W.heard });
    if (p === '/api/tts') { W.tts.push(JSON.parse(o.body).text); return new Response(new Blob([wav], { type: 'audio/wav' })); }
    if (p === '/api/ai/chat' && o.method === 'POST') {
      W.asked.push(JSON.parse(o.body));
      let c;
      const body = new ReadableStream({ start(x) { c = x; } });
      const enc = new TextEncoder();
      const chat = { ev: (e) => c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`)), end: () => c.close() };
      o.signal?.addEventListener('abort', () => { chat.aborted = true; try { c.error(new DOMException('coupé', 'AbortError')); } catch { /* déjà fini */ } });
      W.chats.push(chat);
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return real(url, o);
  };
  let gain = null;
  W.speak = (v) => { W.level = v; if (gain) gain.gain.value = v * 1.414; };
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    gain = ctx.createGain();
    gain.gain.value = W.level * 1.414;
    const out = ctx.createMediaStreamDestination();
    osc.connect(gain).connect(out);
    osc.start();
    W.tracks.push(...out.stream.getTracks());
    return out.stream;
  };
  // le lecteur : chaque son dure `playMs` et avance (sinon la page le croit figé) ; un nouveau son remplace celui d'avant
  HTMLMediaElement.prototype.play = function play() { clearTimeout(this.__fin); this.__at = Date.now(); this.__fin = setTimeout(() => { this.__at = 0; this.onended?.(); }, W.playMs || 60); return Promise.resolve(); };
  HTMLMediaElement.prototype.pause = function pause() { clearTimeout(this.__fin); this.__at = 0; };
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { configurable: true, get() { return this.__at ? (Date.now() - this.__at) / 1000 : 0; } });
  window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined;
}

(async () => {
  let pw;
  const must = process.env.CORTEX_TEST_BROWSER === '1';
  try { pw = require('./browser'); } catch (e) { if (must) throw e; console.log('phone tour: OK (sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { if (must) throw e; console.log('phone tour: OK (sauté : ' + e.message.split('\n')[0] + ')'); return; }

  // ---------- un Cortex plein ----------
  const vaultDir = path.join(base, 'plein');
  const put = (id, text) => { const f = path.join(vaultDir, id + '.md'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  put('Tâches', `# Tâches\n\n- [ ] Envoyer le dossier de logement 📅 ${dayN(-2)} ⏫\n- [ ] Résilier l'ancienne assurance 📅 ${dayN(-9)}\n- [ ] ${LONG} 📅 ${dayN(0)}\n- [ ] Appeler mamie 📅 ${dayN(0)}\n- [ ] Acheter un cadeau 📅 ${dayN(1)}\n${Array.from({ length: 14 }, (_, i) => `- [ ] Chose à faire numéro ${i + 1}\n`).join('')}`);
  put('Devoirs', `# Devoirs\n\n## Maths\n\n- [ ] Exercices 12 à 18 page 94 📅 ${dayN(0)}\n- [ ] Contrôle sur les dérivées 📅 ${dayN(8)}\n\n## Histoire\n\n- [ ] DS sur la guerre froide 📅 ${dayN(15)}\n`);
  put('Cours/Suites numériques', `# Suites numériques\n\nVoir [[Planning de janvier]] et [un site](https://exemple.fr/une/adresse/vraiment/tres/longue/qui/ne/se/coupe/pas/toute/seule).\n\n- [ ] Relire la preuve\n- [x] Apprendre la définition\n\n| Suite | Terme général | Limite | Sens de variation |\n|---|---|---|---|\n| arithmétique | u0 + nr | infinie | selon r |\n\n\`\`\`\nune ligne de code vraiment très longue qui ne tient pas dans la largeur du téléphone\n\`\`\`\n\n${'Une suite est une liste de nombres rangés dans un ordre. '.repeat(40)}\n`);
  put('Planning de janvier', '# Planning de janvier\n\nJanvier.\n');
  for (let i = 0; i < 20; i++) put(`Divers/Une note au titre assez long pour être coupé, la numéro ${i}`, `# Note ${i}\n\nDu texte.\n`);
  put('Fiches maths', '#flashcards/maths\n\nDérivée de x²::2x\n\nDérivée de ln x::1/x\n\nLa dérivée d\'un produit de deux fonctions dérivables sur un intervalle::u\'v + uv\'\n');
  put('Fiches svt', '#flashcards/svt\n\nADN::Acide désoxyribonucléique\n');
  put(`Journal/${dayN(0)}`, `# ${dayN(0)}\n\n## Notes rapides\n\n- 08:12 Penser au gâteau\n`);
  fs.mkdirSync(path.join(vaultDir, 'Papiers'), { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Papiers', 'Attestation RC.txt'), 'attestation responsabilité civile');

  const at = (days, h, m) => new Date(local(-days, h, m));
  const CLAIRE = 'Attestation à rendre avant vendredi';
  const messages = [
    { raw: eml({ from: 'moi@gmail.com', to: 'claire.durand@ecole.exemple', subject: 'Dossier', date: at(9, 9, 0), id: '<s1@gmail.com>', text: 'Bonjour' }), 'X-GM-LABELS': ['\\Sent'] },
    { raw: eml({ from: 'Claire Durand <claire.durand@ecole.exemple>', subject: CLAIRE, date: at(0, 0, 1), id: '<a1@ecole.exemple>', text: `Bonjour Camille,\n\nPeux-tu me renvoyer ton attestation avant vendredi ?\n\n${'Elle est demandée pour chaque sortie. '.repeat(30)}\n\nhttps://exemple.fr/une/adresse/vraiment/tres/longue/qui/ne/se/coupe/pas/toute/seule/du/tout\n\nClaire Durand`, file: ['Règlement des sorties et des voyages scolaires de l\'année, version définitive.txt', `Article premier. ${'Chaque élève apporte son attestation. '.repeat(60)}\nhttps://exemple.fr/une/adresse/vraiment/tres/longue/qui/ne/se/coupe/pas/toute/seule/du/tout`] }), 'X-GM-LABELS': ['\\Inbox'] },
    ...Array.from({ length: 24 }, (_, i) => ({ raw: eml({ from: `Le club de basket de Lyon et de sa région <club${i}@club.exemple>`, subject: `Match numéro ${i}, convocation et horaires du samedi`, date: at(1 + i, 9, 0), id: `<m${i}@club.exemple>`, text: `Rendez-vous ${i}` }), 'X-GM-LABELS': ['\\Inbox'] })),
  ];
  const imap = env.hoodiecrow()({ plugins: ['SPECIAL-USE', 'X-GM-EXT-1', 'UIDPLUS'], users: { 'moi@gmail.com': { password: 'testpass' } }, storage: { INBOX: { messages: [] }, '': { separator: '/', folders: { '[Gmail]': { flags: ['\\Noselect'], folders: { Brouillons: { 'special-use': '\\Drafts', messages: [] }, Corbeille: { 'special-use': '\\Trash', messages: [] }, 'Tous les messages': { 'special-use': '\\All', messages } } } } } } });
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
  let agenda = [
    { uid: 'u1', start: local(0, 0, 5), end: local(0, 23, 55), summary: 'Point avec le tuteur', location: 'Bureau 204', calendar: 'Perso' },
    { uid: 'u2', start: local(1, 10), end: local(1, 11, 30), summary: 'Dentiste', location: 'Lyon', calendar: 'Perso' },
    ...[2, 3, 4].map((n) => ({ uid: 'v' + n, start: local(n, 18), end: local(n, 20), summary: 'Entraînement de basket au gymnase municipal Bellecombe', calendar: 'Perso' })),
  ];
  fs.writeFileSync(path.join(dir, 'calendar', 'c1.json'), JSON.stringify({ synced: 1, events: agenda }));
  await new (require(repo + '/lib/mes-depenses').MesDepenses)({ dir }).connect({ url: money.url, key: WRITE });
  const { Chats } = require(repo + '/lib/chats');
  const kept = new Chats(dir);
  for (let i = 0; i < 6; i++) kept.record(`cgarde000${i}`, { q: `Une question gardée, la numéro ${i}, assez longue pour être coupée`, a: 'Voir [[Cours/Suites numériques]].', sources: [{ kind: 'note', id: 'Cours/Suites numériques', label: 'Suites numériques' }] });
  const claude = require(repo + '/lib/ai-claude');
  claude.status = async () => ({ loggedIn: true });
  claude.complete = async () => 'Bonjour Madame,\n\nVoici mon attestation.\n';
  const { startServer } = require(repo + '/server');
  const full = await startServer({ vaultDir, port: 0, log: () => {} });
  full.accounts.deps.calendar = { ...full.accounts.deps.calendar,
    syncCalDav: async () => ({ events: agenda, calendars: ['Perso'] }),
    calDavCreate: async ({ uid, ics }) => { const when = (k) => { const x = new RegExp(`${k}[^:]*:(\\d{4})(\\d\\d)(\\d\\d)T(\\d\\d)(\\d\\d)`).exec(ics); return new Date(Date.UTC(x[1], x[2] - 1, x[3], x[4], x[5])).toISOString(); }; agenda = [...agenda, { uid, start: when('DTSTART'), end: when('DTEND'), summary: /SUMMARY:(.*)/.exec(ics)[1].trim(), calendar: 'Perso' }]; },
    calDavDelete: async (o) => { agenda = agenda.filter((e) => e.uid !== o.uid); } };
  await full.accounts.sync('g1');
  assert.strictEqual(full.accounts.list()[0].error, null);
  // ---------- et un Cortex vide ----------
  const bare = path.join(base, 'vide');
  fs.mkdirSync(bare, { recursive: true });
  const none = await startServer({ vaultDir: bare, port: 0, log: () => {} });

  const shots = process.env.CORTEX_SHOTS;
  const errors = [];
  const failed = [];
  async function open({ srv = full, scheme = 'light', width = 390, height = 844, text = 0, safe = null, url = '/m.html', ...more } = {}) {
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width, height }, deviceScaleFactor: 1, colorScheme: scheme, reducedMotion: 'reduce', ...more });
    await env.browserTrust(ctx, srv);
    const m = await ctx.newPage();
    m.setDefaultTimeout(15000); // la CI, quatre pages à la fois
    m.on('pageerror', (e) => errors.push(e.message));
    await m.addInitScript(fakes);
    await m.addInitScript(() => { try { localStorage.setItem('cortex.welcome', '1'); } catch { /* */ } }); // le tout début passé : il a son essai (test_welcome)
    if (safe) await (await ctx.newCDPSession(m)).send('Emulation.setSafeAreaInsetsOverride', { insets: safe });
    await m.goto(`http://localhost:${srv.port}${url}`, { waitUntil: 'load' });
    if (text) await m.addStyleTag({ content: `html { -webkit-text-size-adjust: ${text}%; }` });
    await m.waitForSelector('#day .c-page [data-i], #day .dayvoid');
    return m;
  }
  const back = async (m) => { await m.evaluate(() => { history.back(); }); await m.waitForTimeout(120); };
  // ce qui est à l'écran : l'écran, et ce qui est par-dessus
  const where = (m) => m.evaluate(() => [state.view, ...['convs', 'review', 'nsearch', 'nread', 'voice', 'nphoto'].filter((id) => { const x = document.getElementById(id); return x && !x.hidden && x.getClientRects().length; }), ...[...document.querySelectorAll('.panel')].filter((x) => !x.hidden).map((x) => x.id)].join(' '));
  const at1 = async (m, want) => { for (let i = 0; i < 60; i++) { if (await where(m) === want) return; await m.waitForTimeout(50); } assert.strictEqual(await where(m), want); };
  const snap = async (m, name) => { if (shots) { await m.waitForTimeout(120); await m.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  const CARDS = [
    { id: 'a1', type: 'mail', to: 'hugo@exemple.fr', subject: 'Planning de janvier', body: 'Bonjour Hugo,\n\nJe suis là le 4.', canSend: true, from: 'moi@gmail.com', unknown: ['hugo@exemple.fr'] },
    { id: 'a2', type: 'event', title: 'Coiffeur', start: local(2, 15), end: local(2, 16), targets: [{ id: 'c1', label: 'iCloud' }], google: 'https://calendar.google.com/' },
  ];
  const reply = (m, ...list) => m.evaluate((l) => { const c = window.__t.chats.at(-1); for (const e of l) if (e === 'end') c.end(); else c.ev(e); }, list);
  const ask = async (m, text = 'Où en sont les suites ?') => { const n = await m.evaluate(() => window.__t.chats.length); await m.fill('#q', text); await m.click('#send'); await m.waitForFunction((k) => window.__t.chats.length > k, n); };
  const task = (m, text) => m.locator('#day .trow', { hasText: text }).first().locator('.ttext');

  // ---------- les écrans : y aller, depuis Aujourd'hui ----------
  const SCREENS = {
    // l'heure qu'il est, à deux chiffres et large, quelle que soit celle de l'essai
    jour: async (m) => { await m.evaluate(() => { for (const x of document.querySelectorAll('#day .c-now span')) x.textContent = '20:08'; }); },
    'jour-bas': async (m) => { await m.$eval('#day', (d) => { d.scrollTop = d.scrollHeight; }); },
    tache: async (m) => { await task(m, LONG.slice(0, 20)).click(); },
    'tache-texte': async (m) => { await task(m, LONG.slice(0, 20)).click(); await m.click('#daySheet [data-act=text]'); },
    rdv: async (m) => { await m.locator('#day [data-ev]', { hasText: 'Dentiste' }).first().click(); },
    'rdv-heure': async (m) => { await m.locator('#day [data-ev]', { hasText: 'Dentiste' }).first().click(); await m.click('#daySheet [data-act=time]'); },
    controle: async (m) => { await m.click('#day [data-exam]'); },
    plus: async (m) => { await m.click('#plus'); },
    'plus-tache': async (m) => { await m.click('#plus'); await m.fill('#addInput', 'DM de maths pour jeudi'); await m.waitForSelector('#addBox .c-add-got:not([hidden])'); },
    'plus-rdv': async (m) => { await m.click('#plus'); await m.fill('#addInput', 'Coiffeur demain 15h30'); await m.waitForSelector('#addBox .c-add-got:not([hidden])'); },
    'plus-depense': async (m) => { await m.click('#plus'); await m.fill('#addInput', 'café 2,50 hier'); await m.waitForSelector('#addBox .c-add-got:not([hidden])'); },
    mails: async (m) => { await m.click('#mailsTab'); await m.waitForSelector('#mlist .ml, #mlist .c-void'); },
    mail: async (m) => { await m.click('#mailsTab'); await m.locator('#mlist [data-mid]', { hasText: CLAIRE }).click(); await m.waitForSelector('#mailIn .mv-body'); },
    'piece-jointe': async (m) => { await SCREENS.mail(m); await m.click('#mailIn [data-att]'); await m.waitForSelector('#attText:not([hidden])'); },
    'mail-plus': async (m) => { await SCREENS.mail(m); await m.click('#mMore'); },
    reponse: async (m) => { await SCREENS.mail(m); await m.click('#mReply'); await m.waitForFunction(() => document.querySelector('#rToLine').textContent.includes('@')); await m.fill('#rBody', 'Bonjour Madame,\n\nVoici mon attestation.'); },
    'reponse-champs': async (m) => { await SCREENS.reponse(m); await m.click('#rToLine'); },
    'reponse-fichier': async (m) => { await SCREENS.reponse(m); await m.click('#rAttach'); await m.fill('#fq', 'attestation'); await m.waitForSelector('#flist .act'); },
    notes: async (m) => { await m.click('#notesBtn'); await m.waitForSelector('#nlist .nitem, #nlist .dnote'); },
    'note-nouvelle': async (m) => { await SCREENS.notes(m); await m.click('#nnew'); await m.fill('#wTitle', LONG); await m.fill('#wText', `${LONG} : `.repeat(12)); },
    'note-modifier': async (m) => { await SCREENS.notes(m); await m.locator('#nlist .nitem', { hasText: 'Suites numériques' }).first().click(); await m.waitForSelector('#nedit:not([hidden])'); await m.click('#nedit'); await m.waitForSelector('#writeBox:not([hidden])'); },
    'notes-lien': async (m) => { await SCREENS.notes(m); await m.fill('#q', 'https://exemple.fr/article'); },
    note: async (m) => { await SCREENS.notes(m); await m.click('#find'); await m.fill('#nq', 'suites'); await m.locator('#nfound .nitem', { hasText: 'Suites numériques' }).first().click(); await m.waitForSelector('#nbody table'); },
    recherche: async (m) => { await m.click('#find'); await m.fill('#nq', 'note'); await m.waitForSelector('#nfound .nitem .t'); await m.waitForTimeout(300); },
    'recherche-rien': async (m) => { await m.click('#find'); await m.fill('#nq', 'xylophone'); await m.waitForSelector('#nfound .c-void'); },
    valider: async (m) => { await m.evaluate(() => window.openPending()); await m.waitForTimeout(400); },
    assistant: async (m) => { await m.click('#chatTab'); await m.waitForTimeout(200); },
    'assistant-reponse': async (m) => {
      await m.click('#chatTab'); await ask(m);
      await reply(m, { type: 'tool', label: 'Cherche dans tes notes' }, { type: 'text', delta: `Tu en es à la **limite** : voir [[Cours/Suites numériques]].\n\n1. Relire la preuve\n2. Refaire l'exercice 12\n\n| Suite | Terme général | Limite |\n|---|---|---|\n| arithmétique | u0 + nr | infinie |\n\nhttps://exemple.fr/une/adresse/vraiment/tres/longue/qui/ne/se/coupe/pas` }, { type: 'sources', items: [{ kind: 'note', id: 'Cours/Suites numériques', label: 'Suites numériques' }, { kind: 'web', url: 'https://exemple.fr/', label: 'exemple.fr' }] }, 'end');
      await m.waitForSelector('.bot .srcs');
    },
    'assistant-cartes': async (m) => { await SCREENS['assistant-reponse'](m); await m.evaluate((l) => { onLive({ type: 'actions', chatId: state.chatId, actions: l }); }, CARDS); },
    conversations: async (m) => { await m.click('#chatTab'); await m.click('#chats'); await m.waitForSelector('#clist .citem, #clist .dnote'); await m.waitForTimeout(150); },
    fiches: async (m) => { await m.click('#day [data-review]'); await m.waitForSelector('#rq p, #rq *'); await m.waitForSelector('#rshow:not([hidden])'); },
    'fiches-reponse': async (m) => { await SCREENS.fiches(m); await m.click('#rshow'); },
    'fiches-paquets': async (m) => { await SCREENS.fiches(m); await m.click('#rdecks'); },
    reglages: async (m) => { await m.click('#more'); await m.waitForTimeout(200); },
    'reglages-bas': async (m) => { await m.click('#more'); await m.waitForTimeout(200); await m.$eval('#moreBox .scr', (x) => { x.scrollTop = x.scrollHeight; }); },
    calendrier: async (m) => { await m.click('#day [data-cal]'); await m.waitForSelector('#calDay .c-sec'); await m.waitForFunction(() => !document.querySelector('#calDay [aria-busy]')); },
    mois: async (m) => { await m.click('#more'); await m.click('#monthBtn'); await m.waitForSelector('.dmgrid'); },
    vu: async (m) => { await m.click('#more'); await m.click('#seeing'); await m.waitForSelector('#seenBody li'); },
    'voix-reglage': async (m) => { await m.click('#more'); await m.click('#voiceset'); await m.waitForTimeout(200); },
    sante: async (m) => { await m.click('#more'); await m.click('#healthBtn'); await m.waitForTimeout(300); },
    depense: async (m) => { await m.click('#day [data-spend-add]'); await m.waitForSelector('#spendBody input, #spendBody textarea'); await m.waitForTimeout(200); },
    voix: async (m) => { await m.click('#chatTab'); await m.click('#talk'); await m.waitForFunction(() => document.getElementById('voice').dataset.phase === 'listen'); },
    'voix-reponse': async (m) => {
      await SCREENS.voix(m);
      await m.evaluate(() => { window.__t.playMs = 60000; window.__t.speak(0.2); });
      await m.waitForTimeout(350);
      await m.click('#vorb', { force: true });
      await m.evaluate(() => window.__t.speak(0));
      await m.waitForFunction(() => window.__t.chats.length);
      await reply(m, { type: 'text', delta: 'Le rendez-vous est prêt. ' + 'Voici une réponse longue, qui doit défiler dans sa zone sans pousser les boutons hors de l\'écran. '.repeat(8) });
      await m.evaluate((l) => { onLive({ type: 'actions', chatId: state.chatId, actions: l }); }, CARDS);
      await m.waitForFunction(() => document.getElementById('voice').dataset.phase === 'speak');
      await m.waitForFunction(() => !document.getElementById('vcards').hidden).catch(() => {});
    },
  };
  const EMPTY = ['jour', 'plus', 'mails', 'notes', 'recherche-rien', 'assistant', 'conversations', 'reglages', 'calendrier', 'mois', 'valider'];

  // ce qui ne va pas à l'écran : déborde, trop petit pour un doigt, une action hors de l'écran
  const look = (m) => m.evaluate(() => {
    const bad = [];
    const name = (x) => `${x.tagName.toLowerCase()}${x.id ? '#' + x.id : ''}${x.className && typeof x.className === 'string' ? '.' + x.className.split(' ').join('.') : ''} « ${(x.innerText || x.getAttribute('aria-label') || x.value || '').replace(/\s+/g, ' ').trim().slice(0, 40)} »`;
    if (document.documentElement.scrollWidth > innerWidth) bad.push(`la page dépasse : ${document.documentElement.scrollWidth} > ${innerWidth}`);
    const over = [...document.querySelectorAll('.panel, #voice, #nphoto')].filter((x) => !x.hidden).pop();
    const root = over || document.body;
    const scrollsX = (x) => { for (let p = x.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1) return p; return null; };
    for (const x of root.querySelectorAll('*')) {
      if (!x.getClientRects().length || x.closest('svg') && x.tagName !== 'svg') continue;
      const s = getComputedStyle(x);
      if (s.visibility === 'hidden' || x.closest('.c-sr')) continue;
      const r = x.getBoundingClientRect();
      if (r.width && (r.right > innerWidth + 1 || r.left < -1) && !scrollsX(x)) bad.push(`dépasse à ${r.right > innerWidth ? 'droite' : 'gauche'} (${Math.round(r.left)} à ${Math.round(r.right)}) : ${name(x)}`);
      if (/auto|scroll/.test(s.overflowY) && x.scrollWidth > x.clientWidth + 1 && !/^(PRE|TABLE)$/.test(x.tagName) && !x.matches('.c-chips, #nkinds, .c-kinds, .c-facts, table, pre, .katex-display')) bad.push(`défile de côté : ${name(x)} ${x.scrollWidth} > ${x.clientWidth}`);
      if (x.matches('button, a[href], summary, input:not([type=file]):not([type=hidden]), textarea, select, [role=button]')) {
        const box = x.matches('input[type=checkbox], input[type=radio], input[type=date]') && x.closest('label') ? x.closest('label').getBoundingClientRect() : x.closest('.c-add') && x.matches('textarea') ? x.closest('.c-add').getBoundingClientRect() : r;
        if ((box.height < 43.5 || (box.width < 43.5 && !x.matches('.dmday, .dmgrid button, .cal-d'))) && !x.closest('p, li, td, .body, .nbody, .mv-body') && !x.matches('a.wl')) bad.push(`trop petit (${Math.round(box.width)} × ${Math.round(box.height)}) : ${name(x)}`);
      }
      // un texte coupé sans points de suspension
      if (x.matches('button, .c-chip, h1, h2') && x.scrollWidth > x.clientWidth + 2 && s.textOverflow !== 'ellipsis' && s.overflowX !== 'visible') bad.push(`texte coupé : ${name(x)}`);
    }
    // les noms des onglets l'un sur l'autre, le jour ou l'heure coupés, une case à cocher loin de son texte, la voix sous ses boutons
    const text = (x) => { const g = document.createRange(); g.selectNodeContents(x); return g.getBoundingClientRect(); };
    if (!over) {
      const tabs = [...document.querySelectorAll('#tabs .tab')].filter((x) => x.getClientRects().length).map((x) => [x, text(x)]);
      tabs.slice(1).forEach(([x, r], i) => { if (r.left < tabs[i][1].right + 1) bad.push(`se touchent : ${name(tabs[i][0])} et ${name(x)}`); });
      const h = document.getElementById('title');
      if (h.getClientRects().length && h.scrollWidth > h.clientWidth + 1) bad.push(`titre coupé : ${name(h)}`);
      for (const w of document.querySelectorAll('.c-ln .w')) if (w.getClientRects().length && w.innerText && (text(w).left < -0.5 || text(w).right > w.getBoundingClientRect().right + 8)) bad.push(`coupé dans la marge : ${name(w)}`);
    }
    for (const c of root.querySelectorAll('label input[type=checkbox]')) {
      const l = c.closest('label');
      if (!l.getClientRects().length || !l.matches('.sp-check')) continue;
      const r = c.getBoundingClientRect();
      if (r.width > 30 || r.left - l.getBoundingClientRect().left > 12) bad.push(`case mal posée (${Math.round(r.width)} de large) : ${name(l)}`);
    }
    if (over?.id === 'voice') {
      const foot = document.querySelector('.vfoot').getBoundingClientRect().top;
      for (const x of over.querySelectorAll('.vmid > *')) if (x.getClientRects().length && x.innerText !== '' && x.getBoundingClientRect().bottom > foot + 1) bad.push(`sous les boutons : ${name(x)}`);
    }
    // un mot coupé en deux dans un tableau
    for (const c of root.querySelectorAll(':is(.nbody, .bot) :is(td, th)')) if (!/\s/.test(c.textContent.trim()) && c.getClientRects().length && text(c).height > 34) bad.push(`mot coupé : ${name(c)}`);
    // l'action du bas, les onglets, la fermeture : à l'écran
    for (const x of root.querySelectorAll('.foot button, .vfoot button, #vclose, .bar button, .rfoot button, #tabs button, #send')) {
      if (!x.getClientRects().length) continue;
      const r = x.getBoundingClientRect();
      if (r.bottom > innerHeight + 1 || r.top < -1) bad.push(`hors de l'écran (${Math.round(r.top)} à ${Math.round(r.bottom)} sur ${innerHeight}) : ${name(x)}`);
    }
    return [...new Set(bad)].slice(0, 12);
  });

  const SIZES = {
    clair: {}, sombre: { scheme: 'dark' },
    petit: { width: 320, height: 568 },
    paysage: { width: 844, height: 390, safe: { top: 0, left: 47, right: 47, bottom: 21 } },
    encoche: { safe: { top: 47, left: 0, right: 0, bottom: 34 } },
    'texte-gros': { text: 150 },
    zoom: { width: 260, height: 563, scheme: 'dark' }, // « aA » de Safari à 150 %
  };
  // ---------- 2. les parcours au doigt ; chaque Retour ramène d'où l'on vient, jamais hors de Cortex avant Aujourd'hui ----------
  const backs = async (m, ...want) => { for (const w of want) { await back(m); await at1(m, w); assert.match(m.url(), /m\.html/); } };
  const read = (id) => fs.readFileSync(path.join(vaultDir, id + '.md'), 'utf8');
  const until = async (f, what, times = 100) => { for (let i = 0; i < times; i++) { if (await f()) return; await new Promise((r) => { setTimeout(r, 50); }); } assert.fail(what); };
  const told = (m, re) => m.waitForFunction((x) => new RegExp(x).test(document.getElementById('dadded').innerText + document.getElementById('toast').innerText + document.getElementById('mundoText').innerText), re.source);
  const add = async (m, text, kind) => { await m.click('#plus'); await m.fill('#addInput', text); if (kind) await m.locator('#addBox .c-kinds button', { hasText: kind }).click(); await m.click('#addBox [data-go]'); await m.waitForSelector('#addBox', { state: 'hidden' }); };
  const propose = (o) => fetch(`http://127.0.0.1:${full.port}/api/actions/propose`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', 'X-Cortex-Chat': 'ctour0001' }, body: JSON.stringify(o) }).then(async (r) => { assert.ok(r.ok, await r.text()); });
  const listening = (m) => m.waitForFunction(() => document.getElementById('voice').dataset.phase === 'listen');
  const say = async (m) => { const n = await m.evaluate(() => window.__t.chats.length); await m.evaluate(() => window.__t.speak(0.2)); await m.waitForTimeout(350); await m.click('#vorb', { force: true }); await m.evaluate(() => window.__t.speak(0)); await m.waitForFunction((k) => window.__t.chats.length > k, n); };
  const phase = (m, p) => m.waitForFunction((x) => document.getElementById('voice').dataset.phase === x, p);
  const silent = async (m) => { // fermée : plus de micro, plus un mot
    assert.strictEqual(await m.evaluate(() => window.__t.tracks.filter((t) => t.readyState === 'live').length), 0, 'le micro est rendu');
    const n = await m.evaluate(() => window.__t.tts.length); await m.waitForTimeout(400); assert.strictEqual(await m.evaluate(() => window.__t.tts.length), n, 'la voix se tait');
  };
  const WALKS = {
    async 'une tâche ajoutée, puis Retour ferme ＋'(m) {
      await add(m, 'Rendre le livre demain'); await told(m, /Tâche ajoutée/);
      assert.match(read('Tâches'), /Rendre le livre/); await at1(m, 'day');
      await m.click('#plus'); await backs(m, 'day');
      assert.strictEqual(await m.evaluate(() => history.state.depth), 0, 'rien ne reste derrière');
    },
    async 'un rendez-vous ajouté, ouvert, puis Retour'(m) {
      await add(m, 'Coiffeur demain 15h30'); await told(m, /Rendez-vous ajouté|agenda/);
      assert.ok(agenda.some((e) => e.summary === 'Coiffeur'));
      await m.locator('#day [data-ev]', { hasText: 'Coiffeur' }).first().click(); await at1(m, 'day daySheet'); await backs(m, 'day');
    },
    async 'une dépense, de ＋ puis de sa feuille'(m) {
      const n = money.db.expenses.length;
      await add(m, 'café 2,50 hier', 'Dépense'); await told(m, /[Dd]épense/); assert.strictEqual(money.db.expenses.length, n + 1);
      await m.click('#day [data-spend-add]'); await at1(m, 'day spendBox'); await m.fill('#spendBody [name=phrase]', 'pain 1,20'); await backs(m, 'day');
      await m.click('#day [data-spend-add]'); assert.strictEqual(await m.inputValue('#spendBody [name=phrase]'), 'pain 1,20', 'la saisie reste');
    },
    async 'une photo dans le journal, agrandie, puis Retour'(m) {
      const png = await require('sharp')({ create: { width: 60, height: 40, channels: 3, background: '#336699' } }).png().toBuffer();
      await m.click('#plus'); await m.setInputFiles('#addCamIn', { name: 'photo.png', mimeType: 'image/png', buffer: png });
      await until(() => /!\[\[Journal\/Photos\//.test(read(`Journal/${dayN(0)}`)), 'la photo est dans le journal');
      await at1(m, 'day'); await m.click('#notesBtn'); await m.click('#ntoday'); await at1(m, 'notes nread');
      await m.waitForFunction(() => document.querySelector('#nbody .nphoto img')?.naturalWidth); await m.click('#nbody .nphoto'); await at1(m, 'notes nread nphoto'); await backs(m, 'notes nread', 'notes', 'day');
    },
    async 'un mail lu, répondu, envoyé'(m) {
      await SCREENS.reponse(m); await at1(m, 'mails mailBox replyBox');
      await backs(m, 'mails mailBox'); assert.match(await m.innerText('#mReplyText'), /Reprendre/);
      await m.click('#mReply'); assert.match(await m.inputValue('#rBody'), /attestation/, 'le texte reste');
      const n = smtp.mails.length; await m.click('#rSend'); await until(() => smtp.mails.length === n + 1, 'le mail part après 5 s', 400);
      await m.waitForSelector('#replyBox', { state: 'hidden' }); await at1(m, 'mails mailBox'); await backs(m, 'mails', 'day');
    },
    async 'un mail, Demander, puis Retour au mail'(m) {
      await SCREENS.mail(m); await m.click('#mAsk'); await at1(m, 'chat'); await ask(m, 'Que dois-je faire ?'); await reply(m, { type: 'text', delta: 'Renvoie-la.' }, 'end');
      await backs(m, 'mails mailBox', 'mails', 'day');
      await SCREENS.mail(m); await m.click('#mAsk'); await at1(m, 'chat'); await m.evaluate(() => document.activeElement.blur()); await m.click('#notesBtn'); await at1(m, 'notes'); await backs(m, 'day'); // l'onglet touché : plus de mail derrière
    },
    async 'écrire une note, Retour à la note, puis à la liste'(m) {
      await SCREENS['note-modifier'](m); await at1(m, 'notes nread writeBox'); await backs(m, 'notes nread', 'notes', 'day');
    },
    async 'un mail, sa pièce jointe, puis Retour au mail'(m) {
      await SCREENS['piece-jointe'](m); await at1(m, 'mails mailBox attBox'); await backs(m, 'mails mailBox', 'mails', 'day');
    },
    async 'un mail, une tâche, puis Retour au mail'(m) {
      await SCREENS.mail(m); await m.click('#mMore'); await backs(m, 'mails mailBox'); await m.click('#mTask'); await at1(m, 'mails addBox mailBox'); await backs(m, 'mails mailBox', 'mails', 'day');
    },
    async 'une carte validée, puis Retour'(m) {
      await propose({ type: 'note', title: 'Fiche du tour', body: 'Un texte.' }); await propose({ type: 'note', title: 'Seconde fiche', body: 'Un texte.' });
      await m.waitForSelector('#day [data-pend]'); await m.click('#day [data-pend]'); await m.waitForSelector('#pvPile [data-main]'); await snap(m, 'clair-valider-cartes');
      assert.deepStrictEqual(await look(m), []);
      await m.click('#pendKinds [data-pend-kind="note"]'); await m.waitForFunction(() => document.querySelector('#pvPile [data-pv-kind="note"]') && !document.querySelector('.c-new')); // « Mails » s'ouvre d'abord : un expéditeur à ranger
      await m.click('#pvPile [data-main]'); await until(() => fs.existsSync(path.join(vaultDir, 'Fiche du tour.md')) || fs.existsSync(path.join(vaultDir, 'Seconde fiche.md')), 'la note est écrite'); await backs(m, 'day');
    },
    async 'une note ouverte d\'une réponse, une autre dedans, Retour, Retour'(m) {
      await SCREENS['assistant-reponse'](m); await m.click('.bot a.wl'); await at1(m, 'notes nread'); await m.waitForSelector('#nbody a.wl');
      await m.click('#nbody a.wl'); await m.waitForFunction(() => /Janvier/.test(document.getElementById('nbody').innerText)); await backs(m, 'notes nread', 'chat', 'day');
    },
    async 'une source d\'une réponse, un onglet, Retour'(m) {
      await SCREENS['assistant-reponse'](m); await m.click('.bot [data-src]'); await at1(m, 'notes nread'); await m.waitForSelector('#nbody table');
      await m.click('#nback'); await at1(m, 'chat'); await m.click('#mailsTab'); await at1(m, 'mails'); await backs(m, 'day');
    },
    async 'une vieille conversation, la liste, Retour'(m) {
      await SCREENS.conversations(m); await at1(m, 'chat convs'); await backs(m, 'chat'); await m.click('#chats'); await m.locator('#clist .citem .copen, #clist .citem button').first().click(); await at1(m, 'chat'); await m.waitForSelector('#log .me'); await backs(m, 'day');
    },
    async 'réviser jusqu\'à une réponse, les paquets, Retour'(m) {
      await SCREENS['fiches-reponse'](m); await m.locator('#rgrades button').first().click(); await m.waitForSelector('#rshow:not([hidden])'); await m.click('#rdecks'); await backs(m, 'day');
    },
    async 'chercher, ouvrir une note puis un mail, Retour garde la recherche'(m) {
      await m.click('#find'); await m.fill('#nq', 'suites'); await m.locator('#nfound .nitem', { hasText: 'Suites numériques' }).first().click(); await at1(m, 'notes nread'); await backs(m, 'notes nsearch');
      assert.strictEqual(await m.inputValue('#nq'), 'suites'); await m.fill('#nq', 'attestation'); await m.locator('#nfound .nitem', { hasText: CLAIRE }).first().click(); await at1(m, 'notes nsearch mailBox'); await backs(m, 'notes nsearch', 'day');
    },
    async 'la note d\'une tâche, le contrôle, les réglages, le mois'(m) {
      await SCREENS.tache(m); await m.click('#daySheet [data-act=note]'); await at1(m, 'notes nread'); await backs(m, 'notes', 'day');
      await SCREENS.controle(m); await at1(m, 'day daySheet'); await backs(m, 'day');
      await SCREENS.mois(m); await at1(m, 'day moreBox monthBox'); await backs(m, 'day moreBox', 'day'); await SCREENS.sante(m); await backs(m, 'day moreBox', 'day');
      assert.strictEqual(await m.evaluate(() => history.state.depth), 0);
    },
    async 'des onglets en tous sens : un seul Retour jusqu\'à Aujourd\'hui'(m) {
      for (const t of ['mailsTab', 'notesBtn', 'chatTab', 'mailsTab', 'chatTab']) { await m.click('#' + t); await m.waitForTimeout(40); }
      await backs(m, 'day'); assert.strictEqual(await m.evaluate(() => history.state.depth), 0);
    },
    // ---------- 3. le clavier, le réseau, la session ----------
    async 'le clavier ouvert : ce qui envoie reste au-dessus'(m) {
      const seen = async (sel, h) => { const r = await m.$eval(sel, (x) => { const b = x.getBoundingClientRect(); return [b.top, b.bottom]; }); assert.ok(r[0] >= -1 && r[1] <= h + 1, `${sel} : ${r} sur ${h}`); };
      const safari = (h) => m.evaluate((v) => { for (const [k, x] of [['height', v], ['offsetTop', 0]]) Object.defineProperty(window.visualViewport, k, { configurable: true, get: () => x }); window.visualViewport.dispatchEvent(new Event('resize')); }, h);
      for (const how of ['android', 'safari']) {
        const kb = async (on) => { if (how === 'android') await m.setViewportSize({ width: 390, height: on ? 480 : 844 }); else await safari(on ? 480 : 844); await m.waitForTimeout(80); };
        await m.click('#plus'); await m.fill('#addInput', 'Coiffeur demain 15h30'); await m.waitForSelector('#addBox [data-go]'); await kb(true); await snap(m, `clavier-${how}-plus`); await seen('#addInput', 480); await seen('#addBox [data-go]', 480); await kb(false); await m.click('#addClose');
        await SCREENS.reponse(m); await m.click('#rBody'); await kb(true); await snap(m, `clavier-${how}-reponse`); await seen('#rSend', 480); assert.ok((await m.$eval('#rBody', (x) => x.getBoundingClientRect().height)) > 90, 'de la place pour écrire'); await kb(false); await backs(m, 'mails mailBox', 'mails', 'day');
        await m.click('#day [data-spend-add]'); await m.click('#spendBody [name=desc]'); await kb(true); await m.$eval('#spendBody [type=submit]', (x) => x.scrollIntoView({ block: 'end' })); await seen('#spendBody [type=submit]', 480); await kb(false); await backs(m, 'day');
      }
      await m.setViewportSize({ width: 390, height: 480 }); await m.click('#chatTab'); await m.click('#q'); await m.fill('#q', 'Une\nquestion\nsur\nplusieurs\nlignes'); await seen('#send', 480); assert.ok(!(await m.isVisible('#tabs')), 'les onglets laissent la place'); await snap(m, 'clavier-assistant');
      await m.setViewportSize({ width: 844, height: 200 }); await seen('#send', 200);
    },
    async 'le réseau coupé puis revenu'(m) {
      await m.click('#mailsTab'); await m.waitForSelector('#mlist .ml'); await m.click('#today');
      await m.evaluate(() => { window.__t.down = true; window.dispatchEvent(new Event('offline')); });
      await m.click('#plus'); await m.fill('#addInput', 'Tâche hors ligne'); await m.click('#addBox [data-go]'); await m.waitForSelector('#addBox .c-add-note .c-say'); assert.strictEqual(await m.inputValue('#addInput'), 'Tâche hors ligne'); await m.click('#addClose');
      await m.click('#mailsTab'); await m.waitForTimeout(300); assert.ok(await m.$('#mlist .ml'), 'les mails déjà lus restent'); await snap(m, 'coupe-mails');
      await m.click('#notesBtn'); await m.waitForSelector('#nlist .nitem, #nlist [data-nretry]'); await snap(m, 'coupe-notes');
      await m.click('#chatTab'); const n = await m.evaluate(() => window.__t.chats.length); await m.fill('#q', 'Une question hors ligne'); await m.click('#send'); await m.waitForSelector('#log .error'); await snap(m, 'coupe-assistant');
      await m.evaluate(() => { window.__t.down = false; window.dispatchEvent(new Event('online')); });
      await m.locator('#log .error button').last().click(); await m.waitForFunction((k) => window.__t.chats.length > k, n); await reply(m, { type: 'text', delta: 'Me revoilà.' }, 'end');
      await m.click('#notesBtn'); await m.waitForSelector('#nlist .nitem'); await m.click('#today'); await m.click('#plus'); await m.click('#addBox [data-go]'); await m.waitForSelector('#addBox', { state: 'hidden' }); assert.match(read('Tâches'), /Tâche hors ligne/);
    },
    async 'la liste des notes en échec revient seule avec le réseau'(m) {
      await m.evaluate(() => { window.__t.down = true; }); await m.click('#notesBtn'); await m.waitForSelector('#nlist [data-nretry]');
      await m.evaluate(() => { window.__t.down = false; window.dispatchEvent(new Event('online')); }); await m.waitForSelector('#nlist .nitem');
    },
    async 'la case du mot de passe cache aussi les onglets'(m) {
      await m.$eval('#lockbar', (x) => { x.hidden = false; }); await m.click('#lockPw'); assert.ok(!(await m.isVisible('#tabs')));
    },
  };
  // la session finie : chaque écriture mène à la connexion, et ce qui était tapé est là au retour
  const out = (m) => m.evaluate(() => { window.__t.out = true; });
  const ENDS = {
    'une tâche cochée': async (m) => { await out(m); await m.locator('#day .trow', { hasText: 'Appeler mamie' }).first().locator('.c-ck').click(); },
    'une tâche déplacée': async (m) => { await SCREENS.tache(m); await out(m); await m.locator('#daySheet [data-due]').nth(1).click(); },
    'un rendez-vous supprimé': async (m) => { await SCREENS.rdv(m); await m.click('#daySheet [data-act=sure]'); await out(m); await m.click('#daySheet [data-act=delete]'); },
    'une fiche notée': async (m) => { await SCREENS['fiches-reponse'](m); await out(m); await m.locator('#rgrades button').first().click(); },
    'une carte de l\'assistant': async (m) => { await SCREENS['assistant-cartes'](m); await out(m); await m.locator('#log .card', { hasText: 'Coiffeur' }).locator('button', { hasText: 'iCloud' }).click(); },
    'une dépense': async (m) => { await SCREENS.depense(m); await m.fill('#spendBody [name=phrase]', 'café 2,50 hier'); await m.fill('#spendBody [name=desc]', 'café'); await m.selectOption('#spendBody [name=category]', { index: 1 }); await out(m); await m.click('#spendBody [type=submit]'); },
    'la voix': async (m) => { await SCREENS.voix(m); await m.evaluate(() => window.__t.speak(0.2)); await m.waitForTimeout(350); await m.evaluate(() => { window.__t.out = true; }); await m.click('#vorb', { force: true }); },
    'une question': async (m) => { await m.click('#chatTab'); await m.fill('#q', 'Ma question écrite'); await out(m); await m.click('#send'); return ['#chatTab', '#q', 'Ma question écrite']; },
    'une note rapide': async (m) => { await SCREENS.notes(m); await m.fill('#q', 'Mon idée écrite'); await out(m); await m.click('#send'); return ['#notesBtn', '#q', 'Mon idée écrite']; },
    'une tâche écrite': async (m) => { await m.click('#plus'); await m.fill('#addInput', 'Ma tâche écrite'); await out(m); await m.click('#addBox [data-go]'); return ['#plus', '#addInput', 'Ma tâche écrite']; },
  };
  for (const [n, f] of Object.entries(ENDS)) {
    WALKS[`session finie : ${n}`] = async (m) => {
      const kept = await f(m);
      await m.waitForURL(/login\.html/);
      if (!kept) return;
      await m.goto(`http://localhost:${full.port}/m.html`); await m.waitForSelector('#tabs', { state: 'attached' });
      if (await m.isHidden(kept[1])) await m.click(kept[0]);
      assert.strictEqual(await m.inputValue(kept[1]), kept[2]);
    };
  }
  // ---------- 4. la voix : on en sort toujours ; une carte attend le doigt ou un « ok », donc le micro se rouvre ----------
  const EXITS = { 'la croix': (m) => m.click('#vclose'), Retour: back, 'Écrire': (m) => m.click('#vtype') };
  const STATES = {
    écoute: async () => {},
    réflexion: async (m) => { await say(m); await phase(m, 'think'); },
    réponse: async (m) => { await m.evaluate(() => { window.__t.playMs = 60000; }); await say(m); await reply(m, { type: 'text', delta: 'Une phrase entière. Puis une autre encore. ' }); await phase(m, 'speak'); },
    panne: async (m) => { await m.evaluate(() => { window.__t.down = true; window.__t.speak(0.2); }); await m.waitForTimeout(350); await m.click('#vorb', { force: true }); await m.evaluate(() => window.__t.speak(0)); await m.waitForSelector('#voice[data-trouble]'); },
  };
  for (const [s, go] of Object.entries(STATES)) for (const [e, leave] of Object.entries(EXITS)) WALKS[`voix : ${s}, on sort par ${e}`] = async (m) => { await SCREENS.voix(m); await go(m); await leave(m); await at1(m, 'chat'); await silent(m); await backs(m, 'day'); };
  Object.assign(WALKS, {
    async 'voix, mains libres coupé : une carte, et le micro reste fermé'(m) {
      await SCREENS.voix(m); await m.click('#vhands'); assert.match(await m.innerText('#vhands'), /non/); await listening(m); await say(m);
      await reply(m, { type: 'text', delta: 'Le rendez-vous est prêt.' }); await m.evaluate((l) => { onLive({ type: 'actions', chatId: state.chatId, actions: l }); }, CARDS.slice(1)); await reply(m, 'end');
      await m.waitForSelector('#vcards:not([hidden])'); await phase(m, 'idle'); await silent(m);
      await m.click('#vcardsGo'); await at1(m, 'chat'); assert.ok(await m.locator('#log .card').last().isVisible()); await silent(m);
    },
    async 'voix : une carte proposée se montre au doigt'(m) {
      await SCREENS.voix(m); await say(m);
      await reply(m, { type: 'text', delta: 'Le rendez-vous est prêt.' }); await m.evaluate((l) => { onLive({ type: 'actions', chatId: state.chatId, actions: l }); }, CARDS.slice(1)); await reply(m, 'end');
      await m.waitForSelector('#vcards:not([hidden])'); await listening(m); assert.ok(await m.evaluate(() => window.__t.tracks.some((t) => t.readyState === 'live')), 'il réécoute : « ok » suffit');
      assert.match(await m.innerText('#vcardsText'), /dis « ok », ou touche-/); await snap(m, 'clair-voix-carte'); assert.deepStrictEqual(await look(m), []);
      await m.setViewportSize({ width: 844, height: 390 }); assert.deepStrictEqual(await look(m), []); await snap(m, 'paysage-voix-carte'); await m.setViewportSize({ width: 390, height: 844 });
      await m.click('#vcardsGo'); await at1(m, 'chat');
      const r = await m.locator('#log .card').last().evaluate((x) => { const b = x.getBoundingClientRect(); return [b.top, b.bottom, document.getElementById('f').getBoundingClientRect().top]; });
      assert.ok(r[0] > 0 && r[1] <= r[2] + 1, `la carte se voit : ${r}`); await silent(m);
    },
    async 'voix : une note de la réponse, puis Retour'(m) {
      await SCREENS.voix(m); await say(m); await reply(m, { type: 'text', delta: 'Voir [[Cours/Suites numériques]].' }, 'end'); await m.click('#vbot a.wl'); await at1(m, 'notes nread'); await silent(m); await backs(m, 'chat', 'day');
    },
    async 'voix : trois tours de suite, la parole coupée au second'(m) {
      await SCREENS.voix(m);
      for (let i = 0; i < 3; i++) {
        if (i === 1) await m.evaluate(() => { window.__t.playMs = 60000; });
        await say(m); await reply(m, { type: 'text', delta: `Réponse numéro ${i}, une phrase. ` });
        if (i === 1) { await phase(m, 'speak'); await m.click('#vorb', { force: true }); await m.evaluate(() => { window.__t.playMs = 60; }); } else await reply(m, 'end');
        await listening(m);
      }
      assert.strictEqual(await m.evaluate(() => window.__t.chats.length), 3); await m.click('#vclose'); await silent(m); assert.strictEqual(await m.locator('#log .me').count(), 3, 'tout reste écrit');
    },
    async 'voix : l\'écran verrouillé puis rouvert'(m) {
      const see = (v) => m.evaluate((x) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => x }); document.dispatchEvent(new Event('visibilitychange')); }, v);
      await SCREENS.voix(m); await see('hidden'); await phase(m, 'idle'); assert.match(await m.innerText('#vstate'), /pause/i); await see('visible'); await listening(m); await backs(m, 'chat'); await silent(m);
    },
  });
  const only = process.env.CORTEX_TOUR_SCENE;
  const size = process.env.CORTEX_TOUR_SIZE;
  const todo = [];
  for (const [s, o] of Object.entries(SIZES)) {
    if (size && !size.split(',').includes(s)) continue;
    for (const n of Object.keys(SCREENS)) todo.push([`${s}-${n}`, async () => { const m = await open(o); try { await SCREENS[n](m); await m.waitForTimeout(60); await snap(m, `${s}-${n}`); assert.deepStrictEqual(await look(m), []); } finally { await m.context().close(); } }]);
    for (const n of EMPTY) todo.push([`${s}-vide-${n}`, async () => { const m = await open({ ...o, srv: none }); try { await SCREENS[n](m); await m.waitForTimeout(60); await snap(m, `${s}-vide-${n}`); assert.deepStrictEqual(await look(m), []); } finally { await m.context().close(); } }]);
  }
  if (!size || size === 'aucune') for (const [n, f] of Object.entries(WALKS)) todo.push([n, async () => { const m = await open(); try { await f(m); } catch (e) { await snap(m, 'rouge-' + n.replace(/[^\p{L}\d]+/gu, '-')); throw e; } finally { await m.context().close(); } }]);
  const run = todo.filter(([n]) => !only || n.includes(only));
  const total = run.length;
  await Promise.all(Array.from({ length: 4 }, async () => { while (run.length) { const [n, f] = run.shift(); try { await f(); } catch (e) { failed.push(`${n} : ${only ? e.stack : e.message.split('\n').slice(0, 16).join('\n')}`); } } }));
  await chrome.close();
  if (failed.length || errors.length) { console.error(failed.join('\n\n')); console.error([...new Set(errors)]); console.error(`${failed.length} sur ${total} en échec`); process.exit(1); }
  console.log('phone tour: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
