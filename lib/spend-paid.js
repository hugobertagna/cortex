// « Le virement à Paul, c'est un remboursement », « c'est entre mes comptes », « le ciné, je l'ai payé pour Zoé », « c'est la
// même que le resto d'hier », « ignore le paiement de 12 € » : ce qu'est un paiement de sa banque, dit par l'utilisateur.
// readPaid est pur, sans modèle ; SpendPaid cherche le paiement et passe par les mêmes portes que sa carte (lib/bank-box.js) :
// - remboursement noté dans un Tricount (`hint.out` de lib/groups.js) : ses parts déjà comptées, le virement est rangé et rien
//   n'est ajouté ; pas comptées, il est ajouté une fois ; pas sûr, une question. Jamais les deux : c'est le même argent.
// - et noté dans le Tricount s'il le dit (« … sur Tricount ») : lib/spend-back.js, un seul oui pour les deux ;
// - entre ses comptes : « Virements internes » si la catégorie existe, sinon mis de côté ;
// - payé pour un autre : ajouté avec une part de 0, à son nom ;
// - la même : redit avant, puis un oui (Mes Dépenses ne sait pas défaire ce lien) ;
// - à ignorer : mis de côté, « Annuler » le rend.
// Déjà dans Mes Dépenses : la dépense est corrigée (lib/spend-change.js), rien n'est ajouté.
'use strict';
const crypto = require('crypto');
const { clean } = require('./assent');
const { tidy, readTarget, findSpends, words } = require('./spend-fix');
const { INSIDE } = require('./spend-sense');
const Parse = require('../public/spend-parse');
const { LOG_MS } = require('./spend-drop');
const { splitTri } = require('./tricount-say');
const { readBackTo, SpendBack } = require('./spend-back');

const END = '(?!\\p{L})';
const WHO = "(\\p{Lu}[\\p{L}'’-]{1,24}(?: \\p{Lu}[\\p{L}'’-]{1,24})?|(?:ma|mon) \\p{L}{2,20}|\\p{L}{2,20})";
const IS = "(?:c['’](?:est|[ée]tait) |ce sont |est |était )";
const re = (s) => new RegExp(s, 'iu');
const BECAUSE = re("[\\s,]+(?:parce qu(?:e |['’])|car |vu qu(?:e |['’])|puisqu(?:e |['’])).{2,120}$");
const SO = re(`[\\s,]+donc,? ${IS}(?:bien )?(?:un |mon )?remboursement$`);
const ON_TRI = re("(?:,? (?:sur|dans|du) (?:le |mon |notre |un )?tricount(?: .{1,40})?)$");
const REFUND = [
  re(`(?:^|[\\s,]+)(?:${IS}(?:bien )?)(?:un |le |mon )?remboursement(?: (?:à|a|de|pour|vers) ${WHO})?$`),
  re(`(?:^|[\\s,]+)(?:${IS})?(?:(?:moi )?(?:qui |que )?|pour )(?:je |j['’]ai )?(?:l['’]|le |la )?rembours(?:e|er|é|ais) ${WHO}$`),
  re(`(?:^|[\\s,]+)(?:${IS})?(?:pour )?(?:le|la) rembours(?:e|er)()$`),
];
const INSIDE_IS = re(`(?:^|[\\s,]+)(?:${IS})?(?:un |juste )*(?:virement (?:interne|entre mes comptes|à moi-même)|virements internes|entre mes(?: deux)? comptes|(?:un virement )?(?:vers|pour|sur) mon (?:livret|épargne|autre compte|compte (?:épargne|joint))(?: \\p{L}{1,10})?)$`);
const OTHER_IS = re(`(?:^|[\\s,]+)(?:${IS})?(?:(?:que |où )?(?:je l['’]ai |j['’]ai |tout )?(?:payée?|avancée?)(?: ça)? (?:tout )?(?:pour|à) ${WHO})$`);
const NOT_ME = re(`(?:^|[\\s,]+)(?:ce n['’]|c['’])(?:est|[ée]tait) pas pour moi(?:[\\s,]+(?:mais |c['’](?:est|[ée]tait) )*pour ${WHO})?$`);
const SAME = re(`(?:^|[\\s,]+)${IS}(?:bien )?(?:la|le) même(?: (?:dépense|achat|chose|paiement))?(?: que (.{2,60}))?$`);
const NOTED = re(`(?:^|[\\s,]+)(?:(?:elle |il )?(?:est|a été) |c['’]est |je l['’]ai )déjà (?:notée?|ajoutée?|comptée?|mise?)()$`);
const SKIP = re("^(?:ignore[rsz]?|ne compte[rsz]? pas|compte[rsz]? pas|mets? de côté)(?:-(?:le|la))? ?(.*)$");
const SKIP_IT = re('^(?:ne )?(?:(?:le|la) |l[\'’])(?:compte[rsz]? pas|ignore[rsz]?)()$');
const A_PAYMENT = re(`^(?:(?:le|la|l['’]|ce|cet|cette|mon|ma|un) ?)?(virement|paiement|pr[ée]l[èe]vement|d[ée]bit|op[ée]ration|d[ée]pense|achat|truc|argent)${END}(?: (?:à|a|de|du|des|d['’]|pour|vers|chez|au|aux|que j['’]ai fait à)${END}| d['’])?\\s*`);
const NOT_WHO = /^(?:moi|toi|lui|elle|nous|vous|eux|ca|cela|rien|tout|tous|demain|hier|plus|la|le|les|un|une|mon|ma|mes)$/;

