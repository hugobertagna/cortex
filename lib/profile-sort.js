// The proposals waiting next to the assistant (« Ajouter à ton profil », and the tasks found in the mails), sorted by
// Claude in one question:
// - « Trier pour moi » (sort), at the user's click only: the sure and useful facts are added to the profile, the
//   duplicates and the useless details are put aside, the rest stays, each with a short reason;
// - the duplicates alone (auto), after a reading of the mails or of the documents that proposed something: two
//   documents about one subject make two cards that only a reader sees as the same.
// Claude only answers with the number of a card and a word; what is done is decided here:
// - added: only a new fact (never one that changes or removes a line) whose origin Cortex knows and trusts (proven):
//   a document of the user's own folders, a mail signed by a trusted sender. What someone else shared, a web page, an
//   attachment, a recognized picture, a conversation: always left to the user. A task is never added from here, and
//   one with a date or an amount is never touched;
// - a duplicate goes only for another card that stays, a line of the profile or a fact turned down, and never when it
//   has a number the other does not have.
// - a line of the profile that repeats another one (written before, or by a « sûr » fact): its removal is only proposed,
//   as « Vérifier mon profil » does; the user answers.
// Every sorting leaves a report (this PC's local data: it may hold a task drawn from a mail) from which each thing, or all of it, can be undone. An answer
// that fails or cannot be read changes nothing; a card answered by the user meanwhile is not touched.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseJsonArray, isTrusted, mailDomain, authenticated } = require('./deduce');
const { sameKey } = require('./profile');
const { frame, originOf, RULE_FR } = require('./third-party');

const MAX_RUNS = 5; // reports kept, of each kind
const SOURCE_CHARS = 4000; // of each source shown to Claude (what the reading of the documents had)
const SOURCES_CHARS = 80000; // of all of them
const MAX_REMOVALS = 15; // lines of the profile proposed for removal in one pass
const MAX_IGNORED = 150; // facts turned down shown to Claude

const DUP_RULES = `- « doublon » : la carte dit le même fait qu'une AUTRE carte (C…, T…), qu'une ligne du profil (P…) ou qu'un fait déjà écarté par l'utilisateur (I…), même formulée autrement ou tirée d'une autre source. Mets son numéro dans "of". Entre plusieurs cartes qui disent le même fait, garde la plus complète et marque les autres « doublon » d'elle. Deux faits voisins mais distincts (deux projets, deux montants, deux dates, deux personnes, une information de plus) ne sont PAS des doublons : dans le doute, ce n'en est pas un.`;
const LINE_RULES = `- Regarde aussi les lignes du profil entre elles : si une ligne (P…) répète une AUTRE ligne du profil, renvoie-la de la même façon ("card": "P5", "do": "doublon", "of": "P2"), en gardant la plus complète ou la mieux placée. Un résumé dans la note Moi et son détail dans une fiche ne sont pas des doublons, sauf s'ils disent exactement la même chose.`;
const END_RULES = `- why : la raison en français, 12 mots au plus, dite à l'utilisateur en le tutoyant.
${RULE_FR}

Réponds UNIQUEMENT par un tableau JSON, sans texte autour : [{"card": "C1", "do": "…", "of": "…", "why": "…"}].`;

const DUP_SYSTEM = `Tu compares des faits proposés à l'utilisateur de Cortex pour son profil, et tu trouves ceux qui se répètent.
${DUP_RULES}
${LINE_RULES}
- Ne renvoie que les doublons ("do": "doublon"). Tableau vide [] s'il n'y en a pas.
${END_RULES}`;

const SORT_SYSTEM = `Tu tries les cartes proposées à l'utilisateur de Cortex : des faits à ajouter à son profil (C…) et des tâches (T…). Pour CHAQUE carte, choisis "do" :
- « ajouter » : le fait est sûr (sa source, donnée plus bas, l'écrit noir sur blanc et parle bien de l'utilisateur), durable et utile pour mieux l'aider plus tard. Seulement une carte marquée « ajout permis ».
${DUP_RULES}
- « inutile » : un détail passager, technique ou sans intérêt pour connaître l'utilisateur (le fonctionnement interne d'un programme, la documentation d'un outil…), ou qui ne parle pas de lui.
- « laisser » : tout le reste, dès qu'il y a un doute. C'est l'utilisateur qui décidera.
${LINE_RULES}
${END_RULES}`;

