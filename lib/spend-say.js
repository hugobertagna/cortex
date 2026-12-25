// « Ajoute 12 € de resto ce midi » : une dépense ajoutée à Mes Dépenses par les mots de l'utilisateur, tapés ou dictés à
// l'assistant. Sa phrase, avec son montant, vaut son clic sur « Ajouter ».
// - Lue ici, sans modèle, et avant lui : aucun outil de l'assistant n'écrit une dépense, donc un mail, une page ou un
//   document ne le peut pas non plus. Rien de ce qui est dit là ne part à Claude (`own` de lib/chats.js).
// - Même chemin que « Ajouter une dépense » (public/spend-parse.js, `add` de lib/spending.js), donc même contrôle des
//   doublons, et « Annuler » pendant dix minutes (lib/spend-undo.js).
// - Un ordre seulement, et rien d'autre dans la phrase (`readOrder`). Un doute (montant, jour, nom, catégorie, ta part, une
//   dépense qui ressemble) : une question, rien d'écrit avant la réponse.
// - « … et mets-le dans le Tricount Vacances », dans la phrase ou juste après (lib/tricount-say.js) : tout le groupe le verra,
//   donc Cortex relit d'abord, et seul un oui clair (lib/assent.js, jamais au son) vaut le clic. Un seul oui pour les deux : la
//   dépense entière dans Mes Dépenses avec sa part (la banque débitera le tout : c'est ce montant qu'elle reconnaîtra), puis la
//   ligne, par lib/tricount-write.js. Si l'un échoue, il est dit lequel est fait. « Annuler » retire les deux.
// - « Le resto d'hier, c'était 18 € » : une dépense déjà notée, corrigée (lib/spend-change.js).
// take(chat, texte) → null : ce message n'est pas pour lui ; sinon une fonction qui le fait et rend ce que Cortex dit. Avec
//   `maybe`, elle ne sait pas encore : `await maybe()` cherche la dépense, false laisse la phrase à l'assistant. Tant
//   qu'elle n'est pas appelée, rien n'est lu dans Mes Dépenses, écrit ni dit : c'est là que lib/routes/siri.js l'arrête pour un
//   iPhone qui n'a pas droit à l'argent (`shutSpend` de lib/siri.js, à la place de `spendSay` dans le ctx de lib/routes/ai.js).
// En mémoire : Cortex redémarré, la question et « Annuler » sont oubliés ; la dépense, elle, reste dans Mes Dépenses.
'use strict';
const crypto = require('crypto');
const Parse = require('../public/spend-parse');
const { pickCategory, isIncome, INSIDE } = require('./spend-sense');
const night = require('./night');
const { shown } = require('./money');
const { whenOf } = require('./direct');
const { readAssent, refuses, clean } = require('./assent');
const { heardYes, garbled } = require('./assent-heard'); // pour redemander seulement
const Tri = require('./tricount-say');
const { digits, MAX_SAID: MAX_ORDER } = require('./said-numbers');
const { SpendChange } = require('./spend-change');
const { SpendPaid } = require('./spend-paid');
const { SpendDrop, readDrop, LOG_MS } = require('./spend-drop');
const { SpendLine } = require('./spend-line');
const { split } = require('../public/tricount-add');

