// « douze euros cinquante » → « 12,50 € » : les montants d'une phrase dictée, en chiffres (lib/spend-say.js, lib/spend-fix.js).
'use strict';
const MAX_SAID = 160; // vérifié avant toute lecture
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
const digits = (text, { max = MAX_SAID } = {}) => (text.length > max ? text : text.replace(/\s+/g, ' ')
  .replace(HEAD, (m) => String(valueOf(m.toLowerCase())))
  .replace(TAIL, (m, euros, said) => { const v = valueOf(said.toLowerCase()); return v > 9 && v < 100 ? `${euros},${v} €` : m; })
  .replace(/(\d+)\s*(?:€|euros?)\s+et\s+(\d{1,2})(?:\s*(?:centimes?|cts?))?(?![\p{L}\d,.])/giu, (m, e, c) => `${e},${c.padStart(2, '0')} €`));

// « c'était dix-huit », sans « euros » : seulement là où un prix est attendu ; « un » seul est un article
const PLACE = new RegExp(`(^|(?:c['’](?:est|[ée]tait)|co[uû]t(?:[ée]|ait)|fait|pay[ée]|que|pas|mais|[àa]|part)(?: de)? )(${SAID})(?= ?(?:$|[,.]|(?:pas|mais|et non|au lieu)(?!\\p{L})))`, 'giu');
const bareDigits = (text, { max = MAX_SAID } = {}) => (text.length > max ? text : text.replace(PLACE, (m, before, said) => (/^une?$/i.test(said) ? m : before + valueOf(said.toLowerCase()))));

module.exports = { digits, bareDigits, valueOf, SAID, MAX_SAID };
