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
//    Cortex, un envoi coupé).
// 4. Une dépense saisie à la main ou venue du relevé bancaire n'a pas cette référence : `compare` cherche ce qui
//    ressemble, à l'affichage puis juste avant l'envoi, avec ce qui part vraiment (montant, date et part de la carte
//    telle que l'utilisateur l'a laissée, et le montant du mail). Dans le doute la carte demande, et dit pourquoi :
//    - même montant à ±10 jours, quel que soit le nom (la règle de l'import bancaire de l'appli) ;
//    - même montant et même marchand à ±21 jours : une commande débitée à l'expédition ; pas plus, pour que
//      l'abonnement du mois d'avant (28 jours au moins) ne compte pas ;
//    - à ±10 jours, la part de l'utilisateur : `myShare`, ou chez le même marchand le montant divisé par 2 à 5 (les
//      boutons de la carte) ;
//    - à ±10 jours chez le même marchand, un montant proche : 5 % au plus, ou l'arrondi à l'euro ;
//    - un mail sans montant : le même marchand à ±3 jours (le montant tapé est comparé à l'envoi).
//    Une dépense de Mes Dépenses n'explique qu'un achat : deux trajets au même prix dont un seul est saisi donnent
//    une carte à part (la date la plus proche) et une nouvelle, qui le dit (`taken`) ; de même une dépense déjà
//    reconnue pour un autre achat du même marchand. « Ajouter quand même » ne vaut que pour les dépenses montrées
//    (leurs ids), retenues (`refused`) : elles ne sont plus proposées pour cet achat. Une liste de Mes Dépenses
//    illisible n'est jamais une liste vide : rien n'est envoyé.
// 5. « Ajouter une dépense » (`add`, sans mail) : la page donne un id à chaque saisie, dont vient sa référence,
//    « réf. cortex m<ref> » (m : tapée à la main). Elle est écrite dans `spending.json` avant l'envoi, et relue dans
//    Mes Dépenses avant tout nouvel essai : une réponse perdue ne fait jamais deux dépenses ; si l'appli n'a pas
//    confirmé, rien ne repart avant HOLD_MS, le temps qu'un envoi en route arrive. Même `compare` que les cartes. Un
//    mail du même achat (même montant, même marchand, à NEAR_DAYS près) ne redevient pas une carte (`typed`).
//    La photo du ticket part après (`attach`) : refusée, la dépense est déjà ajoutée.
//    Une autre source que la page (une saisie importée) peut appeler `add` avec un id stable par dépense.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { amountOf } = require('./expenses');
const { isPromo, senderDomain } = require('./deduce');
const { clean: cleanPhoto } = require('./capture-photo');
const secrets = require('./secrets');
const { readAmount: readTyped } = require('../public/spend-parse.js');
const { wordsOf, compact } = require('./spend-words');
const { pickCategory, shopsOf, proofOf, isIncome } = require('./spend-sense');

const DAY = 864e5;
const NEAR_DAYS = 3; // deux mails d'une même dépense
const RECENT_DAYS = 60; // les cartes montrées d'office ; les plus anciennes au clic
const IGNORED_DAYS = 30; // une dépense ignorée se remet pendant un mois
const MAX_IGNORED = 20;
const UNSURE = 'Mes Dépenses n\'a pas confirmé : la dépense est peut-être partie. Réessaie dans une minute, Cortex regardera d\'abord si elle y est.';
const MATCH_DAYS = 10; // même montant (la règle de l'import bancaire de l'appli), ta part, montant proche
const MATCH_NAME_DAYS = 21; // même montant chez le même marchand : débité à l'expédition, pas l'abonnement du mois d'avant
const MATCH_BLIND_DAYS = 3; // même marchand, mail sans montant
const CLOSE = 0.05; // un montant « proche » : 5 %
const MAX_SHOWN = 5; // dépenses montrées sur une carte ; les suivantes sont redemandées à l'envoi
const MAX_NOTE = 280;
const MAX_DESC = 60;
const HOLD_MS = 60e3; // un envoi sans réponse peut encore arriver : pas de nouvel envoi avant
const TRIED_MS = 10 * 60e3; // un envoi sans réponse, retrouvé après : encore celui de ce clic
const KEEP_MS = 90 * DAY; // les saisies à la main retenues ici ; après, leur référence dans l'appli suffit
const ENTRY = /^[A-Za-z0-9_-]{16,64}$/; // l'id d'une saisie, choisi par la page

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
// un écran compare des centaines de milliers de dates, toujours les mêmes : chacune n'est lue qu'une fois
const noons = new Map();
function noonOf(day) {
  let t = noons.get(day);
  if (t === undefined) {
    if (noons.size > 20000) noons.clear();
    noons.set(day, t = Date.parse(day + 'T12:00:00Z'));
  }
  return t;
}
const dayDiff = (a, b) => Math.abs(noonOf(a) - noonOf(b)) / DAY;
const refOf = (key) => crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 8);
const REF = (ref) => `réf. cortex ${ref}`;
// payée par un ami (Tricount) : l'import bancaire de Mes Dépenses cherche ces mots exacts pour ne pas la rapprocher d'un débit
const NO_DEBIT = 'sans débit bancaire';
const withoutNoDebit = (note) => String(note || '').replace(/\s*·?\s*sans débit bancaire/gi, '').replace(/^\s*·\s*/, '').trim();
const typedRef = (id) => 'm' + refOf('manual:' + id); // une dépense tapée dans Cortex, sans mail

