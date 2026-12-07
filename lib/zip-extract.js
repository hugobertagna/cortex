// Extract a big zip from the disk without loading it in memory and without any dependency: the central
// directory is read from the end of the file, then each wanted entry is inflated in a stream.
// Used to install the Excel / PowerPoint editor (lib/onlyoffice.js), whose archive weighs hundreds of MB.
//   - only "stored" and "deflate" entries, no encryption, zip64 sizes and counts understood;
//   - an entry never lands outside the destination (no "..", no absolute path, no drive letter, no link).
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { winNameProblem } = require('./names');

const EOCD = 0x06054b50; const EOCD64 = 0x06064b50; const LOC64 = 0x07064b50; const CEN = 0x02014b50; const LOC = 0x04034b50;

async function readAt(fh, pos, len) {
  const buf = Buffer.alloc(len);
  let got = 0;
  while (got < len) {
    const { bytesRead } = await fh.read(buf, got, len - got, pos + got);
    if (!bytesRead) throw new Error('Archive tronquée');
    got += bytesRead;
  }
  return buf;
}
const u64 = (buf, off) => { const v = buf.readBigUInt64LE(off); if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Archive trop grosse'); return Number(v); };

/** The entries of the zip: [{ name, method, compSize, size, crc, offset, dir, unix }]. */
async function listZip(fh) {
  const { size } = await fh.stat();
  const tailLen = Math.min(size, 65557); // the end record, after a comment of at most 65535 bytes
  const tail = await readAt(fh, size - tailLen, tailLen);
  let at = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === EOCD) { at = i; break; }
  if (at < 0) throw new Error("Ce n'est pas une archive zip");
  let count = tail.readUInt16LE(at + 10);
  let cdSize = tail.readUInt32LE(at + 12);
  let cdOffset = tail.readUInt32LE(at + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) { // zip64: the real numbers are in another record
    const locAt = at - 20;
    if (locAt < 0 || tail.readUInt32LE(locAt) !== LOC64) throw new Error('Archive zip64 illisible');
    const rec = await readAt(fh, u64(tail, locAt + 8), 56);
    if (rec.readUInt32LE(0) !== EOCD64) throw new Error('Archive zip64 illisible');
    count = u64(rec, 32); cdSize = u64(rec, 40); cdOffset = u64(rec, 48);
  }
  if (cdOffset + cdSize > size) throw new Error('Archive tronquée');
  const cd = await readAt(fh, cdOffset, cdSize);
  const out = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== CEN) throw new Error('Archive abîmée');
    const flags = cd.readUInt16LE(p + 8);
    const nameLen = cd.readUInt16LE(p + 28); const extraLen = cd.readUInt16LE(p + 30); const commentLen = cd.readUInt16LE(p + 32);
    const e = {
      name: cd.toString('utf8', p + 46, p + 46 + nameLen), method: cd.readUInt16LE(p + 10), crc: cd.readUInt32LE(p + 16),
      compSize: cd.readUInt32LE(p + 20), size: cd.readUInt32LE(p + 24), offset: cd.readUInt32LE(p + 42),
      unix: (cd.readUInt16LE(p + 4) >> 8) === 3 ? cd.readUInt32LE(p + 38) >>> 16 : 0, encrypted: Boolean(flags & 1),
    };
    // zip64 extra field: the values that did not fit, in this order
    let x = p + 46 + nameLen; const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = cd.readUInt16LE(x); const len = cd.readUInt16LE(x + 2);
      if (id === 1) {
        let q = x + 4;
        if (e.size === 0xffffffff) { e.size = u64(cd, q); q += 8; }
        if (e.compSize === 0xffffffff) { e.compSize = u64(cd, q); q += 8; }
        if (e.offset === 0xffffffff) { e.offset = u64(cd, q); }
      }
      x += 4 + len;
    }
    e.dir = e.name.endsWith('/');
    out.push(e);
    p = xEnd + commentLen;
  }
  return out;
}

