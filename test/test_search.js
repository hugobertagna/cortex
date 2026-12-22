const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { Vault } = require(require('./env').args[0] + '/lib/vault');
const { parseQuery } = require(require('./env').args[0] + '/lib/search');

let assistant;
const root = fs.mkdtempSync(path.join(require('./env').args[1], 'sv-'));
const w = (rel, txt) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), txt); };
w('Projets/Serveur maison.md', '---\ntags: [homelab, linux]\n---\n# Serveur maison\nJ\'ai installé un Raspberry Pi avec Docker et Nextcloud. Le reverse proxy est Caddy.\nSauvegardes chiffrées.');
w('Projets/Appli mobile.md', '# Appli mobile\nApprendre Flutter. Hébergement de l\'API sur le serveur maison. #idee');
w('Cours/Réseau/TP 3.md', '# TP 3\nConfiguration réseau Docker bridge. #cours/reseau');
w('Journal/2026-11-30.md', 'Réunion : élevé le niveau de sécurité.');
const v = new Vault(root).scan();
const ids = (q, o) => v.search(q, o).map((r) => r.id);

assert.deepStrictEqual(parseQuery('"reverse proxy" -flutter #homelab dossier:projets type:pdf apres:2026-01-01').phrases, ['reverse proxy']);
// accents and case
assert.deepStrictEqual(ids('eleve'), ['Journal/2026-11-30']);
assert.deepStrictEqual(ids('RESEAU').sort(), ['Cours/Réseau/TP 3']);
assert.ok(ids('chiffrees').includes('Projets/Serveur maison'));
// typos
assert.ok(ids('dokcer').includes('Projets/Serveur maison'), 'dokcer -> docker');
assert.ok(ids('nextclod').includes('Projets/Serveur maison'), 'nextclod -> nextcloud');
assert.deepStrictEqual(ids('zzzzzz'), []);
// phrase and exclusion
assert.deepStrictEqual(ids('"reverse proxy"'), ['Projets/Serveur maison']);
assert.deepStrictEqual(ids('"proxy reverse"'), []);
assert.deepStrictEqual(ids('docker -bridge'), ['Projets/Serveur maison']);
// tags (with hierarchy) and exclusion of tags
assert.deepStrictEqual(ids('#cours'), ['Cours/Réseau/TP 3']);
assert.deepStrictEqual(ids('docker -#cours'), ['Projets/Serveur maison']);
assert.deepStrictEqual(ids('tag:homelab'), ['Projets/Serveur maison']);
// folders, title, type, dates
assert.deepStrictEqual(ids('docker dossier:cours'), ['Cours/Réseau/TP 3']);
assert.deepStrictEqual(ids('dossier:reseau'), ['Cours/Réseau/TP 3']);
assert.deepStrictEqual(ids('titre:appli'), ['Projets/Appli mobile']);
assert.deepStrictEqual(ids('docker type:pdf'), []);
assert.strictEqual(ids('docker avant:2000-01-01').length, 0);
assert.strictEqual(ids('docker apres:2000-01-01').length, 2);
// ranking: title hit first
assert.strictEqual(ids('serveur')[0], 'Projets/Serveur maison');
// old option still works (AI tool, MCP)
assert.deepStrictEqual(ids('docker', { folder: 'Cours/' }), ['Cours/Réseau/TP 3']);
// snippets: original text with accents, highlight ranges point at the right words
const r = v.search('chiffrees caddy', { withHits: true })[0];
for (const h of r.hits) for (const [a, b] of h.ranges) assert.ok(/^(chiffrées|caddy)$/i.test(h.text.slice(a, b)), h.text.slice(a, b));
assert.ok(r.snippets.join(' ').includes('Caddy') && r.snippets.join(' ').includes('chiffrées'));
// URL-like tokens are text, not operators
assert.doesNotThrow(() => v.search('https://example.com'));
// regression: text that arrives later on the same note (PDF / document extraction) is searchable
const late = v.notes.get('Projets/Appli mobile');
assert.deepStrictEqual(ids('kangourou'), []); // caches the note's index
late.content += ' kangourou'; v._ver++;
assert.deepStrictEqual(ids('kangourou'), ['Projets/Appli mobile']);
// ---------- mails: an identical subject first, a recent one before an old one, and the notes keep their order ----------
{
  const { mailItem, eventItem } = require(require('./env').args[0] + '/lib/items');
  const { search } = require(require('./env').args[0] + '/lib/search');
  const now = Date.now() + 1000; // after the files written here
  const DAY = 864e5;
  const box = fs.mkdtempSync(path.join(require('./env').args[1], 'sm-'));
  const note = (rel, txt) => { fs.mkdirSync(path.dirname(path.join(box, rel)), { recursive: true }); fs.writeFileSync(path.join(box, rel), txt); };
  note('Cours/Physique.md', '# Physique\nUn test de flamme, puis un autre test et un dernier test.');
  note('Projets/Plan de test.md', '# Plan de test\nChaque test est décrit ici.');
  note('Projets/Recette.md', '# Recette\ntest '.repeat(6));
  note('Factures.md', '# Factures\nOù ranger une facture.');
  const b = new Vault(box).scan();
  const notesOnly = (q) => search(b, q, { limit: 500, now }).map((r) => r.id).filter((id) => !/^(Mail|Agenda)\//.test(id));
  const before = ['test', 'facture', 'test flamme', '"plan de test"'].map(notesOnly);
  assert.deepStrictEqual(before[0], ['Projets/Plan de test', 'Projets/Recette', 'Cours/Physique'], 'the order of the notes');
  let uid = 0;
  const mail = (subject, text, days) => { const m = mailItem({ uid: ++uid, date: now - days * DAY, subject, text, from: { address: 'x@y.fr' } }, { id: 'a', label: 'Moi' }); b.items.set(m.id, m); return m.id; };
  const event = (summary, days) => { const e = eventItem({ uid: 'e' + ++uid, start: now + days * DAY, summary }, { id: 'c', label: 'Cours' }); b.items.set(e.id, e); return e.id; };
  for (let i = 0; i < 60; i++) mail(`Offre ${i} : le latest contest`, 'Testez nos tests. '.repeat(15), 30 + i);
  const wanted = mail('test', 'test', 0);
  const reply = mail('Re: Test', 'bien reçu', 1);
  b._ver++;
  const find = (q, o) => search(b, q, { limit: 40, now, ...o }).map((r) => r.id);

  assert.strictEqual(find('test')[0], wanted, 'the subject typed, received tonight');
  assert.strictEqual(find('type:mail test')[0], wanted);
  assert.strictEqual(find('TEST')[1], reply, '« Re: » does not count');
  assert.strictEqual(find('test')[2], 'Projets/Plan de test', 'then the notes');
  // the notes among themselves: exactly the order they had without any mail
  assert.deepStrictEqual(['test', 'facture', 'test flamme', '"plan de test"'].map(notesOnly), before);
  // close relevance: the recent mail, even when the old one repeats the word
  const old = mail('Votre facture d\'électricité', 'facture '.repeat(20), 400);
  const recent = mail('Votre facture de décembre', 'Voici la facture.', 2);
  b._ver++;
  assert.deepStrictEqual(find('facture type:mail'), [recent, old]);
  // but a much better old mail stays before a recent one that only mentions the word
  const said = mail('Bonjour', 'une facture', 0);
  b._ver++;
  assert.deepStrictEqual(find('facture type:mail'), [recent, old, said]);
  // a note named as typed is still first, before mails of the same subject
  mail('factures', 'factures', 0);
  b._ver++;
  assert.strictEqual(find('factures')[0], 'Factures');
  // a timetable or a monthly mail repeats the same title: it does not push the notes out of the results
  for (let i = 1; i <= 50; i++) { event('Physique', i); mail('Physique', 'physique', i); }
  note('Cours/Chapitre 1 de physique.md', '# Chapitre 1 de physique\nLa physique.');
  b.scan(); b._ver++;
  const ph = find('physique');
  assert.strictEqual(ph[0], 'Cours/Physique');
  assert.ok(ph.indexOf('Cours/Chapitre 1 de physique') > 0 && ph.indexOf('Cours/Chapitre 1 de physique') < 12, String(ph.indexOf('Cours/Chapitre 1 de physique')));

  // the assistant searches the same way (both engines: lib/ai.js here, mcp.js calls the same vault.search)
  assistant = require(require('./env').args[0] + '/lib/ai').runTool(b, 'search_notes', { query: 'test' }).then((r) => {
    const got = (Array.isArray(r) ? r : JSON.parse(r)).map((x) => x.id);
    assert.deepStrictEqual(got, search(b, 'test', { limit: 15 }).map((x) => x.id));
    assert.ok(got.slice(0, 2).includes(wanted) && got[2] === 'Projets/Plan de test', got.slice(0, 3).join(' | '));
  });

  // ---------- only the mails, by date ----------
  assert.ok(find('test', { type: 'mail' }).every((id) => id.startsWith('Mail/')));
  assert.ok(find('test type:note', { type: 'mail' }).every((id) => !id.startsWith('Mail/')), 'what is typed wins over the filter');
  const dates = (r) => r.map((x) => x.mtime);
  const byDate = search(b, 'facture', { type: 'mail', sort: 'date', withHits: true, now });
  assert.deepStrictEqual(dates(byDate), dates(byDate).sort((x, y) => y - x));
  assert.deepStrictEqual(find('facture type:mail tri:date'), byDate.map((r) => r.id), 'the same, typed (the assistant)');
  assert.strictEqual(find('', { type: 'mail', sort: 'date' })[0].startsWith('Mail/'), true, 'nothing typed: the last mails');
  // an event to come is not « the most recent »: after what is past, the nearest first
  const all = search(b, 'physique', { sort: 'date', limit: 500, withHits: true, now });
  assert.ok(all[0].mtime <= now);
  const ahead = all.filter((r) => r.mtime > now).map((r) => r.mtime);
  assert.ok(ahead.length === 50 && ahead.every((t, i) => !i || t >= ahead[i - 1]));
}
assistant.then(() => console.log('search tests OK')).catch((e) => { console.error(e); process.exit(1); });
