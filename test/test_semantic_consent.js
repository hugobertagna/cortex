// Search by meaning: on in the vault (synced from another PC) is not enough to download the model on this PC; it
// waits for « Activer ici ». Never loads the model (the fake transformers below fails the test if asked).
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const Module = require('module');
const [repo, scratch] = require('./env').args;
const { Semantic, MODEL_REVISION } = require(repo + '/lib/semantic');

// the model library: counted, never really loaded
let loads = 0;
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === '@huggingface/transformers') {
    loads++;
    return { env: {}, pipeline: async (task, model, opts) => { assert.strictEqual(opts.revision, MODEL_REVISION, 'the revision is given'); return async () => ({ dims: [1, 2], data: new Float32Array([1, 0]) }); } };
  }
  return realLoad.call(this, request, ...rest);
};

const root = fs.mkdtempSync(path.join(scratch, 'sense-'));
const vault = { root, searchable: () => [], getAny: () => null };
const cfg = path.join(root, '_brain', 'semantic', 'config.json');

(async () => {
  // another PC turned it on: the vault says enabled
  fs.mkdirSync(path.dirname(cfg), { recursive: true });
  fs.writeFileSync(cfg, JSON.stringify({ enabled: true }));
  const sem = new Semantic(vault, { cacheDir: path.join(scratch, 'models') });
  assert.strictEqual(sem.enabled, true);
  assert.strictEqual(sem.here, false, 'never agreed on this PC');
  await sem.start(); // what the server does at start when the vault says « enabled »
  assert.strictEqual(loads, 0, 'nothing downloaded without a click on this PC');
  assert.strictEqual(sem.state, 'off');
  const st = sem.status();
  assert.deepStrictEqual([st.enabled, st.here, st.state], [true, false, 'off'], 'the page offers « Activer ici »');
  await assert.rejects(() => sem.search('x'), /pas encore activée sur ce PC/);
  // nothing of this PC in the vault: the consent is in the local data
  assert.deepStrictEqual(fs.readdirSync(path.dirname(cfg)), ['config.json']);

  // « Activer ici »: this PC agrees, the model loads
  await sem.enable();
  assert.strictEqual(sem.here, true);
  assert.strictEqual(loads, 1);
  assert.ok(fs.existsSync(path.join(sem.indexDir, 'consent.json')));
  assert.deepStrictEqual(fs.readdirSync(path.dirname(cfg)), ['config.json'], 'the vault is the same on every PC');

  // « désactiver »: off for the vault, and this PC withdraws its agreement
  sem.disable();
  assert.strictEqual(sem.here, false);

  // a PC that built its index before this agreement existed: it had clicked, it keeps working
  const root2 = fs.mkdtempSync(path.join(scratch, 'sense2-'));
  const v2 = { root: root2, searchable: () => [], getAny: () => null };
  fs.mkdirSync(path.join(root2, '_brain', 'semantic'), { recursive: true });
  fs.writeFileSync(path.join(root2, '_brain', 'semantic', 'config.json'), JSON.stringify({ enabled: true }));
  const old = new Semantic(v2, { cacheDir: path.join(scratch, 'models') });
  fs.mkdirSync(old.indexDir, { recursive: true });
  fs.writeFileSync(path.join(old.indexDir, 'index.json'), '{}');
  assert.strictEqual(old.here, true);

  // the page shows « Activer ici » for this state
  const page = fs.readFileSync(path.join(repo, 'public', 'app', 'search.js'), 'utf8');
  assert.ok(/st\.enabled && st\.here === false/.test(page) && page.includes('Activer ici'));
  console.log('semantic consent OK');
})().catch((e) => { console.error(e); process.exit(1); });
