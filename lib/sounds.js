// How a French word sounds, roughly: a dictation writes « le gai lec » for « Le Guellec », « vos clins » for
// « Vauquelain ». What is silent is dropped, what is said alike is written alike. Pure; used by lib/ask-search.js to
// recognize a name the brain holds in words that were misheard. A key is never shown.
//   vowels: a e(é, è) E(eu) i o u U(ou) 1(in) 2(an) 3(on) ; consonants: b d f g j k l m n N(gn) p r s S(ch) t v z
'use strict';

const letters = (w) => String(w || '').toLowerCase().replace(/œu?/g, 'eu').replace(/æ/g, 'é').replace(/ç/g, 'ss')
  .replace(/[éèêë]/g, '&').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z&]/g, '');

function soundOf(word) {
  let s = letters(word);
  if (!s) return '';
  s = s.replace(/ph/g, 'f').replace(/ch(?=[rl])/g, 'k').replace(/sch|^sh|sh$|ch/g, 'S').replace(/h/g, '')
    .replace(/gn/g, 'N').replace(/g(?=[eiy&])/g, 'j').replace(/gu(?=[eiy&])/g, 'g').replace(/c?qu?|ck/g, 'k')
    .replace(/s?c(?=[eiy&])/g, 'ss').replace(/c/g, 'k').replace(/(?<=.)t(?=ion|iel)/g, 'ss').replace(/a[iu]lt$/, 'o').replace(/w/g, 'v').replace(/x(?!$)/g, 'ks')
    .replace(/(?:ers?|ez|ets?|&es?|ais?|ait|aient|aies?)$/, '&') // Perret, Garnier, les haies: « é »
    .replace(/(?<=[aeiouy&])s(?=[aeiouy&])/g, 'z').replace(/ss/g, 's')
    .replace(/(?<=[^])[stdxzp]+$/, '') // what ends a word is not said
    .replace(/e(?=([bdfgjklmnprstvzSN])\1|[bdfgjklmnprstvzSN]{2}|[bfgjklprvSN]$)/g, (m, c, at, all) => (/^e[mn](?![mn])/.test(all.slice(at)) ? 'e' : '&')) // « Guellec »
    .replace(/([^aeiouy&])\1+/g, '$1')
    .replace(/(?:ain|ein|aim|yn|ym|in|im|un|um)(?![aeiouy&nm])/g, '1').replace(/(?:an|am|en|em)(?![aeiouy&nm])/g, '2').replace(/(?:on|om)(?![aeiouy&nm])/g, '3')
    .replace(/eau|au/g, 'o').replace(/ou/g, 'U').replace(/oi|oy/g, 'va').replace(/eu/g, 'E').replace(/ai|ei|ay|ey/g, '&')
    .replace(/(?<=[a-zA-Z0-9&])e(?=.)/g, '').replace(/es?$/, '') // a mute « e »
    .replace(/y/g, 'i').replace(/il(?=i)|ill/g, 'i').replace(/&/g, 'e')
    .replace(/(.)\1+/g, '$1');
  return s;
}

// several words written for one name: said one after the other, and as if they were one word (« les haies »: Leshaies)
function soundsOfRun(words) {
  const one = soundOf(words.join(''));
  if (words.length === 1) return [one];
  const apart = words.map(soundOf).join('').replace(/(.)\1+/g, '$1');
  return one === apart ? [one] : [one, apart];
}

// how far two keys are: 1 for a sound changed, added or missing, half for two that a microphone mixes up
const NEAR = new Set(['12', '23', '13', 'eE', 'e1', 'a2', 'o3', 'oU', 'uU', 'uE', 'sz', 'Sj', 'bp', 'dt', 'fv', 'gk', 'mn', 'nN', 'ei', 'oE'].flatMap((p) => [p, p[1] + p[0]]));
function soundGap(a, b, max = 2) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : NEAR.has(a[i - 1] + b[j - 1]) ? 0.5 : 1;
      cur[j] = Math.min(prev[j] + (a[i - 1] === 'e' ? 0.5 : 1), cur[j - 1] + (b[j - 1] === 'e' ? 0.5 : 1), prev[j - 1] + c); // a mute « e » is said or not
      if (cur[j] < low) low = cur[j];
    }
    if (low > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
// a short key is shared by many words: it must be the same; a long one may miss a sound
const gapAllowed = (key) => (key.length >= 8 ? 1.5 : key.length >= 6 ? 1 : 0.5);
const MIN_KEY = 4;

// a few words that are, all together, one of these names misheard (« le gai lec »: Guellec) -> the name, or null when none
// or two of them sound as close
function nameHeard(said, names) {
  const words = String(said || '').trim().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  while (words.length > 1 && /^(?:le|la|les|l|du|de|des|d|au|aux|a|à|chez)$/i.test(words[0])) words.shift();
  if (!words.length || words.length > 4) return null;
  const keys = soundsOfRun(words);
  let best = null; let gap = Infinity; let twice = false;
  for (const name of new Set(names)) {
    const key = soundOf(name);
    if (key.length < MIN_KEY) continue;
    const g = Math.min(...keys.map((k) => (k[0] === key[0] ? soundGap(k, key, gapAllowed(key)) : Infinity)));
    if (g > gapAllowed(key) || g > gap) continue;
    twice = g === gap; best = name; gap = g;
  }
  return twice ? null : best;
}

module.exports = { nameHeard, soundOf, soundsOfRun, soundGap, gapAllowed, MIN_KEY };
