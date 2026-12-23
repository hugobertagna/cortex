// Does the line that stays say everything the other one says? Decided here, word by word, never by Claude alone: a line
// of the profile only leaves without a click on this (lib/profile-sort.js, « Trier tout seul ce qui est sûr »).
// covers(gone, kept), each { note, section, text } -> { verdict, words, free }:
// - 'sure': every word of gone is in kept, in the same order, about the same thing;
// - 'ask': only one or two plain words are missing (« crée » / « développe »): Claude may say which word of kept (free)
//   says the same, and `agrees` checks its answer;
// - 'no': a number, a date, a name, an amount, an address missing; a negation, a doubt, another person or another time on
//   one side only; anything in between that could make it another fact. The card stays with the user.
// Wrong on the safe side: a true duplicate worded too differently is « no ».
'use strict';
const { fold } = require('./search');

const set = (s) => new Set(s.split(' '));
const STOP = set('le la les l un une des de du d a au aux en est sont je j m me mon ma mes et que qui qu dans ce cette ces c s se y');
const PREP = set('a au aux de du d en vers depuis chez sans pour par avec sur sous');
const FIRST = set('je j m me mon ma mes moi');
const BREAK = set(', ; . et ou mais puis donc car');
// what turns a fact into another one: found on one side only, the two lines do not say the same
const TURN = set('ne n pas plus jamais aucun aucune rien ni sans sauf non moins peut etre probablement sans-doute parfois souvent rarement presque environ si quand lorsque avant apres autrefois ancien ancienne anciens anciennes ancienes ex jusqu jusque bientot prochain prochaine futur future ete etait arrete arretee arreter fini finie termine terminee abandonne quitte vendu vendue perdu perdue change remplace annule prevu prevue veux voudrais aimerais compte envisage cherche espere faux fausse seulement uniquement seul seule contre deteste');
const WHO = set('tu te ton ta tes toi il elle on ils elles son sa ses lui leur leurs nous notre nos vous votre vos frere freres soeur soeurs mere pere maman papa parent parents fils fille enfant enfants cousin cousine cousins oncle tante grand-mere grand-pere mamie papi ami amie amis amies copain copine copains mari femme conjoint conjointe voisin voisine prof patron patronne chef collegue collegues client cliente');
const DATE = set('lundi mardi mercredi jeudi vendredi samedi dimanche janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre');
const COUNT = set('deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize vingt trente quarante cinquante soixante cent cents mille million millions demi demie premier premiere second seconde troisieme');
const NOT_PAST = set('fait lait parfait souhait sait plait trait portrait extrait mais jamais anglais francais portugais japonais irlandais ecossais libanais frais palais marais relais essais');
const PAST = /.{2}(ais|ait|aient|ions|iez|rai|ras|ra|rons|rez|ront)$/; // was, would, will: another time

