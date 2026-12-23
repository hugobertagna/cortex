// Does the line that stays say everything the other one says? Decided here, word by word, never by Claude alone: a line
// of the profile only leaves without a click on this (lib/profile-sort.js, « Trier tout seul ce qui est sûr »).
// covers(gone, kept), each { note, section, text } -> { verdict, words, free }:
// - 'sure': every word of gone is in kept, in the same order, about the same thing;
// - 'ask': one or two plain words are missing (« crée » / « développe »), or everything is there in another shape: the
//   order, the punctuation, what comes first, words in between, « à » / « de », a word that shades something in kept only
//   (check: « prévu », « quand »). Claude says whether kept says it ALL, what would be missing, and which word of kept (free)
//   says each missing one; `agrees` checks its answer;
// - 'no', never asked, `why` says it: a number, a date, a name, an amount, an address missing or about something else; a
//   negation or a person on one side only; a fact that is over, doubtful or limited in one of them; a line of Moi for one of
//   a sheet. The card stays with the user.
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
const NOT = set('ne n pas plus jamais aucun aucune rien ni sans sauf non moins');
// over (« j'ai arrêté », « ancien emploi »): in kept only, gone was still true. Never asked, wherever it is
const OVER = set('arrete arretee arretes arretees arreter fini finie finis finies termine terminee terminer abandonne abandonnee abandonner quitte quittee quitter vendu vendue vendus vendues perdu perdue annule annulee ancien ancienne anciens anciennes ancienes ex autrefois faux fausse deteste');
// a doubt, a wish, a limit: never asked when it is said of the fact itself (the same piece of sentence)
const MAYBE = set('peut-etre probablement sans-doute parfois rarement presque voudrais aimerais veux envisage espere cherche jusqu jusque bientot futur future contre');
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

// why: said to the user; soft: words are missing, nothing says that the fact is another one
const no = (why, soft = false) => ({ verdict: 'no', why, soft, words: [], free: [], check: [] });
const has = (list, s) => list.some((t) => s.has(t.w));
const isYear = (w) => /^(19|20)\d\d$/.test(w);
const isPast = (t) => PAST.test(t.w) && !NOT_PAST.has(t.w);
const shades = (t) => TURN.has(t.w) || OVER.has(t.w) || isPast(t);
const sorted = (list) => list.map((t) => t.w).sort().join(' ');
const turns = (list) => sorted(list.filter((t) => shades(t) || WHO.has(t.w)));
// « travaille » and « travaillé » are the same letters once folded, not the same time
const done = (t) => /\u00e9e?s?$/i.test(t.raw);
const same = (x, t) => x.w === t.w && done(x) === done(t);

function covers(gone, kept) {
  // the summary Moi is read with every question: it does not lose a line for one of a sheet
  if (gone.note === 'Moi' && kept.note !== 'Moi') return no('ton résumé Moi la perdrait');
  const a = words(gone.text);
  const b = words(kept.text);
  // a name that starts the line is written like any first word: « Brico est… », « Brico : … »
  if (a[0]?.kind === 'word' && /^\p{Lu}[\p{L}\p{N}-]*\s*(?:est|sont|a|ont|:)\s/u.test(gone.text.normalize('NFC'))) a[0].kind = 'hard';
  const need = a.filter((t) => t.kind === 'hard' || t.kind === 'word');
  if (!need.length) return no('rien à comparer', true);
  const mine = has(a, FIRST);
  if (mine && !has(b, FIRST)) return no("l'autre ne parle peut-être pas de toi");
  // under another heading, « Écrit en Node » is about something else, unless kept names it
  const about = words(gone.section || '').filter((t) => t.kind !== 'stop' && t.kind !== 'break').map((t) => t.w);
  const moved = gone.note !== kept.note || fold(gone.section || '') !== fold(kept.section || '');
  if (moved && !mine && !(about.length && about.every((w) => b.some((t) => t.w === w)))) return no("l'autre est sous un autre titre", true);
  const strict = inOrder(a, b, need, mine, about);
  return strict || anyShape(a, b, need);
}

