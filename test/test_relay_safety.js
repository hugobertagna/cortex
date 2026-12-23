// Les copies des PC quand ça se passe mal (lib/relay.js, lib/relay-client.js, lib/relay-app.js) : deux PC qui envoient
// le même fichier, un OneDrive à moitié vide, un mail qu'on ne peut pas noter envoyé, des attributs illisibles, deux
// passages en même temps ; et le script Outlook lancé pour de vrai par PowerShell, avec un faux Outlook (Windows).
'use strict';
const [repo, scratch] = require('./env').args;
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const { Readable } = require('stream');
const { Relay } = require(repo + '/lib/relay');
const client = require(repo + '/lib/relay-client');
const RelayApp = require(repo + '/lib/relay-app');
const base = path.join(scratch, 'relay-safety');
fs.rmSync(base, { recursive: true, force: true });
const ID = 'pcsafety1'; const ID2 = 'pcsafety2'; const MB = 'a@ecole.fr';
let n = 0;
const make = (now) => { const d = path.join(base, 's' + n++); fs.mkdirSync(d, { recursive: true }); return new Relay({ root: d, dir: path.join(d, 'relay'), inbox: path.join(d, 'relay', 'mail'), outbox: path.join(d, 'relay', 'outbox'), now }); };
const T = Date.parse('2026-12-01T10:00:00Z');
const body = (s) => Readable.from([Buffer.from(s)]);

