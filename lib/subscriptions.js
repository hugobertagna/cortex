// Les abonnements surveillés de l'écran Argent (« Récurrentes »), trouvés dans les débits de la banque : fonctions pures et
// déterministes, sans page, sans disque, sans réseau (l'état et les réponses de l'utilisateur : lib/subscriptions-box.js).
// Dans le doute, rien : mieux vaut un abonnement manqué qu'une fausse alerte.
//
// Un abonnement = TOUS les paiements d'un même prix, au centime, chez un marchand, tombés à la même date chaque mois, chaque
// trimestre ou chaque an (`rhythm` : 31 janvier, 28 février, 31 mars = le 31). Ne le sont donc pas : des courses (montants et
// jours différents), un loyer dont les charges changent, un café au même prix deux fois par semaine. Jamais regardés : un
// virement (ami, épargne), un loyer, un crédit, un paiement en plusieurs fois, un impôt (`NEVER`), PayPal sans nom de marchand.
// Combien de fois : `needs`. Deux suffisent si c'est rangé dans « Abonnements » ou si c'est une enseigne qui ne vend que
// cela ; trois sinon ; quatre, au jour près, chez un magasin, un restaurant, une station…
// La banque ne garde que six mois : avant, les dépenses de Mes Dépenses servent de dates (jamais deux fois le même achat).
//
// Les alertes (`alerts`), sur un débit de moins de ALERT_DAYS jours, une seule par débit :
// - again : débité après « Je l'ai résilié » ;
// - trial : un essai gratuit (dit par un mail) ou à petit prix, puis le vrai prix ;
// - back : revenu après deux échéances sans débit, dans une période que Cortex a vraiment lue ;
// - rise : l'ancien prix a tenu (trois fois), le nouveau tombe à la date attendue. Forfait mobile et énergie : au deuxième
//   débit seulement, un hors-forfait n'est pas une hausse ;
// - double : deux débits du même prix à DOUBLE_DAYS jours au plus, après des mois à un seul, sans mois manqué à rattraper ni
//   remboursement. Deux débits tous les mois sont deux abonnements (`times`).
'use strict';
const crypto = require('crypto');
const { wordsOf, fold } = require('./spend-words');
const { dayOf, readable, addDays } = require('./bank-cards');
const { genreOf } = require('../public/spend-parse.js');

const DAY = 864e5;
const ALERT_DAYS = 45;
const DOUBLE_DAYS = 10;
const LATE_DAYS = { 1: 10, 3: 12, 12: 20 }; // passé ce délai sans débit : arrêté
const NEAR = 1.6; // un nouveau prix vu une seule fois : au plus 60 % de plus
const FAR = 3; // au-delà : l'ancien prix était un essai
const SMALL = 100; // 1 € : une carte vérifiée, un essai
const MIN_RISE = 10; // centimes
const HOME = 25000;

const pad = (n) => String(n).padStart(2, '0');
const num = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / DAY);
const cents = (v) => Math.round(Math.abs(v) * 100);
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);

