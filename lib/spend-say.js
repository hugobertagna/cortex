// « Ajoute 12 € de resto ce midi » : une dépense ajoutée à Mes Dépenses par les mots de l'utilisateur, tapés ou dictés à
// l'assistant. Sa phrase, avec son montant, vaut son clic sur « Ajouter ».
// - Lue ici, sans modèle, et avant lui : aucun outil de l'assistant n'écrit une dépense, donc un mail, une page ou un
//   document ne le peut pas non plus. Rien de ce qui est dit là ne part à Claude (`own` de lib/chats.js).
// - Même chemin que « Ajouter une dépense » (public/spend-parse.js, `add` de lib/spending.js), donc même contrôle des
//   doublons, et « Annuler » pendant dix minutes (lib/spend-undo.js).
// - Un ordre seulement, et rien d'autre dans la phrase (`readOrder`). Un doute (montant, jour, nom, catégorie, ta part, une
//   dépense qui ressemble) : une question, rien d'écrit avant la réponse.
// take(chat, texte) → null : ce message n'est pas pour lui ; sinon une fonction qui le fait et rend ce que Cortex dit. Tant
//   qu'elle n'est pas appelée, rien n'est lu dans Mes Dépenses, écrit ni dit : c'est là que lib/routes/siri.js l'arrête pour un
//   iPhone qui n'a pas droit à l'argent (`shutSpend` de lib/siri.js, à la place de `spendSay` dans le ctx de lib/routes/ai.js).
// En mémoire : Cortex redémarré, la question et « Annuler » sont oubliés ; la dépense, elle, reste dans Mes Dépenses.
'use strict';
const crypto = require('crypto');
const Parse = require('../public/spend-parse');
const { pickCategory, isIncome, INSIDE } = require('./spend-sense');
const night = require('./night');
const { whenOf } = require('./direct');
const { readAssent, refuses } = require('./assent');

