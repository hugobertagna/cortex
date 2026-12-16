// Les relais des PC (lib/relay.js, lib/routes/relay.js, lib/relay-client.js) : un PC envoie par l'appli la copie du
// OneDrive de l'école et les mails de son Outlook, avec un jeton qui n'ouvre que /api/relay ; le plus récent gagne,
// un fichier n'est supprimé que par le PC qui l'avait vu, un mail écrit par Cortex n'est donné qu'à un seul PC.
'use strict';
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

  console.log('test_relay OK');
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
