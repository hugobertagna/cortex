// The user's yes, said or typed, is worth his click on the card (« ok », « je valide », « les deux »): for the one who
// drives, or whose hands are taken. Cortex decides, never the model: lib/assent.js reads the words; here, which cards
// they are about. A card counts only when he had it under his eyes, or when Cortex itself named it and asked, and only
// while it has not changed since. In doubt Cortex names the card and asks, in one sentence; « oui » then answers that
// question and nothing else. What is done goes through the very door of the button (accept, lib/routes/actions.js).
//   take()  a message of the user: a yes or a no to the cards? Then what to say; null: a message for the assistant
//   read()  voice: the cards of the answer that ends, read by Cortex from the cards themselves, then « Je valide ? »
//   spoken() what he is to hear before a yes counts: the question waiting, whole, and the cards Cortex has read (lib/siri.js)
// In memory, like the cards.
'use strict';
const A = require('./assent');
const D = require('./direct');

const ASK_MS = 10 * 60e3; // a question of Cortex waits this long
const LAST_MS = 30 * 60e3; // « je valide » speaks of a card made since
const BODY = 400; // characters of a mail or a note read aloud before the question
const NUM = { 2: 'Deux', 3: 'Trois', 4: 'Quatre', 5: 'Cinq' };
const big = (s) => s[0].toUpperCase() + s.slice(1);
// the assistant's last question was about the card itself
const OF_CARD = /valid|confirm|ajout|carte|c'est bon|ca te va|convient|d'accord|(?:je|j') ?(?:le|la|l'|les)? ?(?:envoie|note|mets|cree)/;

class Assent {
  constructor({ actions, direct }) { Object.assign(this, { actions, direct }); this.chats = new Map(); }
  _chat(id) {
    let c = this.chats.get(id);
    if (!c) { c = { confirm: null, answered: null, read: new Set() }; this.chats.set(id, c); if (this.chats.size > 200) this.chats.delete(this.chats.keys().next().value); }
    return c;
  }
  // what a yes may be about, the oldest first; a connection to a site is his alone, a mail that counts down is already said yes to
  _live(id) { return this.actions.list(id).filter((a) => a.type !== 'site_login' && !a.busy && !a.autoAt).reverse(); }
  /** The question is over: another message came. */
  drop(id) { const c = this.chats.get(String(id)); if (c) c.confirm = null; }

  /** -> { ask: the words of the question waiting, or '', cards: ids of the cards Cortex has read } */
  spoken(id) {
    const c = this.chats.get(String(id));
    return { ask: c?.confirm && Date.now() - c.confirm.at < ASK_MS ? c.confirm.say : '', cards: c?.read || new Set() };
  }

  _ask(id, cards, { lead = null, voice = false } = {}) {
    const n = cards.length; const c = this._chat(id);
    for (const a of cards) c.read.add(a.id);
    c.confirm = { at: Date.now(), cards: cards.map((a) => ({ id: a.id, rev: A.mark(a) })) };
    const lines = cards.map((a) => A.lineOf(a) + (voice ? this._body(a) : ''));
    c.confirm.say = n === 1 ? `${lead || 'Une carte attend'} : ${lines[0]}. Je valide ?` : `${lead || `${NUM[n] || n} cartes attendent`} : ${lines.join(' ; ')}. Les ${(NUM[n] || String(n)).toLowerCase()} ?`;
    return c.confirm.say;
  }
  // a mail, a note: heard before it is said yes to
  _body(a) {
    if (!/^(?:mail|note|note_add)$/.test(a.type) || !a.body) return '';
    const s = A.clean(a.body, BODY);
    return `. ${a.type === 'mail' ? 'Il' : 'Elle'} dit : ${s}${/[.!?…]$/.test(s) ? '' : '.'}${s.endsWith('…') ? ' La suite est sur l\'écran' : ''}`.replace(/\.$/, '');
  }

  read(id) {
    const turn = this.actions.asked.get(id)?.at;
    const cards = this._live(id).filter((a) => a.turn === turn && !a.blocked); // blocked: the assistant says why
    if (!cards.length || this.direct.view(id).ask) return null; // one question at a time
    const free = cards.filter((a) => !this._paid(a));
    if (!free.length) { for (const a of cards) this._chat(id).read.add(a.id); return `À faire sur l'écran, il y a un paiement : ${cards.map((a) => A.lineOf(a)).join(' ; ')}.`; }
    return this._ask(id, free, { lead: 'À valider', voice: true });
  }
  _paid(a) { return a.type === 'web_booking' && A.pays(a); }

