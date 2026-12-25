// « Le resto d'hier, c'était 18 € », « mets-le en Cadeaux », « ma part c'est 10 € » : une dépense de Mes Dépenses corrigée par
// les mots de l'utilisateur, tapés ou dictés. La phrase est lue par lib/spend-fix.js, sans modèle : aucun outil de l'assistant
// ne change une dépense. Partie de lib/spend-say.js (la conversation, la question en cours, « Annuler »), qui l'appelle.
// - Une seule dépense possible : changée tout de suite, dite en une phrase, avec « Annuler ». Plusieurs, ou une qui ressemble
//   seulement (le même genre, le même son, un jour à côté) : une question avec les choix, rien d'écrit.
// - « le », « cette dépense » : celle qu'il vient de dire ou de corriger, dix minutes au plus.
// - Même porte que l'écran (`edit` de lib/money.js) : relue juste avant, jamais par-dessus un changement fait ailleurs ; réponse
//   perdue : relue aussi, et le même changement refait ne change rien de plus.
// - Le montant d'une dépense reliée à la banque vient de la banque : un autre se confirme.
// - Une phrase qui ne trouve aucune dépense et peut parler d'autre chose est laissée à l'assistant (`maybe`).
'use strict';
const crypto = require('crypto');
const { clean, readAssent, refuses } = require('./assent');
const { heardYes, garbled } = require('./assent-heard'); // pour redemander seulement
const { readFix, findSpends, readPick, words } = require('./spend-fix');
const { digits } = require('./said-numbers');

const LAST_MS = 10 * 60e3;
const MAX_CHOICES = 4;
const MAX_ANSWER = 90;
const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const same = (a, b) => Math.round(Number(a) * 100) === Math.round(Number(b) * 100);
const typed = (v) => (v == null ? null : Number(v).toFixed(2));
const ASKS = new Set(['which', 'fixcat', 'fixshare', 'fixsure', 'yesno']);
const NOTHING = 'D\'accord, je n\'ai rien changé.';

// ses mots → une de ses catégories : le nom entier, ou un des siens (« cadeau » pour « Cadeaux & fêtes »), et une seule
const stem = (s) => words(s).split(' ').map((w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w)).join(' ');
function categoryOf(said, names) {
  const s = stem(said);
  if (!s) return null;
  const whole = names.filter((n) => stem(n) === s);
  if (whole.length) return whole[0];
  const part = names.filter((n) => /[/&,+]| et /i.test(n) && n.split(/[/&,+]| et /i).some((x) => stem(x) === s));
  return part.length === 1 ? part[0] : null;
}

class SpendChange {
  /** say : le SpendSay de lib/spend-say.js */
  constructor(say) { this.say = say; }
  get money() { return this.say.spendUndo.money; }

  /** last : la dépense dont on vient de parler ; near : c'était le message d'avant → la fonction qui le fait (`maybe` : à lui demander d'abord si la phrase la concerne), ou null */
  read(chat, text, { last = null, near = false, check = false } = {}) { // check : redite avant, lue d'une phrase de l'assistant (lib/spend-proposal.js)
    const fix = readFix(text, this.say.now());
    if (!fix || !this.say.client.status().connected) return null;
    if (fix.target.it && (!last || +this.say.now() - last.at > LAST_MS || (fix.near && !near))) return null;
    let found = null;
    const run = async () => { found ||= await this._look(fix, last); return found.say || this._go(chat, { fix, names: found.names, check }, found); };
    run.maybe = async () => { found = await this._look(fix, last); return Boolean(found && !(check && found.say)); };
    return run;
  }
  // → { hits, sure, names }, { say } ce qu'il faut répondre, ou null : la phrase parle sans doute d'autre chose
  async _look(fix, last) {
    let read;
    try { read = await this._rows(); } catch (e) { return fix.strong ? { say: `Je n'ai rien changé : ${e.message}` } : null; }
    const { rows, names } = read;
    const { category } = fix.set;
    if (category !== undefined && !categoryOf(category, names) && !fix.cat && !fix.strong) return null;
    if (fix.target.it) {
      const e = rows.find((x) => x.id === last.id);
      return e ? { hits: [e], sure: true, names } : { say: 'Je n\'ai rien changé : cette dépense n\'est plus dans Mes Dépenses.' };
    }
    const { hits, sure } = findSpends(rows, fix.target, { old: fix.old, loose: fix.loose, now: this.say.now() });
    if (hits.length) return { hits, sure, names };
    return fix.strong ? { say: `Je n'ai rien changé : je ne trouve pas ${this._named(fix.target)} dans Mes Dépenses.${fix.set.amount === undefined ? '' : ' Pour la noter, dis « ajoute ».'}` } : null;
  }
  async _rows() {
    const r = await this.money._read('expenses');
    return { rows: this.money._rows(r), names: r.categories.map((c) => c.name) };
  }
  _named({ name, amount, date }) {
    return [name ? `« ${clean(name, 60)} »` : 'cette dépense', amount == null ? '' : `de ${euro(amount)}`, date ? this.say._day(date) : ''].filter(Boolean).join(', ').replace('», de', '» de').replace('dépense, de', 'dépense de');
  }
  _label(e) { return `${clean(e.desc, 60) || e.category}, ${euro(e.amount)}, ${this.say._day(e.date)}`; }

