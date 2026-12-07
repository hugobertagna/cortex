// No network in the threads that read pictures (lib/ocr-worker.js and the Tesseract thread it starts): the engine,
// its WebAssembly core and the language data are files of this PC, and the text of a page never leaves it. If
// something in them tried to fetch a file (a CDN, an update), it fails here instead of going out: fetch, the Web
// sockets, http / https / http2, net / tls, UDP (dgram), DNS (callbacks, promises, resolvers), a program started
// (child_process), and a new thread that would not close the network itself (worker_threads: only the scripts given).
'use strict';
const path = require('path');

const NO_NET = 'Pas de réseau pour la reconnaissance du texte : tout se fait sur ce PC';

// workers: the scripts this thread may start as threads (each one calls noNetwork() itself first)
function noNetwork({ workers = [] } = {}) {
  const refuse = () => { throw new Error(NO_NET); };
  // a callback API: the error goes to the callback, when there is one
  const refuseCb = (...args) => { const cb = args.reverse().find((a) => typeof a === 'function'); if (cb) { process.nextTick(cb, new Error(NO_NET)); return undefined; } return refuse(); };
  const refuseAsync = async () => refuse();
  globalThis.fetch = refuseAsync;
  for (const name of ['WebSocket', 'EventSource', 'XMLHttpRequest']) if (name in globalThis) globalThis[name] = undefined;
  const net = require('net');
  net.Socket.prototype.connect = refuse;
  net.connect = refuse; net.createConnection = refuse;
  for (const mod of [require('http'), require('https')]) { mod.request = refuse; mod.get = refuse; }
  require('http2').connect = refuse;
  const tls = require('tls');
  tls.connect = refuse;
  const dgram = require('dgram');
  dgram.createSocket = refuse;
  dgram.Socket.prototype.send = refuse;
  dgram.Socket.prototype.connect = refuse;
  // DNS: every way to ask a name server or the system's resolver
  const dns = require('dns');
  const asks = (k) => k === 'lookup' || k === 'lookupService' || k === 'reverse' || k.startsWith('resolve');
  for (const k of Object.keys(dns)) if (typeof dns[k] === 'function' && asks(k)) dns[k] = refuseCb;
  for (const k of Object.getOwnPropertyNames(dns.Resolver.prototype)) if (asks(k)) dns.Resolver.prototype[k] = refuseCb;
  const dnsp = dns.promises;
  for (const k of Object.keys(dnsp)) if (typeof dnsp[k] === 'function' && asks(k)) dnsp[k] = refuseAsync;
  for (const k of Object.getOwnPropertyNames(dnsp.Resolver.prototype)) if (asks(k)) dnsp.Resolver.prototype[k] = refuseAsync;
  // no program started from here (it would have the network)
  const cp = require('child_process');
  for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[k] = refuse;
  // a thread starts with a fresh network: only the scripts that close it themselves
  const wt = require('worker_threads');
  const allowed = new Set(workers.map((f) => path.resolve(f)));
  const Base = wt.Worker;
  wt.Worker = class GuardedWorker extends Base {
    constructor(file, opts = {}) {
      const f = file instanceof URL ? require('url').fileURLToPath(file) : String(file);
      if (opts.eval || !allowed.has(path.resolve(f))) throw new Error(NO_NET);
      super(file, opts);
    }
  };
}

module.exports = { noNetwork, NO_NET };