const TOKEN = /\[\[[^\]]*\]\]|https?:\/\/\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\d{4}-\d\d-\d\d|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{1,2}\s?h\s?\d{2}\b|\d{1,2}:\d{2}\b|\d{1,2}\s?h(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])-?\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?(?![\p{L}\p{N}])|(?<![\p{L}\p{N}-])-?\d+(?:[.,]\d+)?(?![\p{L}\p{N}])|[\p{L}\p{N}]+[+#]*|[€$£%,;.:!?/&()<>=+~-]/gu;

// a line -> its words: { w: compared, raw, kind: 'stop' | 'break' | 'hard' (exact or nothing) | 'word' }
function words(text) {
  const out = [];
  let first = true;
  for (const [raw] of String(text).normalize('NFC').matchAll(TOKEN)) {
    let w = fold(raw);
    let kind = 'word';
    const hour = /^(\d{1,2})\s?(?:h\s?(\d{2})?|:(\d{2}))$/.exec(w);
    if (hour) { w = `${Number(hour[1])}:${hour[2] || hour[3] || '00'}`; kind = 'hard'; }
    else if (/^-?\d[\d \u00a0\u202f]*(?:[.,]\d+)?$/.test(w)) { w = String(Number(w.replace(/[ \u00a0\u202f]/g, '').replace(',', '.'))); if (/^0\d/.test(raw)) w = raw; kind = 'hard'; }
    else if (/^(€|euros?|eur)$/.test(w)) { w = '€'; kind = 'hard'; }
    else if (BREAK.has(w) || /^[!?()]$/.test(w)) kind = 'break';
    else if (/^[:-]$/.test(w)) continue;
    else if (STOP.has(w)) kind = 'stop';
    else if (/\d|[^\p{L}]/u.test(w) || DATE.has(w) || COUNT.has(w) || (/^\p{Lu}/u.test(raw) && (!first || /^\p{Lu}{2,}$/u.test(raw))) || (w.length === 1)) kind = 'hard';
    out.push({ w, raw, kind });
    first = false;
  }
  return out;
}

const NO = { verdict: 'no', words: [], free: [] };
const has = (list, s) => list.some((t) => s.has(t.w));
const isYear = (w) => /^(19|20)\d\d$/.test(w);
const turns = (list) => list.filter((t) => TURN.has(t.w) || WHO.has(t.w) || (PAST.test(t.w) && !NOT_PAST.has(t.w))).map((t) => t.w).sort().join(' ');

function covers(gone, kept) {
  // the summary Moi is read with every question: it does not lose a line for one of a sheet
  if (gone.note === 'Moi' && kept.note !== 'Moi') return NO;
  const a = words(gone.text);
  const b = words(kept.text);
  const need = a.filter((t) => t.kind === 'hard' || t.kind === 'word');
  if (!need.length || turns(a) !== turns(b)) return NO;
  const mine = has(a, FIRST);
  if (mine && !has(b, FIRST)) return NO;
  // under another heading, « Écrit en Node » is about something else, unless kept names it
  const about = words(gone.section || '').filter((t) => t.kind !== 'stop' && t.kind !== 'break').map((t) => t.w);
  const moved = gone.note !== kept.note || fold(gone.section || '') !== fold(kept.section || '');
  if (moved && !mine && !(about.length && about.every((w) => b.some((t) => t.w === w)))) return NO;

  const missing = [];
  const used = new Set();
  let last = -1; // place in b of the last word found
  let before = null; // and that word of a
  for (const t of need) {
    const i = b.findIndex((x, k) => k > last && x.w === t.w && x.kind !== 'stop' && x.kind !== 'break');
    if (i < 0) {
      if (t.kind === 'hard' || TURN.has(t.w) || WHO.has(t.w)) return NO;
      missing.push(t);
      before = t;
      continue;
    }
    const gap = b.slice(last + 1, i);
    if (last < 0) {
      // what comes before the first word: another subject? « je nage, je cours »: a sentence of its own
      const cut = gap.map((x) => x.kind).lastIndexOf('break');
      const lead = gap.slice(cut + 1).filter((x) => x.kind !== 'stop' && !about.includes(x.w));
      if (cut >= 0 ? !mine || !gap.slice(cut + 1).some((x) => FIRST.has(x.w)) || lead.length : lead.length > (missing.length ? 1 : 0)) return NO;
    } else {
      const inside = gap.filter((x) => x.kind !== 'stop');
      const date = isYear(t.w) || DATE.has(t.w);
      if (inside.some((x) => x.kind === 'break') && !sameGap(a, before, t, gap)) return NO;
      if (inside.some((x) => x.kind === 'hard' && !(date && (DATE.has(x.w) || /^\d{1,2}$/.test(x.w))))) return NO;
      if (inside.filter((x) => x.kind === 'word').length > 1) return NO;
      // a number stays next to what it counts
      if (before && /\d/.test(before.w) && inside.length) return NO;
    }
    if (t.kind === 'hard' && /^\p{L}/u.test(t.w)) { // « de Lyon » is not « à Lyon »
      const p = a[a.indexOf(t) - 1]?.w;
      const q = b[i - 1]?.w;
      if (p !== q && PREP.has(p) && PREP.has(q)) return NO;
    }
    used.add(i);
    last = i;
    before = t;
  }
  if (!missing.length) return { verdict: 'sure', words: [], free: [] };
  const free = b.filter((x, i) => x.kind === 'word' && !used.has(i)).map((x) => x.raw);
  if (!used.size || missing.length > 2 || free.length < missing.length) return NO;
  return { verdict: 'ask', words: missing.map((t) => t.raw), free };
}
// « Je nage, je cours » / « Je nage, je cours en club »: the same comma on both sides is no new sentence
function sameGap(a, from, to, gap) {
  const own = a.slice(a.indexOf(from) + 1, a.indexOf(to)).filter((x) => x.kind === 'break').map((x) => x.w).join(' ');
  return own === gap.filter((x) => x.kind === 'break').map((x) => x.w).join(' ');
}

// Claude's answer for an 'ask': { tout: true, mots: { « crée »: « développe » } }. Each missing word has its own word of kept
function agrees(asked, answer) {
  if (asked.verdict !== 'ask' || answer?.tout !== true || !answer.mots || typeof answer.mots !== 'object') return false;
  const said = new Map(Object.entries(answer.mots).map(([k, v]) => [fold(k), typeof v === 'string' ? fold(v).trim() : '']));
  const left = asked.free.map((w) => fold(w));
  return asked.words.every((w) => {
    const i = left.indexOf(said.get(fold(w)));
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
}

module.exports = { covers, agrees };
