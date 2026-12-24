// The question being answered, kept until its answer is recorded (lib/chats.js, lib/routes/ai.js): Cortex stopped in the
// middle (a restart, a crash), it is found again in its conversation, « interrupted », and the phone offers to ask it once
// more; not when something had already been written, which is known here too, so nothing is done twice.
// One file per conversation in chats-open/ of the local data, erased when the answer ends. Encrypted like an exchange about
// the money wherever Cortex encrypts (lib/chat-seal.js): nobody knows yet what the answer will be about.
'use strict';
const fs = require('fs');
const path = require('path');
const { replaceFile } = require('./replace-file');

const CUT = 'Cortex s\'est arrêté pendant sa réponse.';
const OLD_MS = 30 * 60e3; // no answer lasts that long: whatever process holds it, it is over

const alive = (pid) => { if (!(Number.isInteger(pid) && pid > 0)) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

class OpenChats {
  constructor(dir, chats) { this.dir = path.join(dir, 'chats-open'); this.chats = chats; this.mine = new Map(); }

  /** { q, said, retry, money } → { wrote(), money(), end() }. Never waits, never throws: the answer does not depend on it. */
  begin(id, turn) {
    const key = Symbol('answer');
    const v = { at: Date.now(), pid: process.pid, turn: { q: String(turn.q || ''), ...(turn.said ? { said: true } : {}) }, ...(turn.retry ? { retry: true } : {}), money: Boolean(turn.money) };
    this.recover(id); // the one before, cut too
    this.mine.set(id, key);
    const live = () => this.mine.get(id) === key;
    let ready = false; // the key read, or known to be missing: before that, it would go in clear
    const save = () => { try { if (ready && live()) this._save(id, v); } catch (e) { console.error('[chats]', e.message); } };
    const { seal } = this.chats;
    const go = () => { ready = true; save(); };
    seal.ready({ create: true }).then(go, go);
    return {
      wrote: () => { if (!v.turn.wrote) { v.turn.wrote = true; save(); } },
      money: () => { if (!v.money) { v.money = true; save(); } }, // read meanwhile: encrypted in the conversation too
      end: () => { if (live()) { this.mine.delete(id); this._drop(id); } },
    };
  }

  _save(id, { turn, ...v }) {
    const { seal } = this.chats;
    const sealed = seal.seal(turn, `${id}|open|${v.at}`);
    if (!sealed && (seal.shut || v.money)) return; // never in clear
    fs.mkdirSync(this.dir, { recursive: true });
    const f = path.join(this.dir, id + '.json');
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...v, ...(sealed ? { sealed } : { turn }) }), { mode: 0o600 });
    replaceFile(tmp, f);
  }
  _drop(id) { try { fs.unlinkSync(path.join(this.dir, id + '.json')); } catch { /* never written */ } }

  /** The questions whose Cortex has stopped go to their conversation, as a failed answer. Locked: later. */
  recover(only) {
    let files = [];
    try { files = fs.readdirSync(this.dir).filter((f) => /^[a-z0-9]+\.json$/.test(f)); } catch { return; }
    for (const f of files) {
      const id = f.slice(0, -5);
      if (this.mine.has(id) || (only && id !== only)) continue;
      let v = null;
      try { v = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8')); } catch { /* unreadable: erased below */ }
      if (v && v.pid !== process.pid && Date.now() - v.at < OLD_MS && alive(v.pid)) continue; // another Cortex of this PC is answering
      const { seal } = this.chats;
      if (v?.sealed && (seal.shut || !seal.key)) continue;
      const turn = v?.sealed ? seal.open(v.sealed, `${id}|open|${v.at}`) : v?.turn;
      try {
        if (turn?.q) this.chats.record(id, { ...turn, a: '', error: CUT }, { hidden: v.money, retry: v.retry });
        this._drop(id);
      } catch (e) { console.error('[chats]', e.message); }
    }
  }
  remove(id) { this.mine.delete(id); this._drop(id); }
}

module.exports = { OpenChats, CUT };
