// The thread of Tesseract (tesseract.js runs its engine in a worker of its own): the same script as tesseract.js's,
// after the network is closed in this thread too (lib/ocr-guard.js).
'use strict';
require('./ocr-guard').noNetwork();
// in the packaged app, tesseract.js is unpacked next to app.asar, like pdf.js (lib/pdf.js)
let script = require.resolve('tesseract.js/src/worker-script/node/index.js');
const unpacked = script.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
if (unpacked !== script && require('fs').existsSync(unpacked)) script = unpacked;
require(script);
