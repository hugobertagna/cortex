// Ce que Cortex a entendu (lib/heard.js) : un nom connu écrit autrement reprend son orthographe, et seulement lui. Un nom
// voisin, un mot courant, deux noms qui se prononcent pareil : rien ne bouge. Puis les deux routes, contre une fausse oreille.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { fix, sound, knownNames } = require(repo + '/lib/heard.js');

const NAMES = ['Claire Perrin', 'Catherine Valmont', 'Yanis Delaunay', 'Clémence Rousselot', 'Paul Lefebvre', 'Philippe Campagna', 'Compta', 'Hélioz', 'SVT'];
const said = (text, names = NAMES) => fix(text, names).text;

// ---------- le même son, écrit autrement ----------
for (const [a, b] of [['Perin', 'Perrin'], ['Katerine', 'Catherine'], ['Filippe', 'Philippe'], ['Delaunet', 'Delaunay'], ['Rousselo', 'Rousselot'], ['Lefèvre', 'Lefebvre'], ['Yannis', 'Yanis']]) assert.strictEqual(sound(a), sound(b), `${a} = ${b}`);
for (const [a, b] of [['Marine', 'Martine'], ['Simon', 'Simone'], ['Martin', 'Martine'], ['Perrin', 'Perret'], ['Paul', 'Pauline'], ['Julien', 'Julie']]) assert.notStrictEqual(sound(a), sound(b), `${a} ≠ ${b}`);

// ---------- corrigé, et dit ----------
assert.deepStrictEqual(fix('Écris à madame Perin que je serai en retard.', NAMES), { text: 'Écris à madame Perrin que je serai en retard.', fixes: [{ from: 'Perin', to: 'Perrin' }] });
assert.strictEqual(said('Demande à Katerine si elle vient, et à Clémence Rousselo.'), 'Demande à Catherine si elle vient, et à Clémence Rousselot.');
assert.strictEqual(said('Appelle Cam Pagna demain.'), 'Appelle Campagna demain.', 'un nom coupé en deux');
assert.strictEqual(said('Un mail de monsieur campania'), 'Un mail de monsieur Campagna', 'après « monsieur », même sans majuscule');

// ---------- rien d'inventé ----------
const same = (text, names) => assert.deepStrictEqual(fix(text, names || NAMES), { text, fixes: [] }, text);
same('Écris à Mme Perrin.'); // déjà bien écrit
same('J\'ai vu Marine et Pauline à Perros.', ['Martine Durand', 'Paul Ricard']);
same('Demande à Danielle.', ['Daniel Morin']); // même son, deux personnes
same('Écris à Michèle.', ['Michel Morin']);
same('Appelle Perin.', ['Claire Perrin', 'Luc Périn']); // deux connus se prononcent pareil : on ne choisit pas
same('Je fais mes comptas et le perin du jardin.'); // un mot sans majuscule n'est pas un nom
same('Perin arrive demain.'); // le premier mot a toujours sa majuscule : elle ne prouve rien
// un montant, une heure, un jour, un oui ou un non ne changent jamais, même devant un nom de même son
same('Ajoute à madame vingt euros, Samedi à Douze heures. Il dit Oui, elle dit Annule.', ['Marc Vint', 'Paul Samedy', 'Luc Douse', 'Jo Annul', 'Zoé Vingtt']);
// chaque mot gardé, face à un contact ou un dossier qui se prononce pareil : dit au milieu d'une phrase, ou après « madame »
{
  const { KEEP } = require(repo + '/lib/heard.js');
  const { readAssent, refuses } = require(repo + '/lib/assent.js');
  const Cap = (w) => w[0].toUpperCase() + w.slice(1);
  const alike = (w) => [w, w.replace(/i/g, 'y'), w.replace(/an/, 'en'), w.replace(/en/, 'an'), w.replace(/([ldnrt])(?=[aeiou])/, '$1$1'), w.replace(/c(?=[aou])/, 'k'), w + 't', w + 's', w.replace(/e$/, ''), w + 'e'].filter((x, i, l) => l.indexOf(x) === i && sound(x) === sound(w)).map(Cap);
  let risky = 0;
  for (const w of KEEP) for (const name of alike(w)) {
    for (const said of [w, w + 's', w + 'r', w + 'z']) for (const t of [`Mets ça ${Cap(said)} soir`, `Dis à madame ${said}, merci`, `Mets ça Cam ${Cap(said)}`]) same(t, [`Luc ${name}`]);
    if (sound(name).length >= 4 && name !== Cap(w)) risky++;
  }
  assert.ok(risky > 30, `l'essai a de vrais noms proches : ${risky}`);
  const near = ['Vendredi', 'Vendredy', 'Mars', 'Marse', 'Nom', 'Nomm', 'Juin', 'Juins', 'Jo Valyde', 'Léa Valide', 'Ana Confyrme', 'Tim Douzze', 'Eva Vingtt', 'Max Trante', 'Ida Oui', 'Noé Non', 'Lou Annulle', 'Guy Samedy', 'Zoé Mydi'];
  for (const t of ['Je Valide.', 'je valide', 'Ok Je Valide', 'Oui', 'Ajoute-la', 'Les Deux']) { same(t, near); assert.ok(readAssent(fix(t, near).text), t); }
  for (const t of ['Non', 'Non, Attends', 'Annule', 'Pas encore']) { same(t, near); assert.ok(refuses(fix(t, near).text), t); }
  for (const t of ['Ajoute Trente euros de resto Vendredi', 'Ajoute 15,50 € de resto Samedi à Midi', 'Dentiste le Douze Juin à Vingt heures', 'Le Trois Mars à 15h30', 'Tous les Vendredis de Mars']) same(t, near);
  assert.deepStrictEqual(fix('Le Trois Mars avec Katerine', ['Catherine Mars']).fixes, [{ from: 'Katerine', to: 'Catherine' }], 'le nom, lui, est corrigé');
}
same('');
assert.strictEqual(fix(null, null).text, '');
{ // une seule passe sur un long texte, borné
  const t = Date.now();
  const r = fix('Ah Perin ! '.repeat(5000), NAMES);
  assert.ok(r.text.length < 4100 && r.fixes.length <= 5 && Date.now() - t < 500);
}