// ---------- les paiements ----------
const TRANSFER = /^\s*(?:vir(?:ement)?s?|vrt|wero|paylib|lydia|revolut|retrait|cheque|chq|remise|versement)\b/;
const NEVER = new RegExp('\\b(?:' + [
  'loyers?', 'immobili\\w*', 'immo', 'foncia', 'nexity', 'citya', 'syndic', 'regie', 'bailleur', 'habitat', 'sci', 'crous', 'residences?', 'quittance', // le logement
  'credit (?:conso\\w*|immo\\w*)', 'prets?', 'echeances?', 'emprunt', 'mensualites?', 'cofidis', 'cetelem', 'sofinco', 'cofinoga', 'floa', 'alma', 'klarna', 'oney', 'scalapay', 'younited', 'franfinance', 'carrefour banque', 'pledg', 'cofinancement', // crédits et paiements en plusieurs fois
  '[2-9] ?x', 'en \\d+ fois', '\\d ?/ ?\\d fois',
  'dgfip', 'drfip', 'impots?', 'tresor', 'urssaf', 'amendes?', 'epargne', 'livret', 'virements?', 'retrait', 'dab',
].join('|') + ')\\b');
const DIRECT = /^\s*(?:prelevements?|prlv|prel)\b/;
// un hors-forfait, une régularisation : un montant différent une fois n'est pas un nouveau prix
const VARIES = /\b(?:free|orange|sosh|sfr|red|bouygues|b&you|you|lebara|lycamobile|prixtel|nrj mobile|poste mobile|syma|coriolis|edf|engie|total ?energies|ekwateur|octopus|ilek|vattenfall|eni|veolia|suez|saur|eau)\b/;
const LOOSE = new Set(['Abonnements', 'Logement']); // les genres qui ne sont pas un magasin où l'on passe
// ces mots seuls ne disent pas quel service : le suivant compte aussi (« Amazon Prime », « Free Mobile »)
const TWO = new Set(('amazon google apple microsoft sony free credit assurance assurances mutuelle banque caisse centre club salle ecole cafe bar restaurant hotel pharmacie boulangerie '
  + 'super grand petit new saint san city paris lyon marseille nice auto station poste association canal express basic mon ton prime home').split(' '));
const EMPTY = new Set('com www http https sarl sas sasu eurl europe international luxembourg cie sca bill help abonnement abonnements forfait mensuel mensualite annuel janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre'.split(' '));

/** Le marchand d'un libellé ou d'une dépense, pour réunir ses débits ; null : rien ne le dit (« PAYPAL EUROPE »). */
function shopKey(text) {
  const w = wordsOf(text).filter((x) => !/\d/.test(x) && !EMPTY.has(x));
  return !w.length ? null : TWO.has(w[0]) && w[1] ? `${w[0]} ${w[1]}` : w[0];
}
const isSubs = (category) => /abonnement/.test(fold(category));

/**
 * ops : les opérations lues (lib/bank-cards.js, readOperations) ; expenses : les dépenses de Mes Dépenses { id, desc, note,
 * amount, date, category } (sans revenu, ni virement interne, ni dépense « sans débit ») ; ids : { ref d'opération: id de sa
 * dépense }. → Map(marchand → [{ ref, c, day, direct, known, soft, desc, label, refunded }]), du plus ancien au plus récent
 */
function paymentsOf({ ops, expenses = [], ids = {} }) {
  const byId = new Map(expenses.map((e) => [e.id, e]));
  const list = [];
  const homes = new Set(); // rangé dans « Logement », trop cher pour une box ou de l'électricité : un loyer
  const home = (e) => /logement|loyer|maison|habitation/.test(fold(e?.category)) && cents(e.amount) >= HOME;
  const alias = new Map(); // « Musique » dans Mes Dépenses, « SPOTIFY » à la banque
  for (const o of ops) {
    const text = fold(o.label);
    if (o.amount >= 0 || TRANSFER.test(text) || NEVER.test(text)) continue;
    const shop = readable(o.label).name;
    const m = shopKey(shop);
    if (!m) continue;
    const e = byId.get(own(ids, o.ref));
    if (e && NEVER.test(fold(`${e.desc} ${e.category}`))) continue;
    if (home(e)) homes.add(m);
    const mine = e && shopKey(e.desc);
    if (mine && !alias.has(mine)) alias.set(mine, m);
    list.push({ ref: o.ref, m, c: cents(o.amount), day: dayOf(o), direct: DIRECT.test(text), known: genreOf(shop) === 'Abonnements' || isSubs(e?.category), soft: !o.paidOn, desc: e?.desc || '', label: shop, refunded: false });
  }
  const first = ops.reduce((a, o) => (!a || dayOf(o) < a ? dayOf(o) : a), null);
  for (const e of expenses) {
    if (!first || !(e.date < first) || !(e.amount > 0) || TRANSFER.test(fold(e.desc)) || NEVER.test(fold(`${e.desc} ${e.category}`))) continue;
    const said = shopKey(e.desc);
    const m = said && (alias.get(said) || said);
    if (!m || list.some((p) => p.m === m && p.c === cents(e.amount) && !p.old && Math.abs(num(p.day) - num(e.date)) <= 5)) continue;
    if (home(e)) homes.add(m);
    list.push({ ref: `md:${e.id}`, m, c: cents(e.amount), day: e.date, direct: false, known: genreOf(e.desc) === 'Abonnements' || isSubs(e.category), soft: true, old: true, desc: e.desc, label: e.desc, refunded: false });
  }
  list.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.ref < b.ref ? -1 : 1));
  for (const o of ops) { // rendu par le marchand : le dernier débit de ce montant avant lui
    if (o.amount <= 0 || /^\s*vir/.test(fold(o.label))) continue;
    const m = shopKey(readable(o.label).name);
    const p = list.filter((x) => x.m === m && x.c === cents(o.amount) && !x.refunded && x.day <= dayOf(o) && num(dayOf(o)) - num(x.day) <= 40).pop();
    if (p) p.refunded = true;
  }
  const by = new Map();
  for (const p of list) if (!homes.has(p.m)) by.set(p.m, [...(by.get(p.m) || []), p]);
  return by;
}

