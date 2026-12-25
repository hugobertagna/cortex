// « C'est moi qui rembourse Basile, il avait payé sur Tricount », « note un remboursement de 20 € à Basile dans le Tricount
// Coloc » : son remboursement à quelqu'un, écrit dans un Tricount et compté une fois dans Mes Dépenses, avec un seul oui.
// readBackTo est pur, sans modèle ; appelé par lib/spend-paid.js.
// - Tout le groupe le voit : toujours redit avant (à qui, combien, quel jour, quel Tricount), puis un oui clair.
// - Toujours payé par lui : « Basile m'a remboursé » ne s'écrit pas au nom de Basile.
// - La ligne d'abord (lib/tricount-write.js), puis le virement : la ligne dit alors, comme sur sa carte, quelles parts il règle
//   (lib/payback.js), donc l'ajouter ou le ranger. Un doute de double compte reste une question.
// - Une ligne pareille déjà là (même personne, même montant, à dix jours près) : demandé, rien d'écrit.
'use strict';
const crypto = require('crypto');
const Tri = require('./tricount-say');
const { clean, readAssent, refuses } = require('./assent');
const { tidy, readTarget, words } = require('./spend-fix');
const Parse = require('../public/spend-parse');

const N = '(\\d{1,6}(?:[.,]\\d{1,2})?) ?(?:€|euros?(?!\\p{L}))';
const DAYS = 'hier|avant-hier|aujourd|ce|cet|cette|le|la|il|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche';
const WHO = `(\\p{L}[\\p{L}'’-]{1,24}(?: (?!(?:de|du|d['’]|et|m['’]|${DAYS})(?!\\p{L})|d['’])\\p{L}[\\p{L}'’-]{1,24})?)`;
const WHEN = '(?:[\\s,]+(.{2,30}))?$';
const re = (s) => new RegExp(s, 'iu');
const VERB = '(?:(?:tu (?:peux|pourrais) )?(?:ajoute|note|mets|inscris|enregistre|[ée]cris)[rsz]? )';
const BACKS = [ // à qui et combien, dans les deux ordres
  [re(`^${VERB}?(?:un |le |mon |ce )?remboursement de ${N} (?:à|a|pour) ${WHO}${WHEN}`), 2, 1, 3],
  [re(`^${VERB}?(?:un |le |mon |ce )?remboursement (?:à|a|pour) ${WHO} de ${N}${WHEN}`), 1, 2, 3],
  [re(`^${VERB}?(?:que )?(?:j['’]ai|je viens de) rembours(?:é|er) ${N} (?:à|a) ${WHO}${WHEN}`), 2, 1, 3],
  [re(`^${VERB}?(?:que )?(?:j['’]ai|je viens de) rembours(?:é|er) ${WHO} (?:de |, ?)?${N}${WHEN}`), 1, 2, 3],
  [re(`^${VERB}?(?:un |le |mon |ce )?remboursement (?:à|a|pour) ${WHO}${WHEN}`), 1, 0, 2],
];
const HIS = re(`^(?:ajoute )?(?:que )?${WHO} m['’]a (?:tout )?rembours(?:é|ée)(?!\\p{L})`);
const DAY = /^(?:d['’]|de |du |le |ce |cet |cette )?(?:hier|avant-hier|aujourd['’]hui|matin|midi|soir|après-midi|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|\d{1,2} \p{L}{3,9}|il y a .{3,12})(?!\p{L})/iu;

/** → null, { other: 'Basile' } (au nom d'un autre), ou { tri, who, amount, date } ; amount, date : null si pas dits */
function readBackTo(said, now = new Date()) {
  const tri = Tri.splitTri(said);
  const read = tri && tri.text ? tidy(tri.text) : null;
  if (!read) return null;
  if (/(?<!\p{L})(?:pas|jamais|si|quand|combien|doit|dois)(?!\p{L})/iu.test(read.t)) return null;
  const his = HIS.exec(read.t);
  if (his) return { other: his[1] };
  for (const [rule, who, sum, when] of BACKS) {
    const m = rule.exec(read.t);
    if (!m) continue;
    let date = null;
    if (m[when]) {
      if (!DAY.test(m[when])) continue;
      date = readTarget(m[when], now, { spend: true })?.date || null;
      if (!date) return null; // un jour qu'il ne sait pas lire
    }
    return { tri, who: m[who], amount: sum ? Number(m[sum].replace(',', '.')) : null, date };
  }
  return null;
}

