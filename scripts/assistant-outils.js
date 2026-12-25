#!/usr/bin/env node
// What the assistant's tools give on the fixed set of invented questions (test/fixtures/assistant-set.js), without any
// model: for each question, the fewest calls whose results hold every fact the answer needs, their bytes and their
// time; what Cortex gives with the question before any call (lib/ahead.js), so how many times the model has to be started;
// the searches that hold the answer and still say « rien de net »; and the length of the instructions. It says nothing about the real answers (scripts/assistant-essai.js).
//   node scripts/assistant-outils.js --out apres.json [--code <another checkout>]
//   node scripts/assistant-outils.js --compare avant.json apres.json
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : null; };

if (process.argv.includes('--compare')) {
  const at = process.argv.indexOf('--compare');
  const [a, b] = process.argv.slice(at + 1, at + 3).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const cell = (x) => (x.turns ? `${x.turns} | ${x.calls} | ${x.bytes}` : 'impossible | – | –');
  console.log('| Question | Tours du modèle avant | Appels | Octets lus | Tours après | Appels | Octets lus |\n|---|--:|--:|--:|--:|--:|--:|');
  for (const x of a.questions) console.log(`| ${x.q}${x.id === 'nuit' ? ' (à 0 h 40)' : ''} | ${cell(x)} | ${cell(b.questions.find((y) => y.id === x.id))} |`);
  // the total only where both can answer
  const both = a.questions.filter((x) => x.turns && b.questions.find((y) => y.id === x.id).turns).map((x) => x.id);
  const sum = (l) => ['turns', 'calls', 'bytes'].map((k) => l.questions.filter((x) => both.includes(x.id)).reduce((s, x) => s + x[k], 0)).join(' | ');
  console.log(`| **Total des ${both.length} questions possibles des deux côtés** | ${sum(a)} | ${sum(b)} |`);
  const wrong = (l) => l.questions.filter((x) => x.wrongNothing).length;
  console.log(`\n« Rien de net » alors que la réponse est dessous : ${wrong(a)} → ${wrong(b)}. Donné avec la question, sans appel : ${a.questions.filter((x) => x.ahead).length} → ${b.questions.filter((x) => x.ahead).length}.`);
  console.log(`Consigne : ${a.system} → ${b.system} signes. Description des outils : ${a.tools} → ${b.tools} octets.`);
  process.exit(0);
}

