// Un virement de l'utilisateur qui rembourse quelqu'un, noté dans un Tricount (« remboursement ») : est-ce déjà compté ? Calcul
// pur, en centimes ; lib/groups.js lit les sources, la carte de l'opération montre la réponse (public/bank-card-view.js).
// Ses parts des achats que les autres ont payés, et ce virement, sont le même argent : l'un ou l'autre, jamais les deux.
// - `settled` : les parts que ce remboursement règle. Exactes seulement si le compte retombe à zéro avec lui (entre eux deux,
//   sinon tout le tricount) sans rien d'autre dedans, ou si une seule part fait ce montant. Sinon : celles qui attendaient.
// - `advice` : 'counted' (toutes ses parts sont dans Mes Dépenses et font au moins ce virement : ne pas l'ajouter), 'add' (aucune n'y est, et son virement
//   d'avant à la même personne y est : l'ajouter, et ne plus proposer les parts qu'il règle), sinon 'ask' : rien n'est proposé d'avance.
// - Le nom du tricount peut être un surnom : sans le prénom sur le relevé, « peut-être », donc 'ask', jusqu'à ce que l'utilisateur ait
//   répondu une fois pour cette personne.
'use strict';
const { dayOf, readable } = require('./bank-cards');
const { typedRef, refIn } = require('./spending');
const { isIncome, isRefund, INSIDE } = require('./spend-sense');
const { idOf, HINT } = require('./tricount-cards');
const { lineFor, named, sameWord, whoKey } = require('./group-links');

const CENTS = 2;
const NEAR_DAYS = 10; // une part tapée à la main, autour de l'achat
const NOTED = ['sent', 'same', 'there'];
const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);
const cents = (v) => Math.round(Number(v) * 100);
const num = (d) => Math.round(Date.parse(String(d).slice(0, 10) + 'T00:00:00Z') / 864e5);
const entryOf = (key) => key.replace(/^t:/, '').split('#')[0];

/** keys : les lignes « remboursement » payées par ce virement ; other : à qui → { parts: [{ key, label, c, date }], exact } ou null */
function settled(list, keys, other) {
  const { me } = list;
  const paid = new Set(keys.map(entryOf));
  const target = list.entries.filter((e) => paid.has(e.key));
  if (target.length !== paid.size) return null;
  const last = target.map((e) => e.date).sort().pop();
  const total = target.reduce((n, e) => n + cents(e.shares[other] || 0), 0);
  const back = (e) => e.kind === 'refund';
  const all = list.entries.filter((e) => e.active && e.date <= last && (e.payer === me || e.shares[me])).sort((a, b) => a.date.localeCompare(b.date) || back(a) - back(b));
  const odd = (e) => (e.kind === 'expense' && !e.coherent) || e.foreign || e.currency !== 'EUR' || !['expense', 'refund'].includes(e.kind);
  const mine = (e) => (e.kind === 'expense' && e.payer !== me && !odd(e) ? cents(e.shares[me] || 0) : 0);
  const partsOf = (some) => some.filter((e) => mine(e) > 0).map((e) => ({ key: e.key, label: e.desc || 'Dépense', c: mine(e), date: e.date }));
  const sum = (parts) => parts.reduce((n, p) => n + p.c, 0);
  // depuis la dernière fois que rien n'était dû, jusqu'à ce que ces remboursements remettent à zéro ; only : entre eux deux
  const windowOf = (only) => {
    const some = only ? all.filter((e) => e.payer === only || (e.payer === me && e.shares[only])) : all;
    const others = (e) => (only ? cents(e.shares[only] || 0) : Object.keys(e.shares).reduce((n, u) => n + (u === me ? 0 : cents(e.shares[u])), 0));
    let due = 0;
    let from = 0;
    for (const [i, e] of some.entries()) {
      due += e.payer === me ? -others(e) : cents(e.shares[me] || 0);
      if (Math.abs(due) > CENTS) continue;
      const span = some.slice(from, i + 1);
      if (span.some((x) => paid.has(x.key))) return { span, net: span.some((x) => !back(x) && x.payer === me && others(x) > 0) };
      from = i + 1;
      due = 0;
    }
    return null;
  };
  const windows = [other, null].map(windowOf).filter(Boolean);
  for (const { span, net } of windows) {
    const parts = partsOf(span);
    if (parts.length && !net && !span.some(odd) && span.filter(back).every((e) => paid.has(e.key)) && target.every((e) => span.includes(e)) && Math.abs(sum(parts) - total) <= CENTS) return { parts, exact: true };
  }
  const before = all.findLastIndex((e) => back(e) && e.payer === me && !paid.has(e.key));
  const one = partsOf(all.slice(before + 1).filter((e) => e.payer === other)).filter((p) => Math.abs(p.c - total) <= CENTS);
  if (one.length === 1) return { parts: one, exact: true };
  if (windows.length) return { parts: partsOf(windows[0].span), exact: false };
  return { parts: partsOf(all.slice(before + 1)), exact: false };
}

