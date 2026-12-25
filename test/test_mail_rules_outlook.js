// Les règles de rangement (lib/mail-rules.js) dans Outlook, contre un faux Microsoft : un dossier du même nom, les mails
// déplacés, l'adresse vérifiée par ses en-têtes, « Tout remettre », et le refus dit quand Cortex n'a pas le droit d'écrire.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'mail-rules-ms-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');

const until = async (fn, what, ms = 10000) => { for (const t = Date.now() + ms; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('attendu : ' + what); };
const folders = [{ id: 'INBOX', displayName: 'Boîte de réception' }, { id: 'F1', displayName: 'Cours' }];
const at = (i) => new Date(Math.floor(Date.now() / 1000) * 1000 - i * 3600e3).toISOString().replace('.000Z', 'Z');
const good = 'spf=pass (sender IP is 192.0.2.1) smtp.mailfrom=git.exemple; dkim=pass (signature was verified) header.d=git.exemple;dmarc=pass action=none header.from=git.exemple;compauth=pass reason=100';
const msg = (id, o = {}) => ({ id, internetMessageId: `<${id}@git.exemple>`, subject: 'Mail ' + id, receivedDateTime: at(Number(id.slice(1)) || 1), from: { emailAddress: { name: 'Git', address: 'robot@git.exemple' } }, toRecipients: [], body: { content: 'Bonjour' }, parentFolderId: 'INBOX', categories: [], auth: good, ...o });
const box = [msg('m0'), msg('m1'), msg('m2', { auth: good.replace(/pass/g, 'fail') }), msg('m3', { parentFolderId: 'F1' }),
  // un autre mail qui porte le même Message-ID, à une autre heure : jamais pris pour le premier
  msg('m9', { internetMessageId: '<m1@git.exemple>', subject: 'Copie', from: { emailAddress: { address: 'x@pirate.exemple' } } })];
let n = 0;
let forbidden = false;
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const ms = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/consumers/')) return json(res, 200, { access_token: 'at', refresh_token: 'rt' + ++n, expires_in: 3600 });
    const p = decodeURIComponent(u.pathname.replace('/v1.0', ''));
    const flt = u.searchParams.get('$filter') || '';
    if (req.method === 'POST' && forbidden) return json(res, 403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied' } });
    if (p === '/me/mailFolders' && req.method === 'POST') { const f = { id: 'N' + ++n, displayName: JSON.parse(body).displayName }; folders.push(f); return json(res, 201, f); }
    if (p === '/me/mailFolders') return json(res, 200, { value: folders.map((f) => { const l = box.filter((m) => m.parentFolderId === f.id); return { ...f, totalItemCount: l.length, unreadItemCount: l.length }; }) });
    if (p.startsWith('/me/mailFolders/')) return json(res, 200, { id: p.split('/').pop().toUpperCase() });
    if (p === '/me/messages') {
      if (u.searchParams.get('$count')) return json(res, 200, { '@odata.count': box.length, value: [] });
      const mid = (flt.match(/internetMessageId eq '(.*)'$/) || [])[1];
      const since = (flt.match(/receivedDateTime ge (\S+)/) || [])[1];
      return json(res, 200, { value: box.filter((m) => (mid ? m.internetMessageId === mid : since ? m.receivedDateTime >= since : true)).map(({ auth: _, ...m }) => m).sort((a, b) => (a.receivedDateTime < b.receivedDateTime ? 1 : -1)) });
    }
    const m = box.find((x) => x.id === p.split('/')[3]);
    if (m && p.endsWith('/move')) { m.parentFolderId = JSON.parse(body).destinationId; m.id = m.id.split('-')[0] + '-' + ++n; return json(res, 201, { id: m.id, receivedDateTime: m.receivedDateTime }); }
    if (m && u.searchParams.get('$select') === 'internetMessageHeaders') return json(res, 200, { internetMessageHeaders: [{ name: 'Authentication-Results', value: m.auth }] });
    if (p === '/me/calendars') return json(res, 200, { value: [] });
    return json(res, 404, { error: { message: 'not found ' + p } });
  });
});

