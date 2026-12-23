// Facts about the user drawn from the documents of the volumes (lib/learn-docs.js): each volume only once the user
// said yes, every document once (and again when it changes), never a file online only.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');
const { DocLearner, NOTES } = require(repo + '/lib/learn-docs');

const words = (k) => Array.from({ length: k }, (_, i) => `mot${i}`).join(' ');
const now = Date.parse('2026-12-09T20:00:00Z');
const MNT = path.join(scratch, 'learn-mnt');

function setup() {
  const root = fs.mkdtempSync(path.join(scratch, 'learn-'));
  fs.writeFileSync(path.join(root, 'Journal.md'), '# Journal\n' + words(40));
  const v = new Vault(root).scan();
  const profile = new Profile(v);
  profile.create();
  v.mounts = [{ name: '@Docs', path: MNT, label: 'Mes documents' }, { name: '@Vide', path: path.join(scratch, 'learn-vide'), label: 'Vide' }];
  const doc = (name, o = {}) => {
    const n = { id: '@Docs/' + name, name, kind: 'pdf', source: MNT, mtime: now - 864e5, textStatus: 'ok', content: o.content ?? `Hugo Bertagna. ${name} ${words(30)}`, ...o };
    n.words = n.content.split(/\s+/).filter(Boolean).length;
    v.notes.set(n.id, n);
    return n;
  };
  const cv = doc('CV_Hugo.pdf', { mtime: now - 90 * 864e5 });
  const cours = doc('Cours réseau.pdf', { kind: 'doc', docType: 'docx' });
  const cloud = doc('Bail.pdf', { textStatus: 'cloud', content: '' });
  const pending = doc('Scan.pdf', { textStatus: 'pending', content: '' });
  const short = doc('Titre.docx', { kind: 'doc', content: 'Juste un titre' });
  return { v, profile, dir: fs.mkdtempSync(path.join(scratch, 'learndata-')), cv, cours, cloud, pending, short };
}

