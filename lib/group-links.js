// Un virement ou un achat de l'utilisateur ↔ les lignes de ses Tricounts (écran Argent, Groupes). Calcul pur, en centimes ;
// lib/groups.js lit les sources et garde les réponses. C'est un renseignement : rien n'est écrit dans Mes Dépenses ni dans Tricount.
// - Sources : les opérations de la banque, et les dépenses de Mes Dépenses d'avant la plus vieille opération (jamais les deux
//   pour un même argent). Banque reliée mais illisible : rien n'est relié, on ne sait pas ce qui manque.
// - Remboursement, reçu ou fait ↔ virement du même sens : même montant à CENTS près, de EARLY jours avant à LATE jours après.
//   Achat payé par l'utilisateur ↔ débit de même montant à BUY_DAYS près.
// - Relié d'office seulement sans rival des deux côtés : un seul virement possible, une seule ligne possible. Entre plusieurs, le
//   prénom (ou le nom du marchand) départage s'il ne va qu'à un. Un virement qui nomme un autre membre n'est jamais proposé.
// - Virement arrondi au-dessus, ou groupé (la somme de plusieurs lignes d'une même personne) : toujours demandé.
// - Une ligne sans virement, un virement sans ligne : normal, donc rien n'est dit.
'use strict';
const { dayOf, readable } = require('./bank-cards');
const { refIn, typedRef, NO_DEBIT } = require('./spending');
const { wordsOf } = require('./spend-words');
const { isIncome, INSIDE } = require('./spend-sense');
const { idOf } = require('./tricount-cards');

const CENTS = 2;
const EARLY = 4;
const LATE = 21;
const BUY_DAYS = 10;
const ROUND_DAYS = 3;
const ROUND_MAX = 100; // arrondi à l'euro ou aux 50 centimes : moins d'un euro de plus
const BUNDLE_DAYS = 200; // les lignes d'un virement groupé sont parfois anciennes
const BUNDLE_LINES = 12; // les plus récentes d'une personne ; toutes les sommes de 2 à 4 lignes
const WORTH = 2000; // sans prénom, une somme plus petite tombe juste par hasard
const MAX_CHOICES = 5;

