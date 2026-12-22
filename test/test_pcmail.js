// The mailboxes a PC copies from its Outlook (lib/pcmail.js): one account per address, made on its own; each
// mail read once, even when a file comes twice; a removed account is not made again; a reply goes to the
// outbox for the PC's Outlook, whole (written then renamed), never with attachments.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');
const { args: [repo, scratch], pageText } = require('./env');
process.env.CORTEX_DATA_DIR = fs.mkdtempSync(path.join(scratch, 'pcmail-data-'));
const inbox = fs.mkdtempSync(path.join(scratch, 'pcmail-in-'));
const outbox = path.join(scratch, 'pcmail-out-' + Date.now());
Object.assign(process.env, { CORTEX_PCMAIL_DIR: inbox, CORTEX_PCMAIL_OUTBOX: outbox });

const { Vault } = require(repo + '/lib/vault');
const { Accounts } = require(repo + '/lib/accounts');

const ME = 'matheo.blachier@cpe.fr';
const line = (key, subject, extra = {}) => JSON.stringify({ key, date: '2026-12-16T10:00:00Z', subject, from: { name: 'Scolarité', address: 'scolarite@cpe.fr' }, to: [{ name: 'Moi', address: ME }], cc: [], labels: ['Boîte de réception'], messageId: `<${key}@cpe>`, text: 'Bonjour,\n\n\n\nvotre note est disponible.', ...extra });
const drop = (name, lines) => { fs.mkdirSync(path.join(inbox, ME), { recursive: true }); fs.writeFileSync(path.join(inbox, ME, name), lines.join('\n') + '\n'); };

(async () => {
  const root = fs.mkdtempSync(path.join(scratch, 'pcmail-vault-'));
  const vault = new Vault(root).scan();
  const acc = new Accounts(vault, { deps: { secrets: { ...require(repo + '/lib/secrets'), locked: () => false } } });
  acc.push = async () => {}; // no sharing in this test

  // nothing copied yet: no account
  await acc.syncPc();
  assert.strictEqual(acc.list().filter((a) => a.type === 'outlookpc').length, 0);

  // a first file: the account is made, its mails read
  drop('20261216T100000000.jsonl', [line('k1', 'Note de partiel'), line('k2', 'Réunion de rentrée'), 'pas du json']);
  fs.mkdirSync(path.join(inbox, 'pas-une-adresse'), { recursive: true });
  await acc.syncPc();
  const list = acc.list().filter((a) => a.type === 'outlookpc');
  assert.strictEqual(list.length, 1, 'un compte par adresse, pas pour un dossier quelconque');
  const a = list[0];
  assert.strictEqual(a.user, ME);
  assert.strictEqual(a.label, 'CPE (Outlook du PC)');
  assert.strictEqual(a.mails, 2, JSON.stringify(a));
  const mails = [...vault.items.values()].filter((it) => it.source === a.id);
  assert.deepStrictEqual(mails.map((m) => m.title).sort(), ['Note de partiel', 'Réunion de rentrée']);
  assert.ok(!/\n\n\n/.test(mails[0].content), 'texte nettoyé comme un mail Gmail');
  assert.strictEqual(mails.find((m) => m.title === 'Note de partiel').mail.messageId, '<k1@cpe>');

  // the same mail in a new file (the PC lost its state): read once; a new one comes in
  drop('20261216T101000000.jsonl', [line('k2', 'Réunion de rentrée'), line('k3', 'Emploi du temps')]);
  await acc.syncPc();
  assert.strictEqual(acc.list().find((x) => x.id === a.id).mails, 3);
  // an old file is not read again
  await acc.sync(a.id);
  assert.strictEqual(acc.list().find((x) => x.id === a.id).mails, 3);

  // Cortex restarted (the server does at each update): the mails already read are still there, and still counted
  const vault2 = new Vault(root).scan();
  assert.strictEqual([...vault2.items.values()].filter((it) => it.source === a.id).length, 3, 'les mails gardés reviennent au démarrage');
  const acc2 = new Accounts(vault2, { deps: { secrets: { ...require(repo + '/lib/secrets'), locked: () => false } } });
  acc2.push = async () => {};
  await acc2.syncPc();
  assert.strictEqual(acc2.list().find((x) => x.id === a.id).mails, 3, 'jamais 0 mail après un redémarrage');

  // the Accounts window counts mails, not events
  const accCount = vm.runInNewContext(/const nb = [^\n]+\nfunction accCount[\s\S]*?\n}\n/.exec(pageText())[0] + 'accCount');
  assert.match(accCount({ type: 'outlookpc', mails: 684, events: 0, count: 684 }), /^684 mails$/);
  assert.match(accCount({ type: 'outlookpc', mails: 0, events: 0, count: 0 }), /^0 mail$/);

  // a folder without any mail (nothing came yet): said, never « à jour »
  fs.mkdirSync(path.join(inbox, 'vide@ecole.fr'));
  await acc.syncPc();
  const empty = acc.list().find((x) => x.user === 'vide@ecole.fr');
  assert.match(String(empty.error), /Aucun mail reçu/); assert.strictEqual(empty.lastSync, null);
  acc.remove(empty.id);

  // a reply: queued for the PC's Outlook, with what Outlook needs to answer in the same thread
  const r = await acc.mail(a.id, { to: ['scolarite@cpe.fr'], cc: [], subject: 'Re: Note de partiel', body: 'Merci !', reply: { messageId: '<k1@cpe>', text: 'x', date: '2026-12-16', from: 'Scolarité' } }, { send: true });
  assert.ok(r.sent && r.queued, JSON.stringify(r));
  const jobs = fs.readdirSync(outbox);
  assert.strictEqual(jobs.length, 1, 'un fichier, sans fichier temporaire laissé');
  assert.match(jobs[0], /^\d+-[0-9a-f]+\.json$/);
  const job = JSON.parse(fs.readFileSync(path.join(outbox, jobs[0]), 'utf8'));
  assert.deepStrictEqual({ from: job.from, send: job.send, to: job.to, replyTo: job.replyTo, body: job.body }, { from: ME, send: true, to: ['scolarite@cpe.fr'], replyTo: '<k1@cpe>', body: 'Merci !' });
  // a draft too; attachments are refused
  const d = await acc.mail(a.id, { to: ['x@cpe.fr'], subject: 'Brouillon', body: '…' });
  assert.ok(d.draft);
  await assert.rejects(acc.mail(a.id, { to: ['x@cpe.fr'], subject: 'PJ', body: '…', files: [{ name: 'a.pdf', path: '/tmp/a.pdf' }] }), /pièces jointes/);
  // the account is not added by hand
  await assert.rejects(acc.add({ type: 'outlookpc', user: ME }), /tout seul/);

  // removed by the user: not made again while the PC keeps copying
  acc.remove(a.id);
  await acc.syncPc();
  assert.strictEqual(acc.list().filter((x) => x.type === 'outlookpc').length, 0);
  console.log('ok');
})().catch((e) => { console.error(e); process.exit(1); });
