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
const H = require('./assent-heard');
const D = require('./direct');

const ASK_MS = 10 * 60e3; // a question of Cortex waits this long
const LAST_MS = 30 * 60e3; // « je valide » speaks of a card made since
const NOTE = 160; // of a note, heard: the rest is on the screen; a mail cannot be taken back
const BODY = 400; // characters of a mail or a note read aloud before the question
const TRIES = 2; // « Dis oui ou non. »
// a mail and a deletion want a clear « oui »; for these, what only sounds like it counts too, right after the question
const EASY = /^(?:event|event_update|task|note|note_add)$/;
const NUM = { 2: 'Deux', 3: 'Trois', 4: 'Quatre', 5: 'Cinq' };
const big = (s) => s[0].toUpperCase() + s.slice(1);
// the assistant's last question was about the card itself
const OF_CARD = /valid|confirm|ajout|carte|c'est bon|ca te va|convient|d'accord|(?:je|j') ?(?:le|la|l'|les)? ?(?:envoie|note|mets|cree)/;

const room = (a) => (a.type === 'mail' ? BODY : NOTE);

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
  drop(id) { const c = this.chats.get(String(id)); if (c) c.confirm = c.back = c.left = null; }

  /** Do these words answer the question waiting (lib/siri.js)? Read as take() reads them. */
  answers(id, text) {
    const c = this.chats.get(String(id));
    if (!c?.confirm || Date.now() - c.confirm.at >= ASK_MS) return false;
    return A.refuses(text) || Boolean(this._read(String(id), text, c.confirm, true)) || (c.confirm.tries || 0) < TRIES && H.garbled(text);
  }
  // his words -> { yes, rest }, { other } (the card again, at another time) or null. Only right after the question, and never for
  // a mail nor a deletion (EASY), does the sound of it or the card said again count
  _read(id, text, q, voice) {
    const now = new Map(this._live(id).map((a) => [a.id, a]));
    const cards = (q?.cards || []).map((x) => now.get(x.id));
    const easy = q && cards.length && cards.every((a) => a && EASY.test(a.type));
    const one = (t) => {
      const yes = A.readAssent(q?.force || q?.known ? String(t).replace(/quand m[êe]me/gi, ' ') : t);
      if (yes || !easy) return yes;
      if (voice && q.whole && H.heardYes(t)) return { strong: true, all: true, count: 0, name: '' };
      const again = cards.length === 1 ? H.restates(t, cards[0]) : null;
      return again && (again.same ? { strong: true, all: false, count: 0, name: '' } : { other: true });
    };
    const yes = one(text);
    if (yes) return yes.other ? { other: true } : { yes };
    const two = H.andThen(text, (t) => { const y = one(t); return y?.other ? null : y; });
    return two && (q || two.yes.strong) ? { yes: two.yes, rest: two.rest } : null; // « Parfait. Au fait, … » is only polite
  }

  /** -> { ask: the words of the question waiting, or '', cards: ids of the cards Cortex has read } */
  spoken(id) {
    const c = this.chats.get(String(id));
    return { ask: c?.confirm && Date.now() - c.confirm.at < ASK_MS ? c.confirm.heard || c.confirm.say : '', cards: c?.read || new Set() };
  }

  /** A line of Cortex as it is heard: its question about the cards, short, on the screen whole. */
  aloud(id, line) { const q = this.chats.get(String(id))?.confirm; return q?.heard ? String(line).replace(q.say, () => q.heard) : line; }

  _ask(id, cards, { lead = null, voice = false } = {}) {
    const n = cards.length; const c = this._chat(id);
    for (const a of cards) c.read.add(a.id);
    c.confirm = { at: Date.now(), whole: voice && cards.every((a) => A.clean(a.body || '', BODY + 1).length <= room(a)), cards: cards.map((a) => ({ id: a.id, rev: A.mark(a) })) };
    const lines = cards.map((a) => A.lineOf(a) + (voice ? this._body(a) : ''));
    c.confirm.say = n === 1 ? `${lead || 'Une carte attend'} : ${lines[0]}. Je valide ?` : `${lead || `${NUM[n] || n} cartes attendent`} : ${lines.join(' ; ')}. Les ${(NUM[n] || String(n)).toLowerCase()} ?`;
    if (voice) c.confirm.heard = `${cards.map((a) => A.heardOf(a) + this._body(a, room(a))).join(' ; ')}. ${n === 1 ? 'Je valide' : `Les ${(NUM[n] || String(n)).toLowerCase()}`} ?`;
    return c.confirm.say;
  }
  // a mail, a note: heard before it is said yes to
  _body(a, max = BODY) {
    if (!/^(?:mail|note|note_add)$/.test(a.type) || !a.body) return '';
    const s = A.clean(a.body, max);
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
   * -> { say, resume, rest, after } or null. rest: what else he said, for the assistant; after: the question of Cortex, said
   * once that is answered.
   */
  async take(id, text, o) {
    const c = this._chat(id); const old = c.answered;
    let r;
    // « Réessayer »: his words were already dealt with, only the answer was lost. The same one, its question waiting again
    if (o.retry && old && old.text === text.trim() && Date.now() - old.at < ASK_MS) { r = old.r; c.confirm = old.confirm; } else {
      r = await this._take(id, text, o);
      if (r && !r.resume) c.answered = { text: text.trim(), at: Date.now(), r, confirm: c.confirm };
    }
    if (!r) return null;
    const { ask = '', rest = '' } = r;
    return rest ? { ...r, after: ask } : { ...r, say: [r.say, ask].filter(Boolean).join('\n') };
  }
  async _take(id, text, { cards = [], last = '', voice = false, held = false, run }) {
    const c = this._chat(id);
    if (held && A.refuses(text)) return { say: 'D\'accord, le mail ne part pas : il attend sur sa carte.' };
    const q = c.confirm && Date.now() - c.confirm.at < ASK_MS ? c.confirm : null;
    c.confirm = null;
    const { yes, rest = '', other } = this._read(id, text, q, voice) || {};
    const back = c.back; c.back = null;
    const live = this._live(id);
    const left = c.left; c.left = null;
    const seen = new Map(cards.map((x) => [String(x?.id || ''), x]));
    // being changed on his screen: what he wrote there is not here
    const busy = (l) => { const a = l.find((x) => seen.get(x.id)?.edited === true); return a ? `Tu es en train de modifier cette carte (${A.lineOf(a)}) : touche son bouton, pour garder ce que tu as écrit.` : ''; };
    const next = left && Date.now() - left.at < ASK_MS && A.readOther(text);
    if (next) { // « et l'autre ? »: the card that was read with the one he has just said yes to
      const list = left.cards.map((x) => live.find((a) => a.id === x.id)).filter(Boolean);
      if (busy(list)) return { say: busy(list) };
      // the doors of any other yes: as he saw or heard it, recent; a mail or a deletion is always read to him again
      const asIs = (a) => { const rev = seen.has(a.id) ? seen.get(a.id).rev : left.heard ? left.cards.find((x) => x.id === a.id).rev : null; return A.mark(a) === rev && Date.now() - a.at <= LAST_MS; };
      if (list.length === 1 && left.cards.length === 1 && next.yes && EASY.test(list[0].type) && asIs(list[0])) return this._do(id, list, { run, voice, rest: '', sure: false, anyway: null });
      if (list.length) return { say: '', ask: this._ask(id, list, { voice }) };
    }
    if (!yes) {
      if (!q) return null;
      if (A.refuses(text)) return { say: 'D\'accord, rien n\'est validé.' };
      const still = q.cards.length && q.cards.every((x) => live.some((a) => a.id === x.id && A.mark(a) === x.rev));
      if (other && still) return this._again(id, q, `Attention, la carte dit ${D.whenOf(live.find((a) => a.id === q.cards[0].id))}. Je valide comme sur la carte ?`);
      // said, and not understood: a short question, twice at most, then his words go to the assistant
      if (voice && still && (q.tries || 0) < TRIES && (H.garbled(text) || H.heardYes(text))) return this._again(id, { ...q, tries: (q.tries || 0) + 1 }, 'Dis oui ou non.');
      return null;
    }
    // « Corriger » (public/m/voice.js): the screen took back what his misheard yes had done, and says the right words.
    // The very next ones, a clear yes: the same cards once more. Never a mail nor a deletion (EASY)
    if (voice && !q && yes.strong && !yes.name && back && Date.now() - back.at < ASK_MS) {
      const undone = new Set((this.direct.view(id).undone || []).map((e) => e.id));
      if (back.cards.every((x) => undone.has(x.made))) return this._do(id, back.cards.map((x) => x.a), { run, voice, rest, sure: false, anyway: null });
    }
    if (!live.length) return null;
    const now = new Map(live.map((a) => [a.id, a]));
    const same = (x) => now.has(x.id) && A.mark(now.get(x.id)) === x.rev;
    const ask = (l) => ({ say: '', ask: this._ask(id, l, { voice }), rest });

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
      if (!q.cards.every(same)) return ask(list); // changed since
      if (yes.count && yes.count !== list.length) return { ...this._again(id, q, list.length > 1 ? `Il y a ${NUM[list.length].toLowerCase()} cartes. Je les valide ?` : 'Il n\'y a qu\'une carte. Je la valide ?'), rest };
    } else if (yes.all) {
      list = live;
      if (yes.count && yes.count !== live.length) return ask(live);
    } else list = live;

    // without a question of Cortex, he must have had each of them under his eyes, as it is now
    const known = q && list.every((a) => q.cards.some((x) => x.id === a.id && same(x)));
    if (!known) {
      if (busy(list)) return { say: busy(list), rest };
      if (!list.every((a) => same({ id: a.id, rev: seen.get(a.id)?.rev }))) return ask(list);
      if (list.length > 1 && !yes.all) return ask(list);
      if (list.some((a) => Date.now() - a.at > LAST_MS)) return ask(list);
      if (!yes.strong && this._vague(id, list[0], last)) return ask(list);
    }
    const shown = q ? q.cards : cards; // the others he had before him
    const others = live.filter((a) => !list.includes(a) && shown.some((x) => x.id === a.id));
    if (others.length) c.left = { at: Date.now(), heard: Boolean(q), cards: others.map((a) => ({ id: a.id, rev: A.mark(a) })) };
    return this._do(id, list, { run, voice, rest, sure: Boolean(known && q.known), anyway: known && q.force ? new Map(q.cards.map((x) => [x.id, x.anyway])) : null });
  }
  // the same cards, asked about in fewer words
  _again(id, q, say) { this._chat(id).confirm = { ...q, at: Date.now(), say, heard: '' }; return { say: '', ask: say }; }
  // « ok » alone: is it about this card? Not when the assistant asked something else, nor right after a text of a third party
  _vague(id, a, last) {
    if (a.turn !== this.actions.asked.get(id)?.at || this.direct.view(id).ask || this.direct.sawAThird(id)) return true;
    const asked = (String(last).match(/[^.!?\n]*\?/g) || []).pop();
    return Boolean(asked) && !OF_CARD.test(require('../public/task-parse').plain(asked).replace(/[’`]/g, "'"));
  }

  async _do(id, list, { run, voice, sure, anyway, rest }) {
    const c = this._chat(id);
    const lines = []; const twice = []; const wrote = []; let ask = ''; let resume = ''; let more = null;
    this.direct.fresh(id);
    for (const a of list) {
      if (this._paid(a)) { lines.push(`Pas fait : ${A.lineOf(a)}. Il y a un paiement, touche la carte sur l'écran.`); continue; }
      if (a.type === 'mail' && a.canSend && !a.blocked && a.unknown?.length && !sure) { more ||= a; continue; } // the address first, under his ears
      try {
        const had = this.direct.view(id).done.length;
        const r = await run(a, { known: sure, anyway: anyway?.get(a.id) });
        if (r.resume) resume = [resume, r.resume].filter(Boolean).join('\n'); else { lines.push(r.line); const { done } = this.direct.view(id); wrote.push({ a, made: done.length > had ? done.at(-1).id : null }); }
      } catch (e) {
        if (e.dup) { twice.push({ a, dup: e.dup }); continue; }
        lines.push(`Pas fait : ${A.lineOf(a)}. ${big(String(e.message).trim())}`);
      }
    }
    if (more) {
      const quand = `Tu n'as jamais écrit à ${more.unknown.map((x) => A.clean(x)).join(', ')}.${voice ? '' : ` Le mail : « ${A.clean(more.subject)} ».`} Je l'envoie quand même ?`;
      c.confirm = { at: Date.now(), known: true, cards: [{ id: more.id, rev: A.mark(more) }], say: quand };
      ask = quand;
      for (const x of twice) lines.push(`Pas fait : ${A.lineOf(x.a)}. C'est ${x.dup.label}.`);
    } else if (twice.length) { // already in an agenda: which one, then his yes is worth « Ajouter quand même »
      const one = twice.length === 1;
      ask = `${twice.map((x) => (one ? `C'est ${x.dup.label}.` : `${big(A.lineOf(x.a))} : c'est ${x.dup.label}.`)).join(' ')} Je ${one ? 'l\'' : 'les '}ajoute quand même ?`;
      c.confirm = { at: Date.now(), force: true, whole: true, cards: twice.map((x) => ({ id: x.a.id, rev: A.mark(x.a), anyway: { uid: x.dup.uid, start: x.dup.start } })), say: ask };
    }
    c.back = wrote.length && wrote.every((x) => x.made && EASY.test(x.a.type)) ? { at: Date.now(), cards: wrote } : null;
    const say = lines.join('\n');
    if (say || ask) this.direct.heard(id, [say, ask].filter(Boolean).join('\n'));
    return { say, ask, resume, rest, did: true };
  }
}

module.exports = { Assent };
