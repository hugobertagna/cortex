#!/usr/bin/env node
// The assistant's answers judged on the fixed set of invented questions (test/fixtures/assistant-set.js): steps,
// seconds, length. By hand only: it asks the real Claude, with the account signed in to Cortex on this PC, on the
// invented brain alone. Never run by npm test.
//   node scripts/assistant-essai.js --out apres.json [--code <another checkout>] [--only controle,demain]
//   node scripts/assistant-essai.js --compare avant.json apres.json
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : null; };

const average = (l, f) => l.reduce((s, x) => s + f(x), 0) / (l.length || 1);
if (process.argv.includes('--compare')) {
  const [a, b] = process.argv.slice(process.argv.indexOf('--compare') + 1, process.argv.indexOf('--compare') + 3).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const fr = (n) => n.toFixed(n < 10 ? 1 : 0).replace('.', ',');
  const cell = (x) => `${x.steps} | ${fr(x.seconds)} | ${x.shown} | ${x.ok ? 'oui' : 'non'}`;
  console.log('| Question | Étapes avant | Secondes | Signes | Juste | Étapes après | Secondes | Signes | Juste |\n|---|--:|--:|--:|:-:|--:|--:|--:|:-:|');
  for (const x of a) { const y = b.find((z) => z.id === x.id); if (y) console.log(`| ${x.q}${x.id === 'nuit' ? ' (à 0 h 40)' : ''} | ${cell(x)} | ${cell(y)} |`); }
  const mean = (l) => `${fr(average(l, (x) => x.steps))} | ${fr(average(l, (x) => x.seconds))} | ${Math.round(average(l, (x) => x.shown))} | ${l.filter((x) => x.ok).length}/${l.length}`;
  console.log(`| **Moyenne** | ${mean(a.filter((x) => b.some((y) => y.id === x.id)))} | ${mean(b.filter((x) => a.some((y) => y.id === x.id)))} |`);
  process.exit(0);
}

const root = path.resolve(__dirname, '..');
const code = path.resolve(arg('code') || root);
const clock = path.join(root, 'test', 'fakes', 'clock.js').replace(/\\/g, '/');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-essai-'));
process.env.CORTEX_DATA_DIR = path.join(tmp, 'data');
process.env.NODE_OPTIONS = `--require "${clock}"`; // mcp.js, started by Claude Code, reads the same clock
delete process.env.ANTHROPIC_API_KEY;
const { real: RealDate } = require(clock);
const moveTo = (h, m) => { const d = new RealDate(); process.env.CORTEX_TEST_CLOCK = String(new RealDate(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime() - d.getTime()); };
moveTo(17, 30);

(async () => {
  const set = require(path.join(root, 'test', 'fixtures', 'assistant-set.js'));
  const vaultDir = path.join(tmp, 'Notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  const c = set.fill({ vaultDir, dataDir: require(path.join(code, 'lib', 'items')).dataDir });
  const { startServer } = require(path.join(code, 'server'));
  const srv = await startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { 'Content-Type': 'application/json', 'X-Cortex': '1', 'X-Cortex-Token': srv.token };
  const say = require(path.join(root, 'lib', 'claude-account')); // the model is never told whose account it is, before either
  const Answer = (() => { try { return require(path.join(code, 'public', 'answer.js')); } catch { return null; } })();
  await fetch(`${base}/api/actions/propose`, { method: 'POST', headers: { ...headers, 'X-Cortex-Chat': 'autre' }, body: JSON.stringify(set.pendingCard(c)) });
  await set.documentsRead(base, { 'X-Cortex-Token': srv.token });
  const only = arg('only')?.split(',');
  const out = [];
  for (const x of set.questions(c).filter((q) => !only || only.includes(q.id))) {
    say.hide(process.env.CORTEX_CLAUDE_DIR || path.join(os.homedir(), '.cortex', 'claude'));
    moveTo(...(x.hour || [17, 30]));
    const t0 = performance.now();
    const r = await fetch(`${base}/api/ai/chat`, { method: 'POST', headers, body: JSON.stringify({ chatId: 'essai' + x.id, text: x.q, said: true, context: x.voice ? { voice: true } : {} }) });
    const res = { id: x.id, q: x.q, about: x.about, steps: 0, seconds: 0, first: null, text: '', labels: [], errors: [] };
    let buf = '';
    let brk = false;
    for await (const chunk of r.body) {
      buf += Buffer.from(chunk).toString('utf8');
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const ev = JSON.parse(buf.slice(0, i).replace(/^data: /, '')); buf = buf.slice(i + 2);
        if (ev.type === 'text') { if (brk && res.text.trim()) res.text += '\n\n'; brk = false; res.first ??= (performance.now() - t0) / 1000; res.text += ev.delta; }
        if (ev.type === 'tool') { brk = true; res.steps += 1; res.labels.push(ev.label); }
        if (ev.type === 'tool_error' || ev.type === 'error') res.errors.push(ev.message);
        if (ev.type === 'done') res.usage = ev.usage;
      }
    }
    res.seconds = (performance.now() - t0) / 1000;
    // what is on the screen before anything is unfolded
    res.shown = (Answer ? Answer.parse(res.text).main : res.text).trim().length;
    res.missing = (x.want || []).filter((w) => !w.test(res.text)).map(String);
    res.ok = !res.missing.length && !res.errors.length && !(x.max && res.shown > x.max);
    out.push(res);
    console.log(`${res.ok ? '✓' : '✗'} ${x.id} : ${res.steps} étapes, ${res.seconds.toFixed(1)} s, ${res.shown} signes${res.missing.length ? ' ; manque ' + res.missing.join(' ') : ''}${res.errors.length ? ' ; ' + res.errors.join(' | ') : ''}`);
    if (arg('out')) fs.writeFileSync(arg('out'), JSON.stringify(out, null, 1));
  }
  await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
