// Ce que l'assistant montre : jamais un message de programme ni d'anglais, l'essentiel d'abord et le reste plié, des
// réponses à toucher, les sources en pastilles, la capture du navigateur en image par une route étroite.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const Answer = require(repo + '/public/answer.js');
const { screen, ownLines, english, technical, STEP_FAILED, STOPPED } = require(repo + '/lib/ai-screen');
const { Shots, MAX_PER_CHAT } = require(repo + '/lib/ai-shots');

// ---------- la forme : public/answer.js ----------
let p = Answer.parse('Vendredi à 15 h, chez le coiffeur.\n\n### Plus de détails\n- 14 rue des Lilas\n- 24 €\n\nSources : [[Vie/Coiffeur]], [[Mail/g1/1|le mail]]');
assert.strictEqual(p.main, 'Vendredi à 15 h, chez le coiffeur.');
assert.strictEqual(p.more, '- 14 rue des Lilas\n- 24 €');
assert.deepStrictEqual(p.cited, ['Vie/Coiffeur', 'Mail/g1/1'], 'les sources vont aux pastilles');
for (const t of ['**Plus de détails**', '**Plus de détails :**', '## Plus de détails :', '#### **Plus de détails**']) assert.strictEqual(Answer.parse(`Oui.\n\n${t}\nLe reste.`).more, 'Le reste.', t);
assert.strictEqual(Answer.parse('### Plus de détails\nTout est là.').more, '', 'rien de visible avant : rien n\'est plié');
p = Answer.parse('Quel jour ?\n\nChoix : Vendredi 25 | **Samedi 26** | Vendredi 25');
assert.deepStrictEqual([p.main, p.choices], ['Quel jour ?', ['Vendredi 25', 'Samedi 26']]);
assert.deepStrictEqual(Answer.parse('Quel jour ?\nChoix : Vendredi 25').choices, [], 'un seul choix n\'en est pas un');
assert.deepStrictEqual(Answer.parse('Ok ?\nChoix : Envoie-le à Paul | Garde-le | Attends').choices, ['Garde-le', 'Attends'], 'jamais un bouton qui ferait partir un mail');
p = Answer.parse('Elle attend le papier.\nSuite : Ajoute la tâche « Rendre l\'autorisation » pour le 4 décembre | Autre chose');
assert.strictEqual(p.next, 'Ajoute la tâche « Rendre l\'autorisation » pour le 4 décembre', 'une seule suite');
assert.strictEqual(Answer.parse('Voilà.\nSuite : Envoie la réponse').next, '');
assert.strictEqual(Answer.parse('```\nSources : [[a]]\nChoix : a | b\n```').main, '```\nSources : [[a]]\nChoix : a | b\n```', 'un bloc à copier garde ses lignes');
assert.match(Answer.parse('Selon le site.\nSource : service-public.fr').main, /service-public/, 'une source sans pastille reste lisible');
assert.strictEqual(Answer.parse('Le contrôle est lundi ([[Devoirs]]).').main, 'Le contrôle est lundi.');
assert.strictEqual(Answer.parse('Lis [[Devoirs]] ce soir.').main, 'Lis [[Devoirs]] ce soir.', 'un lien dans la phrase reste');
for (const t of ['Voici la page :\n\n[[capture]]', 'Voici la page :\n\n![capture](/tmp/shot-1.jpg)', 'Voici la page :\nCapture : `/home/cortex/x/a b.png`'.replace(' b', 'b'), 'Voici la page :\nC:\\Temp\\s.png']) {
  p = Answer.parse(t);
  assert.ok(p.shot && !/tmp|home|Temp|capture\]/.test(p.main), t + ' → ' + p.main);
}
for (const t of ['Le fichier photo.png est dans tes notes.', '![](https://site.exemple/home/a.png)', 'https://site.exemple/tmp/a.jpg', '[x](https://site.exemple/a.png)']) { p = Answer.parse(t); assert.deepStrictEqual([p.shot, p.main], [false, t], 'une adresse du web reste entière'); }
// la voix : un début du texte, jamais les lignes des boutons
const long = 'Le rendez-vous est vendredi.\n\n### Plus de détails\nAdresse.\nChoix : Oui | Non';
assert.strictEqual(Answer.spoken(long).trim(), 'Le rendez-vous est vendredi.');
assert.ok(long.startsWith(Answer.spoken(long)));
assert.ok(!Answer.sayHtml({ choices: ['<img src=x onerror=1>', 'b'], next: '' }).includes('<img'), 'échappé');
// linéaire : une longue réponse piégée
const t0 = Date.now();
Answer.parse('('.repeat(20000) + '[['.repeat(20000)); Answer.parse('Sources : '.repeat(20000)); Answer.parse('/tmp/' + 'a'.repeat(60000)); Answer.parse('([[a]] '.repeat(8000));
assert.ok(Date.now() - t0 < 1500, 'lent : ' + (Date.now() - t0) + ' ms');

