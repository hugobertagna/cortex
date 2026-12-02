const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');

const root = fs.mkdtempSync(path.join(scratch, 'dv-'));
const src = fs.mkdtempSync(path.join(scratch, 'dsrc-'));
for (const f of fs.readdirSync(path.join(__dirname, 'fixtures', 'docs'))) fs.copyFileSync(path.join(__dirname, 'fixtures', 'docs', f), path.join(src, f));
fs.copyFileSync(path.join(src, 'Contrat.docx'), path.join(src, 'cloud-Contrat.docx')); // will be "online-only"
fs.writeFileSync(path.join(src, 'vieux.doc'), 'binaire'); // old format: ignored
fs.writeFileSync(path.join(root, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Drive', path: src }] }));

const wait = (v) => new Promise((resolve) => { const t = setInterval(() => { if (!v.pdfWorking) { clearInterval(t); resolve(); } }, 20); });
(async () => {
  const v = new Vault(root);
  const readFiles = [];
  v.cloud = { isCloudOnly: async (f) => path.basename(f).startsWith('cloud-') }; // simulated OneDrive placeholder
  const realExtract = require(repo + '/lib/docs').extractDoc;
  v.scan();
  await wait(v);
  const ids = [...v.notes.keys()].filter((id) => id.startsWith('@Drive/')).sort();
  console.log(ids.join(', '));
  assert.ok(ids.includes('@Drive/Contrat.docx') && ids.includes('@Drive/Budget.xlsx') && ids.includes('@Drive/Présentation.pptx') && ids.includes('@Drive/Réunion.odt') && ids.includes('@Drive/contacts.csv'));
  assert.ok(!ids.includes('@Drive/vieux.doc'), '.doc is not supported');
  const c = v.notes.get('@Drive/Contrat.docx');
  assert.strictEqual(c.kind, 'doc'); assert.strictEqual(c.docType, 'docx'); assert.strictEqual(c.textStatus, 'ok');
  assert.match(c.content, /Client \| ACME <SAS>/);
  assert.strictEqual(v.notes.get('@Drive/cassé.docx').textStatus, 'error');
  // online-only: not read, explained to the AI
  const cl = v.notes.get('@Drive/cloud-Contrat.docx');
  assert.strictEqual(cl.textStatus, 'cloud'); assert.strictEqual(cl.content, '');
  assert.match(v.docView(cl).note, /en ligne uniquement/);
  // search finds text inside documents (accents/typos too)
  assert.deepStrictEqual(v.search('pentest').map((r) => r.id), ['@Drive/Contrat.docx']);
  assert.ok(v.search('raspbery').some((r) => r.id === '@Drive/Budget.xlsx'), 'typo inside a spreadsheet');
  assert.ok(v.search('demo decembre').some((r) => r.id === '@Drive/Présentation.pptx'), 'speaker notes');
  assert.ok(v.search('montreal').some((r) => r.id === '@Drive/ansi.txt'));
  // the AI reads it, long documents in parts
  const dv = v.docView(c, {}, 40);
  assert.strictEqual(dv.content.length, 40); assert.match(dv.note, /offset=40/);
  assert.strictEqual(v.docView(c, { offset: 40 }, 100000).content, c.content.slice(40));
  // cached: a second vault does not re-extract
  const v2 = new Vault(root);
  v2.cloud = v.cloud;
  v2.scan();
  assert.strictEqual(v2.notes.get('@Drive/Budget.xlsx').textStatus, 'ok', 'from cache, synchronously');
  // ask to read the online-only file -> read
  v.readCloudFile('@Drive/cloud-Contrat.docx');
  await wait(v);
  assert.strictEqual(v.notes.get('@Drive/cloud-Contrat.docx').textStatus, 'ok');
  // documents are read-only; rename keeps the extension
  assert.throws(() => v.write('@Drive/Contrat.docx', 'x'), /application/);
  const r = v.rename('@Drive/Stock.ods', '@Drive/Inventaire');
  assert.strictEqual(r.id, '@Drive/Inventaire.ods');
  assert.ok(fs.existsSync(path.join(src, 'Inventaire.ods')));
  await wait(v);
  assert.strictEqual(v.notes.get('@Drive/Inventaire.ods').textStatus, 'ok');
  // "docs": false keeps a source's documents out
  fs.writeFileSync(path.join(root, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Drive', path: src, docs: false }] }));
  const v3 = new Vault(root); v3.cloud = v.cloud; v3.scan();
  assert.ok(![...v3.notes.values()].some((n) => n.kind === 'doc'));
  console.log('documents in the vault OK');
})().catch((e) => { console.error(e); process.exit(1); });
