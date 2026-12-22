// Ce qui s'écrit en chiffres, dit en toutes lettres : « 14h30 » → « quatorze heures trente », « 12,50 € » → « douze euros
// cinquante ». Les voix du serveur (lib/tts.js) lisent bien les mots et mal les chiffres. Pur, sans dépendance ;
// chaque règle est une lecture bornée (un texte piégé ne la ralentit pas).
'use strict';
const UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

function below100(n) {
  if (n < 20) return UNITS[n];
  const t = Math.floor(n / 10);
  const u = t === 7 || t === 9 ? n - (t - 1) * 10 : n % 10;
  if (!u) return TENS[t] + (t === 8 ? 's' : '');
  return TENS[t] + ((u === 1 || u === 11) && t < 8 ? ' et ' : '-') + UNITS[u];
}
// last : « cents » et « quatre-vingts » perdent leur s devant « mille »
function below1000(n, last = true) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  let s = '';
  if (h) s = (h > 1 ? UNITS[h] + ' ' : '') + 'cent' + (h > 1 && !r && last ? 's' : '');
  if (r) s += (s ? ' ' : '') + (r === 80 && !last ? 'quatre-vingt' : below100(r));
  return s;
}
// un entier de 0 à 999 999 999
function words(n) {
  if (!n) return 'zéro';
  const m = Math.floor(n / 1e6);
  const k = Math.floor(n / 1000) % 1000;
  return [m && `${below1000(m)} million${m > 1 ? 's' : ''}`, k && (k > 1 ? below1000(k, false) + ' ' : '') + 'mille', n % 1000 && below1000(n % 1000)].filter(Boolean).join(' ');
}
const fem = (s) => s.replace(/(^|\s|-)un$/, '$1une');
// une suite de chiffres : un nombre, ou ses chiffres un par un (« 007 », un code)
const digits = (s) => (s.length > 9 || (s.length > 1 && s[0] === '0') ? [...s].map((c) => UNITS[+c]).join(' ') : words(+s));
const plain = (s) => s.replace(/[\s\u00a0\u202f]/g, '');
function decimal(s) {
  const [a, b] = plain(s).split(/[.,]/);
  if (!b) return digits(a);
  const zeros = /^0*/.exec(b)[0].length;
  return `${digits(a)} virgule ${b.length > 4 || zeros === b.length ? [...b].map((c) => UNITS[+c]).join(' ') : 'zéro '.repeat(zeros) + words(+b)}`;
}
function clock(h, m) {
  h = +h;
  m = +(m || 0);
  return `${fem(words(h))} heure${h > 1 ? 's' : ''}${m ? ' ' + fem(words(m)) : ''}`;
}
const day = (d) => (+d === 1 ? 'premier' : words(+d));
const date = (d, m, y) => `${day(d)} ${MONTHS[m - 1]}${y ? ' ' + words(y.length === 2 ? 2000 + +y : +y) : ''}`;
const goodDate = (d, m) => +d >= 1 && +d <= 31 && +m >= 1 && +m <= 12;
function ordinal(n) {
  const w = words(n);
  if (/cinq$/.test(w)) return w + 'uième';
  if (/neuf$/.test(w)) return w.slice(0, -1) + 'vième';
  return w.replace(/(quatre-vingt|cent)s$/, '$1').replace(/e$/, '') + 'ième';
}
function euros(s) {
  const [a, b = ''] = plain(s).split(/[.,]/);
  const e = +a;
  const c = +(b + '0').slice(0, 2);
  if (!e && c) return `${words(c)} centime${c > 1 ? 's' : ''}`;
  return `${words(e)} euro${e > 1 ? 's' : ''}${c ? ' ' + words(c) : ''}`;
}
const UNIT = { 'km/h': 'kilomètres heure', km: 'kilomètre', kg: 'kilo', cm: 'centimètre', mm: 'millimètre', min: 'minute', '°C': 'degré', '°': 'degré', Go: 'giga', Mo: 'méga' };
const FEMININE = 'fiche|carte|minute|seconde|tâche|note|page|semaine|journée|année|fois|personne|question|réunion|matière|leçon|facture|commande|dépense|chose|photo|place|ligne|partie|épreuve|évaluation|interro|conversation|réponse|proposition|pièce|soirée|matinée|séance|copie|demande|erreur';
const NUM = '\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3}){1,2}(?!\\d)|\\d{1,9}'; // « 1 234 » compte pour un nombre
const re = (s, f = 'g') => new RegExp(s.replace(/NUM/g, `(?:${NUM})`), f);
const B = '(?<![\\d.,])'; // pas au milieu d'un nombre
const RULES = [
  [/\bM\.?\s(?=[A-ZÀ-Ý])/g, 'Monsieur '], [/\bMme\.?\s(?=[A-ZÀ-Ý])/g, 'Madame '], [/\bMlle\.?\s(?=[A-ZÀ-Ý])/g, 'Mademoiselle '], [/\bDr\.?\s(?=[A-ZÀ-Ý])/g, 'Docteur '],
  [/\bn°\s?(?=\d)/gi, 'numéro '],
  [re(`${B}(\\d{4})-(\\d{2})-(\\d{2})(?!\\d)`), (m, y, mo, d) => (goodDate(d, mo) ? date(d, mo, y) : m)],
  [re(`${B}(0\\d)[ .]?(\\d\\d)[ .]?(\\d\\d)[ .]?(\\d\\d)[ .]?(\\d\\d)(?!\\d)`), (_, ...p) => p.slice(0, 5).map((x) => (x[0] === '0' ? 'zéro ' + UNITS[+x[1]] : words(+x))).join(', ')],
  [re(`${B}(\\d{1,2})/(\\d{1,2})/(\\d{4}|\\d{2})(?!\\d)`), (m, d, mo, y) => (goodDate(d, mo) ? date(d, mo, y) : m)],
  [/\b(le|du|au|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) (\d{1,2})\/(\d{1,2})(?![\d/])/gi, (m, w, d, mo) => (goodDate(d, mo) ? `${w} ${date(d, mo)}` : m)],
  [/(\d ?h ?(?:\d\d)?|\d) ?[-–] ?(?=\d)/g, '$1 à '],
  [re(`${B}(\\d{1,2}) ?h ?([0-5]\\d)?(?![\\p{L}\\d])`, 'giu'), (_, h, m) => clock(h, m)],
  [re(`${B}([01]?\\d|2[0-3]):([0-5]\\d)(?![\\d:])`), (_, h, m) => clock(h, m)],
  [re(`${B}(NUM(?:[.,]\\d{1,2})?)[ \\u00a0\\u202f]?(?:€|euros?\\b|EUR\\b)`), (_, n) => euros(n)],
  [re(`${B}(NUM(?:[.,]\\d{1,9})?)[ \\u00a0\\u202f]?%`), (_, n) => decimal(n) + ' pour cent'],
  [/(?<![\d.,])(\d{1,2}(?:,\d{1,2})?) ?\/ ?(\d{1,3})(?![\d/])/g, (_, a, b) => `${decimal(a)} sur ${words(+b)}`],
  [/(?<!\d)1er\b/g, 'premier'], [/(?<!\d)1(?:re|ère)(?!\p{L})/gu, 'première'], [/(?<!\d)2nd(e?)\b/g, 'second$1'],
  [/(?<!\d)(\d{1,4})(?:e|è|ème|eme|ième)s?(?!\p{L})/gu, (_, n) => ordinal(+n)],
  [re(`${B}(NUM(?:[.,]\\d{1,9})?)[ \\u00a0\\u202f]?(km/h|km|kg|cm|mm|min|°C|°|Go|Mo)(?![\\p{L}\\d])`, 'gu'), (_, n, u) => { const w = decimal(n); return `${u === 'min' ? fem(w) : w} ${UNIT[u]}${u !== 'km/h' && parseFloat(plain(n)) >= 2 ? 's' : ''}`; }],
  [/(^|[\s(])[-−](?=\d)/g, '$1moins '],
  [re(`${B}(NUM) (?=(?:${FEMININE})s?(?!\\p{L}))`, 'gu'), (_, n) => fem(digits(plain(n))) + ' '],
  [re(`${B}(NUM[.,]\\d{1,9})(?![.,]?\\d)`), (_, n) => decimal(n)],
  [/²/g, ' au carré'], [/³/g, ' au cube'],
  [/(\p{L})(?=\d)/gu, '$1 '],
  [re('(NUM)(\\p{L}?)', 'gu'), (_, n, l) => digits(plain(n)) + (l ? ' ' + l : '')],
  [/\s?→\s?/g, ', '], [/ & /g, ' et '], [/ \+ /g, ' plus '], [/ = /g, ' égale '],
  [/(\p{L})\.(?=\p{L}{2})/gu, '$1 point '], // une adresse, un numéro de version
];
function spoken(text) {
  let s = String(text || '');
  for (const [r, to] of RULES) s = s.replace(r, to);
  return s;
}
module.exports = { spoken, words };