  /** Une dépense sûre : faite ; sinon, laquelle ? */
  _go(chat, f, { hits, sure }) {
    if (sure) return this._pick(chat, f, hits[0]);
    const some = hits.slice(0, MAX_CHOICES);
    let labels = some.map((e) => this._label(e));
    if (new Set(labels).size < labels.length) labels = some.map((e, i) => `${labels[i]}, ${e.category}`);
    const text = some.length === 1 ? `Tu parles de ${labels[0]} ?` : `Laquelle : ${labels.slice(0, -1).join(' ; ')} ; ou ${labels.at(-1)} ?`;
    return this._ask(chat, { ...f, some, labels }, 'which', text, some.length === 1 ? ['Oui', 'Non'] : labels);
  }
  // f.run : ce qu'on fait de la dépense choisie, quand ce n'est pas une correction (lib/spend-paid.js)
  _pick(chat, f, e) { return f.run ? f.run(e) : this._change(chat, { ...f, e }); }
  _ask(chat, f, what, text, choices) {
    const said = this.say._ask(chat, f, what, text, choices);
    this.say._chat(chat).ask.confirm = what === 'fixsure' || what === 'yesno' || (what === 'which' && f.some.length === 1);
    return said;
  }

  /** f : { fix, names, e (la dépense), sure (le montant de la banque, confirmé) } */
  async _change(chat, f) {
    const { e, names } = f;
    const { set } = f.fix;
    const out = {};
    if (set.category !== undefined) {
      const category = categoryOf(set.category, names);
      if (!category) return this._ask(chat, f, 'fixcat', `Tu n'as pas de catégorie « ${clean(set.category, 40)} ». Dans laquelle je mets ${clean(e.desc, 60)} ?`, names.filter((n) => n !== e.category).slice(0, 6));
      out.category = category;
    }
    if (set.amount !== undefined) {
      if (e.bankDate && !same(set.amount, e.amount) && !f.sure) return this._ask(chat, f, 'fixsure', `Ta banque a débité ${euro(e.amount)} pour ${clean(e.desc, 60)}. Je mets ${euro(set.amount)} quand même ?`, ['Oui', 'Non']);
      out.amount = typed(set.amount);
    }
    const total = set.amount ?? e.amount;
    let share;
    if (set.parts) share = Math.round(total * 100 / set.parts) / 100;
    else if (set.share === 'half') share = Math.round(total * 50) / 100;
    else if (set.share === 'none') share = null;
    else if (set.share === 'ask') return this._ask(chat, f, 'fixshare', `Sur ${euro(total)}, ta part, c'est combien ?`, ['La moitié', 'Tout est pour moi']);
    else share = set.share;
    if (share > total) return `Je n'ai rien changé : ta part, ${euro(share)}, dépasse le montant de ${clean(e.desc, 60)}, ${euro(total)}.`;
    if (share === undefined && e.myShare != null && e.myShare > total) return this._ask(chat, f, 'fixshare', `Ta part était de ${euro(e.myShare)}. Sur ${euro(total)}, c'est combien ?`, ['La moitié', 'Tout est pour moi']);
    if (share !== undefined) out.myShare = share === null || same(share, total) ? null : typed(share);
    if (set.with && out.myShare != null) out.sharedWith = clean(set.with, 60);
    if (set.date) out.date = set.date;
    if (set.name) out.desc = clean(set.name, 60);
    if (set.note) out.note = [e.note, clean(set.note, 150)].filter(Boolean).join(' · ');
    if (!f.check) return this._edit(chat, e, out);
    const num = (v) => (v == null ? null : Number(v));
    const what = this._said(e, { ...e, ...out, amount: num(out.amount ?? e.amount), myShare: num('myShare' in out ? out.myShare : e.myShare) });
    if (!what.length) { this.say.tell(chat); return `C'est déjà comme ça : ${this._label(e)}, ${e.category}.`; }
    return this._ask(chat, { yes: () => this._edit(chat, e, out) }, 'yesno', `Je corrige ${this._label(e)} : ${what.join(', ')} ?`, ['Oui', 'Non']);
  }

