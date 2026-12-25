// Ce que l'assistant peut lire de l'argent de l'utilisateur : une question précise, une réponse calculée par Cortex, jamais
// tout le compte. Allumé de base dès que Mes Dépenses ou la banque est branchée ; l'utilisateur l'éteint dans Réglages
// (« L'assistant peut lire mon argent »), et son choix reste. Éteint : « Allumer et répondre » sous la réponse, qui repose
// sa question.
// - Les calculs sont ceux de l'écran Argent (`month` et `find` de lib/money.js, `list` de lib/bank-box.js et de
//   lib/groups.js) : l'assistant reçoit des totaux et MAX_LINES lignes au plus, MAX_HOUR_LINES par heure.
// - Mes Dépenses fait les totaux. Une opération de la banque qui y est déjà n'est donc comptée qu'une fois ; celles qui n'y
//   sont pas encore sont dites à part. Banque verrouillée ou muette : c'est dit, et Mes Dépenses répond seule.
// - Ne sort jamais : une référence, un IBAN, un numéro de compte ou de carte, un motif de virement, une note, le nom entier
//   d'une personne (son prénom seulement, ou rien au doute : `Names`, lib/private-names.js). Le solde n'est pas lu, l'accord de la banque ne le demande pas.
// - Un nom de marchand ou de personne est le texte d'un tiers : encadré (lib/third-party.js).
// - Rien n'est écrit : aucune dépense, aucune opération, aucun Tricount.
// - Un texte piégé (un mail, une page) ne doit pas faire sortir ces montants : dans une conversation où l'argent a été lu, le
//   web reste fermé sauf si l'utilisateur le demande lui-même (`plan`, `read`), une carte ou une tâche qui les cite est
//   refusée sauf s'il l'a demandée (`leaks`), et rien n'en est écrit en clair sur le disque (`about` : échange chiffré par
//   lib/chats.js ; `touched` : la session de Claude Code effacée, lib/ai-sessions.js).
'use strict';
const { redact, transfer, isTransfer, wholeName, firstName } = require('./private-names');
const { frame } = require('./third-party');
const { nameHeard } = require('./sounds');
const { fold, ymd } = require('../public/spend-parse.js');
const { finder, monthName, shiftMonth } = require('../public/spend-account.js');
const { leftOf } = require('../public/money-plan.js');

const SETTING = 'assistantMoney';
const HOUR = 36e5;
const MAX_LINES = 8; // d'une réponse
const MAX_HOUR_LINES = 40; // de toutes les conversations
const MAX_HOUR = 40; // questions
const MAX_SHOPS = 5;
const MAX_MONTHS = 12;
const BANK_MS = 20e3;
const VOICE_MS = 10 * 60e3;
const OFF = 'Je ne peux pas encore lire ton argent. Touche « Allumer et répondre ».';
const BALANCE = 'Le solde du compte n\'est pas lu : l\'accord avec la banque ne le demande pas.';

const fail = (message, status, code) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
const cents = (v) => Math.round(Number(v || 0) * 100);
const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }).replace(/[\u00a0\u202f]/g, ' ');
const dayFr = (d) => d.split('-').reverse().join('/');
const many = (n, one, more) => `${n} ${n > 1 ? more : one}`;
const mineOf = (e) => (e.myShare == null ? e.amount : e.myShare);
const isDay = (v) => /^(?:19|20|21)\d\d-\d\d-\d\d$/.test(v) && ymd(new Date(v + 'T12:00:00')) === v;
const isMonth = (v) => /^(?:19|20|21)\d\d-(?:0[1-9]|1[0-2])$/.test(v);
const lastDay = (mo) => ymd(new Date(Number(mo.slice(0, 4)), Number(mo.slice(5)), 0, 12));
const addDays = (d, n) => { const t = new Date(d + 'T12:00:00'); t.setDate(t.getDate() + n); return ymd(t); };