ms.listen(0, '127.0.0.1', async () => {
  let srv;
  try {
    const url = `http://127.0.0.1:${ms.address().port}`;
    Object.assign(process.env, { CORTEX_MS_LOGIN: url + '/consumers', CORTEX_MS_GRAPH: url + '/v1.0' });
    const vaultDir = path.join(base, 'vault');
    fs.mkdirSync(vaultDir);
    const dir = require(repo + '/lib/items').dataDir(vaultDir);
    fs.mkdirSync(dir, { recursive: true });
    const acct = { type: 'outlook', user: 'moi@outlook.fr', clientId: '11111111-2222-3333-4444-555555555555', secret: 'plain:' + Buffer.from(JSON.stringify({ refresh: 'r0' })).toString('base64') };
    fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ ...acct, id: 'o1', label: 'Outlook', write: true }, { ...acct, id: 'o2', label: 'Ancien', user: 'vieux@outlook.fr' }]));
    srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
    const call = async (method, p, body) => { const r = await fetch(srv.url + p, { method, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
    const rules = async () => (await call('GET', '/api/mail/rules')).rules;
    const where = () => Object.fromEntries(box.map((m) => [m.subject, folders.find((f) => f.id === m.parentFolderId).displayName]));
    const mails = () => [...srv.vault.items.values()].filter((it) => it.kind === 'mail' && it.source === 'o1');
    await srv.accounts.sync('o1');
    await srv.accounts.sync('o2');
    assert.deepStrictEqual(srv.accounts.list().map((a) => a.error), [null, null]);
    const before = where();

    // sans le droit d'écrire : dit, avec quoi faire
    const old = [...srv.vault.items.values()].find((it) => it.source === 'o2' && it.mail.subject === 'Mail m1');
    const no = await call('GET', '/api/mail/rules/for?id=' + encodeURIComponent(old.id));
    assert.deepStrictEqual([no.status, /reconnecte ce compte/.test(no.error)], [409, true]);
    assert.strictEqual((await call('POST', '/api/mail/rules', { box: 'o2', domains: ['git.exemple'], folder: 'Git' })).status, 409);

    const { rule } = await call('POST', '/api/mail/rules', { box: 'o1', domains: ['git.exemple'], folder: 'Git' });
    await until(async () => (await rules())[0].done && !srv.accounts.running.size, 'la règle appliquée');
    assert.deepStrictEqual(where(), { ...before, 'Mail m0': 'Git', 'Mail m1': 'Git' }, 'le faux, le rangé ailleurs et la copie ne bougent pas');
    const [r] = await rules();
    assert.deepStrictEqual([r.moved, r.left], [2, { auth: 1 }]);
    const git = await call('GET', '/api/mails?box=o1&folder=Git');
    assert.deepStrictEqual(git.items.map((x) => x.subject), ['Mail m0', 'Mail m1']);
    assert.deepStrictEqual(git.boxes.find((b) => b.id === 'o1').folders, [{ name: 'Git', total: 2, unseen: 2 }], 'dans Outlook, seulement les dossiers de ses règles');
    // déplacé, un mail change d'identifiant : la synchro suivante ne le prend pas pour un nouveau
    const count = mails().length;
    await srv.accounts.sync('o1');
    assert.strictEqual(mails().length, count);

    // Microsoft refuse : dit, et pas redemandé
    box.push(msg('m0', { id: 'm7', internetMessageId: '<m7@git.exemple>', subject: 'Nouveau', receivedDateTime: at(-1) }));
    forbidden = true;
    await srv.accounts.sync('o1');
    assert.deepStrictEqual([(await rules())[0].stuck, where().Nouveau], [true, 'Boîte de réception']);
    forbidden = false;
    await srv.accounts.sync('o1');
    assert.strictEqual(where().Nouveau, 'Boîte de réception', 'rien sans « Réessayer »');

    await call('POST', '/api/mail/rules/change', { id: rule.id, op: 'undo' });
    await until(async () => !(await rules()).length && !srv.accounts.running.size, 'tout remis');
    assert.deepStrictEqual(where(), { ...before, Nouveau: 'Boîte de réception' });
    assert.strictEqual((await call('GET', '/api/mails?box=o1')).items.filter((x) => /m0|m1/.test(x.subject)).length, 2);
    console.log('règles des mails, Outlook : OK');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { await srv?.close(); ms.close(); setTimeout(() => process.exit(), 100); }
});
