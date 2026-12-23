// Les relais des PC (lib/relay.js, lib/routes/relay.js, lib/relay-client.js) : un PC envoie par l'appli la copie du
// OneDrive de l'école et les mails de son Outlook, avec un jeton qui n'ouvre que /api/relay ; le plus récent gagne,
// un fichier n'est supprimé que par le PC qui l'avait vu, un mail écrit par Cortex n'est donné qu'à un seul PC.
'use strict';
/* global document, openPrefs -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const [repo, scratch] = require('./env').args;

const S = 1000;
const put = (file, text, mtime) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); if (mtime) fs.utimesSync(file, mtime / 1000, mtime / 1000); };
const walk = (dir, base = dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')])) : []);
const status = async (fn) => { try { await fn(); return 200; } catch (e) { return e.status || 500; } };

(async () => {
  const { Relay, MAX_FILE, MAX_FILES, CHUNK } = require(repo + '/lib/relay');
  const t0 = Date.UTC(2026, 11, 16, 10, 0, 0);

  // ---------- jetons ----------
  {
    const root = path.join(scratch, 'r1'); const dir = path.join(scratch, 'd1');
    const r = new Relay({ root, dir });
    const { token } = r.enroll({ id: 'pc1aaa', name: 'PC-MAISON' });
    assert.strictEqual(r.verify(token), 'pc1aaa');
    assert.strictEqual(r.verify(token + 'x'), null); assert.strictEqual(r.verify(''), null); assert.strictEqual(r.verify(undefined), null);
    assert.ok(!fs.readFileSync(path.join(dir, 'relay.json'), 'utf8').includes(token), "le jeton n'est jamais gardé en clair");
    assert.strictEqual(new Relay({ root, dir }).verify(token), 'pc1aaa', 'relu du disque');
    r.revoke('pc1aaa'); assert.strictEqual(r.verify(token), null);
    const t2 = r.enroll({ id: 'pc1aaa', name: 'PC-MAISON' }).token; r.stop('pc1aaa', true);
    assert.strictEqual(r.verify(t2), null, 'arrêter révoque'); assert.strictEqual(r.pass({ id: 'pc1aaa', name: 'PC-MAISON', onedrive: [], outlook: null }).stop, true);
    const t3 = r.enroll({ id: 'pc1aaa', name: 'PC-MAISON' }).token;
    assert.strictEqual(r.pass({ id: 'pc1aaa', name: 'PC-NEUF', onedrive: [], outlook: null }).stop, false, 'réactivé par un nouvel enrôlement');
    assert.strictEqual(r.pcs()[0].name, 'PC-NEUF', 'un PC renommé garde sa ligne'); assert.ok(!JSON.stringify(r.pcs()).includes('token'), 'pcs() sans jeton');
    r.forget('pc1aaa'); assert.strictEqual(r.verify(t3), null); assert.strictEqual(r.pcs().length, 0);
    assert.throws(() => r.enroll({ id: '../x', name: 'x' }));
  }

  // ---------- chemins ----------
  {
    const r = new Relay({ root: path.join(scratch, 'r2'), dir: path.join(scratch, 'd2') });
    assert.deepStrictEqual(r.safeRel('a/b c/d.txt'), ['a', 'b c', 'd.txt']);
    for (const bad of ['../x', 'a/../x', '/x', 'C:/x', 'a//b', 'a\\b', 'CON.txt', 'a/NUL', 'fin.', 'a/fin /b', '', '.', 'a/./b']) assert.throws(() => r.safeRel(bad), `refusé : ${JSON.stringify(bad)}`);
    for (const bad of ['', '..', 'a/b', 'a\\b', 'CON']) assert.throws(() => r.orgDir(bad), `organisme refusé : ${JSON.stringify(bad)}`);
    assert.strictEqual(r.orgDir('ECOLE X'), path.join(scratch, 'r2', 'OneDrive - ECOLE X'));
  }

  // ---------- le plan : le plus récent gagne ; suppression par le PC qui l'avait vu ----------
  {
    const root = path.join(scratch, 'r3'); const r = new Relay({ root, dir: path.join(scratch, 'd3'), now: () => t0 });
    const org = 'ECOLE'; const dest = r.orgDir(org);
    put(path.join(dest, 'pareil.txt'), 'abc', t0); put(path.join(dest, 'plus-recent.txt'), 'abc', t0 - 60 * S);
    put(path.join(dest, 'taille.txt'), 'abc', t0); put(path.join(dest, 'serveur-plus-recent.txt'), 'abcdef', t0 + 60 * S);
    const f = (rel, size = 3, mtime = t0, cloud = false) => ({ rel, size, mtime, cloud });
    const files = [f('pareil.txt'), f('plus-recent.txt'), f('taille.txt', 9), f('serveur-plus-recent.txt', 3, t0), f('a/nouveau.txt'), f('enligne.pdf', 50, t0, true)];
    const p1 = r.plan({ id: 'pc1aaa', org, files });
    assert.deepStrictEqual(p1.need.sort(), ['a/nouveau.txt', 'plus-recent.txt', 'taille.txt']); assert.strictEqual(p1.deleted, 0);
    // pc2 n'a jamais vu pareil.txt : il ne le supprime pas
    assert.strictEqual(r.plan({ id: 'pc2bbb', org, files: [] }).deleted, 0); assert.ok(fs.existsSync(path.join(dest, 'pareil.txt')));
    // pc1 ne le liste plus : supprimé ; le fichier « en ligne uniquement » toujours listé reste hors de cause
    const p2 = r.plan({ id: 'pc1aaa', org, files: files.filter((x) => x.rel !== 'pareil.txt') });
    assert.strictEqual(p2.deleted, 1); assert.ok(!fs.existsSync(path.join(dest, 'pareil.txt')));
    assert.ok(!p2.need.includes('enligne.pdf'), 'jamais demandé');
    assert.strictEqual(await status(() => r.plan({ id: 'pc1aaa', org, files: [f('../dehors.txt')] })), 400);
    assert.strictEqual(await status(() => r.plan({ id: 'pc1aaa', org, files: { length: MAX_FILES + 1 } })), 413);
    assert.strictEqual(await status(() => r.plan({ id: 'pc1aaa', org, files: 'x' })), 400);
  }

  // ---------- les morceaux ----------
  {
    const root = path.join(scratch, 'r4'); const r = new Relay({ root, dir: path.join(scratch, 'd4'), now: () => t0 });
    const org = 'ECOLE'; const dest = r.orgDir(org);
    const body = Buffer.from('bonjour le monde');
    const q = { id: 'pc1aaa', org, rel: 'sous/doc.txt', size: body.length, mtime: t0 - 5 * S };
    const c1 = await r.chunk({ ...q, offset: 0 }, Readable.from([body.subarray(0, 7)]));
    assert.deepStrictEqual(c1, { received: 7, done: false }); assert.ok(!fs.existsSync(path.join(dest, 'sous', 'doc.txt')), 'pas avant le dernier morceau');
    let err = null; try { await r.chunk({ ...q, offset: 0 }, Readable.from([body.subarray(0, 7)])); } catch (e) { err = e; }
    assert.strictEqual(err.status, 409); assert.strictEqual(err.received, 7, 'la taille reçue, pour reprendre');
    const c2 = await r.chunk({ ...q, offset: 7 }, Readable.from([body.subarray(7)]));
    assert.deepStrictEqual(c2, { received: body.length, done: true });
    assert.strictEqual(fs.readFileSync(path.join(dest, 'sous', 'doc.txt'), 'utf8'), 'bonjour le monde');
    assert.strictEqual(Math.floor(fs.statSync(path.join(dest, 'sous', 'doc.txt')).mtimeMs / 1000), Math.floor((t0 - 5 * S) / 1000), 'date posée');
    assert.ok(!walk(dest).some((x) => x.endsWith('.part')), 'aucun temporaire restant');
    // fichier vide
    assert.deepStrictEqual(await r.chunk({ ...q, rel: 'vide.txt', size: 0, offset: 0 }, Readable.from([])), { received: 0, done: true });
    assert.strictEqual(fs.statSync(path.join(dest, 'vide.txt')).size, 0);
    // plus que la taille annoncée : refusé, rien gardé
    assert.strictEqual(await status(() => r.chunk({ ...q, rel: 'trop.txt', size: 3, offset: 0 }, Readable.from([Buffer.from('abcdef')]))), 400);
    assert.deepStrictEqual(walk(dest).filter((x) => x.includes('trop') || x.endsWith('.part')), []);
    assert.strictEqual(await status(() => r.chunk({ ...q, rel: 'gros.bin', size: MAX_FILE + 1, offset: 0 }, Readable.from([]))), 413);
    assert.strictEqual(await status(() => r.chunk({ ...q, rel: 'm.bin', size: CHUNK * 3, offset: 0 }, Readable.from([Buffer.alloc(CHUNK), Buffer.alloc(1)]))), 413, 'un morceau trop gros');
    assert.strictEqual(await status(() => r.chunk({ ...q, rel: '../x.txt', offset: 0 }, Readable.from([body]))), 400);
    assert.strictEqual(await status(() => r.chunk({ ...q, size: -1, offset: 0 }, Readable.from([]))), 400);
    // un lien posé dans la copie ne fait pas sortir (sauté si ce PC ne peut pas créer de lien)
    const outside = path.join(scratch, 'dehors4'); fs.mkdirSync(outside, { recursive: true });
    let linked = true; try { fs.symlinkSync(outside, path.join(dest, 'lien'), 'junction'); } catch { linked = false; }
    if (linked) {
      assert.strictEqual(await status(() => r.chunk({ ...q, rel: 'lien/x.txt', size: 3, offset: 0 }, Readable.from([Buffer.from('abc')]))), 400);
      assert.deepStrictEqual(fs.readdirSync(outside), [], 'rien écrit dehors');
    }
    r.oneDriveDone({ id: 'pc1aaa', org, ok: true, detail: '', files: 2, bytes: 16, skipped: 0 });
    const pc = r.pcs().find((x) => x.id === 'pc1aaa');
    assert.strictEqual(pc.onedrive.ECOLE.ok, true); assert.strictEqual(pc.onedrive.ECOLE.at, t0); assert.strictEqual(pc.onedrive.ECOLE.files, 2);
  }

  // ---------- mails : lots reçus, boîte d'envoi donnée à un seul PC ----------
  {
    const pcmail = require(repo + '/lib/pcmail');
    const inbox = path.join(scratch, 'm5', 'mail'); const outbox = path.join(scratch, 'm5', 'outbox');
    let clock = t0;
    const r = new Relay({ root: path.join(scratch, 'r5'), dir: path.join(scratch, 'd5'), inbox, outbox, now: () => clock });
    const acct = { id: 'acc1', user: 'a@ecole.fr' };
    const mail = (subject) => pcmail.queue({ acct, msg: { to: ['x@y.fr'], subject, body: 'b' }, send: true, outbox }).file;
    const n1 = mail('Premier <b>x</b>');
    assert.strictEqual(r.outboxTake({ id: 'pc2bbb', addresses: ['b@ecole.fr'] }).length, 0, "ce PC n'a pas la boîte");
    const got = r.outboxTake({ id: 'pc1aaa', addresses: ['A@Ecole.fr'] });
    assert.strictEqual(got.length, 1); assert.strictEqual(got[0].name, n1); assert.strictEqual(got[0].job.subject, 'Premier <b>x</b>');
    assert.deepStrictEqual(fs.readdirSync(outbox).filter((f) => f.endsWith('.json')), [], "retiré de la boîte d'envoi");
    assert.strictEqual(r.outboxTake({ id: 'pc2bbb', addresses: ['a@ecole.fr'] }).length, 0, 'donné à un seul PC');
    assert.strictEqual(r.outboxTake({ id: 'pc1aaa', addresses: ['a@ecole.fr'] })[0].name, n1, "redonné au même PC tant qu'il n'a pas confirmé");
    assert.strictEqual(r.unsent(clock).length, 0, "pris à l'instant : pas encore un souci");
    clock += 61 * 60 * S;
    const late = r.unsent(clock);
    assert.strictEqual(late.length, 1); assert.strictEqual(late[0].state, 'unconfirmed'); assert.strictEqual(late[0].pc, 'pc1aaa'); assert.strictEqual(late[0].subject, 'Premier <b>x</b>');
    r.outboxDone({ id: 'pc1aaa', name: n1, ok: true });
    assert.strictEqual(r.outboxTake({ id: 'pc1aaa', addresses: ['a@ecole.fr'] }).length, 0); assert.strictEqual(r.unsent(clock).length, 0);
    // un échec : gardé, listé, réessayé ou abandonné au clic
    const n2 = mail('Second');
    r.outboxTake({ id: 'pc1aaa', addresses: ['a@ecole.fr'] }); r.outboxDone({ id: 'pc1aaa', name: n2, ok: false, detail: 'compte absent' });
    const failed = r.unsent(clock);
    assert.strictEqual(failed.length, 1); assert.strictEqual(failed[0].state, 'failed'); assert.strictEqual(failed[0].detail, 'compte absent'); assert.strictEqual(failed[0].at, clock);
    assert.strictEqual(r.outboxTake({ id: 'pc1aaa', addresses: ['a@ecole.fr'] }).length, 0, "un échec n'est pas redonné tout seul");
    r.mailRetry(n2);
    assert.strictEqual(r.unsent(clock).length, 0); assert.strictEqual(r.outboxTake({ id: 'pc2bbb', addresses: ['a@ecole.fr'] })[0].name, n2, "remis dans la boîte d'envoi");
    r.outboxDone({ id: 'pc2bbb', name: n2, ok: false, detail: 'x' }); r.mailDrop(n2);
    assert.strictEqual(r.unsent(clock).length, 0); assert.deepStrictEqual(walk(path.join(scratch, 'd5', 'failed')), []);
    assert.throws(() => r.outboxDone({ id: 'pc1aaa', name: '../relay.json', ok: true })); assert.throws(() => r.mailRetry('../x.json')); assert.throws(() => r.mailDrop('nope.json'));
    // un autre PC ne confirme pas le mail d'un autre
    const n3 = mail('Troisième'); r.outboxTake({ id: 'pc1aaa', addresses: ['a@ecole.fr'] });
    assert.throws(() => r.outboxDone({ id: 'pc2bbb', name: n3, ok: true })); assert.strictEqual(r.outboxTake({ id: 'pc1aaa', addresses: ['a@ecole.fr'] }).length, 1);

    // les lots de mails
    const line = (key, messageId, subject) => JSON.stringify({ key, date: '2026-12-16T09:00:00Z', subject, messageId, from: { name: 'P', address: 'p@e.fr' }, text: 't' });
    assert.deepStrictEqual(r.mailBatch({ id: 'pc1aaa', address: 'A@ecole.fr', name: '20261216-1.jsonl', lines: line('k1', '<m1@e>', 'Un') + '\n' }), { written: true });
    assert.deepStrictEqual(r.mailBatch({ id: 'pc1aaa', address: 'a@ecole.fr', name: '20261216-1.jsonl', lines: 'autre' }), { written: false }, 'même nom : jamais réécrit');
    r.mailBatch({ id: 'pc2bbb', address: 'a@ecole.fr', name: '20261216-2.jsonl', lines: line('k2', '<m1@e>', 'Un (vu par un autre PC)') + '\n' + line('k3', '<m3@e>', 'Trois') + '\n' });
    assert.strictEqual(fs.readFileSync(path.join(inbox, 'a@ecole.fr', '20261216-1.jsonl'), 'utf8').includes('"k1"'), true);
    for (const bad of [{ address: 'pas une adresse' }, { address: '../x@y.fr' }, { name: '../x.jsonl' }, { name: 'x.txt' }, { name: 'a/b.jsonl' }, { lines: 5 }]) assert.strictEqual(await status(() => r.mailBatch({ id: 'pc1aaa', address: 'a@ecole.fr', name: 'ok.jsonl', lines: 'x', ...bad })), 400, JSON.stringify(bad));
    assert.strictEqual(await status(() => r.mailBatch({ id: 'pc1aaa', address: 'a@ecole.fr', name: 'gros.jsonl', lines: 'x'.repeat(5 * 1024 * 1024 + 1) })), 413);
    // deux PC lisent la même boîte : un même Message-ID n'est gardé qu'une fois
    const data = path.join(scratch, 'd5', 'acc'); const seen = [];
    const res = await pcmail.syncPcMail({ dir: data, acct, inbox, onBatch: (recs) => seen.push(...recs) });
    assert.strictEqual(res.added, 2); assert.deepStrictEqual(seen.map((x) => x.subject), ['Un', 'Trois']);
    r.mailBatch({ id: 'pc2bbb', address: 'a@ecole.fr', name: '20261216-3.jsonl', lines: line('k9', '<m3@e>', 'Trois encore') + '\n' });
    assert.strictEqual((await pcmail.syncPcMail({ dir: data, acct, inbox })).added, 0, 'aussi après un redémarrage (état gardé)');

    r.outlookDone({ id: 'pc1aaa', ok: true, detail: 'Outlook fermé' });
    assert.strictEqual(r.pcs().find((x) => x.id === 'pc1aaa').outlook.detail, 'Outlook fermé');
    // les dossiers par défaut : réglés par le serveur, sinon rien hors serveur
    const keep = [process.env.CORTEX_PCMAIL_DIR, process.env.CORTEX_SERVER]; delete process.env.CORTEX_PCMAIL_DIR; delete process.env.CORTEX_SERVER;
    assert.strictEqual(pcmail.inboxDir(), null); pcmail.setRelayDirs({ inbox: 'I', outbox: 'O' });
    assert.strictEqual(pcmail.inboxDir(), 'I'); assert.strictEqual(pcmail.outboxDir(), 'O'); pcmail.setRelayDirs({});
    assert.strictEqual(pcmail.inboxDir(), null);
    if (keep[0]) process.env.CORTEX_PCMAIL_DIR = keep[0]; if (keep[1]) process.env.CORTEX_SERVER = keep[1];
  }

  // ---------- les routes (HTTP), comme un PC de ce réseau ----------
  {
    const base = path.join(scratch, 'http');
    const vaultDir = path.join(base, 'vault'); fs.mkdirSync(vaultDir, { recursive: true }); fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
    const env = { CORTEX_RELAY_ROOT: path.join(base, 'home'), CORTEX_PCMAIL_LEGACY: '' };
    const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]])); Object.assign(process.env, env);
    const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
    const origin = `http://127.0.0.1:${srv.port}`;
    const call = async (method, p, { json, body, query } = {}) => {
      const u = origin + p + (query ? '?' + new URLSearchParams(query) : '');
      const r = await fetch(u, { method, headers: { 'X-Cortex': '1', ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : body, duplex: body ? 'half' : undefined });
      let j = null; try { j = await r.json(); } catch { /* vide */ }
      return { status: r.status, json: j };
    };
    try {
      const id = 'pchttp1';
      assert.strictEqual((await call('POST', '/api/relay/enroll', { json: { id, name: 'PC-MAISON' } })).json.token.length > 30, true);
      assert.deepStrictEqual((await call('POST', '/api/relay/pass', { json: { id, name: 'PC-MAISON', onedrive: ['ECOLE'], outlook: { addresses: ['a@ecole.fr'] } } })).json, { stop: false });
      const data = Buffer.from('contenu du fichier'); const mtime = t0 - 9 * S;
      const plan = await call('POST', '/api/relay/onedrive/plan', { json: { id, org: 'ECOLE', files: [{ rel: 'cours/a.txt', size: data.length, mtime, cloud: false }] } });
      assert.deepStrictEqual(plan.json, { need: ['cours/a.txt'], deleted: 0 });
      const q = { id, org: 'ECOLE', rel: 'cours/a.txt', size: data.length, mtime };
      assert.deepStrictEqual((await call('PUT', '/api/relay/onedrive/file', { query: { ...q, offset: 0 }, body: data.subarray(0, 5) })).json, { received: 5, done: false });
      const again = await call('PUT', '/api/relay/onedrive/file', { query: { ...q, offset: 0 }, body: data.subarray(0, 5) });
      assert.strictEqual(again.status, 409); assert.strictEqual(again.json.received, 5);
      assert.deepStrictEqual((await call('PUT', '/api/relay/onedrive/file', { query: { ...q, offset: 5 }, body: data.subarray(5) })).json, { received: data.length, done: true });
      assert.strictEqual(fs.readFileSync(path.join(base, 'home', 'OneDrive - ECOLE', 'cours', 'a.txt'), 'utf8'), 'contenu du fichier');
      assert.strictEqual((await call('PUT', '/api/relay/onedrive/file', { query: { ...q, rel: '../x', offset: 0 }, body: data })).status, 400);
      assert.strictEqual((await call('POST', '/api/relay/onedrive/done', { json: { id, org: 'ECOLE', ok: true, files: 1, bytes: data.length, skipped: 0 } })).status, 200);
      assert.strictEqual((await call('POST', '/api/relay/mail', { json: { id, address: 'a@ecole.fr', name: '1.jsonl', lines: '{}\n' } })).json.written, true);
      assert.ok(fs.existsSync(path.join(require(repo + '/lib/items').dataDir(vaultDir), 'relay', 'mail', 'a@ecole.fr', '1.jsonl')), 'dans les données locales, jamais dans le dossier de notes');
      assert.deepStrictEqual((await call('POST', '/api/relay/outbox/take', { json: { id, addresses: ['a@ecole.fr'] } })).json, { mails: [] });
      assert.strictEqual((await call('POST', '/api/relay/outlook/done', { json: { id, ok: true, detail: 'Outlook fermé' } })).status, 200);
      const pcs = (await call('GET', '/api/relay/pcs')).json;
      assert.strictEqual(pcs.pcs.length, 1); assert.strictEqual(pcs.pcs[0].name, 'PC-MAISON'); assert.strictEqual(pcs.pcs[0].onedrive.ECOLE.files, 1); assert.deepStrictEqual(pcs.unsent, []);
      assert.strictEqual((await call('POST', '/api/relay/stop', { json: { id, stopped: true } })).status, 200);
      assert.deepStrictEqual((await call('POST', '/api/relay/pass', { json: { id, name: 'PC-MAISON', onedrive: [], outlook: null } })).json, { stop: true });
      assert.strictEqual((await call('POST', '/api/relay/forget', { json: { id } })).status, 200);
      assert.strictEqual((await call('GET', '/api/relay/pcs')).json.pcs.length, 0);
      assert.strictEqual((await call('POST', '/api/relay/mail/drop', { json: { name: '123456-ab.json' } })).status, 404);
      assert.strictEqual((await call('GET', '/api/relay/inconnu')).status, 404);
    } finally { srv.close(); srv.server.closeAllConnections?.(); for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
    // un Cortex qui ne reçoit pas de relais : 404
    const srv2 = await require(repo + '/server').startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
    try {
      const r = await fetch(`http://127.0.0.1:${srv2.port}/api/relay/pass`, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: '{"id":"pchttp1"}' });
      assert.strictEqual(r.status, 404);
      assert.strictEqual((await fetch(`http://127.0.0.1:${srv2.port}/api/relay/pcs`)).status, 404);
    } finally { srv2.close(); srv2.server.closeAllConnections?.(); }
  }

  // ---------- le côté PC (lib/relay-client.js) contre le serveur d'essai ----------
  {
    const client = require(repo + '/lib/relay-client');
    const pcmail = require(repo + '/lib/pcmail');
    const base = path.join(scratch, 'client');
    const vaultDir = path.join(base, 'vault'); fs.mkdirSync(vaultDir, { recursive: true }); fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
    const env = { CORTEX_RELAY_ROOT: path.join(base, 'home'), CORTEX_PCMAIL_LEGACY: '' };
    const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]])); Object.assign(process.env, env);
    const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
    const origin = `http://127.0.0.1:${srv.port}`;
    const puts = [];
    let trip = null; // (method, p, n° du PUT) → true : la réponse est perdue après que le serveur a reçu
    const call = async (method, p, { json, body, query } = {}) => {
      if (method === 'PUT') puts.push(query.rel + '@' + query.offset);
      const r = await fetch(origin + p + (query ? '?' + new URLSearchParams(query) : ''), { method, headers: { 'X-Cortex': '1', ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : body });
      let j = null; try { j = await r.json(); } catch { /* vide */ }
      if (trip && trip(method, p, puts.length)) throw new Error('réseau coupé');
      return { status: r.status, json: j };
    };
    try {
      const id = 'pcclient1';
      await call('POST', '/api/relay/enroll', { json: { id, name: 'PC-MAISON' } });
      // ce que le PC a : seulement les OneDrive d'un organisme, jamais le personnel ni un autre cloud
      assert.deepStrictEqual(client.detect({ roots: { onedrive: 'C:\\U\\OneDrive', 'onedrive:ECOLE': 'C:\\U\\OneDrive - ECOLE', gdrive: 'G:\\Mon Drive' }, outlookInstalled: true }),
        { onedrive: [{ org: 'ECOLE', path: 'C:\\U\\OneDrive - ECOLE' }], outlook: true });
      assert.deepStrictEqual(client.detect({ roots: {}, outlookInstalled: false }), { onedrive: [], outlook: false });

      const src = path.join(base, 'OneDrive - ECOLE'); const dest = path.join(base, 'home', 'OneDrive - ECOLE');
      const w = (rel, data) => { fs.mkdirSync(path.dirname(path.join(src, rel)), { recursive: true }); fs.writeFileSync(path.join(src, rel), data); };
      const long = Buffer.from(Array.from({ length: 3000 }, (_, i) => i % 251));
      w('a.txt', 'A'); w('sous/b.txt', long); w('~$verrou.docx', 'x'); w('desktop.ini', 'x'); w('t.tmp', 'x'); w('enligne.pdf', 'jamais lu'); w('gros.bin', 'g'); w('vide.txt', '');
      const listed = await client.listFiles(src);
      assert.deepStrictEqual(listed.map((f) => f.rel).sort(), ['a.txt', 'enligne.pdf', 'gros.bin', 'sous/b.txt', 'vide.txt']);
      assert.strictEqual(listed.find((f) => f.rel === 'sous/b.txt').size, 3000);
      if (process.platform !== 'win32') { // un lien qui sort du dossier : jamais suivi, jamais listé
        fs.symlinkSync(vaultDir, path.join(src, 'lien')); fs.symlinkSync(path.join(vaultDir, 'Note.md'), path.join(src, 'lien.md'));
        assert.ok(!(await client.listFiles(src)).some((f) => f.rel.startsWith('lien')));
      }
      const reads = []; const asked = [];
      const open = (file, o) => { reads.push(path.basename(file)); return fs.createReadStream(file, o); };
      const isCloudOnly = async (files) => { asked.push(...files); return new Set(files.filter((f) => f.endsWith('enligne.pdf'))); };
      const stat = async (file) => { const st = await fs.promises.lstat(file); if (file.endsWith('gros.bin')) Object.defineProperty(st, 'size', { value: MAX_FILE + 1 }); return st; };
      const run1 = () => client.oneDrivePass({ call, id, org: 'ECOLE', root: src, isCloudOnly, open, stat, chunk: 1024 });
      const res = await run1();
      assert.deepStrictEqual(walk(dest).sort(), ['a.txt', 'sous/b.txt', 'vide.txt']);
      assert.strictEqual(res.ok, true, res.detail); assert.strictEqual(res.skipped, 1); assert.strictEqual(res.files, 3); assert.strictEqual(res.bytes, 3001);
      assert.ok(!reads.includes('enligne.pdf'), 'un fichier « en ligne uniquement » : jamais ouvert'); assert.ok(!reads.includes('gros.bin'));
      assert.ok(fs.readFileSync(path.join(dest, 'sous', 'b.txt')).equals(long), 'trois morceaux, contenu exact');
      assert.deepStrictEqual(puts.filter((x) => x.startsWith('sous/')), ['sous/b.txt@0', 'sous/b.txt@1024', 'sous/b.txt@2048']);
      const state = (await call('GET', '/api/relay/pcs')).json.pcs[0].onedrive.ECOLE;
      assert.strictEqual(state.ok, true); assert.strictEqual(state.skipped, 1);
      // second passage sans changement : rien n'est renvoyé
      puts.length = 0; reads.length = 0; await run1();
      assert.deepStrictEqual(puts, []); assert.deepStrictEqual(reads, []);
      // supprimé sur le PC → supprimé sur le serveur ; modifié → renvoyé
      fs.rmSync(path.join(src, 'a.txt')); const later = new Date(Date.now() + 5000); w('vide.txt', 'plus vide'); fs.utimesSync(path.join(src, 'vide.txt'), later, later);
      await run1();
      assert.deepStrictEqual(walk(dest).sort(), ['sous/b.txt', 'vide.txt']); assert.strictEqual(fs.readFileSync(path.join(dest, 'vide.txt'), 'utf8'), 'plus vide');
      // la réponse du 2e morceau se perd : repris là où le serveur en est, contenu exact
      const long2 = Buffer.from(Array.from({ length: 2500 }, (_, i) => (i * 7) % 253)); w('coupe.bin', long2);
      puts.length = 0; let cut = false; trip = (m2, p2, n) => { if (m2 === 'PUT' && n === 2 && !cut) { cut = true; return true; } return false; };
      const r3 = await run1(); trip = null;
      assert.strictEqual(r3.ok, true, r3.detail); assert.ok(fs.readFileSync(path.join(dest, 'coupe.bin')).equals(long2)); assert.ok(cut);
      // le serveur injoignable : un passage raté, dit, sans exception
      trip = () => true; const r4 = await run1(); trip = null;
      assert.strictEqual(r4.ok, false); assert.match(r4.detail, /serveur/);
      // les attributs illisibles : rien n'est lu (jamais « local par défaut »)
      w('neuf.txt', 'n'); reads.length = 0;
      const r5 = await client.oneDrivePass({ call, id, org: 'ECOLE', root: src, isCloudOnly: async () => { throw new Error('PowerShell absent'); }, open, stat, chunk: 1024 });
      assert.strictEqual(r5.ok, false); assert.deepStrictEqual(reads, []); assert.ok(!fs.existsSync(path.join(dest, 'neuf.txt')));
      assert.strictEqual((await call('GET', '/api/relay/pcs')).json.pcs[0].onedrive.ECOLE.ok, false);
      // le dossier disparu (disque débranché, OneDrive déconnecté) : rien n'est supprimé sur le serveur
      const r6 = await client.oneDrivePass({ call, id, org: 'ECOLE', root: path.join(base, 'absent'), isCloudOnly, open, stat });
      assert.strictEqual(r6.ok, false); assert.ok(fs.existsSync(path.join(dest, 'sous', 'b.txt')));

      // ---------- Outlook, avec un faux script ----------
      const dir = path.join(base, 'outlook-pc'); const outbox = path.join(require(repo + '/lib/items').dataDir(vaultDir), 'relay', 'outbox');
      const ran = []; let probe = { code: 0, out: JSON.stringify({ open: true, addresses: ['A@ecole.fr'] }) }; let sendResult = { ok: true, detail: '' }; let batch = 0;
      const run = async (mode) => {
        ran.push(mode);
        if (mode === 'Probe') return probe;
        if (mode === 'Read') { fs.mkdirSync(path.join(dir, 'out', 'a@ecole.fr'), { recursive: true }); fs.writeFileSync(path.join(dir, 'out', 'a@ecole.fr', `lot${++batch}.jsonl`), '{"key":"k' + batch + '"}\n'); return { code: 0, out: '' }; }
        for (const f of fs.readdirSync(path.join(dir, 'outbox')).filter((x) => x.endsWith('.json') && !x.endsWith('.result.json'))) if (sendResult) fs.writeFileSync(path.join(dir, 'outbox', f.replace(/\.json$/, '.result.json')), JSON.stringify(sendResult));
        return { code: 0, out: '' };
      };
      const acct = { id: 'acc1', user: 'a@ecole.fr' };
      const mail = (subject) => pcmail.queue({ acct, msg: { to: ['x@y.fr'], subject, body: 'b' }, send: true, outbox }).file;
      const sends = () => ran.filter((x) => x === 'Send').length;
      const pass = () => client.outlookPass({ call, id, run, dir });
      const n1 = mail('Un');
      const o1 = await pass();
      assert.deepStrictEqual({ ok: o1.ok, read: o1.read, sent: o1.sent, addresses: o1.addresses }, { ok: true, read: 1, sent: 1, addresses: ['a@ecole.fr'] });
      const inboxFile = path.join(require(repo + '/lib/items').dataDir(vaultDir), 'relay', 'mail', 'a@ecole.fr', 'pcclient1-lot1.jsonl');
      assert.ok(fs.existsSync(inboxFile)); assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'out', 'a@ecole.fr')), [], 'un lot parti est effacé du PC');
      assert.ok(!fs.existsSync(path.join(dir, 'outbox')), 'rien ne reste à envoyer'); assert.strictEqual(sends(), 1);
      assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'sent.json'), 'utf8')).includes(n1));
      assert.deepStrictEqual((await call('GET', '/api/relay/pcs')).json.unsent, []);
      // mail redonné et déjà noté : Outlook l'a envoyé, la confirmation s'est perdue → confirmé au passage suivant, sans second envoi
      const n2 = mail('Deux');
      trip = (m2, p2) => p2 === '/api/relay/outbox/done'; const o2 = await pass(); trip = null;
      assert.strictEqual(o2.ok, false); assert.strictEqual(sends(), 2); assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'sent.json'), 'utf8')).includes(n2));
      const o3 = await pass();
      assert.strictEqual(o3.ok, true, o3.detail); assert.strictEqual(sends(), 2, 'jamais envoyé deux fois');
      assert.deepStrictEqual((await call('POST', '/api/relay/outbox/take', { json: { id, addresses: ['a@ecole.fr'] } })).json.mails, []);
      // un échec dit par Outlook : gardé sur le serveur pour « Mes PC », jamais renvoyé seul
      mail('Trois'); sendResult = { ok: false, detail: 'compte absent' }; await pass(); sendResult = { ok: true, detail: '' };
      const un = (await call('GET', '/api/relay/pcs')).json.unsent;
      assert.strictEqual(un.length, 1); assert.strictEqual(un[0].state, 'failed'); assert.strictEqual(un[0].detail, 'compte absent');
      const s3 = sends(); await pass(); assert.strictEqual(sends(), s3, "un échec n'est pas réessayé seul");
      // le script s'arrête sans rien dire d'un mail : on ne sait pas → échec montré, jamais un second envoi automatique
      mail('Quatre'); sendResult = null; await pass(); sendResult = { ok: true, detail: '' };
      assert.strictEqual((await call('GET', '/api/relay/pcs')).json.unsent.length, 2);
      // Outlook fermé : dit au serveur, rien d'autre
      probe = { code: 3, out: '' }; ran.length = 0;
      const o5 = await pass();
      assert.deepStrictEqual({ ok: o5.ok, detail: o5.detail }, { ok: true, detail: 'Outlook fermé' }); assert.deepStrictEqual(ran, ['Probe']);
      assert.strictEqual((await call('GET', '/api/relay/pcs')).json.pcs[0].outlook.detail, 'Outlook fermé');
      // le script en panne : un passage raté
      probe = { code: 1, out: 'boum' }; const o6 = await pass();
      assert.strictEqual(o6.ok, false); assert.strictEqual((await call('GET', '/api/relay/pcs')).json.pcs[0].outlook.ok, false);
    } finally { srv.close(); srv.server.closeAllConnections?.(); for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
    // le script Outlook : sans accent (PowerShell 5.1 lit un fichier sans BOM dans la page de codes du PC), ni ssh ni rclone, jamais d'ouverture d'Outlook
    const ps = fs.readFileSync(path.join(repo, 'lib', 'win', 'outlook-relay.ps1'));
    assert.ok(ps.every((b) => b < 128), 'ASCII seulement');
    const pst = ps.toString();
    assert.ok(!/rclone|ssh|New-Object -ComObject Outlook|CreateObject/i.test(pst)); assert.match(pst, /GetActiveObject\('Outlook\.Application'\)/); assert.match(pst, /exit 3/);
    for (const m2 of ['Probe', 'Read', 'Send']) assert.ok(pst.includes(`'${m2}'`), m2);
  }

  // ---------- « Mes PC » dans Réglages (Chromium, clair et sombre) ----------
  {
    const skip = (why) => { if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error('navigateur demandé : ' + why); console.log('test_relay : navigateur sauté (' + why + ')'); };
    let pw = null; let chrome = null;
    try { pw = require('playwright'); } catch { skip('Playwright absent'); }
    if (pw) try { chrome = await pw.chromium.launch(); } catch (e) { skip(e.message.split('\n')[0]); }
    if (chrome) {
      const env2 = require('./env');
      const pcmail = require(repo + '/lib/pcmail');
      const base = path.join(scratch, 'page');
      const vaultDir = path.join(base, 'vault'); fs.mkdirSync(vaultDir, { recursive: true }); fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
      const envs = { CORTEX_RELAY_ROOT: path.join(base, 'home'), CORTEX_PCMAIL_LEGACY: '' };
      const before = Object.fromEntries(Object.keys(envs).map((k) => [k, process.env[k]])); Object.assign(process.env, envs);
      const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
      const post = async (p, json) => (await fetch(srv.url + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(json) })).json();
      const outbox = path.join(require(repo + '/lib/items').dataDir(vaultDir), 'relay', 'outbox');
      const fail = async (subject) => {
        const name = pcmail.queue({ acct: { id: 'a1', user: 'a@ecole.fr' }, msg: { to: ['x@y.fr'], subject, body: 'b' }, send: true, outbox }).file;
        await post('/api/relay/outbox/take', { id: 'pcpage1', addresses: ['a@ecole.fr'] });
        await post('/api/relay/outbox/done', { id: 'pcpage1', name, ok: false, detail: 'compte <i>absent</i>' });
        return name;
      };
      try {
        assert.strictEqual((await (await fetch(srv.url + '/api/info')).json()).relay, true);
        await post('/api/relay/enroll', { id: 'pcpage1', name: 'PC-MAISON' });
        await post('/api/relay/pass', { id: 'pcpage1', name: 'PC-MAISON', onedrive: ['ECOLE'], outlook: { addresses: ['a@ecole.fr'] } });
        await post('/api/relay/onedrive/done', { id: 'pcpage1', org: 'ECOLE', ok: true, detail: '', files: 12, bytes: 3 * 1024 * 1024, skipped: 0 });
        await post('/api/relay/outlook/done', { id: 'pcpage1', ok: true, detail: 'Outlook fermé' });
        const n1 = await fail('Objet <b>x</b>');
        // 30 fichiers disparus d'un coup de ce PC : gardés, à confirmer dans « Mes PC »
        const copy = path.join(process.env.CORTEX_RELAY_ROOT, 'OneDrive - ECOLE', 'cours'); fs.mkdirSync(copy, { recursive: true });
        const many = Array.from({ length: 31 }, (_, i) => ({ rel: `cours/f${i}.txt`, size: 1, mtime: Date.now() - 60e3 }));
        for (const f of many) fs.writeFileSync(path.join(copy, path.basename(f.rel)), 'x');
        const plan = (files) => post('/api/relay/onedrive/plan', { id: 'pcpage1', org: 'ECOLE', files });
        await plan(many); assert.strictEqual((await plan(many.slice(0, 1))).held, 30);
        for (const theme of ['dark', 'light']) {
          const ctx = await chrome.newContext({ viewport: { width: 1300, height: 900 }, deviceScaleFactor: 1 });
          await env2.browserTrust(ctx, srv);
          await ctx.addInitScript((t) => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', t); } catch { /* */ } }, theme);
          const page = await ctx.newPage(); const errors = [];
          page.on('pageerror', (e) => errors.push('pageerror : ' + e.message));
          page.on('console', (m) => { if (m.type() === 'error') errors.push('console : ' + m.text()); });
          page.on('request', (q) => { if (!q.url().startsWith(srv.url) && !q.url().startsWith('data:')) errors.push('requête : ' + q.url()); });
          page.on('dialog', (d) => d.accept());
          await page.goto(srv.url + '/', { waitUntil: 'load' });
          await page.waitForFunction(() => typeof openPrefs === 'function');
          await page.evaluate(() => openPrefs('pc'));
          await page.waitForSelector('#prefsPcs .pc-card');
          const text = await page.textContent('#prefsPcs');
          assert.match(text, /Mes PC/); assert.match(text, /PC-MAISON/); assert.match(text, /OneDrive – ECOLE/); assert.match(text, /à jour, à l'instant/); assert.match(text, /12 fichiers/);
          assert.match(text, /Outlook – a@ecole\.fr/); assert.match(text, /Outlook fermé/);
          assert.match(text, /Mails non partis/); assert.ok(text.includes('Objet <b>x</b>'), "l'objet reste du texte"); assert.ok(text.includes('compte <i>absent</i>'));
          assert.strictEqual(await page.$('#prefsPcs b:text-is("x")'), null); assert.strictEqual(await page.$('#prefsPcs .pc-mail i'), null);
          if (process.env.CORTEX_SHOTS) await page.locator('#prefsPcs').screenshot({ path: path.join(process.env.CORTEX_SHOTS, `mes-pc-${theme}.png`) });
          if (theme === 'dark') {
            assert.match(text, /30 fichiers ont disparu/);
            await page.click('#prefsPcs [data-held="remove"]'); // confirmé
            await page.waitForFunction(() => !document.querySelector('#prefsPcs [data-held]'));
            assert.strictEqual(fs.readdirSync(copy).length, 31, 'rien avant le passage du PC');
            assert.strictEqual((await plan(many.slice(0, 1))).deleted, 30); assert.strictEqual(fs.readdirSync(copy).length, 1);
            // « Réessayer » : le mail retourne dans la boîte d'envoi
            await page.click('#prefsPcs [data-mail-retry]');
            await page.waitForFunction(() => !document.querySelector('#prefsPcs .pc-mail'));
            assert.deepStrictEqual(fs.readdirSync(outbox).filter((f) => f.endsWith('.json')), [n1]);
            // « Abandonner » : un autre mail en échec, retiré au clic (confirmé)
            await post('/api/relay/outbox/take', { id: 'pcpage1', addresses: ['a@ecole.fr'] }); await post('/api/relay/outbox/done', { id: 'pcpage1', name: n1, ok: false, detail: 'encore' });
            await page.evaluate(() => openPrefs('pc')); await page.waitForSelector('#prefsPcs .pc-mail');
            await page.click('#prefsPcs [data-mail-drop]');
            await page.waitForFunction(() => !document.querySelector('#prefsPcs .pc-mail'));
            assert.deepStrictEqual((await (await fetch(srv.url + '/api/relay/pcs')).json()).unsent, []);
            // « Arrêter les copies de ce PC » : le PC l'apprend à son passage suivant
            await page.click('#prefsPcs [data-pc-stop]');
            await page.waitForSelector('#prefsPcs [data-pc-forget]');
            assert.match(await page.textContent('#prefsPcs .pc-card'), /arrêté/);
            assert.deepStrictEqual(await post('/api/relay/pass', { id: 'pcpage1', name: 'PC-MAISON', onedrive: ['ECOLE'], outlook: null }), { stop: true });
            await post('/api/relay/enroll', { id: 'pcpage1', name: 'PC-MAISON' }); // « Activer » de nouveau sur le PC, pour le thème clair
            await post('/api/relay/pass', { id: 'pcpage1', name: 'PC-MAISON', onedrive: ['ECOLE'], outlook: { addresses: ['a@ecole.fr'] } });
            await fail('Objet <b>x</b>');
          } else {
            await page.click('#prefsPcs [data-pc-stop]'); await page.waitForSelector('#prefsPcs [data-pc-forget]');
            await page.click('#prefsPcs [data-pc-forget]');
            await page.waitForFunction(() => !document.querySelector('#prefsPcs .pc-card'));
            assert.match(await page.textContent('#prefsPcs'), /Aucun PC/);
          }
          assert.deepStrictEqual(errors, [], theme);
          await ctx.close();
        }
      } finally { srv.close(); srv.server.closeAllConnections?.(); for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
      // un Cortex qui ne reçoit pas de copies : pas de section
      const srv2 = await require(repo + '/server').startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
      try {
        const ctx = await chrome.newContext({ viewport: { width: 1300, height: 900 } });
        await env2.browserTrust(ctx, srv2);
        await ctx.addInitScript(() => { try { localStorage.setItem('cortex.graph3d', 'false'); } catch { /* */ } });
        const page = await ctx.newPage(); const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => { if (m.type() === 'error') errors.push('console : ' + m.text()); }); // ni route demandée pour rien (404)
        await page.goto(srv2.url + '/', { waitUntil: 'load' });
        await page.waitForFunction(() => typeof openPrefs === 'function');
        await page.evaluate(() => openPrefs('pc'));
        await page.waitForFunction(() => document.querySelector('#prefsRemote').offsetParent && !/^\s*$/.test(document.querySelector('#remoteState').textContent));
        assert.strictEqual(await page.isHidden('#prefsPcs'), true, 'pas le serveur du propriétaire : section absente');
        assert.deepStrictEqual(errors, []);
        await ctx.close();
      } finally { srv2.close(); srv2.server.closeAllConnections?.(); await chrome.close(); }
    }
  }

  // ---------- la VM : la copie par SSH déplacée une fois dans le dossier de Cortex ----------
  {
    const mig = fs.readFileSync(path.join(repo, 'scripts', 'vm', 'relay-migrate.sh'), 'utf8');
    assert.ok(!mig.includes('\r'), 'fins de ligne Unix');
    assert.match(mig, /\[ -L "\$link" \] \|\| continue/, 'idempotent : seulement tant que le lien est là');
    assert.match(mig, /\/srv\/cortex-ecole\/\*\)/, 'seulement une copie de /srv/cortex-ecole');
    assert.match(mig, /mv "\$target" "\$new"/); assert.match(mig, /chown -R cortex:cortex "\$new"/); assert.match(mig, /rm "\$link" && mv -T "\$new" "\$link"/);
    assert.ok(!/rm -rf|rm -r /.test(mig), 'ne supprime jamais un dossier');
    const setup = fs.readFileSync(path.join(repo, 'scripts', 'vm', 'setup.sh'), 'utf8');
    assert.match(setup, /bash \/home\/cortex\/cortex\/scripts\/vm\/relay-migrate\.sh/);
    assert.ok(!/chown[^\n]*ubuntu[^\n]*cortex-ecole\/OneDrive/.test(setup));
    if (process.platform !== 'win32') for (const f of ['relay-migrate.sh', 'setup.sh']) require('child_process').execFileSync('bash', ['-n', path.join(repo, 'scripts', 'vm', f)]);
    // les anciens scripts disent qu'ils sont remplacés ; le guide et la recette parlent de la nouvelle méthode
    for (const f of ['onedrive-ecole-sync.ps1', 'outlook-pc-sync.ps1']) assert.match(fs.readFileSync(path.join(repo, 'scripts', f), 'utf8').slice(0, 600), /ANCIENNE M.THODE/);
    assert.match(fs.readFileSync(path.join(repo, 'scripts', 'vm', 'README.md'), 'utf8'), /## Copies depuis les PC/);
    assert.match(fs.readFileSync(path.join(repo, 'docs', 'RECETTE.md'), 'utf8'), /Copies de ce PC/);
  }

  console.log('test_relay OK');
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
