// A day or an hour as dictation writes it (« neuf à demi », « dix heures quinze », « Sam Dix-S Jean-Vier »), put back as
// lib/direct.js reads it (« 9h30 », « 10h15 », « samedi 16 janvier »). Closed lists only, next to a word that makes it a
// day or an hour: nothing else of the sentence is touched. Only ever the user's own words, never a third party's text.
// A fix alone writes nothing: what the assistant understood on its own must be the same day and hour (decide).
// tidy(text, now) -> the text, unchanged (same string) when there is nothing to put right; else in plain lower case.
// Pure and linear: 2,000 characters read, no nested repetition.
'use strict';
const T = require('../public/task-parse');

const MAX = 2000;
const p2 = (n) => String(n).padStart(2, '0');

// ---------- the numbers said in words ----------
const UNITS = 'zero un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf'.split(' ');
const VALUE = new Map(UNITS.map((w, i) => [w, i]).slice(2)); // « un », « une »: an article too, left as they are
['vingt', 'trente', 'quarante', 'cinquante'].forEach((ten, i) => {
  VALUE.set(ten, 20 + i * 10);
  for (let u = 1; u < 10; u++) VALUE.set(u === 1 ? `${ten}-et-un` : `${ten}-${UNITS[u]}`, 20 + i * 10 + u);
});
const some = (ok) => [...VALUE].filter(([, n]) => ok(n)).map(([w]) => w.replace(/-/g, '[- ]') + (w.endsWith('-un') ? 'e?' : '')).sort((a, b) => b.length - a.length).join('|');
const num = (w) => (/^\d/.test(w) ? parseInt(w, 10) : w === 'premier' ? 1 : VALUE.get(w.replace('zero ', '').replace(/ /g, '-').replace(/-une$/, '-un')));
const HOURS = some((n) => n < 24); const DATES = some((n) => n < 32);
const MINUTES = `(?:zero )?(?:${some((n) => n < 60)})`; const TENS = some((n) => n % 5 === 0 && n >= 10);

const B = '(?<![a-z0-9-])'; const E = '(?![a-z0-9])';
const rx = (src) => new RegExp(src, 'g');
// « neuf heures quinze personnes »: a number of something, not the minutes
const COUNTED = '(?! (?!(?:dans|sans|vers|mais|alors|puis|apres|des|les|mes|tes|ses|nos|vos|cours|repas|bus|tennis)(?![a-z]))[a-z]+[sx](?![a-z])| ?[€%]| (?:km|kg|euro)(?![a-z]))';
const WD = 'lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche';
const MONTH = 'janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre';
const DAY = `(?:\\d{1,2}(?:er)?|premier|dix[- ]s|(?:dix[- ])?(?:${DATES}))`;
const at = (hour, minute = 0) => `${hour}h${p2(minute)}`;

const RULES = [
  // ----- the hours -----
  [rx(`(?<=${B}(?:\\d{1,2}|${HOURS}|une) )[hz]?eures?${E}`), () => 'heures'],
  [rx(`${B}neu(?:ve|fs) heures?${E}`), () => '9 heures'],
  [rx(`${B}(?:vin|vint|vingts) heures?${E}`), () => '20 heures'],
  [rx(`${B}(?:cet|cette|set) heures?(?= et (?:demie?|quart)${E}| (?:quinze|trente|quarante[- ]cinq)${E})`), () => '7 heures'],
  [rx(`${B}(${HOURS}) heures?${E}`), (m, n) => `${num(n)} heures`],
  [rx(`${B}(\\d{1,2}) ?h(?:eures?)? moins (${MINUTES}|\\d{1,2})${E}`), (m, n, less) => (+n > 0 && num(less) > 0 && num(less) < 60 ? at(+n - 1, 60 - num(less)) : m)],
  [rx(`${B}midi moins (?:le )?(quart|${MINUTES}|\\d{1,2})${E}`), (m, less) => { const n = less === 'quart' ? 15 : num(less); return n > 0 && n < 60 ? at(11, 60 - n) : m; }],
  [rx(`${B}(\\d{1,2}) ?h(?:eures?)? (${MINUTES})(?: minutes?${E}(?! d))?${E}${COUNTED}`), (m, n, mi) => at(+n, num(mi))],
  [rx(`${B}(midi|minuit) (${MINUTES})${E}${COUNTED}`), (m, w, mi) => at(w === 'midi' ? 12 : 0, num(mi))],
  [rx(`${B}(\\d{1,2}) ?h(?:eures?)? (?:a|et) demie?s?${E}(?! heure)`), (m, n) => at(+n, 30)],
  // no « heures » at all: only after a word that waits for an hour
  [rx(`(?<=^|${B}(?:a|vers|des|pour|demain|matin|soir|${WD}) )(${HOURS}|\\d{1,2}) (?:a|et) demie?s?${E}(?! heure)`), (m, n) => (num(n) < 24 ? at(num(n), 30) : m)],
  [rx(`(?<=^|${B}(?:a|vers|des) )(${HOURS}) (${TENS})${E}${COUNTED}(?! h)`), (m, n, mi) => at(num(n), num(mi))],
  [rx(`(?<=${B}(?:de|entre) )(${HOURS})(?= (?:a|et) \\d{1,2} ?h)`), (m, n) => String(num(n))],
  // ----- the months, only after a number -----
  [rx(`(?<=${B}${DAY} )jean[- ]?vi?er${E}`), () => 'janvier'],
  [rx(`(?<=${B}${DAY} )fait[- ]vrier${E}`), () => 'fevrier'],
  [rx(`(?<=${B}${DAY} )a[- ]vril${E}`), () => 'avril'],
  [rx(`(?<=${B}${DAY} )out${E}`), () => 'aout'],
  [rx(`(?<=${B}${DAY} )sept?[- ]tembre${E}`), () => 'septembre'],
  [rx(`(?<=${B}${DAY} )de[sc]?[- ]cembre${E}`), () => 'decembre'],
  // ----- the day of the month -----
  [rx(`${B}(?:dix[- ](?=(?:onze|douze|treize|quatorze|quinze|seize) ))?(premier|${DATES})(?= (?:${MONTH})${E})`), (m, n) => String(num(n))],
  [rx(`(?<=${B}du )(${DATES})(?= au \\d{1,2} (?:${MONTH})${E})`), (m, n) => String(num(n))],
  [rx(`(?<=${B}(?:le|${WD}) )(${DATES})(?= (?:a|vers|des) (?:\\d|midi)|\\s*(?:[,.;!?]|$))`), (m, n) => String(num(n))],
  [rx(`${B}sam(?= (?:dix[- ]s|\\d{1,2}) (?:${MONTH})${E})`), () => 'samedi'],
];