  /**
   * text: his own words. cards: those on his screen, [{ id, rev, edited }]; last: the answer he had before; held: a mail
   * was stopped by this message; run(card, { known }): does what the button does -> { line } | { resume }, or throws.
   * -> { say, resume } or null.
   */
  async take(id, text, { cards = [], last = '', voice = false, held = false, retry = false, run }) {
    const c = this._chat(id);
    if (retry && c.answered && c.answered.text === text.trim() && Date.now() - c.answered.at < ASK_MS) return { say: c.answered.say };
    if (held && A.refuses(text)) return { say: 'D\'accord, le mail ne part pas : il attend sur sa carte.' };
    const q = c.confirm && Date.now() - c.confirm.at < ASK_MS ? c.confirm : null;
    c.confirm = null;
    const yes = A.readAssent(text);
    if (!yes) return q && A.refuses(text) ? { say: 'D\'accord, rien n\'est validé.' } : null;
    const live = this._live(id);
    if (!live.length) return null;
    const now = new Map(live.map((a) => [a.id, a]));
    const same = (x) => now.has(x.id) && A.mark(now.get(x.id)) === x.rev;
    const ask = (l) => ({ say: this._ask(id, l, { voice }) });

    let list;
    if (yes.name) {
      const w = D.words(yes.name);
      const says = (a) => new Set(D.words(`${A.lineOf(a)}${/^event/.test(a.type) ? ' rendez vous rdv evenement' : a.type === 'web_booking' ? ' reservation' : ''}`));
      list = w.length ? live.filter((a) => { const s = says(a); return w.every((x) => s.has(x)); }) : [];
      if (!list.length) return null; // « valide le contrôle de maths »: something else
      if (list.length > 1) return ask(list);
    } else if (q) {
      list = q.cards.map((x) => now.get(x.id)).filter(Boolean);
      if (!list.length) return null;
      if (!q.cards.every(same) || (yes.count && yes.count !== list.length)) return ask(list); // changed since, or not that many
    } else if (yes.all) {
      list = live;
      if (yes.count && yes.count !== live.length) return ask(live);
    } else list = live;

    // without a question of Cortex, he must have had each of them under his eyes, as it is now
    const known = q && list.every((a) => q.cards.some((x) => x.id === a.id && same(x)));
    if (!known) {
      const seen = new Map(cards.map((x) => [String(x?.id || ''), x]));
      const open = list.find((a) => seen.get(a.id)?.edited === true);
      if (open) return { say: `Tu es en train de modifier cette carte (${A.lineOf(open)}) : touche son bouton, pour garder ce que tu as écrit.` };
      if (!list.every((a) => same({ id: a.id, rev: seen.get(a.id)?.rev }))) return ask(list);
      if (list.length > 1 && !yes.all) return ask(list);
      if (list.some((a) => Date.now() - a.at > LAST_MS)) return ask(list);
      if (!yes.strong && this._vague(id, list[0], last)) return ask(list);
    }
    return this._do(id, text, list, { run, voice, sure: Boolean(known && q.known) });
  }
  // « ok » alone: is it about this card? Not when the assistant asked something else, nor right after a text of a third party
  _vague(id, a, last) {
    if (a.turn !== this.actions.asked.get(id)?.at || this.direct.view(id).ask || this.direct.sawAThird(id)) return true;
    const asked = (String(last).match(/[^.!?\n]*\?/g) || []).pop();
    return Boolean(asked) && !OF_CARD.test(require('../public/task-parse').plain(asked).replace(/[’`]/g, "'"));
  }

  async _do(id, text, list, { run, voice, sure }) {
    const c = this._chat(id);
    const lines = []; let resume = ''; let more = null;
    this.direct.fresh(id);
    for (const a of list) {
      if (this._paid(a)) { lines.push(`Pas fait : ${A.lineOf(a)}. Il y a un paiement, touche la carte sur l'écran.`); continue; }
      if (a.type === 'mail' && a.canSend && !a.blocked && a.unknown?.length && !sure) { more ||= a; continue; } // the address first, under his ears
      try {
        const r = await run(a, { known: sure });
        if (r.resume) resume = [resume, r.resume].filter(Boolean).join('\n'); else lines.push(r.line);
      } catch (e) { lines.push(`Pas fait : ${A.lineOf(a)}. ${big(String(e.message).trim())}`); }
    }
    if (more) {
      const quand = `Tu n'as jamais écrit à ${more.unknown.map((x) => A.clean(x)).join(', ')}.${voice ? '' : ` Le mail : « ${A.clean(more.subject)} ».`} Je l'envoie quand même ?`;
      c.confirm = { at: Date.now(), known: true, cards: [{ id: more.id, rev: A.mark(more) }], say: quand };
      lines.push(quand);
    }
    const say = lines.join('\n');
    if (say) { this.direct.heard(id, say); if (!more && !resume) c.answered = { text: text.trim(), at: Date.now(), say }; }
    return { say, resume };
  }
}

module.exports = { Assent };
