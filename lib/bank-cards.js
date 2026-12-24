// Les opérations de la banque croisées avec les mails d'achat et l'agenda : fonctions pures, sans page, sans disque, sans
// réseau (l'état, Mes Dépenses et l'envoi : lib/bank-box.js). Une opération = { ref, label, amount (signé, en euros),
// bookedOn (la date de la banque), paidOn (la vraie date de paiement, ou null) }. Le libellé est le texte d'un tiers.
//
// Le mail d'une opération (`match`) : les achats sont ceux de lib/spending.js, déjà réunis (commande, facture, PayPal).
// 1. Relié (`sure`) seulement avec le même montant au centime, et :
//    - le même marchand, débité de 3 jours avant le mail (une facture arrive après) à 21 jours après (débit à
//      l'expédition ; pas plus, pour que l'abonnement du mois d'avant ne compte pas) ;
//    - ou le même intermédiaire (PayPal…), sans qu'un autre marchand soit nommé ;
//    - ou le même jour, à un jour près : mais si le libellé nomme un autre marchand, pas pour un prix courant (12,00 ;
//      9,99), que deux achats ont vite en commun.
//    Un autre achat ou une autre opération qui irait presque aussi bien : plus rien n'est relié, tout est demandé.
// 2. Demandé (`maybe`) : même montant et date proche, mail sans montant du même marchand, commande débitée en plusieurs
//    fois (en 2 à 4 parts égales, ou avec d'autres débits qui font le total), remboursement d'un achat.
// Ce que l'utilisateur a dit (`links` : un mail choisi, des mails écartés) passe toujours avant.
//
// Les mails, une fois la banque reliée (`mailState`) : un achat attend son débit WAIT_DAYS jours. 21 : au-delà, `match` ne le
// relierait plus de lui-même ; un paiement par carte met 1 à 3 jours, une commande est débitée à l'expédition.
'use strict';
const { factsOf, sameShop, wordsOf, compact } = require('./spending');

const DAY = 864e5;
const EARLY_DAYS = 3;
const SHIP_DAYS = 21;
const WAIT_DAYS = SHIP_DAYS;
const REFUND_DAYS = 90;
const CLEAR_DAYS = 2; // d'autant plus près que le suivant, qui a aussi son mail
const FAR_DAYS = 5; // d'autant plus près : le suivant ne compte pas
const NEAR_EVENT_DAYS = 3;
const MAX_MAYBE = 3;
const MAX_EVENTS = 4;

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !Number.isNaN(Date.parse(d)) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const num = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / DAY);
const cents = (v) => Math.round(Math.abs(v) * 100);
const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const dayFr = (d) => d.split('-').reverse().slice(0, 2).join('/');

// ---------- ce que dit une opération ----------
/** La liste de la banque, vérifiée ; une ligne illisible n'est pas devinée : elle est comptée (`bad`). */
function readOperations(list) {
  if (!Array.isArray(list)) throw Object.assign(new Error('La liste des opérations de ta banque est illisible.'), { status: 502 });
  const seen = new Set();
  const ops = [];
  let bad = 0;
  for (const o of list) {
    const ref = typeof o?.ref === 'string' ? o.ref : '';
    if (!ref || ref.length > 200 || !Number.isFinite(o.amount) || !cents(o.amount) || Math.abs(o.amount) > 1e6 || !isDay(o.bookedOn)) { bad++; continue; }
    if (seen.has(ref)) continue;
    seen.add(ref);
    // une date de paiement après le débit, ou sans rapport avec lui, n'en est pas une
    const paid = isDay(o.paidOn) && num(o.bookedOn) - num(o.paidOn) >= 0 && num(o.bookedOn) - num(o.paidOn) <= 60 ? o.paidOn : null;
    ops.push({ ref, label: String(o.label || '').trim().slice(0, 300) || 'Opération sans texte', amount: Math.round(o.amount * 100) / 100, bookedOn: o.bookedOn, paidOn: paid });
  }
  return { ops, bad };
}
const dayOf = (op) => op.paidOn || op.bookedOn;