// ---------- français ou programme ----------
for (const t of ['No such tool available: mcp__cortex__x', 'The accessibility tree for this page is empty', 'Error: spawn ENOENT', 'Tool result missing', "Cannot read properties of undefined (reading 'x')", 'Permission denied', '<tool_use_error>x</tool_use_error>', '{"a":1}']) assert.ok(technical(t), t);
for (const t of ['Fichier absent', 'Note introuvable : Cours/The end', 'Tâche introuvable : relis la liste des tâches.', 'Google Drive indisponible.', 'Note « Let me check the list » introuvable']) assert.ok(!technical(t), t);
assert.ok(!english('Le week-end à Annecy commence samedi.') && english('Let me check the calendar'));

// ---------- le filtre : lib/ai-screen.js ----------
const play = (events, opts = {}) => {
  const out = []; const logs = [];
  const emit = screen({ out: (e) => out.push(e), log: (...a) => logs.push(a.join(' ')), ...opts });
  for (const e of events) emit(e);
  return { out, logs, text: out.filter((e) => e.type === 'text').map((e) => e.delta).join('') };
};
const words = (s) => s.split(/(?<= )/).map((delta) => ({ type: 'text', delta }));
const tool = { type: 'tool', label: 'Regarde ta journée' };
let r = play([...words('Je vais regarder ton agenda.'), tool, ...words('Let me check the mails too.'), tool, ...words('Tu as dentiste à 17 h 30.'), { type: 'done' }]);
assert.strictEqual(r.text, 'Tu as dentiste à 17 h 30.', 'ni ce qu\'il va faire, ni ses notes en anglais');
r = play([...words('Week: Monday to Sunday.\nTu as dentiste à 17 h 30.'), { type: 'done' }]);
assert.strictEqual(r.text, 'Week: Monday to Sunday.\nTu as dentiste à 17 h 30.'.split('\n')[1]);
r = play([...words('Je vais bien, merci !'), { type: 'done' }]);
assert.strictEqual(r.text, 'Je vais bien, merci !', 'une vraie réponse n\'est jamais perdue');
r = play([...words('Le contrôle est lundi. '), tool, ...words('Et le devoir est pour mardi.'), { type: 'done' }]);
assert.strictEqual(r.text, 'Le contrôle est lundi. Et le devoir est pour mardi.', 'ce qui répond déjà reste (la page met le saut de ligne)');
r = play([...words('The weather is nice today.'), { type: 'done' }], { ask: 'Traduis en anglais : il fait beau' });
assert.strictEqual(r.text, 'The weather is nice today.', 'l\'anglais demandé reste');
r = play([{ type: 'text', delta: 'Oui' }, { type: 'done' }]);
assert.strictEqual(r.text, 'Oui');
r = play([{ type: 'text', delta: 'Un bout' }, { type: 'error', message: 'La limite est atteinte, réessaie demain.' }]);
assert.deepStrictEqual([r.text, r.out.at(-1).message], ['Un bout', 'La limite est atteinte, réessaie demain.']);
r = play([{ type: 'tool_error', label: 'Regarde la page', tool: 'x', message: 'No such tool available: x for "Camille"' }, { type: 'tool_error', label: 'Lit', message: 'Fichier absent' }, { type: 'error', message: 'TypeError: x is not a function at a.js:3' }]);
assert.deepStrictEqual(r.out.map((e) => e.message), [STEP_FAILED, 'Fichier absent', STOPPED]);
assert.ok(r.logs.some((l) => l.includes('No such tool available')) && !r.logs.join().includes('Camille'), 'le détail va au journal, sans ce qu\'il cite');

