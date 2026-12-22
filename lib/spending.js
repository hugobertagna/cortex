// « Dépenses trouvées dans tes mails » → l'appli Mes Dépenses (lib/mes-depenses.js), au clic de l'utilisateur.
// 1. Toute la boîte est relue sans IA : commandes, factures, reçus, paiements (pas les promotions, ni les mails
//    transférés, ni ceux que l'utilisateur a écrits) ; le montant par mailAmount (le total payé du mail), ou lu dans le PDF
//    joint au clic (readAmount). Ce que Claude a trouvé en lisant les mails (lib/mail-actions.js, type expense) s'y
//    ajoute : son marchand, sa catégorie, ce qui a été acheté.
// 2. Les mails d'une même dépense deviennent une seule carte : même numéro de commande chez le même marchand, ou
//    même montant à 3 jours près chez le même marchand, ou chez un intermédiaire de paiement (PayPal, Lydia…) qui
//    dit alors comment c'est payé. Une annulation ou un remboursement de la même commande retire la carte.
// 3. Jamais deux fois : `spending.json` des données locales garde chaque mail envoyé, ignoré ou reconnu ; la note
//    d'une dépense envoyée finit par « réf. cortex <ref> », relue dans Mes Dépenses avant chaque envoi (un autre
//    Cortex, un envoi coupé) ; une dépense de même montant à ±10 jours déjà dans Mes Dépenses (saisie à la main,
//    import du relevé bancaire) met la carte à part : « Déjà dans Mes Dépenses ? ».
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { amountOf } = require('./expenses');
const { isPromo, senderDomain } = require('./deduce');
const secrets = require('./secrets');

const DAY = 864e5;
const NEAR_DAYS = 3; // deux mails d'une même dépense
const RECENT_DAYS = 60; // les cartes montrées d'office ; les plus anciennes au clic
const MATCH_DAYS = 10; // une dépense déjà dans Mes Dépenses (la même règle que l'import du relevé bancaire)
const MAX_NOTE = 280;
const MAX_DESC = 60;