// ---------- la date qui revient ----------
const monthOf = (d) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
/** le jour D du mois k ; le 31 d'un mois plus court est son dernier jour */
function dueAt(k, D) {
  const y = Math.floor(k / 12);
  const m = k - y * 12;
  return `${y}-${pad(m + 1)}-${pad(Math.min(D, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()))}`;
}
/** le mois dont l'échéance (le jour D) est la plus proche, et l'écart en jours */
function slot(day, D) {
  const at = num(day);
  const here = monthOf(day);
  let best = null;
  for (let k = here - 1; k <= here + 1; k++) {
    const y = Math.floor(k / 12);
    const off = at - Math.round(Date.UTC(y, k - y * 12, Math.min(D, new Date(Date.UTC(y, k - y * 12 + 1, 0)).getUTCDate())) / DAY);
    if (!best || Math.abs(off) < Math.abs(best.off)) best = { k, off };
  }
  return best;
}
/** des paiements du même prix → { D, at: [{ k, off, p }], worst, pace (1, 3, 12 ou null), gaps } */
function rhythm(pays) {
  let best = null;
  for (let D = 1; D <= 31; D++) {
    const at = pays.map((p) => ({ ...slot(p.day, D), p }));
    const sum = at.reduce((n, x) => n + Math.abs(x.off), 0);
    const worst = Math.max(...at.map((x) => Math.abs(x.off)));
    if (!best || sum < best.sum || (sum === best.sum && worst < best.worst)) best = { D, at, sum, worst };
  }
  const ks = [...new Set(best.at.map((x) => x.k))].sort((a, b) => a - b);
  const gaps = ks.slice(1).map((k, i) => k - ks[i]);
  const mid = [...gaps].sort((a, b) => a - b)[Math.floor((gaps.length - 1) / 2)];
  const pace = [1, 3, 12].includes(mid) && gaps.every((g) => g % mid === 0) ? mid : null;
  return { D: best.D, at: best.at, worst: best.worst, ks, pace };
}

// ---------- un prix chez un marchand ----------
const isStrict = (p) => { const g = genreOf(p.label); return !p.direct && !p.known && g != null && !LOOSE.has(g); };
function needs(pays, pace, busy) {
  if (pays.some((p) => p.known)) return { times: 2, off: pace === 12 ? 6 : 4 };
  if (pays.every((p) => p.direct)) return { times: pace === 12 ? 2 : 3, off: pace === 12 ? 10 : 5 };
  if (pays.some(isStrict) || busy) return { times: 4, off: 1 };
  return { times: 3, off: pays.some((p) => p.soft) || pays.length > 3 ? 2 : 1 };
}
/**
 * Tous les paiements du prix c chez un marchand → { c, pays, D, pace, parts: [{ ks }], sure, twice } ou null. `parts` : coupé à
 * chaque arrêt (deux échéances sans rien) ; `twice` : le mois débité deux fois ; `times` : 2 si c'est tous les mois.
 */
