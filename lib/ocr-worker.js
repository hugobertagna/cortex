// The thread where text is recognized (lib/ocr.js starts it, one file at a time): it opens the picture or the
// pages of the PDF (lib/ocr-images.js), and gives them to Tesseract (tesseract.js, in a thread of its own). Nothing
// here uses the network (lib/ocr-guard.js): the engine and the language data are files of this PC.
// Messages: { type: 'job', id, kind: 'image' | 'pdf', file, pages, langPath, langs }
//   -> { id, progress: { done, total } } ..., then { id, result: { text } | { pages: { n: text } } } or { id, error }
'use strict';
const path = require('path');
const { parentPort } = require('worker_threads');
require('./ocr-guard').noNetwork({ workers: [path.join(__dirname, 'ocr-tess-worker.js')] }); // Tesseract's thread, which closes it too
const { imageFile, pdfPageImages } = require('./ocr-images');

let tess = null; // { key, worker }: kept between files, the server ends this thread when it has nothing left to read

async function engine(langPath, langs) {
  const key = langPath + '|' + langs;
  if (tess && tess.key === key) return tess.worker;
  if (tess) await tess.worker.terminate().catch(() => {});
  const T = require('tesseract.js');
  const worker = await T.createWorker(langs, T.OEM.LSTM_ONLY, {
    workerPath: path.join(__dirname, 'ocr-tess-worker.js'), // tesseract.js's own thread script, network closed
    langPath, // the folder installed by lib/ocr.js: never a CDN
    gzip: false, // the .traineddata files as downloaded
    cacheMethod: 'none', // nothing written next to the program (tesseract.js would copy the languages into the current folder)
  });
  // the pictures given carry no reliable resolution (a phone photo, a page of a PDF): the usual one of a scan, which
  // also keeps Tesseract from writing « Invalid resolution » in the server's log for each page
  await worker.setParameters({ user_defined_dpi: '300' });
  tess = { key, worker };
  return worker;
}

const textOf = async (worker, png) => String((await worker.recognize(png)).data.text || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

parentPort.on('message', async (msg) => {
  if (msg?.type !== 'job') return;
  const { id } = msg;
  try {
    const worker = await engine(msg.langPath, msg.langs);
    if (msg.kind === 'image') {
      const png = await imageFile(msg.file);
      parentPort.postMessage({ id, result: { text: png ? await textOf(worker, png) : '' } });
      return;
    }
    const pages = {};
    let done = 0;
    parentPort.postMessage({ id, progress: { done, total: msg.pages.length } });
    for await (const { page, pngs } of pdfPageImages(msg.file, msg.pages)) {
      const parts = [];
      for (const png of pngs) parts.push(await textOf(worker, png));
      pages[page] = parts.filter(Boolean).join('\n\n');
      parentPort.postMessage({ id, progress: { done: ++done, total: msg.pages.length } });
    }
    parentPort.postMessage({ id, result: { pages } });
  } catch (e) {
    parentPort.postMessage({ id, error: String(e?.message || e) });
  }
});
