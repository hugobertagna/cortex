// "Moi": the user's profile note, so the assistant knows who it talks to.
// A normal Markdown note (Moi.md at the vault root), organised in sections. The assistant reads it
// with every question; it never writes it alone: it PROPOSES facts, the user accepts, edits or
// ignores them in Cortex. Every accepted fact goes through vault.write (version history), so it
// can be undone.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fold } = require('./search');
const { PcList } = require('./pc-list');

const PROFILE_ID = 'Moi';
const SECTIONS = ['Qui je suis', 'Compétences', 'Matériel et outils', 'Projets en cours', 'Objectifs', 'Préférences', 'À retenir'];
const MAX_PROMPT_CHARS = 12000;
const MAX_FACT_CHARS = 400;

function template(date) {
  return `---
type: profil
tags: [profil]
updated: ${date}
---
# Moi

Ce que Cortex sait de moi. L'assistant le lit avant de répondre ; il propose des ajouts, je décide.

${SECTIONS.map((s) => `## ${s}\n`).join('\n')}`;
}

// detailed sheets: Moi/<theme>, always under Moi/ whatever name the model gives
const FICHES = 'Moi/';
function ficheId(name) {
  if (name === null || name === undefined) return null;
  const n = String(name).replace(/^\s*Moi\s*[/\\]/i, '').replace(/\.\./g, '').replace(/[/\\:*?"<>|\r\n\t[\]#^]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[\s.]+$/, '').trim();
  // Windows refuses a file named CON, NUL, COM1…; a name of dots only is no name
  if (!n || /^[\s.]*$/.test(n) || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) return null;
  return FICHES + n;
}
const ficheTemplate = (title) => `---\ntype: profil\ntags: [profil]\n---\n# ${title}\n\nFiche détaillée de [[Moi]].\n`;
const cleanSource = (s) => cleanFact(s).replace(/\[\[|\]\]/g, '').slice(0, 200);
function firstLine(content) {
  const body = String(content || '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  const l = body.split('\n').map((x) => x.trim()).find((x) => x && !/^#/.test(x));
  return (l || '').slice(0, 120);
}

const sectionOf = (name) => {
  const f = fold(String(name || '')).trim();
  return SECTIONS.find((s) => fold(s) === f) || SECTIONS.find((s) => f && fold(s).startsWith(f.slice(0, 6))) || 'À retenir';
};
const cleanFact = (t) => String(t || '').replace(/[\r\n]+/g, ' ').replace(/^\s*[-*•]\s*/, '').trim().slice(0, MAX_FACT_CHARS);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

class Profile {
  constructor(vault, { machineId = null } = {}) {
    this.vault = vault;
    // facts written without the user's click (sure facts from mails, answers of the interview), newest first
    // one file per PC (_brain/profile-journal/<pc>.json): a PC never rewrites another PC's file, so
    // OneDrive has no conflict copy to make; the journal shown is all of them. Older Cortex: one shared file.
    if (!machineId) { try { machineId = require('./machine').thisMachine().id; } catch { machineId = 'local'; } }
    // the facts proposed: the same way, _brain/profile-suggestions/<pc>.json (lib/pc-list.js); the single file of an
    // older Cortex (profile-suggestions.json) is only read
    this.list = new PcList({ dir: path.join(vault.root, '_brain', 'profile-suggestions'), machineId, legacy: path.join(vault.root, '_brain', 'profile-suggestions.json') });
    this._load();
    this.journalDir = path.join(vault.root, '_brain', 'profile-journal');
    this.journalFile = path.join(this.journalDir, String(machineId).replace(/[^\w-]/g, '') + '.json');
    this.legacyJournal = path.join(vault.root, '_brain', 'profile-journal.json');
    this.mine = { entries: [], undone: [] };
    try { Object.assign(this.mine, JSON.parse(fs.readFileSync(this.journalFile, 'utf8'))); } catch { /* none yet */ }
  }

  note() { return this.vault.notes.get(PROFILE_ID) || null; }

  create() {
    if (!this.note() && !this.vault.exists(PROFILE_ID)) this.vault.write(PROFILE_ID, template(today()));
    return this.note();
  }

  // what the assistant gets: the profile without frontmatter and empty sections; null if nothing yet
  promptText() {
    const n = this.note();
    if (!n) return null;
    const body = n.content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
    const parts = body.split(/^(?=## )/m).filter((p) => !/^## /.test(p) || p.replace(/^## .*$/m, '').trim());
    const text = parts.join('').replace(/^# Moi\s*\n+(Ce que Cortex sait de moi[^\n]*\n)?/, '').trim();
    const filled = Boolean(text) && (/^## /m.test(text) || text.length >= 20);
    // the sheets are listed, not sent: the assistant reads them with read_note when the question needs them
    const fl = this.fiches();
    const block = fl.length ? `## Fiches détaillées (lis-les avec read_note si besoin)\n${fl.map((f) => `- [[${f.id}]] : ${f.first}`).join('\n')}` : '';
    if (!filled && !block) return null;
    let summary = filled ? text : '';
    const room = MAX_PROMPT_CHARS - block.length;
    if (summary.length > room) summary = summary.slice(0, Math.max(0, room)) + '\n[… profil coupé]';
    return [summary, block].filter(Boolean).join('\n\n');
  }

  has(fact, target = PROFILE_ID) {
    const n = this.vault.notes.get(target);
    const f = fold(cleanFact(fact)).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return Boolean(n && f && fold(n.content).replace(/[^\p{L}\p{N}]+/gu, ' ').includes(f));
  }

  // the sheets' whole content (for the deduction, which must see what is already known to spot duplicates)
  fichesText(max = 20000) {
    const text = this.fiches().map((f) => {
      const body = this.vault.notes.get(f.id).content
        .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
        .replace(/^# .*\r?\n/m, '')
        .replace(/^Fiche détaillée de \[\[Moi\]\]\.?.*\r?\n/m, '')
        .trim();
      return `### Fiche [[${f.id}]]\n${body}`;
    }).join('\n\n');
    return text.length > max ? text.slice(0, max) + '\n[… coupé]' : text;
  }

  // the detailed sheets, by title
  fiches() {
    return [...this.vault.notes.values()]
      .filter((n) => n.id.startsWith(FICHES) && (!n.kind || n.kind === 'md'))
      .map((n) => ({ id: n.id, title: n.id.slice(FICHES.length), first: firstLine(n.content) }))
      .sort((a, b) => a.title.localeCompare(b.title, 'fr'));
  }

  // add "- fact" at the end of its section (the section is created if missing), in the summary (Moi)
  // or in a sheet (opts.fiche: free section name, sheet created if missing); opts.source: [[link]] to it
  addFact(section, fact, { fiche = null, source = null } = {}) {
    const text = cleanFact(fact);
    if (!text) throw new Error('Fait vide');
    let target = PROFILE_ID;
    let sec;
    if (fiche !== null && fiche !== undefined) {
      target = ficheId(fiche);
      if (!target) throw new Error('Nom de fiche invalide');
      // "santé" is the sheet "Santé": one file on Windows, so never a second one written over it
      const same = this.fiches().find((f) => fold(f.id) === fold(target));
      if (same) target = same.id;
      sec = cleanFact(section).replace(/^#+\s*/, '').slice(0, 80) || 'À retenir';
      if (!this.vault.notes.has(target)) {
        // a file already on disk (not indexed yet) keeps its content; only a new sheet gets the template
        let onDisk = null;
        try { onDisk = fs.readFileSync(this.vault.safePath(target + '.md'), 'utf8'); } catch { /* new sheet */ }
        this.vault.write(target, onDisk ?? ficheTemplate(target.slice(FICHES.length)), { force: true, reason: 'ai' });
      }
    } else {
      this.create();
      sec = sectionOf(section);
    }
    if (this.has(text, target)) return { added: false, section: sec, target };
    const src = source ? cleanSource(source) : '';
    const line = `- ${text}${src ? ` (source : [[${src}]])` : ''}`;
    let content = this.vault.notes.get(target).content;
    const lines = content.split('\n');
    const start = lines.findIndex((l) => /^##\s+/.test(l) && fold(l.replace(/^##\s+/, '')).trim() === fold(sec));
    if (start < 0) {
      content = content.replace(/\s*$/, '') + `\n\n## ${sec}\n${line}\n`;
    } else {
      let end = lines.findIndex((l, i) => i > start && /^#{1,2}\s+/.test(l));
      if (end < 0) end = lines.length;
      let at = end;
      while (at > start + 1 && !lines[at - 1].trim()) at--; // after the section's last line
      lines.splice(at, 0, line);
      content = lines.join('\n');
    }
    content = content.replace(/^(---\r?\n[\s\S]*?\nupdated:\s*).*$/m, `$1${today()}`);
    this.vault.write(target, content, { force: true, reason: 'ai' }); // the previous version stays in the history
    return { added: true, section: sec, target };
  }

  // ---------- proposals from the assistant ----------
  // the proposals of every PC, as they are on the disk: another one may have added or answered some. Before each change
  _load() { this.suggestions = this.list.read(); }
  _save() { this.list.write(this.suggestions); }

  // replaces: an extract of the existing line this fact corrects (that line is replaced when accepted)
  // remove: a line to take out (« Vérifier mon profil »: a duplicate, a guess), shown by its text (fact), found by replaces
  suggest({ section, fact, reason, fiche = null, replaces = null, remove = false }) {
    this._load();
    const text = cleanFact(fact);
    if (!text) throw new Error('Fait vide');
    const target = fiche ? ficheId(fiche) : null;
    if (remove) {
      if (!replaces) throw new Error('Ligne à retirer manquante');
      if (this.suggestions.some((s) => s.remove && fold(s.replaces) === fold(cleanFact(replaces)) && (s.fiche || null) === target)) return { status: 'déjà proposé, en attente de réponse' };
    } else if (this.has(text) || (target && this.has(text, target))) return { status: 'déjà dans le profil' };
    if (!remove && this.suggestions.some((s) => fold(s.fact) === fold(text))) return { status: 'déjà proposé, en attente de réponse' };
    const sec =target ? (cleanFact(section).replace(/^#+\s*/, '').slice(0, 80) || 'À retenir') : sectionOf(section);
    const s = { id: crypto.randomBytes(6).toString('hex'), section: sec, fact: text, reason: cleanFact(reason).slice(0, 200), at: Date.now(), ...(target ? { fiche: target } : {}), ...(replaces ? { replaces: cleanFact(replaces).slice(0, 200) } : {}), ...(remove ? { remove: true } : {}) };
    this.suggestions.push(s);
    this.suggestions = this.suggestions.slice(-30);
    this._save();
    return { status: 'proposé', suggestion: s };
  }

  accept(id, { fact, section } = {}) {
    this._load();
    const s = this.suggestions.find((x) => x.id === id);
    if (!s) throw new Error('Proposition introuvable');
    // a line to take out: gone already (or no longer one), nothing to do
    if (s.remove) {
      const e = this.editFact({ fiche: s.fiche || null, old: s.replaces, fact: '', origin: 'vérification' });
      this.dismiss(id);
      return { added: false, removed: e.status === 'supprimé', status: e.status, section: s.section, target: s.fiche || PROFILE_ID };
    }
    // a correction replaces its line; if that line is gone or no longer unique, the fact is simply added
    if (s.replaces) {
      const e = this.editFact({ fiche: s.fiche || null, old: s.replaces, fact: fact || s.fact, origin: 'proposition' });
      if (e.status === 'remplacé') { this.dismiss(id); return { added: true, replaced: true, section: s.section, target: s.fiche || PROFILE_ID }; }
    }
    const r = this.addFact(section || s.section, fact || s.fact, { fiche: s.fiche || null });
    this.dismiss(id);
    return r;
  }

  dismiss(id) {
    this._load();
    this.suggestions = this.suggestions.filter((x) => x.id !== id);
    this._save();
  }

  // ---------- facts written directly, journaled, each one undoable ----------
  _saveJournal() {
    fs.mkdirSync(this.journalDir, { recursive: true });
    fs.writeFileSync(this.journalFile, JSON.stringify(this.mine));
  }

  _journalAdd(e) {
    this.mine.entries = [e, ...this.mine.entries].slice(0, 200);
    this._saveJournal();
  }

  // every PC's entries, minus those undone on any PC, newest first
  get journal() {
    const entries = new Map();
    const undone = new Set();
    const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
    const legacy = readJson(this.legacyJournal);
    if (Array.isArray(legacy)) for (const e of legacy) if (e?.id) entries.set(e.id, e);
    let files = [];
    try { files = fs.readdirSync(this.journalDir).filter((f) => f.endsWith('.json')); } catch { /* none yet */ }
    for (const f of files) {
      const j = path.join(this.journalDir, f) === this.journalFile ? this.mine : readJson(path.join(this.journalDir, f));
      if (!j || typeof j !== 'object') continue;
      for (const e of Array.isArray(j.entries) ? j.entries : []) if (e?.id) entries.set(e.id, e);
      for (const id of Array.isArray(j.undone) ? j.undone : []) undone.add(id);
    }
    return [...entries.values()].filter((e) => !undone.has(e.id)).sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, 200);
  }

  // origin: 'deduction' (a sure fact from a trusted mail) or 'entretien' (the user's own answer)
  writeFact({ fiche = null, section, fact, source = null, origin }) {
    const r = this.addFact(section, fact, { fiche, source });
    if (!r.added) return { added: false };
    const e = { id: crypto.randomBytes(6).toString('hex'), at: Date.now(), target: r.target, section: r.section, fact: cleanFact(fact), source: source ? cleanSource(source) : null, origin: String(origin || '') };
    this._journalAdd(e);
    return { added: true, journalId: e.id };
  }

  // remove the fact's line from its note (the previous version stays in the history)
  // the interview corrects the profile: replace one line (fact) or delete it (empty fact). The line is
  // found by its text (case, accents and punctuation ignored); several or no match: nothing is written
  // the one line « - … » of Moi or a sheet that contains old: { status: 'trouvé', target, lines, index, text },
  // 'ambigu' (lines) or 'introuvable'. Nothing written
  _locate({ fiche = null, old }) {
    let target = PROFILE_ID;
    if (fiche !== null && fiche !== undefined) {
      const id = ficheId(fiche);
      if (!id) throw new Error('Nom de fiche invalide');
      const same = this.fiches().find((f) => fold(f.id) === fold(id));
      if (!same) return { status: 'introuvable' };
      target = same.id;
    }
    const n = this.vault.notes.get(target);
    const norm = (s) => fold(String(s || '')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const needle = norm(old);
    if (!n || needle.length < 4 || /^\s*#/.test(String(old || ''))) return { status: 'introuvable' };
    const lines = n.content.split('\n');
    const hits = [];
    lines.forEach((l, i) => { if (/^- /.test(l) && norm(l).includes(needle)) hits.push(i); });
    if (!hits.length) return { status: 'introuvable' };
    if (hits.length > 1) return { status: 'ambigu', lines: hits.map((i) => lines[i].slice(2)) };
    return { status: 'trouvé', target, lines, index: hits[0], text: lines[hits[0]].slice(2).replace(/\s*\(source : \[\[[^\]]*\]\]\)\s*$/, '').trim() };
  }

  findLine({ fiche = null, old }) {
    try { const r = this._locate({ fiche, old }); return r.status === 'trouvé' ? { status: r.status, target: r.target, text: r.text } : r; } catch { return { status: 'introuvable' }; }
  }

  editFact({ fiche = null, old, fact = '', source = null, origin }) {
    const loc = this._locate({ fiche, old });
    if (loc.status !== 'trouvé') return loc;
    const { target, lines, index } = loc;
    const before = lines[index];
    const text = cleanFact(fact);
    const src = source ? cleanSource(source) : '';
    const after = text ? `- ${text}${src ? ` (source : [[${src}]])` : ''}` : null;
    if (after) lines[index] = after; else lines.splice(index, 1);
    this.vault.write(target, lines.join('\n'), { force: true, reason: 'ai' });
    const e = { id: crypto.randomBytes(6).toString('hex'), at: Date.now(), target, kind: after ? 'modifié' : 'supprimé', fact: text || cleanFact(before.slice(2)), before, after, index, source: src || null, origin: String(origin || '') };
    this._journalAdd(e);
    return { status: after ? 'remplacé' : 'supprimé', journalId: e.id };
  }

  undo(journalId) {
    const e = this.journal.find((x) => x.id === journalId);
    if (!e) return { removed: false };
    const n = this.vault.notes.get(e.target);
    let removed = false;
    if (n) {
      const lines = n.content.split('\n');
      if (e.kind === 'supprimé') { // the deleted line comes back at its place
        lines.splice(Math.min(e.index, lines.length), 0, e.before);
        removed = true;
      } else if (e.kind === 'modifié') { // the previous line comes back
        const i = lines.indexOf(e.after);
        if (i >= 0) { lines[i] = e.before; removed = true; }
      } else {
        // that exact line (with or without its source), never a longer fact that starts the same way
        const i = lines.findIndex((l) => l === `- ${e.fact}` || l.startsWith(`- ${e.fact} (source : [[`));
        if (i >= 0) { lines.splice(i, 1); removed = true; }
      }
      if (removed) this.vault.write(e.target, lines.join('\n'), { force: true, reason: 'ai' });
    }
    // my own entry leaves my file; another PC's (or the old shared file's) is marked undone in my file
    if (this.mine.entries.some((x) => x.id === journalId)) this.mine.entries = this.mine.entries.filter((x) => x.id !== journalId);
    else this.mine.undone = [...this.mine.undone, journalId].slice(-500);
    this._saveJournal();
    return { removed };
  }
}

module.exports = { Profile, PROFILE_ID, SECTIONS, template, ficheId };