function runOf(pays, all, less = 0) {
  if (pays.length < 2) return null;
  const { D, at, worst, ks, pace } = rhythm(pays);
  if (!pace) return null;
  const count = new Map();
  for (const x of at) count.set(x.k, [...(count.get(x.k) || []), x.p]);
  if ([...count.values()].some((l) => l.length > 2)) return null;
  const pairs = ks.filter((k) => count.get(k).length === 2);
  const strong = pays.some((p) => p.known) || pays.every((p) => p.direct);
  if (pairs.length > 1 && !strong) return null;
  // un autre montant du marchand à la date attendue : le mois n'est pas manqué
  const filled = (k) => all.some((p) => p.c !== pays[0].c && Math.abs(num(p.day) - num(dueAt(k, D))) <= 4);
  const parts = [[ks[0]]];
  let holes = 0;
  for (let i = 1; i < ks.length; i++) {
    let missed = 0;
    for (let k = ks[i - 1] + pace; k < ks[i]; k += pace) if (!filled(k)) missed++;
    if (missed >= 2) parts.push([ks[i]]);
    else { holes += missed; parts.at(-1).push(ks[i]); }
  }
  const others = all.length - pays.length;
  const need = needs(pays, pace, others > 3 * pays.length);
  const longest = Math.max(...parts.map((p) => p.length));
  const sure = longest >= Math.max(2, need.times - less) && worst <= need.off && holes <= (longest >= 4 ? 1 : 0);
  return { c: pays[0].c, pays, D, pace, parts, count, pairs, sure, off: need.off, need: need.times };
}
const lastK = (run) => run.parts.at(-1).at(-1);