// les mots du relevé qui ne disent pas le marchand
const NOISE = /\b(?:achats?|cb|carte|numero|bancaire|credit|debit|en cours|virement|instantane|wero|sepa|prelevement|prlv|paiement|sans contact|remboursement|operation|mktp|mktplace|marketplace|par|chez)\b/g;
const PAYERS = ['paypal', 'lydia', 'sumup', 'wero', 'revolut', 'lyf', 'stripe', 'payplug'];
const shopText = (label) => fold(label).replace(/\b(?:ref|ident|mandat)\b.*$/, ' ').replace(/\d{2}[./-]\d{2}[./-]\d{2,4}/g, ' ').replace(/\bamzn\b/g, 'amazon').replace(NOISE, ' ').replace(/[^a-z0-9]+/g, ' ');
/** « ACHAT CB LE BISTROT 19.01.26 CARTE NUMERO 123 » → « Le Bistrot », quand Mes Dépenses ne connaît pas le nom */
function nameOf(label) {
  const s = shopText(label).replace(/\b\d+\b/g, ' ').replace(/^\s*(?:de|a|mr|mme|mle)\b/, ' ').replace(/\s+/g, ' ').trim();
  return s.replace(/(^| )([a-z])/g, (m, a, b) => a + b.toUpperCase()).slice(0, 60) || 'Opération de la banque';
}
// ---------- le même libellé, à lire : jamais utilisé pour rapprocher ----------
const SMALL = /^(?:de|du|des|la|le|les|et|a|au|aux|en|sur|d|l)$/;
const CAPS = /^(?:sarl|sas|sasu|eurl|sa|sci|caf|cpam|sncf|edf|crous|urssaf|mgen|lmde)$/;
const FIRM = /\b(?:sarl|sas|sasu|eurl|sa|sci|caf|cpam|crous|urssaf|caisse|association|asso|mutuelle|banque|assurances?|societe|ste|mairie|tresor|drfip|dgfip|universite|lycee|college)\b/;
const title = (words) => words.map((w, i) => (/^[A-Z]{3,}$/.test(w) ? w : CAPS.test(w) ? w.toUpperCase() : i && SMALL.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
// « A B C D » → « ABCD », le seul mot laissé en capitales
const joined = (s) => s.replace(/(?<![a-z0-9'])[a-z](?: [a-z]){2,}(?![a-z0-9'])/g, (m) => m.replace(/ /g, '').toUpperCase());
/**
 * « VIREMENT A MLE LINA DORVAL COURSES » → { name: 'Virement à Lina Dorval', memo: 'Courses', person: true }. Une personne : un prénom, un
 * nom (« de la Plaine » compris), le reste est le motif ; une société garde tout son nom. Le texte exact reste sur la carte.
 */
function readable(label) {
  const v = /^\s*virement\s+(?:(?:instantane|permanent|sepa|recu|emis|wero)\s+)*(de|a|pour|vers)\s+(.+)$/.exec(fold(label).replace(/\s+/g, ' '));
  if (!v) return { person: false, name: title(joined(shopText(label).replace(/\b\d+\b/g, ' ').replace(/^\s*de\b/, ' ').replace(/\s+/g, ' ').trim()).split(' ')).slice(0, 60) || nameOf(''), memo: '' };
  const text = v[2].replace(/^(?:(?:mlle|mle|mr|m|monsieur|mme|madame|mademoiselle)\b\.? *)+(?=[a-z])/, '').replace(/ *\b(?:ref|ident|mandat)\b *:.*$/, '');
  const [who, said] = text.split(/ *\bmotif *: */);
  const words = joined(who.trim()).split(' ');
  let end = words.length;
  if (!FIRM.test(who)) { end = 1; while (end < words.length && SMALL.test(words[end])) end++; end = Math.min(end + 1, words.length); }
  const memo = [words.slice(end).join(' '), said].filter(Boolean).join(' ').trim();
  const name = title(words.slice(0, end));
  const link = v[1] !== 'de' ? 'à ' : /^[aeiou]/i.test(name) ? 'd\'' : 'de ';
  return { person: !FIRM.test(who), name: `Virement ${link}${name}`.slice(0, 60), memo: (memo.charAt(0).toUpperCase() + memo.slice(1)).slice(0, 120) };
}
const usual = (c) => [0, 50, 90, 95, 99].includes(c % 100);

function factsOfOp(op) {
  const text = shopText(op.label);
  return { op, c: cents(op.amount), day: num(dayOf(op)), income: op.amount > 0, words: wordsOf(text), glued: compact(text), payers: PAYERS.filter((p) => text.includes(p)) };
}
function factsOfMail(p) {
  const f = factsOf({ merchant: p.merchant, domain: p.domain });
  return { p, c: p.amount == null ? null : cents(p.amount), day: num(p.date), words: f.words, glued: f.glued, payers: PAYERS.filter((x) => fold(p.paid).includes(x) || String(p.domain || '').includes(x)) };
}
const lagText = (n) => (!n ? 'même jour' : `${Math.abs(n)} jour${Math.abs(n) > 1 ? 's' : ''} ${n > 0 ? 'après' : 'avant'} le mail`);

// ---------- le mail d'une opération ----------
// une opération et un achat → { rank (3 marchand, 2 intermédiaire, 1 jour, 0 à demander), days, why } ou null
function weigh(o, m) {
  const lag = o.day - m.day;
  const shop = sameShop(o, m);
  const hit = (rank, ...why) => ({ rank, days: Math.abs(lag), why: [...why, lagText(lag)] });
  if (o.income) return shop && m.c === o.c && lag >= 0 && lag <= REFUND_DAYS ? { ...hit(0, 'peut-être le remboursement de cet achat'), refund: true } : null;
  if (m.c === o.c) {
    const near = lag >= -EARLY_DAYS && lag <= SHIP_DAYS;
    const other = o.words.length > 0 && !shop;
    if (m.p.cancelled) return near && shop ? hit(0, 'même montant', 'commande annulée ensuite') : null;
    if (near && shop) return hit(3, 'même montant', 'même marchand');
    if (Math.abs(lag) <= EARLY_DAYS && !other && o.payers.some((x) => m.payers.includes(x))) return hit(2, 'même montant', 'même moyen de paiement');
    if (Math.abs(lag) <= 1 && (!other || !usual(o.c))) return hit(1, 'même montant');
    return Math.abs(lag) <= EARLY_DAYS ? hit(0, 'même montant') : null;
  }
  return m.c == null && shop && Math.abs(lag) <= EARLY_DAYS ? hit(0, 'même marchand, montant absent du mail') : null;
}

// ce que l'utilisateur a dit d'une opération : links[ref] = { key: l'achat choisi, no: [achats écartés] }
const linkOf = (links, ref) => (Object.hasOwn(links, ref) ? links[ref] : {});
/**
 * ops : toutes les opérations gardées, déjà traitées comprises (`done`, un Set de refs) : leur mail est pris.
 * purchases : tous les achats des mails (findSpending). → { of: Map(ref → { sure, by, why, maybe: [{ p, why, part, refund }] }),
 * taken: Map(clé d'achat → [refs]), asked: Set(clés d'achat demandées par une carte ouverte) }
 */
function match(ops, purchases, { links = {}, done = new Set() } = {}) {
  const O = ops.map(factsOfOp);
  const M = purchases.map(factsOfMail);
  const byKey = new Map(M.map((m) => [m.p.key, m]));
  const of = new Map(ops.map((op) => [op.ref, { sure: null, by: null, why: [], maybe: [] }]));
  const taken = new Map();
  const take = (o, m, by, why) => {
    Object.assign(of.get(o.op.ref), { sure: m.p, by, why });
    taken.set(m.p.key, [...(taken.get(m.p.key) || []), o.op.ref]);
  };
  for (const o of O) {
    const m = byKey.get(linkOf(links, o.op.ref).key);
    if (m) take(o, m, 'user', []);
  }
  const free = (o, m) => !of.get(o.op.ref).sure && !taken.has(m.p.key) && !(linkOf(links, o.op.ref).no || []).includes(m.p.key);
  const pairs = [];
  const byCents = new Map();
  for (const m of M) byCents.set(m.c, [...(byCents.get(m.c) || []), m]);
  for (const o of O) for (const m of [...(byCents.get(o.c) || []), ...(byCents.get(null) || [])]) if (free(o, m)) { const w = weigh(o, m); if (w) pairs.push({ o, m, ...w }); }
  pairs.sort((a, b) => b.rank - a.rank || a.days - b.days);

  // chacun son meilleur, puis « sûr » seulement si personne d'autre n'irait presque aussi bien
  const strong = pairs.filter((x) => x.rank > 0);
  const mine = new Map();
  const his = new Map();
  for (const x of strong) if (!mine.has(x.o) && !his.has(x.m)) { mine.set(x.o, x); his.set(x.m, x); }
  const sure = [...mine.values()].filter((x) => strong.every((r) => {
    if (r === x || (r.o !== x.o && r.m !== x.m) || r.rank < x.rank || r.days >= x.days + FAR_DAYS) return true;
    const settled = r.o === x.o ? his.get(r.m) : mine.get(r.o);
    return Boolean(settled) && r.days >= x.days + CLEAR_DAYS;
  }));
  for (const x of sure) take(x.o, x.m, 'auto', x.why);

  const asked = new Set();
  const ask = (o, m, more) => {
    const r = of.get(o.op.ref);
    if (r.maybe.length >= MAX_MAYBE || r.maybe.some((x) => x.p === m.p)) return;
    r.maybe.push({ p: m.p, ...more });
    asked.add(m.p.key);
  };
  const open = O.filter((o) => !done.has(o.op.ref));
  for (const x of pairs) if (!done.has(x.o.op.ref) && free(x.o, x.m)) ask(x.o, x.m, { why: x.why, refund: Boolean(x.refund) });
  parts(open, O, M, { of, taken, links, ask });
  return { of, taken, asked };
}

// une commande débitée en plusieurs fois : jamais reliée d'elle-même
function parts(open, all, M, { of, taken, links, ask }) {
  const big = M.filter((m) => m.c && !m.p.cancelled);
  const opOf = new Map(all.map((o) => [o.op.ref, o]));
  for (const o of open) {
    const r = of.get(o.op.ref);
    if (o.income || r.sure || r.maybe.length || !o.words.length) continue;
    const found = [];
    for (const m of big) {
      const lag = o.day - m.day;
      if (m.c <= o.c || lag < -1 || lag > REFUND_DAYS || (linkOf(links, o.op.ref).no || []).includes(m.p.key) || !sameShop(o, m)) continue;
      // des débits déjà reliés à cette commande : il doit en rester assez
      const had = (taken.get(m.p.key) || []).map((ref) => opOf.get(ref)).filter(Boolean);
      const left = m.c - had.reduce((n, x) => n + x.c, 0);
      if (left < o.c - 2) continue;
      const total = euro(m.c / 100);
      const n = [2, 3, 4].find((k) => Math.abs(o.c * k - m.c) <= k);
      if (n) { found.push({ m, rank: 2, lag, why: `peut-être payé en ${n} fois (${total} en tout)` }); continue; }
      if (lag > SHIP_DAYS) continue;
      if (had.length && Math.abs(left - o.c) <= 1) { found.push({ m, rank: 3, lag, why: `le reste de cette commande de ${total}` }); continue; }
      const others = all.filter((x) => x !== o && !x.income && !of.get(x.op.ref).sure && x.c < m.c && x.day - m.day >= -1 && x.day - m.day <= SHIP_DAYS && sameShop(x, m)).slice(0, 12);
      const set = complement(others, left - o.c);
      if (set) found.push({ m, rank: 3, lag, why: `avec ${set.map((x) => `${euro(x.c / 100)} le ${dayFr(dayOf(x.op))}`).join(' et ')}, le total de cette commande (${total})` });
      else if (m.p.order) found.push({ m, rank: 1, lag, why: `peut-être une partie de cette commande de ${total}` });
    }
    found.sort((a, b) => b.rank - a.rank || Math.abs(a.lag) - Math.abs(b.lag));
    for (const f of found.filter((x) => x.rank === found[0].rank)) ask(o, f.m, { why: [f.why, lagText(f.lag)], part: true });
  }
}
// un ou deux autres débits qui font exactement ce qui manque
function complement(list, need) {
  if (need <= 0) return null;
  for (const a of list) {
    if (a.c === need) return [a];
    for (const b of list) if (b !== a && a.c + b.c === need) return [a, b];
  }
  return null;
}

// les mails proposés à « Changer » : autour de cette date, le montant le plus proche d'abord
function choices(op, purchases, { taken = new Map(), max = 8 } = {}) {
  const o = factsOfOp(op);
  return purchases.map(factsOfMail).filter((m) => o.day - m.day >= -7 && o.day - m.day <= (o.income ? REFUND_DAYS : 45) && !(taken.get(m.p.key) || []).some((ref) => ref !== op.ref))
    .map((m) => ({ p: m.p, far: (sameShop(o, m) ? 0 : 1e6) + (m.c == null ? 5e5 : Math.abs(m.c - o.c)), days: Math.abs(o.day - m.day) }))
    .sort((a, b) => a.far - b.far || a.days - b.days).slice(0, max).map((x) => x.p);
}

// ---------- les mails d'achat, une fois la banque reliée ----------
/** → 'taken' (une opération le porte), 'asked' (une carte de la banque demande si c'est lui), 'wait' (il attend son débit),
 *  'late' (rien trouvé après WAIT_DAYS), 'before' (avant la première opération lue : comme sans banque).
 *  read : le jour de la dernière lecture de la banque ; ce qu'elle n'a pas encore pu montrer attend */
function mailState(p, { taken, asked }, { today, since, read = today }) {
  if (taken.has(p.key)) return 'taken';
  if (asked.has(p.key)) return 'asked';
  if (num(read < today ? read : today) - num(p.date) <= WAIT_DAYS) return 'wait';
  return since && p.date >= since ? 'late' : 'before';
}

// ---------- l'agenda du jour du paiement ----------
// des mots qui disent la même sortie : « Bar » dans l'agenda, « LE COMPTOIR » rangé dans « Bar/Soirée »
const SAME = [
  'bar pub bistrot brasserie taverne comptoir cocktail biere bieres verre verres apero soiree club boite', 'resto restaurant brasserie bistrot pizzeria pizza burger sushi diner dejeuner brunch midi',
  'cinema cine film ugc pathe gaumont', 'concert theatre spectacle festival opera billetterie', 'train sncf tgv ouigo gare ter', 'avion vol aeroport',
  'coiffeur coiffure barbier', 'medecin docteur dentiste pharmacie kine sante', 'sport gym foot tennis piscine escalade', 'hotel airbnb booking auberge', 'musee expo exposition',
].map((l) => l.split(' '));
const LIGHT = new Set('avec chez pour dans rdv rendez vous jour point anniversaire reunion appel retour aller paris lyon marseille'.split(' '));
const eventWords = (t) => fold(t).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !LIGHT.has(w) && !/^\d+$/.test(w));
const kindsOf = (words) => SAME.flatMap((l, k) => (words.some((w) => l.includes(w)) ? [k] : []));
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

/**
 * events : ceux d'autour, sans les cours ni les fériés ; texts : ce que l'on sait de la dépense (nom, libellé, catégorie).
 * → { events: ceux du jour, near: celui d'un jour voisin qui ressemble à la dépense, quand aucun du jour ne lui ressemble }
 * Une aide à lire : rien ici ne valide ni ne refuse. Sans vraie date de paiement, l'agenda ne dirait rien de juste : null.
 */
function agenda(op, events, texts = []) {
  if (!op.paidOn || op.amount > 0) return null;
  const words = [...new Set([shopText(op.label), ...texts].flatMap(eventWords))];
  const kinds = kindsOf(words);
  const like = (e) => {
    const w = eventWords(`${e.title} ${String(e.location || '').split(/[,\n]/)[0]}`);
    return w.some((x) => x.length >= 4 && words.includes(x)) || kindsOf(w).some((k) => kinds.includes(k));
  };
  const spans = events.map((e) => {
    const start = localDay(e.start);
    // un jour entier finit à minuit, comme un rendez-vous fini à minuit : pas le lendemain
    const end = e.end ? localDay(new Date(e.end).getTime() - 1) : start;
    return { e, start, end: end < start ? start : end };
  });
  const day = op.paidOn;
  const today = spans.filter((s) => s.start <= day && s.end >= day);
  const show = ({ e, start }) => ({ id: e.id, title: String(e.title || '').slice(0, 120), start: e.start, allDay: Boolean(e.allDay), location: String(e.location || '').slice(0, 120), day: start });
  let near = null;
  if (!today.some((s) => like(s.e))) {
    const gap = (s) => (s.end < day ? num(day) - num(s.end) : num(s.start) - num(day));
    near = spans.filter((s) => !today.includes(s) && gap(s) <= NEAR_EVENT_DAYS && like(s.e)).sort((a, b) => gap(a) - gap(b) || a.start.localeCompare(b.start))[0] || null;
  }
  return { events: today.sort((a, b) => Number(b.e.allDay || false) - Number(a.e.allDay || false) || String(a.e.start).localeCompare(String(b.e.start))).slice(0, MAX_EVENTS).map(show), more: Math.max(0, today.length - MAX_EVENTS), near: near && show(near) };
}

// ---------- le même montant, entré et sorti le même jour ----------
/** Map(ref → { op, back }) : l'opération d'en face. back : un achat rendu par le même marchand, donc plutôt annulé ; sinon,
 *  et toujours pour deux virements, peut-être un transfert entre ses comptes. Une question à poser, jamais une réponse. Chacune n'en a qu'une en face. */
function mirrored(ops) {
  const out = new Map();
  const days = (o) => new Set([o.bookedOn, dayOf(o)]);
  const ins = ops.filter((o) => o.amount > 0);
  const pairs = ops.filter((o) => o.amount < 0).flatMap((a) => ins.filter((b) => cents(a.amount) === cents(b.amount) && [...days(a)].some((d) => days(b).has(d)))
    .map((b) => ({ a, b, same: sameShop(factsOfOp(a), factsOfOp(b)) })));
  const wire = (o) => /^\s*virement\b/.test(fold(o.label));
  for (const { a, b, same } of pairs.sort((x, y) => y.same - x.same)) {
    const back = same && !wire(a) && !wire(b);
    if (out.has(a.ref) || out.has(b.ref)) continue;
    out.set(a.ref, { op: b, back });
    out.set(b.ref, { op: a, back });
  }
  return out;
}

module.exports = { readOperations, factsOfOp, dayOf, nameOf, readable, mirrored, match, choices, mailState, agenda, addDays, WAIT_DAYS, NEAR_EVENT_DAYS };