// "a/b/c.js" inside dest, or null when the name would leave it (or is not a plain relative path)
function safeTarget(dest, name) {
  const rel = String(name).replace(/\\/g, '/');
  if (!rel || rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || rel.includes('\0')) return null;
  const parts = rel.split('/').filter((s) => s !== '' && s !== '.');
  // nor a device name of Windows (« CON.js »), nor a control or invisible character (lib/names.js)
  if (!parts.length || parts.some((s) => s === '..' || /[<>:"|?*]/.test(s) || /[. ]$/.test(s) || winNameProblem(s))) return null;
  const full = path.resolve(dest, ...parts);
  const root = path.resolve(dest);
  return full === root || full.startsWith(root + path.sep) ? full : null;
}

/**
 * Extract the entries of `zipFile` under `prefix` (a folder inside the archive, '' for all) into `dest`,
 * the prefix removed. filter(rel): keep this file? onProgress({ files, bytes, totalFiles, totalBytes }).
 * Returns { files, bytes }. A refused entry (unsafe name, link, encrypted, unknown method) throws: nothing is half trusted.
 */
// what an extraction may write at most (the editor weighs a few hundred MB): a zip of a few MB that says more is refused,
// and an entry that inflates past the size it declares is stopped there (zip bomb)
const MAX_EXTRACT = 2 * 1024 * 1024 * 1024;
// passes the bytes on, and fails as soon as there are more than max
function capped(max, name) {
  let n = 0;
  return new Transform({
    transform(chunk, _enc, done) {
      n += chunk.length;
      if (n > max) return done(new Error('Archive refusée : « ' + name + ' » est plus gros que ce que l\'archive annonce'));
      done(null, chunk);
    },
  });
}

async function extractZip(zipFile, dest, { prefix = '', filter = null, onProgress = null, signal = null, maxBytes = MAX_EXTRACT } = {}) {
  const fh = await fs.promises.open(zipFile, 'r');
  try {
    const all = await listZip(fh);
    const pre = prefix ? prefix.replace(/\\/g, '/').replace(/\/?$/, '/') : '';
    const wanted = [];
    for (const e of all) {
      if (e.dir || !e.name.startsWith(pre)) continue;
      const rel = e.name.slice(pre.length);
      if (!rel || (filter && !filter(rel))) continue;
      if ((e.unix & 0o170000) === 0o120000) throw new Error('Lien symbolique refusé dans l\'archive : ' + e.name);
      if (e.encrypted) throw new Error('Archive chiffrée');
      if (e.method !== 0 && e.method !== 8) throw new Error('Compression inconnue dans l\'archive : ' + e.name);
      const target = safeTarget(dest, rel);
      if (!target) throw new Error('Chemin refusé dans l\'archive : ' + e.name);
      wanted.push({ e, rel, target });
    }
    const totalBytes = wanted.reduce((n, w) => n + w.e.size, 0);
    if (totalBytes > maxBytes) throw new Error('Archive refusée : trop volumineuse une fois décompressée');
    let files = 0; let bytes = 0;
    const made = new Set();
    for (const { e, target } of wanted) {
      if (signal?.aborted) throw new Error('Annulé');
      const dir = path.dirname(target);
      if (!made.has(dir)) { await fs.promises.mkdir(dir, { recursive: true }); made.add(dir); }
      const head = await readAt(fh, e.offset, 30);
      if (head.readUInt32LE(0) !== LOC) throw new Error('Archive abîmée : ' + e.name);
      const start = e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
      if (e.compSize === 0) await fs.promises.writeFile(target, Buffer.alloc(0));
      else {
        const src = fs.createReadStream(zipFile, { start, end: start + e.compSize - 1 });
        const out = fs.createWriteStream(target);
        if (e.method === 8) await pipeline(src, zlib.createInflateRaw(), capped(e.size, e.name), out); else await pipeline(src, capped(e.size, e.name), out);
      }
      const st = await fs.promises.stat(target);
      if (st.size !== e.size) throw new Error('Taille inattendue après extraction : ' + e.name);
      files++; bytes += e.size;
      if (onProgress && (files % 50 === 0 || files === wanted.length)) onProgress({ files, bytes, totalFiles: wanted.length, totalBytes });
    }
    return { files, bytes };
  } finally { await fh.close(); }
}

module.exports = { listZip, extractZip, safeTarget, MAX_EXTRACT };
