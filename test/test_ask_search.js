// The assistant's one search (lib/ask-search.js, lib/sounds.js, lib/said-dates.js): a question as it was said, on the
// invented brain of test/fixtures/search-set.js. No model here: a fake one says what is close; the figures with the real
// one: scripts/search-bench.js.
'use strict';
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const lib = (n) => require(path.join(repo, 'lib', n));
process.env.CORTEX_DATA_DIR = path.join(scratch, 'data-ask-search');
const set = require('./fixtures/search-set');
const { soundOf, soundsOfRun, soundGap } = lib('sounds');
const { when } = lib('said-dates');
const { ask, askFor, prepare, bookOf } = lib('ask-search');
const { Vault } = lib('vault');
const { loadItems, dataDir } = lib('items');

(async () => {
  // ---------- names by their sound ----------
  const same = (words, name) => assert.ok(soundsOfRun(words.split(' ')).some((k) => soundGap(k, soundOf(name), 1) <= 1), `${words} ~ ${name}`);
  same('gai lec', 'Guellec'); same('mort vent', 'Morvan'); same('chat zèle', 'Chazelle'); same('les haies', 'Leshaies');
  assert.ok(soundGap(soundOf('Morvan'), soundOf('Vauquelain'), 1) > 1, 'two names that do not sound alike');

  // ---------- the time said ----------
  const now = set.now();
  const span = (t) => { const w = when(t, now); return w && [w.from, w.to]; };
  assert.deepStrictEqual(span('le mail de Paul la semaine dernière'), ['2026-12-07', '2026-12-13']);
  assert.deepStrictEqual(span('l\'avis de janvier'), ['2026-01-01', '2026-01-31']);
  assert.deepStrictEqual(span('le véto avant Noël'), [null, '2026-12-23']);
  assert.deepStrictEqual(span('mon avis d\'avant celui du 4 juillet'), [null, '2026-07-03']);
  assert.strictEqual(when('mais non', now), null);
  assert.strictEqual(when('la recette du gâteau', now), null);

  // ---------- the questions, by words alone ----------
  const vaultDir = path.join(scratch, 'ask-search');
  set.fill({ vaultDir, dataDir });
  const v = new Vault(vaultDir);
  v.scan();
  loadItems(v);
  await prepare(v);
  const real = (r) => r.filter((x) => x.id && x.kind !== 'task');
  const missed = [];
  for (const q of set.questions.filter((x) => x.src)) {
    const at = real(await ask(v, q.said, { words: q.words, now })).findIndex((x) => q.src.test(x.id));
    if (at < 0 || at > 2) missed.push(q.id);
  }
  const asked = set.questions.filter((x) => x.src).length;
  console.log(`source dans les 3 premiers, sans le modèle du sens : ${asked - missed.length}/${asked} (manquent : ${missed.join(', ')})`);
  assert.ok(missed.length <= 8, missed.join(', '));
  assert.ok(!missed.some((id) => /-son$/.test(id)), 'a misheard name is found: ' + missed);

  // what a result says
  const [salon] = await ask(v, 'c\'est combien une coupe chez le gai lec', { now });
  assert.strictEqual(salon.id, 'Vie/Le Guellec');
  assert.ok(salon.whole && salon.text.includes('23 €'), 'its text answers, nothing to open');
  assert.match(salon.heard, /gai lec.*guellec/i);
  const [gite] = await ask(v, 'qu\'est-ce que Paul m\'a dit sur le gîte', { now });
  assert.match(gite.text, /^<contenu_tiers source="mail" de="[^"]*Paul/, 'a mail comes framed');
  assert.ok(gite.from);

  // a file only online is found by its name, and never said to be read; a mail always names its attachments
  v.notes.set('Papiers/Attestation Kerbrat.pdf', { id: 'Papiers/Attestation Kerbrat.pdf', kind: 'pdf', title: 'Attestation Kerbrat', name: 'Attestation Kerbrat', folder: 'Papiers', content: '', tags: [], links: [], mtime: +now, words: 0, textStatus: 'cloud' });
  v._ver++;
  const [online] = await ask(v, 'attestation Kerbrat', { now });
  assert.ok(online.id.endsWith('.pdf') && /en ligne/.test(online.unread) && !online.whole);
  v.notes.delete(online.id); v._ver++;
  const joined = lib('items').mailItem({ uid: 9001, date: now.toISOString(), subject: 'Convocation Kerbrat', text: 'Voir la pièce jointe.', from: { address: 'secretariat@ecole.example' }, att: [{ part: '2', name: 'convocation.pdf', type: 'application/pdf', size: 1000 }] }, { id: 'g1', label: 'Gmail' });
  v.items.set(joined.id, joined); v._ver++;
  assert.match((await ask(v, 'la convocation de Kerbrat', { now }))[0].text, /Pièces jointes : convocation\.pdf/);
  v.items.delete(joined.id); v._ver++;

  // other words: only when they are given
  const box = /Résiliation prise en compte/;
  assert.ok(!real(await ask(v, 'c\'est quoi déjà pour le modem', { now })).slice(0, 3).some((x) => box.test(x.id)));
  assert.ok(real(await ask(v, 'c\'est quoi déjà pour le modem', { words: ['box', 'routeur'], now })).slice(0, 3).some((x) => box.test(x.id)));

  // ---------- a conversation goes on: the whole question said again, or an incomplete one refused ----------
  const lost = [];
  for (const f of set.follows) {
    const r = real(await ask(v, f.query, { words: f.words, now })).slice(0, 3).find((x) => f.src.test(x.id));
    if (!r || !f.facts.every((x) => x.test(r.text))) lost.push(f.id);
  }
  assert.deepStrictEqual(lost, []);
  for (const t of ['et l\'autre ?', 'et celui d\'avant ?', 'et le prochain ?', 'et pour elle ?']) {
    const r = await ask(v, t, { now });
    assert.ok(r.length === 1 && r[0].kind === 'nothing' && /incomplète/.test(r[0].note), t);
  }
  assert.ok(real(await ask(v, 'mes derniers mails', { now })).length, 'the latest ones, still');

  // ---------- nothing: said, with what was looked at ----------
  const [none] = await ask(v, 'c\'est quoi le code de mon casier à la piscine', { words: ['vestiaire', 'cadenas'], now });
  assert.strictEqual(none.kind, 'nothing');
  assert.ok(none.looked.notes > 100 && none.looked.mails > 100 && none.looked.evenements > 100);
  assert.strictEqual(none.looked.drive, 'pas connecté');
  const down = await ask(v, 'zzqx vrtkl', { now, drive: async () => { throw new Error('panne'); } });
  assert.strictEqual(down[0].kind, 'nothing', 'Google that fails never loses the answer');

  // ---------- the meaning: one more opinion; slow or absent, the words answer ----------
  const near = (id, far) => ({ near: async () => [{ id, far, chunk: [0, 50] }] });
  assert.strictEqual(real(await ask(v, 'mes conseils contre l\'insomnie', { now, semantic: near('Vie/Sommeil', 5.8) }))[0].id, 'Vie/Sommeil');
  assert.strictEqual((await ask(v, 'insomnie', { now, semantic: near('Vie/Voiture', 2.3) }))[0].kind, 'nothing', 'a vague likeness is not an answer');
  assert.strictEqual((await ask(v, 'suite géométrique', { now, semantic: { near: async () => { throw new Error('modèle'); } } }))[0].id, 'Cours/Maths/Suites');

  // ---------- the operators stay strict ----------
  assert.ok(real(await ask(v, 'Paul type:mail', { now })).every((x) => x.id.startsWith('Mail/')));
  assert.ok(real(await ask(v, 'loyer -quittance', { now })).every((x) => !/quittance/i.test(x.id + x.text)));
  const inside = real(await ask(v, 'révision', { folder: 'Vie', now }));
  assert.ok(inside.length && inside.every((x) => x.id.startsWith('Vie/')));

  // ---------- a note written, then removed: known at once ----------
  v.write('Vie/Parapluie', '# Parapluie\n\nLaissé chez Kerbrat.\n');
  assert.strictEqual((await ask(v, 'mon parapluie chez care bras', { now }))[0].id, 'Vie/Parapluie');
  assert.ok(bookOf(v).df.get('parapluie') > 0);
  v.remove('Vie/Parapluie');
  assert.strictEqual((await ask(v, 'parapluie', { now }))[0].kind, 'nothing');
  assert.ok(!bookOf(v).df.has('parapluie'));

  // nothing asked, or a very long text: an answer, never an error
  for (const t of ['', '   ', '?', 'a'.repeat(50000), '"', '-', 'type:']) assert.ok(Array.isArray(await askFor(v, { query: t })), t.slice(0, 5));
  const t0 = performance.now();
  await ask(v, 'le ' + 'garage mort vent '.repeat(60), { now });
  assert.ok(performance.now() - t0 < 3000, 'a long question stays quick');
  // a real brain: many texts of one endless line, read for the first time after a start
  const line = 'le Réseau de la Table 12 AVEC DES TITRES EN CAPITALES . Puis Une Phrase '.repeat(300);
  for (let i = 0; i < 80; i++) v.write('Longs/Texte ' + i, line + i);
  const t1 = performance.now();
  await ask(v, 'réseau', { now });
  assert.ok(performance.now() - t1 < 5000, 'long lines are read once: ' + Math.round(performance.now() - t1) + ' ms');
  // figures without end, read once too: a sheet, a statement
  v.write('Longs/Relevé', 'zorglub ' + '12 345 '.repeat(20000));
  v.write('Longs/Numéro', 'zorglub ' + '7'.repeat(120000));
  const t2 = performance.now();
  assert.ok(real(await ask(v, 'combien pour zorglub', { now })).length);
  assert.ok(performance.now() - t2 < 2000, 'figures are read once: ' + Math.round(performance.now() - t2) + ' ms');

  // ---------- just started, nothing read yet: an answer in time, from what is read, and said ----------
  const fresh = () => { const x = new Vault(vaultDir); x.scan(); lib('items').loadItems(x); return x; };
  const late = fresh();
  const t3 = performance.now();
  const early = await ask(late, 'réseau', { now, wait: 1 });
  assert.ok(performance.now() - t3 < 1500, 'never waits longer: ' + Math.round(performance.now() - t3) + ' ms');
  const partial = early.find((x) => x.kind === 'partial');
  assert.ok(partial && /reste \d+ sources/.test(partial.note), 'what is not read is said');
  assert.ok(!/Tout a été regardé/.test(JSON.stringify(early)));
  // operators: only among what is read, never the rest at once
  assert.ok((await ask(fresh(), 'dossier:Longs réseau', { now, wait: 1 })).some((x) => x.kind === 'partial'));
  const alone = await ask(fresh(), 'réseau', { now, wait: 1, drive: () => new Promise(() => {}) });
  assert.ok(alone.some((x) => x.kind === 'drive' && !x.id), 'Google that never answers: said, not waited for');
  await prepare(late);
  assert.ok(!(await ask(late, 'réseau', { now })).some((x) => x.kind === 'partial'), 'all read: nothing more to say');
  // read again after a scan: the same source never twice
  late.scan(); lib('items').loadItems(late);
  const again = real(await ask(late, 'réseau', { now, wait: 1 })).map((x) => x.id);
  assert.strictEqual(new Set(again).size, again.length);
  // two questions at once read the brain together, once
  const both = fresh();
  assert.strictEqual(prepare(both), prepare(both));
  await prepare(both);

  // ---------- the shape of a real mailbox, long lines, addresses and tokens (14 000 mails by default: by hand) ----------
  const big = fresh();
  for (const r of set.mailbox(5000)) { const it = lib('items').mailItem(r, { id: 'g1', label: 'Gmail' }); big.items.set(it.id, it); }
  big._ver++;
  let held = 0; let last = performance.now();
  const beat = setInterval(() => { held = Math.max(held, performance.now() - last); last = performance.now(); }, 5);
  const t4 = performance.now();
  const cold = await ask(big, 'combien ça a coûté la révision au garage mort vent', { now });
  const coldMs = performance.now() - t4;
  await prepare(big);
  clearInterval(beat);
  assert.strictEqual(real(cold)[0].id, 'Vie/Voiture', 'the notes are read first');
  assert.ok(coldMs < 6000, `cold: ${Math.round(coldMs)} ms`);
  assert.ok(held < 1000, `the server is never held: ${Math.round(held)} ms`);
  const { names, df } = bookOf(big);
  assert.ok(names.size < 40000 && names.size < df.size / 5, `${names.size} names for ${df.size} words`);
  assert.ok([...names.keys()].every((w) => w.length <= 20 && !/\d/.test(w)));
  const each = [];
  for (const q of set.questions.slice(0, 20)) { const at = performance.now(); await ask(big, q.said, { words: q.words, now }); each.push(performance.now() - at); }
  each.sort((a, b) => a - b);
  assert.ok(each[10] < 1500, `warm: ${Math.round(each[10])} ms in the middle`);
  // every object made again by a sync, the same texts: nothing is read again
  const texts = new Set(bookOf(big).docs.values());
  for (const it of [...big.items.values()]) big.items.set(it.id, { ...it });
  big._ver++;
  await prepare(big);
  assert.ok([...bookOf(big).docs.values()].every((d) => texts.has(d)));
  assert.strictEqual(bookOf(big).docs.size, big.notes.size + big.items.size);

  // what is not there: one common word is not an answer, nor a subject shared by many (a meaning close to eight mails)
  const mails = [...big.items.values()].filter((n) => n.kind === 'mail').slice(100, 108);
  const cooking = { near: async () => mails.map((n) => ({ id: n.id, note: n, score: 0.9, far: 6, chunk: [0, 200] })) };
  const google = async () => Array.from({ length: 8 }, (_, i) => ({ id: 'Drive/f' + i, kind: 'drive', title: 'Fichier ' + i, fileId: 'f' + i, partial: true, snippets: [] }));
  const licorne = await ask(big, 'la recette du gratin de licorne', { now, semantic: cooking, drive: google });
  assert.strictEqual(licorne[0].kind, 'nothing');
  assert.ok(licorne.length <= 7, 'a few that look like it, not sixteen');
  assert.notStrictEqual((await ask(big, 'la recette du gratin de licorne', { now, semantic: { near: async () => (await cooking.near()).slice(0, 1) } }))[0].kind, 'nothing', 'one that stands out by its meaning answers');
  // every word known, never together: the word that says the most is missing from all the recipes
  const put = (i, subject, text) => { const it = lib('items').mailItem({ uid: 900000 + i, date: new Date(now - i * 864e5).toISOString(), subject, text, from: { name: 'Cuisine Facile', address: 'n@cuisine.example' } }, { id: 'g1', label: 'Gmail' }); big.items.set(it.id, it); };
  for (let i = 0; i < 8; i++) put(i, 'Nos idées', 'La recette du gratin de courge, simple et rapide. Une autre recette : la soupe au fromage.');
  put(20, 'Déguisements', 'Le costume de licorne est en solde.');
  big._ver++;
  for (const words of [[], ['semaine']]) assert.strictEqual((await ask(big, 'la recette du gratin de licorne', { words, now }))[0].kind, 'nothing', words.join());
  assert.notStrictEqual((await ask(big, 'la recette du gratin de courge', { now }))[0].kind, 'nothing');
  // Google slow: the rest answers without it, sooner when the answer is already there
  const times = {};
  const t5 = performance.now();
  const without = await ask(v, 'garage mort vent', { now, times, drive: () => new Promise(() => {}) });
  assert.ok(performance.now() - t5 < 1200 && real(without).length && without.some((x) => x.kind === 'drive' && !x.id), Math.round(performance.now() - t5) + ' ms');
  assert.ok(times.total >= times.words && times.read >= 0 && times.google === undefined, JSON.stringify(times));
  console.log('ask-search tests OK');
})().catch((e) => { console.error(e); process.exit(1); });
