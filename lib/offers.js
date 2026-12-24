// « Je l'ajoute à ton agenda ? » is asked once per appointment, whatever the conversation, even after a restart. What is
// kept (agenda-offers.json of the local data, never in the notes folder) names nothing: prints of the day with its hour,
// and of the day with each word of the title, made with a key drawn on this PC.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataDir } = require('./items');
const { replaceFile } = require('./replace-file');
const D = require('./direct');

const MAX = 300;
// words that several appointments of a day may share
const COMMON = new Set('rendez rdv repas dejeuner diner manger cours reunion soiree visite train'.split(' '));

class Offers {
  constructor(vault) {
    this.file = path.join(dataDir(vault.root), 'agenda-offers.json');
    this.key = ''; this.seen = null;
  }
  _load() {
    if (this.seen) return;
    let j = {};
    try { j = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* none yet, or unreadable: asked again at worst */ }
    this.key = typeof j.key === 'string' && j.key.length === 32 ? j.key : crypto.randomBytes(16).toString('hex');
    this.seen = (Array.isArray(j.seen) ? j.seen : []).filter((x) => x && Array.isArray(x.words)).slice(-MAX);
  }
  _print(...parts) { return crypto.createHmac('sha256', this.key).update(parts.join('|')).digest('hex').slice(0, 20); }
  // hour: '' when it is not known
  _of({ day, hour, title }) {
    const all = D.words(title); const own = all.filter((w) => !COMMON.has(w));
    return { at: hour ? this._print(day, hour) : '', words: (own.length ? own : all).map((w) => this._print(day, 'w', w)) };
  }
  /** Already asked about: that day at that hour, or that day under a name that says as much. */
  has(ev) {
    this._load();
    const x = this._of(ev);
    const within = (a, b) => a.length > 0 && a.every((w) => b.includes(w));
    return this.seen.some((y) => (x.at && x.at === y.at) || within(x.words, y.words) || within(y.words, x.words));
  }
  add(ev) {
    this._load();
    this.seen = [...this.seen, this._of(ev)].slice(-MAX);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify({ key: this.key, seen: this.seen }), { mode: 0o600 });
      replaceFile(this.file + '.tmp', this.file);
    } catch (e) { console.error('[agenda]', e.code || e.message); }
  }
}

module.exports = { Offers };
