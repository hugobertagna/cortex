// A file replaced in one go: written whole beside it (tmp), then renamed over it, so a reader never sees half a file and
// the old one stays until the new one is there. Windows refuses that rename now and then (EPERM, sometimes EACCES or
// EBUSY) while an antivirus or the indexer still holds one of the two: seen on capture-once.json, gone 2 ms later. Those
// codes only are tried again, briefly; a full disk (ENOSPC) or a refusal that lasts is thrown as it came. tmp is left
// to the caller. Moving a file of the user is not this (vault.js, history.js).
'use strict';
const fs = require('fs');

const HELD = /^(?:EPERM|EACCES|EBUSY)$/;
const WAITS = [2, 8, 20, 40, 80]; // ms: 150 in all, the server's thread waits
const SOON = [20, 80, 200, 500, 1200]; // 2 s: nobody waits (a folder just unpacked is read by the antivirus for longer)
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function replaceFile(tmp, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(tmp, to); } catch (e) {
      if (!HELD.test(e.code) || i >= WAITS.length) throw e;
      pause(WAITS[i]);
    }
  }
}
async function replaceFileSoon(tmp, to, waits = SOON) {
  for (let i = 0; ; i++) {
    try { return await fs.promises.rename(tmp, to); } catch (e) {
      if (!HELD.test(e.code) || i >= waits.length) throw e;
      await new Promise((r) => { setTimeout(r, waits[i]); });
    }
  }
}

module.exports = { replaceFile, replaceFileSoon, HELD };
