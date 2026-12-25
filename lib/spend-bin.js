// Les dépenses que Cortex a supprimées de Mes Dépenses à la demande de l'utilisateur, gardées KEEP_DAYS jours pour être remises
// (lib/spend-drop.js) : `spend-bin.json` des données locales, chiffré en entier par lib/secrets.js, jamais dans le dossier de notes.
// Sans rien pour chiffrer (verrouillé), rien n'est supprimé : `put` échoue avant. Une dépense remise en sort.
'use strict';
const fs = require('fs');
const path = require('path');
const secrets = require('./secrets');
const { replaceFile } = require('./replace-file');

const KEEP_DAYS = 30;
const MAX = 100;
const KEPT = ['id', 'desc', 'note', 'amount', 'category', 'date', 'myShare', 'sharedWith', 'eventId'];

class SpendBin {
  constructor({ dir, now = Date.now }) { Object.assign(this, { file: path.join(dir, 'spend-bin.json'), now, list: null, turn: Promise.resolve() }); }
  async _load() {
    if (!this.list) {
      let raw = null;
      try { raw = fs.readFileSync(this.file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      this.list = raw ? JSON.parse(await secrets.unprotect(raw)) : [];
    }
    return this.list.filter((x) => this.now() - x.at < KEEP_DAYS * 864e5);
  }
  // une écriture à la fois ; la liste ne change en mémoire qu'une fois sur le disque
  _change(of) {
    const run = this.turn.then(async () => {
      const next = of(await this._load()).slice(-MAX);
      secrets.writePrivate(this.file + '.tmp', await secrets.protect(JSON.stringify(next)));
      replaceFile(this.file + '.tmp', this.file);
      this.list = next;
    });
    this.turn = run.catch(() => {});
    return run;
  }
  /** e : la dépense telle que Mes Dépenses la rend */
  put(e, more = {}) { return this._change((l) => [...l.filter((x) => x.e.id !== e.id), { at: this.now(), ...more, e: Object.fromEntries(KEPT.map((k) => [k, e[k] ?? null])) }]); }
  drop(id) { return this._change((l) => l.filter((x) => x.e.id !== id)); }
  /** La plus récente d'abord */
  async all() { await this.turn; return (await this._load()).slice().reverse(); }
}

module.exports = { SpendBin, KEEP_DAYS };