const cases = {
  async 'deux PC envoient le même morceau en même temps : jamais un fichier mélangé'() {
    const r = make(); const f = { org: 'E', rel: 'gros.bin', size: 30, mtime: T };
    let go; const gate = new Promise((ok) => { go = ok; });
    const slow = async function* () { await gate; yield Buffer.from('A'.repeat(10)); };
    const late = r.chunk({ id: ID, ...f, offset: 0 }, slow());
    assert.strictEqual((await r.chunk({ id: ID2, ...f, offset: 0 }, body('A'.repeat(10)))).received, 10);
    go();
    await assert.rejects(late, (e) => e.status === 409 && e.received === 10);
    await r.chunk({ id: ID, ...f, offset: 10 }, body('B'.repeat(10))); await r.chunk({ id: ID, ...f, offset: 20 }, body('C'.repeat(10)));
    assert.strictEqual(fs.readFileSync(path.join(r.orgDir('E'), 'gros.bin'), 'utf8'), 'A'.repeat(10) + 'B'.repeat(10) + 'C'.repeat(10));
  },

  async 'un OneDrive à moitié vide ne vide pas le serveur sans le oui de l’utilisateur'() {
    const r = make(); const dest = r._dest('E');
    const files = Array.from({ length: 100 }, (_, i) => ({ rel: `d/f${i}.txt`, size: 1, mtime: T }));
    fs.mkdirSync(path.join(dest, 'd'));
    for (const f of files) { fs.writeFileSync(path.join(dest, f.rel), 'x'); fs.utimesSync(path.join(dest, f.rel), T / 1000, T / 1000); }
    const count = () => fs.readdirSync(path.join(dest, 'd')).length;
    const plan = (list) => r.plan({ id: ID, org: 'E', files: list });
    r.pass({ id: ID, name: 'PC', onedrive: ['E'], outlook: null });
    plan(files);
    assert.strictEqual(plan(files.slice(5)).deleted, 5, 'quelques fichiers supprimés : comme avant');
    const p = plan(files.slice(60));
    assert.deepStrictEqual([p.deleted, p.held, count()], [0, 55, 95]);
    r.oneDriveDone({ id: ID, org: 'E', ok: false, detail: 'x' });
    assert.strictEqual(r.pcs()[0].onedrive.E.held, 55, 'dit dans « Mes PC »');
    assert.strictEqual(plan(files.slice(60)).held, 55, 'toujours en attente au passage suivant');
    plan(files.slice(5)); assert.ok(!r.pcs()[0].onedrive.E.held, 'fichiers revenus : plus rien à confirmer');
    // « Supprimer aussi » : seulement ce qui a été montré, une fois
    plan(files.slice(60)); r.heldAnswer({ id: ID, org: 'E', count: 55, remove: true });
    assert.strictEqual(plan(files.slice(80)).held, 75, 'plus que ce que l’utilisateur a vu : redemandé');
    r.heldAnswer({ id: ID, org: 'E', count: 75, remove: true });
    assert.deepStrictEqual([plan(files.slice(80)).deleted, count()], [75, 20]);
    // « Garder sur le serveur » : oubliés, jamais supprimés
    const two = files.slice(80).concat(Array.from({ length: 30 }, (_, i) => ({ rel: `d/g${i}.txt`, size: 1, mtime: T })));
    for (const f of two) fs.writeFileSync(path.join(dest, f.rel), 'x');
    plan(two); assert.strictEqual(plan(two.slice(0, 20)).held, 30); r.heldAnswer({ id: ID, org: 'E', count: 30, remove: false });
    const k = plan(two.slice(0, 20)); assert.deepStrictEqual([k.deleted, k.held || 0, count()], [0, 0, 50]); assert.ok(!plan(two.slice(0, 20)).held);
    // le PC le dit, et envoie quand même le reste
    const src = path.join(base, 'src-held'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'a');
    const calls = [];
    const res = await client.oneDrivePass({ id: ID, org: 'E', root: src, isCloudOnly: async () => new Set(), call: async (m, p2, o) => { calls.push(p2); return { status: 200, json: p2.endsWith('/plan') ? { need: ['a.txt'], deleted: 0, held: 55 } : p2.endsWith('/file') ? { received: o.body.length, done: true } : {} }; } });
    assert.strictEqual(res.ok, false); assert.match(res.detail, /55 fichiers.*Mes PC/); assert.strictEqual(res.files, 1);
  },

  async 'un mail envoyé qu’on ne peut pas noter ne repart pas'() {
    const dir = path.join(base, 'note'); fs.mkdirSync(path.join(dir, 'sent.json'), { recursive: true }); // un dossier à la place : écriture impossible
    const name = '20261201T100000-abcd.json'; let waiting = true; let sends = 0; let cut = true;
    const run = async (mode) => {
      if (mode === 'Probe') return { code: 0, out: JSON.stringify({ open: true, addresses: [MB] }) };
      if (mode === 'Send') for (const f of fs.readdirSync(path.join(dir, 'outbox')).filter((x) => !x.endsWith('.result.json'))) { sends++; fs.writeFileSync(path.join(dir, 'outbox', f.replace(/\.json$/, '.result.json')), '{"ok":true,"detail":""}'); }
      return { code: 0, out: '' };
    };
    const call = async (m, p) => {
      if (p.endsWith('/take')) return { status: 200, json: { mails: waiting ? [{ name, job: { from: MB } }] : [] } };
      if (p.endsWith('/outbox/done')) { if (cut) throw new Error('fetch failed'); waiting = false; }
      return { status: 200, json: {} };
    };
    const pass = () => client.outlookPass({ call, id: ID, run, dir });
    await pass(); await pass(); assert.strictEqual(sends, 1, 'ni note ni réseau : la réponse du script suffit');
    cut = false; await pass(); await pass();
    assert.strictEqual(sends, 1); assert.strictEqual(waiting, false, 'confirmé dès que le réseau revient');
  },

  async 'PC éteint pendant l’envoi : on ne sait pas, donc jamais un second envoi'() {
    const dir = path.join(base, 'eteint'); const name = '20261201T100000-abce.json';
    fs.mkdirSync(path.join(dir, 'outbox'), { recursive: true }); fs.writeFileSync(path.join(dir, 'outbox', name), '{}'); // lancé, sans réponse
    let sends = 0; const done = [];
    await client.outlookPass({ id: ID, dir, run: async (mode) => { if (mode === 'Send') sends++; return { code: 0, out: mode === 'Probe' ? JSON.stringify({ addresses: [MB] }) : '' }; },
      call: async (m, p, o) => { if (p.endsWith('/outbox/done')) done.push(o.json); return { status: 200, json: p.endsWith('/take') ? { mails: [{ name, job: { from: MB } }] } : {} }; } });
    assert.strictEqual(sends, 0); assert.strictEqual(done.length, 1); assert.strictEqual(done[0].ok, false);
  },

  async 'attributs d’un fichier illisibles : pas ouvert, et dit'() {
    const { readCheck } = require(repo + '/lib/cloud');
    assert.deepStrictEqual([...readCheck(['C:\\a', 'C:\\b'], 'V C:\\\tOS\r\nX 1\r\n').unreadable], ['C:\\b']);
    const src = path.join(base, 'src-attr'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'a'); fs.writeFileSync(path.join(src, 'b.txt'), 'b');
    const opened = [];
    const call = async (m, p, o) => ({ status: 200, json: p.endsWith('/plan') ? { need: ['a.txt', 'b.txt'], deleted: 0 } : p.endsWith('/file') ? { received: o.body.length, done: true } : {} });
    const open = (f, o) => { opened.push(path.basename(f)); return fs.createReadStream(f, o); };
    const bad = async (files) => { const s = new Set(files.filter((f) => f.endsWith('b.txt'))); s.unreadable = new Set(s); return s; };
    const res = await client.oneDrivePass({ call, id: ID, org: 'E', root: src, open, isCloudOnly: bad });
    assert.deepStrictEqual(opened, ['a.txt']); assert.strictEqual(res.ok, true); assert.match(res.detail, /1 fichier.*illisible/);
    // libéré de ce PC entre la liste et l'envoi : regardé de nouveau juste avant de lire
    opened.length = 0; let asked = 0;
    await client.oneDrivePass({ call, id: ID, org: 'E', root: src, open, isCloudOnly: async (files) => new Set(++asked > 1 ? files : []) });
    assert.deepStrictEqual(opened, []);
    if (process.platform === 'win32') { // un vrai chemin de plus de 260 caractères, que PowerShell 5.1 ne lit pas toujours
      const long = path.join(base, 'l'.repeat(120), 'm'.repeat(120), 'n'.repeat(60) + '.txt');
      fs.mkdirSync(path.dirname(long), { recursive: true }); fs.writeFileSync(long, 'x');
      const { checkBatch } = require(repo + '/lib/cloud'); const r = await checkBatch([long, path.join(src, 'a.txt')], { strict: true });
      assert.ok(!r.unreadable.has(path.join(src, 'a.txt'))); console.log('chemin long illisible par PowerShell :', r.unreadable.has(long));
      if (r.unreadable.has(long)) assert.ok((await client.cloudOnlyOf([long])).has(long));
    }
  },

  async 'deux passages du même genre jamais ensemble, chacun libéré à sa fin'() {
    const busy = {}; const ran = []; let free;
    const hold = new Promise((ok) => { free = ok; });
    const before = async () => { await new Promise((r) => setTimeout(r, 5)); return {}; };
    const one = RelayApp.runKinds({ busy, kinds: ['onedrive', 'outlook'], before, run: async (k) => { ran.push(k); if (k === 'onedrive') throw new Error('boum'); await hold; } });
    const two = RelayApp.runKinds({ busy, kinds: ['onedrive', 'outlook'], before, run: async (k) => { ran.push(k + ' bis'); } });
    await two; await new Promise((r) => setTimeout(r, 30));
    assert.deepStrictEqual(ran, ['onedrive', 'outlook']); assert.deepStrictEqual(busy, { onedrive: false, outlook: true }, 'l’un rate, l’autre continue sous son verrou');
    free(); await assert.rejects(one, /boum/); assert.strictEqual(busy.outlook, false);
    await assert.rejects(RelayApp.runKinds({ busy, kinds: ['outlook'], before: async () => { throw new Error('réseau'); }, run: async () => {} }), /réseau/);
    await RelayApp.runKinds({ busy, kinds: ['outlook'], before: async () => null, run: async () => ran.push('non') });
    assert.strictEqual(busy.outlook, false); assert.ok(!ran.includes('non'));
    assert.match(fs.readFileSync(path.join(repo, 'electron', 'main.js'), 'utf8'), /RelayApp\.runKinds\(\{ busy: relayBusy/);
  },

  async 'un serveur qui ne répond jamais ne bloque pas les copies'() {
    const call = client.makeCall({ base: 'https://x.test', token: 't', timeout: 40, fetch: (u, o) => new Promise((ok, ko) => { const keep = setTimeout(() => ok({ status: 200, json: async () => ({}) }), 3000); if (o.signal) o.signal.addEventListener('abort', () => { clearTimeout(keep); ko(o.signal.reason); }); }) });
    await assert.rejects(call('GET', '/api/relay/pass'), { name: 'TimeoutError' });
  },

  async 'un mail que personne ne vient chercher est montré'() {
    let now = Date.now(); const r = make(() => now); fs.mkdirSync(r.outbox, { recursive: true });
    const name = '20261201T100000-abcf.json'; fs.writeFileSync(path.join(r.outbox, name), JSON.stringify({ from: MB, subject: 'Bonjour' }));
    assert.deepStrictEqual(r.unsent(), []); now += 25 * 3600e3;
    assert.deepStrictEqual(r.unsent().map((u) => [u.name, u.state, u.subject]), [[name, 'waiting', 'Bonjour']]);
    r.mailDrop(name); assert.deepStrictEqual(r.unsent(), []);
  },

  async 'une boîte que le script n’a pas pu lire se dit au serveur'() {
    const told = [];
    const call = async (m, p, { json } = {}) => { told.push([p, json]); return { status: 200, json: { mails: [] } }; };
    const run = async (mode) => ({ code: 0, out: JSON.stringify(mode === 'Probe' ? { open: true, addresses: [MB, 'b@ecole.fr'] } : { unread: ['b@ecole.fr'] }) });
    const r = await client.outlookPass({ call, id: ID, run, dir: path.join(base, 'illisible') });
    assert.strictEqual(r.ok, false); assert.match(r.detail, /b@ecole\.fr/);
    assert.strictEqual(told.find(([p]) => p.endsWith('/outlook/done'))[1].ok, false);
  },
  async 'le script dit quel Outlook est ouvert, sans jamais en ouvrir un'() {
    const real = fs.readFileSync(path.join(repo, 'lib', 'win', 'outlook-relay.ps1'), 'utf8');
    assert.ok(!/New-Object\s+-ComObject|Start-Process|CreateInstance/i.test(real), "le script n'ouvre jamais Outlook");
    if (process.platform !== 'win32') return console.log('test_relay_safety : script Outlook sauté (Windows seulement)');
    // aucun Outlook à qui parler, et une liste de programmes donnée par l'essai (nom:session)
    const fake = `$ErrorActionPreference = 'Stop'
function Get-Process { param([string[]]$Name, $ErrorAction) $env:FAKE_PROCS -split ',' | Where-Object { $_ } | ForEach-Object { $n, $s = $_ -split ':'
  if ($Name -contains $n) { [pscustomobject]@{ ProcessName = $n; SessionId = $(if ($s) { [int]$s } else { [Diagnostics.Process]::GetCurrentProcess().SessionId }) } } } }`;
    const cut = real.replace("$ErrorActionPreference = 'Stop'", () => fake).replace("GetActiveObject('Outlook.Application')", "GetActiveObject('Cortex.Essai.Absent')");
    assert.ok(cut.includes('Cortex.Essai.Absent') && cut.includes('FAKE_PROCS'));
    const script = path.join(base, 'ferme.ps1'); fs.writeFileSync(script, cut);
    const run = client.outlookRunner({ dir: path.join(base, 'ferme'), script });
    for (const [procs, classic, newOutlook] of [['', false, false], ['olk', false, true], ['OUTLOOK', true, false], ['OUTLOOK,olk', true, true], ['olk:9999', false, false]]) {
      process.env.FAKE_PROCS = procs;
      const p = await run('Probe'); assert.strictEqual(p.code, 3, p.out);
      assert.deepStrictEqual(JSON.parse(p.out.trim().split(/\r?\n/).pop()), { open: false, classic, newOutlook }, procs || 'aucun');
    }
    assert.deepStrictEqual(await run('Read'), { code: 3, out: '' });
  },

  async 'le script Outlook, lancé par PowerShell avec un faux Outlook'() {
    if (process.platform !== 'win32') return console.log('test_relay_safety : script Outlook sauté (Windows seulement)');
    const real = fs.readFileSync(path.join(repo, 'lib', 'win', 'outlook-relay.ps1'), 'utf8');
    const fake = `
function New-Box($address) {
  $m = [pscustomobject]@{ Class = 43; EntryID = "id-$address"; SentOn = (Get-Date); ReceivedTime = (Get-Date); Subject = "Pour $address"; SenderName = 'Prof'; SenderEmailAddress = 'prof@ecole.fr'; Sender = $null; Body = 'Texte'; Recipients = @([pscustomobject]@{ Type = 1; Name = 'Moi'; Address = $address; AddressEntry = $null }) }
  $items = [pscustomobject]@{ mail = $m }; $items | Add-Member ScriptMethod Restrict { param($f) , @($this.mail) }
  $none = [pscustomobject]@{}; $none | Add-Member ScriptMethod Restrict { param($f) , @() }
  $store = [pscustomobject]@{ inbox = [pscustomobject]@{ Items = $items }; sent = [pscustomobject]@{ Items = $none } }
  $store | Add-Member NoteProperty broken ($address -eq $env:FAKE_BROKEN)
  $store | Add-Member ScriptMethod GetDefaultFolder { param($i) if ($this.broken) { throw 'ferme' } if ($i -eq 6) { $this.inbox } else { $this.sent } }
  [pscustomobject]@{ SmtpAddress = $address; DeliveryStore = $store }
}
$ns = [pscustomobject]@{ Accounts = @($env:FAKE_BOXES -split ',' | Where-Object { $_ } | ForEach-Object { New-Box $_ }) }
$ol = [pscustomobject]@{}
$ol | Add-Member ScriptMethod CreateItem { param($k) $x = [pscustomobject]@{ Subject = ''; Body = ''; To = ''; CC = ''; SendUsingAccount = $null }
  $x | Add-Member ScriptMethod Send { [IO.File]::AppendAllText((Join-Path $env:FAKE_OUT 'parti.txt'), "$($this.To)|$($this.Subject)|$($this.SendUsingAccount.SmtpAddress)" + [char]10) } ; $x }
`;
    const cut = real.replace(/^try \{ \$ol = .*$/m, () => fake).replace(/^\$ns = \$ol\.GetNamespace.*$/m, '');
    assert.ok(cut !== real && !cut.includes('GetActiveObject('));
    const script = path.join(base, 'faux.ps1'); fs.writeFileSync(script, cut);
    process.env.FAKE_OUT = base;
    for (const boxes of [[], [MB], [MB, 'b@ecole.fr']]) {
      process.env.FAKE_BOXES = boxes.join(',');
      const dir = path.join(base, 'ps' + boxes.length); const run = client.outlookRunner({ dir, script });
      const p = await run('Probe'); assert.deepStrictEqual([p.code, JSON.parse(p.out).addresses], [0, boxes], p.out);
      if (!boxes.length) continue;
      if (boxes.length === 2) assert.deepStrictEqual(JSON.parse((await run('Probe', ['b@ecole.fr'])).out).addresses, ['b@ecole.fr']);
      const lots = () => boxes.map((b) => { try { return fs.readdirSync(path.join(dir, 'out', b)); } catch { return []; } });
      const rd = await run('Read'); assert.strictEqual(rd.code, 0, rd.out); assert.deepStrictEqual(lots().map((l) => l.length), boxes.map(() => 1));
      const rec = JSON.parse(fs.readFileSync(path.join(dir, 'out', MB, lots()[0][0]), 'utf8').trim());
      assert.strictEqual(rec.subject, 'Pour ' + MB); assert.deepStrictEqual(rec.to, [{ name: 'Moi', address: MB }]); assert.strictEqual(rec.from.address, 'prof@ecole.fr');
      await run('Read'); assert.deepStrictEqual(lots().map((l) => l.length), boxes.map(() => 1), 'un mail déjà lu ne revient pas');
    }
    // une boîte qu'Outlook n'ouvre pas : dite, jamais « à jour » ; l'autre est lue quand même
    process.env.FAKE_BROKEN = 'b@ecole.fr';
    const halfDir = path.join(base, 'ps-moitie'); const half = client.outlookRunner({ dir: halfDir, script });
    const got = await half('Read'); assert.strictEqual(got.code, 0, got.out);
    assert.deepStrictEqual(JSON.parse(got.out.trim().split(/\r?\n/).pop()), { unread: ['b@ecole.fr'] });
    assert.deepStrictEqual(fs.readdirSync(path.join(halfDir, 'out')), [MB]);
    delete process.env.FAKE_BROKEN;
    const dir = path.join(base, 'ps2'); fs.mkdirSync(path.join(dir, 'outbox'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'outbox', '1.json'), JSON.stringify({ from: MB, to: ['x@y.fr'], subject: 'Été', body: 'b', send: true }));
    fs.writeFileSync(path.join(dir, 'outbox', '2.json'), JSON.stringify({ from: 'absent@ecole.fr', to: ['x@y.fr'], subject: 's', body: 'b', send: true }));
    assert.strictEqual((await client.outlookRunner({ dir, script })('Send')).code, 0);
    const result = (k) => JSON.parse(fs.readFileSync(path.join(dir, 'outbox', k + '.result.json'), 'utf8'));
    assert.strictEqual(result(1).ok, true, result(1).detail); assert.strictEqual(result(2).ok, false); assert.match(result(2).detail, /absent d'Outlook/);
    assert.strictEqual(fs.readFileSync(path.join(base, 'parti.txt'), 'utf8').trim(), `x@y.fr|Été|${MB}`);
  },
};

(async () => {
  let bad = 0;
  for (const [name, fn] of Object.entries(cases)) try { await fn(); } catch (e) { bad++; console.error(`✗ ${name}\n    ${String(e.stack).split('\n').slice(0, 9).join('\n    ')}`); }
  if (bad) { console.error(`${bad} cas en échec sur ${Object.keys(cases).length}`); process.exit(1); }
  console.log('test_relay_safety OK');
})();
