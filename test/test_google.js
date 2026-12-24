// Google Drive through a fake Google (sign-in page, token, Drive API): the sign-in on Google's page with
// its answer on 127.0.0.1, the files shared with the user and the folders they hold, the user's own files
// when asked, the search done by Google (every word, then any of them), the text of one file read only on
// demand (whole, in parts or only the passages around some words), what the assistant's notes search adds
// from the Drive, the secret kept encrypted, an access that expired, and the routes of the server. Never the real Google.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const assert = require('assert');
const { spawn } = require('child_process');
const [repo, scratch] = require('./env').args;
process.env.CORTEX_DATA_DIR = fs.mkdtempSync(path.join(scratch, 'gdata-'));

const CLIENT = { installed: { client_id: '1234-abc.apps.googleusercontent.com', client_secret: 'SECRET-du-faux-client', redirect_uris: ['http://localhost'] } };
const DOC = 'application/vnd.google-apps.document';
const SHEET = 'application/vnd.google-apps.spreadsheet';
const FOLDER = 'application/vnd.google-apps.folder';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const anne = { displayName: 'Anne Martin', emailAddress: 'anne@ex.fr' };
const moi = { displayName: 'Moi', emailAddress: 'moi@gmail.com' };
const file = (id, name, mimeType, more = {}) => ({ id, name, mimeType, modifiedTime: '2026-11-20T10:00:00.000Z', webViewLink: 'https://drive.google.com/file/d/' + id, ownedByMe: false, owners: [anne], sharingUser: anne, ...more });
const SHARED = [
  file('docA00001', 'Compte rendu de réunion', DOC),
  file('pdfB00001', 'Facture 2026.pdf', 'application/pdf', { size: '52000' }),
  file('foldF0001', 'Projet commun', FOLDER),
  file('imgC00001', 'Photo de groupe.jpg', 'image/jpeg', { size: '900000' }),
  file('shortS001', 'Raccourci', 'application/vnd.google-apps.shortcut'),
];
const IN_F1 = [file('sheetD001', 'Budget partagé', SHEET, { parents: ['foldF0001'] }), file('foldG0001', 'Annexes', FOLDER, { parents: ['foldF0001'] })];
const IN_F2 = [file('textE0001', 'notes.txt', 'text/plain', { size: '30', parents: ['foldG0001'] }), file('wordW0001', 'Contrat.docx', DOCX, { size: '36952', parents: ['foldG0001'] })];
const OWN = [
  file('foldP0001', 'Perso', FOLDER, { ownedByMe: true, owners: [moi], sharingUser: undefined }),
  file('ownH00001', 'Mes impôts', DOC, { ownedByMe: true, owners: [moi], sharingUser: undefined, parents: ['foldP0001'] }),
  file('ownI00001', 'À la racine.txt', 'text/plain', { size: '12', ownedByMe: true, owners: [moi], sharingUser: undefined, parents: ['root0'] }),
];
const ALL = [...SHARED, ...IN_F1, ...IN_F2, ...OWN];
// a long shared document Cortex did not list: only Google's own search finds what it says
const LONG = file('longL0001', "Réunion d'organisation : vacances au ski", DOC);
const LONG_TEXT = 'Ordre du jour. ' + 'Point divers sans rapport. '.repeat(2500) + 'Chèques de caution : 200 € pour le ménage et 1000 € pour le matériel. ' + 'Suite du compte rendu. '.repeat(1000);
const TEXTS = { longL0001: LONG_TEXT, docA00001: 'Décision : on garde le fournisseur actuel.', sheetD001: 'Poste,Montant\nLoyer,650\n', textE0001: 'Penser à rappeler Anne.', ownH00001: 'Déclaration 2026.', ownI00001: 'tout en haut' };

