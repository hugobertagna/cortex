#!/usr/bin/env node
// How well the assistant's search answers the fixed set of invented questions (test/fixtures/search-set.js), without any
// model writing an answer: for each question, is the right source in the first three results of the first search, how
// many calls until its facts are read, and how long the first one takes. The way of searching is fixed: the tool made
// for the question if there is one, then the words an assistant tries, in order, a source opened when its excerpt does
// not hold the answer, then the search by meaning. It says nothing of a real answer.
//   node scripts/search-bench.js [--out apres.json] [--code <another checkout>] [--keep <folder>] [--no-meaning] [--no-words]
//   node scripts/search-bench.js --compare avant.json apres.json
// --keep: where the invented brain and its index by meaning stay, so that the next run does not compute it again. The
// model (~280 MB) is taken from CORTEX_MODELS_DIR or ~/.cortex/models, never downloaded: absent, words only.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : null; };
const has = (n) => process.argv.includes('--' + n);

const median = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)] || 0;
function summary(list) {
  const real = list.filter((x) => !x.none);
  return {
    questions: list.length, top3: real.filter((x) => x.top3).length, of: real.length, said3: real.filter((x) => x.said3).length,
    found: real.filter((x) => x.found).length, calls: list.reduce((s, x) => s + x.calls, 0), one: list.filter((x) => x.calls === 1 && (x.found || x.none)).length,
    ms: Math.round(median(list.map((x) => x.ms))), slowest: Math.round(Math.max(...list.map((x) => x.ms))), bytes: Math.round(median(list.map((x) => x.bytes))),
  };
}
if (has('compare')) {
  const at = process.argv.indexOf('--compare');
  const [a, b] = process.argv.slice(at + 1, at + 3).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')).questions);
  for (const l of [a, b]) l.splice(0, l.length, ...l.filter((x) => a.some((y) => y.id === x.id) && b.some((y) => y.id === x.id))); // the questions both had
  const row = (name, pick) => {
    const [x, y] = [summary(a.filter(pick)), summary(b.filter(pick))];
    console.log(`| ${name} (${x.questions}) | ${x.of ? `${x.top3}/${x.of} → ${y.top3}/${y.of}` : '–'} | ${x.of ? `${x.found}/${x.of} → ${y.found}/${y.of}` : '–'} | ${(x.calls / x.questions).toFixed(1)} → ${(y.calls / y.questions).toFixed(1)} | ${x.one} → ${y.one} | ${x.ms} → ${y.ms} |`);
  };
  console.log('| Questions | Source dans les 3 premiers, 1re recherche | Réponse trouvée | Appels, en moyenne | En un seul appel | ms (milieu) |\n|---|--:|--:|--:|--:|--:|');
  for (const k of new Set(a.map((x) => x.kind))) row(k, (x) => x.kind === k);
  row('**Toutes**', () => true);
  row('dont mises de côté pendant les réglages', (x) => x.held);
  process.exit(0);
}

const root = path.resolve(__dirname, '..');
const code = path.resolve(arg('code') || root);
const set = require(path.join(root, 'test', 'fixtures', 'search-set.js'));
const clock = path.join(root, 'test', 'fakes', 'clock.js').replace(/\\/g, '/');
const tmp = arg('keep') ? path.resolve(arg('keep')) : fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cherche-'));
const { real: RealDate } = require(clock);
process.env.CORTEX_TEST_CLOCK = String(new RealDate(...set.NOW).getTime() - RealDate.now());
process.env.CORTEX_DATA_DIR = path.join(tmp, 'data');
const models = process.env.CORTEX_MODELS_DIR || path.join(os.homedir(), '.cortex', 'models');
const meaning = !has('no-meaning') && fs.existsSync(path.join(models, 'Xenova', 'multilingual-e5-base', 'onnx'));

