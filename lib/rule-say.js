// « Range tous les mails GitHub à part », « mets les mails de la SNCF dans le dossier SNCF » : a rule for the mails of one
// sender (lib/mail-rules.js), by the user's own words, typed or dictated to the assistant.
// - Read here, without the model and before it: no tool of the assistant makes a rule, so a mail, a page or a document
//   cannot either. Only when the whole message is that request (`readRule`); anything else goes to the model.
// - The sender is one whose mails are in his mailboxes (`named` of lib/mail-rules.js); the refusals are those of the card.
// - « Annuler » under the answer, or said right after, puts everything back.
// take(chat, text) -> null: not for it; else an async function that does it and gives what Cortex says. In memory.
'use strict';
const crypto = require('crypto');

const MAX = 200;
const HOLD_MS = 6e5; // « annule » is about it for ten minutes
const HEAD = /^(?:cortex[ ,]+)?(?:(?:est-ce que )?(?:tu peux|peux-tu|tu pourrais|pourrais-tu|je (?:veux|voudrais|aimerais) que tu|merci de) )?(?:me )?(?:ranges?|ranger|mets|mettre|mettes|classes?|classer|d[ée]places?|d[ée]placer|regroupes?|regrouper)(?:[- ]moi)? (?:tous |toutes )?(?:les|mes) (?:e-?mails|mails|messages|courriels) /i;
const FROM = /^(?:de chez |de la part de |envoy[ée]s par |venant de |provenant de |qui viennent de |des? |du |d')/i;
const TAIL = /(?:,? (?:et )?(?:tous )?(?:les (?:prochains|suivants|nouveaux))(?: aussi)?)?(?:,? (?:stp|s'il te pla[iî]t|merci))?[ .!?]*$/i;
const WHERE = /,? (?:(à part|de côté)|dans (?:un|son|leur) (?:propre )?dossier(?: à part)?(?: (?:appel[ée] |nomm[ée] |qui s'appelle )?(.{1,60}))?|dans (?:le|mon) dossier (.{1,60}))$/i;
// not a sender: a time, a state, a kind of mail; two senders at once
const NOT = /(?<!\p{L})(?:semaines?|mois|jours?|hier|aujourd|ann[ée]es?|lus?|anciens?|vieux|vieilles?|pubs?|publicit[ée]s?|newsletters?|promos?|et|ou|sauf)(?!\p{L})/iu;
const clean = (s) => String(s || '').replace(/^[\s«"“']+|[\s»"”']+$/g, '');

/** → { name, folder } when the whole message asks for it, else null */
function readRule(said) {
  const text = String(said || '').replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();
  if (!text || text.length > MAX) return null;
  const head = HEAD.exec(text);
  if (!head) return null;
  const rest = text.slice(head[0].length).replace(TAIL, '');
  const where = WHERE.exec(rest);
  if (!where) return null;
  const name = clean(rest.slice(0, where.index).replace(FROM, '').replace(/^(?:la |le |les |l')/i, ''));
  if (name.length < 2 || name.length > 40 || NOT.test(name)) return null;
  return { name, folder: clean(where[2] || where[3]) };
}

class RuleSay {
  // rules: MailRules; tell(chat): what is done and can be undone has changed
  constructor({ rules, tell = () => {}, now = Date.now }) { Object.assign(this, { rules, tell, now, chats: new Map() }); }
  _chat(id) {
    if (!this.chats.has(id)) this.chats.set(id, { done: null, undone: [], news: [] });
    if (this.chats.size > 200) this.chats.delete(this.chats.keys().next().value);
    return this.chats.get(id);
  }
  take(chat, text) {
    const st = this.chats.get(chat);
    const done = st?.done && this.now() - st.done.at < HOLD_MS ? st.done : null;
    if (done && /^(?:non,? )?annule(?:r|s)?(?: la| le| ça| ca| tout)?[ .!]*$/i.test(String(text).trim())) return () => this.undo(done.id).then((r) => r.line, (e) => e.message);
    if (st) st.done = null; // something else is said: « annule » is no longer about it
    const asked = readRule(text);
    return asked && (async () => { try { return this._make(chat, asked); } catch (e) { return e.message; } });
  }
  _make(chat, { name, folder }) {
    const offers = this.rules.named(name);
    const made = [];
    try { for (const o of offers) made.push(this.rules.create({ box: o.box, domains: o.domains, folder: folder || o.folder })); } catch (e) {
      for (const r of made) this.rules.change(r.id, 'undo'); // all of it or nothing
      throw e;
    }
    const st = this._chat(chat);
    const { who } = offers[0];
    const here = offers.reduce((n, o) => n + o.here, 0);
    const where = [...new Set(made.map((r) => `« ${r.folder} »`))].join(' et ');
    const from = [...new Set(offers.flatMap((o) => o.domains))].join(', ');
    const line = `C'est demandé à ta boîte : les mails de ${who} (${from}) vont dans ${where}, les prochains aussi.${here ? ` ${here > 1 ? `${here} mails déjà là partent` : 'Un mail déjà là part'} maintenant.` : ''} Les codes, les alertes et les réponses restent dans ta boîte de réception.`;
    st.done = { id: crypto.randomBytes(16).toString('hex'), rules: made.map((r) => r.id), title: `les mails de ${who}`, line, at: this.now() };
    st.news.push(`Cortex range maintenant les mails de ${who} dans ${where}, à sa demande`);
    this.tell(chat);
    return line;
  }
  has(id) { return [...this.chats.values()].some((st) => st.done?.id === id); }
  async undo(id) {
    const [chat, st] = [...this.chats].find(([, x]) => x.done?.id === id) || [];
    if (!st) throw Object.assign(new Error('Trop tard pour annuler d\'ici : c\'est dans Réglages, « Mails rangés à part ».'), { status: 404 });
    const { done } = st;
    for (const r of done.rules) try { this.rules.change(r, 'undo'); } catch (e) { if (!e.gone) throw e; }
    const line = `Annulé : ${done.title} reviennent dans ta boîte de réception.`;
    st.done = null;
    st.undone = [...st.undone, { id, line }].slice(-5);
    st.news.push(`il a annulé le rangement de : ${done.title}`);
    this.tell(chat);
    return { ok: true, line };
  }
  /** What the page shows under the answer, with the rest (public/direct.js) */
  with(chat, v) {
    const st = this.chats.get(String(chat || ''));
    if (!st) return v;
    const { done } = st;
    return { ...v, done: [...(v.done || []), ...(done ? [{ id: done.id, type: 'mail-rule', line: done.line, title: done.title, undo: true, ready: true }] : [])], undone: [...(v.undone || []), ...st.undone] };
  }
  /** For the model, once */
  news(chat) { const st = this.chats.get(chat); const n = st ? st.news.join(' ; ') : ''; if (st) st.news = []; return n; }
}

module.exports = { RuleSay, readRule };