  // line : sa ligne du Tricount vient d'être corrigée avec (lib/spend-line.js)
  async _edit(chat, e, set, { line: along = false } = {}) {
    const { say } = this;
    const st = say._chat(chat);
    const mine = st.last?.id === e.id ? st.last : null;
    let now;
    try { ({ expense: now } = await this.money.edit(e.id, { base: e.rev, set })); } catch (x) {
      say.tell(chat);
      if (x.unsure) return `Mes Dépenses n'a pas répondu : je ne sais pas si ${clean(e.desc, 60)} est changée. Redis la même phrase, elle ne changera pas deux fois.`;
      return `Je n'ai rien changé : ${x.message}`;
    }
    st.last = { ...(mine || {}), id: e.id, token: mine?.token || null, at: +say.now() };
    if (mine?.token) say.spendUndo.renew(mine.token, now);
    const what = this._said(e, now);
    if (!what.length) { say.tell(chat); return `C'est déjà comme ça : ${this._label(now)}, ${now.category}${now.myShare == null ? '' : `, ta part ${euro(now.myShare)}`}.`; }
    const line = `Corrigée dans Mes Dépenses : ${clean(e.desc, 60)}, ${say._day(e.date)} : ${what.join(', ')}${along ? '' : await this._elsewhere(e, now)}`;
    // ce qu'elle était, pour « Annuler » : remis seulement si rien d'autre n'y a changé (`rev`)
    const back = { desc: e.desc, amount: typed(e.amount), date: e.date, category: e.category, note: e.note, myShare: typed(e.myShare), sharedWith: e.sharedWith };
    st.done = { id: crypto.randomBytes(8).toString('hex'), chat, undo: () => this._back(chat, { id: e.id, rev: now.rev, set: back }), title: e.desc || e.category, line };
    st.news.push('Cortex a corrigé lui-même dans Mes Dépenses une dépense, comme l\'utilisateur venait de le dire, et le lui a dit');
    say.changed();
    say.tell(chat);
    return line;
  }
  _said(was, now) {
    const of = [];
    if (!same(was.amount, now.amount)) of.push(`${euro(now.amount)} au lieu de ${euro(was.amount)}`);
    if (was.category !== now.category) of.push(`${now.category} au lieu de ${was.category}`);
    if ((was.myShare ?? null) !== (now.myShare ?? null)) of.push(now.myShare == null ? 'tout est pour toi' : `ta part ${euro(now.myShare)}${now.sharedWith && now.sharedWith !== was.sharedWith ? `, partagée avec ${clean(now.sharedWith, 60)}` : ''}`);
    else if (!same(was.amount, now.amount) && now.myShare != null) of.push(`ta part reste ${euro(now.myShare)}`);
    if (was.date !== now.date) of.push(`${this.say._day(now.date)} au lieu de ${this.say._day(was.date)}`);
    if (was.desc !== now.desc) of.push(`elle s'appelle maintenant ${clean(now.desc, 60)}`);
    if (was.note !== now.note) of.push('note ajoutée');
    return of;
  }
  // sa ligne d'un Tricount, écrite par Cortex, ne suit pas : tout le groupe la voit
  async _elsewhere(was, now) {
    if (same(was.amount, now.amount) && was.date === now.date) return '';
    const lines = (await Promise.resolve(this.say.tricount?.places?.()).catch(() => null))?.lines || {};
    const at = Object.hasOwn(lines, 'spend:' + was.id) && lines['spend:' + was.id][0];
    return at ? `. Dans le Tricount ${clean(at.title, 60)}, la ligne n'a pas changé` : '';
  }

