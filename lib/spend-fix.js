// « Le resto d'hier, c'était 18 € », « mets-le en Cadeaux », « ma part c'est 10 € » : une dépense déjà notée, corrigée par les
// mots de l'utilisateur. Du code pur, sans modèle, sans rien lire ni écrire : lib/spend-change.js cherche la dépense et la change.
//   readFix(phrase, now) → { target, set, old, strong, near } ou null (autre chose, ou pas tout compris : à l'assistant)
//     target : { it: true } (« le », « cette dépense ») ou { name, amount, date } : ce qui la désigne
//     set    : ce qui change : amount, share (nombre, 'half', 'none' = tout pour lui, 'ask'), parts (« en trois »), with, date, name, note,
//              category (ses mots : seul lib/spend-change.js connaît ses catégories)
//     old    : le montant d'avant, s'il le dit (« pas 15 ») : il doit être celui de la dépense
//     strong : la phrase parle sûrement d'une dépense ; sinon, pas trouvée, elle est laissée à l'assistant
//     loose  : un montant dit d'une dépense sans jour ni verbe : une vieille est à demander
//     near   : « c'était hier » : ne vaut que juste après une dépense dite
//   findSpends(lignes, target, …) → { hits, sure } : sure faux : ça y ressemble seulement, à demander
//   readPick(réponse, lignes, now) → la ligne choisie, ou null
// La phrase est lue de la fin vers le début, un changement à la fois ; ce qui reste doit désigner une dépense, et rien
// d'autre : un mot de trop (« si », « que », une négation, un autre ordre) et rien n'est lu.
'use strict';
const Parse = require('../public/spend-parse');
const { digits, bareDigits } = require('./said-numbers');
const { nameHeard } = require('./sounds');

const MAX = 200; // vérifié avant toute lecture
const words = (s) => Parse.fold(s).replace(/œ/g, 'oe').replace(/[^a-z0-9€]+/g, ' ').trim();
const re = (src) => new RegExp(src, 'iu');
const cents = (v) => Math.round(Number(v) * 100);

