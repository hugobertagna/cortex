// « Sûr ou pas ? » : un paiement de la banque peut-il entrer tout seul dans Mes Dépenses (lib/auto-add.js) ? Fonction pure : ni
// disque, ni réseau, ni horloge. Elle rend toujours sa raison, en clair ; au moindre doute, la carte reste une question.
//
// judge(op, monde) → { sure: true, category, why, text } ou { sure: false, why, text }. Sûr = tout ceci à la fois :
// 1. un paiement par carte, sorti du compte (une opération en cours n'arrive jamais ici : lib/bank.js n'en rend pas) ; jamais un
//    virement, un prélèvement, un retrait, un remboursement, un revenu ;
// 2. un magasin que l'utilisateur a déjà noté lui-même trois fois au moins (MIN_TIMES), toujours dans la même catégorie. Ce que Cortex a
//    ajouté seul ne compte pas comme une fois ; une dépense que Cortex a seulement rapprochée (`loose`) non plus ;
// 3. rien de partagé chez ce magasin : ni part, ni groupe, ni ligne de Tricount ; rien de laissé de côté, rien d'annulé (`stops`) ;
// 4. un montant dans l'ordre de grandeur habituel : de la moitié du plus petit à une fois et demie le plus gros, et 100 € au plus.
//    Pourquoi : le même magasin peut vendre un café et un téléphone. Avec trois achats connus, une moyenne ne dit rien ; les bornes de ce
//    qu'il a déjà payé, élargies de moitié, laissent passer des courses un peu plus grosses et arrêtent l'achat qui n'a rien à voir.
//    Au-delà de 100 €, une erreur coûterait trop cher pour un clic économisé ;
// 5. aucune dépense de Mes Dépenses, aucun mail d'achat, aucune ligne de Tricount, aucun envoi sans réponse, aucune autre opération qui
//    pourrait être le même achat (`resemble` de lib/spending.js : même montant à dix jours, vingt et un chez le même magasin, etc.).
//
// monde = {
//   ops        toute la liste de la banque, [{ ref, label, amount, bookedOn, paidOn }]
//   marks      ce que Cortex sait de chacune, { ref: { status, id, at, auto, loose, why } } (lib/bank-box.js)
//   expenses   toute la liste de Mes Dépenses, [{ id, desc, note, amount, date, category, myShare, sharedWith }]
//   mails      les achats lus dans les mails, [{ merchant, domain, amount, date }] ; lines : les lignes des Tricounts, pareil
//   waits      ce qui est parti sans réponse, [{ merchant, amount, date }]
//   grouped    les opérations qui sont dans un groupe, Set de refs
//   stops      les magasins où il a annulé un ajout, { shopId(libellé): quand } : ce qu'il y a noté avant ne compte plus
// }
// replay(monde) : la même question posée à chaque paiement passé, avec ce que l'on savait ce jour-là, à côté de ce qu'il a fait.
'use strict';
const { factsOfOp, dayOf, addDays, readable } = require('./bank-cards');
const { sideOf, factsOf, resemble, dayDiff } = require('./spending');
const { isIncome, INSIDE } = require('./spend-sense');
const { shopKey, hash } = require('./subscriptions');
const { fold } = require('./spend-words');

const MIN_TIMES = 3;
const LOW = 0.5;
const HIGH = 1.5;
const MOST = 100;
const NEAR_DAYS = 21; // un mail, une ligne de Tricount : une commande débitée à l'expédition
const TWIN_DAYS = 3; // deux débits pareils sans deux jours de paiement différents : peut-être un seul achat débité deux fois

// « ACHAT CB … », « PAIEMENT PAR CARTE … », « CARTE … », « CB … » au début du libellé, et rien qui dise autre chose
const CARD = /^\s*(?:(?:achat|paiement|paiemt|pmt)\s+(?:par\s+|en\s+|sans contact\s+)*)?(?:cb|carte)\b/;
const OTHER = /\b(?:retrait|dab|distributeur|especes|rembourse?ments?|rembt|credit|avoir|annulation|annule|virements?|vir|prelevements?|prlv|cheque|cotisation|commissions?|en cours)\b/;
const isCard = (label) => { const t = fold(label); return CARD.test(t) && !OTHER.test(t); };
const cents = (v) => Math.round(Math.abs(Number(v)) * 100);
const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);
const euro = (c) => (c / 100).toFixed(2).replace('.', ',') + '\u00a0€';
const NOTED = ['sent', 'same', 'there'];
const shopOf = (label) => readable(label).name;
// Le premier mot d'une enseigne la dit ; les suivants sont souvent sa ville, commune à tous les magasins du quartier. Ce mot suffit pour
// douter (une autre catégorie, un partage) ; pour compter une fois de plus, il faut le nom entier (`sameName`).
const keyOf = (label) => shopKey(shopOf(label));
/** Le magasin d'un libellé, en empreinte ; null : il ne se lit pas (« PAYPAL ») */
const shopId = (label) => { const k = keyOf(label); return k && hash(k); };
const says = (key, words, glued) => key.split(' ').every((w) => words.includes(w) || (w.length >= 5 && glued.includes(w)));
const sameName = (a, b) => a.length > 0 && a.length === b.length && a.every((w) => b.includes(w));
const shared = (e) => Boolean(String(e.sharedWith || '').trim()) || (e.myShare != null && e.myShare !== '' && cents(e.myShare) !== cents(e.amount));

