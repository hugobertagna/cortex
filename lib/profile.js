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

const sectionOf = (name) => {
  const f = fold(String(name || '')).trim();
  return SECTIONS.find((s) => fold(s) === f) || SECTIONS.find((s) => f && fold(s).startsWith(f.slice(0, 6))) || 'À retenir';
};
const cleanFact = (t) => String(t || '').replace(/[\r\n]+/g, ' ').replace(/^\s*[-*•]\s*/, '').trim().slice(0, MAX_FACT_CHARS);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

class Profile {
  constructor(vault) {
    this.vault = vault;
    this.file = path.join(vault.root, '_brain', 'profile-suggestions.json');
    this.suggestions = [];
    try { this.suggestions = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* none yet */ }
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
    if (!text || !/^## /m.test(text) && text.length < 20) return null;
    return text.length > MAX_PROMPT_CHARS ? text.slice(0, MAX_PROMPT_CHARS) + '\n[… profil coupé]' : text;
  }

  has(fact) {
    const n = this.note();
    const f = fold(cleanFact(fact)).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return Boolean(n && f && fold(n.content).replace(/[^\p{L}\p{N}]+/gu, ' ').includes(f));
  }

  // add "- fact" at the end of its section (the section is created if missing)
  addFact(section, fact) {
    const text = cleanFact(fact);
    if (!text) throw new Error('Fait vide');
    this.create();
    if (this.has(text)) return { added: false };
    const sec = sectionOf(section);
    let content = this.note().content;
    const lines = content.split('\n');
    const start = lines.findIndex((l) => /^##\s+/.test(l) && fold(l.replace(/^##\s+/, '')).trim() === fold(sec));
    if (start < 0) {
      content = content.replace(/\s*$/, '') + `\n\n## ${sec}\n- ${text}\n`;
    } else {
      let end = lines.findIndex((l, i) => i > start && /^#{1,2}\s+/.test(l));
      if (end < 0) end = lines.length;
      let at = end;
      while (at > start + 1 && !lines[at - 1].trim()) at--; // after the section's last line
      lines.splice(at, 0, `- ${text}`);
      content = lines.join('\n');
    }
    content = content.replace(/^(---\r?\n[\s\S]*?\nupdated:\s*).*$/m, `$1${today()}`);
    this.vault.write(PROFILE_ID, content, { force: true, reason: 'ai' }); // the previous profile stays in the history
    return { added: true, section: sec };
  }

  // ---------- proposals from the assistant ----------
  _save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.suggestions));
  }

  suggest({ section, fact, reason }) {
    const text = cleanFact(fact);
    if (!text) throw new Error('Fait vide');
    if (this.has(text)) return { status: 'déjà dans le profil' };
    if (this.suggestions.some((s) => fold(s.fact) === fold(text))) return { status: 'déjà proposé, en attente de réponse' };
    const s = { id: crypto.randomBytes(6).toString('hex'), section: sectionOf(section), fact: text, reason: cleanFact(reason).slice(0, 200), at: Date.now() };
    this.suggestions.push(s);
    this.suggestions = this.suggestions.slice(-30);
    this._save();
    return { status: 'proposé', suggestion: s };
  }

  accept(id, { fact, section } = {}) {
    const s = this.suggestions.find((x) => x.id === id);
    if (!s) throw new Error('Proposition introuvable');
    const r = this.addFact(section || s.section, fact || s.fact);
    this.dismiss(id);
    return r;
  }

  dismiss(id) {
    this.suggestions = this.suggestions.filter((x) => x.id !== id);
    this._save();
  }
}

module.exports = { Profile, PROFILE_ID, SECTIONS, template };
