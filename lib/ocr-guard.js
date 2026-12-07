// No network in the threads that read pictures (lib/ocr-worker.js and the Tesseract thread it starts): the engine,
// its WebAssembly core and the language data are files of this PC, and the text of a page never leaves it. If
// something in them tried to fetch a file (a CDN, an update), it fails here instead of going out.
'use strict';

const NO_NET = 'Pas de réseau pour la reconnaissance du texte : tout se fait sur ce PC';

function noNetwork() {
  const refuse = () => { throw new Error(NO_NET); };
  globalThis.fetch = async () => refuse();
  for (const name of ['WebSocket', 'EventSource', 'XMLHttpRequest']) if (name in globalThis) globalThis[name] = undefined;
  const net = require('net');
  net.Socket.prototype.connect = refuse;
  net.connect = refuse; net.createConnection = refuse;
  for (const mod of [require('http'), require('https')]) { mod.request = refuse; mod.get = refuse; }
  const tls = require('tls');
  tls.connect = refuse;
  const dns = require('dns');
  dns.lookup = (host, opts, cb) => (typeof opts === 'function' ? opts : cb)(new Error(NO_NET));
}

module.exports = { noNetwork, NO_NET };
