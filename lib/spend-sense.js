// Ce que Cortex peut dire d'une dépense avant que l'utilisateur réponde, sans rien envoyer nulle part (logique pure) :
// - pickCategory : une catégorie toujours choisie d'avance, parmi les siennes. Dans l'ordre : ce que Mes Dépenses propose
//   (elle connaît ses marchands), sa dernière dépense qui ressemble (sa correction d'hier sert donc aujourd'hui, sans
//   mémoire à part), des règles par genre d'enseigne ou de motif, puis la plus probable, dite « devinée ».
//   Des règles sur ce PC ou ce serveur : jamais une opération de la banque donnée à Claude.
// - proofOf : « Aucune dépense de 12 € dans Mes Dépenses », d'après toute la liste. L'heure où elle a été lue
//   est dite une fois pour toutes les cartes (`readAt` des listes) ; sans liste, pas de carte ni de phrase : l'erreur.
// - shareOf : payé − reçu des autres = sa part, au centime.
'use strict';
const { genreOf } = require('../public/spend-parse.js');
const { fold, wordsOf, compact } = require('./spend-words');

const DAY = 864e5;
const INCOME = /^(revenus|remboursements? re[çc]us?)$/i;
const INSIDE = /^virements? internes?$/i;
const isIncome = (c) => INCOME.test(c || '');
// « Remboursements reçus » : Mes Dépenses ne la compte pas en vue Perso (seule « ma part » y compte), et l'attend en vue Compte
const isRefund = (c) => /^remboursements? re[çc]us?$/i.test(c || '');
const cents = (v) => Math.round(Number(v) * 100);
const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const dayFr = (d) => String(d).split('-').reverse().slice(0, 2).join('/');

// ---------- la catégorie ----------
// un genre → les noms que l'utilisateur a pu lui donner, du plus précis au plus large
const NAMES = {
  Restaurant: [/resto|restau/, /aliment|nourriture|repas|manger/, /sortie|bar\b/, /course/],
  Alimentation: [/aliment|nourriture/, /course|supermarch/, /repas|manger/],
  'Bar/Soirée': [/\bbar\b|soiree/, /sortie/, /resto|restau/, /loisir/],
  Transport: [/transport|deplacement|trajet/, /voiture|essence|train/, /voyage/],
  Voyage: [/voyage|vacance/, /hebergement|hotel/, /loisir/, /transport/],
  Logement: [/logement|loyer|maison|appart/, /charge|facture/],
  Santé: [/sante|medical|pharma/],
  Vêtements: [/vetement|habit|mode\b/, /shopping/],
  Loisirs: [/loisir|divertissement|culture/, /sortie|jeux/],
  Abonnements: [/abonnement|forfait/, /charge|facture/],
  Études: [/etude|ecole|scol|universit|cours\b/],
  Cadeaux: [/cadeau/, /loisir/],
  Banque: [/banque|bancaire|frais/, /charge|facture/],
  Retrait: [/retrait|espece|liquide/],
};
// ce que les relevés disent et que public/spend-parse.js ne connaît pas (texte sans accent)
const MORE = [
  ['Restaurant', /\b(?:bistrots?|brasserie|restaurants?|restos?|pizzerias?|creperie|trattoria|sushis?|kebab|tacos|burgers?|snack|traiteur|cantine|crous|cafe|salon de the)\b/],
  ['Bar/Soirée', /\b(?:pub|discotheque|cocktails?|biere|taverne|bar)\b/],
  ['Alimentation', /\b(?:super ?marche|hyper ?marche|epicerie|primeurs?|boucherie|charcuterie|fromagerie|poissonnerie|patisserie|marche|alimentation)\b/],
  ['Voyage', /\b(?:hotels?|hostel|auberge|camping|gites?|airbnb|booking|abritel|location (?:vacances|saisonniere)|villa)\b/],
  ['Transport', /\b(?:autoroutes?|station service|taxis?|metro|tramway|gare|aeroport|velib|garage)\b/],
  ['Santé', /\b(?:dr|docteur|clinique|hopital|chu|opticien|kine\w*|veterinaire)\b/],
  ['Études', /\b(?:universite|lycee|ecole|scolarite|librairie|papeterie)\b/],
  ['Cadeaux', /\b(?:cadeaux?|anniversaire|fleuriste)\b/],
  ['Banque', /\b(?:cotisation|commission|frais (?:bancaires?|de tenue)|agios)\b/],
  ['Retrait', /\b(?:retrait|dab|distributeur)\b/],
];
/** Les genres que ce texte peut dire, le plus sûr d'abord */
function genresOf(text) {
  const t = fold(text).replace(/[^a-z0-9&+.]+/g, ' ');
  return [...new Set([...MORE.filter(([, re]) => re.test(t)).map(([g]) => g), genreOf(text)].filter(Boolean))];
}
function ownOf(genre, allowed) {
  const same = allowed.find((c) => fold(c) === fold(genre));
  if (same) return same;
  for (const re of NAMES[genre] || []) { const c = allowed.find((x) => re.test(fold(x))); if (c) return c; }
  return null;
}
const byRule = (text, allowed) => { for (const g of genresOf(text)) { const c = ownOf(g, allowed); if (c) return c; } return null; };