function who(s) {
  const t = String(s || '').trim();
  return !t || NOT_WHO.test(words(t)) ? '' : t;
}
/** → { what: 'refund' | 'inside' | 'other' | 'same' | 'skip', who, like, target, wire, strong } ou null */
function readPaid(said, now = new Date()) {
  const read = tidy(said);
  if (!read) return null;
  let { t } = read;
  let m; let what = null; let name = ''; let like = null;
  const done = (kind, w = '') => { what = kind; name = who(w); t = t.slice(0, m.index); };
  if ((m = SKIP_IT.exec(t))) { what = 'skip'; t = ''; } else if ((m = SKIP.exec(t))) { what = 'skip'; [, t] = m; } else {
    const sure = SO.test(t);
    t = t.replace(SO, '').replace(BECAUSE, '').replace(ON_TRI, '');
    if ((m = NOT_ME.exec(t))) done('other', m[1]);
    else if (/(?<!\p{L})(?:pas|jamais|si|quand|combien)(?!\p{L})/iu.test(t)) return null;
    else if ((m = REFUND.map((r) => r.exec(t)).find(Boolean))) { done('refund', m[1]); if (m[1] && !name) return null; } else if ((m = INSIDE_IS.exec(t))) done('inside');
    else if ((m = OTHER_IS.exec(t))) { done('other', m[1]); if (!name) return null; } else if ((m = SAME.exec(t))) { done('same'); if (m[1] && !(like = readTarget(m[1], now))) return null; } else if ((m = NOTED.exec(t))) done('same');
    else if (sure) what = 'refund';
    else return null;
  }
  t = t.replace(/^[\s,]+|[\s,]+$/g, '');
  const kind = A_PAYMENT.exec(t);
  const rest = kind ? t.slice(kind[0].length) : t;
  // « le virement d'hier à Paul » : le nom après le jour
  const target = readTarget(rest.replace(/(\S) (?:à|a|pour|vers) (?=\p{Lu})/gu, '$1 '), now, { spend: Boolean(kind) });
  if (!target || (what === 'skip' && target.it)) return null; // « ignore », quoi ?
  const mine = what === 'refund' && target.it && !kind && /^(?:j['’]ai |je )/iu.test(read.t); // « j'ai remboursé Paul » : un virement, pas la dépense d'avant
  return { mine, what, who: name, like, target, wire: /^virement/i.test(kind?.[1] || ''), strong: Boolean(kind) };
}

const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const LAST_MS = 10 * 60e3;
const PART_DAYS = 180;
const YES_NO = ['Oui', 'Non'];

class SpendPaid {
  /** say : le SpendSay de lib/spend-say.js ; box : lib/bank-box.js */
  constructor(say, box) { Object.assign(this, { say, box, back: new SpendBack(say) }); }
  // ce qu'il dit, et le Tricount où il veut l'écrire (`tri`), s'il en a un
  _said(text) {
    const now = this.say.now();
    const tri = this.back.on() ? splitTri(text) : null;
    const paid = readPaid(text, now) || (tri?.text ? readPaid(tri.text.replace(/^ajoute /, ''), now) : null);
    if (paid) return tri && paid.what === 'refund' ? { ...paid, tri } : paid;
    const to = tri && readBackTo(text, now);
    if (!to || to.other) return to && { other: to.other };
    const target = to.amount == null && !to.date ? { it: true } : { name: to.who, amount: to.amount, date: to.date };
    return { mine: true, what: 'refund', who: to.who, target, wire: true, strong: true, tri, told: to };
  }

  /** Comme `read` de lib/spend-change.js : null, ou la fonction qui le fait, avec `maybe` */
  read(chat, text, { last = null, near = false, check = false } = {}) {
    const paid = this._said(text);
    if (paid?.other) return async () => { this.say.tell(chat); return `Je n'ai rien écrit : un remboursement que ${clean(paid.other, 40)} t'a fait se note de son côté, je n'écris pas à la place d'un autre.`; };
    if (!paid || !this.say.client.status().connected) return null;
    const fresh = last && +this.say.now() - last.at <= LAST_MS && (near || paid.strong) && !paid.mine ? last : null;
    if (paid.target.it && !fresh && !paid.who) return null; // « c'est un remboursement », de quoi ?
    let found = null;
    const run = async () => {
      found ||= await this._look(paid, fresh);
      if (paid.told && !found.hits) return this._told(chat, paid.told, paid.tri);
      return found.say || this.say.change._go(chat, { run: (e) => (check && paid.what !== 'same' && !(paid.tri && (e.noted || !e.card.hint)) ? this._check(chat, paid, e) : this._do(chat, paid, e)) }, found);
    };
    run.maybe = async () => { found = await this._look(paid, fresh); return Boolean(paid.told || (found && !(check && found.say))); };
    Object.assign(run, { who: paid.who, amount: paid.told?.amount, tri: Boolean(paid.tri) });
    return run;
  }
  // le compte d'abord (ce qui attend une réponse), puis Mes Dépenses → { hits, sure } | { say } | null : à l'assistant
  async _look(paid, last) {
    const { target } = paid;
    let rows;
    try { ({ rows } = await this.say.change._rows()); } catch (e) { return paid.strong ? { say: `Je n'ai rien fait : ${e.message}` } : null; }
    const noted = rows.map((e) => ({ ...e, noted: true }));
    if (target.it && last) { const e = noted.find((x) => x.id === last.id); if (e) return { hits: [e], sure: true }; }
    const l = await this.box.list({ all: true });
    if (l.connected && (l.error || l.shut || l.bankError) && !l.cards.length && !l.likely.length) return paid.strong ? { say: `Je n'ai rien fait : ${l.error || l.bankError || 'ta banque est verrouillée.'}` } : null;
    const cards = [...l.cards, ...l.likely].filter((c) => !c.income).map((c) => ({ id: c.key, desc: c.merchant, amount: c.amount, date: c.date, category: c.category, note: c.bank.memo || '', sharedWith: '', myShare: null, card: c }));
    const wanted = target.it ? { name: paid.who } : target;
    const named = !target.it && !target.name && paid.what === 'refund' && paid.who; // « le virement d'hier, je rembourse Paul »
    const now = this.say.now();
    for (const list of [paid.wire || target.it || paid.what === 'inside' ? cards.filter((e) => e.card.bank.wire) : cards, paid.what === 'skip' ? [] : noted]) {
      const his = named ? findSpends(list, { ...wanted, name: paid.who }, { now }) : { hits: [] };
      if (his.hits.length) return his;
      const got = findSpends(list, wanted, { now });
      if (got.hits.length) return named ? { hits: got.hits, sure: false } : got; // au nom d'un autre : demandé
    }
    if (!paid.strong) return null;
    const what = this.say.change._named({ name: wanted.name || '', amount: target.amount ?? null, date: target.date ?? null }).replace(/^cette dépense/, 'ce paiement');
    return { say: `Je n'ai rien fait : je ne trouve pas ${what}, ni parmi les paiements de ta banque à trier, ni dans Mes Dépenses.` };
  }
  // aucun virement à ce nom dans sa banque : écrit dans le Tricount seulement ; il comptera avec le virement
  _told(chat, { who: name, amount, date }, tri) {
    if (amount == null) { this.say.tell(chat); return `Je n'ai rien écrit : je ne trouve pas de virement à ${clean(name, 40)}. Dis-moi combien, par exemple « note un remboursement de 20 € à ${clean(name, 40)} dans le Tricount ».`; }
    return this.back.start(chat, { who: name, tri, amount, date: date || Parse.ymd(this.say.now()), then: async () => `Dans Mes Dépenses, rien pour l'instant${(await this.box.list().catch(() => ({}))).connected ? ' : il comptera quand ta banque montrera le virement' : ''}` });
  }
  _of(c) { return `${clean(c.merchant || c.desc, 60)}, ${euro(c.amount)}, ${this.say._day(c.date)}`; }
  _yesNo(chat, text, yes, { no = null, other = null, choices = YES_NO } = {}) { return this.say.change._ask(chat, { yes, no, other }, 'yesno', text, choices); }

  // lu d'une phrase de l'assistant (lib/spend-proposal.js) : redit avant tout ; « la même » l'est déjà toujours
  _check(chat, paid, e) {
    const who = clean(paid.who, 40);
    const what = { refund: `c'est ton remboursement${who ? ` à ${who}` : ''}`, inside: 'c\'est un virement entre tes comptes', other: `tu l'as payé pour ${who || 'un autre'}, ta part est de 0 €`, skip: 'je le mets de côté, sans l\'ajouter' }[paid.what];
    return this._yesNo(chat, `${this._of(e)} : ${what} ?`, () => this._do(chat, paid, e));
  }
  async _do(chat, paid, e) { return e.noted ? this._noted(chat, paid, e) : this[`_${paid.what}`](chat, paid, e.card); }

  // déjà dans Mes Dépenses : corrigée là, jamais ajoutée une seconde fois
  async _noted(chat, paid, e) {
    const { what, who: name } = paid;
    const { change } = this.say;
    if (paid.tri) {
      const go = () => this._noted(chat, { ...paid, tri: null }, e);
      return this.back.start(chat, { who: name, tri: paid.tri, from: `spend:${e.id}`, amount: e.amount, date: String(e.date).slice(0, 10), spent: true, only: go, then: go });
    }
    if (what === 'same') return `Je n'ai rien changé : ${this._of(e)} est déjà dans Mes Dépenses. S'il y en a une en trop, supprime-la dans l'onglet « Dépenses ».`;
    if (what === 'inside') {
      const { names } = await change._rows();
      const to = names.find((n) => INSIDE.test(n));
      return to ? change._edit(chat, e, { category: to }) : 'Je n\'ai rien changé : Mes Dépenses n\'a pas de catégorie « Virements internes ».';
    }
    if (what === 'other') return change._edit(chat, e, { myShare: '0', ...(name ? { sharedWith: clean(name, 60) } : {}) });
    const note = `Remboursement${name ? ` à ${clean(name, 40)}` : ''}`;
    return change._edit(chat, e, words(e.note).includes(words(note)) ? {} : { note: [e.note, note].filter(Boolean).join(' · ') });
  }

  // ---------- un paiement de la banque ----------
  async _refund(chat, paid, c, asked = {}) {
    // une dépense du même montant : c'est peut-être sa part, que ce virement règle ; la ligne du Tricount le dit mieux
    if (!c.hint && c.maybe.length) c = { ...c, hint: await this.box.paysBack(c.key) };
    const out = c.hint?.out;
    const now = async () => { const l = await this.box.list({ all: true }); return [...l.cards, ...l.likely].find((x) => x.key === c.key); };
    if (paid.tri && !c.hint && !asked.tri) {
      const only = (x) => this._refund(chat, paid, x, { ...asked, tri: true });
      return this.back.start(chat, {
        who: paid.who || (c.bank.wire && c.merchant.replace(/^Virement (?:à |de |d['’])/, '')) || '', tri: paid.tri, from: `bank:${c.key}`, amount: c.amount, date: c.date, spent: true,
        only: () => only(c), then: async () => { const x = await now(); return x ? only(x) : 'Dans Mes Dépenses, rien n\'a changé : ce paiement vient de changer'; },
      });
    }
    const name = clean(paid.who || out?.name || '', 40);
    if (out && !c.hint.sure) {
      const next = async () => {
        await this.box.confirmWho(c.key);
        const x = await now();
        return x?.hint?.out && x.hint.sure ? this._refund(chat, paid, x, asked) : 'Je n\'ai rien ajouté : ce paiement vient de changer. Redis-le.';
      };
      if (asked.tri || (paid.who && words(paid.who) === words(out.name))) return this._try(chat, next);
      return this._yesNo(chat, `Dans le Tricount ${clean(c.hint.name, 60)}, c'est le remboursement à ${clean(out.name, 40)} ?`, next);
    }
    if (out?.advice === 'counted') return this._aside(chat, c, 'settled', `Rangé sans l'ajouter : ce virement rembourse ${name}, et tes parts sont déjà dans Mes Dépenses`);
    const send = async (more = {}) => {
      const said = await this._send(chat, c, { note: [c.note, words(c.note).includes('remboursement') ? '' : `Remboursement${name ? ` à ${name}` : ''}`].filter(Boolean).join(' · '), ...(c.hint ? { hint: c.hint.id } : {}), ...more });
      const { last } = this.say._chat(chat);
      if (last && name) last.refund = { who: name, from: `bank:${c.key}` }; // « et note-le dans le Tricount »
      return said;
    };
    if (out?.advice === 'ask' && !asked.parts) {
      return this._yesNo(chat, `${this._of(c)} : tes parts qu'il règle sont peut-être déjà dans Mes Dépenses, et compteraient deux fois. Je l'ajoute quand même ?`, () => this._refund(chat, paid, c, { ...asked, parts: true }), {
        choices: ['Oui, ajoute-le', 'Déjà compté'],
        other: (t) => (/^(?:(?:non|oui) )?(?:elles sont |c est |il est )?deja (?:compte|dedans|note)/.test(words(t)) ? () => this._aside(chat, c, 'settled', `Rangé sans l'ajouter : ce virement rembourse ${name}, déjà compté`) : null),
      });
    }
    if (c.hint && !out) return this._card(c);
    if (c.maybe.length) {
      const yes = () => send({ anyway: c.maybe.map((x) => x.id) });
      const { rows } = await this.say.change._rows();
      const part = !asked.parts && rows.find((e) => e.noDebit && c.maybe.some((x) => String(x.id) === String(e.id)));
      return part ? this._yesNo(chat, `${this._of(part)}, est déjà dans Mes Dépenses, comme ta part. Si ce virement la règle, il compterait deux fois : je l'ajoute quand même ?`, yes) : this._alike(chat, c, yes);
    }
    // sans ligne dans un Tricount : une part déjà comptée à l'achat (« sans débit bancaire ») serait ce même argent
    if (!out && !asked.parts) {
      const since = this.say.now() - PART_DAYS * 864e5;
      const { rows } = await this.say.change._rows();
      const part = rows.filter((e) => e.noDebit && Date.parse(e.date) >= since).sort((a, b) => b.date.localeCompare(a.date));
      const his = part.filter((e) => paid.who && words(`${e.note} ${e.sharedWith} ${e.desc}`).split(' ').includes(words(paid.who)));
      const [one] = his.length ? his : part;
      if (one) return this._yesNo(chat, `Tu as déjà compté des achats payés par un autre, comme ${this._of(one)}. Si ce virement les règle, il compterait deux fois : je l'ajoute quand même ?`, () => this._refund(chat, paid, c, { ...asked, parts: true }));
    }
    return send();
  }
  async _inside(chat, paid, c) {
    if (c.hint) return this._card(c);
    if (!c.inside) return this._aside(chat, c, 'inside', `Rangé : ${this._of(c)}, un virement entre tes comptes, ne compte pas comme une dépense`);
    if (c.maybe.length) return this._alike(chat, c, () => this._send(chat, c, { category: c.inside, anyway: c.maybe.map((x) => x.id) }));
    return this._send(chat, c, { category: c.inside });
  }
  async _other(chat, paid, c) {
    if (c.hint) return this._card(c);
    const send = (more = {}) => this._send(chat, c, { shared: true, myShare: '0', sharedWith: clean(paid.who, 60), ...more });
    return c.maybe.length ? this._alike(chat, c, () => send({ anyway: c.maybe.map((x) => x.id) })) : send();
  }
  async _skip(chat, paid, c) { return this._aside(chat, c, null, `Mis de côté : ${this._of(c)}. Rien n'est ajouté à Mes Dépenses`); }
  async _same(chat, paid, c) {
    const { rows } = await this.say.change._rows();
    const some = paid.like && !paid.like.it ? findSpends(rows, paid.like, { now: this.say.now() }).hits : rows.filter((e) => c.maybe.some((x) => String(x.id) === String(e.id)));
    const fit = some.filter((e) => Math.round(e.amount * 100) === Math.round(c.amount * 100));
    if (!fit.length) return `Je n'ai rien relié : je ne trouve pas dans Mes Dépenses de dépense de ${euro(c.amount)} qui aille avec ${clean(c.merchant, 60)}.`;
    const link = (e) => this._yesNo(chat, `Je relie ce paiement, ${this._of(c)}, à ${this._of(e)} ? Mes Dépenses ne sait pas défaire ce lien.`, () => this._try(chat, async () => {
      await this.box.same(c.key, e.id);
      this._did(chat, { id: e.id, token: null });
      return `Relié : ${clean(c.merchant, 60)} et ${clean(e.desc, 60)} sont la même dépense, comptée une fois`;
    }));
    return fit.length === 1 ? link(fit[0]) : this.say.change._go(chat, { run: link }, { hits: fit, sure: false });
  }

  // un groupe ou un Tricount y voit un achat partagé : deux avis, sa carte montre les deux
  _card(c) { return `Je n'ai rien fait : ${clean(c.merchant, 60)}, ${euro(c.amount)}, ressemble à un achat partagé dans ${clean(c.hint.name, 60)}. Réponds sur sa carte, dans « À valider ».`; }
  _alike(chat, c, yes) { const [x] = c.maybe; return this._yesNo(chat, `Mes Dépenses a déjà ${clean(x.desc, 60)}, ${euro(x.amount)}, ${this.say._day(String(x.date).slice(0, 10))}. Ce paiement en est un autre : je l'ajoute aussi ?`, yes); }
  async _try(chat, run) { try { return await run(); } catch (e) { this.say.tell(chat); return `${e.unsure ? '' : 'Je n\'ai rien ajouté : '}${e.message}`; } }
  _did(chat, last) {
    const st = this.say._chat(chat);
    if (last) st.last = { ...last, at: +this.say.now() };
    st.news.push('Cortex a rangé lui-même un paiement de la banque, comme l\'utilisateur venait de le dire, et le lui a dit');
    this.say.changed();
    this.say.tell(chat);
  }
  _aside(chat, c, why, line) {
    return this._try(chat, async () => {
      await this.box.ignore(c.key, why);
      this.say._chat(chat).done = { id: crypto.randomBytes(8).toString('hex'), chat, title: clean(c.merchant, 60), line, undo: async () => { await this.box.undoIgnore([c.key]); this.say.changed(); return `Annulé : ${this._of(c)} attend de nouveau ta réponse dans « À valider »`; } };
      this._did(chat, null);
      return line;
    });
  }
  _send(chat, c, more) {
    return this._try(chat, async () => {
      const fields = { desc: c.desc, category: c.category, note: c.note, ...more };
      const r = this.say.spendUndo.keep('bank', c.key, await this.box.send(c.key, fields), LOG_MS);
      const x = r.expense;
      const line = `${r.already ? 'Déjà ajouté' : 'Ajouté'} à Mes Dépenses : ${[clean(x.desc || c.desc, 60), euro(c.amount), this.say._day(c.date), x.category || fields.category].join(', ')}${more.sharedWith === undefined ? '' : `, payé pour ${more.sharedWith || 'un autre'}, ta part ${euro(0)}`}${more.hint ? `. Il rembourse ${clean(c.hint.out.name, 40)}, et ne comptera qu'une fois` : ''}`;
      if (r.undo) this.say._chat(chat).done = { id: crypto.randomBytes(8).toString('hex'), chat, token: r.undo, title: clean(x.desc || c.desc, 60), line };
      this._did(chat, x.id ? { id: x.id, token: r.undo || null } : null);
      return line;
    });
  }
}

module.exports = { readPaid, SpendPaid };