/** Les abonnements d'un marchand → [{ runs: [prix successifs], trial, … }] */
function chainsOf(pays, { trials = [], covered }) {
  const prices = new Map();
  for (const p of pays) prices.set(p.c, [...(prices.get(p.c) || []), p]);
  const known = pays.some((p) => p.known);
  const varies = pays.some((p) => VARIES.test(fold(p.label)));
  const taken = new Set();
  const chains = [];
  const runs = [...prices.values()].map((l) => runOf(l, pays)).filter((r) => r?.sure).sort((a, b) => (a.pays[0].day < b.pays[0].day ? -1 : 1));
  for (const first of runs) {
    if (taken.has(first.c)) continue;
    taken.add(first.c);
    const chain = { runs: [first], D: first.D, pace: first.pace, end: lastK(first), rises: [], trial: null };
    for (;;) { // le prix suivant : jamais vu avant, à la date attendue
      const last = chain.runs.at(-1);
      const due = dueAt(chain.end + chain.pace, chain.D);
      const from = last.pays.at(-1).day;
      const next = [...prices.values()].find((l) => !taken.has(l[0].c) && l[0].day > from && Math.abs(num(l[0].day) - num(due)) <= Math.max(3, first.off));
      if (!next) break;
      const alone = pays.every((p) => p.c === next[0].c || chain.runs.some((r) => r.c === p.c));
      const ratio = next[0].c / last.c;
      const run = next.length > 1 ? runOf(next, pays, 1) : null;
      const steady = run && run.pace === chain.pace && run.sure;
      if (next.length === 1 ? !(alone && ratio <= (known ? 20 : NEAR) && ratio >= 0.5) : !(steady && (alone || ratio <= NEAR))) break;
      if (next.length === 1 && varies) { chain.end = slot(next[0].day, chain.D).k; break; } // ce mois-ci est payé, le prix n'a pas changé
      taken.add(next[0].c);
      const held = last.parts.at(-1).length;
      if (next[0].c - last.c >= MIN_RISE && held >= (chain.pace === 1 ? 3 : 2)) chain.rises.push({ before: last.c, after: next[0].c, p: next[0], seen: next[next.length > 1 && varies ? 1 : 0].day });
      if (steady) chain.runs.push(run);
      else {
        const k = slot(next[0].day, chain.D).k;
        chain.runs.push({ c: next[0].c, pays: next, D: chain.D, pace: chain.pace, parts: [[k]], count: new Map([[k, next]]), pairs: [], off: first.off, need: 2 });
      }
      chain.end = lastK(chain.runs.at(-1));
    }
    chains.push(chain);
  }
  // un essai : le marchand n'était jamais apparu, puis un petit prix (ou un mail d'essai gratuit), puis le vrai prix
  const c = pays.at(-1).c;
  const full = pays.filter((p) => p.c === c);
  const before = pays.slice(0, pays.length - full.length);
  const tiny = before.length > 0 && before.length <= 3 && before.every((p) => p.c === before[0].c && p.day < full[0].day) && (before[0].c <= SMALL || known) && c >= FAR * before[0].c
    && num(full[0].day) - num(before.at(-1).day) >= 2 && num(full[0].day) - num(before.at(-1).day) <= 40;
  const said = !before.length && trials.some((t) => { const n = num(full[0].day) - num(t.day); return n >= 0 && n <= 100; });
  if ((tiny || said) && !pays.some(isStrict) && covered(addDays(pays[0].day, -30), pays[0].day)) {
    const run = runOf(full, pays, tiny ? 1 : 0);
    const enough = known ? full.length >= 1 && (full.length === 1 || run?.sure) : run?.sure;
    if (enough) {
      const trial = { before: tiny ? before[0].c : 0, after: c, p: full[0], seen: full[known ? 0 : Math.min(1, full.length - 1)].day };
      const chain = chains.find((x) => x.runs.some((r) => r.c === c));
      if (chain) Object.assign(chain, { trial, rises: chain.rises.filter((r) => r.p !== full[0]) });
      else if (run) chains.push({ runs: [run], D: run.D, pace: run.pace, end: lastK(run), rises: [], trial });
      else chains.push({ runs: [], c, trial, rises: [] }); // un seul débit : l'alerte, pas encore une ligne
    }
  }
  return chains;
}

// ---------- tout ----------
const nameFor = (pays) => { // le nom que l'utilisateur lui donne dans Mes Dépenses, sinon celui de la banque
  const n = new Map();
  for (const p of pays) if (p.desc) n.set(p.desc, (n.get(p.desc) || 0) + 1);
  const best = [...n].sort((a, b) => b[1] - a[1])[0];
  return (best && (best[1] > 1 || n.size === 1) ? best[0] : pays.at(-1).label).slice(0, 60);
};
const priceKey = (m, c) => hash(`${m}|${c}`);
const answerOf = (answers, m, cs) => answers.find((a) => a.m === hash(m) && cs.some((c) => a.ps.includes(priceKey(m, c)))) || null;

/**
 * → { list, ended, not, alerts, month: { total, left, count }, grown }
 * asOf : le jour de la dernière lecture de la banque (rien n'est « arrêté » ni « revenu » au-delà) ; answers : [{ m, ps, say:
 * 'not' | 'ended', at: jour }] (empreintes seulement) ; seen : les alertes déjà vues ; trials : [{ m: marchand, day }], les mails
 * d'essai. `grown` : une réponse vaut aussi pour le nouveau prix de cet abonnement (à garder).
 */