const bare = (s) => String(s || '').replace(/^virement (?:à|de|d')\s*/i, '');
// la même liste sert à toutes les cartes d'une lecture : triée et lue une seule fois
const books = new WeakMap(); // expenses → { past, side: { true, false } }
function bookOf(expenses) {
  let b = books.get(expenses);
  if (!b || b.n !== expenses.length) {
    const past = [...expenses].sort((a, z) => String(z.date).localeCompare(String(a.date))).map((e) => { const other = bare(e.desc); return { e, glued: compact(other), words: wordsOf(other), said: null }; });
    // un virement interne n'a pas de sens connu : montré des deux côtés plutôt que tu
    // par montant, et par part : une carte ne regarde que les siennes
    const side = (income) => {
      const sum = new Map();
      const share = new Map();
      const put = (by, v, e) => { if (by.has(v)) by.get(v).push(e); else by.set(v, [e]); };
      for (const e of expenses) {
        if (!INSIDE.test(e.category || '') && isIncome(e.category) !== income) continue;
        put(sum, cents(e.amount), e);
        if (e.myShare != null && cents(e.myShare) !== cents(e.amount)) put(share, cents(e.myShare), e);
      }
      return { sum, share };
    };
    b = { n: expenses.length, past, side: { true: side(true), false: side(false) } };
    books.set(expenses, b);
  }
  return b;
}
// deux noms disent-ils la même chose ? 2 : le même, 1 : tous les mots de l'un sont dans l'autre
function likeness(glued, words, x) {
  if (glued.length >= 3 && glued === x.glued) return 2;
  const o = x.words;
  const inside = (a, b) => a.some((w) => w.length >= 4) && a.every((w) => b.includes(w));
  return words.length && o.length && (inside(words, o) || inside(o, words)) ? 1 : 0;
}
// sa dernière dépense de ce nom ; pour une personne, celle du même motif d'abord
// once : celles qu'une phrase a expliquées (« C'était quoi ? ») : une fois, pas une habitude, sauf si le motif le redit
function lastLike({ name, memo, once = null }, past) {
  const words = wordsOf(bare(name));
  const glued = compact(bare(name));
  const why = wordsOf(memo);
  let best = null;
  for (const x of past) { // de la plus récente à la plus ancienne
    const { e } = x;
    const like = likeness(glued, words, x);
    if (!like) continue;
    const said = why.length && why.some((w) => (x.said ||= wordsOf(`${e.desc} ${e.note || ''}`)).includes(w)) ? 1 : 0;
    if (!said && once?.has(String(e.id))) continue;
    const score = like + said * 4;
    if (!best || score > best.score) best = { e, score, said: Boolean(said) };
  }
  return best;
}
// la catégorie la plus fréquente de ses dépenses de cette taille, sinon de toutes
function usual(amount, past, allowed) {
  const near = amount ? past.filter(({ e }) => Number(e.amount) >= amount / 2 && Number(e.amount) <= amount * 2) : [];
  const n = {};
  for (const { e } of (near.length >= 5 ? near : past).slice(0, 200)) n[e.category] = (n[e.category] || 0) + 1;
  const other = allowed.find((c) => /^autres?$/i.test(c));
  const most = Object.entries(n).filter(([c]) => c !== other).sort((a, b) => b[1] - a[1])[0];
  return most?.[0] || other || allowed[0] || '';
}
/**
 * Ce que les autres cartes disent d'un marchand, pour qu'il ait la même catégorie partout. seen : [{ name, amount, date,
 * category, sure, where }], where : d'où (« sur ton compte ») ; le premier groupe passe avant les autres, puis le plus récent.
 */
function shopsOf(...groups) {
  const list = groups.flatMap((seen) => [...seen].filter((x) => x.name).sort((a, b) => String(b.date).localeCompare(String(a.date))).map((x) => ({ ...x, glued: compact(x.name), words: wordsOf(x.name) })));
  const known = new Map();
  return (name) => {
    if (!known.has(name)) {
      const [glued, words] = [compact(name), wordsOf(name)];
      const fit = list.filter((x) => likeness(glued, words, x));
      known.set(name, { said: fit.find((x) => x.category) || null, first: fit[0] || null });
    }
    return known.get(name);
  };
}
/**
 * shops : shopsOf ; ce que Mes Dépenses sait de ce marchand (une autre carte), puis, si personne ne sait, la même devinée.
 * card : { name, memo, person (un virement à quelqu'un), text (le reste : mail, texte du relevé), app: { category, sure, why },
 * habit (ce que l'appli propose est l'habitude de cette personne : un motif clair passe avant), once (lastLike),
 * claude (lu dans un mail, jamais une opération), amount, income, debit (prélèvement) } ; expenses : Mes Dépenses en entier ;
 * categories : ses noms → { category, from: 'app' | 'past' | 'shop' | 'rule' | 'usual', sure, why }
 * Jamais vide s'il a une catégorie qui convient ; `usual` est à dire « devinée ».
 */
function pickCategory(card, { expenses = [], categories = [], shops = null }) {
  const { name, memo = '', person = false, text = '', app = null, habit = false, once = null, claude = null, amount = null, income = false, debit = false } = card;
  const fits = (c) => (income ? isIncome(c) : !isIncome(c));
  const allowed = categories.filter((c) => fits(c) && !INSIDE.test(c));
  const out = (category, from, why, sure = false) => ({ category, from, sure, why });
  const known = app?.category && categories.includes(app.category) && (fits(app.category) || INSIDE.test(app.category));
  const asApp = () => out(app.category, 'app', app.why || '', Boolean(app.sure));
  if (known && !(habit && !income && memo)) return asApp();
  const past = bookOf(expenses).past.filter(({ e }) => allowed.includes(e.category));
  const last = lastLike({ name, memo, once }, past);
  const asLast = () => out(last.e.category, 'past', `comme « ${String(last.e.desc).slice(0, 60)} » le ${dayFr(String(last.e.date).slice(0, 10))}`);
  if (income) {
    if (last) return asLast();
    const back = allowed.find((c) => /remboursement/i.test(c));
    if (back && /\b(?:rembours\w*|rembt|avoir|refund)\b/.test(fold(`${name} ${memo} ${text}`))) return out(back, 'rule', 'le texte dit « remboursement »');
    return out(allowed.find((c) => /^revenus$/i.test(c)) || allowed[0] || '', 'usual', '');
  }
  if (last && (!person || last.said)) return asLast();
  // une personne : le motif parle mieux que l'habitude, et son nom ne dit pas un genre d'enseigne
  const rule = memo && byRule(memo, allowed);
  if (rule) return out(rule, 'rule', `d'après le motif « ${memo.slice(0, 60)} »`);
  if (known) return asApp();
  if (last) return asLast();
  const twin = person || !shops ? null : shops(name);
  if (twin?.said && allowed.includes(twin.said.category)) return out(twin.said.category, 'shop', `comme « ${String(twin.said.name).slice(0, 60)} » ${twin.said.where}`, Boolean(twin.said.sure));
  if (claude) { const c = allowed.find((x) => fold(x) === fold(claude)); if (c) return out(c, 'rule', 'd\'après le mail'); }
  const shop = !person && byRule(name, allowed);
  if (shop) return out(shop, 'rule', 'd\'après le nom');
  const more = text && byRule(text, allowed);
  if (more) return out(more, 'rule', 'd\'après le texte');
  const plan = debit && ownOf('Abonnements', allowed);
  if (plan) return out(plan, 'rule', 'c\'est un prélèvement');
  const paid = person ? past.filter(({ e }) => /^virement\b/i.test(e.desc)) : [];
  return out(usual(twin?.first?.amount || amount, paid.length ? paid : once ? past.filter(({ e }) => !once.has(String(e.id))) : past, allowed), 'usual', '');
}

// ---------- déjà dans Mes Dépenses, ou pas ----------
const MAX_SAME = 5;
/**
 * expenses : la liste entière. Une rentrée ne se compare qu'à des rentrées, une dépense qu'à des dépenses.
 * → { read (combien ont été regardées), count, same: [{ id, desc, amount, date, category, myShare, days }], text }
 * share : ta part y fait ce montant, sans que la dépense le fasse. Sans montant, rien n'est conclu (count null).
 */
function proofOf({ amount, date, income = false }, { expenses }) {
  if (amount == null) return { read: expenses.length, count: null, same: [], share: [], text: '' };
  const line = (e) => ({ id: String(e.id), desc: String(e.desc || '').slice(0, 80), amount: Number(e.amount), date: String(e.date).slice(0, 10), category: e.category || '', myShare: e.myShare == null ? null : Number(e.myShare), days: Math.round(Math.abs(Date.parse(String(e.date).slice(0, 10)) - Date.parse(date)) / DAY) });
  const side = bookOf(expenses).side[Boolean(income)];
  const near = (a, b) => a.days - b.days;
  const sum = cents(amount);
  const same = (side.sum.get(sum) || []).map(line).sort(near);
  const share = (side.share.get(sum) || []).map(line).sort(near);
  const what = income ? 'rentrée' : 'dépense';
  const text = same.length === 0 ? `Aucune ${what} de ${euro(amount)} dans Mes Dépenses`
    : same.length === 1 ? `1 ${what} du même montant dans Mes Dépenses : « ${same[0].desc} », le ${dayFr(same[0].date)}`
      : `${same.length} ${what}s du même montant dans Mes Dépenses`;
  return { read: expenses.length, count: same.length, same: same.slice(0, MAX_SAME), share: share.slice(0, MAX_SAME), text };
}

// ---------- l'argent déjà reçu des autres ----------
const bad = (message) => Object.assign(new Error(message), { status: 400 });
/** paid : le débit ; list : [{ amount }], les rentrées choisies ; typed : reçu ailleurs, tapé → { paid, received, share, text } */
function shareOf(paid, list = [], typed = 0) {
  const other = cents(typed || 0);
  if (!Number.isFinite(other) || other < 0) throw bad('Le montant reçu n\'est pas clair : tape un nombre, par exemple 120,50.');
  const got = list.reduce((n, x) => n + cents(x.amount), 0) + other;
  if (!got) throw bad('Choisis une rentrée, ou tape ce que tu as reçu.');
  const left = cents(paid) - got;
  if (left < 0) throw bad(`Tu as reçu plus que tu n'as payé (${euro(got / 100)} pour ${euro(paid)}) : enlève une rentrée, ou tape seulement ce qui va avec cette dépense.`);
  return { paid: cents(paid) / 100, received: got / 100, share: left / 100, text: `${euro(paid)} payés − ${euro(got / 100)} reçus = ${euro(left / 100)} pour toi` };
}

/** Un seul paiement pour plusieurs achats ([{ name, text, amount }]) : la catégorie qui y pèse le plus, `all` si elle vaut pour tous ; null si aucun nom ne parle */
function mainCategory(buys, ctx) {
  const by = new Map();
  let quiet = false;
  for (const b of buys) {
    const p = pickCategory(b, ctx);
    if (p.from === 'usual' || !p.category) { quiet = true; continue; }
    const x = by.get(p.category) || { category: p.category, sum: 0, name: b.name, top: 0 };
    x.sum += b.amount || 0;
    if ((b.amount || 0) > x.top) Object.assign(x, { top: b.amount, name: b.name });
    by.set(p.category, x);
  }
  const best = [...by.values()].sort((a, b) => b.sum - a.sum)[0];
  return best ? { category: best.category, name: best.name, all: by.size === 1 && !quiet } : null;
}

module.exports = { pickCategory, mainCategory, shopsOf, proofOf, shareOf, genresOf, ownOf, MORE, isIncome, isRefund, INCOME, INSIDE };
