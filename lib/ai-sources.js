// What the assistant read to answer, listed under its answer and opened by a click: a note, a PDF or a
// document, a mail, an event, a Google Drive file, a mail's attachment (its mail opens), a web page (in the
// browser). Shared by both engines (lib/ai.js, lib/ai-claude.js): the event { type: 'sources', ids, items }.
'use strict';

const MAX = 30;
const KINDS = new Set(['mail', 'event', 'drive']);
// a Drive file found by Google's own search may not be in the brain: its page at Google, nothing else
const GOOGLE_HOSTS = /^(drive|docs)\.google\.com$/;

function webUrl(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { return null; }
  return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
}

class Sources {
  constructor(vault) { this.vault = vault; this.items = []; this.seen = new Set(); }

  _add(key, s) {
    if (this.seen.has(key) || this.items.length >= MAX) return;
    this.seen.add(key);
    this.items.push(s);
  }

  // a note, a PDF, a document, or an item of the brain (Mail/…, Agenda/…, Drive/…)
  note(raw) {
    const id = String(raw || '');
    if (!id) return;
    const it = this.vault.items?.get(id);
    if (it) {
      if (KINDS.has(it.kind)) this._add(id, { kind: it.kind, id, label: it.title || id.split('/').pop() });
      return;
    }
    const n = this.vault.notes.get(id) || this.vault.notes.get(this.vault.resolve?.(id));
    if (n) this._add(n.id, { kind: 'note', id: n.id, label: n.id.split('/').pop() });
  }

  // read_drive_file's answer: the item of the brain when there is one, else the file's page at Google
  drive(out) {
    if (!out || typeof out !== 'object') return;
    if (out.id && this.vault.items?.has(out.id)) return this.note(out.id);
    const u = webUrl(out.link);
    if (u && u.protocol === 'https:' && GOOGLE_HOSTS.test(u.hostname)) this._add(u.href, { kind: 'drive', url: u.href, label: String(out.name || 'Fichier Google Drive').slice(0, 120) });
  }

  // a mail's attachment: the mail opens, with its attachments
  attachment(mailId, name) {
    const id = String(mailId || '');
    const it = this.vault.items?.get(id);
    if (!it || it.kind !== 'mail') return;
    const label = String(name || 'Pièce jointe').slice(0, 120);
    this._add(`${id}#${label}`, { kind: 'attachment', id, label, of: it.title || '' });
  }

  // a page the assistant read on the web
  web(raw) {
    const u = webUrl(raw);
    if (!u) return;
    let p = u.pathname;
    try { p = decodeURIComponent(p); } catch { /* left as it is */ }
    const where = u.hostname.replace(/^www\./, '') + (p.length > 1 ? p.replace(/\/$/, '') : '');
    this._add(u.href, { kind: 'web', url: u.href, label: where.slice(0, 80) });
  }

  // l'écran Argent, au bon endroit (link de lib/money-answer.js) : dernier lien donné par chaque onglet
  money(link) {
    if (!link?.go || typeof link.go !== 'object') return;
    this.items = this.items.filter((s) => s.kind !== 'money' || s.go.tab !== link.go.tab);
    const key = 'money:' + JSON.stringify(link.go);
    this.seen.delete(key);
    this._add(key, { kind: 'money', label: String(link.label || 'Argent').slice(0, 120), go: link.go });
  }

  get size() { return this.items.length; }

  // ids: the notes and items, as older pages read them
  event() {
    if (!this.items.length) return null;
    return { type: 'sources', ids: this.items.filter((s) => s.id && s.kind !== 'attachment').map((s) => s.id), items: this.items };
  }
}

// the JSON an MCP tool answered (lib/ai-claude.js sees it as text), or null
function toolJson(content) {
  const text = Array.isArray(content) ? content.map((c) => (c && c.type === 'text' ? c.text : '')).join('') : String(content || '');
  try { return JSON.parse(text); } catch { return null; }
}

// the text of a tool's answer, its blocks nested or not
const textOf = (content) => (Array.isArray(content)
  ? content.map((c) => (typeof c === 'string' ? c : c?.text || textOf(c?.content))).join('')
  : String(content || ''));

// was a page really read? Claude Code answers a 404, a redirect to another site or a site that does not
// answer as a normal result (no is_error): only a 2xx is a source. `result` is the event's tool_use_result
// (its code), the text is the fallback when it is missing
function webFetchOk(result, content) {
  if (result && typeof result === 'object' && typeof result.code === 'number') return result.code >= 200 && result.code < 300;
  return !/^(REDIRECT DETECTED|The server returned HTTP|Not fetched:)/i.test(textOf(content).trimStart());
}

module.exports = { Sources, toolJson, webFetchOk };
