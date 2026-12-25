// « Dis Siri, Cortex »: a shortcut of the iPhone (Apple's Raccourcis) sends what Siri heard and says the answer back.
// - a key per iPhone, made in Réglages, shown once; only its sha256 is kept (lib/device-token.js, siri.json of the
//   local data). It opens POST /api/siri/ask and nothing else (the door: server.js);
// - the question goes to the assistant exactly as one said on the phone's page (lib/routes/ai.js, said: true): same
//   engine, same rules, same cards. Nothing is decided here about what may be written;
// - a shortcut waits about 25 s for an answer, so a long one is fetched in several goes: « Je cherche. », then the
//   shortcut asks again by itself (next: « encore attends »). The same words sent again join the answer being
//   written: nothing is asked, so nothing is written, twice;
// - « Je valide ? » (lib/assent-run.js) is always said whole, and only a yes that follows it counts: a shortcut started
//   anew hears the card again first, for nobody knows whether the last answer was heard;
// - a shortcut set wrong, whose « next » is always « début » (the text of its first step, not its variable Suite): its
//   answer is given all the same, two silences in a row end it, and it is told once what to change;
// - what is said: one short text, never empty, never Markdown.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { hash, newToken, find, Brake } = require('./device-token');
const { replaceFile } = require('./replace-file');
const { read: phoneAction, APPS } = require('./phone-actions');
const { bareEvent } = require('./siri-event');
const Answer = require('../public/answer');
const { parseEvents, speakable } = require('../public/voice');
const { clean, peopleOf } = require('./assent');
const { LIMITS: SEND } = require('./actions');
const { leavesLine } = require('./send-seen');

const AGENDA = new Set(['hour', 'calendar', 'offer']); // what lib/direct.js asks about an appointment
const MAX_DEVICES = 10;
const MAX_TEXT = 2000;
const MAX_SAY = 700; // about a minute of speech
const MAX_ASK = 1500; // the cards read before « Je valide ? »: whole, or no yes counts
const LIMITS = {
  first: 12e3, // the first wait: a person who hears nothing thinks it is broken
  next: 20e3, // the following ones, under what a shortcut is said to wait (docs/siri/RACCOURCI.md)
  run: 5 * 60e3, // an answer still not there: stopped
  talk: 10 * 60e3, // the same conversation, when the last words are more recent
  hour: 60, // questions in an hour, per iPhone
};
const LOST = "J'ai perdu le fil. Redis-moi ta question.";
const HINT = 'Dans ton raccourci, next doit être Suite.';
const KEPT = 180e3; // an answer that never reached the iPhone is given for that long
const HUSH = 60e3; // two silences nearer than that: nobody is there
const AT_ONCE = 5e3; // a shortcut told « encore attends » asks again at once: nobody starts it anew and stays silent that fast
const MORE = 'encore'; const WAIT = 'encore attends'; const END = 'fin';