const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const same = (a, b) => Math.round(a * 100) === Math.round(b * 100);
const YES = ['Je valide', 'Non'];

class SpendBack {
  /** say : le SpendSay de lib/spend-say.js */
  constructor(say) { this.say = say; }
  get write() { return this.say.tricount; }
  on() { return Boolean(this.write?.on()); }

  /**
   * b : { who, tri, from ('bank:…' | 'spend:…' | null), amount, date, spent (il sera compté dans Mes Dépenses), only() (Mes Dépenses
   * seulement ; null : rien d'autre à faire), then() (la suite, une fois la ligne écrite) }
   */
  async start(chat, b) {
    if (!b.who) return this._only(chat, b, 'je ne sais pas à qui est ce remboursement');
    const lists = this.write._lists();
    const { tri = {} } = b;
    const to = (l) => { const p = Tri.people(b.who, l); return p.unknown || p.who.length !== 1 ? null : p.who[0]; };
    let hit = b.list ? lists.filter((l) => l.id === b.list) : tri.name ? Tri.pickList(tri.name, lists) : lists.filter(to);
    if (tri.name && hit.length !== 1 && !b.list) hit = (hit.length ? hit : lists).filter(to);
    else if (hit.length === 1 && !to(hit[0])) return this._only(chat, b, `je ne trouve pas ${clean(b.who, 40)} dans le Tricount ${clean(hit[0].title, 60)}`);
    if (!hit.length) return this._only(chat, b, `je ne trouve pas ${clean(b.who, 40)} dans tes Tricounts`);
    if (hit.length > 1) return this._which(chat, b, hit.slice(0, 6));
    const [{ id }] = hit;
    try { await this.write.tricount.refresh(id); } catch (e) { return this._only(chat, b, e.message); }
    const list = this.write._lists().find((l) => l.id === id);
    const uuid = list && to(list);
    if (!uuid) return this._only(chat, b, 'ce Tricount a changé');
    const f = { ...b, list: id, title: clean(list.title, 60), to: uuid, name: clean(list.members.find((m) => m.uuid === uuid).name, 40) };
    const like = this.write.likeBack({ ...list, entries: this.write.tricount.entries(id) }, { to: uuid, amount: b.amount, day: b.date });
    return like.length ? this._there(chat, f, like) : this._ask(chat, f);
  }
  /** « Et note-le aussi dans le Tricount », juste après un remboursement ajouté ; last.refund : { who, from } */
  async after(chat, last, tri) {
    let cur;
    try { ({ cur } = await this.say.spendUndo.money._current(last.id)); } catch (e) { return `Je n'ai rien écrit dans le Tricount : ${e.message}`; }
    if (!cur) return 'Je n\'ai rien écrit dans le Tricount : cette dépense n\'est plus dans Mes Dépenses.';
    return this.start(chat, { who: last.refund.who, from: last.refund.from, tri, amount: Number(cur.amount), date: String(cur.date).slice(0, 10) });
  }
  _yesNo(chat, text, yes, more = {}) { return this.say.change._ask(chat, { yes, other: more.other || null }, 'yesno', text, more.choices || YES); }
  _sum(b) { return `${euro(b.amount)}${b.date === Parse.ymd(this.say.now()) ? '' : `, ${this.say._day(b.date)}`}`; }
  _which(chat, b, some) {
    const titles = some.map((l) => clean(l.title, 60));
    return this.say.change._ask(chat, {
      yes: () => this._which(chat, b, some), // « oui » ne dit pas lequel
      other: (t) => { const i = titles.findIndex((x) => words(x) === words(t)); const got = i >= 0 ? [some[i]] : Tri.pickList(t, some); return got.length === 1 ? () => this.start(chat, { ...b, list: got[0].id }) : null; },
    }, 'yesno', `Dans quel Tricount : ${titles.slice(0, -1).join(', ')} ou ${titles.at(-1)} ?`, titles);
  }
  _only(chat, b, why) {
    const w = String(why).replace(/[\s.]+$/, '');
    if (!b.only) { this.say.tell(chat); return `Je n'ai rien écrit dans le Tricount : ${w}.`; }
    return this._yesNo(chat, `Rien n'est encore fait : ${w}. Je le compte seulement dans Mes Dépenses ?`, b.only, { choices: ['Oui', 'Non'] });
  }
  _there(chat, f, like) {
    const [x] = like;
    const go = f.only || (async () => { this.say.tell(chat); return 'D\'accord, je n\'ai rien écrit de plus.'; });
    return this._yesNo(chat, `Le Tricount ${f.title} a déjà ${x.kind === 'refund' ? 'ton remboursement' : `« ${clean(x.desc, 60)} »`} à ${f.name}, ${euro(x.amount)}, ${this.say._day(x.date)}. C'est celui-là ?`, go, {
      choices: ['Oui, c\'est lui', 'C\'en est un autre'],
      other: (t) => (/^(?:oui )?c est (?:lui|celui la|le meme)$/.test(words(t)) ? go : /^(?:non|(?:non )?c en est un autre)$/.test(words(t)) ? () => this._ask(chat, { ...f, anyway: like.map((y) => y.uuid) }) : null),
    });
  }
  _ask(chat, f) {
    const text = `Ton remboursement à ${f.name}, ${this._sum(f)} : je l'écris dans le Tricount ${f.title}${f.spent ? ', et il compte une seule fois dans Mes Dépenses' : ''}. Je valide ?`;
    const only = f.only && ((t) => (/^(?:non )?(?:seulement |juste |uniquement )?(?:dans )?mes depenses(?: seulement)?$/.test(words(t)) && !refuses(t) && !readAssent(t) ? f.only : null));
    return this._yesNo(chat, text, () => this._write(chat, f), { other: only, choices: f.only ? ['Je valide', 'Seulement Mes Dépenses', 'Non'] : YES });
  }