const no = (why, text) => ({ sure: false, why, text });

function judge(op, { ops = [], marks = {}, expenses = [], mails = [], lines = [], waits = [], grouped = new Set(), stops = {} }) {
  if (!(op.amount < 0)) return no('income', 'Ce n\'est pas une dépense.');
  if (!isCard(op.label)) return no('card', 'Ce n\'est pas un paiement par carte.');
  const key = keyOf(op.label);
  const me = factsOfOp(op);
  if (!key || !me.words.length || me.payers.length) return no('shop', 'Le nom du magasin ne se lit pas bien.');
  if (own(marks, op.ref)) return no('done', 'Ce paiement a déjà sa réponse.');
  if (grouped.has(op.ref)) return no('shared', 'Ce paiement est dans un groupe.');

  // ---------- ce qu'il a déjà fait chez ce magasin ----------
  const byId = new Map(expenses.map((e) => [String(e.id), e]));
  let stop = own(stops, hash(key)) || 0;
  const others = ops.filter((o) => o.ref !== op.ref);
  const taken = new Set(); // les dépenses qui ont déjà leur paiement : elles n'expliquent pas celui-ci
  for (const o of others) { const m = own(marks, o.ref); if (NOTED.includes(m?.status) && !m.loose && m.id) taken.add(String(m.id)); }
  const here = others.filter((o) => o.amount < 0 && keyOf(o.label) === key);
  const names = (s) => says(key, s.words, s.glued);
  const known = [];
  for (const o of here) {
    const m = own(marks, o.ref);
    if (m?.status === 'ignored') return no('ignored', 'Tu as déjà laissé de côté un paiement chez ce magasin.');
    if (grouped.has(o.ref)) return no('shared', 'Tu as déjà partagé un achat chez ce magasin.');
    if (!NOTED.includes(m?.status) || m.loose) continue;
    const e = m.id && byId.get(String(m.id));
    if (!e && m.auto) stop = Math.max(stop, m.at || 0); // ajoutée par Cortex, retirée dans l'appli : comme « Annuler »
    if (e) known.push({ e, at: m.at || 0, mine: !m.auto && sameName(factsOfOp(o).words, me.words) });
  }
  // et les dépenses qui portent son nom sans paiement en face
  const named = expenses.filter((e) => !taken.has(String(e.id)) && names(sideOf(e)));
  if ([...known.map((x) => x.e), ...named].some(shared)) return no('shared', 'Tu as déjà partagé un achat chez ce magasin.');
  if (lines.some((x) => names(factsOf(x)))) return no('shared', 'Ce magasin est déjà dans un de tes Tricounts.');
  const mine = [...new Map(known.filter((x) => x.mine && x.at > stop).map((x) => [String(x.e.id), x.e])).values()];
  if (mine.length < MIN_TIMES) return stop ? no('stopped', 'Tu as annulé un ajout chez ce magasin.') : no('new', mine.length ? `Noté ${mine.length} fois seulement chez ce magasin : il en faut ${MIN_TIMES}.` : 'Tu n\'as pas encore noté ce magasin.');
  const categories = [...new Set([...known.map((x) => x.e), ...named].map((e) => String(e.category || '')))];
  if (categories.length !== 1) return no('category', 'Tu ne ranges pas toujours ce magasin dans la même catégorie.');
  const [category] = categories;
  if (!category || isIncome(category) || INSIDE.test(category)) return no('category', 'Sa catégorie n\'est pas celle d\'une dépense.');

  // ---------- le montant ----------
  const past = mine.map((e) => cents(e.amount));
  const c = cents(op.amount);
  if (c > MOST * 100) return no('amount', `Plus de ${MOST} € : Cortex te demande toujours.`);
  if (c < Math.min(...past) * LOW || c > Math.max(...past) * HIGH) return no('amount', `D'habitude, c'est ${Math.min(...past) === Math.max(...past) ? euro(past[0]) : `entre ${euro(Math.min(...past))} et ${euro(Math.max(...past))}`}.`);

  // ---------- le même achat, vu ailleurs ----------
  const day = dayOf(op);
  const x = { date: day, totals: [c / 100], share: null, words: me.words, glued: me.glued };
  if (expenses.some((e) => !taken.has(String(e.id)) && resemble(x, sideOf(e)))) return no('there', 'Une dépense qui lui ressemble est déjà dans Mes Dépenses.');
  const alike = (y) => dayDiff(y.date, day) <= NEAR_DAYS && ((y.amount != null && cents(y.amount) === c) || names(factsOf(y)));
  if (mails.some(alike)) return no('mail', 'Un mail parle peut-être du même achat.');
  if (lines.some(alike)) return no('tricount', 'Une ligne de Tricount est peut-être le même achat.');
  if (waits.some((y) => alike(y) || (y.amount == null && dayDiff(y.date, day) <= NEAR_DAYS))) return no('waits', 'Un envoi attend encore la réponse de Mes Dépenses.');
  const near = (o, days) => dayDiff(dayOf(o), day) <= days && cents(o.amount) === c;
  if (here.some((o) => near(o, TWIN_DAYS) && !(o.paidOn && op.paidOn && o.paidOn !== op.paidOn))) return no('twin', 'Deux paiements pareils, à quelques jours : peut-être le même.');
  if (others.some((o) => o.amount > 0 && near(o, NEAR_DAYS))) return no('back', 'Le même montant est revenu sur ton compte.');
  return { sure: true, category, why: 'sure', text: `Noté ${mine.length} fois chez ce magasin, toujours en ${category}.` };
}