// ---------- la phrase, sans ses hésitations ----------
const EDGE = '(?!\\p{L})';
const FILL = new RegExp(`(?<![\\p{L}'’-])(?:euh+|heu+|hum+|hmm+|ben|bah|hein|enfin|en fait|en vrai|en réalité|du coup|finalement|au fait|plut[oô]t|voilà|là|pardon|désolée?|je me suis trompée?|j['’]ai fait une erreur|s['’ ]il te pla[iî]t|stp|svp|merci)${EDGE}[\\s,]*`, 'giu');
const HELLO = re(`^(?:(?:ok|okay|bon|alors|dis|tiens|cortex|salut|bonjour|et|oui|non|ah|oh|mais|attends?|écoute|donc)${EDGE}[\\s,]*)+`);
const POLITE = /^(?:est-ce que )?(?:tu (?:peux|pourrais|veux bien)|peux-tu|pourrais-tu|je (?:veux|voudrais)|il faut)\s+(?:me\s+|m['’])?/iu;
function tidy(said) {
  let t = String(said || '').normalize('NFC').trim();
  if (!t || t.length > MAX || /[\n«»"“”;<>]|https?:|@/.test(t)) return null;
  const no = /^(?:(?:ah|oh|euh|heu|mais)[\s,]+)*non(?!\p{L})/iu.test(t);
  t = t.replace(/[\s.!…]+$/, '').replace(/[.!…]+\s+/g, ', ').replace(/\s+/g, ' ').replace(FILL, ' ').replace(/\s+,/g, ',').replace(/^[\s,]+/, '').replace(HELLO, '');
  const asked = POLITE.exec(t);
  if (asked) t = t.slice(asked[0].length).replace(/\s*\?$/, '');
  if (/\?/.test(t)) return null;
  t = bareDigits(digits(t, { max: MAX }), { max: MAX }).replace(/\s+/g, ' ').replace(/[\s,]+$/, '').trim();
  return t && { t, no };
}

// ---------- ce qui change ----------
const PRICE = '(\\d{1,6}(?:[.,]\\d{1,2})?(?: ?(?:€|euros?(?!\\p{L}))(?: ?\\d{2}(?![\\d.,]))?)?|\\d{1,2} centimes?)';
function priceOf(s) {
  const m = /^(\d+)(?:[.,](\d{1,2}))? ?(€|euros?|centimes?)? ?(\d{2})?$/iu.exec(String(s).trim());
  if (!m || (m[2] && m[4])) return null;
  const v = /^c/i.test(m[3] || '') ? Number(m[1]) / 100 : Number(`${m[1]}.${(m[2] || m[4] || '0').padEnd(2, '0')}`);
  return v <= 1e6 ? v : null;
}
const EURO = /€|euro|centime/iu;
const SEP = '(?:^|[\\s,]+)(?:(?:et|mais|puis|donc|aussi|avec) )*';
const ITS = 'c[\'’](?:est|[ée]tait)';
const JUST = '(?:(?:en tout|au total|exactement|seulement|juste|que|bien) )*';
const PAID = `(?:(?:le|son) )?(?:(?:vrai|bon) )?(?:prix|montant|total),? (?:${ITS}|est|était|:)|${ITS}|(?:(?:ça|ca|il|elle) )?(?:m['’]a |nous a |a |avait )?(?:co[uû]t(?:[ée]e?|ait)|fait|faisait|valait)|j['’]ai pay[ée]|je l['’]ai pay[ée]e?|on a pay[ée]|(?:il )?y en avait pour`;
const OLD = `(?:[\\s,]+(?:et )?(?:pas|non(?: pas)?|au lieu de) (?:de )?${PRICE})?`;
const ENDS = '(?: (?:en tout|au total))?';
const AMOUNT = re(`${SEP}(?:${PAID}) ${JUST}${PRICE}${ENDS}${OLD}$`);
const AMOUNT_NOT = re(`${SEP}(?:ce n['’]|c['’])(?:est|[ée]tait) pas ${PRICE}[\\s,]+(?:mais )?(?:${ITS} )?${PRICE}$`);
const AMOUNT_TO = re(`[\\s,]+(?:à|a|pour|de .{1,20} à) ${JUST}${PRICE}${OLD}$`); // « … à 18 € », après « change », « mets-la »
const AMOUNT_BARE = re(`^${PRICE}${ENDS}${OLD}$`);
const AMOUNT_FIRST = re(`^(?:${PAID}) ${JUST}${PRICE}${ENDS}${OLD}[\\s,]+(?:pour |chez )?(?=(?:le|la|les|mon|ma|mes|au|aux)${EDGE}|l['’])`); // « c'était 18 €, le resto d'hier »
const HALF = 'la moitié|moitié|le tiers|un tiers|le quart|un quart|rien(?: du tout)?|tout|zéro';
const SHARE = re(`${SEP}(?:ma part(?: à moi)?,?(?: (?:${ITS}|est de|était de|est|était|fait|à|de))?|moi,? (?:${ITS})) ${JUST}(?:de )?(?:${PRICE}|(${HALF}))$`);
const SHARE_TO = re(`(?:^|[\\s,]+)ma part (?:du |de la |de l['’]|des |de |d['’])(.{2,60}?),? (?:${ITS}|est de|est|était|à) ${JUST}(?:de )?(?:${PRICE}|(${HALF}))$`); // « ma part du resto, c'est 10 € »
const MINE = re(`${SEP}(?:tout (?:est|était)|${ITS}(?: tout| que)?) pour moi(?: seule?| tout seul| toute seule)?$`);
const COUNT = { deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10 };
const WHO = '\\p{L}[\\p{L}\'’ -]{0,38}?';
const CUT = re(`${SEP}(?:${ITS} |on (?:l['’])?(?:a|avait) |(?:à |est |était ))?(?:partag[ée]e?r?|divis[ée]e?r?|coup[ée]e?r?)(?: (?:en|à|entre|par|pour) (${Object.keys(COUNT).join('|')}|[2-9]|10)(?: personnes)?)?(?: avec (${WHO}))?$`);
const DATE = re(`${SEP}(?:(?:la|sa) (?:bonne |vraie )?date,? (?:${ITS}|est|était)|${ITS}) (.{3,60})$`);
const DATE_TO = re('[\\s,]+(?:à (?:la date )?(?:de |du |d[\'’])?|au |pour )(.{3,60})$');
const CAT = '(\\p{L}[\\p{L}\\d /&\'’+-]{1,30})';
const OF_CAT = '(?:la |une |ma )?cat[ée]gorie ';
const CATEGORY = re(`${SEP}(?:(?:la|sa) cat[ée]gorie,? (?:${ITS}|est|:)|${ITS}|ça va|ca va|elle va|il va) (?:dans |en |du |de la |des |de l['’]|un |une |pour )?(${OF_CAT})?(?:les |la |le |l['’])?${CAT}$`);
const CATEGORY_TO = re(`^(.*)[\\s,]+(?:en|dans|comme|sous) (${OF_CAT})?(?:les |la |le |l['’]|mes )?${CAT}$`);
const NAMED = re(`${SEP}(?:le|son) (?:bon |vrai )?nom,? (?:${ITS}|est) (.{2,60})$`);

const dayOf = (s, now) => { // un jour, et rien d'autre
  const t = s.trim().replace(/^(?:le )?jour /, '');
  const p = Parse.parseExpense(t, now);
  return p.date && p.amount == null && !p.desc && Parse.marks(t, now).some((m) => m.what === 'date') ? p.date : null;
};
function dayRead(s, now) {
  const [a, b, more] = s.split(/[\s,]+(?:et )?(?:pas|au lieu (?:de|d['’]))\s+/iu);
  const day = !more && dayOf(a.replace(/,$/, ''), now);
  return day && (!b || dayOf(b, now)) ? day : null;
}
const shareOf = (price, word) => {
  if (price) return priceOf(price);
  const w = words(word);
  return /moitie/.test(w) ? 'half' : /tiers/.test(w) ? 3 : /quart/.test(w) ? 4 : /^(?:rien|zero)/.test(w) ? 0 : 'none';
};
const shareSet = (price, word) => { const v = shareOf(price, word); return v == null ? null : /tiers|quart/i.test(word || '') ? { parts: v } : { share: v }; };

// ---------- ce qui la désigne ----------
const VERB = re(`^(?:(le|la|les|l['’]|ça|ca) ?)?(?:re)?(?:corrige|change|modifie|rectifie|ajuste|mets|mettre|mettez|passe|range|classe|bascule|d[ée]place|reclasse|renomme|rebaptise)[rsz]?${EDGE}(?:-(?:moi|nous))?(-(?:le|la|les|l|ça|ca)${EDGE})?[\\s,]*`);
const THEN_PUT = /[\s,]+(?:et |puis )?(?:mets|passe|range|classe)[- ](?:la|le|les|ça|ca)$/iu; // « le resto, c'était 18 €, mets-le en Loisirs »
const PUTS = /^(?:(?:le|la|les|ça|ca) |l['’])?(?:re)?(?:mets|mettre|mettez)(?!\p{L})/iu;
const FIELD = /^(?:le|la|son|sa) (?:montant|prix|total|date|cat[ée]gorie|nom|part)(?!\p{L})(?: (?:de|du|des)(?!\p{L})| d['’])?[\s,]*/iu;
const A_SPEND = /^(?:(?:la|ma|mon|le|cette|cet|ce) |l['’])?(?:d[ée]pense|achat|paiement)(?!\p{L})(?: (?:de|du|des|chez|au|aux|à)(?!\p{L})| d['’])?[\s,]*/iu;
const IT = /^(?:la|le|l['’]|ça|ca|cela|celle[- ](?:là|la|ci)|celui[- ](?:là|la|ci)|(?:la|cette) dernière|le dernier)?$/iu;
const THE = /^(?:(?:pour|sur|chez|à) )?(?:(?:le|la|les|mon|ma|mes|au|aux|celle|celui|cette|cet|ce)(?!\p{L})|l['’])(?: (?:de|du|des)(?!\p{L})| d['’])?\s*/iu;
const NEW = /^(?:(?:un|une|du|des|de)(?!\p{L})|d['’]|\d)/iu; // « mets un resto à 12 € » : une nouvelle, pas celle-là
// ce qui parle d'autre chose que d'une dépense déjà notée : un mot, et la phrase n'est pas lue
const OTHER = new RegExp(`(?<![a-z0-9])(?:${[
  'agenda|calendrier|rendez|rdv|reunions?|taches?|devoirs?|rappels?|rappelle|notes?|listes?|journal|mails?|messages?|tricount|groupe|budgets?|plafond|objectif|epargne|livret|reveil|minuteur|alarme|fichiers?|documents?|profil|chauffage',
  'si|que|qu|qui|quand|pas|ne|n|jamais|sans|je|j|tu|il|elle|on|nous|vous|ils|elles|est|etait|ai|as|ont|sont|et|ou|mais|donc|comme|demain|prochaine?',
  'ajoute|rajoute|dis|dit|montre|envoie|reponds?|ecris|cherche|regarde|combien|annule|supprime|efface|retire|enleve|cree|ouvre|fais|achete|paye|rembours\\w*|virements?|revenus?|salaire|solde|total|mois|semaine|annee|depenses|tout|toutes',
].join('|')})(?![a-z0-9])`);

/** « le Burger King d'hier », « la dépense de 15 € » → { name, amount, date } ; { it: true } ; ou null */
function readTarget(text, now, { spend: told = false } = {}) { // told : « le paiement de … », déjà lu
  let s = text.replace(/^[\s,]+|[\s,]+$/g, '');
  const field = FIELD.exec(s);
  if (field) s = s.slice(field[0].length);
  const spend = A_SPEND.exec(s);
  if (spend) s = s.slice(spend[0].length);
  if (IT.test(s)) return { it: true, said: Boolean(spend) };
  if (NEW.test(s) && !field && !spend && !told) return null;
  s = s.replace(THE, '');
  const p = Parse.parseExpense(s, now);
  const date = Parse.marks(s, now).some((m) => m.what === 'date') ? p.date : null;
  const flat = words(p.desc);
  if (/,/.test(p.desc) || OTHER.test(flat) || flat.split(' ').length > 6 || (/\d ?(?:€|euro)/iu.test(p.desc))) return null;
  if (!flat && p.amount == null && !date) return null;
  return { name: p.desc, amount: p.amount, date, said: Boolean(spend) };
}

const RENAME = re(`^(?:tu )?(?:renomme[rsz]?|rebaptise[rsz]?)${EDGE}(.*?)\\s+(?:en|par) (.{2,60})$`);
const RENAME_IT = re(`^(?:renomme|rebaptise)-(?:la|le)(?: en)? (.{2,60})$`);
const NOTE_ON = re('^(?:ajoute|mets|écris|note)[rsz]?(?:-moi)? (?:(?:en|une|la|comme|dans la) )?note (?:à|a|sur|pour|dans|de) ((?:la |ma |cette )d[ée]pense[^:]{0,80}?) ?: ?(.{2,150})$');
const NOTE_IT = re('^(?:ajoute|mets)-lui (?:(?:en|une|la|comme) )?note ?:? (.{2,150})$');

// le dernier changement dit → { set, old, rest, to } ; to : il faut un verbe devant (« change … à 18 € »)
function lastChange(t, now) {
  let m;
  const cut = (x) => t.slice(0, x.index).trim();
  if ((m = SHARE_TO.exec(t))) { const set = shareSet(m[2], m[3]); return set && { set, rest: `${t.slice(0, m.index)} ${m[1]}`.trim(), part: true }; }
  if ((m = SHARE.exec(t))) { const set = shareSet(m[1], m[2]); return set && { set, rest: cut(m), part: true }; }
  if ((m = AMOUNT_NOT.exec(t))) return { set: { amount: priceOf(m[2]) }, old: priceOf(m[1]), rest: cut(m), euro: EURO.test(m[0]) };
  if ((m = AMOUNT.exec(t))) return { set: { amount: priceOf(m[1]) }, old: m[2] ? priceOf(m[2]) : null, rest: cut(m), euro: EURO.test(m[0]) };
  if ((m = MINE.exec(t))) return { set: { share: 'none' }, rest: cut(m), part: true };
  if ((m = CUT.exec(t)) && (m[1] || m[2])) return { set: { ...(m[1] ? { parts: COUNT[m[1].toLowerCase()] || Number(m[1]) } : { share: 'ask' }), ...(m[2] ? { with: m[2].trim() } : {}) }, rest: cut(m), part: true };
  if ((m = NAMED.exec(t))) return { set: { name: m[1] }, rest: cut(m) };
  if ((m = DATE.exec(t))) { const date = dayRead(m[1], now); if (date) return { set: { date }, rest: cut(m) }; }
  if ((m = AMOUNT_TO.exec(t))) return { set: { amount: priceOf(m[1]) }, old: m[2] ? priceOf(m[2]) : null, rest: cut(m), euro: EURO.test(m[0]), to: true };
  if ((m = DATE_TO.exec(t)) && VERB.test(t)) { const date = dayRead(m[1], now); if (date) return { set: { date }, rest: cut(m), to: true }; }
  if ((m = CATEGORY_TO.exec(t)) && THEN_PUT.test(m[1])) return { set: { category: m[3] }, rest: m[1].replace(THEN_PUT, ''), cat: Boolean(m[2]) };
  if (m && VERB.test(m[1])) return { set: { category: m[3] }, rest: m[1].trim(), to: true, cat: Boolean(m[2]) || /cat[ée]gorie/i.test(m[1]) };
  if ((m = CATEGORY.exec(t))) {
    const cat = Boolean(m[1]) || /cat[ée]gorie/i.test(m[0]);
    if (!cat && (OTHER.test(words(m[2])) || Parse.marks(m[2], now).length)) return null; // « c'est quoi », « c'était demain »
    return { set: { category: m[2] }, rest: cut(m), cat };
  }
  return null;
}

function readFix(said, now = new Date()) {
  const read = tidy(said);
  if (!read) return null;
  let { t } = read;
  let m;
  const capital = (s) => { const x = s.replace(/^[\s,:]+|[\s,]+$/g, ''); return x && x[0].toUpperCase() + x.slice(1); };
  const alone = (set, target, strong) => target && { target, set, old: null, strong: strong || Boolean(target.said), near: Boolean(target.it) };
  if ((m = RENAME_IT.exec(t))) return alone({ name: capital(m[1]) }, { it: true });
  if ((m = RENAME.exec(t))) return alone({ name: capital(m[2]) }, readTarget(m[1], now));
  if ((m = NOTE_IT.exec(t))) return alone({ note: capital(m[1]) }, { it: true });
  if ((m = NOTE_ON.exec(t))) return alone({ note: capital(m[2]) }, readTarget(m[1], now), true);
  const set = {}; const out = { old: null, money: false, to: false, cat: false };
  const take = (c) => {
    if (Object.keys(c.set).some((k) => Object.hasOwn(set, k)) || Object.values(c.set).some((v) => v == null)) return false;
    Object.assign(set, c.set);
    if (c.old != null) out.old = c.old;
    out.money ||= Boolean(c.part || (c.euro && !c.to));
    out.to ||= Boolean(c.to); out.cat ||= Boolean(c.cat);
    t = c.rest;
    return true;
  };
  for (let i = 0; i < 4 && t; i++) { const c = lastChange(t, now); if (!c) break; if (!take(c)) return null; }
  if ((m = AMOUNT_FIRST.exec(t)) && set.amount === undefined) { if (!take({ set: { amount: priceOf(m[1]) }, old: m[2] ? priceOf(m[2]) : null, euro: EURO.test(m[0]), rest: t.slice(m[0].length) })) return null; }
  // « non, 18 € », « 18 pas 15 », « non, en Loisirs » : juste après une dépense dite
  if (!Object.keys(set).length && (m = AMOUNT_BARE.exec(t)) && (read.no || m[2])) { take({ set: { amount: priceOf(m[1]) }, old: m[2] ? priceOf(m[2]) : null, rest: '' }); out.money = false; }
  if (!Object.keys(set).length && read.no && (m = re(`^(?:en|dans) (${OF_CAT})?(?:les |la |le |l['’])?${CAT}$`).exec(t))) take({ set: { category: m[2] }, cat: Boolean(m[1]), rest: '' });
  if (!Object.keys(set).length || set.amount === 0) return null;
  const verb = VERB.exec(t);
  if (out.to && !verb) return null;
  const pronoun = Boolean(verb && (verb[1] || verb[2]));
  const rest = verb ? t.slice(verb[0].length) : t;
  if (pronoun && rest.trim()) return null;
  const target = pronoun || !rest.trim() ? { it: true, said: false } : readTarget(rest, now);
  if (!target) return null;
  // « mets le resto à 12 € » : une dépense à ajouter (lib/spend-say.js), pas celle d'avant
  if (!target.it && !target.said && set.amount !== undefined && out.to && PUTS.test(t)) return null;
  const strong = Boolean(target.said || (out.cat && set.category !== undefined) || (out.money && (target.it || target.date || out.old != null)));
  // « le ciné m'a coûté 12 € » : peut-être un nouveau ciné, si le dernier est vieux
  const loose = set.amount !== undefined && !verb && !target.it && !target.said && !target.date && out.old == null;
  return { target, set, old: out.old, strong, near: Boolean(target.it && !strong), cat: out.cat, loose };
}

// ---------- laquelle ----------
const SMALL = new Set('le la les l de du des d au aux a chez mon ma mes avec pour en et un une ce cette'.split(' '));
const stem = (w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w);
const listOf = (s) => words(s).split(' ').filter((w) => w && !SMALL.has(w)).map(stem);
const NEAR_DAYS = 3;
const RECENT_DAYS = 90;
const LOOSE_DAYS = 7;
const gap = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
// 3 : son nom ; 2 : ce qui est écrit d'elle (note, avec qui) ; 1 : son genre (« resto »), ou le même son ; 0 : non
function likeness(name, e) {
  const said = listOf(name);
  if (!said.length) return name ? 0 : 2;
  const desc = new Set(listOf(e.desc));
  if (said.every((w) => desc.has(w)) || said.join('') === [...desc].join('')) return 3;
  const all = new Set([...desc, ...listOf(`${e.note} ${e.sharedWith} ${e.category}`)]);
  if (said.every((w) => all.has(w))) return 2;
  const genre = Parse.genreOf(name);
  const its = Parse.genreOf(e.desc);
  if (genre && (its ? [its] : [e.category, ...Parse.saidGenres(stem(words(e.category))).map((x) => x.genre)]).includes(genre)) return 1;
  return nameHeard(name, [e.desc, ...String(e.desc).split(/\s+/).filter((w) => w.length > 3)]) ? 1 : 0;
}
/** rows : les dépenses (`shown` de lib/money.js) → { hits (la plus récente d'abord), sure } */
function findSpends(rows, { name = '', amount = null, date = null } = {}, { old = null, loose = false, now = new Date() } = {}) {
  const fits = (e, v) => [e.amount, e.myShare].some((x) => x != null && (Number.isInteger(v) ? Math.floor(x) === v : cents(x) === cents(v)));
  let sure = true;
  const all = rows.filter((e) => amount == null || fits(e, amount)).map((e) => ({ e, n: likeness(name, e) })).filter((x) => x.n);
  let scored = all.filter((x) => !date || x.e.date === date);
  if (!scored.length && date && name) { sure = false; scored = all.filter((x) => gap(x.e.date, date) <= NEAR_DAYS); } // son nom, un jour à côté
  const top = Math.max(0, ...scored.map((x) => x.n));
  let hits = scored.filter((x) => x.n === top).map((x) => x.e).sort((a, b) => b.date.localeCompare(a.date));
  if (top < 2) sure = false;
  if (!date) { // sans jour : parmi les récentes
    const today = Parse.ymd(now);
    const recent = hits.filter((e) => gap(e.date, today) <= RECENT_DAYS);
    if (recent.length) hits = recent; else sure = false;
  }
  if (old != null) { const was = hits.filter((e) => fits(e, old)); if (was.length) hits = was; else sure = false; }
  if (loose && hits.some((e) => gap(e.date, Parse.ymd(now)) > LOOSE_DAYS)) sure = false;
  return { hits, sure: sure && hits.length === 1 };
}

const ORDER = [/^(?:la |le )?(?:premi[eè]re?|1(?:re|ere|er)?)$/, /^(?:la |le )?(?:deuxi[eè]me|seconde?|2(?:e|eme)?)$/, /^(?:la |le )?(?:troisi[eè]me|3(?:e|eme)?)$/, /^(?:la |le )?(?:quatri[eè]me|4(?:e|eme)?)$/];
/** Une réponse à « laquelle ? » : le bouton touché, « la première », « celle d'hier », « celle de 15 € » */
function readPick(said, rows, labels, now = new Date()) {
  const raw = String(said || '').trim();
  if (!raw || raw.length > 90 || /[\n«»"“”?]/.test(raw)) return null;
  const at = labels.findIndex((l) => words(l) === words(raw));
  if (at >= 0) return rows[at];
  const flat = Parse.fold(raw).replace(/[.!,]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:(?:euh|heu|bah|ben|oui|non|alors|c'est|c’est) )+/, '');
  if (/^(?:la |le )?derni[eè]re?$/.test(flat)) return rows.length ? [...rows].sort((a, b) => b.date.localeCompare(a.date))[0] : null;
  const n = ORDER.findIndex((r) => r.test(flat));
  if (n >= 0) return rows[n] || null;
  const target = readTarget(digits(raw).replace(/^(?:(?:euh|heu|bah|ben|oui|alors|c['’]est)[\s,]+)+/iu, '').replace(/[.!]+$/, ''), now);
  if (!target || target.it) return null;
  const { hits } = findSpends(rows, target, { now });
  return hits.length === 1 ? hits[0] : null;
}

module.exports = { readFix, tidy, readTarget, findSpends, readPick, words, MAX };