const isBuy = (e) => !isIncome(e.category) && !isRefund(e.category) && !INSIDE.test(e.category || '');
/** Une part est-elle dans Mes Dépenses ? 'in' ; 'maybe' : une dépense tapée lui ressemble ; 'out' */
function stateOf(part, { expenses, tri }) {
  const id = own(tri, part.key)?.remoteId;
  const ref = typedRef(idOf(part.key));
  if (expenses.some((e) => (id && String(e.id) === String(id)) || refIn(e) === ref)) return 'in';
  return expenses.some((e) => isBuy(e) && Math.abs(cents(e.myShare ?? e.amount) - part.c) <= CENTS && Math.abs(num(e.date) - num(part.date)) <= NEAR_DAYS && sameWord(`${e.desc || ''} ${e.note || ''}`, part.label)) ? 'maybe' : 'out';
}
// l'argent d'une opération est-il dans Mes Dépenses, comme une dépense ? 'noted', 'left' (mise de côté), ou null
function noted(id, { marks, expenses }) {
  const m = id.startsWith('b:') ? own(marks, id.slice(2)) : { status: 'there', id: id.slice(2) };
  if (m?.status === 'ignored') return ['inside', 'twice'].includes(m.why) ? null : 'left';
  const e = NOTED.includes(m?.status) && expenses.find((x) => String(x.id) === String(m.id));
  return e && isBuy(e) ? 'noted' : null;
}
// ce qu'il a fait de son virement d'avant à la même personne
function habitOf(op, who, w) {
  const { name, person } = readable(op.label);
  const links = w.ties.links.filter((t) => t.lines[0].kind === 'back' && t.lines[0].dir < 0 && t.lines[0].who === who);
  const same = (o) => (person && readable(o.label).name === name) || links.some((t) => t.money.id === 'b:' + o.ref);
  const day = dayOf(op);
  const before = [...(w.ops || []).filter((o) => o.amount < 0 && o.ref !== op.ref && dayOf(o) <= day && same(o)).map((o) => ({ id: 'b:' + o.ref, date: dayOf(o) })), ...links.filter((t) => t.money.id.startsWith('e:') && t.money.date <= day).map((t) => t.money)].sort((a, b) => b.date.localeCompare(a.date));
  for (const m of before) { const is = noted(m.id, w); if (is) return is; }
  return null;
}

/** op : un débit { ref, label, amount, bookedOn, paidOn } ; w : ce que lit lib/groups.js → null, ou
 *  { list, line, keys, who, sure, parts: [{ …, state }], exact, covers, habit, advice, hides } ; covers : ses parts font au moins ce virement ; hides : l'ajouter remplace ces parts */