  /** « Annuler » une correction → la ligne à dire ; lève si elle a changé depuis */
  async _back(chat, back) {
    const { expense } = await this.money.edit(back.id, { base: back.rev, set: back.set });
    const { last } = this.say._chat(chat);
    if (last?.id === back.id) { last.at = +this.say.now(); if (last.token) this.say.spendUndo.renew(last.token, expense); }
    return `Remis comme avant : ${this._label(expense)}, ${expense.category}`;
  }

  // ---------- les réponses à ses questions ----------
  asked(ask) { return ASKS.has(ask.what); }
  /** → la fonction qui répond, ou null : ce message parle d'autre chose, la question ne vaut plus */
  answer(chat, ask, text) {
    const f = ask.fields;
    const st = this.say._chat(chat);
    const again = (more) => async () => { st.ask = { ...ask, at: +this.say.now(), ...more }; this.say.tell(chat); return ask.text; };
    if (String(text).length > MAX_ANSWER) return null;
    if (ask.confirm) {
      const yes = readAssent(text) && !refuses(text);
      if (yes && ask.unheard) return again({ unheard: false }); // relue avant qu'un oui compte
      const other = f.other?.(text);
      if (other) return other;
      if (yes) return () => (ask.what === 'yesno' ? f.yes() : ask.what === 'which' ? this._pick(chat, f, f.some[0]) : this._change(chat, { ...f, sure: true }));
      if (refuses(text)) return async () => { this.say.tell(chat); return NOTHING; };
      if ((ask.tries || 0) < 2 && (heardYes(text) || garbled(text))) { const ok = again({ tries: (ask.tries || 0) + 1 }); return async () => `Dis oui ou non. ${await ok()}`; }
      return null;
    }
    if (refuses(text) || /^(?:non )?(?:annule|laisse|oublie|aucune)(?: tomber| ca| la)?$/.test(words(text))) return async () => { this.say.tell(chat); return NOTHING; };
    if (ask.what === 'which') { const e = readPick(text, f.some, f.labels, this.say.now()); if (e) return () => this._pick(chat, f, e); }
    if (ask.what === 'fixcat') {
      const c = categoryOf(String(text).replace(/^(?:(?:mets(?:-la)?|c['’]est|dans|en|plut[oô]t|la|cat[ée]gorie)(?!\p{L})\s*)+/iu, ''), f.names);
      if (c) return () => this._change(chat, { ...f, fix: { ...f.fix, set: { ...f.fix.set, category: c } } });
    }
    if (ask.what === 'fixshare') {
      const got = readFix(text, this.say.now())?.set || readFix(`ma part c'est ${digits(String(text)).replace(/^c['’]est\s+/iu, '').replace(/^tout est pour moi$/iu, 'tout')}`, this.say.now())?.set;
      if (got && (got.share !== undefined || got.parts) && got.share !== 'ask') return () => this._change(chat, { ...f, fix: { ...f.fix, set: { ...f.fix.set, share: got.share, parts: got.parts } } });
    }
    return readAssent(text) ? again() : null; // « ok » ne répond pas à « laquelle ? » : la question reste
  }
}

module.exports = { SpendChange, categoryOf };
