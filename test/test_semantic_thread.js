// Search by meaning: the model computes in a thread of its own, never in the server's (its loop was held half a second
// at a time, for hours: December 2026). A fake model, that refuses to run in the main thread; the real one: test_semantic.
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { isMainThread, threadId } = require('worker_threads');
const Module = require('module');

// this file is also preloaded (node -r) in the thread of the model: the library is replaced there
if (process.env.CORTEX_FAKE_MODEL === '1') {
  const real = Module._load;
  Module._load = function (request, ...rest) {
    if (request !== '@huggingface/transformers') return real.call(this, request, ...rest);
    if (isMainThread) throw new Error('le modèle est chargé dans le fil du serveur');
    return { env: {}, pipeline: async (task, model, opts) => {
      if (!opts.revision || !(opts.session_options.intraOpNumThreads >= 1)) throw new Error('options du modèle');
      return async (texts) => {
        if (texts.some((t) => t.includes('PANNE'))) process.exit(3); // ends this thread only
        return { dims: [texts.length, 2], data: new Float32Array(texts.flatMap((t) => (/tarte|dessert/i.test(t) ? [1, 0] : [0, 1]))) };
      };
    } };
  };
}

if (isMainThread && process.env.CORTEX_FAKE_MODEL !== '1') {
  // started by another file: preloaded, this one is already in the cache of modules and would not run a second time (it
  // passed without checking anything)
  const start = path.join(require('./env').args[1], 'semantic-thread-start.js');
  fs.writeFileSync(start, `require(${JSON.stringify(__filename)}).main().catch((e) => { console.error(e); process.exitCode = 1; });\n`);
  const r = require('child_process').spawnSync(process.execPath, ['-r', __filename, start], { env: { ...process.env, CORTEX_FAKE_MODEL: '1' }, encoding: 'utf8', timeout: 60e3 });
  process.stdout.write(r.stdout); process.stderr.write(r.stderr);
  process.exitCode = r.status === 0 && r.stdout.includes('semantic thread OK') ? 0 : 1;
} else module.exports = { main };

async function main() {
  assert.strictEqual(threadId, 0);
  const [repo, scratch] = require('./env').args;
  const { Semantic } = require(repo + '/lib/semantic');
  const root = fs.mkdtempSync(path.join(scratch, 'thread-'));
  const text = (s) => `${s}, avec assez de texte pour vouloir dire quelque chose.`;
  const notes = new Map([['Tarte', 'Une tarte aux pommes'], ['Serveur', 'Un Raspberry Pi']].map(([id, s]) => [id, { id, title: id, content: text(s), tags: [] }]));
  for (let i = 0; i < 300; i++) notes.set('n' + i, { id: 'n' + i, title: 'n' + i, content: text('Note « ' + i + ' »'), tags: [] });
  const vault = { root, searchable: () => notes.values(), getAny: (id) => notes.get(id) };
  const until = async (ok) => { for (const t = Date.now(); !ok();) { if (Date.now() - t > 30e3) throw new Error('trop long : ' + JSON.stringify(sem.status())); await new Promise((r) => setTimeout(r, 10)); } };
  const sem = new Semantic(vault, { cacheDir: path.join(scratch, 'models') });
  await sem.enable();
  await until(() => sem.state === 'ready' || sem.state === 'error');
  assert.deepStrictEqual([sem.state, sem.error, sem.index.size], ['ready', null, 302]);
  assert.strictEqual((await sem.search('un dessert', { limit: 1 }))[0].id, 'Tarte');

  // the index, written piece by piece, is read again whole
  const again = new Semantic(vault, { cacheDir: path.join(scratch, 'models') });
  again._loadIndex();
  assert.strictEqual(again.index.size, 302);
  assert.deepStrictEqual(again.index.get('Tarte'), sem.index.get('Tarte'));
  assert.ok(!fs.existsSync(path.join(sem.indexDir, 'index.json.tmp')));

  // the thread ends (out of memory…): said, the server goes on, and « Activer » starts it again
  notes.set('Casse', { id: 'Casse', title: 'Casse', content: text('PANNE'), tags: [] });
  sem.notesChanged(['Casse']);
  await until(() => sem.state === 'error' && !sem.pumping);
  assert.match(sem.error, /s'est arrêté/);
  await assert.rejects(() => sem.search('x'), /réessaie/);
  notes.delete('Casse');
  await sem.enable();
  await until(() => sem.state === 'ready');
  assert.strictEqual((await sem.search('un dessert', { limit: 1 }))[0].id, 'Tarte');

  // turned off by another PC while notes wait: it stops, without spinning
  fs.writeFileSync(path.join(root, '_brain', 'semantic', 'config.json'), '{"enabled":false}');
  notes.get('Serveur').content = text('Un autre serveur');
  sem.notesChanged(['Serveur']);
  await until(() => sem.state === 'off');
  console.log('semantic thread OK'); // an idle thread does not keep the process alive
}
