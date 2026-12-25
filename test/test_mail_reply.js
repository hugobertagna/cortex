// L'écran Mails du PC (public/app/mails.js) dans Chromium, contre un faux Gmail (hoodiecrow, faux SMTP) et une boîte
// copiée par un PC : une réponse ne part qu'au clic et jamais deux fois, un doute est dit et jamais renvoyé seul, une
// adresse nouvelle se confirme avant, le texte ne se perd pas, une boîte occupée est réessayée, un mail piégé ne charge
// rien. Jamais un vrai service, jamais le vrai Claude. CORTEX_SHOTS : dossier où garder des captures.
/* global document, window, state, getComputedStyle, goScreen, openNote, MAIL_WAIT, ml, loadMails, innerHeight */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'mail-reply-'));
const inbox = path.join(base, 'pc-in'); const outbox = path.join(base, 'pc-out');
Object.assign(process.env, { CORTEX_DATA_DIR: path.join(base, 'data'), CORTEX_PCMAIL_DIR: inbox, CORTEX_PCMAIL_OUTBOX: outbox });
delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('écran Mails : sauté, ' + why);
};
const plain = (s) => 'plain:' + Buffer.from(s).toString('base64');
const until = async (fn, what, ms = 8000) => { for (const t = Date.now() + ms; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 30)); } throw new Error('attendu : ' + what); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (n, h = 9) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, 0, 0, 0); return d; };
const eml = ({ from, to = 'moi@gmail.com', cc, subject, date, id, text }) => Buffer.from([
  `From: ${from}`, `To: ${to}`, cc ? `Cc: ${cc}` : null, `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`, `Date: ${date.toUTCString()}`, `Message-ID: ${id}`,
  'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text, ''].filter((l) => l !== null).join('\r\n'));

(async () => {
  let pw;
  try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const smtp = await require('./fakes/smtp').fakeSmtp();
  const mail = (o) => ({ raw: eml(o), 'X-GM-LABELS': [o.label || '\\Inbox'] });
  const messages = [
    mail({ from: 'moi@gmail.com', to: 'secretariat@cabinet.fr', subject: 'Prise de rendez-vous', date: day(20), id: '<s1@gmail.com>', text: 'Bonjour', label: '\\Sent' }),
    mail({ from: 'Cabinet <secretariat@cabinet.fr>', cc: 'Compta <compta@cabinet.fr>', subject: 'Votre rendez-vous', date: day(0, 0), id: '<abc@cabinet.fr>', text: 'Bonjour,\n\nPouvez-vous confirmer votre rendez-vous de jeudi à 15 h ?\n\nMerci.' }),
    mail({ from: 'Club <chef@club.fr>', subject: 'Match de samedi', date: day(1), id: '<m1@club.fr>', text: 'On joue à 14 h.' }),
    ...Array.from({ length: 64 }, (_, i) => mail({ from: `Liste <l${i}@liste.fr>`, subject: `Lettre ${i}`, date: day(3 + i), id: `<l${i}@liste.fr>`, text: `Texte ${i}` })),
  ];
  const imap = env.hoodiecrow()({ plugins: ['SPECIAL-USE', 'X-GM-EXT-1', 'UIDPLUS'], users: { 'moi@gmail.com': { password: 'testpass' } }, storage: { INBOX: { messages: [] }, '': { separator: '/', folders: { '[Gmail]': { flags: ['\\Noselect'], folders: {
    Brouillons: { 'special-use': '\\Drafts', messages: [] }, Corbeille: { 'special-use': '\\Trash', messages: [] }, 'Tous les messages': { 'special-use': '\\All', messages } } } } } } });
  await new Promise((r) => imap.listen(0, '127.0.0.1', r));
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir);
  fs.writeFileSync(path.join(vaultDir, 'Liste.txt'), 'pain, lait');
  fs.writeFileSync(path.join(vaultDir, 'Alpha.md'), '# Alpha\n');
  const { dataDir, mailItem } = require(repo + '/lib/items');
  const dir = dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'mail'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([
    { id: 'g1', type: 'gmail', label: 'Gmail', user: 'moi@gmail.com', secret: plain('testpass'), host: '127.0.0.1', port: imap.address().port, secure: false, smtpHost: '127.0.0.1', smtpPort: smtp.port, smtpSecure: false }]));
  fs.mkdirSync(path.join(inbox, 'moi@ecole.fr'), { recursive: true });
  fs.writeFileSync(path.join(inbox, 'moi@ecole.fr', '1.jsonl'), JSON.stringify({ key: 'k1', date: day(2).toISOString(), subject: 'Note de partiel', from: { name: 'Scolarité', address: 'scolarite@ecole.fr' }, to: [{ address: 'moi@ecole.fr' }], labels: ['Boîte de réception'], text: 'Ta note est en ligne.', messageId: '<n1@ecole.fr>' }) + '\n');

  const claude = require(repo + '/lib/ai-claude');
  let answer = async () => 'Bonjour,\n\nJe confirme pour jeudi.';
  let signedIn = true;
  claude.status = async () => ({ loggedIn: signedIn });
  claude.complete = (o) => answer(o);

  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const shots = process.env.CORTEX_SHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  try {
    await srv.accounts.sync('g1');
    await srv.accounts.syncPc();
    assert.deepStrictEqual(srv.accounts.list().map((a) => a.error), [null, null]);
    const trap = mailItem({ ...require('./fixtures/mails').trap, date: day(5).toISOString(), labels: ['Boîte de réception', '<b>Urgent</b>'] }, { id: 'g1', label: 'Gmail' });
    srv.vault.items.set(trap.id, trap); srv.vault._ver++;
    const idOf = (subject) => [...srv.vault.items.values()].find((x) => x.kind === 'mail' && x.mail.subject === subject)?.id;
    const rdv = idOf('Votre rendez-vous');

    const errors = [];
    const asked = []; // chaque demande de réponse, hors vérification
    const ctx = await chrome.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript(() => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', 'light'); } catch { /* */ } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => errors.push('page : ' + e.message));
    page.on('dialog', (d) => d.accept());
    page.on('request', (q) => {
      if (!q.url().startsWith(srv.url) && !/^(data|blob):/.test(q.url())) errors.push('requête : ' + q.url());
      if (q.url().endsWith('/api/mail/reply') && !q.postDataJSON().check) asked.push(q.postDataJSON());
    });
    // les attentes de la page (5 s) raccourcies, sauf là où on les mesure
    const open = async () => {
      await page.goto(srv.url + '/', { waitUntil: 'load' });
      await page.waitForFunction(() => typeof goScreen === 'function' && state.notes.length >= 2);
      await page.evaluate(() => { if (typeof MAIL_WAIT !== 'undefined') Object.assign(MAIL_WAIT, { tick: 60, archive: 700, busy: 150, lost: 100 }); });
    };
    const shown = (sel) => page.evaluate((s) => Boolean(document.querySelector(s)?.getClientRects().length), sel);
    const focus = () => page.evaluate(() => document.activeElement.id || document.activeElement.dataset.id || document.activeElement.tagName);
    const subjects = () => page.$$eval('#mlList .ml .ml-s', (l) => l.map((x) => x.textContent));
    const said = () => page.textContent('#mrSay');
    const read = async (id) => { await page.evaluate((i) => openNote(i), id); await until(() => page.evaluate((i) => state.current?.id === i && document.querySelector('#docBody .mv'), id), 'le mail ouvert'); };
    const start = async (id, text) => { await read(id); if (!await shown('#mrText')) await page.click('[data-ma="reply"]'); await until(() => page.isEnabled('#mrText'), 'la réponse'); if (text != null) await page.fill('#mrText', text); await until(() => page.isEnabled('#mrSend'), 'Envoyer'); };
    const cache = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cortex.mailDrafts')).map((k) => localStorage.getItem(k)).join(''));
    const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };

    // ---------- la liste : par jour, par pages, par boîte ----------
    await open();
    await page.click('#actMails');
    await until(async () => (await subjects()).length === 50, 'les 50 premiers mails');
    assert.strictEqual(await focus(), 'mailsTitle', 'le focus sur le titre');
    assert.deepStrictEqual((await subjects()).slice(0, 3), ['Votre rendez-vous', 'Match de samedi', 'Note de partiel']);
    assert.deepStrictEqual(await page.$$eval('#mlList .c-sec', (l) => l.map((x) => x.textContent)), ['Aujourd\'hui', 'Hier', 'Plus tôt']);
    assert.ok(!(await subjects()).includes('Prise de rendez-vous'), 'pas un mail envoyé');
    await page.$eval('#mlList', (l) => { l.scrollTop = l.scrollHeight; });
    await until(async () => (await subjects()).length === 68, 'la suite en défilant');
    assert.strictEqual(new Set(await page.$$eval('#mlList .ml', (l) => l.map((x) => x.dataset.id))).size, 68, 'chacun une fois');
    await page.click('#mlBox');
    await page.click('#frameMenu [role="menuitem"]:has-text("ecole.fr")');
    await until(async () => (await subjects()).join() === 'Note de partiel', 'une seule boîte');
    await page.click('#mlBox');
    await page.click('#frameMenu [role="menuitem"]:has-text("Toutes les boîtes")');
    await until(async () => (await subjects()).length === 50, 'toutes les boîtes');

    // ---------- au clavier : un seul arrêt, les flèches, Entrée, R ----------
    assert.strictEqual(await page.$$eval('#mlList .ml[tabindex="0"]', (l) => l.length), 1);
    await page.focus('#mlList .ml[tabindex="0"]');
    await page.keyboard.press('ArrowDown');
    assert.strictEqual(await focus(), idOf('Match de samedi'));
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await until(() => page.evaluate((i) => state.current?.id === i, rdv), 'le mail ouvert par Entrée');
    assert.strictEqual(await focus(), rdv, 'le focus reste dans la liste');
    assert.strictEqual(await page.getAttribute('#mlList .ml.sel', 'aria-current'), 'true');
    await shot('lecture');
    await page.keyboard.press('r');
    await until(async () => await focus() === 'mrText', 'le curseur dans la réponse');
    // ---------- une lettre tapée dans un champ n'est jamais un raccourci ----------
    await page.keyboard.type('erat');
    assert.strictEqual(await page.inputValue('#mrText'), 'erat');
    assert.strictEqual((await subjects())[0], 'Votre rendez-vous', 'rien d\'archivé');
    await until(async () => /secretariat@cabinet\.fr/.test(await page.textContent('#mrTo2')), 'à qui');
    assert.strictEqual(asked.length, 0, 'ouvrir et taper n\'envoie rien');

    // ---------- le texte ne se perd pas : autre mail, autre écran, page rechargée ----------
    await page.fill('#mrText', 'Je confirme, à jeudi.');
    await page.click('#mlList .ml:nth-of-type(2)');
    await until(() => page.evaluate((i) => state.current?.id === i, idOf('Match de samedi')), 'l\'autre mail');
    assert.strictEqual(await shown('#mrText'), false, 'pas de réponse commencée ici');
    await page.click('#actHome');
    await page.click('#actNotes');
    await page.click('#actMails');
    await read(rdv);
    assert.strictEqual(await page.inputValue('#mrText'), 'Je confirme, à jeudi.', 'retrouvé');
    await open();
    await page.evaluate(() => goScreen('mails'));
    await read(rdv);
    assert.strictEqual(await page.inputValue('#mrText'), 'Je confirme, à jeudi.', 'retrouvé après rechargement');
    assert.match(await page.textContent(`#mlList .ml[data-id="${rdv.replace(/"/g, '\\"')}"]`), /commencée/, 'la liste le dit');
    await pause(400);
    assert.strictEqual(asked.length, 0, 'et rien n\'est parti');

    // ---------- « Part dans 5 s » : annuler, puis un double clic ----------
    await page.evaluate(() => { MAIL_WAIT.tick = 1000; });
    await until(() => page.isEnabled('#mrSend'), 'Envoyer');
    await page.click('#mrSend');
    assert.match(await page.textContent('#mailReply .mr-ft'), /Part dans 5 s/);
    await shot('envoi');
    await until(async () => /Part dans 4 s/.test(await page.textContent('#mailReply .mr-ft')), 'le compte à rebours');
    await page.click('#mrCancel');
    await page.evaluate(() => { MAIL_WAIT.tick = 60; });
    await pause(600);
    assert.deepStrictEqual([asked.length, smtp.mails.length, await page.inputValue('#mrText')], [0, 0, 'Je confirme, à jeudi.'], 'annulé : rien, le texte reste');
    let release;
    Object.assign(smtp, { mode: 'slow', wait: new Promise((r) => { release = r; }) });
    await page.dblclick('#mrSend').catch(() => {});
    await page.evaluate(() => { document.querySelector('#mrSend')?.click(); });
    await until(() => smtp.mails.length === 1, 'le mail part');
    await page.keyboard.press('Control+Enter');
    release();
    await until(async () => /Réponse envoyée/.test(await said().catch(() => '')), 'dit');
    smtp.mode = 'ok';
    assert.deepStrictEqual([smtp.mails.length, asked.length, smtp.mails[0].to], [1, 1, ['secretariat@cabinet.fr']], 'un double clic : un mail');
    assert.ok(!(await cache()).includes('à jeudi'), 'parti : plus gardé');
    assert.strictEqual(await shown('#mrText'), false);

    // ---------- parti en changeant d'écran : il part quand même, une fois, et c'est dit ----------
    await start(rdv, 'Depuis un autre écran');
    await page.click('#mrSend');
    await page.click('#actHome');
    await until(() => smtp.mails.length === 2, 'parti');
    await until(async () => /Réponse envoyée/.test(await page.textContent('#toast')), 'dit ailleurs');
    await page.evaluate(() => goScreen('mails'));

    // ---------- réponse perdue : le même « once », donc un seul mail ----------
    let lose = 1;
    await page.route('**/api/mail/reply', async (r) => {
      if (r.request().postDataJSON().check || lose <= 0) return r.continue();
      lose--;
      await r.fetch().catch(() => null); // le serveur l'a reçue et l'a fait
      return r.abort();
    });
    await start(rdv, 'Perdue en route');
    asked.length = 0;
    await page.click('#mrSend');
    await until(async () => /Réponse envoyée/.test(await said().catch(() => '')), 'retrouvée');
    assert.strictEqual(smtp.mails.length, 3, 'un seul mail');
    assert.ok(asked.length === 2 && asked[0].once === asked[1].once, 'le même once');
    // Cortex ne répond plus du tout : le texte se verrouille, et repart avec le même once après un rechargement
    lose = 99;
    await start(rdv, 'Coupure longue');
    asked.length = 0;
    await page.click('#mrSend');
    await until(async () => /pas répondu/.test(await said().catch(() => '')), 'la coupure dite');
    assert.strictEqual(await page.getAttribute('#mrText', 'readonly') !== null, true, 'verrouillé : il est peut-être parti');
    const n = smtp.mails.length;
    await open();
    await page.evaluate(() => goScreen('mails'));
    await read(rdv);
    assert.strictEqual(await page.inputValue('#mrText'), 'Coupure longue');
    await pause(400);
    assert.strictEqual(smtp.mails.length, n, 'jamais renvoyé seul au rechargement');
    lose = 0;
    const keys = new Set(asked.map((x) => x.once));
    await page.click('#mrSend');
    await until(async () => /Réponse envoyée/.test(await said().catch(() => '')), 'confirmée');
    keys.add(asked.at(-1).once);
    assert.deepStrictEqual([smtp.mails.length, n, keys.size], [4, 4, 1], 'parti une fois, un seul once');

    // ---------- un doute : dit tel quel, jamais renvoyé seul ; renvoyer = un clic et un nouveau « once » ----------
    smtp.mode = 'lost';
    await start(rdv, 'Peut-être');
    asked.length = 0;
    await page.click('#mrSend');
    await until(async () => /peut-être déjà parti.*mails envoyés/.test(await said().catch(() => '')), 'le doute');
    smtp.mode = 'ok';
    await pause(500);
    assert.deepStrictEqual([smtp.mails.length, asked.length], [5, 1], 'rien de plus tout seul');
    await shot('doute');
    await open();
    await page.evaluate(() => goScreen('mails'));
    await read(rdv);
    assert.match(await said(), /peut-être déjà parti/, 'encore dit après un rechargement');
    assert.strictEqual(await page.textContent('#mrSend'), 'Renvoyer quand même');
    await page.click('#mrSend');
    await until(async () => /Réponse envoyée/.test(await said().catch(() => '')), 'renvoyé');
    assert.strictEqual(smtp.mails.length, 6);
    assert.notStrictEqual(asked[0].once, asked.at(-1).once, 'un nouveau once');

    // ---------- refusé : la cause, le texte gardé, « Réessayer » ----------
    smtp.mode = 'refuse';
    await start(rdv, 'Refusé d\'abord');
    await page.click('#mrSend');
    await until(async () => /^Pas envoyé : .*gardée ici/.test((await said().catch(() => '')).trim()), 'la cause');
    assert.deepStrictEqual([await page.textContent('#mrSend'), await page.inputValue('#mrText')], ['Réessayer', 'Refusé d\'abord']);
    smtp.mode = 'ok';
    await page.fill('#mrText', 'Corrigé');
    await page.click('#mrSend');
    await until(() => smtp.mails.length === 7, 'corrigé et parti');
    assert.match(smtp.mails[6].raw, /Corrig/);

    // ---------- une adresse nouvelle : la case AVANT le compte à rebours ----------
    await start(rdv, 'Avec un nouveau');
    asked.length = 0;
    await page.click('#mrMore');
    await page.fill('#mrCc', 'nouveau@pirate.io');
    await page.press('#mrCc', 'Tab');
    await until(() => shown('#mrKnown'), 'la case');
    assert.strictEqual(await page.isEnabled('#mrSend'), false, 'bouton éteint');
    assert.match(await page.textContent('#mailReply .mr-new'), /Première fois que tu lui écris.*nouveau@pirate\.io|nouveau@pirate\.io.*Première fois que tu lui écris/s);
    assert.strictEqual(await page.inputValue('#mrSubject'), 'Re: Votre rendez-vous', 'l\'objet reste, même sous le curseur');
    await shot('adresse');
    await page.focus('#mrText');
    await page.keyboard.press('Control+Enter');
    await pause(500);
    assert.strictEqual(asked.length, 0, 'ni bouton ni clavier');
    await page.check('#mrKnown');
    await page.fill('#mrCc', 'nouveau@pirate.io, autre@pirate.io');
    await until(async () => await shown('#mrKnown') && !await page.isChecked('#mrKnown'), 'une adresse de plus : à cocher encore');
    await page.check('#mrKnown');
    await page.click('#mrSend');
    await until(() => smtp.mails.length === 8, 'parti');
    assert.deepStrictEqual(smtp.mails[7].to, ['secretariat@cabinet.fr', 'nouveau@pirate.io', 'autre@pirate.io']);

    // ---------- occupé : réessayé deux fois, puis dit ----------
    let busy = 2;
    await page.unroute('**/api/mail/reply');
    await page.route('**/api/mail/reply', (r) => (r.request().postDataJSON().check || busy-- <= 0 ? r.continue() : r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Ce compte est en cours de synchronisation : redemande dans un instant.', busy: true }) })));
    await start(rdv, 'Occupé');
    asked.length = 0;
    await page.click('#mrSend');
    await until(() => smtp.mails.length === 9, 'le troisième essai passe');
    assert.deepStrictEqual([asked.length, new Set(asked.map((x) => x.once)).size], [3, 1]);
    busy = 99;
    await start(rdv, 'Toujours occupé');
    asked.length = 0;
    await page.click('#mrSend');
    await until(async () => /Pas envoyé.*synchronisation.*gardée ici/.test(await said().catch(() => '')), 'dit');
    assert.strictEqual(asked.length, 3, 'deux nouveaux essais, pas plus');
    await page.unroute('**/api/mail/reply');
    await page.click('#mrDrop');
    assert.deepStrictEqual([await shown('#mrText'), (await cache()).includes('Toujours')], [false, false], 'abandonné');

    // ---------- déjà partie d'une autre fenêtre : dit, et le texte d'ici reste ----------
    await page.route('**/api/mail/reply', (r) => (r.request().postDataJSON().check ? r.continue() : r.fulfill({ contentType: 'application/json', body: '{"ok":true,"sent":true,"again":true,"to":"secretariat@cabinet.fr"}' })));
    await start(rdv, 'Écrit ici');
    await page.click('#mrSend');
    await until(async () => /autre fenêtre/.test(await said().catch(() => '')), 'dit');
    assert.strictEqual(await page.inputValue('#mrText'), 'Écrit ici');
    await page.unroute('**/api/mail/reply');
    await page.click('#mrDrop');

    // ---------- pièce jointe, brouillon, répondre à tous, transférer ----------
    await start(rdv, 'Voici la liste');
    await page.click('#mrAttach');
    await page.keyboard.type('liste');
    await page.keyboard.press('Enter');
    await until(async () => /Liste\.txt/.test(await page.textContent('#mrFiles')), 'la pièce');
    await until(() => page.isEnabled('#mrSend'), 'Envoyer');
    await page.click('#mrDraft');
    await until(async () => /Brouillon gardé/.test(await said().catch(() => '')), 'le brouillon');
    assert.strictEqual(smtp.mails.length, 9, 'un brouillon ne part pas');
    const more = async (label) => { await page.click('[data-ma="more"]'); await page.click(`#frameMenu [role="menuitem"]:has(b:text-is("${label}"))`); };
    await more('Répondre à tous');
    await until(async () => /compta@cabinet\.fr/.test(await page.inputValue('#mrTo').catch(() => '')), 'tous');
    await page.click('#mrDrop');
    await more('Transférer');
    await until(async () => await focus() === 'mrTo', 'à qui transférer');
    assert.deepStrictEqual([await page.inputValue('#mrTo'), await page.inputValue('#mrSubject'), await page.isEnabled('#mrSend')], ['', 'Tr: Votre rendez-vous', false]);
    await page.fill('#mrTo', 'secretariat@cabinet.fr');
    await page.fill('#mrText', 'Pour toi');
    await until(() => page.isEnabled('#mrSend'), 'Envoyer');
    await page.click('#mrSend');
    await until(() => smtp.mails.length === 10, 'transféré');
    assert.match(smtp.mails[9].raw, /^Subject: Tr: Votre rendez-vous\r$/m);

    // ---------- « Dis à l'assistant quoi écrire » : remplit le texte, n'envoie rien, s'arrête, dit pourquoi ----------
    await start(rdv, 'Mon début');
    asked.length = 0;
    await page.fill('#mrAsk', 'confirme pour jeudi');
    await page.press('#mrAsk', 'Enter');
    await until(async () => /Je confirme pour jeudi/.test(await page.inputValue('#mrText')), 'le texte rédigé');
    await page.click('#mrBack');
    assert.strictEqual(await page.inputValue('#mrText'), 'Mon début', 'mon texte revient');
    let stopped = false;
    answer = (o) => new Promise((_, no) => o.signal.addEventListener('abort', () => { stopped = true; no(new Error('arrêté')); }));
    await page.fill('#mrAsk', 'encore');
    await page.click('#mrWrite');
    await until(async () => await page.textContent('#mrWrite') === 'Arrêter', 'Arrêter');
    await page.click('#mrWrite');
    await until(() => stopped, 'arrêté chez l\'assistant aussi');
    answer = async () => { throw new Error('Claude a atteint sa limite.'); };
    await until(async () => await page.textContent('#mrWrite') === 'Rédiger', 'prêt');
    await page.click('#mrWrite');
    await until(async () => /Pas rédigé/.test(await said()), 'l\'échec dit');
    signedIn = false;
    await page.click('#mrWrite');
    await until(async () => /Aucun assistant/.test(await said()), 'pas d\'assistant');
    signedIn = true;
    assert.deepStrictEqual([await page.inputValue('#mrText'), asked.length, smtp.mails.length], ['Mon début', 0, 10]);
    await page.click('#mrDrop');

    // ---------- archiver : la ligne part, 5 s pour annuler ----------
    const tidy = [];
    page.on('request', (q) => { if (q.url().endsWith('/api/mail/tidy')) tidy.push(q.postDataJSON()); });
    const match = idOf('Match de samedi');
    await read(match);
    await page.focus('#docBody');
    await page.keyboard.press('e');
    assert.ok(!(await subjects()).includes('Match de samedi'), 'la ligne part tout de suite');
    assert.match(await page.textContent('#mailUndo'), /archivé/);
    await shot('archive');
    await page.click('#mailUndo button');
    assert.ok((await subjects()).includes('Match de samedi'), 'revenue');
    await pause(900);
    assert.strictEqual(tidy.length, 0, 'annulé : rien demandé');
    await read(match);
    await page.click('[data-ma="archive"]');
    await until(() => srv.vault.items.get(match)?.mail.archived, 'archivé dans la boîte');
    assert.deepStrictEqual(tidy, [{ id: match, op: 'archive' }]);
    await until(async () => !(await subjects()).includes('Match de samedi') && !await shown('#mailUndo'), 'parti pour de bon');
    // la page fermée avant les 5 s : la demande part quand même
    await page.evaluate(() => { MAIL_WAIT.archive = 60000; });
    const lettre = idOf('Lettre 0');
    await read(lettre);
    await page.click('[data-ma="archive"]');
    await page.goto('about:blank');
    await until(() => srv.vault.items.get(lettre)?.mail.archived, 'archivé en fermant');
    // fermée pendant que la boîte se synchronise (un mail arrive) : le serveur l'archive dès qu'elle est libre
    const heldSync = () => {
      const real = srv.accounts.deps.mail;
      let go;
      const gate = new Promise((r) => { go = r; });
      srv.accounts.deps.mail = { ...real, syncMail: async (o) => { await gate; return real.syncMail(o); } };
      const end = srv.accounts.sync('g1');
      return () => { srv.accounts.deps.mail = real; go(); return end; };
    };
    const leave = async (subject) => { // archivé, page fermée aussitôt, boîte occupée
      await open();
      await page.evaluate(() => { MAIL_WAIT.archive = 60000; return goScreen('mails'); });
      await until(() => !srv.accounts.running.size, 'la boîte au calme');
      const free = heldSync();
      await read(idOf(subject));
      await page.click('[data-ma="archive"]');
      const answered = new Promise((r) => { srv.server.on('request', (q, a) => { if (q.url === '/api/mail/tidy') a.on('finish', r); }); });
      await page.goto('about:blank');
      await answered;
      return free;
    };
    let free = await leave('Lettre 2');
    await open();
    await page.evaluate(() => goScreen('mails'));
    await until(async () => { const l = await subjects(); return l.includes('Lettre 3') && !l.includes('Lettre 2'); }, 'parti de la liste, boîte encore occupée');
    await free();
    assert.ok(srv.vault.items.get(idOf('Lettre 2')).mail.archived, 'archivé, sans aucune page pour le redemander');
    // et si la boîte refuse : dit à l'ouverture suivante, une fois
    free = await leave('Lettre 3');
    const outbox = srv.accounts.deps.outbox;
    srv.accounts.deps.outbox = { ...outbox, tidyImap: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:993'); } };
    await free();
    srv.accounts.deps.outbox = outbox;
    await open();
    await page.evaluate(() => goScreen('mails'));
    await until(async () => /Pas archivé : « Lettre 3 »/.test(await page.textContent('#mlSay')), 'redit');
    assert.ok((await subjects()).includes('Lettre 3'), 'et le mail est là');
    await shot('pas-archive');
    await page.click('#mlSay [data-ml="tidy"]');
    await until(() => srv.vault.items.get(idOf('Lettre 3')).mail.archived, 'Réessayer : archivé');
    assert.doesNotMatch(await page.textContent('#mlSay'), /Lettre 3/);
    assert.deepStrictEqual((await (await fetch(srv.url + '/api/mails')).json()).undone, []);
    // occupé : deux essais, puis la ligne revient
    await open();
    await page.evaluate(() => goScreen('mails'));
    const l1 = idOf('Lettre 1');
    tidy.length = 0;
    await page.route('**/api/mail/tidy', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: '{"error":"Ce compte est en cours de synchronisation : redemande dans un instant.","busy":true}' }));
    await read(l1);
    await page.click('[data-ma="archive"]');
    await until(async () => (await subjects()).includes('Lettre 1') && /Pas archivé/.test(await page.textContent('#toast')), 'revenue et dit');
    assert.strictEqual(tidy.length, 3);
    await page.unroute('**/api/mail/tidy');
    // corbeille : confirmée (dialog accepté), jamais supprimé pour de bon
    await read(l1);
    await more('Mettre à la corbeille');
    await until(() => !srv.vault.items.has(l1), 'à la corbeille');

    // ---------- une boîte qui ne sait pas ranger ----------
    await read(idOf('Note de partiel'));
    assert.strictEqual(await shown('[data-ma="archive"]'), false, 'pas de bouton qui échoue');
    await page.focus('#docBody');
    await page.keyboard.press('e');
    assert.match(await page.textContent('#toast'), /ne sait pas/);
    assert.ok((await subjects()).includes('Note de partiel'));
    await page.click('[data-ma="more"]');
    const items = await page.$$eval('#frameMenu [role="menuitem"] b:first-child', (l) => l.map((x) => x.textContent));
    assert.deepStrictEqual(items, ['Transférer', 'Ouvrir à côté', 'Voir le texte d\'origine'], 'ni tous, ni ranger : l\'Outlook du PC ne le fait pas ; transférer dit pourquoi (test_mail_forward)');
    await page.keyboard.press('Escape');
    // et sa réponse attend le PC
    await start(idOf('Note de partiel'), 'Merci');
    await page.click('#mrSend');
    await until(async () => /Partira quand ton PC sera allumé/.test(await said().catch(() => '')), 'dit');

    // ---------- en faire une tâche, demander ----------
    await read(rdv);
    await page.focus('#docBody');
    await page.keyboard.press('t');
    await until(() => shown('#addModal'), 'la case');
    assert.match(await page.inputValue('#addInput'), /Votre rendez-vous/);
    await page.keyboard.press('Escape');
    await page.focus('#docBody');
    await page.keyboard.press('a');
    await until(async () => await shown('#rpAI') && await focus() === 'aiInput', 'l\'assistant');
    await page.evaluate(() => window.closePanel());

    // ---------- ce que Cortex a trouvé dans ce mail ----------
    await page.evaluate((mailId) => { window.onMailActionsEvent({ pending: [{ id: 'p1', type: 'task', text: 'Confirmer <b>jeudi</b>', due: '2026-12-31', mailId, subject: 'x' }], added: [] }); }, rdv);
    await until(async () => /Confirmer <b>jeudi<\/b>/.test(await page.textContent('#mailFound')), 'sous le mail, échappé');
    const found = [];
    let refused = true;
    await page.route('**/api/mail-actions/accept', (r) => {
      found.push(JSON.parse(r.request().postData()));
      if (refused) { refused = false; return r.fulfill({ status: 400, json: { error: 'Agenda occupé' } }); }
      return r.fulfill({ json: { ok: true, done: { id: 'd1', label: 'Tâche ajoutée', undo: true } } });
    });
    await page.click('#mailFound [data-found="accept"]');
    await until(() => page.isEnabled('#mailFound [data-found="accept"]'), 'un refus : le bouton revient');
    await page.click('#mailFound [data-found="accept"]');
    await until(async () => /Tâche ajoutée/.test(await page.textContent('body')), 'ajouté depuis le mail');
    assert.deepStrictEqual(found, [{ id: 'p1', changes: {} }, { id: 'p1', changes: {} }]);
    await page.unroute('**/api/mail-actions/accept');

    // ---------- un mail piégé : rien ne tourne, rien ne charge ----------
    await read(trap.id);
    await page.click('[data-ma="reply"]');
    await until(() => shown('#mrText'), 'la réponse');
    await pause(300);
    assert.strictEqual(await page.evaluate(() => window.PWNED), undefined);
    assert.strictEqual(await page.locator('#viewMails :is(img, script, iframe, style), #noteView .mv :is(img, script, iframe, style), #mailReply :is(img, script, iframe)').count(), 0);
    assert.ok((await subjects()).some((s) => s.includes('<script>')), 'l\'objet tel quel');
    await page.click('#mrDrop');

    // ---------- les états : en cours, erreur, boîte à reconnecter, vide ----------
    // la liste reste illisible jusqu'au clic : une relecture de fond (un événement de compte, 600 ms après) ne peut pas la ramener avant
    let failed = 0;
    await page.route('**/api/mails*', async (r) => { if (await page.evaluate(() => window.RETRIED)) return r.continue(); await pause(500); failed++; return r.abort(); });
    await page.evaluate(() => { ml.items = []; ml.loaded = false; loadMails(); });
    assert.ok(await shown('#mlList .c-sk'), 'en cours');
    await until(() => shown('#mlSay [data-ml="retry"]'), 'l\'erreur et « Réessayer »');
    // une relecture de fond qui échoue aussi : le bouton reste le même, le clavier dessus
    await until(() => page.evaluate(() => !ml.loading), 'la lecture finie');
    await page.focus('#mlSay [data-ml="retry"]');
    await page.evaluate(() => { window.RETRY = document.activeElement; window.mailsChanged(); });
    const before = failed;
    await until(() => failed > before, 'la relecture de fond');
    await until(() => page.evaluate(() => !ml.loading), 'finie, en échec');
    assert.ok(await page.evaluate(() => window.RETRY.isConnected && document.activeElement === window.RETRY), 'le bouton « Réessayer » remplacé sous la main');
    // « Réessayer » ramène la liste, et lui seul : rien d'autre n'attend
    await page.evaluate(() => { clearTimeout(ml.timer); window.RETRY.addEventListener('click', () => { window.RETRIED = true; }); });
    assert.deepStrictEqual(await subjects(), []);
    await page.click('#mlSay [data-ml="retry"]');
    await until(async () => (await subjects()).length === 50, 'revenus');
    assert.ok(!(await shown('#mlSay [data-ml="retry"]')), 'l\'erreur partie');
    await page.unroute('**/api/mails*');
    await page.evaluate(() => { window.onAccountsEvent([{ id: 'g1', type: 'gmail', label: 'Gmail', error: 'Mot de passe refusé', errorCode: 'auth', renew: true, lastSync: Date.now() - 864e5 }]); });
    await until(async () => /Gmail/.test(await page.textContent('#mlSay')), 'le compte à réparer');
    await page.route('**/api/mails*', (r) => r.fulfill({ contentType: 'application/json', body: '{"items":[],"boxes":[],"next":null}' }));
    await page.evaluate(() => { window.onAccountsEvent([]); goScreen('today'); });
    await page.evaluate(() => window.closeTabs());
    await page.click('#actMails');
    await until(async () => /Aucune boîte branchée/.test(await page.textContent('#mlList')), 'vide');
    assert.ok(await shown('#mlList [data-ml="accounts"]'));
    assert.strictEqual((await page.innerText('#voidView')).trim(), '', 'aucune boîte : une seule phrase, un seul bouton, à gauche');
    assert.strictEqual(await page.locator('#voidView button:visible').count(), 0);
    await shot('vide');
    await page.unroute('**/api/mails*');

    // ---------- ce qui dépasse, et ce qui se lit, à chaque largeur et dans les deux thèmes ----------
    await page.evaluate(() => goScreen('today'));
    await open();
    await page.evaluate(() => goScreen('mails'));
    await start(rdv, 'Je confirme, à jeudi.');
    await page.click('#mrMore');
    for (const [w, h] of [[1920, 1000], [1366, 768], [1093, 614], [900, 700], [700, 700]]) {
      await page.setViewportSize({ width: w, height: h });
      for (const theme of ['light', 'dark']) {
        await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
        await page.waitForTimeout(250); // les couleurs changent en douceur
        const bad = await page.evaluate(() => {
          const out = [];
          const box = document.querySelector('#noteView').getBoundingClientRect();
          for (const e of document.querySelectorAll('#mailActs *, #mailReply *')) { const r = e.getBoundingClientRect(); if (r.width && r.right > box.right + 1) out.push('dépasse : ' + (e.id || e.className)); }
          const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
          const rgb = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
          const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const bg = (e) => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] > 250) return c; } return [255, 255, 255, 255]; };
          for (const e of document.querySelectorAll('#viewMails *, #mailActs *, #mailReply *')) {
            if (!e.getClientRects().length || e.disabled || ![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
            const a = lum(rgb(getComputedStyle(e).color)); const b = lum(bg(e)); const r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            if (r < 4.5) out.push(`contraste ${r.toFixed(2)} : ${e.className} ${e.id || e.dataset.ma || e.tagName} ${getComputedStyle(e).color} sur ${bg(e)}`);
          }
          if (document.documentElement.scrollHeight > innerHeight + 1) out.push('la page défile');
          return [...new Set(out)];
        });
        assert.deepStrictEqual(bad, [], `${w}×${h} ${theme}`);
        await shot(`reponse-${w}x${h}-${theme}`);
        if (shots && w > 1000) { await page.$eval('#docBody', (b) => { b.scrollTop = 0; }); await shot(`mail-${w}x${h}-${theme}`); await page.$eval('#mailReply', (b) => b.scrollIntoView({ block: 'end' })); }
      }
    }
    assert.ok(await shown('[data-ma="back"]'), 'étroit : revenir à la liste');
    await page.click('[data-ma="back"]');
    await until(() => shown('#mlList .ml'), 'la liste');
    assert.deepStrictEqual(errors, [], 'ni erreur, ni requête hors du serveur');
    console.log('OK écran Mails (liste, clavier, réponse une seule fois, doute, adresse nouvelle, brouillon, archiver, mail piégé, états, largeurs)');
  } finally { await chrome.close(); await srv.close(); smtp.close(); imap.close?.(); }
})().then(() => { setTimeout(() => process.exit(process.exitCode || 0), 200); }, (e) => { console.error(e); process.exit(1); });
