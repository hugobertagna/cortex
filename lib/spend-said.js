// « C'était quoi ? » sur une carte de la banque : une phrase de l'utilisateur → le nom de la dépense, sa note, et la
// catégorie si la phrase la dit. Logique pure, sur place : ni cette phrase ni l'opération ne vont à Claude.
// - nom : la chose achetée (« elle a commandé pour moi le cadeau de Zoé » → « Cadeau de Zoé »), sinon le début de la phrase ;
// - note : la phrase entière ;
// - catégorie : le premier genre dit, dans la chose achetée puis dans la phrase, vers SES catégories ; null si rien ne le
//   dit : un doute ne change pas la carte. Ce que la phrase nie (« pas un cadeau, … ») ne compte pas.
'use strict';
const { saidGenres } = require('../public/spend-parse.js');
const { MORE, ownOf, isIncome, INSIDE } = require('./spend-sense');
const { fold } = require('./spend-words');

const MAX = 256; // la place de la note (NOTE_ROOM de public/spending-view.js)
const MAX_NAME = 42;
// ce qu'une phrase dit et qu'un relevé n'écrit pas
const SAID = [
  ['Restaurant', /\b(?:repas|brunch)\b/],
  ['Voyage', /\b(?:voyages?|vacances|ski)\b/],
  ['Transport', /\bcovoiturage\b/],
  ['Études', /\bfournitures\b/],
];
// une lettre reste une lettre : les places dans `flat` sont celles de la phrase
const flatOf = (s) => s.replace(/[^\n]/g, (c) => c.normalize('NFD')[0].toLowerCase()[0]);
const NOT = /\b(?:pas|ni)\b[^,.;:!?]{0,80}?(?=[,.;:!?]|\bmais\b|\bplutot\b|$)/g;
const BUY = /\b(?:(?:command|achet|pay|avanc|reserv|rembours|pret|regl|recuper|offr|particip|cotis)(?:e|ee|es|ees|er|ait|ir)|paie|pris|offert|remboursement)\b/;
const LEAD = /^(?:pour (?:moi|nous|lui|elle|eux|elles|toi)|a (?:ma|notre|sa|leur) place|avec (?:moi|nous)|c ?'?etait|c ?'?est|cetait|ce sont|pour|de la|des|du|de|les|le|la|une|un|ma|mon|mes|sa|son|ses|leurs?|notre|nos|cette|cet|ce|aux|au|a la|a|hier|deja|aussi|juste)(?= |$)|^(?:de l'|a l'|d'|l') ?/;
const THAT = / (?:que|dont) | qu'/;
const TAIL = / (?:que|qui|dont|car|parce|puisque|quand|donc|comme|mais|pour moi|pour nous|et (?:elle|il|je|on|nous|j'ai))(?= |$)| qu'/;
const SMALL = /(?:^| )(?:de la|de|du|des|le|la|les|un|une|a|au|aux|et|en|pour|avec|sur|dans|chez|par|ma|mon|sa|son)$|(?:^| )(?:de )?[ld]'$/;

// la chose dont parle ce bout de phrase ; '' : rien de clair
function thingOf(part) {
  let text = part.trim();
  let flat = flatOf(text);
  const cut = (from, to) => { text = text.slice(from, to); const n = text.length - text.trimStart().length; text = text.trim(); flat = flatOf(text); return n; };
  const buy = BUY.exec(flat);
  if (buy) {
    const that = THAT.exec(flat);
    if (that && that.index < buy.index) cut(0, that.index); // « le resto que Zoé a payé »
    else cut(buy.index + buy[0].length);
  }
  for (let m = LEAD.exec(flat); m; m = LEAD.exec(flat)) cut(m[0].length);
  const tail = TAIL.exec(flat);
  if (tail && tail.index > 2) cut(0, tail.index);
  return buy && /^\p{Lu}[\p{L}-]*$/u.test(text) ? part : text; // « rembourser Zoé » : un nom seul ne dit pas quoi
}
function short(s) {
  let text = s;
  if (text.length > MAX_NAME) { const at = text.lastIndexOf(' ', MAX_NAME); text = text.slice(0, at > 10 ? at : MAX_NAME); }
  for (let m = SMALL.exec(flatOf(text)); m && m.index > 0; m = SMALL.exec(flatOf(text))) text = text.slice(0, m.index);
  text = text.replace(/[\s,.;:!?-]+$/, '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
function nameOf(kept) {
  const parts = kept.split(/[,;:.!?()]+(?= |$)| mais | plut[ôo]t | [-–—] /i).map((x) => x.trim()).filter(Boolean);
  const buys = parts.filter((x) => BUY.test(flatOf(x)));
  for (const part of [...buys, ...parts]) { const t = thingOf(part); if (/\p{L}{2}/u.test(t)) return short(t); }
  return null;
}

// les genres dits, dans l'ordre de la phrase ; à la même place, les plus précis d'abord
function heard(text, allowed) {
  const t = ` ${fold(text).replace(/[^a-z0-9&+]+/g, ' ')} `.replace(/(?<= (?:ca|qui) )marche/g, '------');
  const out = [];
  for (const c of allowed) { // « moto » quand il a une catégorie « Moto »
    const n = fold(c).replace(/[^a-z0-9&+]+/g, ' ').trim();
    const at = n.length > 2 && !/^(?:autres?|divers)$/.test(n) ? t.indexOf(` ${n} `) : -1;
    if (at >= 0) out.push({ at: at + 1, category: c });
  }
  for (const [genre, re] of [...SAID, ...MORE]) { const m = re.exec(t); if (m) out.push({ at: m.index, genre }); }
  return [...out, ...saidGenres(t)].sort((a, b) => a.at - b.at);
}
function categoryOf(text, allowed) {
  const all = heard(text, allowed);
  for (const x of all.filter((y) => y.at === all[0].at)) { const c = x.category || ownOf(x.genre, allowed); if (c) return c; }
  return null;
}

/** categories : ses noms → { desc, note, category | null } */
function explain(said, categories) {
  const text = String(said || '').normalize('NFC').replace(/\p{C}+/gu, ' ').replace(/[’ʼ]/g, "'").replace(/\s+/g, ' ').trim().slice(0, MAX);
  if (!/\p{L}/u.test(text)) throw Object.assign(new Error('Écris une phrase : ce que c\'était.'), { status: 400 });
  let kept = text;
  for (const m of [...flatOf(text).matchAll(NOT)].reverse()) kept = kept.slice(0, m.index) + kept.slice(m.index + m[0].length);
  const name = nameOf(kept);
  const allowed = categories.filter((c) => !isIncome(c) && !INSIDE.test(c));
  return { desc: name || short(text), note: text, category: (name && categoryOf(name, allowed)) || categoryOf(kept, allowed) };
}

module.exports = { explain, MAX };