// the same words in the same order -> 'sure', or 'ask' for a plain word or two; null: another shape
function inOrder(a, b, need, mine, about) {
  if (turns(a) !== turns(b)) return null;
  const missing = [];
  const used = new Set();
  let last = -1; // place in b of the last word found
  let before = null; // and that word of a
  for (const t of need) {
    const i = b.findIndex((x, k) => k > last && same(x, t) && x.kind !== 'stop' && x.kind !== 'break');
    if (i < 0) {
      if (t.kind === 'hard' || TURN.has(t.w) || WHO.has(t.w)) return null;
      missing.push(t);
      before = t;
      continue;
    }
    const gap = b.slice(last + 1, i);
    if (last < 0) {
      // what comes before the first word: another subject? « je nage, je cours »: a sentence of its own
      const cut = gap.map((x) => x.kind).lastIndexOf('break');
      const lead = gap.slice(cut + 1).filter((x) => x.kind !== 'stop' && !about.includes(x.w));
      if (cut >= 0 ? !mine || !gap.slice(cut + 1).some((x) => FIRST.has(x.w)) || lead.length : lead.length > (missing.length ? 1 : 0)) return null;
    } else {
      const inside = gap.filter((x) => x.kind !== 'stop');
      const date = isYear(t.w) || DATE.has(t.w);
      if (inside.some((x) => x.kind === 'break') && !sameGap(a, before, t, gap)) return null;
      if (inside.some((x) => x.kind === 'hard' && !(date && (DATE.has(x.w) || /^\d{1,2}$/.test(x.w))))) return null;
      if (inside.filter((x) => x.kind === 'word').length > 1) return null;
      // a number stays next to what it counts
      if (before && /\d/.test(before.w) && inside.length) return null;
    }
    if (t.kind === 'hard' && /^\p{L}/u.test(t.w)) { // « de Lyon » is not « à Lyon »
      const p = a[a.indexOf(t) - 1]?.w;
      const q = b[i - 1]?.w;
      if (p !== q && PREP.has(p) && PREP.has(q)) return null;
    }
    used.add(i);
    last = i;
    before = t;
  }
  if (!missing.length) return { verdict: 'sure', words: [], free: [], check: [] };
  const free = b.filter((x, i) => x.kind === 'word' && !used.has(i)).map((x) => x.raw);
  if (!used.size || missing.length > 2 || free.length < missing.length) return null;
  return { verdict: 'ask', words: missing.map((t) => t.raw), free, check: [] };
}

