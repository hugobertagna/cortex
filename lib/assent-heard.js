// What a phone wrote of his answer to « Je valide ? » (lib/assent-run.js). Dictation mishears names and « je valide », and
// he says more than « oui ». Pure, by plain code, on his own words; a refusal anywhere always wins; a doubt is not a yes.
//   heardYes(text): it sounds like « je valide » or « oui » from end to end (« Ouïe, Jevalide »)
//   garbled(text): meant as an answer, perhaps, and not understood (« Allez, je te plaigne »): asked again, never a yes
//   restates(text, card, now) -> { same } or null: a yes that says the card again; same: its own day and hour
//   andThen(text, read) -> { yes, rest } or null: a yes, then something else to answer (« Oui. Au passage, … ? »)
'use strict';
const T = require('../public/task-parse');
const D = require('./direct');
const { readAssent, rules, NOT, MAX, plain } = require('./assent');

const REFUSES = /(?<![a-z])(?:pas|ne|n'[a-z]+|non|rien|aucune?s?|attend[sz]?|attendez|annule[rsz]?|stop|arrete[rsz]?|laisse[rsz]?|mais|sauf|plutot|finalement|sans)(?![a-z])/;

// ---------- by its sound ----------
// written in one go, the spaces of a dictation mean nothing: « cheval idée » is « je valide », « je balise » is not
const SOUNDS_YES = /^(?:(?:oui+e?s?|ouais?|oue|wi+)+|(?:oui+e?s?|ouais?|oue|wi+|ok|okay|allez|bon)*(?:(?:j+|g|ch)(?:eu?|ai|i)?)?[vbw]al+[iy]+[dt]+(?:e|es|er|ez|ee|et|ais|ait)?(?:tout|tous|les?|la)?)$/;
function heardYes(text) {
  const raw = String(text || '');
  return raw.length <= 60 && !/[?:\d]/.test(raw) && !REFUSES.test(plain(raw)) && SOUNDS_YES.test(plain(raw).replace(/[^a-z]/g, ''));
}

const spread = (text) => plain(text).replace(/[.,;!…]+/g, ' ; ').replace(/\s+/g, ' ').trim();
/** The words of assent at its beginning, taken out: { left, any } */
function lead(s) {
  let at = 0; let any = false; let hit = true;
  while (hit) {
    while (/[\s;]/.test(s[at] || '')) at++;
    hit = false;
    for (const [kind, re] of rules) {
      if (kind !== 'weak' && kind !== 'fill') continue;
      re.lastIndex = at;
      const m = re.exec(s);
      if (m) { hit = true; any ||= kind === 'weak'; at += m[0].length; break; }
    }
  }
  return { left: s.slice(at), any };
}
function garbled(text) {
  const raw = String(text || '').trim(); const s = spread(raw);
  if (!raw || raw.length > 60 || /[?:\d]/.test(raw) || NOT.test(s) || REFUSES.test(s)) return false;
  const left = lead(s).left.replace(/ ;/g, '').trim();
  return left.split(' ').length <= 3 && /^(?:je|j'|ge|jeu|che)(?![a-z])|^[vbw]al/.test(left);
}

// ---------- the card said again ----------
// a word as it sounds, roughly: « jamais » and « Jamet », « Perin » and « Perrin »
const soundOf = (w) => w.replace(/ph/g, 'f').replace(/qu?|ck|c(?![eiyh])/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/g(?=[eiy])/g, 'j').replace(/y/g, 'i').replace(/(?<!c)h/g, '')
  .replace(/([a-z])\1+/g, '$1').replace(/(?:ais|ait|aient|aie|et|ets|er|ez|ai|ei)$/, 'e').replace(/ai|ei/g, 'e').replace(/e?au/g, 'o').replace(/[stdxzp]+$/, '').replace(/e$/, '');
const SMALL = new Set(("tu peux pourrais il faut mets mettre met ajoute ajouter ajoutes note noter enregistre enregistrer cree creer valide valider valides confirme confirmer je veux que oui c est "
  + 'le la l les un une de du des d a au aux avec chez pour dans mon ma mes ton agenda calendrier rendez vous rdv evenement tache carte ca ce cet cette et donc moi me y').split(' '));
const DOES = /(?<![a-z])(?:mets?|mettre|ajoute[rs]?|noter?|enregistrer?|creer?|valide[rs]?|confirmer?)(?![a-z])/;
const NAMED = new Set(['les', 'chez', 'famille', 'aux', 'des', 'avec', 'madame', 'monsieur']);
const HOUR = /\d{1,2}\s*(?:h(?:eures?)?(?![a-z])\s*(?:\d{2}|et demie|et quart)?|:\d{2})|(?<![a-z])(?:midi|minuit)(?: et (?:demie?|quart))?(?![a-z])|apres[- ]midi|(?<![a-z])(?:matin|soiree|soir)(?![a-z])/g;
const PARTS = { matin: [0, 12], 'apres-midi': [12, 19], soir: [17, 24] };
const WEEK = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const DATED = new RegExp(`(?<![a-z])(${WEEK.join('|')}) (\\d{1,2})(?:er)?(?![\\d:])(?!\\s*(?:h|janv|fev|mars|avr|mai|juin|juil|aout|sept|oct|nov|dec))`);
const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** One piece of his sentence: null (it speaks of something else), or { time: null | true | false, named } */
function says(piece, card, now) {
  let s = plain(piece); let dated = null;
  const start = card.start || (card.due ? card.due + 'T00:00:00' : '');
  const at = start ? new Date(start) : null;
  const timed = at && card.type === 'event' && !card.allDay;
  // « samedi 6 », of whatever month: the card's own, or not
  s = s.replace(DATED, (m, w, n) => { dated = Boolean(at) && at.getDay() === WEEK.indexOf(w) && at.getDate() === Number(n); return ' '; });
  const days = D.days(s, now); const H = D.hours(s);
  let time = dated !== null || days.size || H.all.length || H.part || H.allDay ? Boolean(at) : null;
  if (time !== null) {
    if (time) {
      if (dated === false) time = false;
      if (days.size && !(days.size === 1 && days.has(T.ymd(at)))) time = false;
      if (H.starts.length && !(timed && H.starts.includes(hm(at)))) time = false;
      if (H.ends.length && !(timed && card.end && H.ends.includes(hm(new Date(card.end))))) time = false;
      if (H.part && !H.starts.length && !(timed && at.getHours() >= PARTS[H.part][0] && at.getHours() < PARTS[H.part][1])) time = false;
      if (H.allDay && !card.allDay) time = false;
    }
    for (let i = 0; i < 4; i++) { const w = T.findWhen(s, now); if (!w) break; s = s.slice(0, w.from) + ' ' + s.slice(w.from + w.length); }
    s = s.replace(HOUR, ' ');
  }
  const own = new Set(plain(`${card.title || card.text || ''} ${card.place || ''}`).match(/[a-z0-9]+/g));
  const sounds = new Set([...own].filter((w) => w.length > 3).map(soundOf));
  const words = s.match(/[a-z0-9]+/g) || []; let named = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (own.has(w) && !SMALL.has(w)) { named++; continue; }
    if (/^\d+$/.test(w)) { if (!at) return null; if (Number(w) !== at.getDate()) time = false; continue; } // « vendredi 25 »
    if (SMALL.has(w)) continue;
    // « jamais » is a name only where a name stands (« chez les jamais »)
    if (w.length < 4 || !sounds.has(soundOf(w)) || (NOT.test(w) && !NAMED.has(words[i - 1]))) return null;
    named++;
  }
  return { time, named };
}
function restates(text, card, now = new Date()) {
  const raw = String(text || '').trim();
  if (!/^(?:event|task|note)$/.test(card?.type || '') || !raw || raw.length > MAX || /[«»“”"`\n?]/.test(raw)) return null;
  let yes = false; let told = false; let same = true;
  for (const piece of raw.split(/[.,;!…]+/).map((x) => x.trim()).filter(Boolean)) {
    if (readAssent(piece)) { yes = true; continue; }
    const s = spread(piece);
    if (REFUSES.test(s)) return null;
    const { left, any } = lead(s);
    yes ||= any;
    if (!left) continue;
    const x = says(left, card, now);
    if (!x || (!x.named && x.time !== true)) return null; // « oui, à 13 h »: what he wants instead, for the assistant
    if (x.named && DOES.test(left)) yes = true;
    told = true; same &&= x.time !== false;
  }
  return yes && told ? { same } : null;
}

// ---------- a yes, then something else ----------
const LINKED = /^(?:et )?(?:au passage|au fait|d'ailleurs|par ailleurs|autre chose)(?![a-z])/;
const CUT = /[.!…]+\s+(?=\S)|\s+(?=(?:et )?(?:au passage|au fait|d['’]ailleurs|par ailleurs|autre chose)(?!\p{L}))/giu;
const ASKS = /^(?:et )?(?:est-ce|qu'est-ce|combien|quel(?:le)?s?|qui|ou|comment|pourquoi|il|elle|c'est|tu (?:peux|sais|pourrais)|peux[- ]tu|dis[- ]moi)(?![a-z])/;
const CHANGES = /(?<![a-z])(?:chang|modif|decal|deplac|remplac|enlev|retir|supprim|efface|rajout|ajout|met(?:s|tre|tez)?(?![a-z])|precis|corrig|repouss|avance|ecri[st]|si(?![a-z]))/;
function andThen(text, read) {
  const raw = String(text || '').trim();
  if (raw.length > 2000) return null;
  const cuts = [...raw.matchAll(CUT)].slice(0, 8).reverse(); // the longest yes first
  for (const m of cuts) {
    const yes = read(raw.slice(0, m.index));
    if (!yes) continue;
    const rest = raw.slice(m.index + m[0].length); const r = plain(rest);
    if (REFUSES.test(r) || CHANGES.test(r) || D.hours(rest).all.length) return null; // it may change the card: not a yes
    return LINKED.test(r) || (yes.strong && /\?\s*$/.test(r) && ASKS.test(r)) ? { yes, rest } : null;
  }
  return null;
}

module.exports = { heardYes, garbled, restates, andThen };