// ----- the name of a day cut in two: only right before an hour, and when no other day is said -----
const SOON = `(?= (?:(?:a|vers|des) )?(?:\\d{1,2} ?(?:h|:)|midi${E})| (?:matin|soir|apres[- ]midi)${E})`;
const SPLIT = [
  [rx(`${B}apres[- ](?:de|deux) mains?${E}${SOON}`), 'apres-demain'],
  [rx(`(?<!${B}(?:a|des|les|coup|coups|sac|bagage|bagages|frein|tour|fait|ecrit|cousu|poignee|creme|prise|massage) )${B}(?:de|deux) mains?${E}${SOON}`), 'demain'],
  [rx(`${B}(?:[cs]a me|same) di[ts]?${E}${SOON}`), 'samedi'],
  [rx(`${B}vendre di[ts]?${E}${SOON}`), 'vendredi'],
  [rx(`${B}jeux? di[ts]?${E}${SOON}`), 'jeudi'],
  [rx(`${B}(?:mercre di[ts]?|m[ae]re? credits?)${E}${SOON}`), 'mercredi'],
  [rx(`${B}mar di[ts]?${E}${SOON}`), 'mardi'],
];

/** « samedi dix-s janvier »: sixteen or seventeen, the one that is a Saturday; without the day's name, nothing. */
const TEEN = rx(`${B}(${WD}) dix[- ]s (${MONTH})${E}`);
function teen(m, wd, month, now) {
  const mo = MONTH.split('|').indexOf(month); const want = (WD.split('|').indexOf(wd) + 1) % 7;
  const hit = [16, 17].filter((n) => {
    const d = new Date(now.getFullYear(), mo, n);
    return (d < T.addDays(now, 0) ? new Date(now.getFullYear() + 1, mo, n) : d).getDay() === want;
  });
  return hit.length === 1 ? `${wd} ${hit[0]} ${month}` : m;
}

// « à 14.30 », « à 9,30 »: an hour, unless anything speaks of a price or a mark; a range only when both ends are hours
const PRICE = /€|(?<![a-z])(?:euros?|prix|tarifs?|cout\w*|pay\w*|moyennes?|notes? de)(?![a-z])/;
const NOT_EACH = "(?! ?%| (?:(?:le|la|l'|par) ?(?:kilo|gramme|litre|metre|piece|unite|barquette|paquet|bouteille|boite|botte|sac|lot|place|part|menu|repas|seance|heure|mois|personne|tete)|chacune?|piece|km|kg)(?![a-z]))";
const HM = '([01]?\\d|2[0-3])[.,]([0-5]\\d)(?![\\d.a-z]|,\\d)';
const DOTTED = rx(`(?<=${B}(?:a|vers|des) |h\\d{2} et )${HM}${NOT_EACH}${COUNTED}`);
const FROM_TO = rx(`(?<=${B}(?:de|entre) )${HM}(?= (?:a|et) (?:${HM}${NOT_EACH}${COUNTED}|\\d{1,2} ?h))`);
const dotted = (m, n, mi) => at(+n, +mi);

function tidy(text, now = new Date()) {
  const raw = String(text || '');
  const flat = T.plain(raw.slice(0, MAX)).replace(/[’`]/g, "'").replace(/[^\S\n]+/g, ' ');
  let s = PRICE.test(flat) ? flat : flat.replace(FROM_TO, dotted).replace(DOTTED, dotted);
  for (const [re, by] of RULES) s = s.replace(re, by);
  s = s.replace(TEEN, (m, wd, month) => teen(m, wd, month, now));
  if (SPLIT.some(([re]) => s.search(re) >= 0) && !T.findWhen(s, now)) for (const [re, by] of SPLIT) s = s.replace(re, () => by);
  return s === flat ? raw : s + raw.slice(MAX);
}

module.exports = { tidy };
