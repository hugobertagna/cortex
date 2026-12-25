// A mail the user archived or put in the trash is done by the server, even when the page that asked has left (PC closed,
// phone locked): the mailbox being synchronized refused it, and nobody asked again. Two things are kept, on disk
// (tidy-later.json of the local data, never in the vault), one per mail:
//   wait: its mailbox was busy. Done once, at the end of that sync (lib/accounts.js sync); meanwhile the mail is out of
//         the list, as the user left it.
//   why:  the mailbox refused. Nothing is tried again by itself: the Mails screen says it, with « Réessayer », until a
//         page has shown it (seen).
// Only what the user asked is here, and only « archive » and « trash » (the trash of the mailbox, never for good).
'use strict';
const fs = require('fs');
const path = require('path');
const { explain } = require('../public/errors.js');
const { writePrivate } = require('./secrets');
const { replaceFile } = require('./replace-file');

const OPS = new Set(['archive', 'trash']);

class TidyLater {
  constructor({ dir, accounts, vault, log = () => {} }) {
    this.file = path.join(dir, 'tidy-later.json');
    Object.assign(this, { accounts, vault, log });
    this.kept = new Map(); // mail id -> { op, wait: true } | { op, why }
    try {
      for (const [id, k] of Object.entries(JSON.parse(fs.readFileSync(this.file, 'utf8')))) if (OPS.has(k?.op) && (k.wait || k.why)) this.kept.set(id, k);
    } catch { /* nothing kept yet */ }
    accounts.later = this;
  }
  _set(id, k) {
    if (k) this.kept.set(id, k); else if (!this.kept.delete(id)) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      writePrivate(this.file + '.tmp', JSON.stringify(Object.fromEntries(this.kept)));
      replaceFile(this.file + '.tmp', this.file);
    } catch (e) { console.error('tidy later:', e.code || e.message); } // kept in memory while Cortex runs
  }
  async _do(it, op, opts) {
    const was = this.kept.get(it.id); // asked otherwise in the meantime (archived, then the trash): that one stays
    const keep = (k) => { if (this.kept.get(it.id) === was) this._set(it.id, k); };
    try {
      const { done } = await this.accounts.tidy(it.source, op, [it], opts);
      keep(null);
      if (done) this.log({ what: `mails : ${op}`, count: done });
      return done;
    } catch (e) {
      if (opts?.synced || !e.busy) keep({ op, why: explain(e.message).message });
      throw e;
    }
  }
  /** The user's click. -> { done } or { later: true }: its mailbox is busy, it will be done when it is free. */
  async ask(it, op) {
    const { accounts } = this;
    // marked as read: nothing to keep, and it says nothing of an archive that waits. A mailbox Cortex cannot tidy says why
    // at once: trying again would not help
    if (!OPS.has(op) || !accounts.list().find((a) => a.id === it.source)?.tidy) {
      const { done } = await accounts.tidy(it.source, op, [it]);
      if (done) this.log({ what: `mails : ${op}`, count: done });
      return { done };
    }
    if (accounts.running.has(it.source)) {
      this._set(it.id, { op, wait: true });
      return { later: true };
    }
    return { done: await this._do(it, op) };
  }
  /** One mail of this mailbox that waits, or undefined. */
  next(source) {
    for (const [id, k] of this.kept) {
      if (!k.wait) continue;
      const it = this.vault.items.get(id);
      if (it?.source === source) return it;
    }
  }
  /** The mailbox is free: never throws, and the mail no longer waits after it. */
  async run(it) {
    try { await this._do(it, this.kept.get(it.id).op, { synced: true }); } catch { /* kept with its reason */ }
  }
  /** Out of the list, though its mailbox does not know yet. all: the list of every mail, archived ones included. */
  hides(id, all) {
    const k = this.kept.get(id);
    return Boolean(k?.wait && (k.op === 'trash' || !all));
  }
  /** What did not work and no page has shown. */
  undone() {
    return [...this.kept].map(([id, k]) => ({ id, op: k.op, why: k.why, mail: this.vault.items.get(id)?.mail }))
      .filter((k) => k.why && k.mail && !(k.op === 'archive' && k.mail.archived)) // gone, or done since from elsewhere
      .map(({ mail, ...k }) => ({ ...k, subject: mail.subject }));
  }
  seen(id) { if (this.kept.get(id)?.why) this._set(id, null); }
}

module.exports = { TidyLater };