const IBAN = /\b[A-Z]{2}\s?\d{2}\s?[A-Z0-9]{4}(?:\s?(?=[A-Z]*\d)[A-Z0-9]{1,4}){2,}/gi; // chaque groupe a un chiffre : les mots d'après restent
const DIGITS = /[A-Z]*\d(?:[\s.\-/]?\d){5,}[A-Z0-9]*/gi; // un numéro de compte, de carte ou de dossier, même espacé
const CODE = /\b(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9-]{9,}\b/gi; // une référence
/** Un nom sur une ligne, sans aucun numéro */
const plain = (s) => String(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(IBAN, '…').replace(DIGITS, '…').replace(CODE, '…').replace(/\s+/g, ' ').trim().slice(0, 60);
const SOMEONE = 'quelqu\'un';
const first = (name) => firstName(name) || plain(name).split(' ')[0] || 'Quelqu\'un'; // un nom que l'utilisateur a écrit : « Papa », « Karim »

/** Les personnes déjà connues par leur nom entier : partout où il est écrit, il n'en reste que le prénom. Les autres : lib/private-names.js */
class Names {
  constructor() { this.seen = new Map(); }
  add(name, one = first(name)) {
    const words = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (words.length > 1 && words.length < 6) this.seen.set(fold(words.join(' ')), one);
  }
  /** Le nom écrit dans un virement ; quand rien n'y dit le prénom, il ne reste rien du nom */
  person(text) { if (isTransfer(text)) { const name = wholeName(text); this.add(name, firstName(name) || SOMEONE); } }
  text(s) {
    let t = String(s ?? '').replace(/\s+/g, ' ').trim();
    for (const [whole, one] of this.seen) {
      for (let i = fold(t).indexOf(whole); i >= 0 && fold(t).length === t.length; i = fold(t).indexOf(whole, i + one.length)) t = t.slice(0, i) + one + t.slice(i + whole.length);
    }
    return plain(redact(t));
  }
}

// ---------- les mots de l'utilisateur ----------
const WEB = /\b(?:web|internet|google|navigateur)\b|https?:\/\/|\b(?:cherche|regarde|va|vas|verifie|compare|trouve)\w*\b[^.?!\n]{0,60}\b(?:sites?|en ligne)\b/;
// une question sur son argent à lui : le web se ferme d'avance. Dans le doute il reste ouvert (« quel vélo acheter à
// 500 € ? ») : l'outil le ferme lui-même s'il est appelé (shutWeb)
const MONEY = /\b(?:depense[rsz]?|depensee?s?|budgets?|solde|tricounts?|(?:mon|de l|d) argent|mes (?:sous|comptes|achats)|(?:sur|dans) mon compte|(?:j ai|on a|ai je) (?:deja )?pay\w*|m a coute\w*|(?:me|nous) (?:doi\w+|rembours\w*)|je dois (?:combien|quoi|de l argent|a \w+)|combien\b.{0,40}\bdois)\b/;
// un échange qui parle d'argent, dans une conversation où il a été lu : chiffré (about)
const SPOKEN = /\b(?:argent|depens\w*|budgets?|banque|bancaires?|solde|euros?|abonnements?|rembours\w*|virements?|prelevements?|tricounts?|pay(?:e|er|es|ee|ees|ait|ais|ont)|cout(?:s|e|es|ent|ait|er)?|dettes?|centimes?|economi\w*|epargne\w*)\b|€/;
const WRITE = /\b(?:mails?|messages?|sms|ecri\w*|envo\w*|repon\w*|notes?|notee?|taches?|rappel\w*|ajout\w*|prepar\w*|cartes?|listes?|agenda|rendez|resume\w*|garde\w*)\b/;
// ce qu'il faut écrire est ce montant : « note-le », « le total », « ce que Zoé me doit »
const AMOUNT = /\b(?:total|montants?|sommes?|combien|prix|chiffres?|resultats?|reponse|depenses|budgets?|ce qu\w*|cela|ca)\b|\w-(?:le|la|les|moi)\b/;
const asks = (re, text) => re.test(fold(String(text || '').slice(0, 5000)));
const asksWeb = (text) => asks(WEB, text);
const asksMoney = (text) => MONEY.test(fold(String(text || '').slice(0, 5000)).replace(/['’-]/g, ' '));

// les textes et les nombres d'une action, un par ligne : jamais deux nombres voisins pris pour un montant
const wordsOf = (v) => (v && typeof v === 'object' ? Object.values(v).map(wordsOf).join('\n') : String(v ?? ''));
// les montants écrits dans un texte, en centimes : suivis de « € » ou « euros », ou à deux décimales
function amountsIn(text) {
  const out = new Set();
  for (const m of String(text || '').replace(/[\u00a0\u202f]/g, ' ').matchAll(/(\d{1,3}(?: \d{3}){1,3}|\d{1,9})(?:[.,](\d{1,2}))?(?!\d)( ?(?:€|euros?\b|eur\b))?/gi)) {
    if (m[3] || m[2]?.length === 2) out.add(Number(m[1].replace(/ /g, '')) * 100 + Number((m[2] || '').padEnd(2, '0')));
  }
  return out;
}

class MoneyAnswer {
  // settings(), setSetting(clé, valeur) : les réglages gardés dans les données locales de ce Cortex
  // onRead(chat) : juste avant la première lecture d'une conversation (sa session sera effacée du disque)
  // stillDue(ref) : ce paiement est derrière une ligne de Tricount pas encore ajoutée (lib/spend-lots.js)
  // waiting() : ses parts des achats payés par des amis, qui ne comptent que quand il rembourse (lib/tricount-cards.js) ; null : comptées tout de suite
  constructor({ money, bankBox, groups, settings, setSetting, onRead = () => {}, stillDue = () => false, waiting = () => null, now = Date.now }) {
    this.bank = false; // la banque est-elle reliée ? vu par look()
    Object.assign(this, { money, bankBox, groups, settings, setSetting, onRead, stillDue, waiting, now });
    this.turns = new Map(); // conversation → { text, web } : la réponse en cours d'écriture
    this.shared = new Map(); // conversation → les montants donnés, en centimes : en mémoire seulement
    this.asked = []; // l'heure des questions
    this.given = []; // { at } de chaque ligne donnée
    this.at = 0;
  }
  /** Son choix ; jamais touché : allumé dès que Mes Dépenses ou la banque est branchée */
  on() { const set = this.settings()[SETTING]; return typeof set === 'boolean' ? set : this.bank || Boolean(this.money.client?.status().connected); }
  /** La même chose, la banque regardée d'abord si c'est elle qui décide */
  async look() {
    if (typeof this.settings()[SETTING] !== 'boolean' && !this.money.client?.status().connected) this.bank = await this.bankBox.link().then((l) => l.connected, () => this.bank);
    return this.on();
  }
  set(on) { this.setSetting(SETTING, on === true); if (on === true) for (const t of this.turns.values()) t.lit = true; return { on: this.on() }; }

  // ---------- la conversation ----------
  /** Une question arrive. → { web } : le web est-il permis pour y répondre ? web : l'utilisateur l'a activé */
  begin(chat, text, { web = false } = {}) {
    const said = asksWeb(text);
    const open = web && (said || !this.on() || !(this.touched(chat) || asksMoney(text)));
    this.turns.set(chat, { text: String(text || ''), web: open, said, lit: this.on() });
    return { web: open, closed: web && !open };
  }
  /** L'argent est demandé dans une réponse où le web est ouvert : à recommencer sans lui (lib/ai-claude.js) ? */
  shutWeb(chat) {
    const t = this.turns.get(chat);
    if (!t?.web || t.said || !this.on()) return false;
    t.web = false;
    return true;
  }
  end(chat) { this.turns.delete(chat); }
  forget(chat) { this.turns.delete(chat); this.shared.delete(chat); }
  /** L'argent a été lu dans cette conversation : la session de Claude Code ne reste pas sur le disque */
  touched(chat) { return this.shared.has(chat); }
  /** Une conversation reprise après un redémarrage : ce qui y a été dit de l'argent (`money` de lib/chats.js) */
  recall(chat, texts) { if (texts.length && !this.touched(chat)) this.shared.set(chat, amountsIn(texts.join('\n'))); }
  /**
   * Cet échange dit-il quelque chose de l'argent lu dans la conversation ? Gardé chiffré, et plus jamais redonné au moteur
   * une fois éteint. Oui s'il a été lu pour lui, s'il en parle ou cite un montant lu, et, allumé, si la réponse n'est
   * tirée d'aucun outil (used) : « c'est beaucoup ? » n'a que l'échange d'avant pour répondre.
   */
  about(chat, { q = '', a = '', steps = [], sources = [], error = '' }, { used = false } = {}) {
    if (!this.touched(chat)) return false;
    const t = this.turns.get(chat);
    if (t?.read || (!used && (t ? t.lit : this.on()))) return true;
    const text = [q, a, error, ...[...steps, ...sources].map((x) => x?.label)].join('\n');
    return SPOKEN.test(fold(text)) || sources.some((x) => x?.kind === 'money') || this._found(chat, text, '');
  }
  /** Une voix d'Internet ne lit pas ces réponses */
  recent() { return this.now() - this.at < VOICE_MS; }
  /** Cortex vient de dire une dépense lui-même (lib/spend-say.js) */
  spoke() { this.at = this.now(); }
  /** Refuse ce que l'assistant veut écrire ou préparer, s'il cite ces montants tout seul */
  guard(chat, what) { if (this.leaks(chat, what)) throw fail('Les montants lus dans l\'argent de l\'utilisateur ne vont ni dans un mail, ni dans une note, ni dans une tâche sans qu\'il le demande lui-même.', 403); }
  /** Ce que l'assistant veut écrire ou préparer cite-t-il ces montants sans que l'utilisateur l'ait demandé ? */
  leaks(chat, what) {
    return !asks(WRITE, this.turns.get(chat)?.text || '') && this._found(chat, what);
  }
  // un montant donné dans cette conversation est-il dans ce texte, sans être dans la question ?
  _found(chat, what, said = this.turns.get(chat)?.text || '') {
    const known = this.shared.get(chat);
    if (!known?.size) return false;
    const own = amountsIn(said);
    return [...amountsIn(wordsOf(what))].some((c) => known.has(c) && !own.has(c));
  }

  /** Pourquoi une carte, au lieu d'écrire tout de suite (lib/direct-run.js) : un montant lu, sans qu'il ait dit de l'écrire. */
  doubt(chat, what) {
    if (!this._found(chat, what)) return null;
    const text = this.turns.get(chat)?.text || '';
    return text.split(/[.?!;\n]+/).some((s) => asks(WRITE, s) && asks(AMOUNT, s)) ? null : 'un montant lu dans son argent, qu\'il n\'a pas demandé d\'écrire';
  }
  /** Des mots de l'assistant, renvoyés par un bouton touché : gardés avec la conversation sans les montants lus */
  masked(chat, text) { return this._found(chat, text, '') ? String(text).replace(/\d[\d \u00a0\u202f]*(?:[.,]\d{1,2})?(?=[ \u00a0\u202f]?(?:€|euros?\b|eur\b))|\d[\d \u00a0\u202f]*[.,]\d{2}(?!\d)/gi, '…') : text; }

  /** Cortex va dire une dépense dans cette réponse (lib/spend-proposal.js) : gardée chiffrée, comme une lecture */
  cites(chat) {
    const turn = this.turns.get(chat);
    if (!turn) throw fail('L\'argent ne se lit que depuis une conversation ouverte dans Cortex.', 403);
    if (!this.shared.has(chat)) this.shared.set(chat, new Set());
    turn.read = true;
    this.onRead(chat);
    this.at = this.now();
  }

  // ---------- la question ----------
  _quota() {
    const old = this.now() - HOUR;
    this.asked = this.asked.filter((t) => t > old);
    this.given = this.given.filter((g) => g.at > old);
    return { asked: this.asked.length < MAX_HOUR, lines: Math.max(0, Math.min(MAX_LINES, MAX_HOUR_LINES - this.given.length)) };
  }
  /** about : 'spent' (totaux, budget, comparaison), 'find' (une dépense), 'owed' (qui doit quoi) */
  async read(chat, a = {}) {
    if (!await this.look()) return { off: true, say: OFF, link: { label: 'Allumer et répondre', go: { set: true } } };
    const turn = this.turns.get(chat);
    if (!turn) throw fail('L\'argent ne se lit que depuis une conversation ouverte dans Cortex.', 403);
    if (turn.web && !turn.said) throw fail('Le web est ouvert pour cette réponse : l\'argent ne s\'y lit pas. Il faut le demander dans une question à part.', 409, 'web');
    const left = this._quota();
    if (!left.asked) throw fail('Beaucoup de questions sur ton argent en une heure. Réessaie plus tard, ou ouvre l\'écran Argent.', 429);
    this.asked.push(this.now());
    const about = a.about || (a.query ? 'find' : 'spent');
    if (!['spent', 'find', 'owed'].includes(about)) throw fail('about : spent, find ou owed.', 400);
    const names = new Names();
    const say = [];
    if (!this.shared.has(chat)) this.shared.set(chat, new Set()); // avant de lire : rien n'en va plus en clair sur le disque
    turn.read = true;
    this.onRead(chat);
    // les lignes sont prises d'avance : deux questions posées en même temps ne passent pas la limite de l'heure
    const kept = Array.from({ length: left.lines }, () => ({ at: this.now() }));
    this.given.push(...kept);
    let used = 0;
    let out;
    try {
      out = await (about === 'owed' ? this._owed(names, say, left.lines) : this._spend(about, a, names, say, left.lines));
      used = out.shown || 0;
      delete out.shown;
    } finally { this.given = this.given.filter((g) => kept.indexOf(g) < used); }
    if (say.length) out.say = say;
    this.at = this.now();
    for (const c of amountsIn(JSON.stringify(out))) this.shared.get(chat).add(c);
    return out;
  }

  /** month « 2026-03 », ou from / to en jours ou en mois → { from, to, month?, label } ; rien de demandé : null */
  _period(a) {
    const today = ymd(new Date(this.now()));
    const [from, to] = [String(a.from || a.month || a.to || ''), String(a.to || a.month || a.from || '')];
    if (!from) return null;
    if (![from, to].every((v) => isDay(v) || isMonth(v))) throw fail('Période illisible : AAAA-MM ou AAAA-MM-JJ.', 400);
    const p = { from: isMonth(from) ? from + '-01' : from, to: isMonth(to) ? lastDay(to) : to };
    if (p.from > p.to) throw fail('Période à l\'envers.', 400);
    if (p.to > addDays(p.from, 31 * MAX_MONTHS)) throw fail(`${MAX_MONTHS} mois au plus par question.`, 400);
    const mo = p.from.slice(0, 7);
    if (p.from === mo + '-01' && p.to === lastDay(mo)) p.month = mo;
    p.label = p.month ? monthName(mo).toLowerCase() : p.from === p.to ? `le ${dayFr(p.from)}` : `du ${dayFr(p.from)} au ${dayFr(p.to)}`;
    p.open = p.from <= today && p.to >= today;
    return p;
  }
  // la même durée juste avant ; une période pas finie se compare à la même date
  _before(p) {
    const today = ymd(new Date(this.now()));
    const end = p.open ? today : p.to;
    if (p.from.slice(8) === '01' && (p.open || p.to === lastDay(p.to.slice(0, 7)))) {
      const n = (Number(p.to.slice(0, 4)) - Number(p.from.slice(0, 4))) * 12 + Number(p.to.slice(5, 7)) - Number(p.from.slice(5, 7)) + 1;
      const mo = shiftMonth(end.slice(0, 7), -n);
      const day = p.open ? `${mo}-${today.slice(8)}` : lastDay(mo);
      return { from: shiftMonth(p.from.slice(0, 7), -n) + '-01', to: day > lastDay(mo) ? lastDay(mo) : day, here: end };
    }
    const days = Math.round((Date.parse(end) - Date.parse(p.from)) / 864e5) + 1;
    return { from: addDays(p.from, -days), to: addDays(p.from, -1), here: end };
  }

  // ce que la banque sait de plus : { state, rows } ; jamais une erreur, elle est dite
  async _bank(say) {
    let l = null;
    let timer = 0;
    try {
      l = await Promise.race([this.bankBox.list({ all: true }), new Promise((ok, no) => { timer = setTimeout(() => no(new Error('trop lente')), BANK_MS); timer.unref?.(); })]);
    } catch { say.push('La banque ne répond pas : réponse avec Mes Dépenses seule.'); return { state: 'injoignable', rows: [] }; } finally { clearTimeout(timer); }
    if (!l.connected && !l.shut) return { state: 'pas reliée', rows: [] };
    if (l.shut) { say.push(/verrouill/.test(l.bankError || '') ? 'La banque est verrouillée : il faut taper le mot de passe Cortex dans « Banque ». Réponse avec Mes Dépenses seule.' : 'La banque ne répond pas : réponse avec Mes Dépenses seule.'); return { state: 'verrouillée ou injoignable', rows: [] }; }
    if (l.read?.renew === false && l.read.left === 0 && l.bankError) say.push('L\'accord de la banque est fini : les opérations récentes manquent.');
    const at = l.read?.at ? ymd(new Date(l.read.at)) : null;
    return { state: 'lue', ...(at ? { read_on: dayFr(at) } : {}), rows: (l.rows || []).filter((r) => r.state !== 'there' && r.state !== 'used').map((r) => (r.state === 'ignored' && this.stillDue(r.ref) ? { ...r, state: 'new' } : r)) };
  }
  // une opération de la banque : le nom de la boutique, ou « Virement à Prénom » ; jamais r.name, qui peut être le libellé
  // entier avec son motif ; un libellé d'une forme inconnue ne donne pas son texte
  _bankName(r, names) {
    const label = this.bankBox.labels?.get(r.ref) || '';
    if (isTransfer(label)) return plain(transfer(label, { income: r.income }));
    return (this.bankBox.forms?.get(r.ref) === 'shop' && names.text(this.bankBox.names?.get(r.ref))) || 'Autre opération de la banque';
  }

  async _spend(about, a, names, say, room) {
    const period = this._period(a) || (about === 'spent' || !(a.query || a.category) ? this._period({ month: ymd(new Date(this.now())).slice(0, 7) }) : null);
    let q = String(a.query || '').trim().slice(0, 100);
    const range = period ? { from: period.from, to: period.to } : { from: '0000-01-01', to: '9999-12-31' };
    const bank = await this._bank(say);
    for (const r of bank.rows) names.person(this.bankBox.labels?.get(r.ref));
    let book = null;
    try {
      const all = await this.money.find({ from: '0000-01-01', to: '9999-12-31' }); // les noms à couper sont ceux de toutes les dépenses
      for (const e of all.rows) { names.person(e.desc); for (const w of e.sharedWith.split(/,|\bet\b/)) names.add(w); }
      book = all;
    } catch (e) { say.push(`Mes Dépenses ${this.money.client.status().connected ? 'ne répond pas' : 'n\'est pas branché (Réglages, « Mes Dépenses, Tricount »)'} : ${about === 'find' ? 'seule la banque a été lue, sans savoir ce qui est déjà dans les dépenses' : 'aucun total possible pour l\'instant'}.`); if (e.code === 'auth') say.push('Sa clé est à refaire dans Réglages.'); }
    if (book?.error) say.push(`Mes Dépenses ne répond pas : ces chiffres ont été lus à ${new Date(book.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.`);
    // la catégorie dite avec ses mots : une des siennes, sinon un mot à chercher
    let category = '';
    if (a.category) {
      const want = fold(String(a.category)).trim();
      const list = book?.categories || [];
      category = list.find((c) => fold(c) === want) || list.find((c) => want.length > 3 && (fold(c).includes(want.replace(/s$/, '')) || want.includes(fold(c)))) || '';
      if (!category) { q = `${q} ${String(a.category).slice(0, 60).replace(/s$/i, '')}`.trim(); say.push('Cette catégorie n\'existe pas dans Mes Dépenses : le mot a été cherché dans les dépenses.'); }
    }
    // un marchand mal dicté (« mort vent » pour « Morvan ») : rien ne porte ces mots, à aucune date, et un seul nom sonne
    // pareil. Seulement un nom que l'assistant a le droit de lire : jamais un nom de famille
    if (q && !/\d/.test(q) && !bank.rows.some(finder(q)) && !(book && (await this.money.find({ from: '0000-01-01', to: '9999-12-31', q })).rows.length)) {
      const shown = [...(book?.rows || []).map((e) => names.text(e.desc)), ...bank.rows.map((r) => this._bankName(r, names))];
      const name = nameHeard(q, shown.flatMap((s) => String(s || '').match(/\p{L}{3,}/gu) || []).map((w) => w.toLowerCase()));
      if (name) { say.push(`Rien au nom de « ${plain(q)} » : « ${name} » sonne pareil, c'est ce qui a été cherché. Dis-le.`); q = name; }
    }
    const find = async (r, more = {}) => (book ? this.money.find({ ...r, q, category, ...more }) : { rows: [], total: 0 });
    const got = await find(range, { sort: a.sort === 'amount' ? 'amount' : 'date' });
    const spent = got.rows.filter((e) => e.kind === 'spend');
    const match = finder(q);
    const inBank = bank.rows.filter((r) => r.date >= range.from && r.date <= range.to && match(r) && (!category || r.category === category));
    const open = (state) => inBank.filter((r) => !r.income && state.includes(r.state));
    const [fresh, maybe, unread] = [open(['new', 'gone']), open(['likely', 'unsure']), open(['unchecked'])];
    const sum = (list) => list.reduce((n, r) => n + cents(r.amount), 0) / 100;
    const out = {
      about, period: period ? period.label : 'toutes les dates', source: 'Mes Dépenses, la part de l\'utilisateur seulement',
      ...(q ? { searched: plain(q) } : {}), ...(category ? { category: names.text(category) } : {}),
      ...(book ? { total: euro(got.total), count: spent.length } : {}),
      bank: { state: bank.state, ...(bank.read_on ? { read_on: bank.read_on } : {}), ...(book && bank.state === 'lue' ? { not_added_yet: { count: fresh.length, total: euro(sum(fresh)) } } : {}) },
      balance: BALANCE,
    };
    if (book && fresh.length) say.push(`${many(fresh.length, 'paiement', 'paiements')} de la banque (${euro(sum(fresh))}) ${fresh.length > 1 ? 'ne sont' : 'n\'est'} pas encore dans les dépenses : le total ne ${fresh.length > 1 ? 'les' : 'le'} compte pas.`);
    if (book && maybe.length) say.push(`${many(maybe.length, 'paiement est', 'paiements sont')} peut-être déjà dans les dépenses : à comparer dans l'écran Argent, pas ${maybe.length > 1 ? 'comptés' : 'compté'}.`);
    this._waits(period, q, match, out, say);
    if (period && book && (!q || about === 'spent')) await this._compare(period, find, got.total, out);
    if (about === 'spent') {
      if (period.month && book && !q) await this._budget(period.month, category, out, say, names);
      else if (book && !category) out.categories = this._byCategory(spent, names);
      const shops = this._shops(spent, names).slice(0, Math.min(MAX_SHOPS, room));
      if (shops.length) { out.shops = frame(shops.map((s) => `${s.name} : ${euro(s.total)} (${s.count} fois)`).join('\n'), { source: 'dépenses' }); out.shown = shops.length; }
      out.link = { label: `Dépenses, ${period.label}`, go: { tab: 'spend', month: period.month || period.to.slice(0, 7), ...(category ? { cat: category } : {}), ...(q ? { q } : {}) } };
      return out;
    }
    const last = [...spent].sort((x, y) => y.date.localeCompare(x.date))[0];
    if (last) out.last = `${dayFr(last.date)}, ${euro(mineOf(last))}`;
    const where = { new: 'à la banque, pas encore dans les dépenses', gone: 'à la banque, pas encore dans les dépenses', likely: 'à la banque, peut-être déjà dans les dépenses', unsure: 'à la banque, envoi pas confirmé', unchecked: 'à la banque, pas vérifié', others: 'à la banque, payé en entier pour quelqu\'un d\'autre, sa part est de 0 €', ignored: 'à la banque, mis de côté par l\'utilisateur' };
    const lines = [
      ...got.rows.map((e) => ({ date: e.date, amount: mineOf(e), text: `${dayFr(e.date)} · ${names.text(e.desc) || 'Dépense'} · ${euro(mineOf(e))}${e.myShare == null ? '' : ` (sa part de ${euro(e.amount)})`}${e.kind === 'income' ? ', reçu' : e.kind === 'inside' ? ', entre ses comptes' : ''} · ${names.text(e.category)} · dans les dépenses` })),
      ...inBank.filter((r) => where[r.state]).map((r) => ({ date: r.date, amount: r.amount, text: `${dayFr(r.date)} · ${this._bankName(r, names)} · ${euro(r.amount)}${r.income ? ', reçu' : ''} · ${where[r.state]}` })),
    ].sort((x, y) => (a.sort === 'amount' ? y.amount - x.amount : 0) || y.date.localeCompare(x.date));
    const seen = lines.slice(0, room);
    out.shown = seen.length;
    if (seen.length) out.lines = frame(seen.map((x) => x.text).join('\n'), { source: 'dépenses' });
    if (lines.length > seen.length) say.push(`${many(lines.length - seen.length, 'autre ligne', 'autres lignes')} dans l'écran Argent (l'assistant n'en reçoit que quelques-unes).`);
    if (!lines.length) say.push('Rien trouvé, ni dans les dépenses' + (bank.state === 'lue' ? ', ni à la banque.' : '.'));
    if (unread.length && !book) out.unchecked = { count: unread.length, total: euro(sum(unread)) };
    const only = !got.rows.length && inBank.length;
    out.link = { label: q ? `« ${plain(q)} » dans Argent` : `Dépenses, ${period ? period.label : 'toutes'}`, go: { tab: only ? 'account' : 'spend', ...(q ? { q } : {}), ...(period && !only ? { month: period.month || period.to.slice(0, 7) } : {}), ...(category && !only ? { cat: category } : {}) } };
    return out;
  }
  // un ami a payé : sa part n'est pas dans ses dépenses tant qu'il n'a pas remboursé. Dit, jamais ajouté au total
  _waits(period, q, match, out, say) {
    let w = null;
    try { w = this.waiting(); } catch { return; } // une précision : sans elle, la réponse reste juste
    if (!w) return;
    if (q) {
      const some = w.rows.filter((r) => r.date >= (period?.from || '') && r.date <= (period?.to || '9999') && match({ name: r.name, memo: '', category: '', amount: r.amount }));
      if (some.length) say.push(`${many(some.length, 'achat payé par un ami y ressemble', 'achats payés par des amis y ressemblent')} (sa part : ${euro(some.reduce((n, r) => n + cents(r.amount), 0) / 100)}) : pas dans ses dépenses, elle compte quand il rembourse.`);
    } else if (w.owe && (!period || period.open)) {
      out.owed_to_friends_not_counted_yet = euro(w.owe);
      say.push(`Il doit encore ${euro(w.owe)} à des amis dans ses Tricounts : pas dans le total, sa part compte quand il rembourse.`);
    }
  }
  async _compare(p, find, total, out) {
    const b = this._before(p);
    const [then, here] = [(await find({ from: b.from, to: b.to })).total, p.open ? (await find({ from: p.from, to: b.here })).total : total];
    if (!then && !here) return;
    const gap = (cents(here) - cents(then)) / 100;
    out.compared = { before: `du ${dayFr(b.from)} au ${dayFr(b.to)}`, total_before: euro(then), ...(p.open ? { until_today: euro(here) } : {}), difference: gap ? `${euro(Math.abs(gap))} de ${gap > 0 ? 'plus' : 'moins'}` : 'pareil' };
  }
  // un mois entier : ses budgets, comme la colonne de l'écran
  async _budget(month, category, out, say, names) {
    const m = await this.money.month(month);
    const left = (budget, spent) => { const v = (cents(budget) - cents(spent)) / 100; return v < 0 ? { over: euro(-v) } : { left: euro(v) }; };
    const line = (c) => ({ name: names.text(c.name), total: euro(c.spent), ...(c.budget ? { budget: euro(c.budget), ...left(c.budget, c.spent) } : {}) });
    if (category) { const c = m.categories.find((x) => x.name === category); if (c?.budget) out.budget = { planned: euro(c.budget), ...left(c.budget, c.spent) }; return; }
    out.categories = m.categories.slice(0, 20).map(line);
    // comme l'écran : un budget ne se compare qu'à ses catégories, et un seul « reste », le même chiffre (leftOf)
    if (m.budget) out.budget = { planned: euro(m.budget.planned), spent: euro(m.budget.spent), only_for: m.budget.names.slice(0, 20).map((n) => names.text(n)) };
    const plan = await this.money.plan(month).catch(() => null);
    const rest = leftOf(plan, m.budget);
    if (rest) {
      out.left_to_spend = {
        [rest.over ? 'over' : 'month']: rest.amount, ...(rest.week ? { week: rest.week, today: rest.day } : {}),
        note: rest.from === 'plan' ? 'le reste de « Préparer le mois » : charges fixes et épargne déjà mises de côté' : 'le reste de ses budgets, pour les catégories de budget.only_for seulement',
      };
    } else if (!plan) say.push('Ce qu\'il lui reste à dépenser ce mois-là n\'a pas pu être lu.');
    if (m.income) out.income = euro(m.income);
  }
  _byCategory(rows, names) {
    const by = new Map();
    for (const e of rows) by.set(e.category, (by.get(e.category) || 0) + cents(mineOf(e)));
    return [...by].sort((x, y) => y[1] - x[1]).slice(0, 20).map(([name, v]) => ({ name: names.text(name), total: euro(v / 100) }));
  }
  _shops(rows, names) {
    const by = new Map();
    for (const e of rows) {
      const name = names.text(e.desc) || 'Dépense';
      const s = by.get(fold(name)) || { name, total: 0, count: 0 };
      by.set(fold(name), { ...s, total: s.total + cents(mineOf(e)), count: s.count + 1 });
    }
    return [...by.values()].sort((x, y) => y.total - x.total).map((s) => ({ ...s, total: s.total / 100 }));
  }

  // ce qu'on lui doit : les groupes de l'écran Argent, sans ceux réglés ou rangés
  async _owed(names, say, room) {
    const l = await this.groups.list();
    const open = l.groups.filter((g) => !g.closed && (g.owed || g.owe || g.asks));
    const lines = [];
    let [owed, owe] = [0, 0];
    for (const g of open) {
      const v = await this.groups.one(g.id);
      if (v.archived || v.closed) continue;
      for (const p of v.people) names.add(p.name);
      owed += g.owed;
      owe += g.owe;
      const title = names.text(v.name);
      for (const p of v.people) if (p.rest) lines.push({ v: Math.abs(p.rest), text: `${title} · ${first(p.name)} · ${p.rest > 0 ? 'lui doit' : 'il doit'} ${euro(Math.abs(p.rest) / 100)}` });
      if (v.asks.length) say.push(`${many(v.asks.length, 'question attend', 'questions attendent')} une réponse dans un groupe : les montants peuvent changer.`);
      if (v.blind) say.push('Un Tricount ou la banque ne se lit pas : ces montants sont peut-être incomplets.');
    }
    const seen = lines.sort((x, y) => y.v - x.v).slice(0, room);
    if (lines.length > seen.length) say.push(`${many(lines.length - seen.length, 'autre personne', 'autres personnes')} dans l'écran Argent.`);
    if (!l.groups.length) say.push('Aucun groupe dans l\'écran Argent : ce que des amis doivent n\'y est pas suivi.');
    else if (!owed && !owe) say.push('Personne ne doit rien d\'après les groupes.');
    if (owe && this.waiting()) say.push('Ce qu\'il doit comptera dans ses dépenses quand il remboursera.');
    return {
      about: 'owed', source: 'les groupes de l\'écran Argent', owed_to_user: euro(owed / 100), user_owes: euro(owe / 100), groups: open.length, shown: seen.length,
      ...(seen.length ? { lines: frame(seen.map((x) => x.text).join('\n'), { source: 'groupes' }) } : {}),
      link: { label: 'Groupes, dans Argent', go: { tab: 'groups', ...(open.length === 1 ? { id: open[0].id } : {}) } },
    };
  }
}

module.exports = { MoneyAnswer, Names, plain, asksWeb, asksMoney, amountsIn, SETTING, OFF, BALANCE, MAX_LINES, MAX_HOUR_LINES, MAX_HOUR };