(async () => {
  const s = setup();
  let prompts = [];
  let fail = false;
  const complete = async ({ prompt }) => {
    prompts.push(prompt);
    if (fail) throw new Error('Connexion Claude requise');
    return JSON.stringify([
      { fact: 'Je suis en 4ICS au CPE Lyon', fiche: 'Études', section: 'Parcours', source: s.cv.id, confidence: 'sûr' },
      { fact: "Je m'intéresse aux réseaux", fiche: 'Études', section: 'Centres d’intérêt', source: s.cours.id, confidence: 'probable' },
    ].filter((f) => prompt.includes(f.source)));
  };
  const L = new DocLearner(s.v, s.profile, { dir: s.dir, complete, batchSize: 2, delayMs: 50, retryMs: 5000, now: () => now });

  // nothing read before a yes: every volume with documents is proposed, the profile itself is not a document
  const ov = Object.fromEntries(L.overview().map((x) => [x.name, x]));
  assert.deepStrictEqual(Object.keys(ov), [NOTES, '@Docs', '@Vide']);
  assert.deepStrictEqual({ ...ov['@Docs'] }, { name: '@Docs', label: 'Mes documents', on: null, elsewhere: false, docs: 5, read: 0, left: 2, cloud: 1, pending: 1, scan: 0, empty: 1, cloudBytes: 0 });
  assert.strictEqual(ov[NOTES].docs, 1, 'Journal.md, not the notes « Moi »');
  assert.deepStrictEqual(L.ask().map((x) => x.name), [NOTES, '@Docs'], 'an empty volume is not proposed');
  assert.strictEqual(L.status().on, false);
  assert.deepStrictEqual(await L.run(), { batches: 0, read: 0, written: 0, suggested: 0 });
  assert.strictEqual(prompts.length, 0, 'no volume on: nothing leaves the PC');
  assert.throws(() => L.setVolume('@Inconnu', true), /Dossier inconnu/);

  const view = L.overview;
  L.overview = () => view.call(L).map((x) => ({ ...x, empty: x.docs }));
  assert.deepStrictEqual(L.ask(), [], 'no document has any text: nothing to propose');
  L.overview = view;

  // « Pas celui-là »: never proposed again, never read
  L.setVolume(NOTES, false);
  assert.deepStrictEqual(L.ask().map((x) => x.name), ['@Docs']);
  // « Lire ce dossier »: a pass at once
  L.setVolume('@Docs', true);
  assert.ok(L.timer, 'a pass is planned');
  L.stop();
  const r = await L.run();
  assert.deepStrictEqual(r, { batches: 1, read: 2, written: 1, suggested: 1 });
  assert.strictEqual(prompts.length, 1);
  assert.ok(prompts[0].indexOf(s.cv.id) < prompts[0].indexOf(s.cours.id), 'a CV before a course');
  for (const n of [s.cloud, s.pending, s.short]) assert.ok(!prompts[0].includes(n.id), `${n.name} not sent`);
  assert.ok(!prompts[0].includes('Journal.md'), 'the folder refused is not read');
  assert.ok(!prompts[0].includes('----- id : Moi'), 'the profile is never a document');
  // a sure fact is written and undoable, the other proposed
  const j = s.profile.journal.find((e) => e.origin === 'document');
  assert.ok(j && /4ICS/.test(j.fact) && j.source === s.cv.id);
  assert.ok(s.profile.suggestions.some((x) => /réseaux/.test(x.fact) && /Cours réseau/.test(x.reason)));
  assert.deepStrictEqual(L.status().last, { read: 2, written: 1, suggested: 1, left: 0 });
  assert.deepStrictEqual(L.readDocs().docs.map((d) => d.name), ['Cours réseau.pdf', 'CV_Hugo.pdf'], 'newest first');
  assert.strictEqual(L.readDocs().docs[0].volume, 'Mes documents');
  // kept with this PC, outside the vault
  const st = JSON.parse(fs.readFileSync(path.join(s.dir, 'learn-docs.json'), 'utf8'));
  assert.deepStrictEqual(st.volumes, { [NOTES]: false, '@Docs': true });
  assert.strictEqual(st.seen[s.cv.id], s.cv.mtime);
  assert.ok(!fs.existsSync(path.join(s.v.root, 'learn-docs.json')));
  assert.strictEqual(new DocLearner(s.v, s.profile, { dir: s.dir, complete }).overview().find((x) => x.name === '@Docs').read, 2, 'kept after a restart');

  // nothing new: no pass, no question to Claude
  prompts = [];
  assert.strictEqual((await L.run()).batches, 0);
  assert.strictEqual(prompts.length, 0);

  // the watcher: a document of a volume off, or one already read, plans nothing
  L.changed(['Journal.md', s.cv.id]);
  assert.strictEqual(L.timer, null);
  // a scan whose text arrives, a document changed: read a moment later
  Object.assign(s.pending, { textStatus: 'ok', content: `Attestation de scolarité. ${words(20)}`, words: 22 });
  L.changed([s.pending.id]);
  assert.ok(L.timer, 'planned');
  await new Promise((ok) => setTimeout(ok, 150));
  assert.ok(prompts.some((p) => p.includes(s.pending.id)), 'read by the planned pass');
  assert.strictEqual(L.overview().find((x) => x.name === '@Docs').read, 3);
  Object.assign(s.cv, { mtime: now, content: 'Mis à jour. ' + s.cv.content });
  L.changed([s.cv.id]);
  assert.ok(L.timer, 'a changed document is read again');
  L.stop();

  // Claude unreachable: stopped at once, nothing marked read, no pass of its own before retryMs
  fail = true;
  prompts = [];
  await L.run();
  assert.match(L.status().error, /Connexion Claude requise/);
  assert.strictEqual(prompts.length, 1);
  assert.notStrictEqual(JSON.parse(fs.readFileSync(path.join(s.dir, 'learn-docs.json'), 'utf8')).seen[s.cv.id], now);
  L.schedule(50);
  assert.ok(L.timerAt >= now + 5000 - 1, 'waits for retryMs');
  L.stop();

  // the files online only: never downloaded before the user ticks it, then each asked of Windows once
  fail = false;
  L.error = null;
  const fetched = [];
  s.v.readCloudFile = (id) => { fetched.push(id); const n = s.v.notes.get(id); n.textStatus = 'pending'; return n; };
  Object.assign(s.cloud, { size: 3 * 1024 ** 2 });
  assert.strictEqual(L.overview().find((x) => x.name === '@Docs').cloudBytes, 3 * 1024 ** 2, 'its size, shown before');
  L.changed([s.cloud.id]);
  assert.deepStrictEqual(fetched, [], 'not ticked: not downloaded');
  L.stop();
  L.setCloud(true);
  assert.deepStrictEqual(fetched, [s.cloud.id], 'ticked: asked at once');
  assert.strictEqual(L.status().cloud, true);
  L.changed([s.cloud.id]);
  assert.strictEqual(fetched.length, 1, 'never twice');
  L.stop();
  // its text arrives (Windows downloaded it): read like the others
  Object.assign(s.cloud, { textStatus: 'ok', content: `Bail du studio de Hugo Bertagna à Lyon. ${words(20)}`, words: 28 });
  prompts = [];
  await L.run();
  assert.ok(prompts.some((p) => p.includes(s.cloud.id)), 'the downloaded file is read');
  // a volume off: its files online only are never downloaded
  const other = { id: 'Journal-cloud.md', name: 'Journal-cloud.md', kind: 'md', source: null, mtime: now, textStatus: 'cloud', content: '', size: 10 };
  s.v.notes.set(other.id, other);
  L.changed([other.id]);
  assert.ok(!fetched.includes(other.id), 'the notes folder is off');
  L.stop();

  // a scanned PDF of a volume read: its text recognized once the recognition is installed, then read
  const scan = { id: '@Docs/Carte grise.pdf', name: 'Carte grise.pdf', kind: 'pdf', source: MNT, mtime: now, textStatus: 'empty', content: '', words: 0, pages: [''] };
  s.v.notes.set(scan.id, scan);
  let installed = false;
  const recognized = [];
  const L3 = new DocLearner(s.v, s.profile, { dir: fs.mkdtempSync(path.join(scratch, 'learndata3-')), complete, ocr: { installed: () => installed, recognize: (id) => recognized.push(id) } });
  L3.state.volumes['@Docs'] = true;
  assert.strictEqual(L3.overview().find((x) => x.name === '@Docs').scan, 1);
  L3.changed([scan.id]);
  assert.deepStrictEqual(recognized, [], 'not installed: nothing asked');
  assert.strictEqual(L3.status().ocr, false);
  installed = true;
  L3.changed([scan.id]);
  L3.changed([scan.id]);
  assert.deepStrictEqual(recognized, [scan.id], 'asked once');
  L3.stop();
  s.v.notes.delete(scan.id);

  // a connected Google Drive: one more volume, its files' text fetched when read, a file shared by someone only proposed
  const drv = (id, name, mime, extra = {}) => ({ id, kind: 'drive', source: 'g1', name, title: name, mtime: now, content: 'Fichier Google Drive', drive: { fileId: id, mime, account: 'moi@gmail.com', shared: false, ...extra } });
  const dItems = [
    drv('Drive/moi/Bail · a1', 'Bail', 'application/vnd.google-apps.document'),
    drv('Drive/moi/Photo · a2', 'Photo', 'image/jpeg'),
    drv('Drive/moi/Vide · a3', 'Vide', 'application/pdf'),
    drv('Drive/moi/Planning · a4', 'Planning', 'application/vnd.google-apps.spreadsheet', { shared: true, sharedBy: 'Paul' }),
    drv('Drive/moi/Panne · a5', 'Panne', 'application/pdf'),
  ];
  for (const it of dItems) s.v.items.set(it.id, it);
  let driveDown = true;
  const dPrompts = [];
  const L4 = new DocLearner(s.v, s.profile, {
    dir: fs.mkdtempSync(path.join(scratch, 'learndata4-')),
    driveText: async (it) => {
      if (it.name === 'Panne' && driveDown) throw new Error('hors ligne');
      return it.name === 'Vide' ? 'page' : `${it.name} : ${words(30)} loyer 625 euros au nom de Mathéo`;
    },
    complete: async ({ prompt }) => { dPrompts.push(prompt); return JSON.stringify(['Drive/moi/Bail · a1', 'Drive/moi/Planning · a4'].filter((id) => prompt.includes(id)).map((id) => ({ fact: `Fait tiré de ${id}`, fiche: 'Logement', section: 'Drive', source: id, confidence: 'sûr' }))); },
  });
  assert.ok(L4.volumes().some((v) => v.name === 'drive:g1' && v.label === 'Google Drive (moi@gmail.com)'));
  assert.strictEqual(L4.overview().find((v) => v.name === 'drive:g1').docs, 4, 'a picture is not a document');
  L4.setVolume('drive:g1', true);
  L4.stop();
  const dr = await L4.run();
  const sent = dPrompts.join('\n');
  assert.ok(sent.includes('Bail : ') && sent.includes('(Fichier partagé par Paul)'), 'the text fetched, the sharer said');
  assert.ok(!sent.includes('Drive/moi/Vide'), 'no text: not sent');
  assert.strictEqual(L4.state.seen['Drive/moi/Vide · a3'], now, 'no text: read');
  assert.strictEqual(L4.state.seen['Drive/moi/Panne · a5'], undefined, 'unreachable: left for the next pass');
  assert.strictEqual(dr.written, 1, 'my own file: written');
  assert.strictEqual(dr.suggested, 1, 'a shared file: proposed');
  driveDown = false;
  await L4.run();
  assert.strictEqual(L4.state.seen['Drive/moi/Panne · a5'], now);
  // without the Drive read (no account connected), no such volume
  assert.ok(!new DocLearner(s.v, s.profile, { dir: fs.mkdtempSync(path.join(scratch, 'learndata5-')), complete }).volumes().some((v) => v.name.startsWith('drive:')));
  for (const it of dItems) s.v.items.delete(it.id);

  // the documents of code are never documents about the user: a git repository, test data, a README
  const repo = path.join(scratch, 'learn-repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
  const L2 = new DocLearner(s.v, s.profile, { dir: fs.mkdtempSync(path.join(scratch, 'learndata2-')), complete });
  const code = (id, file) => ({ id, name: id.split('/').pop(), kind: 'pdf', source: MNT, file, mtime: now, textStatus: 'ok', content: words(40), words: 40 });
  assert.strictEqual(L2._isDoc(code('@Docs/projet/docs/guide.pdf', path.join(repo, 'docs', 'guide.pdf'))), false, 'in a git repository');
  assert.strictEqual(L2._isDoc(code('@Docs/app/vendor/lib/manual.pdf', null)), false, 'vendor');
  assert.strictEqual(L2._isDoc(code('@Docs/app/test/fixtures/x.pdf', null)), false, 'fixtures');
  assert.strictEqual(L2._isDoc(code('@Docs/README.md', null)), false, 'a README');
  assert.strictEqual(L2._isDoc(code('@Docs/Papiers/Attestation.pdf', path.join(scratch, 'learn-mnt', 'Papiers', 'Attestation.pdf'))), true, 'a paper of the user');

  // off again: never read, even changed
  L.setVolume('@Docs', false);
  L.stop();
  fail = false;
  prompts = [];
  assert.strictEqual((await L.run()).batches, 0);
  assert.strictEqual(L.status().on, false);

  console.log('learn docs: OK');
})().catch((e) => { console.error(e); process.exit(1); });
