// What is heard of an answer (context.voice: the phone's voice mode, and Siri), when the screen keeps all of it. The model
// is asked to be short (VOICE_HINT, lib/assist.js); here plain code sees to it. One place for both: the page and Siri
// say the « say » events, in their order, and nothing else.
//   - the model: MAX words, two sentences. The answer comes first, so it is the end that goes, and « La suite est à
//     l'écran » says so. Never cut inside an amount, an hour or a question; a question is said whole or not at all, the
//     last one always, since the microphone opens after it;
//   - Cortex (event.own, lib/ai-screen.js): whole, for it says what was written, or asks before writing;
//   - a card Cortex is about to read (« Je valide ? »): the model is silent about it, so it is heard once;
//   - what was not done (« je n'ai pas pu… ») is said whole, whatever the room left. And the model never says that
//     something is written: Cortex does, when it is. A « c'est ajouté » with nothing behind it is not said, NOTHING is;
//   - « lis-moi ce mail », « explique », « la suite »: he asks to hear more, WIDE words.
// Pure (no file, no network). Events in, events out: the text ones as they came, and { type: 'say', text } or { type: 'say',
// more: true } (the rest is on the screen). A first empty « say » tells the page that Cortex chooses what is said.
'use strict';
const T = require('../public/task-parse');
const D = require('./direct');
const night = require('./night');
const Answer = require('../public/answer');
const { speakable, speechCut } = require('../public/voice');

const MAX = 25; // about ten seconds
const WIDE = 150; // about a minute
const WHOLE = 45; // a sentence with no good place to cut is said to its end, up to here