const plain = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const BYE = /^(?:(?:ok|bon|non|oui|parfait|super|c est bon) )*(?:merci(?: (?:beaucoup|bien|cortex|siri|a toi))?|c est tout(?: merci)?|au revoir|a plus(?: tard)?|bonne (?:journee|soiree|nuit)|termine|fini)$/;
const NO = /^(?:non|stop|arrete|arrete toi|rien|rien du tout|tais toi|silence|laisse tomber|ca ira|c est bon|ok)$/; // an answer too, when something was asked
const fail = (status, message) => Object.assign(new Error(message), { status });
const line = (s, max) => String(s ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

const voiced = (md) => line(speakable(md, 20000).replace(/\((tableau|code)\)/g, 'Le détail est dans Cortex.').replace(/\s*\(lien\)/g, '').replace(/\s+([.,])/g, '$1'), 20000);

/**
 * The answer as the page keeps it -> what the voice says: { say, asks, heard }. question: the one of Cortex about its
 * cards, which ends the answer; heard: it is in what is said, whole. aloud: what is to be heard of it (lib/aloud.js)
 */
function toSay(text, { ask = null, cards = [], error = '', question = '', aloud = '' } = {}) {
  const p = Answer.parse(text);
  let main = voiced(aloud || p.main);
  const q = voiced(question);
  const at = q ? main.lastIndexOf(q) : -1;
  const heard = at >= 0 && main.length - at <= MAX_ASK;
  const end = heard ? main.slice(at) : '';
  if (at >= 0) main = main.slice(0, at).trim();
  if (q && !heard) cards = ['Les cartes sont trop longues à lire ici : elles sont à valider dans Cortex.'];
  if (error) main = [main, line(speakable(error, 400), 400)].filter(Boolean).join(' ');
  const max = Math.max(200, MAX_SAY - end.length);
  if (main.length > max) {
    const cut = main.slice(0, max);
    const stop = Math.max(...['. ', '! ', '? ', '… '].map((x) => cut.lastIndexOf(x)));
    main = `${stop > max / 3 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, ' …')} La suite est dans Cortex.`;
  }
  main = [main, end].filter(Boolean).join(' ');
  const out = [main];
  if (ask && !plain(main).includes(plain(ask.text))) out.push(line(ask.text, 300));
  const choices = (ask ? ask.choices.map((c) => c.label) : p.choices).map((c) => line(c, 60)).filter(Boolean).slice(0, 4);
  if (choices.length > 1) out.push(`Tu peux dire : ${choices.slice(0, -1).join(', ')}, ou ${choices[choices.length - 1]}.`);
  if (cards.length && !/carte|valide|\bpart\b.{0,200}\bsecondes?\b/i.test(main)) out.push(cards[0]);
  const said = out.filter(Boolean).join(' ').trim();
  return { say: said || "Je n'ai rien à te dire à voix haute. Regarde dans Cortex.", asks: Boolean(ask || choices.length > 1 || /\?\s*$/.test(main)), heard };
}

// what an iPhone that may not touch the user's money is told, whether it asks for a figure or gives one to write
const MONEY_SHUT = "Siri n'a pas le droit de toucher à ton argent sur cet iPhone : ça s'allume dans Cortex, Réglages, Siri.";
/** An expense said aloud (spendSay of lib/routes/ai.js: take, news), for such an iPhone: refused, and nothing of it is known.
 * A sentence that may be about something else (`maybe`) goes to the assistant, who is refused the money too. */
const shutSpend = (say) => ({ take: (chat, text) => { const f = say.take(chat, text); return f && !f.maybe ? async () => MONEY_SHUT : null; }, news: () => '' });

/** What the assistant's route writes to a page, kept here instead (lib/routes/ai.js). */
class Sink extends EventEmitter {
  constructor() { super(); this.setMaxListeners(0); this.writableEnded = false; this.destroyed = false; this.status = 200; this.rest = ''; this.text = ''; this.said = []; this.error = ''; this.brk = false; }
  setHeader() {}
  writeHead(status) { this.status = status; return this; }
  write(chunk) {
    const { events, rest } = parseEvents(this.rest + chunk);
    this.rest = rest;
    for (const ev of events) {
      if (ev.type === 'text' && ev.delta) {
        if (this.brk && this.text.trim()) this.text = this.text.replace(/\s*$/, '\n\n'); // a new paragraph after a step, as on the page
        this.brk = false;
        this.text += ev.delta;
      } else if (ev.type === 'say') this.said.push(ev.more ? 'La suite est dans Cortex.' : ev.text); // lib/aloud.js
      else if (ev.type === 'tool') this.brk = true;
      else if (ev.type === 'error') this.error = String(ev.message || 'La réponse a échoué.');
    }
    return true;
  }
  end(chunk) {
    if (this.writableEnded) return;
    this.writableEnded = true;
    if (this.status >= 400) { try { this.error = JSON.parse(String(chunk)).error; } catch { /* said below */ } this.error ||= 'La réponse a échoué.'; }
    this.emit('finish'); this.emit('close');
  }
  /** Stopped before its end: the engine stops too. */
  cut() { if (this.writableEnded || this.destroyed) return; this.destroyed = true; this.emit('close'); }
}

class Siri {
  /** direct, actions, assents, moneyTouched: what an answer left behind it, given by server.js; hold(chat, words): stops the mail about to leave */
  constructor({ dir, direct = null, actions = null, assents = null, unheard = null, hold = () => false, moneyTouched = () => false, now = Date.now, limits = {} }) {
    Object.assign(this, { dir, direct, actions, assents, unheard, hold, moneyTouched, now, limits: { ...LIMITS, ...limits } });
    this.file = path.join(dir, 'siri.json');
    this.brake = new Brake(now);
    this.talks = new Map(); // iPhone -> { chat, at, asks, run, times }
    this.live = new Map(); // conversation being answered -> iPhone
    this.devices = {};
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (j && j.devices && typeof j.devices === 'object') this.devices = j.devices;
    } catch { /* none yet, or unreadable: every key is refused until a new one is made */ }
  }

  _save() {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, devices: this.devices }), { mode: 0o600 });
    replaceFile(tmp, this.file);
  }

  // ---------- the iPhones ----------
  list() {
    return Object.entries(this.devices).map(([id, d]) => ({ id, name: d.name, first: d.first, last: d.last || null, money: d.money === true, apps: (d.apps || []).filter((a) => a in APPS) }))
      .sort((a, b) => a.first - b.first);
  }
  /** -> { id, key }: the only time the key exists outside the iPhone */
  create(name) {
    if (Object.keys(this.devices).length >= MAX_DEVICES) throw fail(400, `${MAX_DEVICES} iPhone au plus : retires-en un.`);
    const id = crypto.randomBytes(6).toString('hex'); const key = newToken();
    this.devices[id] = { name: line(name, 40) || 'Mon iPhone', token: hash(key), first: this.now(), last: null, money: false, apps: [] };
    this._save();
    return { id, key };
  }
  set(id, { money, apps } = {}) {
    const d = this._device(id);
    if (money !== undefined && typeof money !== 'boolean') throw fail(400, 'Réglage illisible.');
    if (apps !== undefined && (!Array.isArray(apps) || apps.some((a) => !Object.hasOwn(APPS, a)))) throw fail(400, 'Réglage illisible.');
    const off = money === false && d.money;
    if (money !== undefined) d.money = money;
    // what was being answered, or was kept to be said again, may hold an amount: never said any more
    const run = off ? this.talks.get(id)?.run : null;
    if (run) { run.shut = true; run.sink.cut(); }
    if (apps !== undefined) d.apps = Object.keys(APPS).filter((a) => apps.includes(a));
    this._save();
  }
  remove(id) {
    this._device(id);
    delete this.devices[id];
    this.talks.get(id)?.run?.sink.cut(); // what it was asking stops with it
    this.talks.delete(id);
    this._save(); // a disk that refuses: said to the user, who tries again; the key is refused already
  }
  _device(id) { if (typeof id !== 'string' || !Object.hasOwn(this.devices, id)) throw fail(404, 'Cet iPhone n\'est plus dans la liste.'); return this.devices[id]; }

  verify(key) { return find(key, Object.entries(this.devices).map(([id, d]) => [id, d.token])); }
  braked(ip) { return this.brake.braked(ip); }
  wrong(ip) { this.brake.wrong(ip); }

  /** An answer for an iPhone that may not say the user's money aloud (server.js, before lib/money-answer.js). */
  shutsMoney(chat) { const id = this.live.get(String(chat)); return id !== undefined && this.devices[id]?.money !== true; }

  /** May this iPhone say the user's money, or have an expense written? */
  money(id) { return this.devices[id]?.money === true; }

  // ---------- a question ----------
  /**
   * b: { text, next, chat }; engine(body, res): the assistant's route.
   * -> { say, chat, more } and, for the iPhone to do, { action, to?, body?, minutes? }
   */
  async ask(id, b, engine) {
    const d = this._device(id);
    let t = this.talks.get(id);
    if (!t) { t = { chat: null, at: 0, asks: false, run: null, times: [], hush: 0, odd: 0, last: null }; this.talks.set(id, t); }
    this._odd(t, b);
    let r = await this._ask(id, d, t, b, engine);
    if (t.odd > 1 && !d.told && !r.action) { // said first: « Je valide ? » stays the end of an answer
      d.told = this.now();
      try { this._save(); } catch (e) { console.error('siri :', e.message); } // the answer is not lost for that
      r = { ...r, say: `${HINT} ${r.say}` };
    }
    t.last = { at: this.now(), more: r.more };
    return r;
  }

  /** Counts the « début » that no shortcut set right sends; one « encore » from it, and there is no doubt left. */
  _odd(t, b) {
    const next = plain(b?.next); const text = line(b?.text, 200); const now = this.now();
    if (/^encore/.test(next)) t.odd = 0;
    if (!/debut/.test(next)) return;
    const silent = !text && (t.last?.more === WAIT ? now - t.last.at < AT_ONCE : now - t.hush < HUSH);
    const yes = Boolean(text && now - t.at < HUSH && this.assents?.answers(t.chat, text));
    if (silent || yes) t.odd++;
  }

  async _ask(id, d, t, b, engine) {
    const now = this.now();
    if (!d.last || now - d.last > 600e3) { d.last = now; this._save(); }
    const text = line(b?.text, MAX_TEXT + 1);
    const waiting = /attend/.test(plain(b?.next));
    const start = /debut/.test(plain(b?.next)); // the shortcut was just started
    const fresh = now - t.at > this.limits.talk; // nothing said for a while: another conversation
    if (waiting) {
      if (t.run) return this._wait(t, t.run, this.limits.next);
      return { say: LOST, chat: t.chat || '', more: MORE };
    }
    const reply = (say, more, extra = {}) => ({ say, chat: t.chat || '', more, ...extra });
    // silence: at the start of the shortcut (next: « début »), the answer that has not been given, else asked once more;
    // a second one in a row is the end, as after an answer
    const hush = t.hush; t.hush = 0;
    if (!text && start && t.run && !t.run.shut && !t.run.given && (!t.run.done || now - t.run.end < KEPT)) return this._wait(t, t.run, this.limits.next);
    if (!text && start && now - hush >= HUSH) { t.hush = now; return reply("Je t'écoute.", MORE); }
    if (!text) return reply('À plus tard.', END);
    if (text.length > MAX_TEXT) return reply("C'est trop long pour moi. Dis-le en plus court.", MORE);
    // the same words again while their answer is being written, or never reached the iPhone: that answer. A shortcut that
    // got it goes on (next: « encore »); one started anew (« début ») with the same words did not, whatever « given » says:
    // a relay on the way (lib/hub.js) takes an answer for an iPhone already gone
    const lost = !t.run?.given || start;
    if (t.run && !t.run.shut && t.run.said === plain(text) && (!t.run.done || (lost && now - t.run.end < KEPT))) return this._wait(t, t.run, this.limits.first);
    const said = plain(text);
    const leaving = this._leaving(t.chat);
    const asked = !fresh && (t.asks || Boolean(leaving));
    // « Je valide ? » was just said and this answers it: to the assistant's route, whatever else the words may mean. Any
    // other message ends that question; so does a shortcut started anew, which may not have said it
    const answers = Boolean(!fresh && !start && this.assents?.answers(t.chat, text));
    if (!answers) this.assents?.drop(t.chat);
    if (start) this.unheard?.(t.chat); // a line for a Tricount (lib/spend-say.js): read again before a yes counts
    if (!answers && ((BYE.test(said) && !(asked && /^(?:non|oui|ok|c est bon)\b/.test(said))) || (NO.test(said) && !asked))) {
      const busy = t.run && !t.run.done; // « stop » while it looks for something: that stops too
      if (busy) t.run.sink.cut();
      return reply(busy ? "J'arrête. À bientôt." : 'À bientôt.', END);
    }

    const act = answers ? null : phoneAction(text);
    // « un message » may also be a mail: the assistant's, unless this iPhone's shortcut knows messages
    const kind = act && (act.action || act.need);
    const mine = act && !(kind === 'message' && !d.apps?.includes('message') && !/\b(?:sms|texto|imessage)\b/i.test(text));
    if (mine) {
      t.at = now; t.asks = false;
      if (kind && !d.apps?.includes(kind)) return reply(`Ton raccourci ne sait pas encore faire ça : « ${APPS[kind]} ». Ajoute-le depuis Cortex, dans Réglages, Siri.`, MORE);
      const { say, need, ...todo } = act;
      return todo.action ? reply(say, END, todo) : reply(say, need ? MORE : END);
    }

    t.times = t.times.filter((x) => now - x < 3600e3);
    if (t.times.length >= this.limits.hour && !answers && !leaving) return reply('Beaucoup de questions en une heure. Réessaie un peu plus tard.', END);
    t.times.push(now);
    const other = b?.chat && t.chat && String(b.chat) !== t.chat; // never someone else's conversation: a new one
    const change = !t.chat || fresh || other || (d.money !== true && this.moneyTouched(t.chat));
    if (change && leaving && this.hold(t.chat, text)) return reply('D\'accord, le mail ne part pas : il attend sur sa carte.', MORE);
    if (change) t.chat = 'm' + crypto.randomBytes(9).toString('hex');
    t.at = now; t.asks = false;
    // Siri eats the first word of what it hears: « [Ajoute] un rendez-vous chez le dentiste mardi à 10 h » (lib/siri-event.js)
    const words = !asked && bareEvent(text, new Date(now)) ? `Ajoute ${text[0].toLowerCase()}${text.slice(1)}` : text;
    return this._wait(t, this._start(id, t, text, engine, words), this.limits.first); // in one go: the same words sent meanwhile find this run
  }

  /** The question of Cortex waiting in this conversation; one about an expense (lib/spend-say.js) only where the money may be said. */
  _asking(id, chat) {
    const ask = this.direct?.view(chat).ask || null;
    return ask && (this.money(id) || AGENDA.has(ask.what)) ? ask : null;
  }

  _leaving(chat) { return chat && this.actions?.list(chat).find((a) => a.autoAt); }

  /** text: what the iPhone sent, by which the same question is known again; words: what the assistant gets. */
  _start(id, t, text, engine, words = text) {
    const chat = t.chat; const sink = new Sink();
    const old = t.run && !t.run.done ? t.run : null;
    const run = { said: plain(text), chat, sink, done: false, given: false, end: 0, reply: null };
    const before = new Set((this.actions?.list(chat) || []).map((a) => a.id));
    const late = setTimeout(() => { run.late = true; sink.cut(); }, this.limits.run);
    late.unref?.();
    t.run = run;
    this.live.set(chat, id);
    // the words of the user himself (said: true), as the phone's page sends them; short answers, made to be heard (voice)
    // another question while one is being answered: that one stops first
    old?.sink.cut();
    const free = old ? Promise.race([old.over, new Promise((r) => { setTimeout(r, 5000).unref(); })]) : Promise.resolve();
    run.over = free.then(() => sink.destroyed || engine({ chatId: chat, text: words, said: true, mode: 'chat', useProfile: true, context: { voice: true, screen: false } }, sink))
      .catch((e) => { console.error('siri :', e.message); sink.error ||= "Je n'ai pas réussi à répondre."; })
      .then(() => {
        clearTimeout(late);
        sink.end();
        if (t.run === run || t.run.chat !== chat) this.live.delete(chat); // else the next question of the same conversation holds it
        const fresh = (this.actions?.list(chat) || []).filter((a) => !before.has(a.id) || a.autoAt);
        const { ask: question, cards: read } = this.assents?.spoken(chat) || { ask: '', cards: new Set() };
        const cards = fresh.filter((a) => a.type !== 'site_login' && (a.autoAt || !read.has(a.id))).map((a) => (a.autoAt ? leavesLine(clean(a.subject), peopleOf(a), SEND.autoSendVoice) : 'La carte à valider est dans Cortex.'));
        const r = toSay(sink.text, { ask: this._asking(id, chat), cards, question, aloud: sink.said.filter(Boolean).join('\n'), error: run.late ? "C'est trop long, j'ai arrêté." : sink.error });
        if (question && !r.heard) this.assents.drop(chat);
        if (t.run === run) { t.asks = r.asks; t.at = this.now(); }
        // a mail about to leave counts once this answer is delivered (lib/routes/siri.js), and only if it says to whom
        run.leaves = fresh.filter((a) => a.autoAt && plain(r.say).includes(plain(`part à ${peopleOf(a)}`))).map((a) => a.id);
        run.reply = { say: r.say, chat, more: MORE };
        run.end = this.now();
        run.done = true;
      });
    return run;
  }

  /** The answer, or « Je cherche » when it is not there in time: the shortcut asks again. */
  async _wait(t, run, ms) {
    let timer;
    await Promise.race([run.over, new Promise((r) => { timer = setTimeout(r, ms); })]);
    clearTimeout(timer);
    if (run.shut) return { say: LOST, chat: '', more: MORE };
    if (run.done) return { ...run.reply, run };
    run.told = (run.told || 0) + 1;
    return { say: run.told === 1 ? 'Je cherche.' : 'Encore un instant.', chat: run.chat, more: WAIT };
  }
}

module.exports = { Siri, Sink, toSay, shutSpend, MONEY_SHUT, APPS, LIMITS, MORE, WAIT, END };
