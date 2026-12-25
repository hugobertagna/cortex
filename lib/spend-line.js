// « Retire le pain du Tricount Coloc », « dans le Tricount, le pain c'était 12 € » : une ligne d'un Tricount que Cortex a écrite pour
// l'utilisateur, retirée ou corrigée par ses mots. readLine est pur, sans modèle ; appelé par lib/spend-say.js.
// - Tout le groupe le voit : toujours redit avant (quelle ligne, quel Tricount, ce qui change), puis un seul oui.
// - Seulement une ligne écrite d'ici, payée par lui, et telle que Cortex l'a laissée (`owns`, `edit`, `undo` de lib/tricount-write.js,
//   relue juste avant). Celle d'un autre, ou écrite dans l'appli : dit, jamais touchée.
// - Corriger : le montant (même partage), le nom, le jour. Si sa dépense de Mes Dépenses a le même montant, le même oui corrige les
//   deux, ou « Seulement le Tricount » ; jamais quand la banque a débité cet autre montant.
// - « Annule » la remet : corrigée, comme avant ; retirée, une nouvelle ligne pareille (un numéro retiré ne revient pas).
'use strict';
const crypto = require('crypto');
const Tri = require('./tricount-say');
const { clean, readAssent, refuses } = require('./assent');
const { DROP } = require('./spend-drop');
const { tidy, readFix, readTarget, findSpends, words } = require('./spend-fix');