// ce qui ressemble à une dépense : une commande, une facture, un reçu, un paiement, un billet
// (« Commandé : … » d'Amazon, « Votre voyage A - B, aller le … » de la SNCF, « Récapitulatif de votre course »)
const SPEND = /command[eé]|votre voyage\b.*\b(?:aller|retour) le\b|votre (?:course|trajet)\b|rechargement|\border\b|achat|re[çc]u\b|receipt|facture|invoice|paiement|payment|r[ée]servation|billet|e-?ticket|\bticket\b|abonnement|pr[ée]l[èe]vement|[ée]ch[ée]ance|quittance|transaction|confirmation d'achat|merci pour (votre|ton) (achat|commande)/i;
const NOT_SPEND = /offre|offert|promo|soldes|newsletter|d[ée]couvr|bienvenue|rejoint|mot de passe|connexion|s[ée]curit|votre avis|donnez|[ée]valu|panier abandonn|[ée]chec|refus[ée]|expire|rappel de paiement|relance|derni[èe]res? heures?|cashback|bons? d'achat|parrain|vente priv[ée]e|black friday|-\s?\d+\s?%|unsuccessful|failed|declined|[ée]chou|impay|rejet[ée]|vous avez re[çc]u|gagnez|\bmiles\b/i;
// un avis de suivi (expédiée, livrée, à retirer) ne dit rien de plus que la commande, sauf s'il porte la facture
const STATUS = /exp[ée]di|livr[ée]|livraison|en transit|en route|en chemin|est parti|vous attend|disponible en (?:boutique|magasin)|pr[êe]te? (?:[àa]|en)\b|suivi de|\bcolis\b|retrait|a [ée]t[ée] remis/i;
const BILL = /factur|invoice|re[çc]u\b|receipt|quittance/i;
// l'objet d'un vrai reçu : lui seul fait une carte d'un montant que le mail ne dit pas clairement
const RECEIPT = /factur|invoice|re[çc]u\b|receipt|quittance|confirm|merci pour (?:votre|ton) (?:achat|commande)|billets?\b|e-?ticket|r[ée]capitulatif|justificatif|pay[ée]|paiement (?:de|accept|valid|effectu)|transaction|enregistr[ée]e|valid[ée]e/i;
// une adresse d'envoi de publicité (« newsletter-… », « actualite.… »)
const PROMO_HOST = /(^|[.@-])(newsletters?|news|actualit[ée]s?|marketing|promos?)[.-]/i;
// le nom des articles, entre guillemets dans l'objet, ne dit rien du mail (« Commandé : « Objet Connecté… » »)
const unquoted = (s) => String(s || '').replace(/«[^»]*»|“[^”]*”|"[^"]*"/g, ' ');
// l'objet d'un reçu PayPal : « Boutique Ltd.: 30,00 € EUR »
const PAID_TO = /^\s*(.{2,60}?)\s*:\s*\d[\d .,\u00a0\u202f]*\s?(?:€|eur\b)/i;
const CANCEL = /annul|rembours|refund|cancel/i;
const FORWARD = /^\s*((fwd?|tr)\s*:)/i;
// les intermédiaires de paiement : leur mail dit comment, celui du marchand dit quoi
// (PayPal, et les guichets de paiement par carte des boutiques : PayPlug, Monetico, Payzen, Systempay, Mollie…)
const PAID_BY = {
  'paypal.com': 'PayPal', 'paypal.fr': 'PayPal', 'lydia-app.com': 'Lydia', 'sumup.com': 'carte (SumUp)', 'stripe.com': 'carte', 'wero-wallet.eu': 'Wero', 'revolut.com': 'Revolut', 'lyf.eu': 'Lyf',
  'payplug.com': 'carte', 'monetico-retail.com': 'carte', 'monetico-paiement.fr': 'carte', 'e-transactions.fr': 'carte', 'payzen.eu': 'carte', 'systempay.fr': 'carte',
  'sogecommerce.societegenerale.eu': 'carte', 'mollie.com': 'carte', 'paybox.com': 'carte', 'lyra.com': 'carte', 'adyen.com': 'carte',
};
const PAYERS = Object.keys(PAID_BY);
const payerOf = (domain) => PAYERS.find((d) => domain === d || domain.endsWith('.' + d)) || null;
// le moyen de paiement lu dans le mail
function paidWith(text, domain) {
  if (payerOf(domain)) return PAID_BY[payerOf(domain)];
  const t = String(text || '');
  const card = /(visa|mastercard|master card|american express|amex|carte bancaire|carte de (?:paiement|cr[ée]dit)|\bcb\b)[^\n]{0,40}?(?:\*|x|•|termin[ée]+ par|se terminant par|ending in)\s*(\d{4})\b/i.exec(t);
  if (card) return `carte ••${card[2]}`;
  if (/paypal/i.test(t)) return 'PayPal';
  if (/apple pay/i.test(t)) return 'Apple Pay';
  if (/google pay/i.test(t)) return 'Google Pay';
  if (/\blydia\b/i.test(t)) return 'Lydia';
  if (/pr[ée]l[èe]vement|sepa/i.test(t)) return 'prélèvement';
  if (/\b(visa|mastercard|carte bancaire|paiement par carte)\b/i.test(t)) return 'carte';
  return null;
}
// le numéro de la commande (au moins un chiffre) : « Commande n° 402-1234567 », « Order #A12345 », « Facture FA-2026-001 »
const ORDER = /(?:commande|order|r[ée]servation|booking|dossier|facture|invoice)[ \t]*(?:n[°ºo]\.?|num[ée]ro|#|r[ée]f[ée]rence|:)?[ \t]*:?[ \t]*#?[ \t]*((?=[A-Z-]*\d)[A-Z0-9][A-Z0-9-]{3,30})/gi;
const AMAZON_ORDER = /\b\d{3}-\d{7}-\d{7}\b/g;
// tous les numéros que le mail cite, celui de la commande d'abord
function ordersOf(text) {
  const t = String(text || '');
  const out = new Set(t.match(AMAZON_ORDER) || []);
  for (const m of t.matchAll(ORDER)) if (/\d/.test(m[1]) && !/^(19|20)\d\d$/.test(m[1])) out.add(m[1].toUpperCase());
  return [...out];
}
const orderOf = (text) => ordersOf(text)[0] || null;
// un mail de plusieurs commandes (Amazon : « N° de commande » ⏎ numéro … « Total », une fois par commande) : une
// partie par commande, seulement si chacune dit son total ; sinon null, le mail reste une seule dépense
function splitOrders(body) {
  const marks = [...body.matchAll(/n[°ºo]\s?de commande\s*:?\s*((?=[A-Z-]*\d)[A-Z0-9][A-Z0-9-]{4,30})/gi)];
  const parts = new Map();
  marks.forEach((m, k) => {
    const order = m[1].toUpperCase();
    parts.set(order, (parts.get(order) || '') + body.slice(m.index, marks[k + 1]?.index ?? body.length) + '\n');
  });
  if (parts.size < 2) return null;
  const out = [...parts].map(([order, text]) => ({ order, text, ...mailAmount(text) }));
  return out.every((x) => x.sure) ? out : null;
}

// ---------- le montant d'un mail ----------
// Un mail de commande met souvent le libellé sur une ligne et le montant sur la suivante (« Total » ⏎ « 20,10€ »), colle
// des chiffres (« Tailles : 42-4620,00 € »), donne des prix à l'unité (« 52,80€/l »). On lit donc chaque montant avec son
// libellé : ce qui est payé d'abord, sinon le total, sinon un « montant » ; jamais un sous-total, un hors taxes, des
// frais ni un prix par litre ou par mois. Sans aucun libellé, le plus gros montant, dit « à vérifier » (sure: false).
const NUM = String.raw`(\d{1,3}(?:[ \u00a0\u202f.]\d{3})+|\d+)(?:[,.](\d{1,2}))?(?![\d])`;
const EURO = String.raw`(?:€|&euro;|eur\b|euros?\b)`;
// 20,10 € · 1 234,56 EUR · 65,00&euro; · 129€99 · €20.44
const MONEY = new RegExp(String.raw`(?<![\d.,])(\d+)€(\d{2})(?!\d)|(?<![\d.,])${NUM}\s?${EURO}|(?:€|&euro;)\s?${NUM}`, 'gi');
const PER_UNIT = /^\s?(?:eur\b)?\s?(?:\/|par (?:mois|an|jour|semaine|litre|kilo|kg|personne|unit[ée]|nuit)\b)/i;
const HAS_MONEY = new RegExp(MONEY.source, 'i');
const RANK = { PAID: 4, TOTAL: 3, AMOUNT: 2, PLAIN: 1, PART: 0 };
function rankOf(label, after) {
  const l = fold(label);
  if (/sous[- ]?total|sub-?total|\bht\b|h\.t\.|hors taxes?/.test(l)) return RANK.PART;
  if (/unitaire|\bprix\b|\bpu\b|quantite/.test(l)) return RANK.PLAIN;
  if (/\bpayee?\b|a payer|montant (?:debite|preleve|regle)|\breglee?\b|paiement de|d'un montant de/.test(l)) return RANK.PAID;
  if (/\bttc\b|tva incluse|taxes? incluses?|toutes taxes/.test(l) || /^\s*(?:eur\s*)?(?:total\b|ttc\b|tva incluse)/.test(fold(after))) return RANK.TOTAL; // « 378,00 €TOTAL TTC »
  if (/tva|taxe|frais|livraison|expedition|\bport\b|reduction|remise|rabais|economi|cashback|\bavoir\b|pourboire|credit|acompte|caution|porte-monnaie|solde/.test(l)) return RANK.PART;
  if (/\btotal\b/.test(l)) return RANK.TOTAL;
  if (/\bmontant\b|\bsomme\b|\bfacture\b|\binvoice\b/.test(l)) return RANK.AMOUNT;
  return RANK.PLAIN;
}
const toAmount = (int, cents) => Number(String(int).replace(/[^\d]/g, '') + '.' + String(cents || '0').padEnd(2, '0'));
function mailAmount(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const all = [];
  lines.forEach((line, k) => {
    let from = 0;
    for (const m of line.matchAll(MONEY)) {
      const before = line.slice(from, m.index);
      const first = from === 0;
      from = m.index + m[0].length;
      const v = toAmount(m[1] ?? m[3] ?? m[5], m[2] ?? m[4] ?? m[6]);
      if (!(v > 0) || v >= 20000) continue;
      if (/[-−]\s?$/.test(before) && !/\s[-−]\s$/.test(before)) continue; // une réduction, ou « 42-46 » collé au prix
      if (PER_UNIT.test(line.slice(from, from + 24))) continue; // 52,80€/l · 3,99 € par mois
      const prev = lines[k - 1] || '';
      const label = /\p{L}{2,}/u.test(before) ? before.slice(-80) : (first && prev.length <= 80 && /\p{L}{2,}/u.test(prev) && !HAS_MONEY.test(prev) ? prev : '');
      all.push({ v, rank: rankOf(label, line.slice(from, from + 16)) });
    }
  });
  if (!all.length) return { amount: null, sure: false };
  const top = Math.max(...all.map((a) => a.rank));
  const best = all.filter((a) => a.rank === top);
  if (top >= RANK.AMOUNT) return { amount: best[best.length - 1].v, sure: true }; // deux « total » : le dernier
  return { amount: Math.max(...best.map((a) => a.v)), sure: false }; // le total est au moins aussi gros que ce qui le compose
}

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const bodyOf = (it) => String(it.content || '').split(/\r?\n\r?\n/).slice(1).join('\n\n');
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayDiff = (a, b) => Math.abs(Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / DAY;
const refOf = (key) => crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 8);
const REF = (ref) => `réf. cortex ${ref}`;

// le marchand tel qu'on le dit : le nom affiché (« Amazon.fr » → « Amazon »), sinon le nom du domaine
function merchantOf(it) {
  const domain = senderDomain(it.mail.fromAddress || '') || '';
  let n = String(it.mail.from || '').replace(/<[^>]*>/, '').replace(/"/g, '').trim();
  if (!n || /@/.test(n)) n = domain.split('.').slice(-2, -1)[0] || domain;
  n = n.replace(/\b(no-?reply|ne-?pas-?r[ée]pondre|notifications?|service client|info|contact)\b/gi, '').replace(/\.(fr|com|de|eu|net)\b/gi, '').replace(/[\s|·:,-]+$/g, '').replace(/^[\s|·:,-]+/g, '').trim();
  return (n || domain || 'Marchand').slice(0, 40).replace(/^./, (c) => c.toUpperCase());
}

// catégories par défaut de Mes Dépenses : ce qui les annonce chez l'expéditeur ou dans l'objet
const GUESS = [
  ['Abonnements', /netflix|spotify|deezer|disney|canal\+?|prime video|amazon prime|icloud|google one|youtube premium|adobe|openai|chatgpt|anthropic|claude\.ai|microsoft 365|xbox game pass|playstation plus|free mobile|\bfree\b|orange|sfr|bouygues|sosh|red by sfr|b&you|abonnement/i],
  ['Transport', /sncf|ouigo|trainline|blablacar|\buber\b(?!.*eats)|bolt|heetch|ratp|navigo|idf ?mobilit|flixbus|air ?france|easyjet|ryanair|transavia|vueling|lime|dott|total ?energies|esso|shell|bp\b|carburant|p[ée]age|vinci autoroutes|sanef|parking|indigo|getaround|leasys|marcel/i],
  ['Alimentation', /uber ?eats|deliveroo|just ?eat|carrefour|auchan|leclerc|lidl|aldi|monoprix|franprix|intermarch|casino|picard|super ?u|biocoop|naturalia|grand frais|courses|drive|too good to go|mcdonald|burger king|kfc|domino|boulangerie|restaurant/i],
  ['Logement', /loyer|quittance|edf|engie|total ?energies? (?:electricit|gaz)|eau de|veolia|suez|assurance habitation|syndic|ikea|leroy merlin|castorama|but\b|conforama/i],
  ['Santé', /pharmacie|doctolib|mutuelle|ameli|optique|dentiste|m[ée]decin|laboratoire|alan\b|harmonie/i],
  ['Vêtements', /zalando|vinted|shein|h&m|zara|uniqlo|kiabi|celio|jules|asos|nike|adidas|courir|foot ?locker|primark|bershka|pull ?& ?bear/i],
  ['Loisirs', /fnac|cultura|steam|playstation|nintendo|epic games|ticketmaster|see ?tickets|fnac spectacles|billetterie|cin[ée]ma|ugc|path[ée]|mk2|decathlon|airbnb|booking\.com|concert|festival|mus[ée]e|amazon/i],
  ['Bar/Soirée', /\bbar\b|\bpub\b|soir[ée]e|club|bo[iî]te de nuit|shotgun|dice\.fm/i],
];
// la catégorie proposée, toujours une des catégories de l'utilisateur (sinon « Autre », la catégorie de repli)
function guessCategory({ claude, text }, categories) {
  const names = (categories || []).map((c) => c.name);
  const own = (n) => names.find((x) => fold(x) === fold(n));
  if (claude && own(claude)) return own(claude);
  for (const [name, re] of GUESS) if (re.test(text) && own(name)) return own(name);
  return own('Autre') || names.find((n) => fold(n) !== 'revenus') || 'Autre';
}

// ---------- 1 et 2 : les dépenses de la boîte, une par achat ----------
// items : les mails du cerveau ; found : ce que Claude a trouvé (mail-actions) ; own : les adresses de l'utilisateur
// amounts : les montants lus dans les PDF (spending.json) → [{ key, ref, mails, amount, date, merchant, what, order,
// paid, domain, claudeCategory, needsRead, pdf, image, cancelled }]
function findSpending({ items, found = [], own = new Set(), amounts = {}, since = 0 }) {
  const singles = [];
  const cancels = [];
  const byMail = new Map(found.filter((e) => e && e.mailId).map((e) => [e.mailId, e]));
  for (const it of items) {
    if (!it || it.kind !== 'mail' || !it.mail || it.mtime < since) continue;
    const subject = it.mail.subject || '';
    const claude = byMail.get(it.id);
    if (FORWARD.test(subject) || own.has(String(it.mail.fromAddress || '').toLowerCase())) continue;
    if ((it.mail.labels || []).some((l) => /^(envoyés|sent|sent items|éléments envoyés|brouillons|drafts|spam|junk|courrier indésirable)$/i.test(l))) continue;
    const body = bodyOf(it);
    const domain = senderDomain(it.mail.fromAddress || '') || '';
    if (!claude) {
      const said = unquoted(subject);
      if (!(SPEND.test(said) || (payerOf(domain) && PAID_TO.test(subject))) || NOT_SPEND.test(said) || PROMO_HOST.test(it.mail.fromAddress || '') || isPromo(it)) continue;
      if (STATUS.test(said) && !BILL.test(said)) continue;
      if (CANCEL.test(said)) { cancels.push({ order: orderOf(subject + '\n' + body), domain, date: localDay(it.mtime) }); continue; }
    }
    const read = Object.prototype.hasOwnProperty.call(amounts, it.id) ? amounts[it.id] : null;
    const guess = claude?.amount || read ? null : mailAmount(subject + '\n' + body);
    const amount = claude?.amount || read || guess.amount;
    const pdf = (it.mail.att || []).find((a) => /\.pdf$/i.test(a.name) || /pdf/i.test(a.type));
    const image = (it.mail.att || []).find((a) => /^image\/(png|jpe?g|webp)$/i.test(a.type) && a.size > 20000 && a.size < 8 * 1048576);
    if (!amount && !pdf) continue; // ni montant ni papier : un avis, pas une dépense
    if (guess && guess.amount && !guess.sure && !pdf && !RECEIPT.test(subject)) continue; // un chiffre dans un mail qui n'est pas un reçu
    const single = {
      mails: [it.id], marks: [it.id], first: it.id, amount: amount || null, unsure: Boolean(guess && guess.amount && !guess.sure), date: claude?.date || localDay(it.mtime), domain,
      merchant: claude?.merchant || (payerOf(domain) && PAID_TO.exec(subject)?.[1]) || merchantOf(it), what: claude?.what || null, claudeCategory: claude?.category || null,
      order: claude?.order || orderOf(subject + '\n' + body), orders: ordersOf(subject + '\n' + body), paid: claude?.paid || paidWith(body, domain),
      subject, needsRead: !amount && Boolean(pdf) && read == null, pdf: pdf ? { mail: it.id, name: pdf.name } : null,
      image: image ? { mail: it.id, name: image.name } : null, messageId: it.mail.messageId || null, mtime: it.mtime,
      payer: Boolean(payerOf(domain)),
    };
    const parts = claude || read ? null : splitOrders(body);
    if (!parts) { singles.push(single); continue; }
    // une carte par commande du mail ; chacune a sa marque : en traiter une laisse les autres
    for (const x of parts) singles.push({ ...single, mails: [it.id], marks: [`${it.id}#${x.order}`], amount: x.amount, unsure: false, needsRead: false, order: x.order, orders: [x.order] });
  }
  singles.sort((a, b) => a.mtime - b.mtime);
  const groups = [];
  const near = (g, s) => g.amount && s.amount && Math.abs(g.amount - s.amount) < 0.005 && dayDiff(g.date, s.date) <= NEAR_DAYS;
  // deux numéros sans rien en commun chez le même marchand : deux achats, même au même prix (un aller, un retour)
  const apart = (x, s) => x.domain === s.domain && x.orders.length && s.orders.length && !s.orders.some((o) => x.orders.includes(o));
  for (const s of singles) {
    // le même achat : même commande, ou même montant à 3 jours près (chez le marchand ou son guichet de paiement), ou
    // un mail sans montant du même marchand le même jour (« paiement accepté », la facture en PDF) sauf autre commande
    const g = groups.find((x) => (s.order && x.order === s.order && x.domain === s.domain)
      || (near(x, s) && !apart(x, s) && (x.domain === s.domain || x.payer || s.payer))
      || (x.domain === s.domain && (!x.amount || !s.amount) && dayDiff(x.date, s.date) <= 1 && !(x.order && s.order && x.order !== s.order)));
    if (!g) { groups.push({ ...s }); continue; }
    g.mails.push(...s.mails);
    g.marks.push(...s.marks);
    g.orders = [...new Set([...g.orders, ...s.orders])];
    // le marchand plutôt que l'intermédiaire ; la facture (un montant) plutôt que l'avis d'expédition
    if (g.payer && !s.payer) Object.assign(g, { merchant: s.merchant, domain: s.domain, subject: s.subject, first: s.first, payer: false, what: g.what || s.what, claudeCategory: g.claudeCategory || s.claudeCategory });
    if (s.amount && (!g.amount || (g.unsure && !s.unsure))) { g.amount = s.amount; g.unsure = s.unsure; g.needsRead = false; }
    g.order = g.order || s.order;
    g.paid = g.paid || s.paid;
    g.what = g.what || s.what;
    g.claudeCategory = g.claudeCategory || s.claudeCategory;
    g.pdf = g.pdf || s.pdf;
    g.image = g.image || s.image;
    if (g.amount) g.needsRead = false;
  }
  for (const g of groups) {
    g.cancelled = cancels.some((c) => c.order && c.order === g.order && c.domain === g.domain);
    g.key = g.order ? `order:${g.domain}:${g.order}` : `mail:${g.messageId || g.first}`;
    g.ref = refOf(g.key);
    delete g.mtime;
    delete g.orders;
  }
  return groups;
}

// ---------- 3 : ce qui est déjà dans Mes Dépenses ----------
// remote : les dépenses de Mes Dépenses (GET /api/expenses) → { sent: ref trouvée, maybe: [même montant à ±10 jours] }
function matchRemote(card, remote) {
  const list = Array.isArray(remote) ? remote : [];
  const sent = list.find((e) => String(e.note || '').includes(REF(card.ref)));
  if (sent) return { sent, maybe: [] };
  if (!card.amount) return { sent: null, maybe: [] };
  const maybe = list.filter((e) => Math.abs(Number(e.amount) - card.amount) < 0.005 && e.date && dayDiff(e.date, card.date) <= MATCH_DAYS)
    .sort((a, b) => dayDiff(a.date, card.date) - dayDiff(b.date, card.date)).slice(0, 3)
    .map((e) => ({ id: e.id, desc: e.desc, amount: e.amount, date: e.date, category: e.category }));
  return { sent: null, maybe };
}

// la note proposée : la commande, le moyen de paiement, d'où ça vient ; la référence est ajoutée à l'envoi
function noteOf(card) {
  const d = card.date.split('-').reverse().join('/');
  return [
    card.what && card.desc !== card.what ? card.what : null,
    card.order ? `Commande ${card.order}` : null,
    card.paid ? `Payé par ${card.paid}` : null,
    `Mail de ${card.merchant} du ${d}`,
  ].filter(Boolean).join(' · ');
}
// la note envoyée : ce que l'utilisateur a laissé, coupé pour que la référence tienne toujours
function noteWithRef(note, ref) {
  const tail = REF(ref);
  const head = String(note || '').replace(/\s*·?\s*réf\. cortex [0-9a-f]{8}\s*$/i, '').trim();
  const room = MAX_NOTE - tail.length - 3;
  return (head ? (head.length > room ? head.slice(0, room - 1).trimEnd() + '…' : head) + ' · ' : '') + tail;
}
const descOf = (card) => String(card.what ? `${card.merchant} : ${card.what}` : card.merchant).slice(0, MAX_DESC);

class Spending {
  // client : lib/mes-depenses.js ; found() : les dépenses trouvées par Claude ; own() : les adresses de l'utilisateur ;
  // attachmentText(id, name) / attachmentBytes(id, name) : une pièce jointe lue dans la boîte, au clic
  constructor(vault, { dir, client, found = () => [], own = () => new Set(), attachmentText = null, attachmentBytes = null, now = Date.now } = {}) {
    Object.assign(this, { vault, dir, client, found, own, attachmentText, attachmentBytes, now });
    this.file = dir ? path.join(dir, 'spending.json') : null;
    this.state = { mails: {}, amounts: {} };
    try { if (this.file) this.state = { mails: {}, amounts: {}, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch { /* première fois */ }
    this.busy = new Set(); // une carte en cours d'envoi : jamais deux fois (double clic, deux pages)
    this.cache = null;
  }
  _save() {
    if (!this.file) return;
    secrets.privateDir(this.dir);
    secrets.writePrivate(this.file, JSON.stringify(this.state));
  }
  _done(card) { return card.marks.some((id) => this.state.mails[id]); }
  _mark(card, status, extra = {}) {
    const at = this.now();
    for (const id of card.marks) this.state.mails[id] = { status, ref: card.ref, at, ...extra };
    this._save();
  }

  _cards() {
    return findSpending({ items: this.vault.items.values(), found: this.found(), own: this.own(), amounts: this.state.amounts });
  }
  _find(key) {
    const card = this._cards().find((c) => c.key === key);
    if (!card) throw Object.assign(new Error('Cette dépense a changé : recharge la liste.'), { status: 404 });
    return card;
  }

  // Mes Dépenses, relu au plus toutes les 2 minutes (fresh : tout de suite)
  async _remote(fresh = false) {
    if (!fresh && this.cache && this.now() - this.cache.at < 2 * 60e3) return this.cache;
    const [expenses, categories, events] = await Promise.all([
      this.client.call('GET', '/api/expenses'), this.client.call('GET', '/api/categories'), this.client.call('GET', '/api/events').catch(() => []),
    ]);
    this.cache = { at: this.now(), expenses: Array.isArray(expenses) ? expenses : [], categories: Array.isArray(categories) ? categories : [], events: Array.isArray(events) ? events : [] };
    return this.cache;
  }

  // la liste de l'accueil et du téléphone
  async list({ fresh = false, all = false } = {}) {
    const account = this.client.status();
    if (!account.connected) return { account, cards: [], likely: [] };
    let remote;
    try { remote = await this._remote(fresh); } catch (e) { return { account: this.client.status(), error: e.message, cards: [], likely: [] }; }
    const cards = [];
    const likely = [];
    let repaired = false;
    let older = 0;
    const recent = localDay(this.now() - RECENT_DAYS * DAY);
    for (const c of this._cards()) {
      if (this._done(c) || c.cancelled) continue;
      if (!all && c.date < recent) { older++; continue; } // toute la boîte est relue, les deux derniers mois sont montrés
      const m = matchRemote(c, remote.expenses);
      if (m.sent) { this._mark(c, 'sent', { remoteId: m.sent.id }); repaired = true; continue; } // envoyée par un autre Cortex
      const card = {
        key: c.key, ref: c.ref, mails: c.mails, amount: c.amount, date: c.date, merchant: c.merchant, desc: descOf(c),
        note: noteOf(c), category: guessCategory({ claude: c.claudeCategory, text: `${c.domain} ${c.merchant} ${c.subject} ${c.what || ''}` }, remote.categories),
        order: c.order, paid: c.paid, subject: c.subject, unsure: c.unsure, needsRead: c.needsRead, pdf: c.pdf, image: c.image, maybe: m.maybe,
      };
      (m.maybe.length ? likely : cards).push(card);
    }
    if (repaired) this.cache = null;
    const byDate = (a, b) => b.date.localeCompare(a.date);
    // le budget du mois de chaque carte : ce qui est déjà dépensé dans chaque catégorie (ma part si partagée)
    const months = new Set([...cards, ...likely].map((c) => c.date.slice(0, 7)));
    const spent = {};
    for (const e of remote.expenses) {
      const mo = String(e.date || '').slice(0, 7);
      if (!months.has(mo)) continue;
      spent[mo] = spent[mo] || {};
      spent[mo][e.category] = Math.round(((spent[mo][e.category] || 0) + Number(e.myShare ?? e.amount ?? 0)) * 100) / 100;
    }
    return {
      account: this.client.status(), cards: cards.sort(byDate), likely: likely.sort(byDate), older, spent,
      categories: remote.categories.map((c) => ({ name: c.name, icon: c.icon || '', budget: c.budget ?? null })),
      events: remote.events.map((e) => ({ id: e.id, name: e.name, icon: e.icon || '' })),
      canRead: Boolean(this.attachmentText), canPhoto: Boolean(this.attachmentBytes),
    };
  }

  // « Ajouter à Mes Dépenses » : ce que la carte dit, revérifié ici, après un dernier regard dans Mes Dépenses
  async send(key, fields = {}) {
    if (this.busy.has(key)) throw Object.assign(new Error('Cette dépense est déjà en cours d\'envoi.'), { status: 409 });
    this.busy.add(key);
    try {
      const card = this._find(key);
      if (this._done(card)) throw Object.assign(new Error('Cette dépense est déjà traitée.'), { status: 409 });
      const remote = await this._remote(true);
      const m = matchRemote(card, remote.expenses);
      if (m.sent) { this._mark(card, 'sent', { remoteId: m.sent.id }); throw Object.assign(new Error('Elle est déjà dans Mes Dépenses (envoyée depuis un autre Cortex).'), { status: 409 }); }
      if (m.maybe.length && !fields.anyway) throw Object.assign(new Error('Une dépense de même montant est déjà dans Mes Dépenses : choisis « C\'est la même » ou « Ajouter quand même ».'), { status: 409, maybe: m.maybe });
      const body = cleanExpense(fields, remote);
      body.note = noteWithRef(body.note, card.ref);
      const created = await this.client.call('POST', '/api/expenses', body);
      this._mark(card, 'sent', { remoteId: created?.id || null });
      this.cache = null;
      let photo = null;
      if (fields.photo && created?.id) photo = await this._photo(card, created.id).catch((e) => e.message);
      return { ok: true, expense: created, photo };
    } finally { this.busy.delete(key); }
  }

  // la photo du reçu : une image jointe au mail, réencodée sans ses métadonnées (comme les photos du téléphone)
  async _photo(card, expenseId) {
    if (!card.image || !this.attachmentBytes) throw new Error('Pas de photo de reçu dans ce mail.');
    const buf = await this.attachmentBytes(card.image.mail, card.image.name);
    const sharp = require('sharp');
    let out;
    try {
      out = await sharp(buf, { failOn: 'error', limitInputPixels: 40e6 }).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    } catch { throw new Error('La pièce jointe n\'est pas une image lisible.'); }
    if (out.length > 1.05 * 1048576) out = await sharp(out).resize({ width: 1000, height: 1000, fit: 'inside' }).jpeg({ quality: 70 }).toBuffer();
    await this.client.call('PUT', '/api/photo', { id: expenseId, data: 'data:image/jpeg;base64,' + out.toString('base64') });
    return 'ok';
  }

  ignore(keys) {
    const cards = this._cards();
    let n = 0;
    for (const key of [].concat(keys || [])) {
      const card = cards.find((c) => c.key === key);
      if (card && !this._done(card)) { this._mark(card, 'ignored'); n++; }
    }
    return { ignored: n };
  }
  // « C'est la même » : la dépense est déjà dans Mes Dépenses, rien n'est envoyé
  same(key, remoteId) { const card = this._find(key); this._mark(card, 'same', { remoteId: String(remoteId || '').slice(0, 64) || null }); return { ok: true }; }
  // « Remettre » : une carte ignorée revient (jamais une envoyée)
  undoIgnore(key) {
    const card = this._find(key);
    for (const id of card.marks) if (this.state.mails[id]?.status === 'ignored') delete this.state.mails[id];
    this._save();
    return { ok: true };
  }

  // le montant qui n'est que dans le PDF joint, lu dans la boîte au clic (gardé : le montant seulement)
  async readAmount(key) {
    const card = this._find(key);
    if (!card.pdf || !this.attachmentText) throw new Error('Pas de facture PDF à lire dans ce mail.');
    const v = amountOf(await this.attachmentText(card.pdf.mail, card.pdf.name));
    this.state.amounts[card.pdf.mail] = v;
    this._save();
    return { amount: v };
  }

  // « Relire tous mes mails » : les montants des PDF et Mes Dépenses relus ; ce qui a été ignoré reste ignoré
  rescan() { this.cache = null; return { ok: true }; }
}

// une dépense telle que Mes Dépenses l'accepte (api/expenses.js) : vérifiée ici, l'API revérifie
function cleanExpense(f, remote) {
  const fail = (msg) => Object.assign(new Error(msg), { status: 400 });
  const amount = Math.round(Number(String(f.amount ?? '').replace(',', '.')) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e6) throw fail('Montant invalide.');
  const date = String(f.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw fail('Date invalide.');
  const desc = String(f.desc || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_DESC);
  if (!desc) throw fail('Donne un nom à la dépense.');
  const category = String(f.category || '').trim();
  if (!remote.categories.some((c) => c.name === category)) throw fail('Catégorie inconnue dans Mes Dépenses.');
  const out = { desc, note: String(f.note || '').replace(/[\r\n\t]+/g, ' ').trim(), amount, category, date };
  if (f.shared) {
    const share = Math.round(Number(String(f.myShare ?? '').replace(',', '.')) * 100) / 100;
    if (!Number.isFinite(share) || share < 0 || share > amount) throw fail('Ta part doit être entre 0 et le montant.');
    out.myShare = share;
    out.sharedWith = String(f.sharedWith || '').trim().slice(0, 60);
  }
  if (f.eventId) {
    if (!remote.events.some((e) => e.id === f.eventId)) throw fail('Événement inconnu dans Mes Dépenses.');
    out.eventId = String(f.eventId);
  }
  return out;
}

module.exports = { Spending, findSpending, mailAmount, matchRemote, guessCategory, paidWith, orderOf, merchantOf, noteOf, noteWithRef, cleanExpense, refOf, REF };