function watch({ ops, expenses = [], ids = {}, today, asOf = today, answers = [], seen = [], trials = [] }) {
  const read = asOf < today ? asOf : today;
  const first = ops.reduce((a, o) => (!a || dayOf(o) < a ? dayOf(o) : a), null);
  const full = new Map(); // les mois d'avant vraiment suivis dans Mes Dépenses : cinq dépenses reliées à la banque
  for (const e of expenses) if (e.bankDate) full.set(e.date.slice(0, 7), (full.get(e.date.slice(0, 7)) || 0) + 1);
  const covered = (from, to) => {
    if (!first) return false;
    for (let k = monthOf(from); k <= monthOf(to); k++) {
      const end = dueAt(k, 31);
      if ((k === monthOf(from) ? from : dueAt(k, 1)) < first && !(full.get(end.slice(0, 7)) >= 5)) return false;
    }
    return true;
  };
  const out = { list: [], ended: [], not: [], alerts: [], grown: [] };
  const fresh = (day) => num(today) - num(day) <= ALERT_DAYS;
  const say = (kind, m, p, more) => ({ id: hash(`${kind}|${m}|${p.ref}`), kind, ref: p.ref, day: p.day, ...more });

  for (const [m, pays] of paymentsOf({ ops, expenses, ids })) {
    const mine = [];
    for (const ch of chainsOf(pays, { trials: trials.filter((t) => t.m === m), covered })) {
      const name = nameFor(pays.filter((p) => ch.runs.some((r) => r.c === p.c) || p.c === ch.c));
      if (!ch.runs.length) {
        if (!answerOf(answers, m, [ch.c]) && fresh(ch.trial.seen)) mine.push(say('trial', m, ch.trial.p, { key: priceKey(m, ch.c), name, before: ch.trial.before, after: ch.trial.after, year: 0 }));
        continue;
      }
      const last = ch.runs.at(-1);
      const cs = ch.runs.map((r) => r.c);
      const answer = answerOf(answers, m, cs);
      if (answer && cs.some((c) => !answer.ps.includes(priceKey(m, c)))) out.grown.push({ answer, ps: cs.map((c) => priceKey(m, c)) });
      const paid = ch.runs.flatMap((r) => r.pays).sort((a, b) => (a.day < b.day ? -1 : 1));
      const next = dueAt(ch.end + ch.pace, ch.D);
      const live = num(read) - num(next) <= LATE_DAYS[ch.pace];
      const times = last.pairs.length > 1 && last.pairs.includes(lastK(last)) ? 2 : 1;
      const sub = {
        key: priceKey(m, last.c), m, cs, name, price: last.c, times, pace: ch.pace, on: ch.D, last: paid.at(-1).day, next, late: next < today, perMonth: Math.round(last.c * times / ch.pace),
        paid: paid.slice(-12).reverse().map((p) => ({ day: p.day, price: p.c })), live,
      };
      if (answer?.say === 'not') { if (live) out.not.push(sub); continue; }
      if (answer?.say === 'ended') { out.ended.push(sub); continue; }
      if (live) out.list.push(sub);
      const yearly = (c) => c * times * 12 / ch.pace;
      if (ch.trial && fresh(ch.trial.seen)) mine.push(say('trial', m, ch.trial.p, { key: sub.key, name, before: ch.trial.before, after: ch.trial.after, year: yearly(ch.trial.after) }));
      for (const r of ch.rises) if (fresh(r.seen)) mine.push(say(r.after >= FAR * r.before ? 'trial' : 'rise', m, r.p, { key: sub.key, name, before: r.before, after: r.after, year: r.after >= FAR * r.before ? yearly(r.after) : yearly(r.after - r.before) }));
      for (const run of ch.runs) {
        for (let i = 1; i < run.parts.length; i++) {
          const p = run.count.get(run.parts[i][0])[0];
          const gone = dueAt(run.parts[i - 1].at(-1), ch.D);
          if (run.parts[i - 1].length >= run.need && fresh(p.day) && covered(gone, p.day)) mine.push(say('back', m, p, { key: sub.key, name, after: run.c, before: 0, since: run.count.get(run.parts[i - 1].at(-1)).at(-1).day }));
        }
        const k = run.pairs[0];
        if (run.pairs.length !== 1) continue;
        const [a, b] = run.count.get(k);
        const single = run.parts.some((l) => l.indexOf(k) >= 2 && l[l.indexOf(k) - 1] === k - ch.pace && l[l.indexOf(k) - 2] === k - 2 * ch.pace);
        const only = pays.every((p) => p.direct) || pays.every((p) => cs.includes(p.c));
        if (single && only && !a.refunded && !b.refunded && num(b.day) - num(a.day) <= DOUBLE_DAYS && fresh(b.day)) mine.push(say('double', m, b, { key: sub.key, name, after: run.c, before: 0, first: a.day }));
      }
    }
    // « Je l'ai résilié » : tout débit d'après, au même prix, ou à un prix proche si ce marchand ne vend rien d'autre
    for (const a of answers) {
      if (a.say !== 'ended' || a.m !== hash(m)) continue;
      const old = pays.filter((p) => p.day <= a.at && a.ps.includes(priceKey(m, p.c)));
      const alone = old.length > 0 && pays.every((p) => p.day > a.at || old.some((x) => x.c === p.c));
      for (const p of pays) {
        if (p.day <= a.at || p.refunded || !fresh(p.day)) continue;
        if (!a.ps.includes(priceKey(m, p.c)) && !(alone && p.c <= NEAR * old.at(-1).c && p.c * NEAR >= old.at(-1).c)) continue;
        const key = out.ended.find((s) => s.m === m && s.cs.some((c) => a.ps.includes(priceKey(m, c))))?.key || a.ps.at(-1);
        mine.push(say('again', m, p, { key, name: nameFor(pays), after: p.c, before: 0, since: a.at }));
      }
    }
    const order = ['again', 'trial', 'back', 'rise', 'double'];
    mine.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    const said = new Set();
    for (const a of mine) if (!said.has(a.ref)) { said.add(a.ref); if (!seen.includes(a.id)) out.alerts.push(a); }
  }
  out.list.sort((a, b) => (a.next < b.next ? -1 : a.next > b.next ? 1 : a.name.localeCompare(b.name, 'fr')));
  out.alerts.sort((a, b) => (a.day > b.day ? -1 : 1));
  const month = dueAt(monthOf(today), 31);
  const left = comingIn(out.list, today, month).filter((x) => !x.late); // son jour passé, un débit n'est plus « à venir »
  // late : son jour est passé, et la banque ne l'a pas montré (en retard, ou pas relue depuis)
  out.month = { total: out.list.reduce((n, s) => n + s.perMonth, 0), left: left.reduce((n, x) => n + x.price, 0), count: left.length, late: out.list.reduce((n, s) => n + (s.late ? s.price * s.times : 0), 0) };
  return out;
}

/** Ce qui doit encore être débité entre deux jours (compris) → [{ key, name, day, price, late }] ; en retard (late) : attendu aujourd'hui */
function comingIn(list, from, to, today = from) {
  const out = [];
  for (const s of list) {
    for (let k = slot(s.next, s.on).k; ; k += s.pace) {
      const late = dueAt(k, s.on) < today;
      const due = late ? today : dueAt(k, s.on);
      if (due > to) break;
      if (due >= from) out.push({ key: s.key, name: s.name, day: due, price: s.price * s.times, late });
    }
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : 1));
}

// ---------- les mails d'essai ----------
const TRIAL = /\b(?:(?:ton|votre|ta|your|ma|mon) (?:[\w'-]+ ){0,3}?(?:essai|trial)\b|essai (?:gratuit )?(?:[\w'-]+ ){0,3}?(?:commence|active|demarre|termine|expire|prend fin|touche a sa fin)|(?:trial|essai) (?:has started|starts|ends|is ending|expires))/;
const isTrial = (subject) => TRIAL.test(fold(subject).slice(0, 200).replace(/\s+/g, ' '));

module.exports = { watch, comingIn, paymentsOf, shopKey, rhythm, dueAt, isTrial, priceKey, hash, ALERT_DAYS };