const seen = { queries: [], content: [], grants: [], throttled: false, challenge: '', redirect: '' };
let revoked = false; let atN = 0; let who = moi;
const json = (res, code, o, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
const google = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/token') {
      const f = Object.fromEntries(new URLSearchParams(body));
      seen.grants.push(f.grant_type);
      if (f.client_id !== CLIENT.installed.client_id || f.client_secret !== CLIENT.installed.client_secret) return json(res, 401, { error: 'invalid_client' });
      if (f.grant_type === 'authorization_code') {
        if (f.code === 'sans-jeton-durable') return json(res, 200, { access_token: 'at0', expires_in: 3600 });
        if (f.code !== 'code-ok') return json(res, 400, { error: 'invalid_grant' });
        assert.strictEqual(f.redirect_uri, seen.redirect, 'the same redirect as on the sign-in page');
        assert.strictEqual(crypto.createHash('sha256').update(f.code_verifier).digest('base64url'), seen.challenge, 'PKCE');
        return json(res, 200, { access_token: 'at' + ++atN, refresh_token: 'rt1', expires_in: 3600 });
      }
      if (revoked || f.refresh_token !== 'rt1') return json(res, 400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
      return json(res, 200, { access_token: 'at' + ++atN, expires_in: 3600 }); // Google gives no new refresh token
    }
    if (!/^Bearer at\d+$/.test(req.headers.authorization || '')) return json(res, 401, { error: { message: 'Invalid Credentials' } });
    const p = u.pathname.replace('/drive/v3', '');
    if (p === '/about') return json(res, 200, { user: who });
    if (p === '/files') {
      const q = u.searchParams.get('q');
      seen.queries.push(q);
      if (!seen.throttled) { seen.throttled = true; return json(res, 429, { error: { message: 'slow down' } }, { 'Retry-After': '1' }); }
      if (q.startsWith('sharedWithMe')) { // two pages
        return u.searchParams.get('pageToken') ? json(res, 200, { files: SHARED.slice(3) }) : json(res, 200, { files: SHARED.slice(0, 3), nextPageToken: 'p2' });
      }
      // one answer cut (a network that drops, a request that times out): asked again, the sync goes on
      if (q.startsWith("'foldF0001' in parents") && !seen.cut) { seen.cut = true; return req.socket.destroy(); }
      if (q.startsWith("'foldF0001' in parents")) return json(res, 200, { files: IN_F1 });
      if (q.startsWith("'foldG0001' in parents")) return json(res, 200, { files: IN_F2 });
      if (q.startsWith("'me' in owners")) return json(res, 200, { files: OWN });
      if (/^\(?fullText contains/.test(q)) { // every word, or (any of them)
        const words = [...q.matchAll(/fullText contains '([^']*)'/g)].map((m) => m[1].toLowerCase().replace(/"/g, ''));
        const hay = (f) => (f.name + ' ' + (TEXTS[f.id] || '')).toLowerCase();
        const match = (f) => (q.startsWith('(') ? words.some((w) => hay(f).includes(w)) : words.every((w) => hay(f).includes(w)));
        return json(res, 200, { files: [...ALL, file('ailleurs1', 'Fournisseur hors liste', DOC), LONG].filter((f) => f.mimeType !== FOLDER && match(f)) });
      }
      return json(res, 400, { error: { message: 'bad q ' + q } });
    }
    const m = /^\/files\/([\w-]+)(\/export)?$/.exec(p);
    if (m) {
      const f = [...ALL, LONG].find((x) => x.id === m[1]);
      if (!f) return json(res, 404, { error: { message: 'File not found' } });
      if (!m[2] && u.searchParams.get('alt') !== 'media') return json(res, 200, f);
      seen.content.push(f.id + (m[2] ? ':' + u.searchParams.get('mimeType') : ':media'));
      if (m[2]) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('﻿' + TEXTS[f.id]); }
      res.writeHead(200, { 'Content-Type': f.mimeType });
      return res.end(f.mimeType === DOCX ? fs.readFileSync(path.join(repo, 'test', 'fixtures', 'docs', 'Contrat.docx')) : TEXTS[f.id]);
    }
    json(res, 404, { error: { message: 'not found ' + p } });
  });
});

