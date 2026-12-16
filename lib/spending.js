// « Dépenses trouvées dans tes mails » → l'appli Mes Dépenses (lib/mes-depenses.js), au clic de l'utilisateur.
// 1. Toute la boîte est relue sans IA : commandes, factures, reçus, paiements (pas les promotions, ni les mails
//    transférés, ni ceux que l'utilisateur a écrits) ; le montant par amountOf (lib/expenses.js), ou lu dans le PDF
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
const MATCH_DAYS = 10; // une dépense déjà dans Mes Dépenses (la même règle que l'import du relevé bancaire)
const MAX_NOTE = 280;
const MAX_DESC = 60;

// ce qui ressemble à une dépense : une commande, une facture, un reçu, un paiement, un billet
const SPEND = /commande|\border\b|achat|re[çc]u\b|receipt|facture|invoice|paiement|payment|r[ée]servation|billet|e-?ticket|\bticket\b|abonnement|pr[ée]l[èe]vement|[ée]ch[ée]ance|quittance|transaction|confirmation d'achat|merci pour (votre|ton) (achat|commande)/i;
const NOT_SPEND = /offre|offert|promo|soldes|newsletter|d[ée]couvr|bienvenue|rejoint|mot de passe|connexion|s[ée]curit|votre avis|donnez|[ée]valu|panier abandonn|[ée]chec|refus[ée]|expire|rappel de paiement|relance/i;
const CANCEL = /annul|rembours|refund|cancel/i;
const FORWARD = /^\s*((fwd?|tr)\s*:)/i;
// les intermédiaires de paiement : leur mail dit comment, celui du marchand dit quoi
const PAYERS = ['paypal.com', 'paypal.fr', 'lydia-app.com', 'sumup.com', 'stripe.com', 'wero-wallet.eu', 'revolut.com', 'lyf.eu'];
// le moyen de paiement lu dans le mail
function paidWith(text, domain) {
  if (PAYERS.some((d) => domain === d || domain.endsWith('.' + d))) return { 'paypal.com': 'PayPal', 'paypal.fr': 'PayPal', 'lydia-app.com': 'Lydia', 'sumup.com': 'carte (SumUp)', 'stripe.com': 'carte', 'wero-wallet.eu': 'Wero', 'revolut.com': 'Revolut', 'lyf.eu': 'Lyf' }[PAYERS.find((d) => domain === d || domain.endsWith('.' + d))];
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
function orderOf(text) {
  for (const m of String(text || '').matchAll(ORDER)) if (/\d/.test(m[1]) && !/^(19|20)\d\d$/.test(m[1])) return m[1].toUpperCase();
  return null;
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
      if (!SPEND.test(subject) || NOT_SPEND.test(subject) || isPromo(it)) continue;
      if (CANCEL.test(subject)) { cancels.push({ order: orderOf(subject + '\n' + body), domain, date: localDay(it.mtime) }); continue; }
    }
    const read = Object.prototype.hasOwnProperty.call(amounts, it.id) ? amounts[it.id] : null;
    const amount = claude?.amount || read || amountOf(body);
    const pdf = (it.mail.att || []).find((a) => /\.pdf$/i.test(a.name) || /pdf/i.test(a.type));
    const image = (it.mail.att || []).find((a) => /^image\/(png|jpe?g|webp)$/i.test(a.type) && a.size > 20000 && a.size < 8 * 1048576);
    if (!amount && !pdf) continue; // ni montant ni papier : un avis, pas une dépense
    singles.push({
      mails: [it.id], first: it.id, amount: amount || null, date: claude?.date || localDay(it.mtime), domain,
      merchant: claude?.merchant || merchantOf(it), what: claude?.what || null, claudeCategory: claude?.category || null,
      order: claude?.order || orderOf(subject + '\n' + body), paid: claude?.paid || paidWith(body, domain),
      subject, needsRead: !amount && Boolean(pdf) && read == null, pdf: pdf ? { mail: it.id, name: pdf.name } : null,
      image: image ? { mail: it.id, name: image.name } : null, messageId: it.mail.messageId || null, mtime: it.mtime,
      payer: PAYERS.some((d) => domain === d || domain.endsWith('.' + d)),
    });
  }
  singles.sort((a, b) => a.mtime - b.mtime);
  const groups = [];
  const near = (g, s) => g.amount && s.amount && Math.abs(g.amount - s.amount) < 0.005 && dayDiff(g.date, s.date) <= NEAR_DAYS;
  for (const s of singles) {
    const g = groups.find((x) => (s.order && x.order === s.order && x.domain === s.domain)
      || (near(x, s) && (x.domain === s.domain || x.payer || s.payer)));
    if (!g) { groups.push({ ...s }); continue; }
    g.mails.push(...s.mails);
    // le marchand plutôt que l'intermédiaire ; la facture (un montant) plutôt que l'avis d'expédition
    if (g.payer && !s.payer) Object.assign(g, { merchant: s.merchant, domain: s.domain, subject: s.subject, first: s.first, payer: false, what: g.what || s.what, claudeCategory: g.claudeCategory || s.claudeCategory });
    if (!g.amount && s.amount) { g.amount = s.amount; g.needsRead = false; }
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
  _done(card) { return card.mails.some((id) => this.state.mails[id]); }
  _mark(card, status, extra = {}) {
    const at = this.now();
    for (const id of card.mails) this.state.mails[id] = { status, ref: card.ref, at, ...extra };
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
  async list({ fresh = false } = {}) {
    const account = this.client.status();
    if (!account.connected) return { account, cards: [], likely: [] };
    let remote;
    try { remote = await this._remote(fresh); } catch (e) { return { account: this.client.status(), error: e.message, cards: [], likely: [] }; }
    const cards = [];
    const likely = [];
    let repaired = false;
    for (const c of this._cards()) {
      if (this._done(c) || c.cancelled) continue;
      const m = matchRemote(c, remote.expenses);
      if (m.sent) { this._mark(c, 'sent', { remoteId: m.sent.id }); repaired = true; continue; } // envoyée par un autre Cortex
      const card = {
        key: c.key, ref: c.ref, mails: c.mails, amount: c.amount, date: c.date, merchant: c.merchant, desc: descOf(c),
        note: noteOf(c), category: guessCategory({ claude: c.claudeCategory, text: `${c.domain} ${c.merchant} ${c.subject} ${c.what || ''}` }, remote.categories),
        order: c.order, paid: c.paid, subject: c.subject, needsRead: c.needsRead, pdf: c.pdf, image: c.image, maybe: m.maybe,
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
      account: this.client.status(), cards: cards.sort(byDate), likely: likely.sort(byDate), spent,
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
    for (const id of card.mails) if (this.state.mails[id]?.status === 'ignored') delete this.state.mails[id];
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

module.exports = { Spending, findSpending, matchRemote, guessCategory, paidWith, orderOf, merchantOf, noteOf, noteWithRef, cleanExpense, refOf, REF };
