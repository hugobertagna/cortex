// Un virement ou un achat de l'utilisateur ↔ les lignes de ses Tricounts (écran Argent, Groupes). Calcul pur, en centimes ;
// lib/groups.js lit les sources et garde les réponses. C'est un renseignement : rien n'est écrit dans Mes Dépenses ni dans Tricount.
// - Sources : les opérations de la banque, et les dépenses de Mes Dépenses d'avant la plus vieille opération (jamais les deux
//   pour un même argent). Banque reliée mais illisible : rien n'est relié, on ne sait pas ce qui manque.
// - Remboursement, reçu ou fait ↔ virement du même sens : même montant à CENTS près, de EARLY jours avant à LATE jours après.
//   Achat payé par l'utilisateur ↔ débit de même montant à BUY_DAYS près.
// - Relié d'office seulement sans rival des deux côtés : un seul virement possible, une seule ligne possible. Entre plusieurs, le
//   prénom (ou le nom du marchand) départage s'il ne va qu'à un. Un virement qui nomme un autre membre n'est pas proposé.
// - Le nom d'un Tricount peut être un surnom. Un virement qui dit lui-même « tricount » ou « remboursement », du même montant et
//   du même jour ou presque, est donc toujours demandé, jamais relié d'office : ni écarté parce qu'un autre membre porte ce
//   prénom, ni oublié parce qu'un autre virement irait aussi. `said.who` : ce qu'il a répondu pour cette personne.
// - Virement arrondi au-dessus, ou groupé (la somme de plusieurs lignes d'une même personne) : toujours demandé.
// - Une ligne sans virement, un virement sans ligne : normal, donc rien n'est dit.
// - `lineFor` : la ligne d'une opération, sûre ou seulement probable ; `owedBack` : une rentrée d'argent qui vient d'une
//   personne avec qui un achat récent est partagé, déjà dans Mes Dépenses ou pas encore (ligne de Tricount, paiement à ajouter) : la
//   rentrée se range souvent la première. Sans groupe, c'est ce qui aide la carte (lib/groups.js).
'use strict';
const crypto = require('crypto');
const { dayOf, readable } = require('./bank-cards');
const { refIn, typedRef, NO_DEBIT } = require('./spending');
const { wordsOf } = require('./spend-words');
const { isIncome, isRefund, INSIDE } = require('./spend-sense');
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
const BACK_DAYS = 90; // un ami rend rarement plus tard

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

const TELLS = /\b(tricount|remb|rembours\w*)\b/;
/** Le nom d'un relevé et celui d'un Tricount, en empreinte : ce que `said.who` retient (1 la même personne, 0 non) */
const whoKey = (name, who) => crypto.createHash('sha256').update(`${name}|${who}`).digest('hex').slice(0, 32);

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
  const bank = (ops || []).map((o) => { const { name, person } = readable(o.label); const move = TRANSFER.test(fold(o.label)); return { id: 'b:' + o.ref, dir: o.amount > 0 ? 1 : -1, c: Math.abs(cents(o.amount)), date: dayOf(o), name, person, label: o.label, move, tells: (move ? TELLS : /\btricount\b/).test(fold(o.label)) }; }); // « remboursement » sans virement : un magasin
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
 * said : { yes: { <argent>: [lignes] }, no: { '<argent>|<ligne>[+<ligne>…]': 1 }, who: { <whoKey>: 1 | 0 } } ; busy : les ids d'argent déjà pris pour autre chose ;
 * written : { <argent>: '<ligne sans t:>' }, les lignes que Cortex a écrites pour ce paiement.
 * → { blind, links: [{ money, lines, why, by: 'you' | 'auto' }], asks: [{ id, kind: 'line' | 'bundle', … , choices: [{ v, label, does }] }] }
 */