// ---------- ce que Cortex dit lui-même (lib/direct-run.js) : ownLines, derrière le filtre ----------
const { restates } = require(repo + '/lib/direct-run');
const both = (events, offers = () => false) => {
  let a = ''; let brk = false; // la page : un nouveau paragraphe après une étape
  const own = ownLines({ restates, offers, out: (e) => { if (e.type === 'tool') brk = true; if (e.type === 'text') { if (brk && a.trim()) a = a.replace(/\s*$/, '\n\n'); brk = false; a += e.delta; } } });
  const emit = screen({ out: own.emit, log: () => {} });
  for (const e of events) if (e.own) own.say(e.own); else emit(e);
  return Object.assign(Answer.parse(a), { a, spoken: Answer.spoken(a) });
};
const LINE = 'Ajouté : Dentiste, mardi 29 à 10 h, iCloud'; const ASK = 'À quelle heure ?';
const act = { type: 'tool', label: 'x', write: true, quiet: true }; const end = { type: 'done' };
for (const [what, before, after] of [['rien autour', '', ''], ['un aparté avant', 'Je vais noter ce rendez-vous.', ''], ['redit après', '', "C'est ajouté : dentiste mardi 29 à 10 h."], ['anglais après', '', 'Let me check the calendar.']]) {
  p = both([...words(before), act, { own: LINE }, ...words(after), end]);
  assert.strictEqual(p.main, LINE, what);
}
for (const line of ['Annulé : Dentiste', 'Déjà dans ton agenda : Let me go, mardi 29', 'Ajouté : The end, mardi 29 à 10 h', 'Pas ajouté : réseau.']) assert.strictEqual(both([act, { own: line }, end]).main, line, 'dite telle quelle');
p = both([act, { own: LINE }, ...words('Attention, le magasin ferme à midi ce jour-là.'), end]);
assert.strictEqual(p.main, `${LINE}\n\nAttention, le magasin ferme à midi ce jour-là.`, 'une vraie remarque reste');
p = both([...words('Tu as deux trajets possibles.\n\n### Plus de détails\nLe bus 12.\nSuite : Montre les horaires'), act, { own: LINE }, ...words('Prends ta carte vitale.\n\n### Plus de détails\nEt ton ordonnance.'), end]);
assert.deepStrictEqual([p.main, p.more, p.next], [`Tu as deux trajets possibles.\n\n${LINE}\n\nPrends ta carte vitale.`, 'Le bus 12.\n\nEt ton ordonnance.', ''], 'jamais sous « Plus de détails »');
assert.ok(p.spoken.includes(LINE) && !p.spoken.includes('Le bus'), 'dite à la voix');
for (const after of ['À quelle heure ?\nChoix : Midi | Soir', "Je te demande l'heure.\n**Choix** : 18 h | 19 h", 'Pense au cadeau de Paul.\n- Choix : Midi | 20 h']) {
  p = both([act, { own: ASK }, ...words(after), end], () => true);
  assert.deepStrictEqual([p.a.split(ASK).length, p.choices, /choix|20 h/i.test(p.a)], [2, [], false], 'une question, ses réponses une seule fois : ' + p.a);
}
assert.match(p.main, /Pense au cadeau de Paul\.$/);
p = both([...words('Lequel ?\nChoix : Le bleu | Le rouge'), end]);
assert.deepStrictEqual(p.choices, ['Le bleu', 'Le rouge'], 'sans question de Cortex, les choix restent');
// la consigne suit ce que fait Cortex
const { VOICE_HINT, FORM_FR } = require(repo + '/lib/assist');
assert.ok(!/avant de noter/.test(VOICE_HINT) && /il le dit lui-même/.test(VOICE_HINT) && /ne se répète pas/.test(VOICE_HINT) && /Jamais pour ajouter à son agenda/.test(FORM_FR));