const ASK_MS = 10 * 60e3;
const MAX_ANSWER = 80; // les deux vérifiés avant toute lecture
const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const round = (v) => euro(v).replace(/,00(?=\s)/, ''); // « 32 € », pour une phrase à écouter
const hex = () => crypto.randomBytes(16).toString('hex');
const either = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} ou ${all.at(-1)}` : all[0]);
const words = (s) => Parse.fold(s).replace(/['’-]/g, ' ').replace(/\s+/g, ' ').trim();
const bare = (s) => words(s).replace(/[^a-z0-9€,. ]/g, '');

// ---------- l'ordre ----------
const HELLO = /^(?:(?:ok|bon|alors|euh|dis|cortex|salut|bonjour|et|oui|s['’ ]il te pla[iî]t|stp|svp)(?!\p{L})[\s,!]*)+/iu;
const PLEASE = /[\s,]*(?:(?:s['’ ]il te pla[iî]t|stp|svp|merci)(?!\p{L})[\s.!?]*)+$/iu;
const VERB = /^(?:(?:est-ce que )?tu (?:peux|pourrais|veux bien) (?:me |m['’])?|peux-tu (?:me |m['’])?|pourrais-tu (?:me |m['’])?|je (?:veux|voudrais) )?(?:r?ajoute[rsz]?|note[rsz]?|mets|mettre|mettez|enregistre[rsz]?|inscris|inscrire|compte[rsz]?|saisis|saisir)(?:[- ]moi)?(?!\p{L})\s*/iu;
const A_SPEND = /^(?:(?:une|la|cette|ma)\s+)?(?:(?:nouvelle|petite)\s+)?d[ée]penses?(?!\p{L})\s*(?:(?:de|du|:|,)(?!\p{L})\s*|d['’]\s*)?/iu;
const IN_SPEND = /\s*(?<!\p{L})(?:(?:à|a|dans|sur|parmi)\s+(?:mes|les|ma liste de)\s+d[ée]penses|(?:en|comme|aux)\s+d[ée]penses?)(?!\p{L})/iu;
const I_PAID = /^que\s+(?=(?:j['’]ai|on a)\s+(?:pay[ée]|d[ée]pens[ée]|achet[ée]))/iu;
const EURO = /\d\s*(?:€|euros?(?!\p{L})|centimes?(?!\p{L}))|€\s*\d/iu;
// ces mots disent autre chose qu'une dépense à noter : l'assistant s'en occupe
const OTHER = new RegExp(`(?<![a-z])(?:${[
  'agenda|calendrier|rendez|rdv|taches?|rappel\\w*|notes?|liste|journal|mails?|message|tricount|groupe|budgets?|plafond|categories?|objectif|epargne|livret',
  'revenus?|salaire|virements?|rembours\\w*|rendue?s?|recue?s?|doit|dois|doivent|pretee?s?|empruntee?s?|gagnee?s?|vendue?s?|remises?',
  'chaque|tous les|toutes les|par (?:mois|semaine|jour|an)|mensuel\\w*|si|que|qu|quand|pas|ne|jamais',
  'acheter|payer|regler|rendre|donner|verser|reserver|prendre|commander|virer|retirer|demander|verifier|envoyer|appeler',
  'ajoute|rajoute|mets|dis|montre|envoie|cherche|regarde|combien|annule|supprime|retire|cree|ouvre|fais',
].join('|')})(?![a-z])`);
const LATER = /(?<![a-z])(?:demain|prochaine?|\d{1,2} ?h(?:\d{2}|eures?)?)(?![a-z])/;
const SHARE = /(?<![a-z])(?:ma part|partag\w*|divis\w*|moitie|(?:a|pour|on etait|on est) (?:deux|trois|quatre|cinq|six|[2-9])(?= *(?:$|[,.]|personnes?|ce|hier|chez)))(?![a-z])/;
const PRICED = /\d+(?:[.,]\d+)?\s*(?:€|euros?(?!\p{L})|centimes?(?!\p{L}))(?:\s*\d{2}(?!\d))?|€\s*\d+(?:[.,]\d+)?/giu;
const prices = (t) => [...t.matchAll(new RegExp(EURO.source, 'giu'))].length;

// de l'argent mis de côté, reçu ou économisé, un montant à changer : pas une dépense. t : la phrase sans l'ordre
const ASIDE = /(?<!\p{L})(?:de c[oô]t(?:és?|e(?=\s*$))|de plus|de moins|en moins)(?!\p{L})/iu; // jamais « de côte de bœuf »
const GIVEN = /(?<![a-z])(?:(?:offert|donne|paye|prete|verse|vire|envoye|regle|avance)e?s? par|m (?:a|ont) (?!coute)|de la part de)(?![a-z])/;
// ce qui vient juste après le prix : « 12 € de réduction », « 25 € de mamie », « 5 € à la dépense du resto » ; jamais « un
// cadeau pour mamie », ni « 20 € offerts à Paul »
const AFTER_NOT = new RegExp(`^(?:(?:de|d|en|une?|la|ma|mon|mes) )*(?:${[
  'reduc(?:tion)?s?|rabais|ristournes?|promos?|promotions?|cashback|economies?|gains?|primes?(?! video| d )|ventes?(?! prive| a )|argent de poche|offerte?s?(?! a )|plus',
  'mamie|mamy|papi|papy|maman|papa|parents|grands? (?:pere|mere|parents)|tonton|tata|oncle|tante',
  '(?:sur|dans|a|au) (?:(?:mon|ma|le|la|un|une|cette) )?(?:comptes?|cagnotte|tirelire|pel|lep|depense)',
].join('|')})(?![a-z])`);
const noSpend = (t) => ASIDE.test(t) || GIVEN.test(words(t)) || AFTER_NOT.test(words(t.replace(PRICED, ' ')).replace(/^[,. ]+/, ''));
// « mets le chauffage à 20 euros » règle quelque chose ; « mets le resto à 12 € » est une dépense : son genre se reconnaît
const sets = (verb, t) => /(?<![a-z])(?:mets|mettre|mettez)(?![a-z])/.test(words(verb)) && /^(?:l['’]|(?:le|la|les|mon|ma|mes)(?!\p{L})).*(?<!\p{L})[àa]\s+\d/iu.test(t) && !Parse.genreOf(t.replace(PRICED, ' '));

/** L'ordre d'ajouter une dépense, seul dans son message → { text (sans l'ordre), share, many }, ou null. */
function readOrder(said) {
  let t = String(said || '').normalize('NFC').trim();
  if (!t || t.length > MAX_ORDER || /[\n«»"“”;]|https?:|@/.test(t)) return null;
  const asked = t.replace(HELLO, '').replace(PLEASE, '');
  const verb = VERB.exec(asked);
  if (!verb) return null;
  t = digits(asked.slice(verb[0].length).replace(/[\s.!?]+$/, '').replace(I_PAID, ''));
  const plain = t.replace(A_SPEND, '').replace(IN_SPEND, '');
  const named = plain !== t; // il dit « dépense »
  t = plain.replace(I_PAID, '').trim();
  const flat = words(t);
  if (/\?|[.!]\s+\p{L}/u.test(t) || OTHER.test(flat) || noSpend(t)) return null;
  if (!named && (!EURO.test(t) || LATER.test(flat) || sets(verb[0], t))) return null;
  return { text: t, share: SHARE.test(flat), many: prices(t) > 1 };
}

// ---------- les réponses courtes à une question ----------
const STOP = /^(?:non |bon |ok )?(?:annule\w*|laisse\w*|oublie\w*|stop|tant pis|non merci|rien|n ajoute rien|ne l ajoute pas)(?: tomber| ca| la| le| tout)?$/;
const NOT_A_NAME = /^(?:quel|quelle|quels|quelles|qui|que|qu|quoi|comment|pourquoi|combien|ou|est ce|tu|il|elle|on|j|je|c est quand|dis|donne|montre|ouvre|lis|cherche|envoie|mets|ajoute|note|rappelle|et|oui|non)(?![a-z])/;
function readAnswer(ask, said) {
  if (String(said).length > MAX_ANSWER) return null;
  const t = digits(String(said).trim());
  const flat = words(t).replace(/[.!?]+$/, '').trim();
  if (!t || /\n|\?/.test(t) || VERB.test(t.replace(HELLO, '')) && ask.what !== 'same') return null;
  const money = () => {
    const all = t.match(/\d+(?:[.,]\d+)?/g) || [];
    return all.length === 1 && flat.length < 40 ? Parse.readAmount(all[0]) : null;
  };
  if (ask.what === 'amount') { const v = money(); return v > 0 ? { amount: v } : null; }
  if (ask.what === 'share') {
    if (/^(?:tout|toute|que moi|moi|c est (?:tout )?pour moi|pas partage\w*|non)(?![a-z])/.test(flat)) return { share: null };
    if (/^(?:la )?moitie$/.test(flat)) return { share: Math.round(ask.fields.amount * 50) / 100 };
    const v = money();
    return v != null && v <= ask.fields.amount ? { share: v } : null;
  }
  if (ask.what === 'desc') {
    const { desc } = Parse.parseExpense(t.replace(/^(?:c['’]est|c['’][ée]tait|pour)\s+/iu, ''));
    return desc && flat.split(' ').length <= 6 && !NOT_A_NAME.test(flat) && !OTHER.test(flat) && !noSpend(t) ? { desc } : null;
  }
  if (ask.what === 'date') { const p = Parse.parseExpense(t); return p.date && !p.desc && !/^\d+$/.test(flat) ? { date: p.date } : null; }
  if (ask.what === 'category') {
    const key = (x) => words(x).replace(/[^a-z0-9]+/g, ' ').trim(); // « bar soirée » dit « Bar/Soirée »
    const name = key(t).replace(/^(?:c est |mets (?:la )?)?(?:dans |en |categorie )*/, '');
    const c = ask.names.find((x) => key(x) === name || key(x) === key(t));
    return c ? { category: c } : null;
  }
  // « je l'ajoute quand même ? » : un oui ou un non, lus comme pour les cartes (lib/assent.js)
  const short = flat.replace(/ ?, ?/g, ' ');
  if (refuses(t) || /^(?:(?:oui|non) )?(?:c est (?:bien )?)?la meme(?: depense)?$/.test(short)) return { same: true };
  return readAssent(t) || /^(?:(?:oui|non) )?(?:c (?:en )?est une autre|une autre|(?:ajoute(?:r|s)?(?: la)? )?quand meme)$/.test(short) ? { same: false } : null;
}

// ---------- les réponses aux questions du Tricount ----------
const TRI_ASKS = new Set(['tri', 'trilist', 'triwho', 'triline', 'only']);
const ONLY_SPEND = /^(?:(?:non|oui) )?(?:(?:seulement|juste|uniquement|que) )?(?:(?:dans|a|sur) )?mes depenses(?: seulement| uniquement)?$/;
function readTri(ask, said) {
  if (String(said).length > MAX_ANSWER || /[\n«»"“”]/.test(said)) return null;
  const t = String(said).trim();
  const flat = words(t).replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (ask.what === 'trilist') { const hit = Tri.pickList(t, ask.lists); return hit.length === 1 && flat.split(' ').length <= 8 && !/\?/.test(t) ? { list: hit[0].id } : null; }
  if (ask.what !== 'tri' && ask.what !== 'triwho') { // une ligne qui ressemble, ou « seulement Mes Dépenses ? »
    if (ask.what === 'triline' && /^(?:(?:oui|non) )?(?:c est (?:bien )?)?la meme(?: ligne)?$/.test(flat)) return { no: true };
    if (refuses(t)) return { no: true };
    return readAssent(t) || (ask.what === 'triline' ? /^(?:(?:oui|non) )?(?:c (?:en )?est une autre|(?:ajoute(?:r|s)?(?: la)? )?quand meme)$/ : ONLY_SPEND).test(flat) ? { yes: true } : null;
  }
  if (/\?/.test(t)) return null;
  if (ask.what === 'tri' && !ask.fields.after && ONLY_SPEND.test(flat)) return { only: true };
  const { spec } = Tri.readShare(t);
  if (spec) return { spec }; // « oui, mais en 6 » : relu, jamais écrit d'office
  if (ask.what === 'triwho') return NOT_A_NAME.test(flat) || refuses(t) || Tri.people(t, ask.list).unknown ? null : { spec: { names: t, mine: true } };
  const other = /^(?:non[\s,]*)?(?:plut[oô]t\s+)?(?:dans|sur)\s+(?:(?:le|mon|notre)\s+)?(?:tricounts?\s+)?(.+)$/iu.exec(t);
  if (other) { const hit = Tri.pickList(other[1], ask.lists); return hit.length === 1 ? { list: hit[0].id } : null; }
  return readAssent(t) && !refuses(t) ? { yes: true } : null;
}

// sa part à écrire dans Mes Dépenses, null quand tout est pour lui
const same = (a, b) => Math.round(Number(a) * 100) === Math.round(Number(b) * 100);
const partOf = (f) => (same(f.tri.mine, f.amount) ? null : f.tri.mine);

class Chat {
  constructor(now) { Object.assign(this, { now, last_: null, log: [], ask: null, undone: [], news: [], tried: null, last: null, near: false }); }
  // done : le dernier geste, annulé par « annule » tout court ; log : les autres, un jour, par « annule la dernière dépense »
  get done() { return this.last_; }
  set done(x) {
    this.last_ = x;
    if (x && !this.log.includes(x)) this.log = [...this.log, Object.assign(x, { at: +this.now() })].slice(-10);
  }
}

class SpendSay {
  /** tricount : lib/tricount-write.js ; changed() : une dépense vient d'entrer dans Mes Dépenses ou d'en sortir ; tell(chat) : la page relit ce qui est fait et demandé */
  constructor({ spending, undo, client, tricount = null, bankBox = null, bin = null, changed = () => {}, tell = () => {}, now = () => new Date() }) {
    Object.assign(this, { spending, spendUndo: undo, client, tricount, changed, tell, now });
    this.change = new SpendChange(this);
    this.drop = bin && new SpendDrop(this, bin); // supprimer, remettre
    this.line = new SpendLine(this); // sa ligne d'un Tricount, retirée ou corrigée
    this.paid = bankBox && new SpendPaid(this, bankBox); // ce qu'est un paiement de sa banque
    this.chats = new Map(); // conversation → { ask, done, undone, news, tried, last (la dépense qu'il vient de dire) }
  }
  _chat(id) {
    let st = this.chats.get(id);
    if (!st) { st = new Chat(this.now); this.chats.set(id, st); }
    if (this.chats.size > 200) this.chats.delete(this.chats.keys().next().value);
    return st;
  }

  /** Un message de l'utilisateur (tapé, dicté, ou une réponse touchée) */
  take(chat, text) {
    const st = this.chats.get(chat);
    const near = Boolean(st?.near); // le message d'avant parlait d'une dépense : « c'était samedi » parle d'elle
    if (st) st.near = false;
    const run = this._take(chat, text, near);
    if (!run) return null;
    // la réponse a déjà commencé : une panne imprévue se dit, elle n'arrête pas Cortex. Le journal n'a ni nom ni montant
    const broken = (e) => { console.error(`dépense dite : ${e?.name} ${e?.code || ''} ${String(e?.stack || '').split('\n')[1]?.trim() || ''}`); this.tell(chat); return 'Cortex a eu un problème et ne sait pas si c\'est fait : regarde l\'onglet « Dépenses » avant de recommencer.'; };
    return Object.assign(async () => { let line; try { line = await run(); } catch (e) { line = broken(e); } this._chat(chat).near = true; return line; }, run.maybe ? { maybe: () => run.maybe().catch((e) => { broken(e); return false; }) } : {});
  }
  _take(chat, text, near) {
    const st = this.chats.get(chat);
    const ask = st?.ask && +this.now() - st.ask.at < ASK_MS ? st.ask : null;
    const done = st?.done;
    const flat = words(text).replace(/[.!?]+$/, '').trim();
    if (done && /^(?:non )?annule(?:r|s)?(?: la| le| ca)?$/.test(flat)) return () => this.undo(done.id).then((r) => r.line, (e) => e.message);
    if (st) { st.ask = null; if (!done?.busy) st.done = null; } // autre chose : la question et « Annuler » ne valent plus
    const tri = this.tricount ? Tri.splitTri(text) : null;
    if (ask && this.change.asked(ask)) {
      const got = this.change.answer(chat, ask, text);
      if (got) return got;
    } else if (ask) {
      const said = TRI_ASKS.has(ask.what) ? readTri(ask, text) : null;
      if (said?.yes && ask.unheard) return async () => { st.ask = { ...ask, unheard: false, at: +this.now() }; this.tell(chat); return ask.text; };
      if (said) return () => this._triAnswer(chat, ask, said);
      if (STOP.test(flat) || (ask.what !== 'share' && refuses(text))) return ask.what === 'triline' ? () => this._triAnswer(chat, ask, { no: true }) : async () => { this.tell(chat); return ask.fields.after ? 'D\'accord, rien n\'est écrit dans le Tricount.' : 'Rien n\'a été ajouté.'; };
      const got = TRI_ASKS.has(ask.what) ? null : readAnswer(ask, text);
      if (got) return () => this._answer(chat, ask, got);
      // « et mets-la dans le Tricount Vacances », avant d'avoir répondu : la question reste
      if (tri && !tri.text && !ask.fields.tri && ask.what !== 'same') return () => this._next(chat, { ...ask.fields, tri });
      // un oui mal entendu ne vaut pas un oui : redemandé
      if (ask.what === 'tri' && (ask.tries || 0) < 2 && (heardYes(text) || garbled(text))) return async () => { st.ask = { ...ask, at: +this.now(), tries: (ask.tries || 0) + 1 }; this.tell(chat); return `Dis oui ou non. ${ask.text}`; };
      // « ok », « je valide » ne répond pas à « combien ? », et ne vaut pas non plus pour une carte d'avant : la question reste
      if (readAssent(text)) return async () => { st.ask = ask; this.tell(chat); return ask.text; };
    }
    if (tri && !tri.text && this.tricount.on()) { // « mets ça dans le Tricount Vacances », juste après une dépense
      const last = st?.last && +this.now() - st.last.at < ASK_MS ? st.last : null;
      if (last && (tri.verb || !/\?/.test(text))) return () => (last.refund && this.paid?.back.on() ? this.paid.back.after(chat, last, tri) : this._after(chat, last, tri));
      if (tri.verb) return async () => { this.tell(chat); return 'Je n\'ai rien écrit : je ne sais pas de quelle dépense tu parles. Dis-la avec son montant, par exemple « ajoute 12 € de pain, et mets-le dans le Tricount ».'; };
    }
    // « … c'est moi qui rembourse Basile, il avait payé sur Tricount » : ce qu'est ce paiement, même si le mot y est
    const about = { last: st?.last || null, near, done };
    const fix = this.line.read(chat, text, about) || this.drop?.read(chat, text, about) || this.paid?.read(chat, text, about) || (tri ? null : this.change.read(chat, text, about));
    if (fix) {
      const { maybe } = fix;
      if (maybe) fix.maybe = async () => { const mine = await maybe(); if (!mine && (ask || done)) this.tell(chat); return mine; };
      return fix;
    }
    const order = readOrder(tri ? tri.text : text);
    if (order && tri) order.tri = tri;
    if (!order) { if (ask || done) this.tell(chat); return null; }
    return () => this._order(chat, order, bare(text));
  }

  /** Le raccourci de Siri vient d'être relancé (lib/siri.js) : une question qui attend un oui n'a peut-être pas été entendue, elle est relue avant qu'un oui compte */
  unheard(chat) { const ask = this.chats.get(chat)?.ask; if (ask && (ask.confirm || TRI_ASKS.has(ask.what))) ask.unheard = true; }

  /** Une phrase de l'assistant (lib/spend-proposal.js), lue comme les siennes, toujours redite avant → { kind, run, … } ou null */
  proposed(chat, text) {
    const last = this.chats.get(chat)?.last || null;
    const about = { last, near: true, check: true };
    const line = this.line.read(chat, text, about);
    if (line) return { kind: 'line', run: line };
    const drop = this.drop && readDrop(text, this.now()) && this.drop.read(chat, text, about);
    if (drop) return { kind: 'drop', run: drop };
    const paid = this.paid?.read(chat, text, about);
    if (paid) return { kind: 'paid', run: paid };
    const change = this.change.read(chat, text, about);
    if (change) return { kind: 'change', run: change };
    const order = readOrder(text);
    if (!order || order.many) return null;
    const p = Parse.parseExpense(order.text, this.now(), {});
    return p.amount == null ? null : { kind: 'add', order: p, run: () => this._order(chat, { ...order, check: true }, bare(text)) };
  }

  async _order(chat, order, key) {
    if (!this.client.status().connected) return 'Mes Dépenses n\'est pas branché : je n\'ai rien ajouté. Branche-le dans Réglages, « Mes Dépenses, Tricount ».';
    if (order.many && !order.share) return 'Je n\'ai rien ajouté : je prends une dépense à la fois. Redis-les l\'une après l\'autre.';
    const { tri } = order;
    if (tri && order.share && !tri.spec) { const { spec, rest } = Tri.readShare(order.text); if (spec) { tri.spec = spec; order.text = rest; } } // « 40 € de pizza à deux »
    const st = this._chat(chat);
    // la même phrase après un essai sans réponse : le même numéro, que Mes Dépenses retrouve s'il est arrivé
    const again = st.tried?.key === key && +this.now() - st.tried.at < ASK_MS ? st.tried : null;
    if (again && !order.check) return this._add(chat, again.fields, key, again.id);
    let remote;
    try { remote = await this.spending._remote(); } catch (e) { return `Je n'ai rien ajouté : ${e.message}`; }
    const names = remote.categories.map((c) => c.name).filter((c) => !isIncome(c) && !INSIDE.test(c));
    const now = this.now();
    const p = Parse.parseExpense(order.text, now, { categories: names.map((name) => ({ name })) });
    // « ce midi », dit à 1 h du matin : la journée qui vient de finir
    if (p.date === Parse.ymd(now) && night.isNight(now) && night.isNear(order.text)) p.date = Parse.ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + night.offsets(now).lived));
    const said = p.desc.replace(/^(?:pour\s+)?ma part(?:\s+d[eu])?(?:\s+|$)/iu, '').replace(/\s+,/g, ',').trim();
    const { shop, thing } = tri ? Tri.thingOf(said) : {};
    const desc = tri ? shop : said;
    if (tri) tri.desc = thing;
    return this._next(chat, { amount: order.many ? null : p.amount, desc, date: p.date, category: p.category, share: order.share ? undefined : null, names, anyway: [], key, ...(order.check ? { check: true } : {}), ...(tri ? { tri } : {}) });
  }
  // ce qui manque, une chose à la fois ; plus rien : elle part
  async _next(chat, f) {
    if (f.amount == null) return this._ask(chat, f, 'amount', 'Combien, en tout ?');
    if (!f.desc) return this._ask(chat, f, 'desc', `${euro(f.amount)}, c'était pour quoi ?`);
    if (!f.date) return this._ask(chat, f, 'date', 'C\'était quel jour ?', ['Aujourd\'hui', 'Hier']);
    if (!f.category) {
      const { expenses } = await this.spending._remote().catch(() => ({ expenses: [] }));
      const pick = pickCategory({ name: f.desc, amount: f.amount }, { expenses, categories: f.names });
      if (pick.category && pick.from !== 'usual') f.category = pick.category;
      else return this._ask(chat, f, 'category', `« ${f.desc} », dans quelle catégorie ?`, [...new Set([pick.category, ...f.names])].filter(Boolean).slice(0, 6));
    }
    if (f.tri && !f.tri.ok) return this._tri(chat, f);
    if (f.share === undefined) return this._ask(chat, f, 'share', `Sur ${euro(f.amount)}, ta part, c'est combien ?`, ['Tout est pour moi', 'La moitié']);
    if (f.check) return this.change._ask(chat, { yes: () => this._add(chat, { ...f, check: false }, f.key, hex()) }, 'yesno', `J'ajoute à Mes Dépenses : ${[clean(f.desc, 60), euro(f.amount), f.share == null ? '' : `ta part ${euro(f.share)}`, this._day(f.date), f.category].filter(Boolean).join(', ')} ?`, ['Oui', 'Non']);
    return this._add(chat, f, f.key, hex());
  }
  _ask(chat, fields, what, text, choices = []) {
    this._chat(chat).ask = { id: crypto.randomBytes(6).toString('hex'), at: +this.now(), what, text, choices, fields, names: fields.names };
    this.tell(chat);
    return text;
  }
  async _answer(chat, ask, got) {
    const f = { ...ask.fields, ...got };
    if (ask.what !== 'same') return this._next(chat, f);
    if (got.same && f.tri?.ok && ask.one) return this._line(chat, { ...f, after: { id: ask.one } }); // la banque l'y avait déjà mise : la ligne part d'elle
    if (got.same) { this.tell(chat); return 'D\'accord, je n\'ai rien ajouté.'; }
    return this._add(chat, { ...f, anyway: [...f.anyway, ...ask.shown] }, f.key, ask.entry);
  }

  async _add(chat, f, key, id) {
    const st = this._chat(chat);
    const share = f.tri ? partOf(f) : f.share;
    const fields = { amount: String(f.amount).replace('.', ','), desc: f.desc, date: f.date, category: f.category, note: '', anyway: f.anyway, ...(share == null ? {} : { shared: true, myShare: String(share).replace('.', ','), ...(f.tri ? { sharedWith: f.tri.title } : {}) }) };
    let r;
    try { r = await this.spending.add(id, fields); } catch (e) {
      st.tried = null;
      if (e.maybe?.length) { // la question que pose aussi la fenêtre « Ajouter une dépense »
        const list = e.maybe.map((x) => `« ${x.desc} », ${euro(x.amount)}, ${this._day(String(x.date).slice(0, 10))}`).join(' ; ');
        const said = this._ask(chat, f, 'same', `Pas encore ajoutée. Il y a déjà ${list} dans Mes Dépenses. Je l'ajoute quand même ?`, ['Ajouter quand même', 'C\'est la même']);
        Object.assign(st.ask, { shown: e.maybe.map((x) => x.id), entry: id, one: e.maybe.length === 1 && same(e.maybe[0].amount, f.amount) ? e.maybe[0].id : null });
        return said;
      }
      if (e.unsure) { st.tried = { key, fields: f, id, at: +this.now() }; return `${e.message} Redis la même phrase dans une minute : elle ne sera pas ajoutée deux fois.`; }
      return `Je n'ai rien ajouté${f.tri ? ', ni dans Mes Dépenses ni dans le Tricount' : ''} : ${e.message}`;
    }
    st.tried = null;
    const kept = this.spendUndo.keep('said', id, r, LOG_MS);
    const x = r.expense;
    const line = `${r.already ? 'Déjà ajoutée' : 'Ajoutée'} à Mes Dépenses : ${[x.desc, euro(x.amount), x.myShare == null ? '' : `ta part ${euro(x.myShare)}`, this._day(x.date), x.category].filter(Boolean).join(', ')}`;
    st.news.push('Cortex a ajouté lui-même à Mes Dépenses la dépense que l\'utilisateur vient de lui dicter, et le lui a dit');
    st.last = { id: x.id, token: kept.undo || null, at: +this.now() };
    if (kept.undo) st.done = { id: crypto.randomBytes(8).toString('hex'), chat, token: kept.undo, title: x.desc, line };
    if (f.tri) return this._line(chat, f, line);
    this.changed();
    this.tell(chat);
    return line;
  }
  // ---------- et dans le Tricount ----------
  /** « … et mets-la aussi dans le Tricount Vacances » : last, la dépense qu'il vient de dire */
  async _after(chat, last, tri) {
    if (last.uuid) { this.tell(chat); return `Je n'ai rien écrit de plus : elle est déjà dans le Tricount ${last.title}.`; }
    let cur;
    try { ({ cur } = await this.spendUndo.money._current(last.id)); } catch (e) { return `Je n'ai rien écrit dans le Tricount : ${e.message}`; }
    if (!cur) return 'Je n\'ai rien écrit dans le Tricount : cette dépense n\'est plus dans Mes Dépenses.';
    const e = shown(cur);
    return this._tri(chat, { amount: e.amount, desc: e.desc, date: e.date, category: e.category, names: [], anyway: [], tri: { ...tri, desc: Tri.thingOf(e.desc).thing }, after: { id: e.id, rev: e.rev, share: e.myShare } });
  }
  /** Quel Tricount, pour qui, puis la relecture : rien n'est écrit avant son oui */
  async _tri(chat, f) {
    const tri = { ...f.tri, desc: f.tri.desc || Tri.thingOf(f.desc).thing }; // un nom donné après une question
    f = { ...f, tri };
    const lists = this.tricount._lists();
    if (!lists.length) return this._only(chat, f, 'aucun Tricount où écrire n\'est branché à Cortex');
    const hit = tri.list ? lists.filter((l) => l.id === tri.list) : Tri.pickList(tri.name, lists);
    if (hit.length !== 1) {
      const some = (hit.length ? hit : lists).slice(0, 6);
      const titles = some.map((l) => clean(l.title, 60));
      const said = this._ask(chat, f, 'trilist', `${!hit.length && tri.name ? `Je ne trouve pas de Tricount « ${clean(tri.name, 40)} ». ` : ''}Dans quel Tricount : ${either(titles)} ?`, titles);
      this._chat(chat).ask.lists = some;
      return said;
    }
    try { await this.tricount.tricount.refresh(hit[0].id); } catch (e) { return this._only(chat, f, e.message); }
    const list = this.tricount._lists().find((l) => l.id === hit[0].id);
    if (!list) return this._only(chat, f, 'ce Tricount ne se lit plus');
    const to = Tri.sharesFor(tri.spec, list, [...this.tricount.tricount.entries(list.id)], tri.desc);
    if (to.ask) {
      const said = this._ask(chat, { ...f, tri: { ...tri, list: list.id } }, 'triwho', to.ask, ['Tout le monde']);
      this._chat(chat).ask.list = list;
      return said;
    }
    const shares = split(Math.round(f.amount * 100), to.weights, [list.me, ...list.members.map((m) => m.uuid).filter((u) => u !== list.me)]);
    const next = { ...f, tri: { ...tri, list: list.id, title: clean(list.title, 60), shares, mine: (shares[list.me] || 0) / 100, how: `${Tri.shareSaid(shares, list, round)}${to.like == null ? '' : to.like ? `, comme « ${clean(to.like, 60)} »` : ', comme la dernière fois'}`, who: list } };
    const part = partOf(next);
    const day = this._day(f.date);
    const mine = f.after ? (same(part ?? f.amount, f.after.share ?? f.amount) ? '' : ` Dans Mes Dépenses, ta part passe à ${round(next.tri.mine)}.`) : ` Dans Mes Dépenses, ${part == null ? 'tout est pour toi' : `ta part : ${round(part)}`}.`;
    const said = this._ask(chat, next, 'tri', `${clean(tri.desc, 80)}, ${round(f.amount)}${day === 'aujourd\'hui' ? '' : `, ${day}`}, Tricount ${next.tri.title}, payé par toi, ${next.tri.how}.${mine} Je valide ?`, ['Je valide', ...(f.after ? [] : ['Seulement Mes Dépenses']), 'Non']);
    this._chat(chat).ask.lists = lists;
    return said;
  }
  _only(chat, f, why) {
    const w = String(why).replace(/[\s.]+$/, '');
    if (f.after) { this.tell(chat); return `Je n'ai rien écrit dans le Tricount : ${w}.`; }
    return this._ask(chat, f, 'only', `Rien n'est encore ajouté : ${w}. Je la mets seulement dans Mes Dépenses ?`, ['Oui', 'Non']);
  }
  async _triAnswer(chat, ask, got) {
    const f = ask.fields;
    if (ask.what === 'triline') {
      if (got.yes) return this._line(chat, { ...f, tri: { ...f.tri, anyway: [...(f.tri.anyway || []), ...ask.shown] } }, ask.first);
      this.tell(chat);
      return `D'accord, rien de plus dans le Tricount ${f.tri.title}. Dans Mes Dépenses, elle y est.`;
    }
    if (got.no) { this.tell(chat); return 'Rien n\'a été ajouté.'; }
    if (got.only || ask.what === 'only') return this._next(chat, { ...f, tri: null, share: null });
    if (!got.yes) return this._tri(chat, { ...f, tri: { ...f.tri, ...got } });
    const sure = { ...f, tri: { ...f.tri, ok: true } };
    return f.after ? this._line(chat, sure) : this._add(chat, sure, f.key, hex());
  }
  /** La ligne du Tricount, après son oui ; la dépense est déjà dans Mes Dépenses (first : ce qui vient d'en être dit) */
  async _line(chat, f, first = '') {
    const st = this._chat(chat);
    const { tri } = f;
    const at = +this.now();
    const id = f.after ? f.after.id : st.last.id;
    const token = st.last?.id === id ? st.last.token : null;
    const last = { id, token, at };
    st.last = last;
    const said = first ? `${first}. ` : '';
    let r;
    try { r = await this.tricount.add({ id: hex(), from: `spend:${id}`, list: tri.list, desc: tri.desc, amount: f.amount, date: f.date, shares: tri.shares, anyway: tri.anyway || [] }); } catch (e) {
      this.changed();
      if (e.maybe?.length) {
        const list = e.maybe.slice(0, 3).map((x) => `« ${clean(x.desc, 60)} », ${euro(x.amount)}, ${this._day(String(x.date).slice(0, 10))}, payé par ${x.payer ? clean(x.payer, 40) : 'toi'}`).join(' ; ');
        const text = `Pas encore dans le Tricount ${tri.title} : il y a déjà ${list}. Je l'ajoute quand même ?`;
        this._ask(chat, f, 'triline', text, ['Ajouter quand même', 'C\'est la même']);
        Object.assign(st.ask, { shown: e.maybe.map((x) => x.uuid), first });
        return said + text;
      }
      this.tell(chat);
      if (e.unsure) return `${said}Dans le Tricount ${tri.title}, je ne sais pas : ${e.message} Dis « mets-la dans le Tricount ${tri.title} ».`;
      return `${said}Dans le Tricount ${tri.title}, rien n'est écrit : ${e.message}`;
    }
    // sa part dans Mes Dépenses, une fois la ligne écrite
    let part = '';
    if (f.after) {
      try {
        const now = f.after.rev ? { rev: f.after.rev, myShare: f.after.share } : shown((await this.spendUndo.money._current(id)).cur);
        const mine = partOf(f);
        if (!same(mine ?? f.amount, now.myShare ?? f.amount)) {
          const { expense } = await this.spendUndo.money.edit(id, { base: now.rev, set: mine == null ? { myShare: null } : { myShare: String(mine).replace('.', ','), sharedWith: tri.title } });
          this.spendUndo.renew(token, expense);
          part = `. Dans Mes Dépenses, ta part est maintenant ${round(tri.mine)}`;
        }
      } catch (e) { part = `. Dans Mes Dépenses, ta part n'a pas changé : ${e.message || 'elle n\'y est plus'}`; }
    }
    const line = `${said}${first ? 'Et ajoutée' : 'Ajoutée'} au Tricount ${tri.title} : ${clean(r.desc, 80)}, ${round(r.amount)}, ${Tri.shareSaid(r.shares, tri.who, round)}${r.differs ? '. Tricount n\'a pas gardé exactement ce que tu as dit : regarde la ligne' : ''}${part}`;
    st.news.push('puis il a écrit la ligne dans le Tricount, après le oui de l\'utilisateur');
    st.last = { ...last, uuid: r.uuid, title: tri.title };
    st.done = token || r.undo ? { id: crypto.randomBytes(8).toString('hex'), chat, token, uuid: r.undo ? r.uuid : null, list: tri.title, title: f.desc, line } : null;
    this.changed();
    this.tell(chat);
    return line;
  }
  _day(ymd) {
    const now = this.now();
    const back = (n) => Parse.ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
    return ymd === back(0) ? 'aujourd\'hui' : ymd === back(1) ? 'hier' : whenOf({ start: ymd + 'T12:00:00', allDay: true }, now).split(',')[0];
  }

  // ---------- la page ----------
  /** « Annuler » : son bouton, ou « annule » → { ok, line } ; null : ce numéro n'est pas d'ici */
  has(id) { return [...this.chats.values()].some((st) => st.done?.id === id); }
  async undo(id) {
    const [chat, st] = [...this.chats].find(([, x]) => x.done?.id === id) || [];
    if (!st) throw Object.assign(new Error('Trop tard pour annuler d\'ici : supprime-la dans l\'onglet « Dépenses ».'), { status: 404 });
    const { done } = st;
    if (done.busy) throw Object.assign(new Error('L\'annulation est déjà en cours.'), { status: 409 });
    done.busy = true;
    const stay = (e, message) => { done.busy = false; st.done ||= done; this.changed(); this.tell(chat); throw Object.assign(new Error(message), { status: e.status || 502 }); };
    // le Tricount d'abord : tout le groupe le voit. Déjà retirée là-bas : il reste la dépense
    if (done.undo) { // une correction, un paiement rangé
      let line;
      try { line = await done.undo(); } catch (e) { stay(e, e.current ? 'Cette dépense a changé depuis : je n\'y ai pas touché. Regarde-la dans l\'onglet « Dépenses ».' : `Rien n'est annulé : ${e.message}`); }
      return this._undone(chat, st, done, line);
    }
    const tri = done.list ? `le Tricount ${done.list}` : '';
    if (done.uuid) {
      try { await this.tricount.undo(done.uuid); } catch (e) { if (!e.done) stay(e, `Rien n'est annulé. Dans ${tri} : ${e.message}${done.token ? ' Dans Mes Dépenses, elle y est toujours.' : ''}`); }
      Object.assign(done, { uuid: null, out: true, line: `Retirée du Tricount ${done.list}. Toujours dans Mes Dépenses : ${done.title}` });
      if (st.last?.id && st.last.title === done.list) st.last = { id: st.last.id, token: st.last.token, at: st.last.at };
    }
    if (done.token) {
      try { await this.spendUndo.undo(done.token); } catch (e) { stay(e, done.out ? `Retirée du Tricount ${done.list}, mais toujours dans Mes Dépenses : ${e.message}` : e.message); }
      if (st.last?.token === done.token) st.last = null;
      if (st.ask?.what === 'triline') st.ask = null;
    }
    const line = `Annulé : ${done.title} n'est plus dans ${!done.token ? `${tri}. Dans Mes Dépenses, elle y est toujours` : done.out ? `Mes Dépenses ni dans ${tri}` : tri ? `Mes Dépenses. Dans ${tri}, retire la ligne dans l'appli Tricount` : 'Mes Dépenses'}`;
    return this._undone(chat, st, done, line);
  }
  _undone(chat, st, done, line) {
    st.log = st.log.filter((x) => x !== done);
    if (st.done === done) st.done = null; // une autre ajoutée pendant ce temps garde son « Annuler »
    st.undone = [...st.undone, { id: done.id, line }].slice(-10);
    st.news.push(done.undo ? 'l\'utilisateur l\'a annulé' : 'l\'utilisateur l\'a annulée');
    this.changed();
    this.tell(chat);
    return { ok: true, line };
  }
  /** Ce que la page montre sous la réponse : v, de lib/direct-run.js, et ce qui vient d'ici (public/direct.js) */
  with(chat, v) {
    const st = this.chats.get(String(chat || ''));
    if (!st) return v;
    const { done, ask } = st;
    return { ...v,
      done: [...(v.done || []), ...(done ? [{ id: done.id, type: 'spend', line: done.line, title: done.title, undo: true, ready: true, ...(done.busy ? { busy: true } : {}) }] : [])],
      undone: [...(v.undone || []), ...st.undone],
      ask: v.ask || (ask && ask.choices.length ? { id: ask.id, what: ask.what, text: ask.text, title: '', choices: ask.choices.map((label) => ({ label })) } : null) };
  }
  /** Pour l'assistant, une fois : ni nom, ni montant */
  news(chat) { const st = this.chats.get(chat); const n = st ? st.news.join(' ; ') : ''; if (st) st.news = []; return n; }
}

module.exports = { SpendSay, readOrder, readAnswer, readTri, digits, MAX_ORDER };