const numbers = (s) => String(s || '').match(/\d+(?:[.,]\d+)?/g)?.map((x) => x.replace(',', '.')) || [];
const hasMore = (a, b) => { const n = new Set(numbers(b)); return numbers(a).some((x) => !n.has(x)); };
const AMOUNT = /\d\s*(€|\$|£|euros?\b|eur\b|dollars?\b|balles\b)|(€|\$|£)\s*\d/i;
// a day said in the words of a task (« avant le 15 », « demain ») is a date as much as its due field; any number too
const WHEN = /\d|\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[ûu]t|septembre|octobre|novembre|d[ée]cembre|demain|aujourd|ce soir|ce matin|semaine|week-?end|mois|urgent)|\b(avant|d'ici|jusqu)|(prochain|bient[ôo]t|d[ée]lai|[ée]ch[ée]ance)/i;
const clean = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

class ProfileSorter {
  // dir: this PC's local data; complete({ system, prompt, signal }) -> Claude's answer; tasks: the cards of the mails (lib/mail-actions.js);
  // trusted() -> the senders the user trusts; driveText(item) -> the text of a file of their Drive; onChange: the
  // cards or the reports changed
  constructor(vault, profile, { dir, complete, tasks = null, trusted = () => [], driveText = null, onChange = () => {}, timeoutMs = 5 * 60e3 } = {}) {
    Object.assign(this, { vault, profile, dir, complete, tasks, trusted, driveText, onChange, timeoutMs });
    this.file = path.join(dir, 'profile-sort.json');
    // runs: the reports, newest first; checked: the ids of the cards already compared with the others;
    // linesAt: when the lines of the profile were last compared
    this.state = { runs: [], checked: [] };
    try { Object.assign(this.state, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* first time */ }
    this.sorting = false; // a click under way
    this.comparing = null; // the pass after a reading, under way
  }

  _save() {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.state));
  }

  runs() { return this.state.runs; }

  // why a card is never added here, or null
  unproven(s) {
    if (s.remove || s.replaces) return 'change une ligne déjà écrite : à toi de voir';
    if (s.kept) return "tu l'as remise : à toi de voir";
    if (!s.origin) return "sa source n'a pas été notée : à toi de voir";
    if (s.origin !== 'document' && s.origin !== 'deduction') return "vient d'une conversation : à toi de voir";
    const n = s.source && (this.vault.notes.get(s.source) || this.vault.items.get(s.source));
    if (!n) return "sa source n'est plus là : à toi de voir";
    if (s.origin === 'deduction') return n.kind === 'mail' && isTrusted(mailDomain(n), this.trusted()) && authenticated(n) ? null : "l'expéditeur du mail n'est pas prouvé : à toi de voir";
    if (n.kind === 'drive') return n.drive?.shared ? "fichier partagé par quelqu'un d'autre : à toi de voir" : null;
    if (originOf(n)?.source === 'page web') return "vient d'une page web : à toi de voir";
    if (/^Pièces jointes\//i.test(n.id)) return "vient d'une pièce jointe : à toi de voir";
    if (n.ocr) return 'texte reconnu sur une image, peut-être faux : à toi de voir';
    return null;
  }

  async _sourceText(id) {
    const n = this.vault.notes.get(id) || this.vault.items.get(id);
    try { return String((n.kind === 'drive' ? await this.driveText?.(n) : n.content) || '').slice(0, SOURCE_CHARS); } catch { return ''; }
  }

  // what is asked: { system, prompt, cards: Map(number -> card), refs: Map(number -> text) }
  async _question(auto) {
    this.profile._load();
    const at = Date.now();
    const cards = new Map();
    const refs = new Map();
    const facts = this.profile.suggestions.filter((s) => !s.remove && !(auto && s.kept));
    facts.forEach((s, i) => cards.set('C' + (i + 1), { kind: 'profil', s, text: s.fact, why: auto ? 'x' : this.unproven(s) }));
    if (!auto && this.tasks) {
      this.tasks.list().filter((c) => c.type === 'task').forEach((c, i) => cards.set('T' + (i + 1), {
        kind: 'tache', s: c, text: c.text, fixed: c.due ? 'elle a une échéance : à toi de voir' : AMOUNT.test(c.text) ? "elle parle d'un montant : à toi de voir" : WHEN.test(c.text) ? 'elle parle d\'une date ou d\'un nombre : à toi de voir' : c.kept ? "tu l'as remise : à toi de voir" : null, why: "une tâche s'ajoute à ta demande",
      }));
    }
    const lines = this.profile.lines();
    lines.forEach((l, i) => refs.set('P' + (i + 1), l.text));
    this.profile.ignored().slice(0, MAX_IGNORED).forEach((x, i) => refs.set('I' + (i + 1), x.fact));
    // the sources of what may be added: the evidence. One not shown (no text, too many): its cards are left
    const sources = new Map();
    if (!auto) {
      let left = SOURCES_CHARS;
      for (const c of cards.values()) {
        if (c.kind !== 'profil' || c.why) continue;
        if (!sources.has(c.s.source)) {
          const text = left > 0 ? (await this._sourceText(c.s.source)).slice(0, left) : '';
          left -= text.length;
          sources.set(c.s.source, { n: 'S' + (sources.size + 1), text });
        }
        if (!sources.get(c.s.source).text.trim()) c.why = "sa source n'a pas pu être relue : à toi de voir";
      }
    }
    const list = (prefix) => [...refs].filter(([k]) => k[0] === prefix).map(([k, t]) => `${k}${prefix === 'P' ? ` (${lines[k.slice(1) - 1].note})` : ''} : ${t}`).join('\n');
    const cardLine = ([k, c]) => `${k}${auto ? '' : c.kind === 'profil' && !c.why ? ` [ajout permis, source ${sources.get(c.s.source).n}]` : ' [ajout interdit]'}${c.s.fiche ? ` (fiche ${c.s.fiche.slice(4)})` : ''}${c.s.replaces ? ` (remplace « ${c.s.replaces} »)` : ''}${c.s.due ? ` (pour le ${c.s.due})` : ''} : ${clean(c.text, 400)}`;
    const prompt = [
      `Lignes du profil :\n${frame(list('P') || '(aucune)', { source: 'profil' })}`,
      list('I') && `Faits déjà écartés par l'utilisateur :\n${frame(list('I'), { source: 'faits écartés' })}`,
      ...[...sources.values()].filter((s) => s.text.trim()).map((s) => `Source ${s.n} :\n${frame(s.text, { source: 'document ou mail' })}`),
      `Cartes :\n${frame([...cards].map(cardLine).join('\n'), { source: 'cartes proposées' })}`,
    ].filter(Boolean).join('\n\n');
    return { system: auto ? DUP_SYSTEM : SORT_SYSTEM, prompt, cards, refs, lines, at };
  }

  // the lines of the profile Claude says repeat another one: their removal proposed, never done here. -> how many
  _removals(answer, { refs, lines }) {
    const gone = new Set();
    // a line that a waiting card already proposes to remove can neither go twice nor be the one that stays
    const waiting = (k) => this.profile.suggestions.some((s) => s.remove && s.fact === refs.get(k));
    const there = (k) => this.profile.lines().some((l) => l.text === refs.get(k));
    for (const x of parseJsonArray(answer) || []) {
      if (gone.size >= MAX_REMOVALS) break;
      const k = clean(x?.card, 10).toUpperCase();
      const of = clean(x?.of, 10).toUpperCase();
      if (k[0] !== 'P' || of[0] !== 'P' || k === of || clean(x.do, 20).toLowerCase() !== 'doublon' || !refs.has(k) || !refs.has(of)) continue;
      const text = refs.get(k);
      if (gone.has(k) || gone.has(of) || waiting(k) || waiting(of) || !there(k) || !there(of) || hasMore(text, refs.get(of)) || this.profile.isKept(text)) continue;
      const { note } = lines[k.slice(1) - 1];
      const fiche = note === 'Moi' ? null : note;
      // the card finds its line by its text: only when it finds that one and no other
      if (text.length > 200 || this.profile.findLine({ fiche, old: text }).status !== 'trouvé') continue;
      try {
        const r = this.profile.suggest({ section: 'Doublon', fact: text, fiche, replaces: text, remove: true, keeps: refs.get(of), reason: `en double avec « ${clean(refs.get(of), 150)} »`, origin: 'tri' });
        if (r.status === 'proposé') gone.add(k);
      } catch (e) { console.error('doublons du profil:', e.message); }
    }
    return gone.size;
  }

  // Claude's answer -> Map(number -> { do: 'add' | 'drop' | 'leave', why }), checked
  _decide(answer, { cards, refs }, auto) {
    const list = parseJsonArray(answer);
    if (!list) throw new Error('Réponse de Claude illisible : rien n\'a changé, réessaie.');
    const said = new Map();
    for (const x of list) {
      const k = clean(x?.card, 10).toUpperCase();
      if (cards.has(k) && !said.has(k)) said.set(k, { do: clean(x.do, 20).toLowerCase(), of: clean(x.of, 10).toUpperCase(), why: clean(x.why, 160) });
    }
    // useless: only what could also have been added. What a third party wrote, unproven, stays with the user
    const useless = (k) => { const c = cards.get(k); return said.get(k)?.do === 'inutile' && !auto && !c.fixed && !c.s.kept && !c.s.replaces && (c.kind === 'tache' || !c.why); };
    // the same thing as a useless card: useless as well, or left, never « a duplicate » of a card that goes
    for (const [k, v] of said) if (v.do === 'doublon' && useless(v.of)) said.set(k, { ...said.get(v.of), of: '' });
    const out = new Map();
    const dropped = new Set();
    for (const [k, c] of cards) {
      const v = said.get(k);
      const leave = (why) => out.set(k, { do: 'leave', why });
      if (c.fixed) { leave(c.fixed); continue; }
      if (v?.do === 'doublon' && !c.s.kept) {
        const other = cards.get(v.of);
        const text = other ? other.text : refs.get(v.of);
        // another card that stays, of the same kind; a correction only for the same correction or the line itself
        const ok = text !== undefined && (other || c.kind === 'profil') && v.of !== k && !dropped.has(v.of) && !hasMore(c.text, text)
          && (!other || (other.kind === c.kind && (other.s.replaces || '') === (c.s.replaces || '')));
        if (ok) { dropped.add(k); out.set(k, { do: 'drop', of: v.of, why: `${v.of[0] === 'P' ? 'déjà dans ton profil' : v.of[0] === 'I' ? 'tu as déjà écarté ce fait' : 'même chose'} : « ${clean(text, 160)} »` }); continue; }
        leave('ressemble à un autre fait, mais pas sûr que ce soit le même');
      } else if (useless(k)) {
        dropped.add(k);
        out.set(k, { do: 'drop', useless: true, why: v.why || 'détail inutile' });
      } else if (v?.do === 'ajouter' && !auto && !c.why) out.set(k, { do: 'add', why: v.why });
      else leave(c.why || (v?.do === 'laisser' && v.why) || 'Claude n\'est pas sûr');
    }
    return out;
  }

  // the card as it is now: null once answered or changed meanwhile
  _still(c) {
    const now = c.kind === 'profil' ? this.profile.suggestions.find((s) => s.id === c.s.id) : this.tasks.list().find((x) => x.id === c.s.id);
    return now && (now.fact ?? now.text) === c.text ? now : null;
  }

  // what a duplicate repeats is still there: a card waiting (or added just now), the line, the fact turned down
  _stands(of, { cards, refs }, items) {
    const other = cards.get(of);
    if (other) return Boolean(this._still(other)) || items.some((x) => x.id === other.s.id && x.did === 'added');
    return of[0] === 'P' ? this.profile.lines().some((l) => l.text === refs.get(of)) : this.profile.isIgnored(refs.get(of));
  }

  // each thing is in the report, on the disk, before its card leaves: a failure in the middle loses nothing
  _apply(decided, q, auto, run) {
    const { cards } = q;
    const { items } = run;
    const note = (c, did, more) => items.push({ id: c.s.id, kind: c.kind, did, text: c.text, where: c.kind === 'profil' ? [c.s.fiche?.slice(4), c.s.section].filter(Boolean).join(' · ') : 'Tâches', ...more });
    const go = (c, card) => {
      try { if (c.kind === 'profil') this.profile.take(card.id); else this.tasks.take(card.id); return true; } catch (e) {
        if (!this._still(c)) return true;
        items.pop();
        console.error('tri des cartes:', e.message);
        return false;
      }
    };
    this.profile._load();
    for (const [k, d] of decided) {
      const c = cards.get(k);
      const card = this._still(c);
      if (!card) continue;
      let { why } = d;
      if (d.do === 'add') {
        try {
          const w = this.profile.writeFact({ fiche: card.fiche || null, section: card.section, fact: card.fact, source: card.source, origin: 'tri' });
          if (w.added || this.profile.lines().some((l) => sameKey(l.text) === sameKey(card.fact))) {
            note(c, w.added ? 'added' : 'dropped', w.added ? { journalId: w.journalId, card, why } : { card, why: 'déjà dans ton profil' });
            this._save();
            go(c, card);
            continue;
          }
          why = 'ressemble à une ligne de ton profil';
        } catch (e) { why = `pas pu être écrit : ${clean(e.message, 120)}`; }
      } else if (d.do === 'drop') {
        // what it repeats went meanwhile (turned down, perhaps): this one stays
        if (d.useless || this._stands(d.of, q, items)) {
          note(c, 'dropped', { card, why });
          this._save();
          if (go(c, card)) { if (d.useless && c.kind === 'profil') this.profile.turnDown(card.fact); continue; }
          why = "n'a pas pu être écarté";
        } else why = 'pas encore trié';
      }
      if (!auto) note(c, 'left', { why });
    }
  }

  async _pass(auto) {
    const q = await this._question(auto);
    if (!q.cards.size && !(auto && q.lines.length > 1)) return null;
    const answer = await this.complete({ system: q.system, prompt: q.prompt, signal: AbortSignal.timeout(this.timeoutMs) });
    const decided = this._decide(answer, q, auto);
    const st = this.state;
    st.checked = [...q.cards.values()].filter((c) => c.kind === 'profil').map((c) => c.s.id);
    st.linesAt = q.at;
    const run = { id: crypto.randomBytes(6).toString('hex'), at: Date.now(), auto, items: [] };
    // as many of each kind: the passes after the readings never push out the report of a click
    const all = [run, ...st.runs];
    st.runs = all.filter((r) => all.filter((x) => x.auto === r.auto).indexOf(r) < MAX_RUNS);
    try {
      this._apply(decided, q, auto, run);
      const removals = this._removals(answer, q);
      if (removals) run.removals = removals;
    } finally {
      if (!run.items.length && !(run.removals && !auto)) st.runs = st.runs.filter((r) => r !== run);
      this._save();
      this.onChange();
    }
    return run;
  }

  // the user's click. A second one meanwhile: refused (code « busy »)
  async sort() {
    if (this.sorting) throw Object.assign(new Error('Tri déjà en cours'), { code: 'busy' });
    this.sorting = true;
    this.onChange(); // every page shows it
    try {
      if (this.comparing) await this.comparing;
      return await this._pass(false);
    } finally { this.sorting = false; this.onChange(); }
  }

  // the duplicates alone, when a card was never compared with the others or a reading wrote a fact since. Never an error: tried again next time
  auto() {
    if (this.sorting || this.comparing) return this.comparing || Promise.resolve(null);
    this.profile._load();
    const facts = this.profile.suggestions.filter((s) => !s.remove && !s.kept);
    const checked = new Set(this.state.checked);
    const cards = facts.some((s) => !checked.has(s.id)) && (facts.length > 1 || this.profile.ignored().length || this.profile.lines().length);
    const written = this.profile.journal.some((e) => /^(document|deduction)$/.test(e.origin) && e.at > (this.state.linesAt || 0));
    if (!cards && !written) return Promise.resolve(null);
    this.comparing = this._pass(true).catch((e) => { console.error('cartes en double:', e.message); return null; }).finally(() => { this.comparing = null; });
    return this.comparing;
  }

  // one thing of a report (item: the id of its card), or all of it, undone: the card comes back, the line added
  // leaves the profile. { undone, gone }: gone = lines changed or removed since, left as they are
  undo(runId, item = null) {
    const run = this.runs().find((r) => r.id === runId);
    let undone = 0;
    let gone = 0;
    for (const x of run ? run.items.filter((i) => i.did !== 'left' && (item === null || i.id === item)) : []) {
      if (x.did === 'added' && !this.profile.undo(x.journalId, { turnedDown: false }).removed) gone++;
      else {
        if (x.kind === 'profil') this.profile.putBack(x.card); else this.tasks.putBack(x.card);
        undone++;
      }
      run.items = run.items.filter((i) => i !== x);
      this._save(); // one by one: a stop in the middle undoes nothing twice
    }
    if (run && !run.items.some((i) => i.did !== 'left')) this.close(runId);
    return { undone, gone };
  }

  // the report has been read
  close(runId) {
    this.state.runs = this.runs().filter((r) => r.id !== runId);
    this._save();
  }
}

module.exports = { ProfileSorter, SORT_SYSTEM, DUP_SYSTEM };
