// A note written on the phone (public/m/note-edit.js): its text changed, a new note, and « Annuler » (10 minutes, once).
// Only the user's own Markdown notes of the folder of notes: never _brain, Moi, a template, a page Cortex generates, a
// plugged folder, nor a file that is online only. Nothing is ever written over: a note changed since it was read is
// answered 409 with the text of the disk; a name already taken becomes « Titre (2) ». Written by vault.write, so the
// version before is in the history. Routes: lib/routes/phone-note.js, all refused to the assistant.
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { isOwnNote } = require('./tasks');
const { GEN_TAG } = require('./hubs');
const { noteName, freeNote, noteContent } = require('./actions');
const { DAILY_RE } = require('../public/journal-cal');

const MAX_TEXT = 300000; // characters: what GET /api/note?text=1 gives whole
const UNDO_MS = 10 * 60e3;
const fail = (message, status = 400, more = {}) => Object.assign(new Error(message), { status, ...more });

/** May this note be written from the phone? (`writable` of GET /api/note?text=1) */
const writable = (n) => Boolean(n) && isOwnNote(n) && !/^(moi|_brain|_templates|\.trash)(\/|$)/i.test(n.id) && n.frontmatter?.generated !== GEN_TAG && n.content.length <= MAX_TEXT;

function textOf(v) {
  if (typeof v !== 'string' || !v.trim()) throw fail('La note est vide : écris quelque chose.');
  if (v.length > MAX_TEXT) throw fail('Ce texte est trop long pour le téléphone : continue sur le PC.', 413);
  return v;
}

class PhoneNotes {
  constructor(vault) { this.vault = vault; this.undos = new Map(); }

  _disk(id) { try { return fs.readFileSync(this.vault.safePath(id), 'utf8'); } catch { return null; } }
  _keep(e) {
    for (const [k, u] of this.undos) if (Date.now() - u.at > UNDO_MS) this.undos.delete(k);
    const undo = crypto.randomBytes(16).toString('hex');
    this.undos.set(undo, { ...e, at: Date.now() });
    return undo;
  }

  /** baseMtime: the version it was read from; aside: the text the user left out of two (kept in the history). */
  async edit({ id, content, baseMtime, aside }) {
    textOf(content);
    if (!Number.isFinite(baseMtime)) throw fail('Recharge la note avant de la modifier.');
    const known = () => { // asked again after the wait below: the note may have moved meanwhile
      const n = this.vault.notes.get(String(id || ''));
      if (!n) throw fail("Cette note n'est plus là : elle a été déplacée ou supprimée.", 404);
      if (n.textStatus) throw fail('Cette note est « en ligne uniquement » : ouvre-la d\'abord sur le PC.', 409);
      if (!writable(n)) throw fail('Cette note ne se modifie pas depuis le téléphone.', 403);
      return n;
    };
    const full = this.vault.safePath(known().id);
    if (await this.vault.cloudCheck().isCloudOnly(full)) throw fail('Cette note est « en ligne uniquement » : ouvre-la d\'abord sur le PC.', 409);
    const n = known();
    const old = this._disk(n.id);
    if (old === null) throw fail("Cette note n'est plus là : elle a été déplacée ou supprimée.", 404);
    if (old === content && typeof aside !== 'string') return { id: n.id, mtime: fs.statSync(full).mtimeMs, same: true }; // sent again, its answer lost
    const made = this.vault.write(n.id, content, { baseMtime, aside: typeof aside === 'string' ? aside : null, force: true });
    return { id: made.id, mtime: made.mtime, undo: this._keep({ id: made.id, content, old }) };
  }

  create({ title, content }) {
    const name = noteName(title);
    if (!name) throw fail('Donne un titre à ta note.');
    if (DAILY_RE.test(name)) throw fail("Une date est le nom d'une note du journal : choisis un autre titre.");
    const text = noteContent({ title: name, body: String(content || '').slice(0, MAX_TEXT + 1).replace(/\r\n?/g, '\n') });
    textOf(text);
    // « idées » is « Idées » on Windows: taken too, wherever this Cortex runs
    const { byId } = this.vault._index();
    const id = freeNote({ notes: this.vault.notes, exists: (x) => this.vault.exists(x) || byId.has(x.toLowerCase()) }, '', name);
    const n = this.vault.write(id, text);
    return { id: n.id, mtime: n.mtime, renamed: id !== name, undo: this._keep({ id: n.id, content: text, old: null }) };
  }

  /** The exact state before: the old text, or the new note in the bin. Refused if the note has changed since. */
  undo(key) {
    const e = this.undos.get(String(key || ''));
    if (!e || Date.now() - e.at > UNDO_MS) throw fail('Trop tard pour annuler ici : la version d\'avant est dans l\'historique, sur le PC.', 404);
    const now = this._disk(e.id);
    if (now !== e.content) throw fail(now === null ? "Cette note n'est plus là : rien à annuler." : 'Cette note a changé depuis : rien n\'est annulé.', 409);
    this.undos.delete(key);
    if (e.old === null) { this.vault.remove(e.id); return { id: e.id, removed: true }; }
    const n = this.vault.write(e.id, e.old, { force: true });
    return { id: n.id, mtime: n.mtime };
  }
}

module.exports = { PhoneNotes, writable, MAX_TEXT, UNDO_MS };