const LAST_MS = 10 * 60e3;
const AT = /(?:^|[\s,]+)(?:(?:dans|sur|de|à) (?:(?:le|mon|notre|ce) )?(?:groupe )?|du (?:groupe )?|au )$/iu;
const NAME_STOP = /[,:]|\d|(?<!\p{L})(?:c['’]|en |à |par |et )/iu;
const LINE = /(?<!\p{L})(la|ma|cette) ligne(?!\p{L})/iu;
const DAYS = 'hier|avant-hier|aujourd|ce|cet|cette|le|la|il|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche';
const BACK = new RegExp(`(?<!\\p{L})(?:(?:mon|le|ce|cette) )?remboursement (?:de (\\d{1,6}(?:[.,]\\d{1,2})?) ?(?:€|euros?) )?(?:à|a|pour) (\\p{L}[\\p{L}'’-]{1,24}(?: (?!(?:de|du|en|à|a|par|pas|et|${DAYS})(?!\\p{L})|[dcnm]['’])\\p{L}[\\p{L}'’-]{1,24})?)`, 'iu');
const KNOWN = ['amount', 'name', 'date'];

/** titles : ses Tricounts → null, ou { name (du Tricount, '' : pas dit), drop | set, old, target, strong } ; target : { it }, { back: 'Basile', … } ou { name, amount, date } */
function readLine(said, now = new Date(), titles = []) {
  const read = tidy(said);
  if (!read || Tri.splitTri(said)?.verb) return null; // « ajoute …, mets-le dans le Tricount » : une ligne à écrire
  const m = Tri.TRI.exec(read.t);
  const lead = m && AT.exec(read.t.slice(0, m.index));
  if (!lead) return null;
  const after = read.t.slice(m.index + m[0].length).trim();
  if (Tri.TRI.test(after)) return null;
  // le nom du Tricount : un des siens, sinon jusqu'à ce qui n'en est plus un
  const tokens = after.split(' ').slice(0, 12);
  let name = ''; let rest = after;
  for (const title of titles.map(words).sort((a, b) => b.length - a.length)) {
    const n = tokens.findIndex((_, i) => words(tokens.slice(0, i + 1).join(' ')) === title);
    if (title && n >= 0) { name = tokens.slice(0, n + 1).join(' '); rest = after.slice(name.length); break; }
  }
  if (!name) { const end = NAME_STOP.exec(after); name = (end ? after.slice(0, end.index) : after).trim(); rest = end ? after.slice(end.index) : ''; }
  let t = `${read.t.slice(0, lead.index)} ${rest}`.replace(/\s+/g, ' ').replace(/ ,/g, ',').replace(/^[\s,:]+|[\s,]+$/g, '').replace(LINE, '$1 dépense');
  const back = BACK.exec(t);
  if (back) t = `${t.slice(0, back.index)}${t.slice(back.index + back[0].length)}`.replace(/\s+/g, ' ').trim();
  const to = (target) => (back ? { ...(target.it ? {} : target), ...(back[1] ? { amount: Number(back[1].replace(',', '.')) } : {}), it: false, back: back[2] } : target);
  const head = DROP.exec(t);
  if (head) {
    const what = t.slice(head[0].length).replace(/^[\s,]+/, '');
    if (!what && !back && !head[1]) return null; // « supprime … », quoi ?
    const target = what ? readTarget(what, now, { spend: true }) : { it: true };
    return target && { name: name.replace(/,$/, ''), drop: true, target: to(target), strong: true };
  }
  const fix = readFix(t, now);
  if (!fix) return null;
  const strong = /^(?:corrige|change|modifie|rectifie|ajuste|renomme|rebaptise)/iu.test(t);
  return { name: name.replace(/,$/, ''), set: fix.set, old: fix.old, target: to(fix.target), strong };
}

const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const same = (a, b) => Math.round(a * 100) === Math.round(b * 100);
const hex = (n = 16) => crypto.randomBytes(n).toString('hex');

class SpendLine {
  /** say : le SpendSay de lib/spend-say.js */
  constructor(say) { this.say = say; }
  get write() { return this.say.tricount; }

  /** → la fonction qui répond, ou null : cette phrase parle d'autre chose */
  read(chat, text, { last = null } = {}) {
    if (!this.write?.on()) return null;
    const q = readLine(text, this.say.now(), this.write._lists().map((l) => l.title));
    if (!q) return null;
    if (q.target.it) q.last = last && +this.say.now() - last.at <= LAST_MS ? last : null;
    if (!q.strong && !q.last && !this._find(q).hits.length) return null;
    return Object.assign(() => this._go(chat, q), { who: q.set?.name || q.target.back, amount: q.set?.amount, tri: true });
  }
  _lists(q) { const all = this.write._lists(); return q.name ? Tri.pickList(q.name, all) : all; }
  // dans ce qui a été lu des Tricounts → { hits: [{ id, desc, amount, date, x (la ligne), list }] }
  _find(q) {
    const rows = this._lists(q).flatMap((list) => this.write.tricount.entries(list.id).filter((x) => x.active && ['expense', 'refund'].includes(x.kind) && x.currency === 'EUR')
      .map((x) => ({ id: x.uuid, desc: x.desc, amount: x.amount, date: x.date, myShare: null, note: '', sharedWith: '', category: '', x, list })));
    const { target } = q;
    if (target.it) return { hits: q.last?.uuid ? rows.filter((r) => r.id === q.last.uuid) : rows.filter((r) => q.last && this.write.cards.marks[r.x.key]?.remoteId === String(q.last.id)) };
    if (target.back) {
      const to = (list) => { const p = Tri.people(target.back, list); return p.unknown || p.who.length !== 1 ? null : p.who[0]; };
      const hits = rows.filter((r) => { const u = to(r.list); return u && u !== r.list.me && r.x.payer === r.list.me && same(r.x.shares[u] || 0, r.amount) && (r.x.kind === 'refund' || /rembours/i.test(r.desc)); })
        .filter((r) => (target.date ? r.date === target.date : true) && [target.amount, q.old].every((v) => v == null || same(v, r.amount)));
      return { hits: hits.sort((a, b) => b.date.localeCompare(a.date)) };
    }
    return findSpends(rows, target, { old: q.old, now: this.say.now() });
  }
  _no(chat, q, why) { this.say.tell(chat); return `Je n'ai rien ${q.drop ? 'retiré' : 'corrigé'} dans le Tricount : ${why}`; }
  _of(r) { return `${clean(r.desc, 60)}, ${euro(r.amount)}, ${this.say._day(r.date)}`; }

  async _go(chat, q) {
    const lists = this._lists(q);
    if (!lists.length) return this._no(chat, q, `je ne trouve pas de Tricount « ${clean(q.name, 40)} ».`);
    if (q.target.it && !q.last) return this._no(chat, q, 'dis-moi quelle ligne, avec son nom.');
    if (q.set && !KNOWN.some((k) => q.set[k] !== undefined)) return this._no(chat, q, 'je sais y changer le montant, le nom et le jour. Pour le partage, retire la ligne et redis-la.');
    // ce qui est à l'écran peut être vieux : relu d'abord
    const at = new Set(this._find(q).hits.map((r) => r.list.id));
    try { for (const l of lists.filter((x) => !at.size || at.has(x.id)).slice(0, 4)) await this.write.tricount.refresh(l.id); } catch (e) { return this._no(chat, q, e.message); }
    const { hits } = this._find(q);
    if (!hits.length) return this._no(chat, q, `je ne trouve pas ${q.target.back ? `ton remboursement à ${clean(q.target.back, 40)}` : q.target.it ? 'cette ligne' : this.say.change._named(q.target).replace('cette dépense', 'cette ligne')}${lists.length === 1 ? ` dans « ${clean(lists[0].title, 60)} »` : ''}.`);
    const mine = []; let why = null;
    for (const r of hits) { const o = await this.write.owns(r.list, r.x); if (o.ok) mine.push({ ...r, ...o, id: r.id }); else why ||= [r, o.why]; }
    if (!mine.length) return this._no(chat, q, this._why(...why));
    return mine.length === 1 ? this._ask(chat, q, mine[0]) : this.say.change._go(chat, { run: (r) => this._ask(chat, q, r) }, { hits: mine, sure: false });
  }
  _why(r, why) {
    const of = this._of(r);
    if (why === 'other') return `${of}, est payée par ${clean(r.list.members.find((m) => m.uuid === r.x.payer)?.name, 40) || 'quelqu\'un d\'autre'}, je n'y touche pas.`;
    if (why === 'changed') return `${of}, a été changée là-bas depuis que je l'ai écrite, je n'y touche plus. Fais-le dans l'appli Tricount.`;
    return `${of}, ${why === 'number' ? 'n\'a pas été confirmée par Tricount' : 'n\'a pas été écrite par moi'}. Fais-le dans l'appli Tricount.`;
  }

  async _ask(chat, q, r) {
    const { change } = this.say;
    const title = clean(r.list.title, 60);
    const e = r.spent ? (await change._rows().catch(() => ({ rows: [] }))).rows.find((x) => String(x.id) === r.spent) : null;
    if (q.drop) {
      return change._ask(chat, { yes: () => this._drop(chat, r) }, 'yesno', `Je retire du Tricount ${title} : ${this._of(r)}.${e ? ' Dans Mes Dépenses, rien ne change.' : ''} Je valide ?`, ['Je valide', 'Non']);
    }
    let to;
    const snap = { desc: r.x.desc, amount: r.x.amount, date: r.x.date, shares: Object.fromEntries(Object.entries(r.x.shares).filter(([, v]) => v > 0).map(([u, v]) => [u, Math.round(v * 100)])) };
    try { to = this.write.become(snap, { amount: q.set.amount, desc: q.set.name && clean(q.set.name, 60), date: q.set.date }, r.list.me); } catch (x) { return this._no(chat, q, x.message); }
    const what = [
      same(to.amount, r.amount) ? '' : `${euro(to.amount)} au lieu de ${euro(r.amount)}${Object.keys(to.shares).length > 1 ? `, ${Tri.shareSaid(to.shares, r.list, euro)}` : ''}`,
      to.desc === r.desc ? '' : `elle s'appelle ${clean(to.desc, 60)}`,
      to.date === r.date ? '' : `${this.say._day(to.date)} au lieu de ${this.say._day(r.date)}`,
    ].filter(Boolean);
    if (!what.length) { this.say.tell(chat); return `C'est déjà comme ça dans le Tricount ${title} : ${this._of(r)}.`; }
    // sa dépense de Mes Dépenses, au même montant : le même oui ; la banque a débité ce montant-là : elle garde le sien
    let both = null;
    if (e && r.x.kind === 'expense' && !same(to.amount, r.amount) && same(e.amount, r.amount) && !e.bankDate) {
      const part = (to.shares[r.list.me] || 0) / 100;
      if (e.myShare == null) both = { amount: to.amount.toFixed(2) };
      else if (same(e.myShare, (snap.shares[r.list.me] || 0) / 100)) both = { amount: to.amount.toFixed(2), myShare: part.toFixed(2) };
    }
    const mine = !e || same(to.amount, r.amount) ? '' : both ? ` Dans Mes Dépenses aussi${both.myShare ? `, ta part ${euro(both.myShare)}` : ''}.` : ` Dans Mes Dépenses, elle reste à ${euro(e.amount)}.`;
    const go = (b) => () => this._edit(chat, { r, to, snap, title, e, both: b });
    const only = both && ((t) => (/^(?:non )?(?:seulement |juste |uniquement )?(?:dans )?le tricount(?: seulement)?$/.test(words(t)) && !refuses(t) && !readAssent(t) ? go(null) : null));
    return change._ask(chat, { yes: go(both), other: only }, 'yesno', `Dans le Tricount ${title}, je corrige ${this._of(r)} : ${what.join(', ')}.${mine} Je valide ?`, both ? ['Je valide', 'Seulement le Tricount', 'Non'] : ['Je valide', 'Non']);
  }

  async _edit(chat, { r, to, snap, title, e, both }) {
    const { say } = this;
    const st = say._chat(chat);
    let got;
    try { got = await this.write.edit(r.id, to); } catch (x) {
      say.changed(); say.tell(chat);
      return x.unsure ? `Dans le Tricount ${title}, je ne sais pas : ${x.message}` : `Je n'ai rien corrigé : ${x.message}`;
    }
    st.news.push('Cortex a corrigé lui-même la ligne de l\'utilisateur dans le Tricount, après son oui, et le lui a dit');
    let line = `Corrigée dans le Tricount ${title} : ${this._of(got)}${got.differs ? '. Tricount n\'a pas gardé exactement ce que tu as dit : regarde la ligne' : ''}`;
    st.done = null;
    if (both) line = `${line}. ${await say.change._edit(chat, e, both, { line: true })}`;
    const inner = st.done;
    const agreed = !e || same(to.amount, r.amount) || Boolean(inner) || same(e.amount, got.amount);
    if (agreed) this.write.agree(r.id);
    let out = false;
    this._did(chat, inner, { title: clean(r.desc, 60), line, undo: async () => {
      if (!out) { await this.write.edit(r.id, snap); if (agreed) this.write.agree(r.id); out = true; }
      return `Remis comme avant dans le Tricount ${title} : ${this._of(r)}${await this._inner(inner)}`;
    } });
    return line;
  }
  async _drop(chat, r) {
    const { say } = this;
    const title = clean(r.list.title, 60);
    let got;
    try { got = await this.write.undo(r.id, { late: true }); } catch (x) {
      say.changed(); say.tell(chat);
      return x.unsure ? `Dans le Tricount ${title}, je ne sais pas : ${x.message}` : `Je n'ai rien retiré : ${x.message}`;
    }
    const st = say._chat(chat);
    if (st.last?.uuid === r.id) st.last = { ...st.last, uuid: null };
    st.news.push('Cortex a retiré lui-même la ligne de l\'utilisateur du Tricount, après son oui, et le lui a dit');
    const line = got.gone ? `Elle n'était déjà plus dans le Tricount ${title}` : `Retirée du Tricount ${title} : ${this._of(r)}`;
    st.done = null;
    if (got.gone) { say.changed(); say.tell(chat); return line; }
    const back = r.x.kind === 'refund' ? { to: Object.keys(r.x.shares).find((u) => u !== r.list.me && r.x.shares[u] > 0) } : {};
    const shares = Object.fromEntries(Object.entries(r.x.shares).filter(([, v]) => v > 0).map(([u, v]) => [u, Math.round(v * 100)]));
    const id = hex(); // le même à chaque essai : jamais deux lignes
    this._did(chat, null, { title: clean(r.desc, 60), line, undo: async () => {
      try { await this.write.add({ id, list: r.list.id, desc: r.x.desc, amount: r.amount, date: r.date, shares }, { ...back, src: { from: r.from, remoteId: r.remoteId } }); } catch (x) { throw x.maybe ? new Error(`une ligne du Tricount ${title} lui ressemble déjà, je n'ai rien remis.`) : x; }
      return `Remise dans le Tricount ${title} : ${this._of(r)}`;
    } });
    return line;
  }
  async _inner(inner) {
    if (!inner) return '';
    try { await inner.undo(); } catch (e) { throw Object.assign(new Error(`la ligne du Tricount est remise, mais dans Mes Dépenses : ${e.message}`), { status: e.status }); }
    return '. Dans Mes Dépenses aussi';
  }
  // un seul « Annuler » pour les deux
  _did(chat, inner, x) {
    const st = this.say._chat(chat);
    st.log = st.log.filter((y) => y !== inner);
    st.done = { id: hex(8), chat, ...x };
    this.say.changed();
    this.say.tell(chat);
  }
}

module.exports = { readLine, SpendLine };