// ---------- les noms connus : ceux à qui l'utilisateur a écrit, jamais un inconnu qui lui écrit ----------
const mail = (from, fromAddress, addresses, labels = []) => ({ kind: 'mail', mail: { from, fromAddress, addresses, labels, date: '2026-12-01' } });
const vault = {
  notes: new Map([['Compta/a', { id: 'Compta/a' }], ['_brain/x', { id: '_brain/x' }], ['Seule', { id: 'Seule' }]]),
  items: new Map([
    ['1', mail('Moi <moi@exemple.fr>', 'moi@exemple.fr', ['claire@exemple.fr'])],
    ['2', mail('Claire Perrin <claire@exemple.fr>', 'claire@exemple.fr', ['moi@exemple.fr'])],
    ['3', mail('Luc Piège <piege@ailleurs.fr>', 'piege@ailleurs.fr', ['moi@exemple.fr'])],
  ]),
};
const known = knownNames(vault, [{ user: 'moi@exemple.fr' }]);
assert.ok(known.includes('Claire Perrin'), 'à qui il a écrit');
assert.ok(!known.some((n) => /Piège/.test(n)), 'un inconnu ne plante pas son nom');
assert.ok(known.includes('Compta') && !known.includes('_brain') && !known.includes('Seule'));

(async () => {
  // ---------- les routes ----------
  const base = fs.mkdtempSync(path.join(scratch, 'heard-'));
  const dir = path.join(base, 'notes');
  fs.mkdirSync(path.join(dir, 'Campagna'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Campagna', 'Famille.md'), 'Bonjour');
  process.env.CORTEX_DATA_DIR = path.join(base, 'data');
  let heard = 'Range ça chez Campania.';
  const ears = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(req.url === '/health' ? { ok: true } : { text: heard })); }); });
  await new Promise((r) => ears.listen(0, '127.0.0.1', r));
  process.env.CORTEX_STT_URL = `http://127.0.0.1:${ears.address().port}`;
  const { startServer } = require(repo + '/server.js');
  const srv = await startServer({ vaultDir: dir, port: 0 });
  const post = async (p, body, headers = {}) => { const r = await fetch(srv.url + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...headers }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  try {
    const fixed = { text: 'Range ça chez Campagna.', fixes: [{ from: 'Campania', to: 'Campagna' }] };
    assert.deepStrictEqual((await post('/api/stt', { audio: Buffer.from('OggS').toString('base64') })).body, fixed, 'l\'oreille de Cortex');
    assert.deepStrictEqual((await post('/api/stt/names', { text: heard })).body, fixed, 'l\'oreille d\'Apple');
    heard = 'Rien à changer.';
    assert.deepStrictEqual((await post('/api/stt', { audio: 'T2dnUw==' })).body, { text: heard, fixes: [] });
    assert.deepStrictEqual((await post('/api/stt/names', {})).body, { text: '', fixes: [] });
    for (const p of ['/api/stt', '/api/stt/names']) assert.strictEqual((await post(p, { text: 'x' }, { 'X-Cortex-Chat': '1' })).status, 403, p);
  } finally { await srv.close(); ears.close(); }
  console.log('heard: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