// every word looked for wherever it is: what may be asked to Claude, once nothing says that the fact is another one
function anyShape(a, b, need) {
  const of = (list, s) => sorted(list.filter((t) => s.has(t.w)));
  if (of(a, NOT) !== of(b, NOT)) return no('une négation dans une seule des deux');
  if (new Set(a.filter((t) => WHO.has(t.w)).map((t) => t.w)).size !== new Set([...a, ...b].filter((t) => WHO.has(t.w)).map((t) => t.w)).size || a.some((t) => WHO.has(t.w) && !b.some((x) => x.w === t.w))) return no('pas la même personne');
  if (of(a, OVER) !== of(b, OVER)) return no("l'une dit que c'est fini");
  const used = new Set();
  const missing = [];
  for (const t of need) {
    const i = b.findIndex((x, k) => !used.has(k) && same(x, t) && x.kind !== 'stop' && x.kind !== 'break');
    if (i >= 0) { used.add(i); continue; }
    if (b.some((x) => x.w === t.w && done(x) !== done(t))) return no("l'une est au passé");
    if (t.kind === 'hard') return no(`« ${t.raw} » n'est pas dans l'autre`);
    if (shades(t)) return no(`« ${t.raw} » nuance, et n'est pas dans l'autre`);
    missing.push(t);
  }
  const wrong = counted(a, b);
  if (wrong) return no(`« ${wrong} » ne compte pas la même chose`);
  const left = a.filter(shades).map((t) => t.w);
  const check = b.filter((x) => shades(x) && !(left.includes(x.w) && left.splice(left.indexOf(x.w), 1)));
  // the pieces of kept that say the fact: a doubt there is about it
  let start = 0;
  for (let i = 0; i <= b.length; i++) {
    if (i < b.length && b[i].kind !== 'break') continue;
    const piece = b.slice(start, i);
    const maybe = piece.find((x, k) => check.includes(x) && (MAYBE.has(x.w) || (x.w === 'peut' && piece[k + 1]?.w === 'etre')));
    const about = piece.some((x, k) => used.has(start + k) && !shades(x));
    if (maybe && about) return no(`« ${maybe.raw} » dans une seule des deux`);
    // a word of gone not found, and a past there: « je travaille » / « je travaillais »
    if (missing.length && about && piece.some((x) => check.includes(x) && isPast(x))) return no("l'une est au passé");
    start = i + 1;
  }
  const free = b.filter((x, i) => x.kind === 'word' && !used.has(i) && !shades(x) && !WHO.has(x.w)).map((x) => x.raw);
  if (missing.length > 2 || used.size < Math.max(1, missing.length) || free.length < missing.length) return no(`l'autre ne dit pas ${missing.slice(0, 3).map((t) => `« ${t.raw} »`).join(', ')}`, true);
  return { verdict: 'ask', shape: true, words: missing.map((t) => t.raw), free, check: check.map((x) => x.raw) };
}
// a number stays with what it counts (« 20 ans » is not « 20 vélos depuis 3 ans »), and kept has no other number of the
// same thing (« 25 € »). -> the number at fault, or null
function counted(a, b) {
  const digit = (t) => t && /^-?\d+(\.\d+)?$/.test(t.w);
  const next = (list, i) => { const t = list[i + 1]; return t && (t.kind === 'word' || t.kind === 'hard') && !digit(t) ? t.w : null; };
  const numbers = a.filter(digit).map((t) => t.w);
  // what the number at i counts: the first of the three words after it that is `unit`, nothing exact in between
  const counts = (i, unit) => {
    for (let k = i + 1, n = 0; k < b.length && n < 3; k++) {
      if (b[k].w === unit) return true;
      if (b[k].kind === 'break' || b[k].kind === 'hard') return false;
      if (b[k].kind === 'word') n++;
    }
    return false;
  };
  for (let i = 0; i < a.length; i++) {
    const unit = digit(a[i]) && next(a, i);
    if (!unit || !b.some((x) => x.w === unit)) continue; // said another way: a missing word, asked
    if (!b.some((x, k) => x.w === a[i].w && counts(k, unit))) return a[i].raw;
    const other = b.find((x, k) => digit(x) && !numbers.includes(x.w) && counts(k, unit));
    if (other) return other.raw;
  }
  return null;
}
// « Je nage, je cours » / « Je nage, je cours en club »: the same comma on both sides is no new sentence
function sameGap(a, from, to, gap) {
  const own = a.slice(a.indexOf(from) + 1, a.indexOf(to)).filter((x) => x.kind === 'break').map((x) => x.w).join(' ');
  return own === gap.filter((x) => x.kind === 'break').map((x) => x.w).join(' ');
}

// the words of gone that kept does not have, shown to the user (« Retirer plusieurs »)
function lost(gone, kept) {
  const b = new Set(words(kept).map((t) => t.w));
  return [...new Set(words(gone).filter((t) => (t.kind === 'hard' || t.kind === 'word') && !PREP.has(t.w) && !b.has(t.w)).map((t) => t.raw))];
}

// Claude's answer for an 'ask': { tout: true, manque: '', mots: { « crée »: « développe » } }. Nothing would be lost (manque
// said, and empty), and each missing word has its own word of kept
function agrees(asked, answer) {
  if (asked.verdict !== 'ask' || answer?.tout !== true || typeof answer.manque !== 'string' || answer.manque.trim() || !answer.mots || typeof answer.mots !== 'object') return false;
  const said = new Map(Object.entries(answer.mots).map(([k, v]) => [fold(k), typeof v === 'string' ? fold(v).trim() : '']));
  const left = asked.free.map((w) => fold(w));
  return asked.words.every((w) => {
    const i = left.indexOf(said.get(fold(w)));
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
}

module.exports = { covers, agrees, lost };