const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const cents = (v) => Math.round(Number(v) * 100);
const num = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / 864e5);
// le prénom d'une personne dans un libellé de virement
function named(name, label) {
  const first = fold(name).replace(/[^a-z0-9' -]+/g, ' ').trim().split(' ')[0].split(/[^a-z0-9]+/).filter((x) => x.length > 1);
  const words = new Set(fold(label).split(/[^a-z0-9]+/));
  return first.length > 0 && first.every((x) => words.has(x));
}
const sameWord = (a, b) => { const x = wordsOf(b).filter((w) => w.length >= 4); return wordsOf(a).some((w) => w.length >= 4 && x.includes(w)); };
const TRANSFER = /\b(virement|vir|virt|wero|paylib|lydia|paypal|revolut)\b/;

/** Les lignes qui ont dû faire bouger de l'argent : { key, kind: 'back' | 'buy', dir, c, date, label, list, who, name, others } */
function linesOf(lists) {
  const out = [];
  for (const list of lists) {
    if (!list.me) continue;
    const nameOf = (u) => list.members.find((m) => m.uuid === u)?.name || '';
    for (const e of list.entries) {
      if (!e.active || e.foreign || e.currency !== 'EUR') continue;
      const base = { date: e.date, list: list.title };
      if (e.kind === 'expense') {
        if (e.payer === list.me && e.coherent) out.push({ ...base, key: 't:' + e.key, kind: 'buy', dir: -1, c: cents(e.amount), label: e.desc || 'Dépense' });
        continue;
      }
      if (e.kind !== 'refund') continue;
      const to = Object.keys(e.shares).filter((u) => u !== e.payer && e.shares[u] > 0);
      for (const u of to) {
        if ((e.payer === list.me) === (u === list.me)) continue; // entre deux autres personnes
        const other = u === list.me ? e.payer : u;
        out.push({ ...base, key: 't:' + e.key + (to.length > 1 ? '#' + u : ''), kind: 'back', dir: u === list.me ? 1 : -1, c: cents(e.shares[u]), label: e.desc || 'Remboursement', who: `${list.id}:${other}`, name: nameOf(other), others: list.members.filter((m) => m.uuid !== list.me && m.uuid !== other).map((m) => m.name) });
      }
    }
  }
  return out;
}

/** L'argent qui a bougé : { id: 'b:<réf>' | 'e:<dépense>', dir, c, date, name, label, move } ; move : un virement, d'après son libellé */
function moneyOf({ ops, expenses, lists }) {
  const bank = (ops || []).map((o) => ({ id: 'b:' + o.ref, dir: o.amount > 0 ? 1 : -1, c: Math.abs(cents(o.amount)), date: dayOf(o), name: readable(o.label).name, label: o.label, move: TRANSFER.test(fold(o.label)) }));
  const first = bank.reduce((d, o) => (d && d < o.date ? d : o.date), null);
  const mine = new Set(lists.flatMap((l) => l.entries.map((e) => typedRef(idOf(e.key))))); // ajoutée depuis sa carte Tricount : la ligne elle-même, pas une preuve
  const old = (expenses || []).filter((x) => /^\d{4}-\d{2}-\d{2}/.test(String(x.date)) && !INSIDE.test(x.category || '') && !mine.has(refIn(x)) && !String(x.note || '').includes(NO_DEBIT)).map((x) => {
    const label = `${x.desc || ''} ${x.note || ''}`;
    const dir = isIncome(x.category) ? 1 : -1;
    return { id: 'e:' + x.id, dir, c: Math.abs(cents(x.amount)), date: String(x.date).slice(0, 10), name: String(x.desc || 'Dépense').slice(0, 80), label, move: dir > 0 || TRANSFER.test(fold(label)) };
  }).filter((x) => !first || (x.date < first && !bank.some((o) => o.dir === x.dir && o.c === x.c && Math.abs(num(o.date) - num(x.date)) <= BUY_DAYS)));
  return [...bank, ...old];
}

const later = (d) => (d === 0 ? 'le même jour' : `${Math.abs(d)} jour${Math.abs(d) > 1 ? 's' : ''} ${d > 0 ? 'après' : 'avant'}`);

/**
 * said : { yes: { <argent>: [lignes] }, no: { '<argent>|<ligne>[+<ligne>…]': 1 } } ; busy : les ids d'argent déjà pris pour autre chose.
 * → { blind, links: [{ money, lines, why, by: 'you' | 'auto' }], asks: [{ id, kind: 'line' | 'bundle', … , choices: [{ v, label, does }] }] }
 */
function tie({ lists = [], ops = null, blind = false, expenses = null, said = {}, busy = new Set() } = {}) {
  if (blind) return { blind: true, links: [], asks: [] };
  const lines = linesOf(lists);
  const money = moneyOf({ ops, expenses, lists }).filter((m) => !busy.has(m.id));
  const no = (m, keys) => Boolean(own(said.no, `${m.id}|${keys.join('+')}`));
  const links = [];
  const usedLine = new Set();
  const usedMoney = new Set();
  const link = (m, some, why, by) => { links.push({ money: m, lines: some, why, by }); usedMoney.add(m.id); for (const l of some) usedLine.add(l.key); };
  for (const [id, keys] of Object.entries(said.yes || {})) {
    const m = money.find((x) => x.id === id);
    const some = keys.map((k) => lines.find((l) => l.key === k)).filter(Boolean);
    if (m && some.length === keys.length && !some.some((l) => usedLine.has(l.key))) link(m, some, 'Tu l\'as confirmé', 'you');
    else if (!m) for (const l of some) usedLine.add(l.key); // sorti de la liste de la banque : la réponse vaut toujours, rien n'est redemandé
  }

  // ----- même montant -----
  const byCents = new Map();
  for (const m of money) if (!usedMoney.has(m.id)) { if (!byCents.has(m.c)) byCents.set(m.c, []); byCents.get(m.c).push(m); }
  const fit = (m, l) => (l.kind === 'buy' ? sameWord(m.label, l.label) : named(l.name, m.label));
  const wrong = (m, l) => l.kind === 'back' && !fit(m, l) && l.others.some((n) => named(n, m.label));
  const pairs = [];
  for (const l of lines) {
    if (usedLine.has(l.key)) continue;
    for (let c = l.c - CENTS; c <= l.c + CENTS; c++) for (const m of byCents.get(c) || []) {
      const d = num(m.date) - num(l.date);
      const near = l.kind === 'buy' ? Math.abs(d) <= BUY_DAYS : d >= -EARLY && d <= LATE;
      if (m.dir !== l.dir || !near || wrong(m, l) || no(m, [l.key])) continue;
      const hit = fit(m, l);
      if (l.kind === 'back' && !hit && !m.move) continue; // un remboursement de magasin, pas un ami
      pairs.push({ m, l, d, hit });
    }
  }
  const alone = (p, list) => list.every((x) => x === p || (x.m !== p.m && x.l !== p.l));
  const hits = pairs.filter((p) => p.hit);
  const sure = pairs.filter((p) => alone(p, pairs) || (p.hit && alone(p, hits)));
  for (const p of sure) link(p.m, [p.l], `Même montant, ${later(p.d)}${p.hit ? (p.l.kind === 'buy' ? ', même nom' : ', à son nom') : ', un seul possible'}`, 'auto');
  const left = (p) => !usedMoney.has(p.m.id) && !usedLine.has(p.l.key);

  // ----- arrondi au-dessus -----
  const near = pairs.filter(left);
  for (const l of lines) {
    if (l.kind !== 'back' || usedLine.has(l.key) || near.some((p) => p.l === l)) continue;
    for (const m of money) {
      const d = num(m.date) - num(l.date);
      if (usedMoney.has(m.id) || m.dir !== l.dir || m.c <= l.c + CENTS || m.c - l.c >= ROUND_MAX || m.c % 50 || Math.abs(d) > ROUND_DAYS || wrong(m, l) || no(m, [l.key])) continue;
      const hit = fit(m, l);
      if (hit || m.move) near.push({ m, l, d, hit, round: true });
    }
  }

  // ----- groupé : un virement pour plusieurs lignes d'une même personne -----
  const asks = [];
  const bundled = new Set();
  const people = new Map();
  for (const l of lines) if (l.kind === 'back' && !usedLine.has(l.key)) { const k = `${l.who}|${l.dir}`; if (!people.has(k)) people.set(k, []); people.get(k).push(l); }
  for (const m of money) {
    if (usedMoney.has(m.id) || near.some((p) => p.m === m)) continue;
    const found = [];
    for (const all of people.values()) {
      if (all.length < 2 || all[0].dir !== m.dir || wrong(m, all[0])) continue;
      const hit = fit(m, all[0]);
      if (!hit && (!m.move || m.c < WORTH)) continue;
      const some = all.filter((l) => { const d = num(m.date) - num(l.date); return d >= -EARLY && d <= BUNDLE_DAYS; }).sort((a, b) => b.date.localeCompare(a.date)).slice(0, BUNDLE_LINES);
      const pick = (from, got, sum) => {
        if (got.length > 1 && Math.abs(sum - m.c) <= CENTS && !no(m, got.map((l) => l.key))) found.push({ hit, got });
        if (got.length < 4) for (let i = from; i < some.length; i++) if (sum + some[i].c <= m.c + CENTS) pick(i + 1, [...got, some[i]], sum + some[i].c);
      };
      pick(0, [], 0);
    }
    const best = found.filter((f) => f.hit).length ? found.filter((f) => f.hit) : found.length === 1 ? found : [];
    if (!best.length || best.length > 3) continue; // trop de sommes possibles : ce n'est plus un indice
    const { got } = best.sort((a, b) => a.got.length - b.got.length)[0];
    if (got.some((l) => bundled.has(l.key))) continue;
    for (const l of got) bundled.add(l.key);
    const keys = got.map((l) => l.key);
    asks.push({ id: `bundle:${m.id}|${keys.join('+')}`, kind: 'bundle', money: m, lines: got, choices: [{ v: 'yes', does: [['yes', m.id, keys]] }, { v: 'no', does: [['no', `${m.id}|${keys.join('+')}`]] }] });
  }
  // ----- une question par ligne, les plus probables d'abord -----
  for (const l of lines) {
    const some = near.filter((p) => p.l === l && left(p)).sort((a, b) => b.hit - a.hit || Math.abs(a.d) - Math.abs(b.d)).slice(0, MAX_CHOICES);
    if (some.length) asks.push({ id: `line:${l.key}`, kind: 'line', lines: [l], round: some.every((p) => p.round), choices: [...some.map((p) => ({ v: p.m.id, money: p.m, does: [['yes', p.m.id, [l.key]]] })), { v: 'no', does: some.map((p) => ['no', `${p.m.id}|${l.key}`]) }] });
  }
  const rank = (a) => (a.kind === 'bundle' ? 0 : a.lines[0].kind === 'back' ? 1 : 2);
  asks.sort((a, b) => rank(a) - rank(b) || b.lines[0].date.localeCompare(a.lines[0].date));
  links.sort((a, b) => b.money.date.localeCompare(a.money.date));
  return { blind: false, links, asks };
}

module.exports = { tie, linesOf, moneyOf, named, sameWord };