  async _write(chat, f) {
    const { say } = this;
    const st = say._chat(chat);
    const said = { from: `said:${f.list}:${f.to}:${Math.round(f.amount * 100)}:${f.date}`, name: 'Remboursement', amount: f.amount, date: f.date };
    let r;
    try {
      r = await this.write.add({ id: crypto.randomBytes(16).toString('hex'), from: f.from || said.from, list: f.list, desc: 'Remboursement', amount: f.amount, date: f.date, anyway: f.anyway || [] }, { to: f.to, ...(f.from ? {} : { src: said }) });
    } catch (e) {
      say.changed();
      if (e.maybe?.length) return this._there(chat, f, e.maybe); // arrivée entre la question et le oui
      say.tell(chat);
      return e.unsure ? `Dans le Tricount ${f.title}, je ne sais pas : ${e.message} Je n'ai rien fait d'autre. Redis la même phrase dans deux minutes.` : `Je n'ai rien fait. Dans le Tricount ${f.title} : ${e.message}`;
    }
    st.news.push('Cortex a écrit lui-même le remboursement de l\'utilisateur dans le Tricount, après son oui, et le lui a dit');
    say.changed();
    let line = `Écrit dans le Tricount ${f.title} : ton remboursement à ${f.name}, ${euro(r.amount)}${r.differs || !same(r.amount, f.amount) ? '. Tricount n\'a pas gardé exactement ce que tu as dit : regarde la ligne' : ''}`;
    st.done = null;
    let rest = '';
    if (f.then) { try { rest = await f.then(); } catch (e) { rest = `Dans Mes Dépenses, rien n'a changé : ${e.message}`; } }
    if (rest) line = `${line}. ${rest}`;
    if (r.undo || st.done) st.done = this._undo(chat, f, r.undo ? r.uuid : null, st.done, line);
    say.tell(chat);
    return line;
  }
  // un seul « Annuler » pour les deux : la ligne d'abord, tout le groupe la voit
  _undo(chat, f, uuid, inner, line) {
    const { say } = this;
    let out = !uuid;
    const one = {
      id: crypto.randomBytes(8).toString('hex'), chat, title: `remboursement à ${f.name}`, line,
      undo: async () => {
        if (!out) { try { await this.write.undo(uuid); } catch (e) { if (!e.done) throw e; } out = true; }
        const tri = uuid ? `ton remboursement à ${f.name} n'est plus dans le Tricount ${f.title}` : `dans le Tricount ${f.title}, retire la ligne dans l'appli`;
        if (inner) {
          try { if (inner.undo) await inner.undo(); else await say.spendUndo.undo(inner.token); } catch (e) { throw Object.assign(new Error(`${uuid ? 'la ligne du Tricount est retirée, mais dans' : 'dans'} Mes Dépenses : ${e.message}`), { status: e.status }); }
        }
        return `Annulé : ${tri}${inner ? '. Dans Mes Dépenses aussi, c\'est comme avant' : ''}`;
      },
    };
    const st = say._chat(chat);
    st.log = st.log.filter((x) => x !== inner);
    return one;
  }
}

module.exports = { readBackTo, SpendBack };
