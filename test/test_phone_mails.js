// L'écran Mails du téléphone (public/m/mails.js, public/m/reply.js) dans Chromium, contre le vrai serveur : un Gmail (faux
// IMAP hoodiecrow, faux SMTP qui compte ce qui est vraiment parti) et un Outlook en lecture seule, jamais un vrai service
// ni le vrai Claude. Une réponse ne part qu'au toucher, jamais deux fois ; archiver s'annule pendant 5 s.
// Sauté sans Playwright. CORTEX_MAILS_SCENE filtre les scènes ; CORTEX_SHOTS = dossier des captures (390 × 844).
/* global window, document, innerWidth, innerHeight, getComputedStyle, openNoteView, pagesText, needs -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'phone-mails-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
const plain = (s) => 'plain:' + Buffer.from(s).toString('base64');
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('délai dépassé : ' + what); };
const b64 = (s) => `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;
// un PDF d'une page, avec cette ligne
function pdfWith(text) {
  const stream = `BT /F1 18 Tf 72 700 Td (${text}) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const piece = ([name, type, content]) => ['--XX', `Content-Type: ${type}; name="${b64(name)}"`, `Content-Disposition: attachment; filename="${b64(name)}"`, 'Content-Transfer-Encoding: base64', '', Buffer.from(content).toString('base64').replace(/.{76}/g, '$&\r\n')];
const eml = ({ from, to = 'moi@gmail.com', cc, subject, date, id, text, file, files = [] }) => Buffer.from([
  `From: ${from}`, `To: ${to}`, cc ? `Cc: ${cc}` : null, `Subject: ${b64(subject)}`, `Date: ${date.toUTCString()}`, `Message-ID: ${id}`, 'MIME-Version: 1.0',
  ...(files.length ? ['Content-Type: multipart/mixed; boundary=XX', '', '--XX', 'Content-Type: text/plain; charset=utf-8', '', text, ...files.flatMap(piece), '--XX--', ''] : file ? ['Content-Type: multipart/mixed; boundary=XX', '', '--XX', 'Content-Type: text/plain; charset=utf-8', '', text, '--XX', `Content-Type: application/pdf; name="${file}"`, `Content-Disposition: attachment; filename="${file}"`, 'Content-Transfer-Encoding: base64', '', 'JVBERi0xLjQ=', '--XX--', '']
    : ['Content-Type: text/plain; charset=utf-8', '', text, '']),
].filter((l) => l !== null).join('\r\n'));

(async () => {
  let pw;
  try { pw = require('./browser'); } catch { console.log('phone mails: OK (sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { console.log('phone mails: OK (sauté : ' + e.message.split('\n')[0] + ')'); return; }

  // ---------- la boîte ----------
  const now = new Date();
  const at = (days, h, min) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, h, min);
  const early = now.getHours() >= 9;
  const box = { '[Gmail]': { flags: ['\\Noselect'], folders: {
    Brouillons: { 'special-use': '\\Drafts', messages: [] }, Corbeille: { 'special-use': '\\Trash', messages: [] },
    'Tous les messages': { 'special-use': '\\All', messages: [
      { raw: eml({ from: 'moi@gmail.com', to: 'claire.durand@ecole.exemple', subject: 'Dossier', date: at(9, 9, 0), id: '<s1@gmail.com>', text: 'Bonjour' }), 'X-GM-LABELS': ['\\Sent'] },
      { raw: eml({ from: 'Claire Durand <claire.durand@ecole.exemple>', cc: 'Vie scolaire <vie@ecole.exemple>', subject: 'Attestation à rendre avant vendredi', date: early ? at(0, 8, 12) : at(0, 0, 1), id: '<a1@ecole.exemple>', text: 'Bonjour Camille,\n\nPeux-tu me renvoyer ton attestation de responsabilité civile avant vendredi ? Sans elle, je ne peux pas valider ton dossier.\n\nMerci,\nClaire Durand\n\n-- \nLycée des Tilleuls\n04 00 00 00 00' }), 'X-GM-LABELS': ['\\Inbox'] },
      { raw: eml({ from: 'SNCF Connect <info@sncf.exemple>', subject: 'Votre billet Lyon Annecy', date: early ? at(0, 7, 40) : at(0, 0, 0), id: '<b1@sncf.exemple>', text: 'Votre voyage du 27 décembre est confirmé', file: 'billet.pdf' }), 'X-GM-LABELS': ['\\Inbox'] },
      { raw: eml({ from: '"<img src=x onerror=PWNED=1>" <piege@pirate.exemple>', subject: '<b onclick=PWNED=1>Urgent</b>', date: at(1, 18, 22), id: '<c1@pirate.exemple>', text: '<script>PWNED=1</script> clique' }), 'X-GM-LABELS': ['\\Inbox'] },
      { raw: eml({ from: 'Jules <jules@amis.exemple>', subject: 'Samedi', date: at(1, 9, 31), id: '<d1@amis.exemple>', text: 'On se retrouve à 15 h devant le gymnase' }), 'X-GM-LABELS': ['\\Inbox'] },
      { raw: eml({ from: 'Club <club@club.exemple>', subject: 'Convocation au tournoi', date: at(3, 10, 0), id: '<e1@club.exemple>', text: 'Tout est dans les fichiers joints', files: [
        ['Convocation été.pdf', 'application/pdf', pdfWith('Rendez-vous le 12 janvier a 14h30 au gymnase')], ['<img src=x onerror=PWNED=1>.txt', 'text/plain', '<script>PWNED=1</script> salle B\nsecond étage'],
        ['photo.jpg', 'image/jpeg', 'pas lue'], ['abime.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'pas un vrai Word']] }), 'X-GM-LABELS': ['\\Inbox'] },
      ...Array.from({ length: 58 }, (_, i) => ({ raw: eml({ from: `Club <club${i}@club.exemple>`, subject: `Match ${i}`, date: at(5 + i, 9, 0), id: `<m${i}@club.exemple>`, text: `Rendez-vous ${i}` }), 'X-GM-LABELS': ['\\Inbox'] })),
    ] } } } };
  const imap = env.hoodiecrow()({ plugins: ['SPECIAL-USE', 'X-GM-EXT-1', 'UIDPLUS'], users: { 'moi@gmail.com': { password: 'testpass' } }, storage: { INBOX: { messages: [] }, '': { separator: '/', folders: box } } });
  await new Promise((r) => imap.listen(0, '127.0.0.1', r));
  const smtp = await require('./fakes/smtp').fakeSmtp();
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(path.join(vaultDir, 'Papiers'), { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Papiers', 'Attestation RC.txt'), 'attestation responsabilité civile');
  const dir = require(repo + '/lib/items').dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'mail'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([
    { id: 'g1', type: 'gmail', label: 'Gmail', user: 'moi@gmail.com', secret: plain('testpass'), host: '127.0.0.1', port: imap.address().port, secure: false, smtpHost: '127.0.0.1', smtpPort: smtp.port, smtpSecure: false },
    { id: 'o2', type: 'outlook', label: 'Vieil Outlook', user: 'vieux@outlook.fr', clientId: 'c', secret: plain('{"refresh":"rt"}') },
  ]));
  fs.writeFileSync(path.join(dir, 'mail', 'o2.jsonl'), JSON.stringify({ uid: 'aa', date: at(2, 9, 0).toISOString(), from: { name: 'Ami', address: 'ami@x.exemple' }, to: [{ address: 'vieux@outlook.fr' }], subject: 'Vieux', labels: [], text: 'Salut', messageId: '<v@x.fr>' }) + '\n');
  const claude = require(repo + '/lib/ai-claude');
  let answer = async () => 'Bonjour Madame,\n\nVoici mon attestation.\n';
  let asked = null;
  claude.status = async () => ({ loggedIn: true });
  claude.complete = async (o) => { asked = o; return answer(o); };
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  await srv.accounts.sync('g1');
  assert.strictEqual(srv.accounts.list()[0].error, null);
  const url = `http://localhost:${srv.port}`;
  const errors = [];
  const shots = process.env.CORTEX_SHOTS;
  const CLAIRE = 'Attestation à rendre avant vendredi';

  async function open({ go = true, scheme = 'light', ...more } = {}) {
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, colorScheme: scheme, reducedMotion: 'reduce', ...more });
    await env.browserTrust(ctx, srv);
    const m = await ctx.newPage();
    m.setDefaultTimeout(6000);
    m.on('pageerror', (e) => errors.push(e.message));
    await m.clock.install();
    m.asked = []; // les demandes qui écrivent
    m.on('request', (r) => { if (r.method() === 'POST' && /\/api\/mail\//.test(r.url())) m.asked.push({ p: new URL(r.url()).pathname, ...r.postDataJSON() }); });
    await m.goto(url + '/m.html', { waitUntil: 'load' });
    if (go) { await m.click('#mailsTab'); await m.waitForSelector('#mlist .ml'); }
    return m;
  }
  const row = (m, text) => m.locator('#mlist .ml', { hasText: text });
  const rows = (m) => m.$$eval('#mlist .ml', (l) => l.length);
  const read = async (m, text = CLAIRE) => { await row(m, text).click(); await m.waitForSelector('#mailIn .mv-body'); };
  const reply = async (m, text = CLAIRE) => { await read(m, text); await m.click('#mReply'); await m.waitForSelector('#replyBox:not([hidden])'); await ready(m); };
  const ready = (m) => m.waitForFunction(() => document.querySelector('#rToLine').textContent.includes('@'));
  const says = (m, sel, re) => m.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(s)?.textContent || ''), [sel, re.source]).catch(async () => { throw new Error(`« ${re.source} » attendu dans ${sel} : ${await m.textContent(sel).catch(() => 'absent')}`); });
  const gone = (m, sel) => m.waitForSelector(sel, { state: 'hidden' });
  const sent = (m) => m.asked.filter((x) => x.p === '/api/mail/reply' && !x.check);
  const tidied = (m) => m.asked.filter((x) => x.p === '/api/mail/tidy').map((x) => x.op);
  const focus = (m) => m.evaluate(() => document.activeElement?.id || document.activeElement?.dataset?.mid || document.activeElement?.tagName);

  const snap = async (m, name) => { if (shots) { await m.waitForTimeout(150); await m.screenshot({ path: path.join(shots, `${name}.png`) }); } };

  const scenes = {
    async 'la liste : groupes, marge, trombone, la suite en défilant'() {
      const m = await open();
      const older = at(2, 9, 0).getFullYear(); // the first days of January, the older mails are last year's
      assert.deepStrictEqual((await m.$$eval('#mlist .c-sec', (l) => l.map((x) => x.textContent))).slice(0, 3), ['Aujourd\'hui', 'Hier', older === now.getFullYear() ? 'Plus tôt' : `En ${older}`]);
      assert.strictEqual(await rows(m), 50);
      assert.match(await row(m, CLAIRE).textContent(), /Claire Durand.*Attestation à rendre avant vendredi.*Bonjour Camille/);
      assert.strictEqual(await row(m, 'Votre billet').locator('.i path:not([d="undefined"])').count(), 1, 'le trombone');
      assert.strictEqual(await m.locator('path[d="undefined"]').count(), 0, 'chaque icône est dessinée');
      assert.strictEqual(await row(m, CLAIRE).locator('.i').count(), 0);
      assert.match(await row(m, CLAIRE).locator('.w').textContent(), early ? /^8:12$/ : /^0:01$/);
      assert.strictEqual(await m.evaluate(() => window.PWNED), undefined);
      assert.strictEqual(await m.locator('#mlist img, #mlist [onclick]').count(), 0, 'le texte d\'un tiers reste du texte');
      await m.$eval('#mails', (x) => { x.scrollTop = x.scrollHeight; });
      await m.waitForFunction(() => document.querySelectorAll('#mlist .ml').length > 60);
      const ids = await m.$$eval('#mlist .ml', (l) => l.map((x) => x.dataset.mid));
      assert.strictEqual(new Set(ids).size, ids.length, 'chacun une fois');
      assert.strictEqual(ids.length, 64);
      // un seul arrêt de tabulation, les flèches
      assert.strictEqual(await m.$$eval('#mlist .ml[tabindex="0"]', (l) => l.length), 1);
      await m.$eval('#mlist .ml[tabindex="0"]', (b) => b.focus());
      await m.keyboard.press('ArrowDown');
      assert.strictEqual(await focus(m), ids[1]);
      await m.keyboard.press('End'); assert.strictEqual(await focus(m), ids[63]);
      await m.keyboard.press('Home'); assert.strictEqual(await focus(m), ids[0]);
    },
    async 'la boîte choisie, la recherche'() {
      const m = await open();
      await m.click('#boxes');
      await m.click('#boxList button >> text=Vieil Outlook');
      await m.waitForFunction(() => document.querySelectorAll('#mlist .ml').length === 1);
      assert.strictEqual(await m.textContent('#title'), 'Vieil Outlook');
      await m.click('#boxes');
      await m.click('#boxList button >> text=Toutes les boîtes');
      await m.waitForFunction(() => document.querySelectorAll('#mlist .ml').length === 50);
      await m.click('#find'); // la recherche de tout Cortex, sur « Mails » (test_search_one)
      assert.strictEqual(await focus(m), 'nq');
      await m.fill('#nq', 'gymnase');
      await m.waitForFunction(() => document.querySelectorAll('#nfound .nitem').length === 1 && document.querySelector('#nfound mark'));
      await m.fill('#nq', 'zzzintrouvable');
      await says(m, '#nfound', /Rien avec/);
      await m.click('#nsback');
      await m.waitForFunction(() => !document.querySelector('#mails').hidden && document.querySelectorAll('#mlist .ml').length === 50);
    },
    async 'vide, en cours, erreur'() {
      const m = await open({ go: false });
      let give = { items: [], boxes: [], next: null };
      await m.route('**/api/mails?*', async (r) => (give ? r.fulfill({ json: give }) : r.fulfill({ status: 500, json: { error: 'Panne.' } })));
      await m.click('#mailsTab');
      await says(m, '#mails', /Aucune boîte branchée.*Branche Gmail, Outlook ou iCloud depuis ton PC, dans Réglages\. Tes mails arriveront ici\./);
      await snap(m, 'etat-vide');
      give = null;
      await m.click('#today'); await m.click('#mailsTab');
      await says(m, '#mails', /Panne\..*Réessayer/);
      give = { items: [], boxes: [{ id: 'o', label: 'Outlook', type: 'outlook', reply: true, tidy: true, syncing: false, error: 'La connexion a expiré : reconnecte ce compte.' }], next: null };
      const items = require(repo + '/lib/health').evaluate({ accounts: [{ id: 'o', type: 'outlook', label: 'Outlook', relogin: true, lastSync: 1 }] });
      await m.route('**/api/health', (r) => r.fulfill({ json: { items, needs: require(repo + '/lib/needs').needsOf(items) } }));
      await m.click('#mails [data-mretry]');
      await m.evaluate(() => needs.load());
      await says(m, '#mails', /« Outlook » attend que tu te reconnectes\.\s*Reconnecter/);
      await snap(m, 'etat-erreur');
    },
    async 'lire : plein écran, Retour, depuis Notes aussi'() {
      const m = await open();
      await read(m);
      assert.strictEqual(await m.textContent('#mailTitle'), CLAIRE);
      assert.strictEqual(await focus(m), 'mailTitle');
      assert.match(await m.textContent('#mailIn'), /claire\.durand@ecole\.exemple/);
      assert.deepStrictEqual([await m.isVisible('#mReply'), await m.isVisible('#mAsk'), await m.isVisible('#mArchive')], [true, true, true]);
      await m.goBack();
      await gone(m, '#mailBox');
      assert.match(await focus(m), /Attestation/, 'le focus revient à sa ligne');
      await read(m, 'Votre billet');
      await says(m, '#mailIn .mv-files', /billet\.pdf/);
      await m.click('#mailBack'); await gone(m, '#mailBox');
      await read(m, 'Urgent');
      assert.strictEqual(await m.evaluate(() => window.PWNED), undefined);
      await m.click('#mailBack'); await gone(m, '#mailBox');
      await row(m, 'Salut').click(); await m.waitForSelector('#mailIn .mv-body');
      assert.deepStrictEqual([await m.isVisible('#mReply'), await m.isVisible('#mArchive')], [false, false], 'une boîte en lecture seule');
      await m.click('#mailBack');
      await m.click('#notesBtn'); await m.click('#find'); await m.fill('#nq', 'gymnase');
      await m.click('#nfound .nitem >> text=Samedi');
      await m.waitForSelector('#mailIn .mv-body');
      assert.ok(await m.isVisible('#mReply'), 'le même mail, avec ses boutons');
      await m.goBack(); await gone(m, '#mailBox');
      assert.ok(await m.isVisible('#nfound .nitem'));
    },
    async 'une pièce jointe : lue au toucher, son texte seul, Retour'() {
      const m = await open();
      const asks = () => m.asked.filter((x) => x.p === '/api/mail/attachment/read').map((x) => x.n);
      const file = (text) => m.locator('#mailIn .mv-files button', { hasText: text });
      const shown = () => m.waitForSelector('#attText:not([hidden])');
      const saves = () => m.asked.filter((x) => x.p === '/api/mail/attachment/save').length;
      await read(m, 'Convocation au tournoi');
      assert.deepStrictEqual(asks(), [], 'rien n\'est demandé avant le toucher');
      assert.match(await m.innerText('#mailIn .mv-files'), /Convocation été\.pdf\s+PDF · 1 Ko/);
      assert.strictEqual(await m.locator('#mailIn .mv-files button').count(), 3, 'une photo n\'a pas de texte : pas de bouton');
      assert.ok((await m.$$eval('#mailIn .mv-files button', (l) => l.map((x) => x.getBoundingClientRect().height))).every((h) => h >= 44));
      // le double toucher : une seule demande
      let give;
      const held = new Promise((r) => { give = r; });
      await m.route('**/api/mail/attachment/read', async (r) => { await held; await r.continue(); });
      await file('Convocation').evaluate((b) => { b.click(); b.click(); });
      await m.waitForSelector('#attBox [aria-busy]');
      assert.strictEqual(await m.textContent('#attTitle'), 'Convocation été.pdf');
      give();
      await says(m, '#attText', /Rendez-vous le 12 janvier a 14h30 au gymnase/);
      assert.deepStrictEqual(asks(), [0]);
      assert.strictEqual(await m.innerText('#attText'), 'Rendez-vous le 12 janvier a 14h30 au gymnase');
      assert.strictEqual(await m.evaluate(() => pagesText({ name: 'a.pdf', text: '--- page 1 ---\nUn\n\n--- page 2 ---\nDeux' })), 'Page 1\nUn\n\nPage 2\nDeux');
      assert.strictEqual(await m.evaluate(() => pagesText({ name: 'a.pdf', text: '--- page 1 ---\n\n\n--- page 2 ---\n' })), '', 'scanné : la note du serveur suffit');
      await m.goBack(); await gone(m, '#attBox');
      assert.ok(await m.isVisible('#mailIn .mv-files'), 'Retour ramène au mail');
      assert.match(await m.evaluate(() => document.activeElement.textContent), /Convocation été/, 'et le focus à sa pièce');
      await file('Convocation').click(); await shown();
      assert.deepStrictEqual(asks(), [0], 'déjà lue : pas redemandée');
      await m.click('#attBack'); await gone(m, '#attBox');
      // le texte d'un tiers reste du texte
      await file('.txt').click(); await says(m, '#attText', /<script>PWNED=1<\/script> salle B/);
      assert.deepStrictEqual([await m.evaluate(() => window.PWNED), await m.locator('#attBox .scr script, #attBox .scr img').count()], [undefined, 0]);
      await m.goBack(); await gone(m, '#attBox');
      // abîmée : dite, rien de cassé
      await file('abime').click(); await says(m, '#attBox .c-say', /illisible/); await m.goBack(); await gone(m, '#attBox');
      assert.strictEqual(saves(), 0, 'jamais rangée dans les notes');
      const dir2 = path.join(dir, 'mail', 'tmp');
      assert.deepStrictEqual(fs.existsSync(dir2) ? fs.readdirSync(dir2) : [], [], 'aucun fichier ne reste sur le disque');
      assert.ok(!fs.existsSync(path.join(vaultDir, 'Pièces jointes')));
    },
    async 'une pièce jointe : le réseau coupé, une fermeture avant la réponse'() {
      const m = await open();
      const file = (text) => m.locator('#mailIn .mv-files button', { hasText: text });
      await read(m, 'Convocation au tournoi');
      let mode = 'cut';
      let give;
      const held = new Promise((r) => { give = r; });
      await m.route('**/api/mail/attachment/read', async (r) => {
        if (mode === 'cut') return r.abort();
        if (mode === 'held' && r.request().postDataJSON().n === 0) await held;
        return r.continue();
      });
      await file('Convocation').click();
      await m.waitForSelector('#attBox [data-attretry]');
      mode = 'held';
      await m.click('#attBox [data-attretry]');
      await m.waitForSelector('#attBox [aria-busy]');
      await m.click('#attBack'); await gone(m, '#attBox');
      await file('.txt').click(); await says(m, '#attText', /salle B/);
      const late = m.waitForResponse((r) => r.url().includes('/attachment/read'));
      give(); await late;
      await m.evaluate(() => new Promise((r) => { setTimeout(r, 0); }));
      assert.ok(!/14h30/.test(await m.textContent('#attText')), 'la réponse en retard ne remplace pas ce qui est lu');
      assert.match(await m.textContent('#attTitle'), /\.txt$/);
    },
    async 'archiver : 5 s pour annuler, puis une seule demande'() {
      const m = await open();
      await read(m, /Match 1Rendez-vous 1$/);
      await m.click('#mArchive');
      await gone(m, '#mailBox');
      assert.strictEqual(await row(m, /Match 1Rendez-vous 1$/).count(), 0, 'la ligne part tout de suite');
      await says(m, '#mundo', /Mail archivé/);
      assert.deepStrictEqual(tidied(m), []);
      await m.click('#mundoBack');
      await m.waitForFunction(() => document.querySelectorAll('#mlist .ml').length === 50);
      await m.clock.fastForward(6000);
      assert.deepStrictEqual(tidied(m), [], 'annulé : rien n\'est demandé');
      await read(m, /Match 2Rendez-vous 2$/);
      await m.click('#mArchive');
      await gone(m, '#mailBox');
      await m.clock.fastForward(5100);
      await until(() => tidied(m).length === 1, 'la demande');
      await gone(m, '#mundo');
      await until(async () => !(await (await fetch(srv.url + '/api/mails?limit=100', { headers: { 'X-Cortex': '1' } })).json()).items.some((x) => x.subject === 'Match 2'), 'archivé pour de vrai');
      // la page quittée pendant les 5 s : la demande part avant
      await read(m, /Match 3Rendez-vous 3$/);
      await m.click('#mArchive');
      await gone(m, '#mailBox');
      await m.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      await until(() => tidied(m).length === 2, 'partie avec la page');
      await m.clock.fastForward(6000);
      assert.strictEqual(tidied(m).length, 2, 'une seule fois');
    },
    async 'archiver refusé : la ligne revient ; occupé : deux nouveaux essais'() {
      const m = await open();
      const n = await rows(m);
      let kind = { status: 502, json: { error: 'Gmail ne répond pas.' } };
      await m.route('**/api/mail/tidy', (r) => r.fulfill(kind));
      await read(m, 'Samedi'); await m.click('#mArchive'); await gone(m, '#mailBox');
      await m.clock.fastForward(5100);
      await says(m, '#mundo', /Pas archivé.*Gmail ne répond pas\..*revenu/);
      assert.strictEqual(await rows(m), n);
      kind = { status: 409, json: { error: 'Synchronisation en cours.', busy: true } };
      await read(m, 'Samedi'); await m.click('#mArchive'); await gone(m, '#mailBox');
      for (let i = 0; i < 3; i++) { await m.clock.fastForward(5100); await until(() => tidied(m).length === 2 + i, `essai ${i + 1}`); await m.waitForTimeout(60); }
      await says(m, '#mundo', /Pas archivé/);
      kind = { status: 404, json: { error: 'Ce mail n\'est plus là.', gone: true } };
      await read(m, 'Samedi'); await m.click('#mArchive'); await gone(m, '#mailBox');
      await m.clock.fastForward(5100);
      await until(() => tidied(m).length === 5, 'parti');
      await m.waitForTimeout(80);
      assert.strictEqual(await row(m, 'Samedi').count(), 0, 'plus là : la ligne reste partie');
    },
    async 'refusé après le départ de la page : redit à l\'ouverture, puis plus'() {
      const { mail: real, outbox } = srv.accounts.deps;
      let go;
      const gate = new Promise((r) => { go = r; });
      const m = await open();
      await until(() => !srv.accounts.running.size, 'la boîte au calme');
      srv.accounts.deps.mail = { ...real, syncMail: async (o) => { await gate; return real.syncMail(o); } };
      const end = srv.accounts.sync('g1');
      await read(m, /Match 6Rendez-vous 6$/);
      await m.click('#mArchive');
      await gone(m, '#mailBox');
      const answered = m.waitForResponse((r) => r.url().endsWith('/api/mail/tidy'));
      await m.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      assert.strictEqual((await (await answered).json()).later, true, 'gardé par le serveur');
      srv.accounts.deps.outbox = { ...outbox, tidyImap: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:993'); } };
      go(); await end;
      Object.assign(srv.accounts.deps, { mail: real, outbox });
      const n = await open();
      await says(n, '#msay', /Pas archivé : « Match 6 »/);
      await n.waitForSelector('#mlist .ml');
      await n.click('#msay [data-mseen]');
      await until(async () => !/Match 6/.test(await n.textContent('#msay')), 'fermé');
      await until(async () => !(await (await fetch(srv.url + '/api/mails')).json()).undone.length, 'plus redit');
    },
    async '⋯ : corbeille confirmée, marquer lu, texte d\'origine'() {
      const m = await open();
      await read(m, /Match 4Rendez-vous 4$/);
      await m.click('#mMore'); await m.click('#mRead');
      await until(() => tidied(m).includes('read'), 'marqué lu');
      await m.click('#mMore'); await m.click('#mRaw');
      await m.waitForSelector('#mailIn .mv-raw[open]');
      await m.click('#mMore'); await m.click('#mTrash');
      await says(m, '#moreMail', /corbeille.*Gmail/i);
      assert.deepStrictEqual(tidied(m), ['read'], 'rien avant le oui');
      await m.click('#mTrashNo');
      await gone(m, '#moreMail');
      await m.click('#mMore'); await m.click('#mTrash'); await m.click('#mTrashYes');
      await until(() => tidied(m).includes('trash'), 'corbeille');
      await gone(m, '#mailBox');
      assert.strictEqual(await row(m, /Match 4Rendez-vous 4$/).count(), 0);
    },
    async 'en faire une tâche : l\'objet et un lien vers le mail'() {
      const m = await open();
      await read(m);
      await m.click('#mTask');
      await m.waitForSelector('#addBox:not([hidden])');
      assert.strictEqual(await m.inputValue('#addInput'), CLAIRE);
      await m.click('#addBox .c-add-got .main');
      await says(m, '#dadded', /Tâche ajoutée.*Attestation à rendre/);
      assert.ok(!(await m.textContent('#dadded')).includes('[['));
      assert.ok(await m.evaluate(() => { const r = document.querySelector('#dadded').getBoundingClientRect(); return document.querySelector('#dadded').contains(document.elementFromPoint(r.x + 20, r.y + 20)); }), 'visible par-dessus le mail');
      const note = fs.readdirSync(vaultDir, { recursive: true }).filter((f) => /\.md$/.test(f)).map((f) => fs.readFileSync(path.join(vaultDir, f), 'utf8')).join('\n');
      assert.match(note, /- \[ \] \[\[Mail\/Gmail\/[^\]|]+\|Attestation à rendre[^\]]*\]\]/);
      // le lien rouvre le mail
      await m.click('#mailBack'); await gone(m, '#mailBox');
      await m.click('#notesBtn');
      await m.evaluate(() => openNoteView('Tâches'));
      await m.click('#nbody a.wl >> text=Attestation');
      await m.waitForSelector('#mailIn .mv-body');
      assert.strictEqual(await m.textContent('#mailTitle'), CLAIRE);
    },
    async 'demander : l\'assistant ouvert sur ce mail'() {
      const m = await open();
      let body = null;
      await m.route('**/api/ai/chat', (r) => { body = r.request().postDataJSON(); return r.fulfill({ contentType: 'text/event-stream', body: 'data: {"type":"text","delta":"Oui."}\n\ndata: {"type":"done"}\n\n' }); });
      await read(m); await m.click('#mAsk');
      await says(m, '#about', /Attestation à rendre/);
      await snap(m, 'etat-demander');
      assert.strictEqual(await focus(m), 'q');
      await m.fill('#q', 'Que veut-elle ?'); await m.click('#send');
      await until(() => body, 'la question');
      assert.match(body.context.note, /^Mail\/Gmail\//);
      await m.click('#aboutX');
      await gone(m, '#about');
    },
    async 'répondre : rien avant 5 s, « Annuler », puis un seul mail'() {
      const m = await open();
      const before = smtp.mails.length;
      await reply(m);
      assert.match(await m.textContent('#replyTitle'), /Répondre à Claire Durand/);
      assert.ok(await m.isDisabled('#rSend'), 'rien d\'écrit : rien à envoyer');
      assert.strictEqual(sent(m).length, 0); assert.ok(m.asked.some((x) => x.check), 'vérifié d\'abord');
      await m.fill('#rBody', 'Bonjour, voici mon attestation.');
      await m.click('#rSend');
      await says(m, '#rFoot', /Part dans [45] s/);
      await snap(m, 'etat-part');
      await m.click('#rStop');
      await m.clock.fastForward(8000);
      assert.strictEqual(sent(m).length, 0, 'annulé');
      assert.strictEqual(await m.inputValue('#rBody'), 'Bonjour, voici mon attestation.');
      await m.click('#rSend');
      await says(m, '#rFoot', /Part dans/);
      await m.clock.fastForward(5200);
      await gone(m, '#replyBox');
      await says(m, '#toast', /Réponse envoyée à Claire Durand/);
      assert.strictEqual(smtp.mails.length, before + 1);
      assert.deepStrictEqual(smtp.mails[before].to, ['claire.durand@ecole.exemple']);
      assert.match(sent(m)[0].once, /^[0-9a-f]{32}$/);
      await m.click('#mReply');
      assert.strictEqual(await m.inputValue('#rBody'), '', 'partie : plus rien de gardé');
    },
    async 'réponse perdue : gardée, renvoyée avec le même numéro, partie une fois'() {
      const m = await open();
      const before = smtp.mails.length;
      let lost = true;
      await m.route('**/api/mail/reply', async (r) => { if (!lost || r.request().postDataJSON().check) return r.continue(); lost = false; await r.fetch(); return r.abort(); });
      await reply(m);
      await m.fill('#rBody', 'Une seule fois.');
      await m.click('#rSend'); await says(m, '#rFoot', /Part dans/); await m.clock.fastForward(5200);
      await says(m, '#rSay', /Ta réponse est gardée ici/);
      assert.strictEqual(smtp.mails.length, before + 1);
      // la page rechargée : la réponse attend dans la liste
      await m.reload({ waitUntil: 'load' });
      await m.waitForSelector('#mlist [data-kept]');
      await snap(m, 'etat-gardee');
      await m.click('#mlist [data-kept]');
      await ready(m);
      assert.strictEqual(await m.inputValue('#rBody'), 'Une seule fois.');
      await m.click('#rSend'); await says(m, '#rFoot', /Part dans/); await m.clock.fastForward(5200);
      await gone(m, '#replyBox');
      assert.strictEqual(smtp.mails.length, before + 1, 'jamais deux fois');
      const [a, b] = sent(m); assert.strictEqual(a.once, b.once);
      await m.waitForFunction(() => !document.querySelector('#mlist [data-kept]'));
    },
    async 'réponse perdue puis changée (texte, adresse) : dit, rien ne repart, rien n\'est perdu'() {
      for (const change of ['texte', 'adresse']) {
        const m = await open();
        const before = smtp.mails.length;
        let lost = true;
        await m.route('**/api/mail/reply', async (r) => { if (!lost || r.request().postDataJSON().check) return r.continue(); lost = false; await r.fetch(); return r.abort(); });
        await reply(m);
        await m.fill('#rBody', 'Première version.');
        await m.click('#rSend'); await says(m, '#rFoot', /Part dans/); await m.clock.fastForward(5200);
        await says(m, '#rSay', /n'a pas répondu/);
        if (change === 'texte') await m.fill('#rBody', 'Seconde version.');
        else { await m.click('#rToLine'); await m.fill('#rTo', 'vie@ecole.exemple'); await m.clock.fastForward(1000); await m.check('#rKnown'); }
        await m.click('#rSend'); await says(m, '#rFoot', /Part dans/); await m.clock.fastForward(5200);
        await says(m, '#rSay', /déjà partie, sans tes derniers changements/);
        assert.strictEqual(await m.inputValue('#rBody'), change === 'texte' ? 'Seconde version.' : 'Première version.');
        assert.strictEqual(smtp.mails.length, before + 1, change);
        await m.click('#rDrop'); await m.click('#rDrop'); await gone(m, '#replyBox');
        await m.context().close();
      }
    },
    async 'peut-être parti : dit, jamais renvoyé seul'() {
      const m = await open();
      const before = smtp.mails.length;
      smtp.mode = 'lost';
      try {
        await reply(m);
        await m.fill('#rBody', 'Peut-être.');
        await m.click('#rSend'); await says(m, '#rFoot', /Part dans/); await m.clock.fastForward(5200);
        await says(m, '#rSay', /peut-être déjà parti.*regarde dans tes mails envoyés/);
        await m.clock.fastForward(60000);
        assert.strictEqual(sent(m).length, 1, 'jamais renvoyé seul');
        await says(m, '#rSend', /Renvoyer quand même/);
      } finally { smtp.mode = 'ok'; }
      await m.click('#rSend'); await says(m, '#rFoot', /Part dans/); await m.clock.fastForward(5200);
      await gone(m, '#replyBox');
      const [a, b] = sent(m);
      assert.notStrictEqual(a.once, b.once, 'un nouveau numéro, au toucher');
      assert.strictEqual(smtp.mails.length, before + 2);
    },
    async 'pas envoyé : la cause, la réponse gardée, « Réessayer »'() {
      const m = await open();
      await m.route('**/api/mail/reply', (r) => (r.request().postDataJSON().check ? r.continue() : r.fulfill({ status: 502, json: { error: 'Gmail n\'a pas répondu.' } })));
      await reply(m);
      await m.fill('#rBody', 'Bonjour');
      await m.click('#rSend'); await says(m, '#rFoot', /Part dans/); await m.clock.fastForward(5200);
      await says(m, '#rSay', /Pas envoyé.*Gmail n'a pas répondu\..*Ta réponse est gardée ici\./);
      await says(m, '#rSend', /Réessayer/);
      await snap(m, 'etat-pas-envoye');
      await m.click('#replyClose'); await gone(m, '#replyBox');
      await says(m, '#mReply', /Reprendre/);
      await m.click('#mReply'); assert.strictEqual(await m.inputValue('#rBody'), 'Bonjour');
      await m.click('#rDrop'); await m.click('#rDrop');
      await gone(m, '#replyBox');
      await says(m, '#mReply', /^\s*Répondre/);
    },
    async 'adresse nouvelle : la case d\'abord'() {
      const m = await open();
      const before = smtp.mails.length;
      await reply(m);
      await m.fill('#rBody', 'Bonjour');
      await m.click('#rToLine');
      await m.fill('#rTo', 'nouveau@ailleurs.exemple');
      assert.ok(await m.isDisabled('#rSend'), 'pas avant d\'avoir vérifié');
      await m.clock.fastForward(1000);
      await says(m, '#rNew', /Première fois que tu lui écris\. Vérifie l'adresse, puis coche/);
      await says(m, '#rNew', /nouveau@ailleurs\.exemple/);
      assert.ok(await m.isDisabled('#rSend'));
      await m.check('#rKnown');
      await m.click('#rSend'); await says(m, '#rFoot', /Part dans/); await m.clock.fastForward(5200);
      await gone(m, '#replyBox');
      assert.strictEqual(sent(m)[0].known, true);
      assert.deepStrictEqual(smtp.mails[before].to, ['nouveau@ailleurs.exemple']);
      assert.strictEqual(smtp.mails.length, before + 1);
    },
    async 'répondre à tous, transférer, joindre'() {
      const m = await open();
      const before = smtp.mails.length;
      await read(m);
      await m.click('#mMore'); await m.click('#mAll'); await ready(m);
      await m.click('#rToLine');
      await m.waitForFunction(() => /vie@ecole\.exemple/.test(document.querySelector('#rTo').value + document.querySelector('#rCc').value));
      await m.click('#replyClose'); await gone(m, '#replyBox');
      await m.click('#mMore'); await m.click('#mFwd');
      await says(m, '#replyTitle', /Transférer/);
      assert.strictEqual(await m.inputValue('#rTo'), '');
      assert.strictEqual(await m.inputValue('#rSubject'), 'Tr : ' + CLAIRE);
      await m.fill('#rBody', 'Pour info.');
      await m.clock.fastForward(1000);
      assert.ok(await m.isDisabled('#rSend'), 'sans destinataire, rien ne part (jamais à l\'expéditeur)');
      await m.fill('#rTo', 'claire.durand@ecole.exemple'); await m.clock.fastForward(1000);
      await m.click('#rAttach'); await m.fill('#fq', 'attestation'); await m.clock.fastForward(400);
      await m.click('#flist button >> text=Attestation RC');
      await gone(m, '#fileBox');
      await says(m, '#rFiles', /Attestation RC\.txt/);
      await m.waitForFunction(() => !document.querySelector('#rSend').disabled);
      await m.click('#rSend'); await says(m, '#rFoot', /Part dans/); await m.clock.fastForward(5200);
      await gone(m, '#replyBox');
      assert.strictEqual(smtp.mails.length, before + 1);
      assert.match(smtp.mails[before].raw, /Attestation RC\.txt/);
    },
    async 'brouillon : rangé dans la boîte, rien d\'envoyé'() {
      const m = await open();
      const before = smtp.mails.length;
      await reply(m, 'Samedi');
      await m.fill('#rBody', 'On verra');
      await m.click('#rDraft');
      await gone(m, '#replyBox');
      await says(m, '#toast', /Brouillon/);
      assert.deepStrictEqual([sent(m).length, sent(m)[0].draft, smtp.mails.length], [1, true, before]);
    },
    async 'rédigé par l\'assistant : relu, repris, arrêté ; dicté'() {
      const m = await open({ go: false });
      await m.addInitScript(() => { window.SpeechRecognition = class { start() { setTimeout(() => { this.onresult({ results: [[{ transcript: 'dis oui' }]] }); this.onend(); }); } stop() {} }; window.webkitSpeechRecognition = window.SpeechRecognition; });
      await m.reload(); await m.click('#mailsTab'); await m.waitForSelector('#mlist .ml');
      await reply(m);
      await m.fill('#rBody', 'mon texte');
      await m.fill('#rAsk', 'dis oui'); await m.click('#rWrite');
      await m.waitForFunction(() => document.querySelector('#rBody').value.startsWith('Bonjour Madame'));
      assert.ok(asked, 'l\'assistant a été demandé');
      assert.strictEqual(sent(m).length, 0, 'il écrit, il n\'envoie pas');
      await m.click('#rBefore');
      assert.strictEqual(await m.inputValue('#rBody'), 'mon texte');
      answer = () => new Promise(() => {});
      await m.fill('#rAsk', 'encore'); await m.click('#rWrite');
      await says(m, '#rFoot', /L'assistant écrit/);
      await m.click('#rStop');
      await m.waitForFunction(() => !document.querySelector('#rBody').readOnly);
      assert.strictEqual(await m.inputValue('#rBody'), 'mon texte');
      answer = async () => 'Oui.';
      await m.click('#rMic');
      await m.waitForFunction(() => document.querySelector('#rBody').value === 'mon texte dis oui');
      await m.fill('#rAsk', ''); await m.click('#rAskMic');
      await m.waitForFunction(() => document.querySelector('#rAsk').value === 'dis oui');
      assert.strictEqual(await m.inputValue('#rBody'), 'mon texte dis oui');
    },
    async 'sans réseau : les boutons qui écrivent s\'éteignent, le texte reste'() {
      const m = await open();
      await reply(m);
      await m.fill('#rBody', 'Bonjour');
      await m.context().setOffline(true);
      await m.waitForFunction(() => document.querySelector('#rSend').disabled && document.querySelector('#rDraft').disabled);
      await says(m, '#rSay', /Pas de réseau/);
      assert.strictEqual(await m.inputValue('#rBody'), 'Bonjour');
      await m.context().setOffline(false);
      await m.waitForFunction(() => !document.querySelector('#rSend').disabled);
    },
    async 'la page quittée pendant le compte : partie une fois'() {
      const m = await open();
      const before = smtp.mails.length;
      await reply(m);
      await m.fill('#rBody', 'Je file.');
      await m.click('#rSend'); await says(m, '#rFoot', /Part dans/);
      await m.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      await until(() => smtp.mails.length === before + 1, 'partie');
      await m.clock.fastForward(8000);
      await gone(m, '#replyBox');
      assert.strictEqual(sent(m).length, 1);
      // fermer la réponse pendant le compte : rien ne part
      await m.click('#mReply'); await ready(m); await m.fill('#rBody', 'Non.'); await m.click('#rSend'); await says(m, '#rFoot', /Part dans/);
      await m.goBack(); await gone(m, '#replyBox');
      await m.clock.fastForward(8000);
      assert.strictEqual(sent(m).length, 1);
    },
    async 'cibles de 44 px, rien ne dépasse, contraste du cadre, clair et sombre'() {
      const wrong = [];
      for (const scheme of ['light', 'dark']) {
        const m = await open({ scheme });
        const look = async (name) => {
          await m.clock.fastForward(700); await m.waitForTimeout(120);
          for (const x of await m.evaluate(() => {
            const bad = [];
            const top = [...document.querySelectorAll('.panel:not([hidden])')].pop() || document.body;
            for (const el of top.querySelectorAll('button, input, textarea, summary, a[href]')) {
              if (!el.checkVisibility() || el.closest('[inert]') || el.matches('.mv-p a')) continue;
              const r = (el.matches('[type=checkbox]') ? el.closest('label') : el).getBoundingClientRect();
              if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
              if (r.width < 43.5 || r.height < 43.5) bad.push(`${el.id || el.className || el.textContent.slice(0, 20)} ${Math.round(r.width)}×${Math.round(r.height)}`);
              if (el.matches('input:not([type=checkbox]), textarea') && parseFloat(getComputedStyle(el).fontSize) < 16) bad.push(`${el.id} : ${getComputedStyle(el).fontSize}`);
            }
            const over = document.documentElement.scrollWidth - innerWidth;
            if (over > 0) bad.push(`dépasse de ${over} px`);
            return bad;
          })) wrong.push(`${name} ${scheme} : ${x}`);
          if (shots) await m.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
        };
        await look('mails');
        await m.click('#boxes'); await look('mails-boites'); await m.goBack(); await gone(m, '#boxBox');
        await read(m); await look('mail');
        await m.click('#mMore'); await look('mail-plus'); await m.goBack(); await gone(m, '#moreMail');
        await m.goBack(); await gone(m, '#mailBox'); await read(m, 'Convocation au tournoi'); await look('mail-pieces');
        await m.locator('#mailIn [data-att]', { hasText: 'Convocation' }).click(); await m.waitForSelector('#attText:not([hidden])'); await look('piece-jointe'); await m.goBack(); await gone(m, '#attBox');
        await m.locator('#mailIn [data-att]', { hasText: 'abime' }).click(); await m.waitForSelector('#attBox .c-say'); await look('piece-abimee'); await m.goBack(); await gone(m, '#attBox'); await m.goBack(); await gone(m, '#mailBox'); await read(m);
        await m.click('#mReply'); await ready(m); await m.fill('#rBody', 'Bonjour Madame,\n\nVoici mon attestation, valable jusqu\'en septembre.\n\nBonne journée,\nCamille'); await look('repondre');
        await m.click('#rToLine'); await m.fill('#rTo', 'nouveau@ailleurs.exemple'); await m.clock.fastForward(1000); await m.waitForSelector('#rKnown'); await look('repondre-nouvelle');
        await m.click('#rDrop'); await m.click('#rDrop'); await gone(m, '#replyBox');
        await m.click('#mArchive'); await gone(m, '#mailBox'); await look('mails-archive'); await m.click('#mundoBack');
        await m.context().close();
      }
      assert.deepStrictEqual(wrong, []);
    },
  };
  const failed = [];
  try {
    for (const [name, run] of Object.entries(scenes)) {
      if (process.env.CORTEX_MAILS_SCENE && !name.includes(process.env.CORTEX_MAILS_SCENE)) continue;
      const n = errors.length;
      try { await run(); } catch (e) { failed.push(`${name} : ${e.message.split('\n').slice(0, 8).join('\n    ')} ${(e.stack.match(/test_phone_mails\.js:\d+/g) || []).join(' ')}`); }
      if (errors.length > n) failed.push(`${name} : erreur de la page : ${errors.slice(n).join(' | ')}`);
      for (const c of chrome.contexts()) await c.close().catch(() => {});
    }
  } finally { await chrome.close(); srv.close(); srv.server.closeAllConnections?.(); smtp.close(); imap.close(); }
  assert.ok(!failed.length, `${failed.length} en échec\n- ${failed.join('\n- ')}`);
  console.log(`phone mails: OK (${Object.keys(scenes).length} essais dans Chromium)`);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