// ---------- les captures ----------
const JPG = Buffer.concat([Buffer.from('ffd8ffe000104a4649460001', 'hex'), Buffer.alloc(200, 1)]);
const kept = [];
const shot = (b) => { kept.push(b); return 'a'.repeat(24); };
r = play([{ type: 'image', bytes: Buffer.from('ancienne') }, { type: 'image', bytes: JPG }, ...words('Voici le site.\n[[capture]]'), { type: 'done' }], { shot });
assert.deepStrictEqual([r.out.find((e) => e.type === 'shot'), kept.length, kept[0] === JPG], [{ type: 'shot', id: 'a'.repeat(24) }, 1, true], 'la dernière capture seulement');
assert.ok(!r.out.some((e) => e.type === 'image'), 'jamais les octets dans le flux');
r = play([{ type: 'image', bytes: JPG }, ...words('Le salon est ouvert.'), { type: 'done' }], { shot });
assert.ok(!r.out.some((e) => e.type === 'shot') && kept.length === 1, 'pas demandée : pas gardée');
r = play([...words('Voici : /tmp/a.jpg'), { type: 'done' }], { shot });
assert.ok(!r.out.some((e) => e.type === 'shot'), 'un chemin écrit par le modèle n\'ouvre aucun fichier');

const dir = path.join(scratch, 'screen-data');
fs.mkdirSync(dir, { recursive: true });
const shots = new Shots(dir);
const id = shots.save('cchat0001', JPG);
assert.match(id, /^[0-9a-f]{24}$/);
assert.ok(shots.read('cchat0001', id).bytes.equals(JPG));
assert.strictEqual(shots.read('cchat0002', id), null, 'pas depuis une autre conversation');
fs.writeFileSync(path.join(dir, 'secret.jpg'), JPG);
for (const [c, i] of [['cchat0001', '../../secret'], ['..', 'secret'], ['cchat0001/..', id], ['', id], ['cchat0001', '']]) assert.strictEqual(shots.read(c, i), null, `${c} ${i}`);
assert.strictEqual(shots.save('cchat0001', Buffer.from('<html>pas une image</html>')), null);
assert.strictEqual(shots.save('../x', JPG), null);
for (let i = 0; i < MAX_PER_CHAT + 3; i++) shots.save('cchat0001', JPG);
assert.strictEqual(fs.readdirSync(path.join(dir, 'chat-shots', 'cchat0001')).length, MAX_PER_CHAT);
shots.save('cchat0003', JPG); shots.prune((c) => c === 'cchat0003');
assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'chat-shots')), ['cchat0003'], 'parties avec leur conversation');

// ---------- la route ----------
(async () => {
  const data = path.join(scratch, 'screen-local');
  process.env.CORTEX_DATA_DIR = data;
  const vaultDir = path.join(scratch, 'screen-vault');
  fs.mkdirSync(vaultDir, { recursive: true });
  const { startServer } = require(repo + '/server.js');
  const srv = await startServer({ vaultDir, port: 0, log: () => {} });
  try {
    const { dataDir } = require(repo + '/lib/items');
    const mine = new Shots(dataDir(vaultDir)).save('cchat0009', JPG);
    const get = (q, headers = {}) => fetch(`${srv.url}/api/ai/shot?${q}`, { headers: { 'X-Cortex': '1', ...headers } });
    const ok = await get(`chat=cchat0009&id=${mine}`);
    assert.deepStrictEqual([ok.status, ok.headers.get('content-type'), ok.headers.get('cache-control')], [200, 'image/jpeg', 'private, no-store']);
    assert.ok(Buffer.from(await ok.arrayBuffer()).equals(JPG));
    assert.strictEqual((await get(`chat=cchat0008&id=${mine}`)).status, 404);
    assert.strictEqual((await get(`chat=cchat0009&id=${encodeURIComponent('../../accounts')}`)).status, 404);
    assert.strictEqual((await get(`chat=cchat0009&id=${mine}`, { 'X-Cortex-Chat': 'cchat0009' })).status, 403);
    assert.strictEqual((await require('./env').rawFetch(`${srv.url}/api/ai/shot?chat=cchat0009&id=${mine}`)).status, 401, 'pas sans le secret du lancement');
    await fetch(`${srv.url}/api/ai/chat?id=cchat0009`, { method: 'DELETE', headers: { 'X-Cortex': '1' } });
    assert.strictEqual((await get(`chat=cchat0009&id=${mine}`)).status, 404, 'effacée avec la conversation');
    console.log('ai screen: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  srv.close(); srv.server.closeAllConnections?.();
  process.exit(process.exitCode || 0);
})();
