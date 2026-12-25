// The captures of the server's browser an answer shows: the picture the tool gave (its bytes, never a path the model
// wrote), kept with its conversation in the local data, and served to the user only, by its conversation and its number.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ID: CHAT } = require('./chats');

const MAX_BYTES = 6 * 1024 * 1024;
const MAX_PER_CHAT = 12; // the oldest go first
const NAME = /^[0-9a-f]{24}$/;
const KINDS = [
  { ext: 'jpg', type: 'image/jpeg', is: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', type: 'image/png', is: (b) => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) },
  { ext: 'webp', type: 'image/webp', is: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
];

class Shots {
  constructor(dir) { this.dir = path.join(dir, 'chat-shots'); }

  _of(chat) { return CHAT.test(String(chat || '')) ? path.join(this.dir, String(chat)) : null; }

  /** The bytes of one capture -> its number, or null when it is not a picture (or too big, or not a conversation kept). seal (lib/chat-seal.js): written encrypted, or not at all. */
  save(chat, bytes, seal = null) {
    const dir = this._of(chat);
    if (!dir || !Buffer.isBuffer(bytes) || bytes.length < 12 || bytes.length > MAX_BYTES) return null;
    const kind = KINDS.find((k) => k.is(bytes));
    if (!kind) return null;
    const id = crypto.randomBytes(12).toString('hex');
    const hidden = seal && seal.seal(bytes.toString('base64'), `${chat}|${id}`);
    if (seal && !hidden) return null;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, `${id}.${seal ? 'sealed' : kind.ext}`), hidden || bytes, { flag: 'wx', mode: 0o600 });
    const age = (f) => { try { return fs.statSync(path.join(dir, f)).mtimeMs; } catch { return 0; } };
    const all = fs.readdirSync(dir).map((f) => [f, age(f)]).sort((a, b) => b[1] - a[1]);
    for (const [f] of all.slice(MAX_PER_CHAT)) if (!f.startsWith(id)) fs.rmSync(path.join(dir, f), { force: true });
    return id;
  }

  /** { type, bytes } of a capture of this conversation, or null (gone, or encrypted while Cortex is locked). */
  read(chat, id, seal = null) {
    const dir = this._of(chat);
    if (!dir || !NAME.test(String(id || ''))) return null;
    for (const k of KINDS) {
      try { return { type: k.type, bytes: fs.readFileSync(path.join(dir, `${id}.${k.ext}`)) }; } catch { /* not this kind */ }
    }
    try {
      const bytes = Buffer.from(seal.open(fs.readFileSync(path.join(dir, `${id}.sealed`), 'utf8'), `${chat}|${id}`), 'base64');
      return { type: KINDS.find((k) => k.is(bytes)).type, bytes };
    } catch { /* absent, or locked */ }
    return null;
  }

  remove(chat) { const dir = this._of(chat); if (dir) fs.rmSync(dir, { recursive: true, force: true }); }

  /** The captures of the conversations that are gone (kept: lib/chats.js holds this one). */
  prune(kept) {
    let list = [];
    try { list = fs.readdirSync(this.dir); } catch { return; }
    for (const c of list) if (CHAT.test(c) && !kept(c)) this.remove(c);
  }
}

module.exports = { Shots, MAX_BYTES, MAX_PER_CHAT };