function paybackOf(op, w) {
  if (w.blind || !w.ties || !w.expenses) return null;
  const found = lineFor('b:' + op.ref, w.ties);
  const line = found?.line;
  if (line?.kind !== 'back' || line.dir > 0) return null;
  const list = w.lists.find((l) => l.entries.some((e) => e.key === entryOf(line.key)));
  const what = list && settled(list, found.keys, line.who.slice(list.id.length + 1));
  if (!what) return null;
  const me = readable(op.label);
  const link = w.ties.links.find((t) => t.money.id === 'b:' + op.ref);
  const known = me.person && (own(w.ties.who, whoKey(me.name, line.who)) === 1 || w.ties.links.some((t) => t.by === 'you' && t.lines[0].who === line.who && t.money.name === me.name));
  const sure = Boolean(link) && (link.by === 'you' || known || named(line.name, op.label));
  const parts = what.parts.map((p) => ({ ...p, state: stateOf(p, w) }));
  const all = (state) => parts.length > 0 && parts.every((p) => p.state === state);
  const habit = habitOf(op, line.who, w);
  const hides = sure && what.exact && all('out');
  const covers = what.exact || parts.reduce((n, p) => n + p.c, 0) >= Math.abs(cents(op.amount)) - CENTS; // moins que le virement : le reste n'est pas expliqué
  // sa part ne compte que par son virement (réglage) : rien d'autre ne la comptera, s'il n'en a noté aucune
  const only = w.later && sure && parts.every((p) => p.state === 'out');
  const advice = only ? 'add' : sure && all('in') && covers ? 'counted' : hides && habit === 'noted' ? 'add' : 'ask';
  return { list, line, keys: found.keys, who: line.name || 'quelqu\'un', sure, parts, exact: what.exact, covers, habit, hides, advice };
}

/** Les parts réglées par un virement déjà dans Mes Dépenses → Map(ligne → { who, date, amount, sure }) : les ajouter compterait deux fois */
function paidParts(w) {
  const out = new Map();
  if (w.blind || !w.ties || !w.expenses) return out;
  for (const t of w.ties.links) {
    const [line] = t.lines;
    if (line.kind !== 'back' || line.dir > 0 || noted(t.money.id, w) !== 'noted') continue;
    const list = w.lists.find((l) => l.entries.some((e) => e.key === entryOf(line.key)));
    const what = list && settled(list, t.lines.map((l) => l.key), line.who.slice(list.id.length + 1));
    // pas exact : seulement s'il a compté ses parts « quand je rembourse » un temps, et toujours dit « peut-être »
    if (what?.exact || (what && w.wasLater)) for (const p of what.parts) if (what.exact || !out.has(p.key)) out.set(p.key, { who: line.name || 'quelqu\'un', date: t.money.date, amount: t.money.c / 100, sure: what.exact && (t.by === 'you' || named(line.name, t.money.label)) });
  }
  // un remboursement ajouté depuis sa ligne, sans virement (`lost` de lib/tricount-cards.js)
  for (const list of w.lists.filter((l) => l.me)) for (const e of list.entries) {
    const m = e.kind === 'refund' && e.payer === list.me && own(w.tri, e.key);
    const x = m && m.remoteId && w.expenses.find((y) => String(y.id) === String(m.remoteId));
    const to = x && isBuy(x) && Object.keys(e.shares).find((u) => u !== list.me && e.shares[u] > 0);
    const what = to && settled(list, [e.key], to);
    if (what) for (const p of what.parts) if (!out.has(p.key)) out.set(p.key, { who: list.members.find((y) => y.uuid === to)?.name || 'quelqu\'un', date: e.date, amount: e.amount, sure: what.exact });
  }
  return out;
}

const APART_DAYS = 3; // le même repas, noté dans deux tricounts
/** Il a avancé pour deux dans un tricount (P, sa part s, celle des autres o) ce qu'un ami avait payé dans un autre (sa part s aussi), et
 *  lui a viré d'un coup son remboursement noté R plus o : P est peut-être déjà dans ce virement → Map(ligne de P → { who, date, amount,
 *  over, title }). Il faut tout à la fois, au centime : même part s à APART_DAYS jours, un virement noté comme une dépense, au nom de cet
 *  ami, de R + o exactement, à NEAR_DAYS jours de R ; un seul virement possible, et une seule avance pour lui. Dit, jamais décidé. */
