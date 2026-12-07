// Zip layer shared by the Office code: read the parts of a .docx/.xlsx/.pptx and rewrite a few of
// them while every other part stays byte for byte what it was (no extra dependency, Node's zlib).
// ZIP64 is not handled: Office files stay far below 4 GB (Cortex caps documents at 40 MB).
'use strict';
const zlib = require('zlib');

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const SIG_DESCRIPTOR = 0x08074b50;

// A zip of a few MB can hold gigabytes once inflated (zip bomb): every part read is capped, and so is the whole
// of what one archive gives. Over a limit, readRaw throws an error marked { code: 'CORTEX_LIMIT' }: the file is
// then known as unreadable on this PC (lib/vault.js keeps that until the file changes), never a crash of the server.
const PART_MAX = 64 * 1024 * 1024; // one part (word/document.xml, a sheet...)
const TOTAL_MAX = 200 * 1024 * 1024; // all the parts read from one archive
const limitError = (msg) => Object.assign(new Error(msg), { code: 'CORTEX_LIMIT' });
const isLimitError = (e) => e?.code === 'CORTEX_LIMIT';

// CRC-32 (zlib.crc32 only exists from Node 22)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// central directory: one record per entry, sizes and CRC always taken from here
function parseDirectory(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('fichier abîmé ou pas un document Office');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Error('archive ZIP64 non gérée');
  const comment = buf.subarray(eocd + 22, eocd + 22 + buf.readUInt16LE(eocd + 20));
  const dirStart = p;
  const bad = (why) => new Error('archive abîmée : ' + why);
  const entries = new Map();
  for (let k = 0; k < count; k++) {
    if (p + 46 > eocd || buf.readUInt32LE(p) !== SIG_CENTRAL) throw new Error('archive abîmée : répertoire central illisible');
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    if (p + 46 + nlen + xlen + clen > eocd) throw bad('répertoire central tronqué');
    const e = {
      flags: buf.readUInt16LE(p + 8),
      method: buf.readUInt16LE(p + 10),
      time: buf.readUInt16LE(p + 12),
      date: buf.readUInt16LE(p + 14),
      crc: buf.readUInt32LE(p + 16),
      csize: buf.readUInt32LE(p + 20),
      usize: buf.readUInt32LE(p + 24),
      local: buf.readUInt32LE(p + 42),
      record: buf.subarray(p, p + 46 + nlen + xlen + clen),
    };
    if (e.csize === 0xffffffff || e.usize === 0xffffffff || e.local === 0xffffffff) throw new Error('archive ZIP64 non gérée');
    // the local header and the data must sit before the central directory
    if (e.local + 30 > dirStart || buf.readUInt32LE(e.local) !== SIG_LOCAL) throw bad('en-tête local illisible');
    const dataAt = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    if (dataAt + e.csize > dirStart) throw bad('données hors du répertoire');
    entries.set(buf.toString('utf8', p + 46, p + 46 + nlen), e);
    p += 46 + nlen + xlen + clen;
  }
  if (entries.size !== count) throw new Error('archive abîmée : répertoire central incomplet');
  return { entries, comment };
}

function readZip(buf, { partMax = PART_MAX, totalMax = TOTAL_MAX } = {}) {
  const { entries } = parseDirectory(buf);
  let spent = 0; // bytes given by this archive so far
  const dataStart = (e) => e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
  const readRaw = (name) => {
    const e = entries.get(name);
    if (!e) return null;
    if (e.flags & 1) throw new Error('document protégé par mot de passe');
    const start = dataStart(e);
    const data = buf.subarray(start, start + e.csize);
    if (e.method !== 0 && e.method !== 8) throw new Error('compression non gérée');
    // the size the archive declares first (cheap), then the real one: a declared size can lie
    const room = Math.min(partMax, totalMax - spent);
    if (e.usize > partMax) throw limitError('document trop volumineux une fois décompressé (partie « ' + name + ' »)');
    if (e.usize > room) throw limitError('document trop volumineux une fois décompressé');
    let out;
    if (e.method === 0) out = Buffer.from(data);
    else {
      try { out = zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, room) }); } catch (err) {
        if (err?.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) throw limitError('document trop volumineux une fois décompressé');
        throw err;
      }
    }
    if (out.length > room) throw limitError('document trop volumineux une fois décompressé');
    spent += out.length;
    return out;
  };
  const read = (name) => { const b = readRaw(name); return b == null ? null : b.toString('utf8'); };
  return { names: [...entries.keys()], read, readRaw };
}

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };

function dosNow() {
  const d = new Date();
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

// changes: name -> string | Buffer (replace or add) | null (remove). Untouched entries are copied
// as they are (local header, compressed data, central record); the others are deflated anew.
function patchZip(buf, changes) {
  const { entries, comment } = parseDirectory(buf);
  const out = [];
  const central = [];
  let pos = 0;
  const push = (b) => { out.push(b); pos += b.length; };

  const writeNew = (name, content, old) => {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const packed = zlib.deflateRawSync(raw);
    const now = old ? { time: old.time, date: old.date } : dosNow();
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(raw);
    const common = [u16(20), u16(0x0800), u16(8), u16(now.time), u16(now.date), u32(crc), u32(packed.length), u32(raw.length), u16(nameBuf.length), u16(0)];
    const offset = pos;
    push(Buffer.concat([u32(SIG_LOCAL), ...common, nameBuf, packed]));
    central.push(Buffer.concat([u32(SIG_CENTRAL), u16(20), ...common, u16(0), u16(0), u16(0), u32(0), u32(offset), nameBuf]));
  };

  for (const [name, e] of entries) {
    if (!changes.has(name)) {
      if (buf.readUInt32LE(e.local) !== SIG_LOCAL) throw new Error('fichier abîmé ou pas un document Office');
      const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
      const offset = pos;
      push(buf.subarray(e.local, start + e.csize));
      // a data descriptor (flag bit 3) follows the data: rewrite it from the central directory
      if (e.flags & 8) push(Buffer.concat([u32(SIG_DESCRIPTOR), u32(e.crc), u32(e.csize), u32(e.usize)]));
      const rec = Buffer.from(e.record);
      rec.writeUInt32LE(offset, 42);
      central.push(rec);
    } else if (changes.get(name) !== null) {
      writeNew(name, changes.get(name), e);
    }
  }
  for (const [name, content] of changes) {
    if (content !== null && !entries.has(name)) writeNew(name, content, null);
  }

  const dirStart = pos;
  for (const c of central) push(c);
  const dirSize = pos - dirStart;
  push(Buffer.concat([u32(SIG_EOCD), u16(0), u16(0), u16(central.length), u16(central.length), u32(dirSize), u32(dirStart), u16(comment.length), comment]));
  return Buffer.concat(out);
}

const XML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const escXml = (s) => String(s).replace(/[&<>"']/g, (c) => XML_ESC[c]);

module.exports = { readZip, patchZip, escXml, isLimitError, limitError, PART_MAX, TOTAL_MAX };
