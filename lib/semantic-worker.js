// The thread where the embedding model runs (lib/semantic.js starts it): onnxruntime computes in the thread that calls
// it, half a second to several seconds per batch, hours for a whole mailbox. In the server's own thread, every request
// and every connection waited behind it (« fetch failed » in the synchronisations). Half of the processors at most:
// the server keeps the others.
// Messages: { load: { model, dtype, revision, cacheDir } } -> { progress: { loaded, total } } ..., { loaded: true } or { failed }
//           { id, texts } -> { id, data: Float32Array, dims } or { id, error }
'use strict';
const os = require('os');
const { parentPort } = require('worker_threads');

let extractor = null;

async function load({ model, dtype, revision, cacheDir }) {
  const { pipeline, env } = require('@huggingface/transformers');
  env.cacheDir = cacheDir;
  const files = new Map();
  let told = 0;
  extractor = await pipeline('feature-extraction', model, {
    dtype, revision,
    session_options: { intraOpNumThreads: Math.max(1, Math.floor(os.cpus().length / 2)), interOpNumThreads: 1 },
    progress_callback: (p) => {
      if (p.status !== 'progress' || !p.total) return;
      files.set(p.file, [p.loaded, p.total]);
      if (Date.now() - told < 300) return;
      told = Date.now();
      let loaded = 0; let total = 0;
      for (const [l, t] of files.values()) { loaded += l; total += t; }
      parentPort.postMessage({ progress: { loaded, total } });
    },
  });
}

parentPort.on('message', async (msg) => {
  if (msg.load) {
    try { await load(msg.load); parentPort.postMessage({ loaded: true }); } catch (e) { parentPort.postMessage({ failed: String(e?.message || e) }); }
    return;
  }
  try {
    const out = await extractor(msg.texts, { pooling: 'mean', normalize: true });
    const data = Float32Array.from(out.data);
    parentPort.postMessage({ id: msg.id, data, dims: [...out.dims] }, [data.buffer]);
  } catch (e) { parentPort.postMessage({ id: msg.id, error: String(e?.message || e) }); }
});