/**
 * Chaque paiement passé, jugé avec ce qui était connu ce jour-là : les opérations d'avant et leurs réponses, les dépenses d'alors. Une dépense
 * que Cortex a ajoutée après coup pour ce paiement (`sent`) n'y était pas encore ; une déjà notée à la main (`same`, `there`), si.
 * → { lines: [{ ref, date, name, amount, sure, why, text, category, did }], total, sure, good, bad }
 *   did : ce qu'il a fait, { as: 'added' | 'there' | 'ignored' | 'gone' | 'open', category, shared } ; good : la même chose que lui ; bad : autre chose
 */
function replay(world) {
  const { ops = [], marks = {}, expenses = [], mails = [], lines = [], grouped = new Set() } = world;
  const out = [];
  const byId = new Map(expenses.map((e) => [String(e.id), e]));
  for (const op of [...ops].filter((o) => o.amount < 0).sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || a.ref.localeCompare(b.ref))) {
    const day = op.bookedOn;
    const mark = own(marks, op.ref);
    const e = NOTED.includes(mark?.status) && mark.id ? byId.get(String(mark.id)) : null;
    const before = ops.filter((o) => o.ref !== op.ref && o.bookedOn <= day);
    const said = {};
    for (const o of before) if (o.bookedOn < day && own(marks, o.ref)) said[o.ref] = { ...marks[o.ref], at: 1 };
    const later = new Set(ops.filter((o) => o.bookedOn >= day && ['sent'].includes(own(marks, o.ref)?.status)).map((o) => String(marks[o.ref].id)));
    const then = (list) => list.filter((x) => String(x.date).slice(0, 10) <= addDays(day, 1));
    const v = judge(op, { ops: [op, ...before], marks: said, expenses: then(expenses).filter((x) => !later.has(String(x.id))), mails: then(mails), lines: then(lines), grouped });
    const did = !mark || mark.status === 'unsure' ? { as: 'open' } : e ? { as: mark.status === 'sent' ? 'added' : 'there', category: e.category || '', shared: shared(e) } : { as: mark.status === 'ignored' ? 'ignored' : 'gone' };
    out.push({ ref: op.ref, date: dayOf(op), name: shopOf(op.label), amount: cents(op.amount) / 100, sure: v.sure, why: v.why, text: v.text, category: v.category || null, did });
  }
  const sure = out.filter((x) => x.sure && x.did.as !== 'open');
  const good = sure.filter((x) => x.did.as === 'added' && x.did.category === x.category && !x.did.shared);
  return { lines: out, total: out.length, sure: sure.length, good: good.length, bad: sure.filter((x) => !good.includes(x)) };
}

module.exports = { judge, replay, isCard, shopId, MIN_TIMES, LOW, HIGH, MOST };