(async () => {
  const vaultDir = path.join(tmp, 'Notes');
  const { dataDir } = require(path.join(code, 'lib', 'items'));
  set.fill({ vaultDir, dataDir });
  const sem = path.join(vaultDir, '_brain', 'semantic');
  fs.mkdirSync(sem, { recursive: true });
  fs.writeFileSync(path.join(sem, 'config.json'), JSON.stringify({ enabled: meaning }));
  fs.mkdirSync(path.join(dataDir(vaultDir), 'semantic'), { recursive: true });
  fs.writeFileSync(path.join(dataDir(vaultDir), 'semantic', 'consent.json'), JSON.stringify({ here: meaning }));
  const srv = await require(path.join(code, 'server')).startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  if (meaning) {
    const s = srv.vault.semantic;
    s.start();
    for (const t = performance.now(); s.state !== 'ready';) { if (s.state === 'error' || performance.now() - t > 300e3) throw new Error('recherche par le sens : ' + (s.error || s.state)); await new Promise((r) => setTimeout(r, 200)); }
  }
  // mcp.js as Claude Code starts it, for one conversation
  const child = spawn(process.execPath, [path.join(code, 'mcp.js'), '--vault', vaultDir], { env: { ...process.env, CORTEX_API_URL: base, CORTEX_CHAT_ID: 'essai', NODE_OPTIONS: `--require "${clock}"` }, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const wait = new Map(); let n = 0; let buf = '';
  child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); wait.get(m.id)?.(m.result); } });
  const rpc = (method, params = {}) => new Promise((ok) => { const id = ++n; wait.set(id, ok); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const call = async (name, args) => {
    const t0 = performance.now();
    const r = await rpc('tools/call', { name, arguments: args });
    const text = r.content[0].text;
    let list = null;
    try { const j = JSON.parse(text); list = Array.isArray(j) ? j : j.results || null; } catch { /* an error, a text */ }
    return { text, ms: performance.now() - t0, bytes: Buffer.byteLength(text), list, nothing: Boolean(list?.some((x) => x.kind === 'nothing')) };
  };
  await rpc('initialize', { protocolVersion: '2025-06-18' });
  // a version whose search takes other words gets, in one call, the question and the words; an older one, its words in turn
  const takesWords = !has('no-words') && Boolean((await rpc('tools/list')).tools.find((t) => t.name === 'search_notes')?.inputSchema.properties.words);
  await call('search_notes', { query: 'premier' }); // the notes read once, as they are while the model thinks

  const out = [];
  // what follows in a conversation: the whole question, said again by the assistant
  for (const q of [...set.questions, ...set.follows.map((f) => ({ ...f, said: f.query, tries: [f.query] }))]) {
    const holds = (t) => q.facts.every((f) => f.test(t));
    const rank = (r) => (r.list && q.src ? r.list.filter((x) => x.id && x.kind !== 'task').findIndex((x) => q.src.test(x.id)) + 1 : 0);
    const x = { id: q.id, kind: q.kind, held: Boolean(q.held), none: Boolean(q.none), top3: false, said3: false, found: false, calls: 0, ms: 0, bytes: 0, how: [], first: [] };
    const steps = [...(q.tool ? [q.tool] : []), ...(takesWords ? [['search_notes', { query: q.said, words: q.words }]] : []), ...q.tries.map((t) => ['search_notes', { query: t }]), ...(meaning ? [['search_by_meaning', { query: q.said }]] : [])];
    for (const [i, [name, args]] of steps.entries()) {
      const r = await call(name, args);
      x.calls++; x.how.push(name);
      if (!i) { x.ms = r.ms; x.bytes = r.bytes; }
      const at = name === 'search_notes' || name === 'search_by_meaning' ? rank(r) : holds(r.text) ? 1 : 0;
      if (!i) { x.top3 = at > 0 && at <= 3; x.first = (r.list || []).slice(0, 4).map((y) => y.id || y.kind); }
      if (q.none) { if (r.nothing) break; continue; }
      if (!(at > 0 && at <= 3)) continue;
      if (holds(r.text)) { x.found = true; break; }
      const read = await call('read_note', { id: r.list.filter((y) => y.id && y.kind !== 'task')[at - 1].id });
      x.calls++; x.how.push('read_note');
      if (holds(read.text)) { x.found = true; break; }
    }
    if (q.src) { const at = rank(await call('search_notes', { query: q.said })); x.said3 = at > 0 && at <= 3; }
    out.push(x);
    if (!has('quiet')) console.log(`${x.none ? (x.calls === 1 ? '✓' : '·') : x.top3 ? '✓' : x.found ? '·' : '✗'} ${x.id}${x.held ? ' (mise de côté)' : ''} : ${x.calls} appel(s), ${Math.round(x.ms)} ms, ${x.bytes} octets${x.said3 || x.none ? '' : ', phrase entière : non'}${x.top3 ? '' : ' | ' + x.first.join(' ; ').slice(0, 170)}`);
  }
  child.kill();
  console.log(JSON.stringify({ meaning, toutes: summary(out), reglees: summary(out.filter((x) => !x.held)), misesDeCote: summary(out.filter((x) => x.held)) }, null, 1));
  if (arg('out')) fs.writeFileSync(arg('out'), JSON.stringify({ questions: out }, null, 1));
  await srv.close();
  if (!arg('keep')) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