function advances(w) {
  const out = new Map();
  if (w.blind || !w.expenses) return out;
  const lists = w.lists.filter((l) => l.me);
  const plain = (e, kind) => e.active && e.kind === kind && !e.foreign && e.currency === 'EUR';
  const labels = new Map((w.ops || []).filter((o) => NOTED.includes(own(w.marks, o.ref)?.status)).map((o) => [String(w.marks[o.ref].id), o.label]));
  const tells = (x, list, u) => {
    const label = labels.get(String(x.id)) || '';
    const name = list.members.find((m) => m.uuid === u)?.name || '';
    return named(name, `${x.desc || ''} ${x.note || ''}`) || (label && (named(name, label) || own(w.ties?.who, whoKey(readable(label).name, `${list.id}:${u}`)) === 1));
  };
  const hits = [];
  for (const b of lists) for (const p of b.entries) {
    const s = cents(p.shares[b.me] || 0);
    const over = cents(p.amount) - s;
    if (!plain(p, 'expense') || !p.coherent || p.payer !== b.me || s <= 0 || over <= 0) continue;
    for (const a of lists) {
      if (a.id === b.id) continue;
      const friends = new Set(a.entries.filter((f) => plain(f, 'expense') && f.coherent && f.payer !== a.me && cents(f.shares[a.me] || 0) === s && Math.abs(num(f.date) - num(p.date)) <= APART_DAYS).map((f) => f.payer));
      for (const r of friends.size ? a.entries : []) {
        const [to, more] = Object.keys(r.shares).filter((u) => u !== a.me && r.shares[u] > 0);
        if (!plain(r, 'refund') || r.payer !== a.me || more || !friends.has(to) || r.date < p.date) continue;
        const total = cents(r.shares[to]) + over;
        for (const x of w.expenses) if (isBuy(x) && cents(x.amount) === total && Math.abs(num(x.date) - num(r.date)) <= NEAR_DAYS && tells(x, a, to)) hits.push({ key: p.key, id: String(x.id), who: a.members.find((m) => m.uuid === to)?.name || 'quelqu\'un', date: String(x.date).slice(0, 10), amount: Number(x.amount), over: over / 100, title: a.title });
      }
    }
  }
  for (const { key, id, ...say } of hits) if (!hits.some((h) => (h.key === key) !== (h.id === id))) out.set(key, say);
  return out;
}

/** Ses remboursements notés dans un Tricount dont l'argent ne se voit nulle part (espèces, autre compte), quand les parts qu'ils
 *  règlent sont connues et qu'aucune n'est notée → [{ key, list, who, date, amount, buys }] ; null : la banque ne se lit pas */
function unseenBacks(w) {
  if (w.blind || !w.ties || !w.expenses) return null;
  const known = new Set([...w.ties.links, ...w.ties.asks].flatMap((t) => t.lines.map((l) => entryOf(l.key)))); // un virement y répond, ou peut-être
  return w.lists.filter((l) => l.me).flatMap((list) => list.entries.flatMap((e) => {
    const [to, more] = Object.keys(e.shares).filter((u) => u !== list.me && e.shares[u] > 0);
    if (!e.active || e.kind !== 'refund' || e.payer !== list.me || e.foreign || e.currency !== 'EUR' || !to || more || known.has(e.key) || own(w.tri, e.key)) return [];
    const parts = settled(list, [e.key], to)?.parts || [];
    if (!parts.length || parts.some((p) => stateOf(p, w) !== 'out')) return [];
    return [{ key: e.key, list: list.id, who: list.members.find((m) => m.uuid === to)?.name || 'quelqu\'un', date: e.date, amount: e.shares[to], buys: buysOf(list, parts) }];
  }));
}
/** Des parts, telles que lib/spend-sense.js les lit pour une catégorie */
function buysOf(list, parts) {
  const by = new Map(list.entries.map((e) => [e.key, e]));
  return parts.map((p) => ({ name: p.label, text: HINT[by.get(p.key)?.category] || '', amount: p.c / 100 }));
}

module.exports = { settled, paybackOf, paidParts, advances, unseenBacks, buysOf, entryOf };