const ASK_MS = 10 * 60e3;
const MAX_ORDER = 160;
const MAX_ANSWER = 80; // les deux vérifiés avant toute lecture
const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const words = (s) => Parse.fold(s).replace(/['’-]/g, ' ').replace(/\s+/g, ' ').trim();
const bare = (s) => words(s).replace(/[^a-z0-9€,. ]/g, '');

// ---------- « douze euros cinquante » ----------
const UNITS = Object.fromEntries('zero un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize'.split(' ').map((w, i) => [w, i]));
const TENS = { vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, septante: 70, huitante: 80, octante: 80, nonante: 90 };
const NUM = `(?:${[...Object.keys(UNITS), 'une', ...Object.keys(TENS), 'cents?', 'mille'].join('|')})`;
const SAID = `${NUM}(?:(?: et | ?- ?| )${NUM}){0,9}`; // « mille neuf cent quatre-vingt-dix-neuf » en a sept
function valueOf(said) {
  let sum = 0; let cur = 0;
  for (const w of said.split(/[\s-]+/)) {
    if (w === 'mille') { sum += (cur || 1) * 1000; cur = 0; } else if (/^cents?$/.test(w)) cur = (cur || 1) * 100;
    else if (/^vingts?$/.test(w) && cur % 100 === 4) cur += 76; // quatre-vingts
    else cur += TENS[w] ?? UNITS[w === 'une' ? 'un' : w] ?? 0;
  }
  return sum + cur;
}
const TAIL = new RegExp(`(\\d+)\\s*(?:€|euros?)\\s+(?:et\\s+)?(${SAID})(?![\\p{L}\\d])(?!\\s*(?:€|euros?))`, 'giu');
const HEAD = new RegExp(`(?<![\\p{L}\\d-])(${SAID})(?=\\s*(?:€|euros?|centimes?)(?!\\p{L}))`, 'giu');
// espaces réduits et suites bornées : le temps suit la longueur du texte, et rien n'est lu au-delà d'un ordre
const digits = (text) => (text.length > MAX_ORDER ? text : text.replace(/\s+/g, ' ')
  .replace(HEAD, (m) => String(valueOf(m.toLowerCase())))
  .replace(TAIL, (m, euros, said) => { const v = valueOf(said.toLowerCase()); return v > 9 && v < 100 ? `${euros},${v} €` : m; })
  .replace(/(\d+)\s*(?:€|euros?)\s+et\s+(\d{1,2})(?:\s*(?:centimes?|cts?))?(?![\p{L}\d,.])/giu, (m, e, c) => `${e},${c.padStart(2, '0')} €`));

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

class SpendSay {
  /** changed() : une dépense vient d'entrer dans Mes Dépenses ou d'en sortir ; tell(chat) : la page relit ce qui est fait et demandé */
  constructor({ spending, undo, client, changed = () => {}, tell = () => {}, now = () => new Date() }) {
    Object.assign(this, { spending, spendUndo: undo, client, changed, tell, now });
    this.chats = new Map(); // conversation → { ask, done, undone, news, tried }
  }
  _chat(id) {
    let st = this.chats.get(id);
    if (!st) { st = { ask: null, done: null, undone: [], news: [], tried: null }; this.chats.set(id, st); }
    if (this.chats.size > 200) this.chats.delete(this.chats.keys().next().value);
    return st;
  }

  /** Un message de l'utilisateur (tapé, dicté, ou une réponse touchée) */
  take(chat, text) {
    const st = this.chats.get(chat);
    const ask = st?.ask && +this.now() - st.ask.at < ASK_MS ? st.ask : null;
    const done = st?.done;
    const flat = words(text).replace(/[.!?]+$/, '').trim();
    if (done && /^(?:non )?annule(?:r|s)?(?: la| le| ca)?$/.test(flat)) return () => this.undo(done.id).then((r) => r.line, (e) => e.message);
    if (st) { st.ask = null; if (!done?.busy) st.done = null; } // autre chose : la question et « Annuler » ne valent plus
    if (ask) {
      if (STOP.test(flat) || (ask.what !== 'share' && refuses(text))) return async () => { this.tell(chat); return 'Rien n\'a été ajouté.'; };
      const got = readAnswer(ask, text);
      if (got) return () => this._answer(chat, ask, got);
      // « ok », « je valide » ne répond pas à « combien ? », et ne vaut pas non plus pour une carte d'avant : la question reste
      if (readAssent(text)) return async () => { st.ask = ask; this.tell(chat); return ask.text; };
    }
    const order = readOrder(text);
    if (!order) { if (ask || done) this.tell(chat); return null; }
    return () => this._order(chat, order, bare(text));
  }

  async _order(chat, order, key) {
    if (!this.client.status().connected) return 'Mes Dépenses n\'est pas branché : je n\'ai rien ajouté. Branche-le dans Réglages, « Mes Dépenses, Tricount ».';
    if (order.many && !order.share) return 'Je n\'ai rien ajouté : je prends une dépense à la fois. Redis-les l\'une après l\'autre.';
    const st = this._chat(chat);
    // la même phrase après un essai sans réponse : le même numéro, que Mes Dépenses retrouve s'il est arrivé
    const again = st.tried?.key === key && +this.now() - st.tried.at < ASK_MS ? st.tried : null;
    if (again) return this._add(chat, again.fields, key, again.id);
    let remote;
    try { remote = await this.spending._remote(); } catch (e) { return `Je n'ai rien ajouté : ${e.message}`; }
    const names = remote.categories.map((c) => c.name).filter((c) => !isIncome(c) && !INSIDE.test(c));
    const now = this.now();
    const p = Parse.parseExpense(order.text, now, { categories: names.map((name) => ({ name })) });
    // « ce midi », dit à 1 h du matin : la journée qui vient de finir
    if (p.date === Parse.ymd(now) && night.isNight(now) && night.isNear(order.text)) p.date = Parse.ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + night.offsets(now).lived));
    const desc = p.desc.replace(/^(?:pour\s+)?ma part(?:\s+d[eu])?(?:\s+|$)/iu, '').trim();
    return this._next(chat, { amount: order.many ? null : p.amount, desc, date: p.date, category: p.category, share: order.share ? undefined : null, names, anyway: [], key });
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
    if (f.share === undefined) return this._ask(chat, f, 'share', `Sur ${euro(f.amount)}, ta part, c'est combien ?`, ['Tout est pour moi', 'La moitié']);
    return this._add(chat, f, f.key, crypto.randomBytes(16).toString('hex'));
  }
  _ask(chat, fields, what, text, choices = []) {
    this._chat(chat).ask = { id: crypto.randomBytes(6).toString('hex'), at: +this.now(), what, text, choices, fields, names: fields.names };
    this.tell(chat);
    return text;
  }
  async _answer(chat, ask, got) {
    const f = { ...ask.fields, ...got };
    if (ask.what !== 'same') return this._next(chat, f);
    if (got.same) { this.tell(chat); return 'D\'accord, je n\'ai rien ajouté.'; }
    return this._add(chat, { ...f, anyway: [...f.anyway, ...ask.shown] }, f.key, ask.entry);
  }

  async _add(chat, f, key, id) {
    const st = this._chat(chat);
    const fields = { amount: String(f.amount).replace('.', ','), desc: f.desc, date: f.date, category: f.category, note: '', anyway: f.anyway, ...(f.share == null ? {} : { shared: true, myShare: String(f.share).replace('.', ',') }) };
    let r;
    try { r = await this.spending.add(id, fields); } catch (e) {
      st.tried = null;
      if (e.maybe?.length) { // la question que pose aussi la fenêtre « Ajouter une dépense »
        const list = e.maybe.map((x) => `« ${x.desc} », ${euro(x.amount)}, ${this._day(String(x.date).slice(0, 10))}`).join(' ; ');
        const said = this._ask(chat, f, 'same', `Pas encore ajoutée. Il y a déjà ${list} dans Mes Dépenses. Je l'ajoute quand même ?`, ['Ajouter quand même', 'C\'est la même']);
        Object.assign(st.ask, { shown: e.maybe.map((x) => x.id), entry: id });
        return said;
      }
      if (e.unsure) { st.tried = { key, fields: f, id, at: +this.now() }; return `${e.message} Redis la même phrase dans une minute : elle ne sera pas ajoutée deux fois.`; }
      return `Je n'ai rien ajouté : ${e.message}`;
    }
    st.tried = null;
    const kept = this.spendUndo.keep('said', id, r);
    const x = r.expense;
    const line = `${r.already ? 'Déjà ajoutée' : 'Ajoutée'} à Mes Dépenses : ${[x.desc, euro(x.amount), x.myShare == null ? '' : `ta part ${euro(x.myShare)}`, this._day(x.date), x.category].filter(Boolean).join(', ')}`;
    st.news.push('Cortex a ajouté lui-même à Mes Dépenses la dépense que l\'utilisateur vient de lui dicter, et le lui a dit');
    if (kept.undo) st.done = { id: crypto.randomBytes(8).toString('hex'), chat, token: kept.undo, title: x.desc, line };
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
    try { await this.spendUndo.undo(done.token); } catch (e) { done.busy = false; st.done ||= done; this.tell(chat); throw e; }
    const line = `Annulé : ${done.title} n'est plus dans Mes Dépenses`;
    if (st.done === done) st.done = null; // une autre ajoutée pendant ce temps garde son « Annuler »
    st.undone = [...st.undone, { id, line }].slice(-10);
    st.news.push('l\'utilisateur l\'a annulée');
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

module.exports = { SpendSay, readOrder, readAnswer, digits, MAX_ORDER };