function tie({ lists = [], ops = null, blind = false, expenses = null, said = {}, busy = new Set(), written = {} } = {}) {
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
  for (const [id, key] of Object.entries(written)) {
    const m = money.find((x) => x.id === id);
    const l = lines.find((x) => x.key === 't:' + key);
    if (m && l && !usedMoney.has(id) && !usedLine.has(l.key) && !no(m, [l.key])) link(m, [l], 'Ajoutée au Tricount depuis ce paiement', 'auto');
  }

  // ----- même montant -----
  const byCents = new Map();
  for (const m of money) if (!usedMoney.has(m.id)) { if (!byCents.has(m.c)) byCents.set(m.c, []); byCents.get(m.c).push(m); }
  const same = (m, l) => (m.person && l.who ? own(said.who, whoKey(m.name, l.who)) : undefined);
  const fit = (m, l) => (l.kind === 'buy' ? sameWord(m.label, l.label) : named(l.name, m.label) || same(m, l) === 1);
  const wrong = (m, l) => l.kind === 'back' && !fit(m, l) && l.others.some((n) => named(n, m.label));
  const pairs = [];
  for (const l of lines) {
    if (usedLine.has(l.key)) continue;
    for (let c = l.c - CENTS; c <= l.c + CENTS; c++) for (const m of byCents.get(c) || []) {
      const d = num(m.date) - num(l.date);
      const near = l.kind === 'buy' ? Math.abs(d) <= BUY_DAYS : d >= -EARLY && d <= LATE;
      if (m.dir !== l.dir || !near || no(m, [l.key])) continue;
      const hit = fit(m, l);
      if (!hit && same(m, l) === 0) continue; // il a dit que ce n'est pas cette personne
      const tells = l.kind === 'back' && !hit && Boolean(m.tells) && Math.abs(d) <= ROUND_DAYS;
      const odd = wrong(m, l) || (l.kind === 'back' && !hit && !m.move); // un autre membre nommé, ou un remboursement de magasin
      if (odd && !tells) continue;
      pairs.push({ m, l, d, hit, tells, odd });
    }
  }
  const alone = (p, list) => list.every((x) => x === p || (x.m !== p.m && x.l !== p.l));
  const hits = pairs.filter((p) => p.hit);
  const beaten = (p) => pairs.some((x) => x.tells && x.l === p.l && x !== p && Math.abs(x.d) < Math.abs(p.d)); // un autre virement le dit, plus près du jour
  const sure = pairs.filter((p) => !p.odd && !beaten(p) && (alone(p, pairs) || (p.hit && alone(p, hits))));
  for (const p of sure) link(p.m, [p.l], `Même montant, ${later(p.d)}${p.hit ? (p.l.kind === 'buy' ? ', même nom' : named(p.l.name, p.m.label) ? ', à son nom' : ', tu as dit que c\'est elle') : ', un seul possible'}`, 'auto');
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

/** La ligne d'un Tricount pour cet argent (« b:<réf> ») : { line, keys, sure } ou null ; pas sûre : une question attend encore */
function lineFor(id, { links, asks }) {
  const t = links.find((x) => x.money.id === id);
  if (t) return { line: t.lines[0], keys: t.lines.map((l) => l.key), sure: true, you: t.by === 'you' };
  const some = asks.flatMap((a) => { const m = a.kind === 'bundle' ? a.money.id === id && a.money : a.choices.find((c) => c.v === id)?.money; return m ? [{ line: a.lines[0], keys: a.lines.map((l) => l.key), sure: false, far: (sameWord(m.label, a.lines[0].list) ? 0 : 2000) + (sameWord(m.label, a.lines[0].label) ? 0 : 1000) + Math.abs(num(m.date) - num(a.lines[0].date)) }] : []; });
  return some.sort((a, b) => a.far - b.far)[0] || null;
}

// les achats partagés que quelqu'un peut rendre : { name, exact, total, date, e (la dépense), t (sa ligne de Tricount), o (le paiement à ajouter), whole }
function sharesOf(op, c, { expenses, lists, tri = {}, soon = [] }) {
  const near = (date) => { const d = num(op.date) - num(String(date).slice(0, 10)); return d >= -EARLY && d <= BACK_DAYS; };
  const some = (x, others, list = null) => {
    const with_ = list ? list.members.filter((m) => m.uuid !== list.me).map((m) => m.name) : String(x.sharedWith || '').split(/[,;&+/]| et /);
    const names = with_.map((n) => n.trim()).filter(Boolean);
    const name = names.find((n) => named(n, op.label));
    return name ? [{ name, exact: Math.abs(c - others / names.length) <= CENTS || (names.length > 1 && !list && Math.abs(c - others) <= CENTS), total: cents(x.amount), date: String(x.date).slice(0, 10) }] : [];
  };
  const noted = expenses.flatMap((e) => {
    const others = e.myShare == null ? 0 : cents(e.amount) - cents(e.myShare);
    if (others <= 0 || isIncome(e.category) || INSIDE.test(e.category || '') || !near(e.date)) return [];
    const list = lists.find((l) => l.me && l.title && fold(l.title).slice(0, 60) === fold(e.sharedWith)); // une dépense de Tricount porte son titre
    return some(e, others, list).map((h) => ({ ...h, e }));
  });
  // une ligne de Tricount qu'il a payée : la part de cette personne, au centime ; un autre montant ne dit rien
  const due = lists.flatMap((list) => (list.me ? list.entries : []).flatMap((t) => {
    if (!t.active || t.kind !== 'expense' || t.payer !== list.me || !t.coherent || t.foreign || t.currency !== 'EUR' || !near(t.date)) return [];
    const who = list.members.find((m) => m.uuid !== list.me && t.shares[m.uuid] > 0 && Math.abs(cents(t.shares[m.uuid]) - c) <= CENTS && named(m.name, op.label));
    if (!who) return [];
    const total = cents(t.amount);
    const id = own(tri, t.key)?.remoteId;
    const full = (e) => e.myShare == null && isBuy(e) && (id ? String(e.id) === String(id) : cents(e.amount) === total && Math.abs(num(String(e.date).slice(0, 10)) - num(t.date)) <= BUY_DAYS);
    return [{ name: who.name, exact: true, total, date: t.date, t, list, id, whole: expenses.some(full) }];
  }));
  // un paiement pas encore ajouté, dont Mes Dépenses propose le partage
  const next = soon.flatMap((o) => (near(o.date) ? some(o, cents(o.amount) - cents(o.myShare)).filter((h) => h.exact).map((h) => ({ ...h, o })) : []));
  // le même achat à plusieurs endroits : une fois, là où la part est exacte
  const out = [];
  for (const h of [...noted, ...due, ...next]) {
    const k = out.findIndex((x) => !(h.e && x.e) && !(h.t && x.t) && !(h.o && x.o) && (h.id && x.e ? String(x.e.id) === String(h.id) : x.total === h.total && Math.abs(num(x.date) - num(h.date)) <= BUY_DAYS));
    if (k < 0) out.push(h); else if (h.exact && !out[k].exact) out[k] = h;
  }
  return out;
}
const isBuy = (e) => !isIncome(e.category) && !isRefund(e.category) && !INSIDE.test(e.category || '');

/**
 * op : une rentrée { ref, label, amount, date } → { e, t, list, o, name, whole, sure } ou null : la dépense partagée (e), la ligne de Tricount
 * pas encore ajoutée (t), ou le paiement à ajouter (o, de `soon`) ; name : qui rend. Sûre seulement si le montant est exactement la part de
 * cette personne, pas déjà rendue, et sans autre achat possible ; sinon la carte demande.
 */
function owedBack(op, { expenses, lists, ops = null, marks = {}, tri = {}, soon = [] }) {
  if (!TRANSFER.test(fold(op.label))) return null;
  const c = cents(op.amount);
  const hits = sharesOf(op, c, { expenses: expenses || [], lists, tri, soon });
  if (!hits.length) return null;
  const far = (h) => Math.abs(num(op.date) - num(h.date));
  const [best] = hits.sort((a, b) => b.exact - a.exact || far(a) - far(b));
  const before = (date) => { const d = num(op.date) - num(String(date).slice(0, 10)); return d >= 0 && d <= BACK_DAYS; };
  const same = (amount, text) => Math.abs(cents(amount) - c) <= CENTS && named(best.name, text);
  const near = (x) => { const d = num(op.date) - num(String(x.date).slice(0, 10)); return d >= -EARLY && d <= BACK_DAYS; };
  // déjà rendu : noté dans Mes Dépenses, ou un autre virement d'avant, pas encore rangé ; le même argent n'est compté qu'une fois
  const given = (expenses || []).filter((x) => (isRefund(x.category) || isIncome(x.category)) && near(x) && same(x.amount, `${x.desc || ''} ${x.note || ''}`)).length;
  const dropped = (o) => { const m = own(marks, o.ref); return m?.status === 'ignored' && m.why !== 'refund'; };
  const wired = (ops || []).filter((o) => o.ref !== op.ref && o.amount > 0 && before(dayOf(o)) && same(o.amount, o.label) && TRANSFER.test(fold(o.label)) && !dropped(o)).length;
  const exact = hits.filter((h) => h.exact);
  const open = exact.length - Math.max(given, wired);
  return { ...best, sure: best.exact && !best.whole && (exact.every((h) => h.e) ? open > 0 : open === 1) };
}

module.exports = { tie, lineFor, whoKey, owedBack, linesOf, moneyOf, named, sameWord };