const count = (s) => (String(s).match(/\S+/g) || []).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const plain = (s) => T.plain(String(s || '')).replace(/[’`]/g, "'");

// he asks for a text, or for more of one
const MORE = /(?<![a-z])(?:(?:re)?(?:lis|lire)|lecture|detail\w*|expli(?:que|quer|cation)\w*|raconte\w*|recite\w*|developpe\w*|enumere\w*|en entier|mot (?:a|pour) mot|la suite|continue\w*|(?:dis|dire)[- ]m'?en plus)(?![a-z])/;
const wants = (text) => MORE.test(plain(text));

/** The end of the first sentence of s, 0 when it is not finished yet. */
function sentenceEnd(s) {
  if ((s.match(/```/g) || []).length % 2) s = s.slice(0, s.lastIndexOf('```')); // a block of code still open: nothing in it
  for (const m of s.matchAll(/[.!?…](?=[»")\]*_\s]*\s)|\n/g)) {
    const to = m.index + 1;
    if (!s.slice(0, to).trim()) continue;
    // speechCut knows the points that end nothing (« M. », « 1. ») and the blocks of code
    if (speechCut(s.slice(0, to) + ' ', false) !== to) continue;
    return to + /^[»")\]*_]*/.exec(s.slice(to))[0].length;
  }
  return 0;
}

// a comma that opens a condition: what comes before it, alone, would say something else
const TURNS = /^(?:sauf|mais|sans|si|s'ils?|a condition|excepte|hors|hormis|pas|et non|ou|a moins|uniquement|seulement)(?![a-z])/;
// « en deux fois : … , … »: how many, then the list, which he can ask for
const SEVERAL = /(?:\d|(?<![a-z])(?:deux|trois|quatre|cinq|six|sept|huit|neuf|dix|plusieurs|quelques)(?![a-z]))/;
const TIGHT = 15; // a sentence longer than this loses its list, to leave room for the next one
const LINKING = new Set('le la les un une des de du d a au aux et ou en par sur pour que qui dans avec ne pas plus son sa ses mon ma mes ton ta tes ce cet cette est sont'.split(' '));
/** The beginning of a long sentence, at a place where it still means what it says. */
function shorten(s, max = MAX) {
  if (count(s) <= (max === WIDE ? WIDE : TIGHT) || /\?[»")\s]*$/.test(s)) return s;
  const at = [];
  let n0 = 0; let from = 0;
  for (const m of s.matchAll(/\s?[,;:—–](?=\s)/g)) {
    const rest = plain(s.slice(m.index + m[0].length, m.index + 300)).trim();
    if (TURNS.test(rest)) break; // « sauf le lundi, le mardi »: nor anywhere after
    n0 += count(s.slice(from, m.index)); from = m.index;
    if (n0 > max) break;
    at.push({ i: m.index, n: n0, colon: m[0].includes(':'), list: m[0].includes(':') && SEVERAL.test(plain(s.slice(0, m.index))) && /[,;]\s| et /.test(rest) });
  }
  const list = at.find((x) => x.list && x.n >= 4 && x.n <= max);
  if (list) return s.slice(0, list.i).trim() + '.';
  if (count(s) <= max) return s;
  const cut = at.filter((x) => !x.colon && x.n >= 4 && x.n <= max).pop();
  if (cut) return s.slice(0, cut.i).trim() + '.';
  if (count(s) <= WHOLE) return s;
  // no comma at all: between two words, never next to a number nor after a small word
  const words = s.split(/\s+/);
  let n = max;
  while (n > 5 && (/\d|€|%|(?:^|\s)(?:h|heures?|euros?)(?:\s|$)/.test(words[n - 1] + ' ' + words[n]) || LINKING.has(plain(words[n - 1])))) n--;
  return words.slice(0, n).join(' ').replace(/[.,;:]*$/, '') + '.';
}

// the words of a source, of a table: seen, never heard
const LINK = /\[\[([^[\]\n]{1,400})\]\]/g;
const REFS = /[ \t]*\((?:sources?|vu dans|voir|d['’]après)?[ \t]*:?[ \t]*(?:\[\[[^[\]\n]{1,400}\]\][ \t]*(?:,|;|et)?[ \t]*)+\)/gi;
const heard = (md) => speakable(md.replace(REFS, '').replace(LINK, (m, x) => x.split('|').pop().split('/').pop()), Infinity);

// about the card itself, its refusal or its making: Cortex reads the card right after
const OF_CARD = /(?<![a-z])(?:accord|valid\w*|confirm\w*|cartes?|attend\w*|attente|refus\w*|erreur\w*|doublons?|desole\w*|pardon|excuse\w*|j'ai compris|refai[ts]|prepar\w*|propos\w*|a ta place|je (?:l'|le |la |les )?ai (?:mis|note|ajoute|refait)\w*)(?![a-z])/;
const SMALL = new Set(['avec', 'chez', 'dans', 'pour', 'cette', 'tout', 'toute']);
const nameWords = (s) => [...new Set(plain(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !SMALL.has(w)))];
const named = (text, cards) => {
  const has = new Set(plain(text).split(/[^a-z0-9]+/));
  return cards.some((c) => { const w = nameWords(c.title || c.subject || c.text || c.what || c.current?.title); return w.length > 0 && w.filter((x) => has.has(x)).length * 2 >= w.length; });
};
// a site waits for him (public/desk-link.js): Cortex says so, and what to touch
const OF_LOGIN = /(?<![a-z])(?:connect\w*|connexion|identif\w*|mots? de passe|codes?|session|boutons?|ecran)(?![a-z])/;
const ofLogin = (text, cards) => cards.some((c) => c.type === 'site_login') && OF_LOGIN.test(plain(text));
const ofCard = (text, cards) => OF_CARD.test(plain(text)) || ofLogin(text, cards) || named(text, cards);

// the verbs of what Cortex writes for him
const DONE = '(?:ajout|not|enregistr|cre|deplac|decal|modifi|chang|supprim|effac|annul|envoy|coch|rang|archiv|valid|programm|planifi)(?:e|ee|es|ees)|mis(?:e|es)?|inscrite?s?|parti(?:e|s|es)?';
// it could not, it did not: he must know
const FAILED = new RegExp(`(?<![a-z])(?:n'ai (?:\\S+ )?(?:pas|rien)|ne (?:peux|peut|pouvais) (?:\\S+ )?(?:pas|rien)|pas (?:pu|reussi)|impossible|echou\\w*|rien n'(?:a|est)|n'(?:a|est|ont|sont) (?:\\S+ )?(?:pas|rien) (?:\\S+ ){0,2}(?:${DONE}))(?![a-z])`);
// « c'est ajouté », « je l'ai noté », « ton mail est bien parti »
const CLAIM = new RegExp(`(?<![a-z])(?:(?:c'est|voila|ca y est,?) (?:bien |bon,? |tout )?(?:fait|bon|${DONE})|(?:j'ai|je (?:l'|les |t'|te l'|te les |vous )ai) (?:\\S+ )?(?:${DONE})|(?:est|sont|a ete|ont ete) (?:maintenant |desormais |bien )(?:${DONE})|(?:est|sont|a ete|ont ete) (?:ajoute|note|enregistre|inscrit|mis)e?s? (?:a|dans|sur) (?:ton|ta|tes))(?![a-z])`);
// « tu as envoyé le mail ? »: about before, not about this answer
const BEFORE = /(?<![a-z])(?:as[- ]tu|tu (?:l'|les |m')?as|t'as|deja)(?![a-z])/;
const NOTHING = 'Je n\'ai rien fait.';

/**
 * out: where the events go; ask: his words; cards(): those Cortex will read at the end of this answer, [] when it will
 * not (lib/routes/ai.js); restates(sentence, lines): it only says again what Cortex said; writes: false when the
 * model writes by itself (the interview). -> emit(event)
 */
function listener({ out, ask = '', cards = () => [], restates = () => false, writes = true }) {
  const wide = wants(ask);
  const max = wide ? WIDE : MAX;
  let seg = ''; let at = 0; // the model's words since the last line of Cortex; how far they were read
  let n = 0; let sentences = 0; // said by the model
  let shut = false; // no more room: nothing later jumps in
  let left = false; // something he may want was not said
  let question = ''; // the model's last one, when it had no room
  let kept = ''; // silent about a card: said after all if nothing else is
  let mine = ''; // the lines of Cortex
  let truth = !writes || BEFORE.test(plain(ask)); // what the model says was done may be: said
  let claimed = false;
  let spoke = false; let asks = false; // Cortex asked something

  const say = (text) => { spoke = true; out({ type: 'say', text }); };
  function sentence(raw) {
    let text = heard(raw).trim();
    if (/\((?:tableau|code)\)/.test(text)) { left = true; text = text.replace(/\((?:tableau|code)\)/g, ' ').trim(); }
    text = text.replace(/\s*\(lien\)/g, '').replace(/\s+/g, ' ').replace(/\s+([.,])/g, '$1');
    if (!count(text)) return;
    if (mine && restates(text, mine)) return;
    const about = cards(); const p = plain(text);
    if (FAILED.test(p)) { if (!about.length || !(named(text, about) || ofLogin(text, about))) { say(text); n += count(text); sentences++; } else kept ||= text; return; }
    if (!truth && !/\?[»")\s]*$/.test(text) && CLAIM.test(p)) { claimed = true; return; }
    if (about.length && ofCard(text, about)) { kept ||= text; return; }
    const w = count(text);
    const item = /^\s*(?:[-*+•]|\d+[.)])\s/.test(raw); // a line of a list goes with the one that opens it
    const room = !shut && (item || wide || sentences < 2) && n + w <= max;
    if (/\?[»")\s]*$/.test(text) && !room && !(n === 0 && !shut)) { if (question) left = true; question = text; return; }
    if (shut || (!room && n)) { shut = left = true; return; }
    const t = wide ? shorten(text, WIDE) : shorten(text);
    if (t !== text) left = true;
    n += count(t);
    if (!item) sentences++;
    say(t);
  }
  function read(final) {
    const s = Answer.spoken(seg);
    final ||= s.length < seg.length; // what follows is folded, or buttons
    for (;;) {
      const rest = s.slice(at);
      const to = sentenceEnd(rest) || (final ? rest.length : 0);
      if (!to) return;
      at += to;
      sentence(rest.slice(0, to));
    }
  }
  function end() {
    read(true);
    if (claimed && !mine) say(NOTHING);
    if (question && !asks) { say(question); return; }
    if (!spoke && kept) { say(shorten(kept)); return; }
    if (left && !asks) out({ type: 'say', more: true });
  }

  out({ type: 'say', text: '' });
  return (ev) => {
    if (ev.type === 'text' && ev.own !== undefined) {
      const { own, ...shown } = ev;
      read(true);
      seg = ''; at = 0;
      sentences++; // after what Cortex says, one more sentence at the most
      mine += `\n${shown.delta}`;
      if (own.trim()) say(own);
      asks = /\?\s*$/.test(own);
      return out(shown);
    }
    if (ev.type === 'text') { out(ev); seg += ev.delta || ''; return /[.!?…\n]/.test(seg.slice(-String(ev.delta || '').length - 4)) ? read(false) : undefined; }
    if (ev.type === 'tool' && ev.write && !ev.quiet) truth = true; // a file open in Cortex, changed by a tool: no line says it
    if (ev.type === 'tool' && seg.trim()) seg += '\n\n'; // a new paragraph after a step, as on the page
    if ((ev.type === 'done' && !ev.aborted) || ev.type === 'error') end();
    return out(ev);
  };
}

// ---------- the lines of Cortex, as they are heard ----------
/** « ce soir à 19 h 30 », « demain midi », « samedi à 15 h »; further than a week, the date in full. */
function whenSaid(x, now = new Date()) {
  const d = new Date(x.start);
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
  const whole = D.whenOf(x, now);
  // a stay says its two dates; at night « demain » means two days (lib/night.js): the day by its name
  if (days < 0 || days > 6 || (x.allDay && / au /.test(whole))) return whole;
  const name = d.toLocaleDateString('fr-FR', { weekday: 'long' });
  const near = night.isNight(now) ? '' : days === 0 ? (!x.allDay && d.getHours() >= 18 ? 'ce soir' : "aujourd'hui") : days === 1 ? 'demain' : '';
  const day = near || (days === 0 ? `aujourd'hui ${name}` : name);
  if (x.allDay) return `${day}, toute la journée`;
  if (x.until && x.end) return `${day} de ${D.hourText(x.start)} à ${D.hourText(x.end)}`;
  const hour = D.hourText(x.start);
  return hour === '12 h' ? (day === "aujourd'hui" ? 'ce midi' : `${day} midi`) : `${day} à ${hour}`;
}
const dueSaid = (due, now) => `pour ${whenSaid({ start: due + 'T12:00:00', allDay: true }, now).split(',')[0]}`;

/**
 * A line of lib/direct-run.js, from what it wrote (e), not from its words. named: say what it is (several were written);
 * usual: the agenda things go to when he names none. '' : the line as it is.
 */
function short(e, { named = false, usual = '', now = new Date() } = {}) {
  if (e.edited || !(e.type === 'task' || (e.type === 'event' && ['add', 'move', 'update'].includes(e.what)))) return ''; // deleted: whole
  const add = e.type === 'task' || e.what === 'add';
  const when = e.type === 'task' ? (e.due ? dueSaid(e.due, now) : '') : e.fields?.start ? whenSaid(e.fields, now) : '';
  // moved, or from a mail: which one is not in his own words; without a date there would be nothing left to check
  const title = named || e.from || !add || !when ? D.flat(e.title) : '';
  const where = e.type === 'event' && e.where && (!add || e.where !== usual) ? e.where : '';
  const from = e.from ? `d'après ${String(e.from).split(' «')[0]}` : '';
  const what = [title, when, where, from].filter(Boolean).join(', ');
  return `C'est ${add ? 'noté' : e.what === 'move' ? 'déplacé' : 'modifié'}${what ? (title ? ' : ' : ', ') + what : ''}.${e.once ? ` ${e.once}` : ''}`;
}

module.exports = { listener, short, whenSaid, dueSaid, shorten, wants, count, sentenceEnd, MAX, WIDE };
