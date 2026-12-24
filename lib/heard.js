// After a phrase is heard (by the server's ear, lib/stt.js, or by the phone's own dictation): a name written another way
// than the user writes it (« Perin » for Perrin, « Katerine » for Catherine) takes the known spelling. Only a name that SOUNDS
// the same in French, letter for letter of its sound key: a near miss (Marine / Martine) stays as heard. Two known names
// that sound the same: nothing is touched. What was changed is returned, so that the screen shows it.
// Known names: the people the user has written to (a stranger who writes to them cannot plant a name), the folders of
// their notes, their school subjects. Pure except knownNames, which only reads what the vault holds in memory.
'use strict';
const P = require('../public/task-parse.js');
const { writtenTo } = require('./actions');
const tasksLib = require('./tasks');

const MAX_TEXT = 4000;
const MAX_FIXES = 5;
const MIN_SOUND = 4; // a shorter sound is shared by too many words
// never touched, whatever the names known: an amount, an hour, a day, a yes or a no
const KEEP = new Set(('oui ouais non ok okay valide confirme accepte annule ajoute supprime envoie attend stop euro euros centime centimes heure heures minute minutes midi minuit matin soir demi demie quart moitie aujourd hui '
  + 'zero un une deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize vingt vingts trente quarante cinquante soixante septante octante nonante cent cents mille '
  + 'lundi mardi mercredi jeudi vendredi samedi dimanche hier demain janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre').split(' '));
const kept = (word) => { const w = P.plain(word); return KEEP.has(w) || KEEP.has(w.replace(/[rsz]$/, '')); }; // « valider », « lundis »
const TITLES = new Set(['monsieur', 'madame', 'mademoiselle', 'm', 'mme', 'mlle', 'docteur', 'dr', 'maitre', 'professeur']);

/** The French sound of a word, roughly: what is silent is dropped, what is said alike is written alike. */
function sound(word) {
  let s = P.plain(String(word || '').replace(/ç/gi, 's').replace(/é(?:e?s?)$/i, 'er')).replace(/œ/g, 'e').replace(/æ/g, 'e').replace(/[^a-z]/g, '');
  s = s.replace(/ph/g, 'f').replace(/ch(?=[rl])/g, 'k').replace(/sch|sh|ch/g, 'S').replace(/th/g, 't').replace(/h/g, '')
    .replace(/bv/g, 'v').replace(/gn/g, 'ni').replace(/g(?=[eiy])/g, 'j').replace(/gu(?=[eiy])/g, 'g').replace(/qu?|ck/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k')
    .replace(/x$/, '').replace(/([^aeiouy])\1+/g, '$1').replace(/w/g, 'v').replace(/y/g, 'i')
    .replace(/(?<=[aeiou])s(?=[aeiou])/g, 'z')
    .replace(/(?:e|ie)(?:r|z|t)$/, (m) => (m.length === 3 ? 'ie' : 'e') + '!') // Garnier, Perret: « é », not silent
    .replace(/(?:ain|ein|aim|in|im|un)(?![aeiou])/g, '1').replace(/(?:an|am|en|em)(?![aeiou])/g, '2').replace(/(?:on|om)(?![aeiou])/g, '3') // before a silent « e » goes: Simone is not Simon
    .replace(/(?<=[a-zS0-9]{2})[stdz]+$/, '')
    .replace(/(?<=[^!])es?$/, '')
    .replace(/eau|au/g, 'o').replace(/ou/g, 'U').replace(/oi/g, 'wa')
    .replace(/ai|ei/g, 'e');
  return s.replace(/!/g, '');
}

const ENDS_E = /es?$/i; // Daniel and Danielle are said alike, and are two people

/** names: ['Claire Perrin', 'Compta'] → its words by their sound; a sound with two spellings is left out. */
function index(names) {
  const by = new Map();
  for (const name of names || []) {
    for (const w of String(name).split(/[\s'’-]+/)) {
      if (!/^\p{Lu}[\p{L}]{2,}$/u.test(w) || w === w.toUpperCase()) continue;
      const k = sound(w);
      if (k.length < MIN_SOUND) continue;
      if (!by.has(k)) by.set(k, new Set());
      by.get(k).add(w);
    }
  }
  return new Map([...by].filter(([, set]) => set.size === 1).map(([k, set]) => [k, [...set][0]]));
}

/** text, names → { text, fixes: [{ from, to }] } */
function fix(text, names) {
  const raw = String(text || '').slice(0, MAX_TEXT);
  const by = index(names);
  const fixes = [];
  if (!by.size) return { text: raw, fixes };
  // a capital in the middle of a sentence is a name for the one who wrote it down; the first word proves nothing
  const words = [...raw.matchAll(/\p{L}+/gu)].map((m) => ({ w: m[0], at: m.index, end: m.index + m[0].length }));
  const first = (i) => i === 0 || /[.!?…\n]/.test(raw.slice(words[i - 1].end, words[i].at)) && !TITLES.has(P.plain(words[i - 1].w));
  const titled = (i) => i > 0 && TITLES.has(P.plain(words[i - 1].w));
  const named = (i) => i < words.length && ((/^\p{Lu}/u.test(words[i].w) && !first(i)) || titled(i));
  let out = '';
  let done = 0;
  for (let i = 0; i < words.length && fixes.length < MAX_FIXES; i++) {
    if (!named(i)) continue;
    // a name cut in two (« Cam Pagna »), then the word alone
    const two = named(i + 1) && /^[ -]$/.test(raw.slice(words[i].end, words[i + 1].at)) && !by.has(sound(words[i].w)) && !by.has(sound(words[i + 1].w));
    if (kept(words[i].w)) continue;
    const last = two && !kept(words[i + 1].w) && by.has(sound(words[i].w + words[i + 1].w)) ? i + 1 : i;
    const from = raw.slice(words[i].at, words[last].end);
    const to = by.get(sound(from));
    if (!to || to === from || ENDS_E.test(to) !== ENDS_E.test(from)) continue;
    out += raw.slice(done, words[i].at) + to;
    done = words[last].end;
    fixes.push({ from, to });
    i = last;
  }
  return { text: out + raw.slice(done), fixes };
}

/** The names the user writes themself: people they have written to, top folders of their notes, school subjects. */
function knownNames(vault, accounts = []) {
  const out = new Set();
  try { for (const p of writtenTo(vault, accounts)) if (p.name && !/@/.test(p.name)) out.add(p.name); } catch { /* no mail */ }
  try { for (const s of tasksLib.subjects(vault)) out.add(s); } catch { /* none */ }
  try { for (const n of vault.notes.values()) { const d = n.id.split('/'); if (d.length > 1 && !/^[_.@]/.test(d[0])) out.add(d[0]); } } catch { /* none */ }
  return [...out].slice(0, 2000);
}

module.exports = { fix, sound, knownNames, KEEP };
