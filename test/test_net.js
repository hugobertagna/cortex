// The calls to the services while the server is busy (lib/net.js): Node gives each address 250 ms, a loop held longer
// than that sees them all time out (« fetch failed » in the synchronisations of December 2026). And what is tried again.
'use strict';
const assert = require('assert');
const dns = require('dns');
const fs = require('fs');
const http = require('http');
const net = require('net');
const [repo] = require('./env').args;
const { patient, netFetch, causeOf, ATTEMPT_MS } = require(repo + '/lib/net');
const { explain } = require(repo + '/public/errors');

const failed = (...codes) => Object.assign(new TypeError('fetch failed'), { cause: codes.length > 1
  ? Object.assign(new AggregateError(codes.map(([code, address]) => Object.assign(new Error(`connect ${code} ${address}`), { code, address }))), { code: codes[0][0] })
  : Object.assign(new Error('secret-host ' + codes[0][0]), { code: codes[0][0] }) });

(async () => {
  // ---------- a busy loop, a name with an IPv4 address that answers and an IPv6 one that does not ----------
  const web = http.createServer((req, res) => res.end('ok'));
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  const url = `http://service.essai:${web.address().port}/`;
  const lookup = dns.lookup;
  dns.lookup = (host, opts, cb) => (host === 'service.essai' ? fs.stat(__filename, () => cb(null, [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }])) /* like a real answer: between two holds */ : lookup(host, opts, cb));
  let busy = true;
  (function hold() { if (!busy) return; const t = Date.now(); while (Date.now() - t < 350); setImmediate(hold); })();
  const get = () => fetch(url, { headers: { connection: 'close' } }).then((r) => r.text());
  net.setDefaultAutoSelectFamilyAttemptTimeout(250); // what Node does by itself
  const e = await get().then(() => null, (x) => x);
  assert.ok(e, 'the failure of the server, reproduced');
  assert.match(causeOf(e), /ETIMEDOUT \(IPv4\)/);
  assert.ok(!/127\.0\.0\.1|service\.essai/.test(causeOf(e)), 'codes only');
  patient();
  assert.strictEqual(net.getDefaultAutoSelectFamilyAttemptTimeout(), ATTEMPT_MS);
  assert.strictEqual(await get(), 'ok', 'the same loop, the same addresses: answered');
  busy = false;
  dns.lookup = lookup;
  web.close();

  // ---------- tried again: what never left, or a reading cut ----------
  const real = globalThis.fetch;
  const run = async (errors, opts) => {
    let calls = 0;
    globalThis.fetch = async () => { calls++; const x = errors.shift(); if (x) throw x; return 'ok'; };
    const got = await netFetch('https://x/', opts, { waits: [1, 1] }).catch((x) => x);
    return [got === 'ok' ? 'ok' : got.message, calls];
  };
  const both = () => failed(['ETIMEDOUT', '1.2.3.4'], ['ENETUNREACH', '2a00::1']);
  assert.deepStrictEqual(await run([both()], { method: 'POST' }), ['ok', 2], 'never sent: a write too');
  assert.deepStrictEqual(await run([both(), both(), both()]), ['fetch failed', 3], 'three tries, then said');
  assert.deepStrictEqual(await run([failed(['ECONNRESET'])]), ['ok', 2], 'a reading cut');
  assert.deepStrictEqual(await run([failed(['ECONNRESET'])], { method: 'POST' }), ['fetch failed', 1], 'a write cut may have been done: never twice');
  assert.deepStrictEqual(await run([new TypeError('Invalid URL')]), ['Invalid URL', 1]);
  const stop = new AbortController(); stop.abort();
  assert.deepStrictEqual(await run([both()], { signal: stop.signal }), ['fetch failed', 1], 'given up');
  globalThis.fetch = real;

  // ---------- what is said ----------
  assert.strictEqual(causeOf(both()), 'ETIMEDOUT (IPv4), ENETUNREACH (IPv6)');
  assert.strictEqual(causeOf(Object.assign(new Error('x'), { code: 'ENOENT' })), '', 'the disk is not the network');
  assert.strictEqual(causeOf(new Error('Identifiants refusés')), '');
  for (const x of [both(), `fetch failed (${causeOf(both())})`, 'fetch failed', failed(['ECONNRESET'])]) assert.doesNotMatch(explain(x).message, /Internet/, 'the connection is not accused');
  assert.match(explain(failed(['ENOTFOUND'])).message, /Pas de connexion à Internet/);
  assert.match(explain('fetch failed (ENETUNREACH ×2 (IPv4))').message, /Pas de connexion à Internet/);
  console.log('net: OK');
})().catch((e) => { console.error(e); process.exit(1); });