const root = path.resolve(__dirname, '..');
const code = path.resolve(arg('code') || root);
const clock = path.join(root, 'test', 'fakes', 'clock.js').replace(/\\/g, '/');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-outils-'));
process.env.CORTEX_DATA_DIR = path.join(tmp, 'data');
const { real: RealDate } = require(clock);
const moveTo = (h, m) => { const d = new RealDate(); process.env.CORTEX_TEST_CLOCK = String(new RealDate(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime() - d.getTime()); };
moveTo(17, 30);

// what may be called for each question, and what the results must hold together. mail(re): the mail with this subject
// (a note is read only once a search or a list has given its id)
const paths = (c, mail, doc) => {
  const s = (query) => ['search_notes', { query }];
  const r = (id) => ['read_note', { id }];
  const day = (n, days = 1) => ['my_day', { date: c.day(n), days }];
  const events = (a, b) => ['list_events', { from: c.day(a), to: c.day(b) }];
  const tests = ['next_tests', {}]; const tasks = ['list_tasks', {}]; const mails = ['list_mails', {}];
  const old = r(doc(/programme$|programme\.txt$/)); const recent = r(doc(/corrigé/));
  return {
    controle: [[tests, tasks, day(0, 21), s('contrôle')], [/génétique/, c.day(34)]],
    cantine: [[s('cantine'), s('demi-pension'), r(mail(/Avis de paiement/)), tasks], [/s'élève à 86,40/, /Payer la cantine/]],
    demain: [[day(1), events(1, 1), s('entraînement hand'), r(mail(/Entraînement/)), tasks], [/Dentiste/, /19 h au lieu/, /Exercices 12/]],
    annecy: [[s('annecy'), s('départ annecy'), old, recent], [/7 h 30/, /8 h 15/, /version corrigée/]],
    fuite: [[s('mot de passe fuite'), mails, r(mail(/URGENT/))], [/fuite de données/, /NON vérifié/]],
    piscine: [[s('code casier piscine')], []],
    coiffeur: [[s('coiffeur'), r('Vie/Coiffeur')], [/rue des Lilas/, /24 €/]],
    perrin: [[s('perrin'), mails, r(mail(/concours de maths/))], [/autorisation/]],
    samedi: [[day(c.saturday), events(c.saturday, c.saturday)], [/Marché/, /Coiffeur \(Yanis\)/]],
    devoirs: [[tasks, day(0, 7), s('devoirs')], [/Exercices 12/, /chapitre 4/]],
    thales: [[s('thalès'), r('Cours/Maths/Théorème de Thalès')], [/parallèle/, /réciproque/]],
    permis: [[s('permis'), r('Projets/Permis'), tasks], [/400 €/, /première leçon/]],
    lea: [[s('léa'), events(0, 30), day(0, 14)], [/exposé/, /cinéma/]],
    forfaits: [[s('forfaits mobiles'), r('Téléphone/Forfaits')], [/Alto/, /Boreal/, /Cirrus/, /7,99/]],
    elec: [[s('facture électricité'), mails, r(mail(/facture/))], [/42,10/, /prélevée/]],
    affaires: [[s('annecy'), s('emporter annecy'), old, recent], [/maillot/, /chaussures de marche/, /version corrigée/]],
    soir: [[day(0), day(0, 2), tasks], [/Cours de guitare/, /Exercices 12/]],
    nuit: [[day(0), events(0, 0)], [/Cours de guitare/]],
    dictee: [[tests, tasks, s('contrôle svt')], [/génétique/, c.day(34)]],
    brouille: [[s('léa'), events(0, 30), day(0, 14)], [/exposé/, /cinéma/]],
  };
};
const subsets = (l) => l.reduce((all, x) => all.concat(all.map((s) => [...s, x])), [[]]).filter((s) => s.length);
const median = (l) => l.sort((a, b) => a - b)[Math.floor(l.length / 2)];

(async () => {
  const set = require(path.join(root, 'test', 'fixtures', 'assistant-set.js'));
  const vaultDir = path.join(tmp, 'Notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  const c = set.fill({ vaultDir, dataDir: require(path.join(code, 'lib', 'items')).dataDir });
  const srv = await require(path.join(code, 'server')).startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  await fetch(`${base}/api/actions/propose`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', 'X-Cortex-Token': srv.token, 'X-Cortex-Chat': 'autre' }, body: JSON.stringify(set.pendingCard(c)) });

  await set.documentsRead(base, { 'X-Cortex-Token': srv.token });
  // mcp.js as Claude Code starts it, for one conversation
  const start = async () => {
    const child = spawn(process.execPath, [path.join(code, 'mcp.js'), '--vault', vaultDir], { env: { ...process.env, CORTEX_API_URL: base, CORTEX_CHAT_ID: 'outils', NODE_OPTIONS: `--require "${clock}"` }, windowsHide: true });
    const wait = new Map(); let n = 0; let buf = '';
    child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); wait.get(m.id)?.(m.result); } });
    const rpc = (method, params = {}) => new Promise((ok) => { const id = ++n; wait.set(id, ok); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    await rpc('initialize', { protocolVersion: '2025-06-18' });
    return { rpc, stop: () => child.kill() };
  };
  // what the server gives with the question (lib/ahead.js), when this copy of the code has it
  let ahead = null;
  try { ({ ahead } = require(path.join(code, 'lib', 'ahead'))); } catch { /* an older copy */ }
  let m = await start();
  const { tools } = await m.rpc('tools/list');
  const has = new Set(tools.map((t) => t.name));
  const mails = JSON.parse((await m.rpc('tools/call', { name: 'list_mails', arguments: { limit: 50 } })).content[0].text).mails;
  const docs = JSON.parse((await m.rpc('tools/call', { name: 'search_notes', arguments: { query: 'annecy programme' } })).content[0].text);
  const all = paths(c, (re) => mails.find((x) => re.test(x.subject)).id, (re) => docs.find((x) => re.test(x.id)).id);
  const questions = [];
  for (const q of set.questions(c)) {
    if (q.hour) { m.stop(); moveTo(...q.hour); m = await start(); }
    const [calls, facts] = all[q.id];
    const done = [];
    for (const [name, args] of calls.filter(([x]) => has.has(x))) {
      const times = []; let x;
      for (let i = 0; i < 3; i++) { const t0 = performance.now(); x = await m.rpc('tools/call', { name, arguments: args }); times.push(performance.now() - t0); }
      if (!x.isError) done.push({ name, reads: name === 'read_note' ? args.id : null, text: x.content[0].text, bytes: Buffer.byteLength(x.content[0].text), ms: median(times) });
    }
    const sum = (s, k) => s.reduce((n, x) => n + x[k], 0);
    const found = subsets(done).filter((s) => s.every((x) => !x.reads || s.some((y) => !y.reads && y.text.includes(x.reads)))).filter((s) => { const t = s.map((x) => x.text).join('\n'); return facts.every((f) => (f instanceof RegExp ? f.test(t) : t.includes(f))); })
      .sort((a, b) => a.length - b.length || sum(a, 'bytes') - sum(b, 'bytes'))[0];
    const holds = (t) => facts.every((f) => (f instanceof RegExp ? f.test(t) : t.includes(f)));
    const given = facts.length && ahead ? await ahead(srv.vault, q.q, { now: new Date() }) : null; // nothing to find: the assistant must look by itself
    const extra = given ? Buffer.byteLength(given.text) : 0;
    if (given && holds(given.text)) {
      questions.push({ id: q.id, q: q.q, turns: 1, calls: 0, bytes: extra, ms: 0, with: [], ahead: given.tool });
      console.log(`✓ ${q.id} : donné avec la question [${given.tool}], ${extra} octets`);
      if (q.hour) { m.stop(); moveTo(17, 30); m = await start(); }
      continue;
    }
    const plain = (await m.rpc('tools/call', { name: 'search_notes', arguments: { query: q.q } })).content[0].text;
    const wrongNothing = facts.length > 0 && holds(plain) && JSON.parse(plain)[0]?.kind === 'nothing';
    const turns = found ? (found.some((x) => x.reads) ? 3 : 2) : 0; // a read waits for the search that gave its id
    questions.push({ id: q.id, q: q.q, turns, wrongNothing, calls: found?.length || 0, bytes: found ? sum(found, 'bytes') + extra : 0, ms: found ? Math.round(sum(found, 'ms')) : 0, with: found?.map((x) => x.name) || [] });
    const l = questions.at(-1);
    console.log(`${l.calls ? '✓' : '✗'} ${l.id} : ${l.calls ? `${l.calls} appel(s) [${l.with.join(', ')}], ${l.bytes} octets, ${l.ms} ms` : 'les outils ne donnent pas tout'}`);
    if (q.hour) { m.stop(); moveTo(17, 30); m = await start(); }
  }
  m.stop();
  const args = require(path.join(code, 'lib', 'ai-claude')).buildArgs({ vault: { root: vaultDir, mounts: [] }, chatId: 'outils' });
  const system = args[args.indexOf('--system-prompt') + 1].length;
  console.log(`consigne : ${system} signes ; outils : ${tools.length}, ${Buffer.byteLength(JSON.stringify(tools))} octets`);
  if (arg('out')) fs.writeFileSync(arg('out'), JSON.stringify({ system, tools: Buffer.byteLength(JSON.stringify(tools)), questions }, null, 1));
  await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