// le marchand tel qu'on le dit : le nom affiché (« Amazon.fr » → « Amazon »), sinon le nom du domaine
function merchantOf(it) {
  const domain = senderDomain(it.mail.fromAddress || '') || '';
  let n = String(it.mail.from || '').replace(/<[^>]*>/, '').replace(/"/g, '').trim();
  if (!n || /@/.test(n)) n = domain.split('.').slice(-2, -1)[0] || domain;
  n = n.replace(/\b(no-?reply|ne-?pas-?r[ée]pondre|notifications?|service client|info|contact)\b/gi, '').replace(/\.(fr|com|de|eu|net)\b/gi, '').replace(/[\s|·:,-]+$/g, '').replace(/^[\s|·:,-]+/g, '').trim();
  return (n || domain || 'Marchand').slice(0, 40).replace(/^./, (c) => c.toUpperCase());
}

// ce que dit le texte d'un mail, lu une fois : la boîte entière est revue à chaque affichage. Jamais ce que Claude ou un PDF
// en ont dit, ni ses libellés ; relu si le mail a changé
const texts = new WeakMap();
function textOf(it) {
  const subject = it.mail.subject || '';
  const from = it.mail.fromAddress || '';
  let t = texts.get(it);
  if (t && t.content === it.content && t.subject === subject && t.from === from && t.shown === it.mail.from) return t;
  const once = (read) => { let v; let done = false; return () => { if (!done) { v = read(); done = true; } return v; }; };
  const said = once(() => unquoted(subject));
  const domain = senderDomain(from) || '';
  const body = once(() => bodyOf(it));
  const all = () => `${subject}\n${body()}`;
  t = {
    content: it.content, subject, from, shown: it.mail.from, domain,
    // un achat, ou un avis à laisser
    buys: once(() => (SPEND.test(said()) || (payerOf(domain) && PAID_TO.test(subject))) && !NOT_SPEND.test(said()) && !PROMO_HOST.test(from) && !isPromo(it) && !(STATUS.test(said()) && !BILL.test(said()))),
    cancels: once(() => CANCEL.test(said())),
    orders: once(() => ordersOf(all())), amount: once(() => mailAmount(all())), paid: once(() => paidWith(body(), domain)), parts: once(() => splitOrders(body())), merchant: once(() => merchantOf(it)),
  };
  texts.set(it, t);
  return t;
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
    const text = textOf(it);
    const { domain } = text;
    if (!claude) {
      if (!text.buys()) continue;
      if (text.cancels()) { cancels.push({ order: text.orders()[0] || null, domain, date: localDay(it.mtime) }); continue; }
    }
    const read = Object.prototype.hasOwnProperty.call(amounts, it.id) ? amounts[it.id] : null;
    const guess = claude?.amount || read ? null : text.amount();
    const amount = claude?.amount || read || guess.amount;
    const pdf = (it.mail.att || []).find((a) => /\.pdf$/i.test(a.name) || /pdf/i.test(a.type));
    const image = (it.mail.att || []).find((a) => /^image\/(png|jpe?g|webp)$/i.test(a.type) && a.size > 20000 && a.size < 8 * 1048576);
    if (!amount && !pdf) continue; // ni montant ni papier : un avis, pas une dépense
    if (guess && guess.amount && !guess.sure && !pdf && !RECEIPT.test(subject)) continue; // un chiffre dans un mail qui n'est pas un reçu
    const single = {
      mails: [it.id], marks: [it.id], first: it.id, amount: amount || null, unsure: Boolean(guess && guess.amount && !guess.sure), date: claude?.date || localDay(it.mtime), domain,
      merchant: claude?.merchant || (payerOf(domain) && PAID_TO.exec(subject)?.[1]) || text.merchant(), what: claude?.what || null, claudeCategory: claude?.category || null,
      order: claude?.order || text.orders()[0] || null, orders: text.orders(), paid: claude?.paid || text.paid(),
      subject, needsRead: !amount && Boolean(pdf) && read == null, pdf: pdf ? { mail: it.id, name: pdf.name } : null,
      image: image ? { mail: it.id, name: image.name } : null, messageId: it.mail.messageId || null, mtime: it.mtime,
      payer: Boolean(payerOf(domain)),
    };
    const parts = claude || read ? null : text.parts();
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
    // réunis par leur montant ou leur jour, chez le même marchand : peut-être deux achats (lib/spend-settle.js)
    if (!(s.order && g.order === s.order) && Boolean(g.payer) === Boolean(s.payer)) g.loose = true;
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

// ---------- 3 et 4 : ce qui est déjà dans Mes Dépenses ----------
const euros = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const equal = (a, b) => a != null && b != null && Math.abs(a - b) < 0.005;

// la liste de GET /api/expenses, prête à comparer ; autre chose qu'une liste de dépenses est une erreur, jamais « rien »
function readExpenses(list) {
  if (!Array.isArray(list) || list.some((e) => !e || typeof e !== 'object' || !e.id || euros(e.amount) == null || !/^\d{4}-\d{2}-\d{2}/.test(String(e.date)))) {
    throw Object.assign(new Error('Mes Dépenses n\'a pas rendu la liste de tes dépenses : rien n\'est proposé ni envoyé tant que Cortex ne peut pas vérifier les doublons.'), { status: 502 });
  }
  return list;
}
const readSide = (e) => {
  const text = `${e.desc || ''} ${String(e.note || '').replace(/réf\. cortex m?[0-9a-f]{8}|sans débit bancaire/gi, '')}`;
  return { e, id: String(e.id), amount: euros(e.amount), mine: euros(e.myShare), date: String(e.date).slice(0, 10), words: wordsOf(text), glued: compact(text), ref: /réf\. cortex (m?[0-9a-f]{8})/i.exec(e.note || '')?.[1] || null };
};
// chaque dépense n'est lue qu'une fois : elle est comparée à chaque carte ; relue si elle a changé
const sides = new WeakMap();
function sideOf(e) {
  let s = sides.get(e);
  const as = [e.id, e.desc, e.note, e.amount, e.myShare, e.date];
  if (!s || as.some((v, i) => v !== s.as[i])) sides.set(e, s = { as, side: readSide(e) });
  return s.side;
}
// ce qu'une carte dit : ses montants (celui qui part, celui du mail), sa part, sa date, son marchand
function factsOf(card, sent = null) {
  const totals = sent ? [sent.amount, card.unsure ? null : card.amount] : [card.amount];
  const shop = `${card.merchant || ''} ${String(card.domain || '').split('.').slice(0, -1).join(' ')}`;
  return { totals: totals.filter((v) => v != null), share: sent?.myShare || null, date: sent?.date || card.date, words: wordsOf(shop), glued: compact(shop) };
}
const sameShop = (x, r) => x.words.some((w) => r.words.includes(w) || (w.length >= 5 && r.glued.includes(w))) || r.words.some((w) => w.length >= 5 && x.glued.includes(w));

const PRICE_ONLY = { 'même montant': 'seul le prix est pareil', 'ta part': 'seul le montant de ta part est pareil' };
// une dépense de Mes Dépenses ressemble-t-elle à cet achat ? { score, named, days, why } ou null (seuils : en tête de fichier)
function resemble(x, r) {
  const days = Math.round(dayDiff(x.date, r.date));
  if (!(days <= MATCH_NAME_DAYS)) return null;
  const same = x.totals.some((v) => equal(v, r.amount));
  if (!same && days > MATCH_DAYS) return null;
  const named = sameShop(x, r);
  // ni un mot commun ni le même jour : seul le prix est pareil, et la carte le dit au lieu de pousser « Oui, la même »
  const priceOnly = !named && days > 0;
  const hit = (score, what) => ({ score, named, days, priceOnly, why: [priceOnly ? PRICE_ONLY[what] || what : what, named ? 'même marchand' : null, days ? `${days} jour${days > 1 ? 's' : ''} d'écart` : 'même jour'].filter(Boolean) });
  if (same) return days <= MATCH_DAYS || named ? hit(named ? 5 : 4, 'même montant') : null;
  if (equal(x.share, r.amount) || equal(x.share, r.mine) || x.totals.some((v) => equal(v, r.mine))) return hit(3, 'ta part');
  if (!named) return null;
  if (x.totals.some((v) => [2, 3, 4, 5].some((n) => Math.abs(v / n - r.amount) < 0.011))) return hit(3, 'ta part');
  if (x.totals.some((v) => Math.abs(v - r.amount) <= v * CLOSE || (Number.isInteger(r.amount) && Math.abs(v - r.amount) < 1))) return hit(2, 'montant proche');
  return !x.totals.length && days <= MATCH_BLIND_DAYS ? hit(1, null) : null;
}

// cards : tous les achats de la boîte ; state : spending.json ; sent : { key, amount, date, myShare }, la carte qui part
// → { sent: Map(clé → la dépense qui porte sa référence), of: Map(clé → { maybe, taken, typed }) }
// typed : la dépense tapée dans Cortex pour ce même achat, sans doute possible
function compare(cards, expenses, state = {}, sent = null) {
  const remote = expenses.map(sideOf);
  const byRef = new Map(cards.map((c) => [c.ref, c]));
  const entry = (c) => c.marks.map((id) => state.mails?.[id]).find(Boolean);
  // à quel achat une dépense appartient déjà : envoyée par Cortex (sa référence) ou « C'est la même »
  const owner = new Map();
  for (const c of cards) { const id = entry(c)?.remoteId; if (id) owner.set(String(id), c); }
  const found = new Map();
  for (const r of remote) if (r.ref && byRef.has(r.ref)) { owner.set(r.id, byRef.get(r.ref)); found.set(byRef.get(r.ref).key, r.e); }
  const pairs = [];
  const of = new Map();
  for (const c of cards) {
    if (c.cancelled || entry(c) || found.has(c.key)) continue;
    of.set(c.key, { maybe: [], taken: null, typed: null });
    const x = factsOf(c, sent && sent.key === c.key ? sent : null);
    const no = new Set(c.marks.flatMap((id) => state.refused?.[id] || []));
    for (const r of remote) {
      if (no.has(r.id) || owner.get(r.id)?.domain === c.domain) continue;
      const m = resemble(x, r);
      if (m) pairs.push({ c, r, ...m });
    }
  }
  pairs.sort((a, b) => b.score - a.score || a.days - b.days);
  // une dépense n'explique qu'un achat : le plus ressemblant la prend
  const taker = new Map();
  const served = new Set();
  for (const p of pairs) if (!taker.has(p.r.id) && !served.has(p.c.key)) { taker.set(p.r.id, p); served.add(p.c.key); }
  // un achat resté sans rien alors que son voisin, aussi ressemblant ailleurs, pouvait lui laisser sa dépense
  const byCard = new Map();
  for (const p of pairs) byCard.set(p.c.key, [...(byCard.get(p.c.key) || []), p]);
  const take = (key, tried, score = null) => {
    for (const p of byCard.get(key)) {
      if (tried.has(p.r.id) || (score != null && p.score !== score)) continue;
      tried.add(p.r.id);
      const t = taker.get(p.r.id);
      if (!t || take(t.c.key, tried, t.score)) { taker.set(p.r.id, p); return true; }
    }
    return false;
  };
  for (const key of byCard.keys()) if (!served.has(key)) take(key, new Set());
  for (const p of pairs) {
    const t = taker.get(p.r.id);
    const shown = { id: p.r.id, desc: p.r.e.desc, amount: p.r.amount, date: p.r.date, category: p.r.e.category, myShare: p.r.mine, why: p.why, ...(p.priceOnly ? { priceOnly: true } : {}) };
    const o = of.get(p.c.key);
    // prise par un autre achat du même marchand, ou d'un marchand que cette dépense nomme (celui-ci, non)
    if (t && t.c !== p.c && (t.c.domain === p.c.domain || (t.named && !p.named))) o.taken = o.taken || shown;
    else o.maybe.push(shown);
    if (t === p && p.score === 5 && p.days <= NEAR_DAYS && p.r.ref?.startsWith('m') && !p.c.unsure && !isIncome(p.r.e.category)) o.typed = shown;
  }
  return { sent: found, of };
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
// noDebit : la mention est gardée entière avec la référence, quoi que dise la note
function noteWithRef(note, ref, { noDebit = false } = {}) {
  const tail = (noDebit ? NO_DEBIT + ' · ' : '') + REF(ref);
  const head = (noDebit ? withoutNoDebit(note) : String(note || '')).replace(/\s*·?\s*réf\. cortex m?[0-9a-f]{8}\s*$/i, '').trim();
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
    this.state = { mails: {}, amounts: {}, refused: {}, manual: {} };
    try { if (this.file) this.state = { mails: {}, amounts: {}, refused: {}, manual: {}, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch { /* première fois */ }
    this.bank = null; // lib/bank-box.js, posé par server.js
    this.busy = new Set(); // une carte en cours d'envoi : jamais deux fois (double clic, deux pages)
    this.reads = 0; // lectures de Mes Dépenses commencées
    this.cache = null;
    this.turn = Promise.resolve();
  }
  // un envoi à la fois : le contrôle des doublons du second voit la dépense du premier
  _alone(run) {
    const mine = this.turn.then(run);
    this.turn = mine.catch(() => {});
    return mine;
  }
  /** Plusieurs cartes d'un geste : le fichier n'est écrit qu'une fois, à la fin. run : sans attente */
  together(run) {
    if (this.holding) return run();
    this.holding = { save: false };
    try { return run(); } finally { const { save } = this.holding; this.holding = null; if (save) this._save(); }
  }
  _save() {
    if (this.holding) { this.holding.save = true; return; }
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

  // « Ajouter quand même » : ces dépenses ne sont pas cet achat ; elles ne lui sont plus proposées, même si l'envoi échoue
  _refuse(card, ids) {
    for (const id of card.marks) this.state.refused[id] = [...new Set([...(this.state.refused[id] || []), ...ids])];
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

  // Ce que Mes Dépenses a dit en dernier. Vidé (un envoi, une annulation), ou remplacé : une lecture commencée avant, qui finit
  // après, ne compte plus. Sinon l'écran montrait l'état d'avant pendant deux minutes
  get cache() { return this.kept; }
  set cache(v) { this.kept = v; this.since = this.reads; }
  // Mes Dépenses, relu au plus toutes les 2 minutes (fresh : tout de suite ; 'expenses' : les dépenses tout de suite, les
  // catégories et les événements seulement s'ils ont plus de 2 minutes, pour les envois qui se suivent)
  async _remote(fresh = false) {
    const recent = (x) => x && this.now() - x.at < 2 * 60e3;
    if (!fresh && recent(this.cache)) return this.cache;
    const known = fresh === 'expenses' && recent(this.choices) ? this.choices : null;
    const n = ++this.reads;
    const [expenses, categories, events] = await Promise.all([
      this.client.call('GET', '/api/expenses'), known ? known.categories : this.client.call('GET', '/api/categories'), known ? known.events : this.client.call('GET', '/api/events').catch(() => []),
    ]);
    const picks = known || { at: this.now(), categories: Array.isArray(categories) ? categories : [], events: Array.isArray(events) ? events : [] };
    const read = { ...picks, at: this.now(), expenses: readExpenses(expenses) };
    if (n > this.since) { this.choices = picks; this.kept = read; this.since = n; }
    return read;
  }

  // la liste de l'accueil et du téléphone
  async list({ fresh = false, all = false } = {}) {
    const account = this.client.status();
    if (!account.connected) return { account, cards: [], likely: [] };
    let remote;
    try { remote = await this._remote(fresh); } catch (e) { return { account: this.client.status(), error: e.message, cards: [], likely: [] }; }
    const cards = [];
    const likely = [];
    const ignored = [];
    let repaired = false;
    let older = 0;
    const recent = localDay(this.now() - RECENT_DAYS * DAY);
    const every = this._cards();
    const near = compare(every, remote.expenses, this.state);
    // la banque reliée fait foi : un achat attend son opération (lib/bank-box.js) ; null, rien ne change
    const bank = this.bank ? await this.bank.mails(every) : null;
    const shops = shopsOf(await this.bank?.shops?.() || [], every.map((c) => ({ name: c.merchant, amount: c.amount, date: c.date })));
    const typed = [];
    const waiting = [];
    const offBank = []; // vus dans les mails, jamais débités sur une période que la banque a lue : montrés à part, hors de la file
    for (const c of every) {
      if (this._done(c) || c.cancelled) {
        const m = c.marks.map((id) => this.state.mails[id]).find(Boolean);
        if (m?.status === 'ignored' && this.now() - m.at < IGNORED_DAYS * DAY) ignored.push({ key: c.key, merchant: c.merchant, amount: c.amount, date: c.date, at: m.at });
        continue;
      }
      const hand = near.of.get(c.key)?.typed; // déjà tapée à la main dans Cortex, ou venue de Tricount : dit dans `typed`, et ça s'annule (notSame)
      if (hand) { if (c.date >= recent) typed.push({ key: c.key, merchant: c.merchant, amount: c.amount, date: c.date, to: { id: hand.id, desc: hand.desc, date: hand.date } }); continue; }
      const held = bank?.get(c.key);
      if (held === 'taken' || held === 'asked') continue; // la carte de l'opération le porte
      if (held === 'wait') { if (!near.sent.has(c.key)) waiting.push({ key: c.key, mail: c.first, merchant: c.merchant, amount: c.amount, date: c.date }); continue; }
      if (held === 'late' && !near.sent.has(c.key)) { offBank.push({ key: c.key, mail: c.first, merchant: c.merchant, amount: c.amount, date: c.date }); continue; }
      const old = held !== 'early' && c.date < recent;
      if (!all && old) { older++; continue; } // toute la boîte est relue, les deux derniers mois sont montrés
      const sent = near.sent.get(c.key);
      if (sent) { this._mark(c, 'sent', { remoteId: sent.id }); repaired = true; continue; } // envoyée par un autre Cortex
      const { maybe, taken } = near.of.get(c.key);
      const pick = pickCategory({ name: c.merchant, memo: c.what || '', claude: c.claudeCategory, text: `${c.domain} ${c.merchant} ${c.subject} ${c.what || ''}`, amount: c.amount }, { expenses: remote.expenses, categories: remote.categories.map((x) => x.name), shops });
      const card = {
        key: c.key, ref: c.ref, mails: c.mails, amount: c.amount, date: c.date, merchant: c.merchant, desc: descOf(c),
        note: noteOf(c), category: pick.category, guessed: pick.from === 'usual' || (pick.from === 'shop' && !pick.sure), categoryWhy: pick.why, proof: proofOf(c, remote),
        order: c.order, paid: c.paid, subject: c.subject, unsure: c.unsure, needsRead: c.needsRead, pdf: c.pdf, image: c.image, maybe: maybe.slice(0, MAX_SHOWN), taken, ...(old ? { old } : {}),
      };
      (maybe.length ? likely : cards).push(card);
    }
    if (repaired) this.cache = null;
    const byDate = (a, b) => b.date.localeCompare(a.date);
    // le budget du mois de chaque carte : ce qui est déjà dépensé dans chaque catégorie (ma part si partagée)
    const months = new Set([...cards, ...likely].map((c) => c.date.slice(0, 7)));
    return {
      account: this.client.status(), readAt: remote.at, cards: cards.sort(byDate), likely: likely.sort(byDate), ...(bank ? { waiting: waiting.sort(byDate), offBank: offBank.sort(byDate) } : {}), typed: typed.sort(byDate), older, ignored: ignored.sort((a, b) => b.at - a.at).slice(0, MAX_IGNORED), ...choices(remote, months),
      canRead: Boolean(this.attachmentText), canPhoto: Boolean(this.attachmentBytes),
    };
  }

  // la fenêtre « Ajouter une dépense » : catégories, événements, ce qui est déjà dépensé chaque mois
  async form({ fresh = false } = {}) {
    const account = this.client.status();
    if (!account.connected) return { account };
    try { return { account, ...choices(await this._remote(fresh)) }; } catch (e) { return { account: this.client.status(), error: e.message }; }
  }

  // « Ajouter à Mes Dépenses » : ce que la carte dit, revérifié ici, après un dernier regard dans Mes Dépenses
  async send(key, fields = {}) {
    if (this.busy.has(key)) throw Object.assign(new Error('Cette dépense est déjà en cours d\'envoi.'), { status: 409 });
    this.busy.add(key);
    try { return await this._alone(() => this._send(key, fields)); } finally { this.busy.delete(key); }
  }
  async _send(key, fields) {
    const card = this._find(key);
    if (this._done(card)) throw Object.assign(new Error('Cette dépense est déjà traitée.'), { status: 409, done: true });
    const remote = await this._remote('expenses');
    const body = cleanExpense(fields, remote);
    const cards = this._cards();
    const near = compare(cards, remote.expenses, this.state, { key, ...body });
    const there = near.sent.get(key);
    if (there && this.state.manual[card.ref]) { const mine = this._mine(card.ref, there, fields); this._sent(card, there); return { ok: true, already: true, ...mine, expense: there, photo: null }; } // l'essai d'avant, sans réponse
    if (there) { this._mark(card, 'sent', { remoteId: there.id }); throw Object.assign(new Error('Elle est déjà dans Mes Dépenses (envoyée depuis un autre Cortex).'), { status: 409, done: true }); }
    // « Ajouter quand même » ne vaut que pour les dépenses que la carte montrait
    const seen = new Set((Array.isArray(fields.anyway) ? fields.anyway : []).map(String));
    const { maybe: like = [], taken } = near.of.get(key) || {};
    const unseen = [...like, ...(taken ? [taken] : [])].filter((x) => !seen.has(x.id));
    if (unseen.length) throw looksLike(unseen);
    if (like.length) this._refuse(card, like.map((x) => x.id));
    this._hold(card.ref);
    body.note = noteWithRef(body.note, card.ref);
    const created = await this._deliver(card.ref, body);
    this._sent(card, created);
    let photo = null;
    if (fields.photo && created?.id) photo = await this._photo(card, created.id).catch((e) => e.message);
    return { ok: true, expense: created, photo };
  }

  // « Ajouter une dépense » : tapée à la main, sans mail. id : celui de la saisie, le même à chaque nouvel essai
  // → { ok, expense, already (déjà partie à un essai d'avant), differs (avec autre chose que ce qui est tapé là) }
  // noDebit : payée par un ami ; apart : références de dépenses connues pour être d'autres dépenses (même tricount)
  async add(id, fields = {}, { noDebit = false, apart = null } = {}) {
    if (!ENTRY.test(String(id || ''))) throw Object.assign(new Error('Saisie illisible : recharge la page.'), { status: 400 });
    const ref = typedRef(id);
    if (this.busy.has(ref)) throw Object.assign(new Error('Cette dépense est déjà en cours d\'envoi.'), { status: 409 });
    this.busy.add(ref);
    try { return await this._alone(() => this._add(ref, fields, { noDebit, apart })); } finally { this.busy.delete(ref); }
  }
  async _add(ref, fields, { noDebit = false, apart = null } = {}) {
    const known = this.state.manual[ref];
    const again = (expense) => ({ ok: true, already: true, differs: differs(expense, fields), expense });
    if (known?.status === 'sent') return again(known.expense);
    const remote = await this._remote('expenses');
    const there = remote.expenses.find((e) => sideOf(e).ref === ref);
    if (there) { const mine = this._mine(ref, there, fields); return { ...again(this._added(ref, there)), ...mine }; }
    this._hold(ref);
    // « 2.505 » ou « 1.234,50 » : jamais arrondi ni deviné
    if (readTyped(fields.amount) == null) throw Object.assign(new Error('Montant invalide.'), { status: 400 });
    if (fields.shared && readTyped(fields.myShare) == null) throw Object.assign(new Error('Tape ta part (0 si tu ne paies rien).'), { status: 400 });
    const body = cleanExpense({ ...fields, amount: readTyped(fields.amount), myShare: readTyped(fields.myShare) }, remote);
    const buy = { key: ref, ref, marks: [], merchant: body.desc, domain: '', amount: body.amount, date: body.date };
    const seen = new Set((Array.isArray(fields.anyway) ? fields.anyway : []).map(String));
    const unseen = compare([buy], apart ? remote.expenses.filter((e) => !apart.has(sideOf(e).ref)) : remote.expenses, {}, { key: ref, ...body }).of.get(ref).maybe.filter((x) => !seen.has(x.id));
    if (unseen.length) throw looksLike(unseen);
    body.note = noteWithRef(body.note, ref, { noDebit });
    return { ok: true, expense: this._added(ref, await this._deliver(ref, body)) };
  }
  // ---------- l'envoi lui-même, le même pour une carte et une saisie ; `state.manual[référence]` le suit ----------
  // un essai sans réponse claire peut encore arriver : pas de nouvel envoi avant HOLD_MS
  _hold(ref) {
    const wait = this.state.manual[ref] ? this.state.manual[ref].at + HOLD_MS - this.now() : 0;
    if (wait > 0) throw Object.assign(new Error(`Mes Dépenses n'a pas confirmé l'essai d'avant, qui peut encore arriver : réessaie dans ${Math.ceil(wait / 1000)} s. Cortex regardera d'abord si elle y est.`), { status: 409, unsure: true });
  }
  // arrivée d'un envoi d'ici resté sans réponse il y a peu, et telle que la carte la dit : « Annuler » vaut encore (lib/spend-undo.js)
  _mine(ref, e, fields) {
    const x = this.state.manual[ref];
    return x?.status === 'unsure' && this.now() - x.at < TRIED_MS && !differs({ ...e, date: String(e.date).slice(0, 10), amount: euros(e.amount), myShare: euros(e.myShare) }, fields) ? { mine: true } : {};
  }
  async _deliver(ref, body) {
    const wait = { status: 'unsure', merchant: body.desc, amount: body.amount, date: body.date }; // ce qui est en route (lib/auto-add.js)
    this._manual(ref, wait); // écrit avant l'envoi : Cortex coupé au milieu regardera d'abord
    let created = null;
    try { created = await this.client.call('POST', '/api/expenses', body); } catch (e) {
      if (['auth', 'readonly'].includes(e.code) || [400, 409, 423].includes(e.status)) { delete this.state.manual[ref]; this._save(); throw e; } // refusée : rien n'est parti
    }
    if (!created?.id) { // pas de réponse claire : elle y est, ou pas ?
      created = await this._remote('expenses').then((r) => r.expenses.find((e) => sideOf(e).ref === ref), () => null);
      if (!created) {
        this._manual(ref, wait);
        throw Object.assign(new Error(UNSURE), { status: 502, unsure: true });
      }
    }
    return created;
  }
  _sent(card, e) {
    delete this.state.manual[card.ref];
    this._mark(card, 'sent', { remoteId: e.id });
    this.cache = null;
  }
  /** « Annuler » juste après « Ajouter » (lib/spend-undo.js) : sa dépense vient d'être retirée, la carte attend de nouveau */
  unsend(key, id) {
    const ref = refOf(key);
    for (const [k, x] of Object.entries(this.state.mails)) if (x.ref === ref && x.status === 'sent' && String(x.remoteId) === String(id)) delete this.state.mails[k];
    this.unsendRef(ref, id);
    return { ok: true };
  }
  // sans cela, un nouvel essai se croirait déjà parti
  unsendRef(ref, id) {
    const x = this.state.manual[ref];
    if (x && (!x.expense || String(x.expense.id) === String(id))) delete this.state.manual[ref];
    this._save();
    this.cache = null;
  }
  // la carte telle qu'elle est maintenant, pour la comparer à celle de l'écran
  shown(key) { const { amount, date } = this._find(key); return { amount, date }; }
  // partie, d'après sa clé, même si sa carte n'est plus là (le bilan de « Envoyer plusieurs »)
  wasSent(key) { const ref = refOf(key); return Object.values(this.state.mails).some((x) => x.ref === ref && x.status === 'sent'); }
  _manual(ref, entry) {
    for (const [k, v] of Object.entries(this.state.manual)) if (this.now() - v.at > KEEP_MS) delete this.state.manual[k];
    this.state.manual[ref] = { ...entry, at: this.now() };
    this._save();
  }
  _added(ref, e) {
    const expense = { id: e.id, desc: e.desc, amount: euros(e.amount), date: String(e.date).slice(0, 10), category: e.category, myShare: euros(e.myShare) };
    this._manual(ref, { status: 'sent', expense });
    this.cache = null;
    return expense;
  }
  // la photo du ticket d'une dépense tapée, déjà dans Mes Dépenses ; un nouvel essai remplace la photo
  async attach(id, bytes) {
    const entry = this.state.manual[typedRef(id)];
    if (entry?.status !== 'sent') throw Object.assign(new Error('Cette dépense n\'est pas encore dans Mes Dépenses : ajoute-la d\'abord.'), { status: 409 });
    const { buf } = await cleanPhoto(bytes); // vraie photo, pas trop lourde ; déjà sans métadonnées
    await this._putPhoto(entry.expense.id, buf);
    return { ok: true };
  }
  // réencodée en JPEG sans métadonnées, sous la limite de l'appli (1,5 million de caractères)
  async _putPhoto(expenseId, buf) {
    const sharp = require('sharp');
    let out;
    try {
      out = await sharp(buf, { failOn: 'error', limitInputPixels: 40e6 }).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 80 }).toBuffer();
    } catch { throw Object.assign(new Error('La pièce jointe n\'est pas une image lisible.'), { status: 415 }); }
    if (out.length > 1.05 * 1048576) out = await sharp(out).resize({ width: 1000, height: 1000, fit: 'inside' }).jpeg({ quality: 70 }).toBuffer();
    await this.client.call('PUT', '/api/photo', { id: expenseId, data: 'data:image/jpeg;base64,' + out.toString('base64') });
  }

  // la photo du reçu : une image jointe au mail, réencodée sans ses métadonnées (comme les photos du téléphone)
  async _photo(card, expenseId) {
    if (!card.image || !this.attachmentBytes) throw new Error('Pas de photo de reçu dans ce mail.');
    await this._putPhoto(expenseId, await this.attachmentBytes(card.image.mail, card.image.name));
    return 'ok';
  }

  ignore(keys) {
    const cards = new Map(this._cards().map((c) => [c.key, c]));
    let n = 0;
    this.together(() => {
      for (const key of [].concat(keys || [])) {
        const card = cards.get(key);
        if (card && !this._done(card) && !this.busy.has(key)) { this._mark(card, 'ignored'); n++; }
      }
    });
    return { ignored: n };
  }
  // « C'est la même » : la dépense est déjà dans Mes Dépenses, rien n'est envoyé ; relue d'abord : supprimée depuis,
  // la carte reste
  async same(key, remoteId) {
    const card = this._find(key);
    const remote = await this._remote(true);
    const e = remote.expenses.find((x) => String(x.id) === String(remoteId || ''));
    if (!e) throw Object.assign(new Error('Cette dépense n\'est plus dans Mes Dépenses : la carte reste, tu peux l\'ajouter.'), { status: 409 });
    if (this._done(card)) throw Object.assign(new Error('Cette dépense est déjà traitée.'), { status: 409, done: true });
    this._mark(card, 'same', { remoteId: e.id, by: 'you' });
    return { ok: true };
  }
  /** « Annuler » après « Oui, la même » : sa carte revient, et ne se range plus toute seule. Rien ne va dans Mes Dépenses.
   *  Seulement sa réponse à lui : ni un envoi, ni un lien de la banque, ni une carte rangée toute seule (unsettle) */
  unsame(key) {
    const ids = this._find(key).marks.filter((id) => this.state.mails[id]?.status === 'same' && this.state.mails[id].by === 'you');
    if (!ids.length) throw Object.assign(new Error('Il n\'y a plus rien à annuler ici.'), { status: 409 });
    for (const id of ids) { delete this.state.mails[id]; this.state.back = { ...this.state.back, [id]: this.now() }; }
    this._save();
    return { ok: true };
  }
  /** Lesquelles de ces cartes sont mises de côté → Set ; `_cards` relit toute la boîte : une fois ici, jamais une fois par carte */
  ignoredAmong(keys) {
    const want = new Set(keys);
    return new Set(want.size ? this._cards().filter((c) => want.has(c.key) && c.marks.some((id) => this.state.mails[id]?.status === 'ignored')).map((c) => c.key) : []);
  }
  // « Ce n'est pas la même » : cet achat n'est pas la dépense tapée à la main ; il redevient une carte
  async notSame(key) {
    const card = this._find(key);
    const { typed } = compare(this._cards(), (await this._remote()).expenses, this.state).of.get(key) || {};
    if (!typed) throw Object.assign(new Error('Cette dépense a changé : recharge la liste.'), { status: 409 });
    this._refuse(card, [typed.id]);
    return { ok: true };
  }
  // l'opération de la banque reliée à cet achat est dans Mes Dépenses (lib/bank-box.js)
  bankTook(card, remoteId) { if (!this._done(card)) this._mark(card, 'same', { remoteId: remoteId || null }); }
  // ---------- rangées toutes seules (lib/spend-settle.js) : marquées « same », `auto`, avec de quoi le dire ----------
  // tous les achats des mails ; open : attend une réponse, et n'a pas été remis par l'utilisateur
  purchases() {
    return this._cards().filter((c) => !c.cancelled).map((c) => ({ ...c, open: !this._done(c) && !c.marks.some((id) => this.state.back?.[id]) }));
  }
  // les mails dont la carte attend une réponse (lib/mail-rules.js les laisse dans la boîte de réception) ; pas ceux qui
  // attendent leur débit, ni ceux que la banque n'a jamais vus : ils n'ont pas de carte
  async openMails() {
    if (!this.client.status().connected) return [];
    const since = localDay(this.now() - RECENT_DAYS * DAY);
    const open = this._cards().filter((c) => !c.cancelled && !this._done(c) && c.date >= since);
    const held = open.length && this.bank ? await this.bank.mails(open).catch(() => null) : null;
    return open.filter((c) => !['wait', 'late'].includes(held?.get(c.key))).flatMap((c) => c.mails);
  }
  // les dépenses de l'appli déjà attribuées à un achat ; tri : ceux de Tricount
  takenIds(tri = []) { return new Set([...Object.values(this.state.mails), ...tri].map((x) => x.remoteId).filter(Boolean).map(String)); }
  refusedFor(p) { return (p.marks || []).flatMap((id) => this.state.refused[id] || []); }
  markSettled(card, remoteId) {
    this._mark(card, 'same', { remoteId, auto: true, key: card.key, merchant: card.merchant, amount: card.amount, date: card.date });
  }
  settled() {
    const by = new Map();
    for (const m of Object.values(this.state.mails)) if (m.auto && !m.seen) by.set(m.key, { key: m.key, merchant: m.merchant, amount: m.amount, date: m.date, at: m.at });
    return [...by.values()];
  }
  /** Lesquelles sont encore rangées toutes seules → Set */
  settledAmong(keys) {
    const now = new Set(Object.values(this.state.mails).filter((m) => m.auto).map((m) => m.key));
    return new Set(keys.filter((k) => now.has(k)));
  }
  // la carte revient et n'est plus jamais rangée toute seule ; again : comme avant, son lot la reprend (lib/spend-lots.js)
  unsettle(key, { again = false } = {}) {
    const ids = Object.keys(this.state.mails).filter((id) => this.state.mails[id].auto && this.state.mails[id].key === key);
    for (const id of ids) { delete this.state.mails[id]; if (!again) this.state.back = { ...this.state.back, [id]: this.now() }; }
    if (ids.length) this._save();
    return ids.length > 0;
  }
  // décochées dans un lot : elles gardent leur carte, et ne se rangent plus toutes seules
  keepCards(keys) {
    const want = new Set(keys);
    const ids = want.size ? this._cards().filter((c) => want.has(c.key)).flatMap((c) => c.marks) : [];
    if (!ids.length) return;
    this.state.back = { ...this.state.back, ...Object.fromEntries(ids.map((id) => [id, this.now()])) };
    this._save();
  }
  seenSettled() {
    for (const m of Object.values(this.state.mails)) if (m.auto) m.seen = true;
    this._save();
  }

  // « Remettre » : une carte ignorée revient (jamais une envoyée) ; plusieurs : celles qui sont encore là
  undoIgnore(keys) {
    const want = new Set([].concat(keys));
    const cards = Array.isArray(keys) ? this._cards().filter((c) => want.has(c.key)) : [this._find(keys)];
    for (const id of cards.flatMap((c) => c.marks)) if (this.state.mails[id]?.status === 'ignored') delete this.state.mails[id];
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

// ce que l'écran propose : catégories (budget du mois), événements, et ce qui est déjà dépensé par mois et catégorie
// (ma part si partagée) ; months : ceux des cartes, sinon tous
function choices(remote, months = null) {
  const spent = {};
  for (const e of remote.expenses) {
    const mo = String(e.date || '').slice(0, 7);
    if (months && !months.has(mo)) continue;
    spent[mo] = spent[mo] || {};
    spent[mo][e.category] = Math.round(((spent[mo][e.category] || 0) + Number(e.myShare ?? e.amount ?? 0)) * 100) / 100;
  }
  return {
    spent, categories: remote.categories.map((c) => ({ name: c.name, icon: c.icon || '', budget: c.budget ?? null })),
    events: remote.events.map((e) => ({ id: e.id, name: e.name, icon: e.icon || '' })),
  };
}
const looksLike = (list) => Object.assign(new Error(`${list.length > 1 ? 'Des dépenses qui ressemblent sont' : 'Une dépense qui ressemble est'} déjà dans Mes Dépenses. Dis si c'est la même.`), { status: 409, maybe: list.slice(0, MAX_SHOWN) });
// une saisie déjà partie, corrigée depuis à l'écran : ce qui est dans l'appli n'est plus ce qui est tapé
function differs(e, f) {
  return !equal(e.amount, readTyped(f.amount)) || e.date !== String(f.date || '') || e.category !== String(f.category || '').trim() || e.desc !== String(f.desc || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_DESC)
    || (f.shared ? !equal(e.myShare, readTyped(f.myShare)) : e.myShare != null);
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

const refIn = (e) => sideOf(e).ref; // la référence Cortex d'une dépense de l'appli, ou null

module.exports = { Spending, sideOf, factsOf, sameShop, wordsOf, compact, dayDiff, refIn, findSpending, mailAmount, compare, resemble, paidWith, orderOf, merchantOf, noteOf, noteWithRef, withoutNoDebit, NO_DEBIT, cleanExpense, refOf, typedRef, REF, HOLD_MS };
