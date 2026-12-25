// What the assistant's engines say, before it reaches a screen (both engines, lib/routes/ai.js): no technical nor
// English message (it goes to the log), no « Je vais chercher… » nor note to itself between two steps, a capture of the
// browser as a picture, and as sources the notes the answer names.
'use strict';
const { explain } = require('../public/errors.js');
const Answer = require('../public/answer.js');
const { Sources } = require('./ai-sources');

const STEP_FAILED = "Cette étape n'a pas abouti.";
const STOPPED = "La réponse s'est interrompue. Réessaie dans un instant.";
const HOLD = 240; // characters of a beginning kept back while it may be an aside

// ---------- French or not ----------
const EN = new Set('the is are was were not no such available tool this that these with for to of and or your you be been cannot can failed found please must has have had from by does did error invalid unable denied exceeded empty page tree at it i let me my we need should will would check look search looking now but there which when what where into use using user content request response missing expected because'.split(' '));
const FR = new Set('le la les un une des du de est sont pas ne que qui pour dans sur avec ce cette ces il elle je tu ton ta tes mon ma mes ou où par au aux plus se sa son ses en et à été être fait trop déjà rien aucun aucune déjà vérifie réessaie'.split(' '));
function english(text, least = 1) {
  const words = String(text || '').replace(/«[^»]*»|"[^"\n]*"|`[^`]*`|\[\[[^\]]*\]\]/g, ' ').toLowerCase().replace(/n't\b/g, ' not').match(/[a-zà-ÿœ]+/g) || [];
  let en = 0; let fr = 0;
  for (const w of words) { if (EN.has(w)) en += 1; if (FR.has(w) || /[éèêàùçôîû]/.test(w)) fr += 1; }
  return en > fr && en >= least && (en >= 2 || !fr);
}
// a program's words: the name of a tool, a class of error, a code, a path of the server, JSON, a trace
const CODE = /\bmcp__|<\/?tool_use_error|\b[A-Za-z]*(?:Error|Exception)\b|\bE[A-Z]{4,}\b|\b(?:undefined|null|NaN)\b|[{}]|\bat \S+:\d+|(?:^|[\s(])\/(?:tmp|home|var|usr|root|opt)\/|\bstdin\b|\bstderr\b/;
const technical = (text) => {
  const t = String(text || '');
  // after « : », a name may hold one such word
  return CODE.test(t.replace(/«[^»]*»/g, ' ')) || t.split(/\s:\s/).some((x, i) => english(x, i ? 2 : 1));
};
/** An error as the user may read it: Cortex's own French words, or what stands for a program's. */
function plain(message, instead) {
  const t = String(message || '').replace(/^\s*Error:\s*/, '').trim();
  const x = explain(t);
  if (x.kind) return x.message;
  return !t || technical(t) ? instead : t.slice(0, 300);
}
// for the log: what a program said, without what it quotes (a note's name, a search)
const forLog = (s) => String(s || '').replace(/«[^»]*»|"[^"\n]*"|'[^'\n]{3,}'/g, '…').replace(/\s+/g, ' ').slice(0, 300);

// ---------- asides ----------
// what it says it is about to do, in French: worth nothing once a step follows
const ABOUT = /^(?:(?:bon|ok|d'accord|alors|parfait|très bien|maintenant|d'abord|ensuite|puis)\b[ ,:.!]*)*(?:je (?:vais|regarde|cherche|vérifie|lis|relis|consulte|parcours|commence|continue|jette|croise|complète|m'en occupe|te (?:prépare|cherche|regarde))|j'(?:ouvre|essaie|essaye|explore|élargis|affine|approfondis|ai besoin de)|laisse-moi|un instant|voyons|cherchons|regardons|allons|rien de (?:net|clair)|pas de résultat|il me (?:faut|manque)|reste à)/i;
// a note to itself in English: never part of an answer
const SELF = /^(?:let me|let's|now (?:let|i)|i(?:'ll| will| need to| should| can)\b|quick(?:ly)?\b|checking|looking|searching|the (?:user|tool|search|accessibility|page|query|results?)\b|no (?:results?|matches|such)\b|week ?:|okay|first,|next,|so (?:i|the)\b|based on|hmm)/i;
const FIRST = /^[\s\S]*?(?:[.!?…:](?=\s|$)|\n)/; // the first sentence, once it is over
const NOTE = /^[\s\S]*?(?:[.!?…](?=\s|$)|\n)/; // the same, « Week: … » whole

/**
 * The engine's emit, for a screen. ask: the question; out(event): the page and the kept turn; vault: for the sources;
 * shot(bytes): keeps a capture and gives its number (lib/ai-shots.js).
 */
function screen({ out, ask = '', vault = null, shot = () => null, log = (...a) => console.error('[assistant]', ...a) }) {
  const wantsEnglish = /\b(?:anglais|english|tradui|traduction|translate)/i.test(ask);
  let said = ''; // what the page holds, as text
  let held = ''; // the beginning of a passage, kept back
  let open = false; // this passage goes straight to the page
  let last = null; // the last capture
  let sources = null;
  let brk = false;

  const text = (delta) => { if (!delta) return; if (brk && said.trim()) said += '\n\n'; brk = false; said += delta; out({ type: 'text', delta }); };
  const settle = (final) => {
    // an English note to itself goes, whatever follows
    while (held && !wantsEnglish) {
      const lead = /^\s*/.exec(held)[0].length;
      const line = NOTE.exec(held.slice(lead))?.[0];
      if (!line || !SELF.test(line) || !english(line)) break;
      held = held.slice(lead + line.length);
    }
    const start = held.trimStart();
    if (!start) return;
    const sure = FIRST.exec(start);
    if (!final) {
      if (start.length < HOLD && (!sure || ABOUT.test(start) || (!wantsEnglish && english(sure[0])))) return;
      if (start.length < HOLD && !wantsEnglish && SELF.test(start) && !NOTE.test(start)) return; // a note to itself, not over yet
      // too short to tell: « Je » may go on
      if (!sure && start.length < HOLD) return;
    }
    open = true;
    text(said.trim() ? held : start);
    held = '';
  };

  return function emit(ev) {
    if (ev.type === 'text') {
      if (open) return text(ev.delta);
      held += ev.delta || '';
      return settle(false);
    }
    if (ev.type === 'image') { last = ev.bytes; return; }
    if (ev.type === 'tool') {
      // what was only about to be done, or an English aside, never shows; the rest does
      const t = held.trim();
      if (t && !(t.length < HOLD && (ABOUT.test(t) || (!wantsEnglish && english(t))))) text(held);
      held = ''; open = false; brk = true;
      return out(ev);
    }
    if (ev.type === 'tool_error') {
      const message = plain(ev.message, STEP_FAILED);
      if (message === STEP_FAILED) log('étape en échec :', ev.tool || '?', ':', forLog(ev.message));
      return out({ type: 'tool_error', label: ev.label, message });
    }
    if (ev.type === 'sources') { sources = ev; return; }
    if (ev.type === 'error' || ev.type === 'done') {
      settle(true);
      held = ''; open = false;
      if (ev.type === 'error') {
        const message = plain(ev.message, STOPPED);
        if (message === STOPPED) { log('réponse en échec :', forLog(ev.message)); return out({ ...ev, message, retry: ev.retry ?? true }); }
        return out({ ...ev, message });
      }
      const p = Answer.parse(said);
      const from = named(sources, p.cited, vault);
      if (from) out(from);
      sources = null;
      if (p.shot && last) {
        let id = null;
        try { id = shot(last); } catch (e) { log('capture pas gardée :', forLog(e.message)); }
        if (id) out({ type: 'shot', id });
      }
      last = null;
      return out(ev);
    }
    return out(ev);
  };
}

// The sources under the answer: the notes, mails and events it names when it names some, with what cannot be named (a
// web page, an attachment, a Drive file, the « Argent » screen or its « Allumer et répondre »); otherwise all that was read
function named(ev, cited, vault) {
  if (!cited.length || !vault) return ev;
  const s = new Sources(vault);
  for (const id of cited) s.note(id);
  if (!s.size) return ev;
  for (const x of ev?.items || []) if (x.url || x.kind === 'attachment' || x.kind === 'money') s._add(x.url || (x.go ? JSON.stringify(x.go) : `${x.id}#${x.label}`), x);
  return s.event();
}

// ---------- what Cortex says itself ----------
const CHOICE = /^[ \t]*(?:[-*][ \t]+)?\**Choix\**[ \t]?:/i;
const MAY_BE_CHOICE = /^[ \t]*(?:[-*][ \t]*)?\**(?:c(?:h(?:o(?:i(?:x\**[ \t]?)?)?)?)?)?$/i;

/**
 * The lines of Cortex (« Ajouté : … », « À quelle heure ? », lib/direct-run.js) among the model's words: always shown
 * whole, never folded (Answer.OWN), and said once. After one, the words of the model are held back while they only say
 * it again (restates(text, lines)); offers(): Cortex shows answers to touch, so the model's own « Choix » goes.
 * out: the page and the kept turn. -> { say(line), emit(event) }, emit being the out of screen(). A line of Cortex carries
 * `own`, the words to hear for it (lib/aloud.js): the line itself, or the shorter one given as `heard`.
 */
function ownLines({ out, restates, offers = () => false }) {
  let shown = ''; let brk = false; // what the page holds; a step came since
  let own = ''; // what Cortex has said since the last words of the model that were shown
  let held = ''; // the model's words since, kept back
  let line = ''; // the beginning of a line that may be a « Choix »
  let start = true; // the next letter begins a line
  let tail = []; // a question of Cortex: it ends the answer

  const write = (delta, heard) => { if (!delta) return; if (brk && shown.trim()) shown += '\n\n'; brk = false; shown += delta; out({ type: 'text', delta, ...(heard === undefined ? {} : { own: heard }) }); };
  const release = (last) => {
    const h = held; held = '';
    if (!h.trim() || (last && restates(h, own))) return;
    if (!last) own = '';
    write(`\n\n${h.trimStart()}`);
  };
  const words = (delta) => {
    if (!delta) return;
    if (!own) return write(delta);
    held += delta;
    if (held.length > 200 || !restates(held.replace(/\S*$/, ''), own)) release(false);
  };
  // letter by letter only while Cortex offers its answers: a « Choix » line is left out, whatever pieces it comes in
  const pass = (delta) => {
    if (!line && !offers()) { if (delta) start = delta.endsWith('\n'); return words(delta); }
    let go = '';
    for (const ch of String(delta || '')) {
      if (!start && !line) { go += ch; start = ch === '\n'; continue; }
      if (ch === '\n') { if (!CHOICE.test(line)) go += line + ch; line = ''; start = true; continue; }
      line += ch; start = false;
      if (!CHOICE.test(line) && !MAY_BE_CHOICE.test(line)) { go += line; line = ''; }
    }
    return words(go);
  };
  const flush = () => { const l = line; line = ''; if (l && !CHOICE.test(l)) words(l); };

  const put = (text, heard = text) => {
      held = ''; line = ''; start = true;
      const apart = Answer.spoken(shown) !== shown; // a fold or a « Suite » is open: this line stands outside of it
      write(`${shown.trim() && !brk ? '\n\n' : ''}${apart ? Answer.OWN : ''}${text}`, heard);
      own += `\n${text}`;
  };
  return {
    // last: said when the answer ends, if it still holds (still); what the model repeats of it is held back all the same
    say(text, { last = false, heard = text, still = () => true } = {}) { if (!last) return put(text, heard); tail.push([text, heard, still]); own += `\n${text}`; return undefined; },
    emit(ev) {
      if (ev.type === 'text') return pass(ev.delta);
      flush();
      if (own) release(true);
      if (ev.type === 'done' || ev.type === 'error') { const l = tail; tail = []; for (const [text, heard, still] of l) if (still()) put(text, heard); }
      if (ev.type === 'tool') { brk = true; start = true; }
      return out(ev);
    },
  };
}

module.exports = { screen, ownLines, plain, english, technical, STEP_FAILED, STOPPED };
