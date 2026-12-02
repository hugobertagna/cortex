const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const { Semantic, chunkNote } = require(repo + '/lib/semantic');

const root = fs.mkdtempSync(path.join(scratch, 'sem-'));
const w = (rel, txt) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), txt); };
w('Projets/Serveur maison.md', '---\ntags: [homelab]\n---\n# Serveur maison\n\nRaspberry Pi avec Docker et Nextcloud, reverse proxy Caddy.\n\nSauvegardes chiffrées avec restic vers un NAS.');
w('Projets/Appli dépenses.md', '# Appli dépenses\n\nApplication mobile de suivi de dépenses. Apprendre Flutter.');
w('Perso/Tarte aux pommes.md', '# Tarte aux pommes\n\nRecette de mamie : pâte brisée, pommes, cannelle, 35 min à 180°.');
w('Travail/Entretien annuel.md', '# Entretien annuel\n\nObjectifs 2027 : demander une formation Kubernetes et une augmentation de salaire.');
w('Voyages/Japon.md', '# Japon\n\nKyoto, Osaka. Réserver le JR Pass et un ryokan.');
w('_templates/Note.md', '# {{title}}');

// chunking: long note split, offsets inside the text, frontmatter skipped
const long = { content: '---\na: b\n---\n' + Array.from({ length: 30 }, (_, i) => `Paragraphe ${i} ` + 'x'.repeat(200)).join('\n\n'), kind: 'md' };
const ch = chunkNote(long);
assert.ok(ch.length > 3 && ch.every(([s, e]) => s >= 12 && e <= long.content.length && e - s <= 1500), JSON.stringify(ch));

(async () => {
  const v = new Vault(root).scan();
  let events = 0;
  const sem = new Semantic(v, { cacheDir: require('./env').modelsDir, onChange: () => events++ });
  assert.strictEqual(sem.enabled, false);
  await assert.rejects(() => sem.search('x'), /désactivée/);
  const t = Date.now();
  await sem.enable();
  while (sem.state !== 'ready') { if (sem.state === 'error') throw new Error(sem.error); await new Promise((r) => setTimeout(r, 100)); }
  console.log('indexed', sem.status().indexed, 'notes in', Date.now() - t, 'ms; events', events);
  assert.strictEqual(sem.status().indexed, 5, 'templates are not indexed');
  const top = async (q) => (await sem.search(q, { limit: 3 }))[0];
  const cases = [
    ['où sont sauvegardés mes fichiers ?', 'Projets/Serveur maison'],
    ['un dessert', 'Perso/Tarte aux pommes'],
    ['gérer mon budget', 'Projets/Appli dépenses'],
    ["est-ce que j'ai déjà demandé à être payé plus ?", 'Travail/Entretien annuel'],
    ['vacances en Asie', 'Voyages/Japon'],
    ['self-hosting my files', 'Projets/Serveur maison'], // English question, French notes
    ['restic', 'Projets/Serveur maison'], // technical terms: lexical bonus
    ['kubernetes', 'Travail/Entretien annuel'],
    ['JR Pass', 'Voyages/Japon'],
  ];
  for (const [q, want] of cases) {
    const r = await top(q);
    console.log(q.padEnd(48), '->', r.id, r.score, '|', r.excerpt.slice(0, 50));
    assert.strictEqual(r.id, want, q);
  }
  // an ambiguous question: the right note is still among the first two
  assert.ok((await sem.search('comment je protège mes données ?', { limit: 2 })).some((r) => r.id === 'Projets/Serveur maison'));
  // folder filter
  assert.ok((await sem.search('dessert', { folder: 'Projets/' })).every((r) => r.id.startsWith('Projets/')));
  // the index is saved and reused (no re-embedding of unchanged notes)
  assert.ok(fs.existsSync(path.join(sem.indexDir, 'index.json')), 'index saved on this PC');
  assert.ok(!fs.existsSync(path.join(root, '_brain/semantic/index.json')), 'not in the (synced) vault');
  const sem2 = new Semantic(v, { cacheDir: require('./env').modelsDir });
  await sem2.start();
  assert.strictEqual(sem2.queue.size, 0, 'nothing to re-embed after a restart');
  while (sem2.state !== 'ready') await new Promise((r) => setTimeout(r, 50));
  // a changed note is re-indexed
  w('Voyages/Japon.md', '# Japon\n\nFinalement : séjour au ski dans les Alpes.');
  v._load(path.join(root, 'Voyages/Japon.md'));
  sem2.notesChanged(['Voyages/Japon']);
  while (sem2.state !== 'ready' || sem2.pumping) await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual((await sem2.search('sports d\'hiver en montagne', { limit: 1 }))[0].id, 'Voyages/Japon');
  console.log('semantic tests OK');
})().catch((e) => { console.error(e); process.exit(1); });
