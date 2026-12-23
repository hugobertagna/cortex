// The network calls of Cortex to the services (Google, Microsoft, iCloud, iCal links), for all of them:
//  - patient(): Node gives each address of a site 250 ms to answer, then tries the next one. A server busy for longer
//    than that (a big index read or written) sees every address « time out » although the network is fine, and the last
//    ones, IPv6, have no route on many networks: « fetch failed ». 2,5 s each instead; a dead address only costs that wait.
//  - netFetch(): fetch, tried again twice when the connection was never made (nothing was sent: safe for a write too),
//    or cut while reading.
//  - causeOf(): why a call failed, for the log: codes only, never an address, a token nor a text of the service.
'use strict';
const net = require('net');
const { causeCodes } = require('../public/errors');

const ATTEMPT_MS = 2500;
function patient() {
  if (net.getDefaultAutoSelectFamilyAttemptTimeout() < ATTEMPT_MS) net.setDefaultAutoSelectFamilyAttemptTimeout(ATTEMPT_MS);
}

// the connection was never made: the request did not leave
const NOT_SENT = new Set(['ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT']);
const CUT = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET']);
const READS = new Set(['GET', 'HEAD', 'PROPFIND', 'REPORT']);
const WAITS = [1000, 3000];

/** fetch(url, opts), with a new try after a passing failure of the network. The signal of opts covers all the tries. */
async function netFetch(url, opts = {}, { waits = WAITS } = {}) {
  for (let i = 0; ; i++) {
    try { return await fetch(url, opts); } catch (e) {
      const codes = causeCodes(e);
      const again = codes.length && (codes.every((c) => NOT_SENT.has(c))
        || (READS.has(String(opts.method || 'GET').toUpperCase()) && codes.every((c) => NOT_SENT.has(c) || CUT.has(c))));
      if (!again || i >= waits.length || opts.signal?.aborted) throw e;
      await new Promise((r) => {
        const done = () => { clearTimeout(t); opts.signal?.removeEventListener('abort', done); r(); };
        const t = setTimeout(done, waits[i]);
        opts.signal?.addEventListener('abort', done, { once: true });
      });
      if (opts.signal?.aborted) throw e;
    }
  }
}

/** « ETIMEDOUT ×3 (IPv4), ENETUNREACH ×2 (IPv6) », or '' when it is not a failure of the network. */
function causeOf(e) {
  if (e?.name === 'TimeoutError') return 'délai dépassé';
  const count = new Map();
  // a code of the disk (ENOENT) is not the network's
  for (const c of causeCodes(e, { family: true })) if (NOT_SENT.has(c.split(' ')[0]) || CUT.has(c.split(' ')[0]) || c.startsWith('UND_ERR_')) count.set(c, (count.get(c) || 0) + 1);
  return [...count].map(([c, n]) => { const [code, fam] = c.split(' '); return code + (n > 1 ? ` ×${n}` : '') + (fam ? ` (${fam})` : ''); }).join(', ');
}

// how long the server's loop was held since the last call: a failure of the network with a long hold is Cortex's own doing
let held = null;
function loopHeld() {
  if (!held) { held = require('perf_hooks').monitorEventLoopDelay({ resolution: 20 }); held.enable(); return 0; }
  const ms = Math.round(held.max / 1e6);
  held.reset();
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

module.exports = { patient, netFetch, causeOf, loopHeld, ATTEMPT_MS };
