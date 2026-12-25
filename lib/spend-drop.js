// « Supprime la dépense du resto d'hier », « remets-la », « annule la dernière dépense » : une dépense de Mes Dépenses retirée, ou
// remise, par les mots de l'utilisateur. Lu sans modèle (readDrop, readBack : purs) ; appelé par lib/spend-say.js.
// - Supprimer est toujours redit (« Je supprime …, de Mes Dépenses ? »), puis un seul oui. Même porte que l'écran (`remove` de
//   lib/money.js) : relue juste avant, rien si elle a changé. Gardée 30 jours par lib/spend-bin.js avant de partir.
// - Remettre : dix secondes, la même, photo et lien de banque compris ; ensuite, une nouvelle avec tout ce qu'elle disait
//   (`restore` de lib/money.js), jamais si une pareille y est déjà. Ce qui ne revient pas est dit.
// - « Annule » vaut pour ce qui vient d'être fait ; plus tard (LOG_MS), « annule la dernière dépense » redit ce que c'est et attend un oui.
'use strict';
const crypto = require('crypto');
const { clean } = require('./assent');
const { tidy, readTarget, findSpends } = require('./spend-fix');

const LAST_MS = 10 * 60e3;
const LOG_MS = 24 * 3600e3;
const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const END = '(?!\\p{L})';
const re = (s) => new RegExp(s, 'iu');
const DROP = re(`^(?:tu )?(?:supprime|efface|retire|enl[èe]ve|vire|d[ée]gage)[rsz]?${END}(-(?:moi${END}-?)?(?:la|le|ça)?)?\\s*`);
const DROP_IT = re(`^(?:la |le |l['’])(?:supprime|efface|retire|enl[èe]ve|vire)[rsz]?$`);
const FROM_APP = re('[\\s,]+(?:de|dans|sur) (?:mes|la liste de mes) d[ée]penses$');
const SPEND = /^(?:(?:la|ma|cette|ta) )?(?:derni[èe]re )?d[ée]pense(?!\p{L})/iu;
const LAST = /^(?:la |ma )?derni[èe]re(?: d[ée]pense)?$|^(?:la |ma )d[ée]pense d['’]avant$/iu;

/** → { target, strong, last } ou null */
function readDrop(said, now = new Date()) {
  const read = tidy(said);
  if (!read) return null;
  if (DROP_IT.test(read.t)) return { target: { it: true }, strong: false };
  const m = DROP.exec(read.t);
  if (!m) return null;
  let t = read.t.slice(m[0].length);
  const app = FROM_APP.exec(t);
  if (app) t = t.slice(0, app.index);
  if (m[1] && /[-](?:la|le|ça)$/i.test(m[1])) return t.trim() ? null : { target: { it: true }, strong: Boolean(app) };
  if (LAST.test(t)) return { target: { it: true }, strong: true, last: true };
  if (!t.trim()) return null; // « supprime », quoi ?
  const target = readTarget(t, now);
  if (!target) return null;
  const strong = Boolean(app || SPEND.test(t));
  if (!strong && !target.it && !(target.date || target.amount != null)) return null; // « supprime le ciné » : peut-être un rendez-vous
  return { target, strong };
}
const BACK = re(`^(?:remets?|remettre|r[ée]tablis|restaure[rsz]?|r[ée]cup[èe]re[rsz]?)${END}(-(?:moi${END}-?)?(?:la|le|ça)?)?\\s*`);
const AS_BEFORE = /^(?:(?:remets?|remettre)(?:-(?:la|le|ça|moi ça))?|(?:remets?|remettre) (?:tout|ça)) comme (?:avant|c['’][ée]tait(?: avant)?)$/iu;
const UNDO = re('^(?:annule[rsz]?|d[ée]fais) (?:(?:la |ma |cette )?(?:derni[èe]re )?(?:d[ée]pense|correction|suppression|modification)|(?:ce que tu (?:viens de faire|as fait) (?:sur|dans|avec) )(?:la |mes |cette )d[ée]penses?)$');
/** → { undo: true } (le dernier geste) | { target } (une dépense supprimée) | null */
function readBack(said, now = new Date()) {
  const read = tidy(said);
  if (!read) return null;
  if (AS_BEFORE.test(read.t) || UNDO.test(read.t)) return { undo: true, strong: UNDO.test(read.t) };
  const m = BACK.exec(read.t);
  if (!m) return null;
  const t = read.t.slice(m[0].length).replace(FROM_APP, '');
  if (!t.trim()) return m[1] ? { target: { it: true }, strong: false } : null;
  if (/^dans mes d[ée]penses$/iu.test(t)) return { target: { it: true }, strong: true };
  if (LAST.test(t)) return { target: { it: true }, strong: true };
  const target = readTarget(t, now);
  return target && { target, strong: SPEND.test(t) || FROM_APP.test(read.t) };
}

class SpendDrop {
  /** say : le SpendSay de lib/spend-say.js ; bin : lib/spend-bin.js */
  constructor(say, bin) { Object.assign(this, { say, bin }); }
  read(chat, text, { last = null, near = false, done = null, check = false } = {}) {
    if (!this.say.client.status().connected) return null;
    const now = this.say.now();
    const back = readBack(text, now);
    if (back) return this._back(chat, back, { near, done });
    const drop = readDrop(text, now);
    if (!drop) return null;
    const fresh = last && +now - last.at <= LAST_MS && (near || drop.strong) ? last : null;
    if (drop.target.it && !fresh && !drop.last) return null;
    let found = null;
    const run = async () => {
      found ||= await this._look(drop, fresh);
      return found.say || (found.hits.length === 1 ? this._askDrop(chat, found.hits[0]) : this.say.change._go(chat, { run: (e) => this._askDrop(chat, e) }, found)); // une seule question
    };
    run.maybe = async () => { found = await this._look(drop, fresh); return Boolean(found && !(check && found.say)); };
    return run;
  }
  async _look(drop, last) {
    let rows;
    try { ({ rows } = await this.say.change._rows()); } catch (e) { return drop.strong ? { say: `Je n'ai rien supprimé : ${e.message}` } : null; }
    if (drop.target.it) {
      const e = last && rows.find((x) => x.id === last.id);
      if (e) return { hits: [e], sure: true };
      // « ma dernière dépense » : la plus récente, et la question la nomme
      const [top] = drop.last && !last ? [...rows].sort((a, b) => b.date.localeCompare(a.date)) : [];
      const same = top ? rows.filter((x) => x.date === top.date) : [];
      return same.length ? { hits: same, sure: same.length === 1 } : { say: 'Je n\'ai rien supprimé : cette dépense n\'est plus dans Mes Dépenses.' };
    }
    const { hits, sure } = findSpends(rows, drop.target, { now: this.say.now() });
    if (hits.length) return drop.strong || sure ? { hits, sure } : null;
    return drop.strong ? { say: `Je n'ai rien supprimé : je ne trouve pas ${this.say.change._named(drop.target)} dans Mes Dépenses.` } : null;
  }
  _of(e) { return `${clean(e.desc, 60) || e.category}, ${euro(e.amount)}, ${this.say._day(String(e.date).slice(0, 10))}`; }

  _askDrop(chat, e) {
    const later = [e.hasPhoto ? 'sa photo' : '', e.bankDate ? 'son lien avec ta banque' : ''].filter(Boolean).join(' et ');
    return this.say.change._ask(chat, { yes: () => this._drop(chat, e) }, 'yesno', `Je supprime ${this._of(e)}, de Mes Dépenses ?${later ? ` Passé dix secondes, je saurai la remettre, mais sans ${later}.` : ''}`, ['Oui', 'Non']);
  }
  async _drop(chat, e) {
    const { say } = this;
    const { money } = say.spendUndo;
    const st = say._chat(chat);
    try {
      const { cur } = await money._current(e.id);
      if (!cur) { say.tell(chat); return 'Elle n\'est déjà plus dans Mes Dépenses.'; }
      await this.bin.put(cur, { photo: Boolean(e.hasPhoto), bank: Boolean(e.bankDate) }); // gardée d'abord
      await money.remove(e.id, { base: e.rev });
    } catch (x) { say.tell(chat); return `Je n'ai rien supprimé : ${x.message}`; }
    const line = `Supprimée de Mes Dépenses : ${this._of(e)}${await this._elsewhere(e)}`;
    if (st.last?.id === e.id) st.last = null;
    this.did(chat, { title: clean(e.desc, 60) || e.category, line, undo: () => this._restore(e.id, chat) });
    st.news.push('Cortex a supprimé lui-même de Mes Dépenses une dépense, après le oui de l\'utilisateur, et le lui a dit');
    say.changed();
    say.tell(chat);
    return line;
  }
  async _elsewhere(e) {
    const lines = (await Promise.resolve(this.say.tricount?.places?.()).catch(() => null))?.lines || {};
    const at = Object.hasOwn(lines, 'spend:' + e.id) && lines['spend:' + e.id][0];
    return at ? `. Dans le Tricount ${clean(at.title, 60)}, la ligne y est toujours` : '';
  }
  // → la ligne à dire ; lève si elle ne peut pas revenir
  async _restore(id, chat) {
    const { money } = this.say.spendUndo;
    const kept = (await this.bin.all()).find((x) => x.e.id === id);
    let e = null; let whole = true;
    if (money.leaving.has(String(id)) && !money.leaving.get(String(id)).going) { money.undo(id); e = kept?.e; } else {
      if (!kept) throw Object.assign(new Error('Je n\'ai plus de quoi la remettre : c\'était il y a plus de trente jours.'), { status: 404 });
      const r = await money.restore(kept.e);
      whole = String(r.expense.id) === String(id);
      e = r.expense;
    }
    if (kept) await this.bin.drop(id).catch(() => {}); // restée dans la liste : la remettre encore ne ferait rien, elle y est
    if (chat) Object.assign(this.say._chat(chat), { last: { id: e?.id || id, token: null, at: +this.say.now() } });
    const lost = whole ? '' : [kept.photo ? 'sa photo' : '', kept.bank ? 'son lien avec ta banque' : ''].filter(Boolean).join(' ni ');
    return `Remise dans Mes Dépenses : ${this._of(e || kept.e)}${lost ? `, sans ${lost}` : ''}`;
  }

  // ---------- ce qui a été fait ici, pour « annule » et pour plus tard ----------
  /** x : { title, line, undo() ou token } → devient le geste annulable de la conversation */
  did(chat, x) {
    const st = this.say._chat(chat);
    st.done = { id: crypto.randomBytes(8).toString('hex'), chat, ...x };
    return st.done;
  }
  // done : le geste d'avant, encore annulable d'un mot
  _back(chat, back, { near, done }) {
    const st = this.say._chat(chat);
    if (back.undo) {
      const top = st.log.filter((x) => +this.say.now() - x.at < LOG_MS).at(-1);
      const again = () => { st.done = top; return this.say.undo(top.id).then((r) => r.line, (e) => e.message); };
      if (top && top === done) return again;
      if (!top) return back.strong ? async () => 'Je n\'ai rien à annuler dans tes dépenses depuis cette conversation.' : null;
      if (!back.strong && !near) return null; // « remets comme avant » : peut-être un rendez-vous
      return () => this.say.change._ask(chat, { yes: again }, 'yesno', `J'annule ceci : « ${clean(top.line, 200)} » ?`, ['Oui', 'Non']);
    }
    const it = Boolean(back.target.it);
    if (it && !near && !back.strong) return null;
    let found = null;
    const look = async () => {
      let list;
      try { list = await this.bin.all(); } catch (e) { return back.strong ? { say: `Je n'ai rien remis : ${e.message}` } : null; }
      const rows = list.map(({ e }) => ({ ...e, date: String(e.date).slice(0, 10), note: e.note || '', sharedWith: e.sharedWith || '' }));
      const got = it ? { hits: rows.slice(0, 1), sure: true } : findSpends(rows, back.target, { now: this.say.now() });
      if (got.hits.length) return got;
      return back.strong ? { say: 'Je n\'ai rien remis : je n\'ai pas supprimé de dépense de ce nom ces trente derniers jours.' } : null;
    };
    const put = async (e) => { try { const line = await this._restore(e.id, chat); this.say.changed(); this.say.tell(chat); return line; } catch (x) { this.say.tell(chat); return `Je n'ai rien remis : ${x.message}`; } };
    const run = async () => { found ||= await look(); return found.say || this.say.change._go(chat, { run: put }, found); };
    run.maybe = async () => { found = await look(); return Boolean(found); };
    return run;
  }
}

module.exports = { DROP, readDrop, readBack, SpendDrop, LOG_MS };