google.listen(0, '127.0.0.1', async () => {
  const fake = `http://127.0.0.1:${google.address().port}`;
  process.env.CORTEX_GOOGLE_LOGIN = fake + '/auth';
  process.env.CORTEX_GOOGLE_TOKEN = fake + '/token';
  process.env.CORTEX_GOOGLE_API = fake + '/drive/v3';
  const { Vault } = require(repo + '/lib/vault');
  const { Accounts } = require(repo + '/lib/accounts');
  const G = require(repo + '/lib/google');
  const secrets = require(repo + '/lib/secrets');
  const { dataDir } = require(repo + '/lib/items');
  const until = async (fn, ms = 30000) => { const t = Date.now(); while (!(await fn())) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 50)); } };
  // what the user's browser does once they said yes on Google's page
  const browser = (flowUrl, code = 'code-ok', state) => {
    const u = new URL(flowUrl);
    seen.redirect = u.searchParams.get('redirect_uri'); seen.challenge = u.searchParams.get('code_challenge');
    return fetch(`${seen.redirect}/?${new URLSearchParams({ code, state: state ?? u.searchParams.get('state') })}`);
  };
  let srv = null;
  try {
    // ---------- the file downloaded from the Google console ----------
    assert.deepStrictEqual(G.parseClient(JSON.stringify(CLIENT)), { clientId: CLIENT.installed.client_id, clientSecret: CLIENT.installed.client_secret, kind: 'desktop', redirectUris: undefined });
    assert.throws(() => G.parseClient('pas du json'), /JSON illisible/);
    assert.strictEqual(G.parseClient(JSON.stringify({ web: CLIENT.installed })).kind, 'web', 'un identifiant « Application Web » : pour le téléphone');
    assert.throws(() => G.parseClient(JSON.stringify({ installed: { client_id: 'x' } })), /client_id et client_secret/);
    assert.match(G.searchQuery("l'été  budget"), /^fullText contains 'été' and fullText contains 'budget' and trashed = false/);
    assert.ok(G.searchTerms(`x' or name contains 'y" z\\`).every((x) => !/['"\\]/.test(x.t)), 'nothing typed can close the quotes of the query');
    assert.throws(() => G.searchQuery('  '), /chercher/);

    // ---------- sign-in ----------
    const root = fs.mkdtempSync(path.join(scratch, 'gv-'));
    fs.writeFileSync(path.join(root, 'Note.md'), '# Note\nRien sur le budget ici.\n');
    const vault = new Vault(root).scan();
    const acc = new Accounts(vault);
    await assert.rejects(() => acc.add({ type: 'google', label: 'x' }), /page de Google/);
    await assert.rejects(() => acc.startGoogle({}), /Choisis le fichier/);
    await assert.rejects(() => acc.driveSearch('budget'), /Aucun compte Google Drive/);
    const flow = await acc.startGoogle({ client: JSON.stringify(CLIENT), label: 'Drive de Mathéo' });
    const u = new URL(flow.url);
    assert.ok(flow.url.startsWith(fake + '/auth?'));
    assert.strictEqual(u.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.readonly', 'read only, nothing else');
    assert.match(u.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.deepStrictEqual(['response_type', 'code_challenge_method', 'access_type', 'prompt'].map((k) => u.searchParams.get(k)), ['code', 'S256', 'offline', 'consent']);
    assert.ok(!flow.url.includes(CLIENT.installed.client_secret), 'the secret never goes through the browser');
    assert.strictEqual(acc.flowStatus(flow.flowId).status, 'waiting');
    // an answer that is not the one of this sign-in changes nothing
    assert.strictEqual((await browser(flow.url, 'code-ok', 'un-autre-state')).status, 400);
    assert.strictEqual((await fetch(u.searchParams.get('redirect_uri') + '/favicon.ico')).status, 404);
    assert.strictEqual(acc.flowStatus(flow.flowId).status, 'waiting');
    const back = await browser(flow.url);
    assert.strictEqual(back.status, 200);
    assert.match(await back.text(), /Connexion réussie/);
    await until(() => acc.flowStatus(flow.flowId).status !== 'waiting');
    const st = acc.flowStatus(flow.flowId);
    assert.strictEqual(st.status, 'done', st.error); assert.strictEqual(st.user, 'moi@gmail.com');
    await assert.rejects(fetch(u.searchParams.get('redirect_uri') + '/?code=x&state=y'), 'the listener is closed once Google answered');
    const id = st.accountId;

    // ---------- depuis le téléphone (mode serveur) : Google renvoie au serveur, identifiant « Application Web » ----------
    const ret = 'https://serveur.test/oauth/google';
    const root2 = fs.mkdtempSync(path.join(scratch, 'gw-'));
    const acc2 = new Accounts(new Vault(root2).scan());
    await assert.rejects(() => acc2.startGoogle({ client: JSON.stringify(CLIENT), redirectUri: ret }), /Application Web.*https:\/\/serveur\.test\/oauth\/google/s, 'un identifiant de bureau ne sert pas au téléphone');
    await assert.rejects(() => acc2.startGoogle({ client: JSON.stringify({ web: { ...CLIENT.installed, redirect_uris: ['https://ailleurs.test/cb'] } }), redirectUri: ret }), /URI de redirection autorisée est https:\/\/serveur\.test/);
    const wf = await acc2.startGoogle({ client: JSON.stringify({ web: { ...CLIENT.installed, redirect_uris: [ret] } }), redirectUri: ret, label: 'Drive (téléphone)' });
    const wu = new URL(wf.url);
    assert.strictEqual(wu.searchParams.get('redirect_uri'), ret);
    seen.redirect = ret; seen.challenge = wu.searchParams.get('code_challenge');
    assert.strictEqual((await G.webCallback(new URLSearchParams({ state: 'faux', code: 'code-ok' }))).status, 400, 'une réponse inconnue est refusée');
    const okPage = await G.webCallback(new URLSearchParams({ state: wu.searchParams.get('state'), code: 'code-ok' }));
    assert.match(okPage.title, /réussie/);
    assert.strictEqual((await G.webCallback(new URLSearchParams({ state: wu.searchParams.get('state'), code: 'code-ok' }))).status, 400, 'une seule fois');
    await until(() => acc2.flowStatus(wf.flowId).status !== 'waiting');
    assert.strictEqual(acc2.flowStatus(wf.flowId).status, 'done', acc2.flowStatus(wf.flowId).error);
    const wacc = acc2._all().find((x) => x.id === acc2.flowStatus(wf.flowId).accountId);
    assert.strictEqual(wacc.clientKind, 'web');
    // reconnecter depuis le téléphone : l'identifiant web gardé est repris, sans fichier
    const again = await acc2.startGoogle({ account: wacc.id, redirectUri: ret });
    assert.strictEqual(new URL(again.url).searchParams.get('redirect_uri'), ret);
    acc2.cancelFlow(again.flowId);
    // sur le PC, le même compte web ne sert pas d'identifiant de bureau
    await assert.rejects(() => acc2.startGoogle({ what: 'drive' }), /Application de bureau/);
    // sa synchro finie avant la suite : le faux Google coupe une réponse, elle est redemandée une seconde après, et tomberait
    // au milieu des questions comptées plus bas
    await until(() => !acc2.running.has(wacc.id) && acc2.list().find((x) => x.id === wacc.id)?.lastSync);
    const phone = acc2.list().find((x) => x.id === wacc.id);
    assert.deepStrictEqual([phone.error, phone.files], [null, 6], 'la liste du second compte est entière aussi');
    acc2.stop?.();

    // ---------- the list of files: shared with me, and inside the shared folders ----------
    await until(() => !acc.running.has(id) && acc.list().find((a) => a.id === id)?.lastSync);
    let a = acc.list().find((x) => x.id === id);
    assert.strictEqual(a.error, null);
    assert.deepStrictEqual([a.typeLabel, a.label, a.user, a.files, a.mine], ['Google Drive', 'Drive de Mathéo', 'moi@gmail.com', 6, false]);
    assert.ok(seen.throttled, 'a 429 was waited out');
    assert.ok(seen.cut, 'a cut answer was asked again instead of failing the sync');
    assert.ok(!seen.queries.some((q) => q.startsWith("'me' in owners")), 'my own files were not asked for');
    assert.deepStrictEqual(seen.content, [], 'no content is read by the synchronisation');
    const drive = () => [...vault.items.values()].filter((i) => i.kind === 'drive');
    assert.deepStrictEqual(drive().map((i) => i.title).sort(), ['Budget partagé', 'Compte rendu de réunion', 'Contrat.docx', 'Facture 2026.pdf', 'Photo de groupe.jpg', 'notes.txt']);
    const budget = drive().find((i) => i.title === 'Budget partagé');
    assert.match(budget.id, /^Drive\/Drive de Mathéo\/Budget partagé · [0-9a-f]{6}$/);
    assert.deepStrictEqual([budget.drive.fileId, budget.drive.type, budget.drive.folder, budget.drive.shared, budget.drive.sharedBy], ['sheetD001', 'Google Sheets', 'Projet commun', true, 'Anne Martin <anne@ex.fr>']);
    assert.strictEqual(drive().find((i) => i.title === 'notes.txt').drive.folder, 'Projet commun/Annexes');
    assert.match(budget.content, /Partagé par : Anne Martin/);
    assert.ok(!budget.content.includes('Loyer'), 'the content of the file is not in Cortex');
    // kept outside the notes folder, the secret encrypted
    const dir = dataDir(root);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'drive', id + '.json'), 'utf8')).files.length, 6);
    assert.deepStrictEqual(fs.readdirSync(root).filter((n) => !n.startsWith('.') && n !== '_brain'), ['Note.md'], 'nothing written in the notes folder');
    const rawText = fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8');
    const raw = JSON.parse(rawText).find((x) => x.id === id);
    assert.ok(raw.secret.startsWith(process.platform === 'win32' ? 'dpapi:' : 'plain:'), 'encrypted by Windows (plain only off Windows)');
    assert.ok(!rawText.includes(CLIENT.installed.client_secret) && !rawText.includes('rt1'), 'neither the client secret nor the token in clear');
    assert.deepStrictEqual(JSON.parse(await secrets.unprotect(raw.secret)), { refresh: 'rt1', clientSecret: CLIENT.installed.client_secret });
    // found by name, with type:drive or in the search of the page; never mixed into the notes of the assistant
    assert.strictEqual(vault.search('budget type:drive')[0].id, budget.id);
    assert.ok(vault.search('budget').some((r) => r.id === budget.id));
    assert.deepStrictEqual(vault.search('budget', { withItems: false }).map((r) => r.id), ['Note']);
    assert.throws(() => vault.write(budget.id, 'x'), /ne se modifie pas/);
    // loaded again from the cache at the next start, without asking Google
    const before = seen.queries.length;
    const vault2 = new Vault(root).scan();
    require(repo + '/lib/items').loadItems(vault2);
    assert.strictEqual([...vault2.items.values()].filter((i) => i.kind === 'drive').length, 6);
    assert.deepStrictEqual(seen.queries.slice(before), []);

    // ---------- search: Google looks into the files itself ----------
    const found = await acc.driveSearch('fournisseur');
    assert.deepStrictEqual(found.errors, []);
    assert.deepStrictEqual(found.results.map((r) => [r.name, r.id, r.fileId]), [['Compte rendu de réunion', drive().find((i) => i.title === 'Compte rendu de réunion').id, 'docA00001'], ['Fournisseur hors liste', null, 'ailleurs1']]);
    assert.strictEqual(found.results[0].account, id);
    assert.deepStrictEqual(seen.content, [], 'searching reads no file');

    // ---------- the text of one file, when asked ----------
    const doc = await acc.driveRead({ id: found.results[0].id });
    assert.deepStrictEqual([doc.name, doc.type, doc.text, doc.truncated, doc.note], ['Compte rendu de réunion', 'Google Docs', TEXTS.docA00001, undefined, undefined]);
    const sheet = await acc.driveRead({ id: budget.id });
    assert.match(sheet.text, /Loyer,650/); assert.match(sheet.note, /première feuille/);
    assert.strictEqual((await acc.driveRead({ fileId: 'textE0001' })).text, TEXTS.textE0001);
    assert.match((await acc.driveRead({ fileId: 'wordW0001', account: id })).text, /\S{3}/, 'a Word file is downloaded and read in memory');
    const tmp = path.join(dir, 'drive', 'tmp');
    assert.ok(!fs.existsSync(tmp) || fs.readdirSync(tmp).length === 0, 'no copy left');
    const img = await acc.driveRead({ fileId: 'imgC00001' });
    assert.strictEqual(img.text, ''); assert.match(img.note, /pas de texte lisible/);
    assert.deepStrictEqual(seen.content, ['docA00001:text/plain', 'sheetD001:text/csv', 'textE0001:media', 'wordW0001:media'], 'an image is not downloaded');
    await assert.rejects(() => acc.driveRead({ id: 'Note' }), /inconnu/);
    await assert.rejects(() => acc.driveRead({ fileId: '../etc' }), /invalide/);
    await assert.rejects(() => acc.driveRead({ fileId: 'inconnu999' }), /introuvable/);

    // ---------- a softer search: empty words left out, every word first, then any of them ----------
    assert.deepStrictEqual(G.searchTerms('le chèque de caution d\'Orcières "vacances au ski"').map((x) => x.t), ['chèque', 'caution', 'Orcières', 'vacances au ski']);
    assert.deepStrictEqual(G.searchTerms('le de').map((x) => x.t), ['le', 'de'], 'only empty words: kept, rather than nothing to search');
    assert.throws(() => G.searchQuery('  '), /Que faut-il chercher/);
    let q0 = seen.queries.length;
    // no file holds the three words: the one that holds two of them is still found, marked partial
    const soft = await acc.driveSearch('caution chèque Orcières');
    assert.deepStrictEqual(soft.results.map((r) => [r.fileId, r.partial]), [['longL0001', true]]);
    assert.deepStrictEqual(seen.queries.slice(q0).map((q) => (/caution/.test(q) ? q.startsWith('(') : q)), [false, true], 'every word, then any of them');
    const both = await acc.driveSearch('réunion caution');
    assert.deepStrictEqual(both.results.map((r) => [r.fileId, r.partial]), [['longL0001', undefined], ['docA00001', true]], 'the files holding every word first');
    q0 = seen.queries.length;
    await acc.driveSearch('fournisseur');
    assert.deepStrictEqual(seen.queries.slice(q0).map((q) => /fournisseur/.test(q) || q), [true], 'one word: one question to Google');

    // ---------- a long file: whole for the page, in parts or by passages for the assistant, kept in memory only ----------
    const c0 = seen.content.length;
    const whole = await acc.driveRead({ fileId: 'longL0001' });
    assert.deepStrictEqual([whole.text.length, whole.total, whole.truncated, whole.next_offset], [LONG_TEXT.length, LONG_TEXT.length, undefined, undefined]);
    const p1 = await acc.driveRead({ fileId: 'longL0001', max: 40000 });
    assert.deepStrictEqual([p1.text.length, p1.offset, p1.next_offset, p1.truncated, p1.total], [40000, undefined, 40000, true, LONG_TEXT.length]);
    const p2 = await acc.driveRead({ fileId: 'longL0001', max: 40000, offset: p1.next_offset });
    assert.deepStrictEqual([p2.text, p2.offset, p2.next_offset], [LONG_TEXT.slice(40000, 80000), 40000, 80000]);
    const p3 = await acc.driveRead({ fileId: 'longL0001', max: 40000, offset: p2.next_offset });
    assert.deepStrictEqual([p3.text, p3.next_offset, p3.truncated], [LONG_TEXT.slice(80000), undefined, undefined]);
    const ex = await acc.driveRead({ fileId: 'longL0001', query: 'combien de chèques de caution pour le ménage', max: 40000 });
    assert.strictEqual(ex.text, undefined);
    assert.strictEqual(ex.passages.length, 1);
    assert.match(ex.passages[0].text, /200 € pour le ménage et 1000 € pour le matériel/);
    assert.ok(ex.passages[0].text.length < 2000 && ex.passages[0].offset > 60000, 'only what surrounds the words, with where it is');
    assert.deepStrictEqual(ex.missing, undefined);
    assert.deepStrictEqual((await acc.driveRead({ fileId: 'longL0001', query: 'caution Orcières' })).missing, ['orcieres']);
    const none = await acc.driveRead({ fileId: 'longL0001', query: 'motabsent' });
    assert.deepStrictEqual([none.passages, none.text.length, none.next_offset], [[], 3000, 3000]);
    assert.match(none.note, /Aucun de ces mots/);
    assert.strictEqual(seen.content.length - c0, 1, 'asked from Google once: the parts and the passages come from memory');
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'drive')).filter((f) => f !== 'tmp'), [id + '.json'], 'what was read is not kept on the disk');
    assert.ok(!fs.existsSync(tmp) || fs.readdirSync(tmp).length === 0);
    for (let i = 0; i < 6; i++) await acc.driveRead({ fileId: ['docA00001', 'sheetD001', 'textE0001', 'ownH00001', 'ownI00001', 'longL0001'][i] }).catch(() => {});
    assert.ok(acc.dtext.size <= 4, 'a few files at most stay in memory');

    // ---------- what the assistant's notes search adds: Google looks inside the files ----------
    const also = await acc.driveAlso('combien de chèques de caution');
    assert.deepStrictEqual(also.map((x) => [x.kind, x.fileId, x.id, x.title, x.partial]), [['drive', 'longL0001', null, LONG.name, undefined]]);
    assert.match(also[0].snippets[0], /read_drive_file/); assert.match(also[0].from, /partagé par Anne Martin/);
    for (const restricted of ['caution type:mail', '#ski caution', 'caution dossier:Projets', '-caution', 'le de la']) assert.deepStrictEqual(await acc.driveAlso(restricted), [], restricted);
    assert.deepStrictEqual(await acc.driveAlso('caution', { folder: '@Cours' }), [], 'a search limited to a folder of the notes');
    assert.strictEqual((await acc.driveAlso('caution type:drive')).length, 1);
    assert.deepStrictEqual(await acc.driveAlso('caution apres:2027-01-01'), [], 'the dates of the query are kept');
    // the search of the API-key engine: the notes, then the Drive; a file known by its name is given once
    const S = require(repo + '/lib/search');
    vault.assistantDrive = { also: (q, o) => acc.driveAlso(q, o) };
    const { runTool } = require(repo + '/lib/ai');
    const viaTool = await runTool(vault, 'search_notes', { query: 'réunion' });
    const docId = drive().find((i) => i.title === 'Compte rendu de réunion').id;
    assert.deepStrictEqual(viaTool.filter((r) => r.id === docId).map((r) => r.kind), ['drive'], 'once, as Google gives it');
    assert.ok(viaTool.some((r) => r.fileId === 'longL0001'));
    assert.deepStrictEqual(S.withDrive([{ id: 'a' }, { id: 'b' }], [{ id: 'b', kind: 'drive' }, { id: null, kind: 'drive' }]), [{ id: 'a' }, { id: 'b', kind: 'drive' }, { id: null, kind: 'drive' }]);
    assert.deepStrictEqual(S.withDrive([{ id: 'a' }], []), [{ id: 'a' }]);
    // Google does not answer in time: the notes are still searched, and the assistant is told the Drive was not
    const realSearch = acc.deps.google.search;
    acc.deps.google.search = (t, w, { signal }) => new Promise((ok, ko) => signal.addEventListener('abort', () => ko(new Error('aborted'))));
    const slow = await acc.driveAlso('caution', { timeoutMs: 80 });
    assert.deepStrictEqual([slow.length, slow[0].id, slow[0].title], [1, null, 'Google Drive non consulté']);
    assert.match(slow[0].snippets[0], /pas répondu à temps/);
    acc.deps.google.search = realSearch;
    delete vault.assistantDrive;
    assert.ok(!drive().some((i) => i.content.includes('Loyer')), 'what was read is not kept');

    // ---------- my own files too: signing in again reuses the client kept with the account ----------
    const flow2 = await acc.startGoogle({ mine: true });
    await browser(flow2.url);
    await until(() => acc.flowStatus(flow2.flowId).status !== 'waiting');
    assert.strictEqual(acc.flowStatus(flow2.flowId).accountId, id, 'the same Google account, not a second one');
    await until(() => !acc.running.has(id) && acc.list().find((x) => x.id === id).files === 8);
    a = acc.list().find((x) => x.id === id);
    assert.strictEqual(acc.list().filter((x) => x.type === 'google').length, 1); assert.strictEqual(a.mine, true);
    const own = drive().find((i) => i.title === 'Mes impôts');
    assert.deepStrictEqual([own.drive.shared, own.drive.folder], [false, 'Perso']);
    assert.match(own.content, /Dans mon Drive/);

    // ---------- the access token is renewed; a revoked access says what to do ----------
    acc.gtok.clear();
    seen.grants.length = 0;
    await acc.sync(id);
    assert.deepStrictEqual(seen.grants, ['refresh_token']);
    assert.strictEqual(acc.list().find((x) => x.id === id).error, null);
    assert.strictEqual(acc.list().find((x) => x.id === id).relogin, false);
    revoked = true; acc.gtok.clear(); acc.dtext.clear();
    // noticed while reading a file: said on the account at once, with « Reconnecter »
    await assert.rejects(() => acc.driveRead({ fileId: 'docA00001' }), /reconnecte le compte/);
    assert.deepStrictEqual([acc.list().find((x) => x.id === id).relogin, /Reconnecter/.test(acc.list().find((x) => x.id === id).error)], [true, true]);
    await acc.sync(id).catch(() => {});
    assert.match(acc.list().find((x) => x.id === id).error, /reconnecte le compte/);
    assert.strictEqual(acc.list().find((x) => x.id === id).relogin, true);
    assert.strictEqual(drive().length, 8, 'the list already here stays');
    revoked = false;
    // « Reconnecter » : the same account, its client and its choices, without the file
    await assert.rejects(() => acc.startGoogle({ account: 'inconnu' }), /introuvable/);
    who = anne; // signed in with someone else's Google account: refused, nothing changes
    const flowW = await acc.startGoogle({ account: id });
    await browser(flowW.url);
    await until(() => acc.flowStatus(flowW.flowId).status !== 'waiting');
    assert.match(acc.flowStatus(flowW.flowId).error, /anne@ex\.fr, pas avec moi@gmail\.com/);
    assert.deepStrictEqual([acc.list().length, acc.list()[0].relogin, acc.list()[0].user], [1, true, 'moi@gmail.com']);
    who = moi;
    const flowR = await acc.startGoogle({ account: id });
    await browser(flowR.url);
    await until(() => acc.flowStatus(flowR.flowId).status !== 'waiting');
    assert.deepStrictEqual([acc.flowStatus(flowR.flowId).status, acc.flowStatus(flowR.flowId).accountId], ['done', id]);
    await until(() => !acc.running.has(id) && acc.list().find((x) => x.id === id).error === null);
    a = acc.list().find((x) => x.id === id);
    assert.deepStrictEqual([a.relogin, a.mine, a.files, a.label], [false, true, 8, 'Drive de Mathéo'], 'back, with my own files still asked for');
    assert.ok(!fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8').includes('relogin'), 'the mark is gone from the file');

    // ---------- giving up, a refusal, an answer without a durable access ----------
    const flow3 = await acc.startGoogle({});
    acc.cancelFlow(flow3.flowId);
    await until(() => acc.flowStatus(flow3.flowId).status !== 'waiting');
    assert.strictEqual(acc.flowStatus(flow3.flowId).status, 'cancelled');
    await assert.rejects(fetch(new URL(flow3.url).searchParams.get('redirect_uri') + '/?code=x&state=y'));
    const flow4 = await acc.startGoogle({});
    const u4 = new URL(flow4.url);
    await fetch(`${u4.searchParams.get('redirect_uri')}/?${new URLSearchParams({ error: 'access_denied', state: u4.searchParams.get('state') })}`);
    await until(() => acc.flowStatus(flow4.flowId).status !== 'waiting');
    assert.match(acc.flowStatus(flow4.flowId).error, /refusée sur la page Google/);
    const flow5 = await acc.startGoogle({});
    await browser(flow5.url, 'sans-jeton-durable');
    await until(() => acc.flowStatus(flow5.flowId).status !== 'waiting');
    assert.match(acc.flowStatus(flow5.flowId).error, /accès durable/);
    assert.strictEqual(drive().length, 8);

    // ---------- removed: nothing left ----------
    acc.remove(id);
    assert.strictEqual(drive().length, 0);
    assert.ok(!fs.existsSync(path.join(dir, 'drive', id + '.json')));

    // ---------- through the server: the page, the assistant (mcp.js) ----------
    const vaultDir = fs.mkdtempSync(path.join(scratch, 'gsrv-'));
    delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
    require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
    srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, remote: true });
    const base = `http://127.0.0.1:${srv.port}`;
    const get = (p, h = {}) => fetch(base + p, { headers: h });
    const post = (p, body, h = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: JSON.stringify(body) });
    let r = await post('/api/accounts/google', { client: 'n importe quoi' });
    assert.strictEqual(r.status, 400); assert.match((await r.json()).error, /JSON illisible/);
    assert.strictEqual((await get('/api/accounts/google?flow=inconnu')).status, 404);
    r = await get('/api/drive/search?q=budget');
    assert.strictEqual(r.status, 400); assert.match((await r.json()).error, /Aucun compte Google Drive/);
    const f6 = await (await post('/api/accounts/google', { client: JSON.stringify(CLIENT), label: 'Drive', mine: false })).json();
    assert.ok(f6.flowId && f6.url.startsWith(fake + '/auth?'));
    await browser(f6.url);
    let s6 = null;
    await until(async () => (s6 = await (await get('/api/accounts/google?flow=' + f6.flowId)).json()).status !== 'waiting');
    assert.strictEqual(s6.status, 'done', s6.error);
    assert.ok(!('ctrl' in s6));
    let mine6 = null;
    await until(async () => (mine6 = (await (await get('/api/accounts')).json()).find((x) => x.id === s6.accountId)) && mine6.lastSync && !mine6.syncing);
    assert.deepStrictEqual([mine6.type, mine6.files, mine6.mine], ['google', 6, false]);
    assert.ok(!JSON.stringify(mine6).includes('SECRET'), 'the page never gets the secret back');
    const hit = (await (await get('/api/search?q=' + encodeURIComponent('budget type:drive'))).json());
    const hitId = (hit.results || hit)[0].id;
    const note = await (await get('/api/note?id=' + encodeURIComponent(hitId))).json();
    assert.deepStrictEqual([note.kind, note.drive.fileId, note.drive.account], ['drive', 'sheetD001', 'Drive']);
    seen.content.length = 0;
    const read = await (await post('/api/drive/read', { id: hitId })).json();
    assert.match(read.text, /Loyer,650/);
    assert.deepStrictEqual(seen.content, ['sheetD001:text/csv']);
    r = await fetch(base + '/api/note', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ id: hitId, content: 'x' }) });
    assert.ok(!r.ok, 'read only'); assert.match((await r.json()).error, /ne se modifie pas/);
    // from another device (server mode): Google answers to the server itself, a desktop client is refused with the way to do it
    assert.strictEqual((await post('/api/remote/password', { password: 'mot de passe du serveur' })).status, 200);
    const far = { 'X-Forwarded-For': '100.64.0.7', Host: 'cortex.tailnet.ts.net' };
    const login = await post('/api/auth/login', { password: 'mot de passe du serveur' }, far);
    const withC = { ...far, Cookie: login.headers.get('set-cookie').split(';')[0] };
    r = await post('/api/accounts/google', { client: JSON.stringify(CLIENT) }, withC);
    assert.strictEqual(r.status, 400); assert.match((await r.json()).error, /Application Web.*https:\/\/[^ ]+\/oauth\/google/s);
    // la réponse de Google arrive sans session : refusée sans connexion en cours, jamais une donnée
    const cb = await fetch(srv.url + '/oauth/google?state=inconnu&code=x', { headers: far, redirect: 'manual' });
    assert.strictEqual(cb.status, 400); assert.match(await cb.text(), /connexion en cours/);

    // the assistant's two tools: with the app they go through it, without it they say so
    const mcp = (env) => {
      const child = spawn(process.execPath, [path.join(repo, 'mcp.js'), '--vault', vaultDir], { env: { ...process.env, CORTEX_CHAT_ID: '', ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
      let buf = ''; let n = 0;
      child.stdout.on('data', (d) => { buf += d; });
      const rpc = async (method, params) => {
        const me = ++n;
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: me, method, params }) + '\n');
        for (let i = 0; i < 600; i++) {
          const got = buf.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.id === me);
          if (got) return got.result;
          await new Promise((ok) => setTimeout(ok, 25));
        }
        throw new Error('mcp: no reply to ' + method);
      };
      const call = async (name, args) => { const x = await rpc('tools/call', { name, arguments: args }); return x.isError ? { error: x.content[0].text } : JSON.parse(x.content[0].text); };
      return { child, rpc, call };
    };
    const m1 = mcp({ CORTEX_API_URL: base });
    const m2 = mcp({ CORTEX_API_URL: '' });
    try {
      const init = await m1.rpc('initialize', { protocolVersion: '2025-06-18' });
      assert.ok(init.instructions.includes('search_drive') && init.instructions.includes('read_drive_file'));
      const tools = (await m1.rpc('tools/list', {})).tools;
      for (const t of ['search_drive', 'read_drive_file']) assert.ok(tools.some((x) => x.name === t), t);
      const sd = await m1.call('search_drive', { query: 'fournisseur' });
      assert.deepStrictEqual(sd.results.map((x) => x.fileId), ['docA00001', 'ailleurs1']);
      const { unframe } = require(repo + '/lib/third-party');
      const readA = (await m1.call('read_drive_file', { id: sd.results[0].id })).text;
      assert.match(readA, /^<contenu_tiers source="drive"[^>]* nom="Compte rendu de réunion">\n/, 'a Drive file is framed as a third party\'s text');
      assert.strictEqual(unframe(readA), TEXTS.docA00001);
      assert.strictEqual((await m1.call('read_drive_file', { fileId: 'ailleurs1' })).error.includes('introuvable'), true);
      // the notes search of the assistant also asks Google, which looks inside the files
      const sn = await m1.call('search_notes', { query: 'caution ménage' });
      assert.deepStrictEqual(sn.filter((x) => x.kind === 'drive').map((x) => x.fileId), ['longL0001']);
      assert.deepStrictEqual((await m1.call('search_notes', { query: 'caution type:mail' })).filter((x) => x.kind === 'drive'), []);
      const part = await m1.call('read_drive_file', { fileId: 'longL0001' });
      assert.deepStrictEqual([unframe(part.text).length, part.next_offset, part.total], [40000, 40000, LONG_TEXT.length], 'never more than one part at a time');
      assert.strictEqual(unframe((await m1.call('read_drive_file', { fileId: 'longL0001', offset: 80000 })).text), LONG_TEXT.slice(80000));
      const found2 = await m1.call('read_drive_file', { fileId: 'longL0001', query: 'caution' });
      assert.match(found2.passages[0].text, /200 € pour le ménage/); assert.strictEqual(found2.text, undefined);
      assert.ok(init.instructions.includes('Look everywhere'));
      assert.ok(tools.find((x) => x.name === 'propose_profile_update').inputSchema.properties.replaces, 'a correction of the profile can be proposed');
      for (const k of ['query', 'offset']) assert.ok(tools.find((x) => x.name === 'read_drive_file').inputSchema.properties[k], k);
      // a line of the profile corrected by the assistant: proposed with the line it replaces, written only when accepted
      const prop = await m1.call('propose_profile_update', { section: 'Projets', fact: 'Vacances au ski : deux chèques de caution', reason: 'document partagé du Drive', replaces: 'un chèque de caution' });
      assert.strictEqual(prop.status, 'proposé'); assert.strictEqual(prop.suggestion.replaces, 'un chèque de caution');
      await m2.rpc('initialize', { protocolVersion: '2025-06-18' });
      assert.match((await m2.call('search_drive', { query: 'budget' })).error, /application Cortex ouverte/);
      assert.ok(Array.isArray(await m2.call('search_notes', { query: 'caution' })), 'without the app the notes are still searched');
    } finally { m1.child.kill(); m2.child.kill(); }

    // the two engines know the tools, as reading tools
    const aiClaude = require(repo + '/lib/ai-claude');
    for (const t of ['search_drive', 'read_drive_file']) assert.ok(aiClaude.READ_TOOLS.includes(t), t);
    assert.ok(aiClaude.describe('mcp__cortex__read_drive_file', { id: hitId }).label);
    for (const sys of [aiClaude.SYSTEM, require(repo + '/lib/ai').SYSTEM]) {
      assert.ok(sys.includes('search_drive') && sys.includes('read_drive_file'));
      assert.ok(sys.includes('Cherche partout avant de conclure') && sys.includes('replaces'), 'look everywhere, and correct the profile');
    }
    assert.match(aiClaude.describe('mcp__cortex__read_drive_file', { id: hitId, query: 'caution' }).label, /caution/);
    console.log('google drive: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  google.close(); google.closeAllConnections?.();
  if (srv) { srv.close(); srv.server.closeAllConnections?.(); }
  process.exit(process.exitCode || 0); // the server leaves background timers running
});
