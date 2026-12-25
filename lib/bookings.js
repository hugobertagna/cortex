// A booking the assistant makes on a site, and its appointment in the agenda, are one thing for the user: « finalement,
// annule tout » undoes both. The site is the model's (the server's browser); whether it may cancel there is Cortex's to say,
// on the user's own words in this very message, or his yes to a card. The agenda follows, once the site has confirmed.
//   asksCancel()  his words: a clear order to cancel, and of what; null in doubt (then: a card)
//   keep()        a booking he said yes to, remembered with its conversation
//   cancel()      the model wants to cancel (web_cancel): go, or a card. Fees or a condition of the site: always a card
//   done()        what the site answered (web_done): only for a booking he said yes to, which then goes to his agenda (one yes
//                 is worth both), or for a cancellation Cortex let go; the event then leaves the agenda
//   event()       the model wants to delete an event: at once only one Cortex wrote in this conversation
// In memory, like the cards and « Annuler »: after a restart of Cortex, one card asks.
'use strict';
const D = require('./direct');
const { alike } = require('./stale');
const { clean, refuses } = require('./assent');

const HOUR = 3600e3;
const LIVE_MS = 24 * HOUR; // as long as « Annuler »
const JUST_MS = 2 * HOUR; // « tout »: what was done a moment ago, not the whole day
const GO_MS = HOUR / 2; // the site has this long to answer (a sign-in may come in between)
const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 5 * 60e3;

// ---------- his words ----------
const VERB = '(?:annul(?:e|es|ez|er|ons)|decommand(?:e|es|ez|er)|supprim(?:e|es|ez|er)|enlev(?:e|es|ez|er)|retir(?:e|es|ez|er))';
const OBJECT = new RegExp(`^${VERB}$`);
const LEAD = "(?:finalement|en fait|non|bon|ben|bah|ok|oui|ah|euh|vas-y|allez|c'est bon|alors|donc|du coup|et|stp|svp|cortex|desolee?|pardon|merci|(?:j'ai|on a) change d'avis|(?:je|on) (?:ne )?(?:peux|peut|pourrai|pourra) (?:pas|plus)(?: y aller| venir)?|laisse tomber)";
const WILL = "(?:(?:est-ce que )?(?:tu peux|tu pourrais|tu veux bien)|peux[- ]tu|pourrais[- ]tu|je (?:veux|voudrais|prefere|souhaite)(?: que tu)?|j'aimerais(?: que tu)?|il faut|faut|on)";
const ORDER = new RegExp(`^(?:${LEAD} )*(${WILL} )?(?:me |m'|l'|le |la |les |tout )*${VERB}(?![a-z])(.*)$`);
// anywhere: a condition, words of somebody else, a wish not yet an order
const DOUBT = /["«»“”:\n]|(?<![a-z])(?:si|quand|avant|sauf|comment|combien|pourquoi|dit|dis|dire|disait|ecrit|demande\w*|peut-etre|hesite\w*|faudrait|gard\w+|remplac\w+|sans|juste|seulement|uniquement|mails?|messages?|notes?|taches?|rappels?|depenses?|fichiers?)(?![a-z])/;
const NOT = /(?<![a-z])(?:ne|n'|pas|jamais|rien|surtout|aucune?)(?![a-z])/;
const GENERIC = new Set(`rendez rdv reservation reservations resa resas booking tout toute tous toutes deux partout agenda calendrier site cela celui celle stp svp plait merci comme viens vient venir ajouter ajoute ajoutee mettre mis reserver
 reserve reservee prendre pris prise faire fait aussi bien cote cotes sur puis suite maintenant heure heures matin midi soir semaine prochain prochaine lundi mardi mercredi jeudi vendredi samedi dimanche janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre demain aujourd hui apres`.split(/\s+/));
// what he says, and what a site calls it
const KIN = [/^(?:coiff\w*|coupe|barb\w*|salon|cheveux)$/, /^(?:resto\w*|restau\w*|table|diner|dejeuner)$/, /^(?:medecin|docteur|consultation|doctolib)$/];
const kin = (a, b) => a === b || (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a))) || KIN.some((k) => k.test(a) && k.test(b));

// « de mon agenda », and nothing said of the booking itself: another verb of cancelling, or the site
const AGENDA = /(?<![a-z])(?:agendas?|calendriers?)(?![a-z])/;
const CANCELS = new RegExp(`(?<![a-z])${VERB}(?![a-z])`);
const onlyAgenda = (part) => AGENDA.test(part) && !part.split(/ (?:et puis|et|puis) /).some((x) => !AGENDA.test(x) && (CANCELS.test(x) || /(?<![a-z])(?:site|sur [a-z]+|chez [a-z]+)(?![a-z])/.test(x)));
/** -> { all, agenda (only there), names: the words that say which one, dates (« du 16 »), days, hours } or null. */
function asksCancel(text, now = new Date()) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 300 || /(?:annul|supprim|command|enlev|retir)ée?s?(?![\p{L}])/iu.test(raw)) return null; // « annulé »: told, not asked
  const s = D.plain(raw).replace(/[’`]/g, "'");
  if (DOUBT.test(s)) return null;
  const parts = s.split(/[.!;,?…]+|\s+mais\s+/).map((x) => x.trim().replace(/\s+/g, ' '));
  let found = null;
  for (const [i, part] of parts.entries()) {
    const m = ORDER.exec(part);
    if (!m) continue;
    if (parts.slice(i + 1).some((x) => NOT.test(x) && !/^(?:je |j'|on |car |parce )/.test(x))) return null; // « mais pas dans l'agenda »
    if (NOT.test(m[2]) || /\d ?(?:€|euros?)/.test(m[2]) || (s.includes('?') && !/^(?:est-ce que )?tu |^p\w+[- ]tu/.test(m[1] || ''))) return null;
    const names = D.words(m[2]).filter((w) => w.length > 2 && !GENERIC.has(w) && !/^\d/.test(w) && !OBJECT.test(w));
    const all = /(?<![a-z])(?:tout|toutes|les deux|partout)(?![a-z])/.test(part);
    const agenda = onlyAgenda(part);
    if (AGENDA.test(part) && /(?<![a-z])(?:aussi|egalement)(?![a-z])/.test(part) && agenda) return null; // « aussi »: with the site, or after it?
    found = { all, agenda, names, dates: [...part.matchAll(/(?<![a-z])(?:du|le) (\d{1,2})(?! ?(?:h|\d))/g)].map((x) => Number(x[1])), days: D.days(part, now), hours: D.hours(part).all };
    if (!agenda) return found; // « enlève-le de mon agenda, annule tout »: the second says more
  }
  return found;
}

/** « sur Planity », « chez Salon Exemple »: the part of the name that is the site of the page, else the place. */
function whereOf(b) {
  const parts = String(b.site || '').split(/\s*[·|–—]\s*/).map((x) => clean(x, 60)).filter(Boolean);
  let host = '';
  try { host = new URL(b.url).hostname.toLowerCase(); } catch { /* none */ }
  const flat = (x) => D.plain(x).replace(/[^a-z0-9]/g, '');
  const site = parts.find((x) => flat(x).length > 2 && host.replace(/[^a-z0-9]/g, '').includes(flat(x)));
  return site ? `sur ${site}` : `chez ${parts[0] || 'ce site'}`;
}

class Bookings {
  constructor({ vault, accounts, actions, direct, log }) {
    Object.assign(this, { vault, accounts, actions, direct, log });
    this.list = []; // { chat, site, what, when, url, at, state: 'made' | 'going' | 'gone', goAt, event }
    direct.booked = (chat, made, text) => this._held(chat, made, text);
  }
  _of(chat) { return this.list.filter((b) => b.chat === String(chat) && b.state !== 'gone' && Date.now() - b.at < LIVE_MS && Date.parse(b.when) > Date.now()); }
  _going(chat) { return this.list.filter((b) => b.chat === String(chat) && b.state === 'going' && Date.now() - b.goAt < GO_MS); }
  _add(a, more = {}) {
    const b = { chat: String(a.chatId), site: a.site, what: a.what, when: a.when, url: a.url || '', at: Date.now(), state: 'made', event: null, ...more };
    this.list = [...this.list, b].slice(-200);
    return b;
  }

  /** His yes to a card: a booking is remembered, a cancellation goes. */
  keep(a) {
    if (a.type === 'web_booking') { this._add(a, { ok: true }); this.actions.did(a.chatId, a); }
    if (a.type === 'web_cancel') this._go(this._match(a.chatId, a) || this._add(a), a.event);
  }
  _match(chat, a) { return this._of(chat).find((b) => near(b.when, a.when) && alike(b.site, a.site)) || null; }
  _go(b, event) { Object.assign(b, { state: 'going', goAt: Date.now(), by: null, told: false, event: event || null }); }

  // ---------- the appointment that goes with it ----------
  _mine(chat) { return [...this.direct.made.values()].filter((e) => e.chat === String(chat) && e.type === 'event' && e.what !== 'delete' && (e.which.uid || e.which.ref) && Date.now() - e.at < LIVE_MS); }
  _with(chat, b) { return this._mine(chat).filter((e) => near(e.fields.start, b.when)).pop() || null; }
  async _event(chat, b) {
    const e = this._with(chat, b);
    if (e) return { accountId: e.account, uid: e.which.uid, ref: e.which.ref || null, title: e.fields.title, start: e.fields.start, end: e.fields.end, allDay: false, place: e.fields.place || '' };
    // written before, or by hand: the only one at that minute whose name goes with it
    const words = D.words(`${b.site} ${b.what}`);
    const hits = [...this.vault.items.values()].filter((i) => i.kind === 'event' && !i.event.allDay && !i.event.recurring && near(i.event.start, b.when) && D.words(i.event.summary).some((w) => words.some((x) => kin(w, x))));
    if (hits.length !== 1) return null;
    const lib = require('./actions');
    const a = await lib.resolveAction(lib.cleanAction({ type: 'event_delete', event: hits[0].id }), { vault: this.vault, accounts: this.accounts.agendas() }).catch(() => null);
    return a && !a.blocked && !a.recurrenceId ? { accountId: a.accountId, uid: a.uid, ref: a.ref || null, ...a.current } : null;
  }

  // ---------- which one he means ----------
  // everything done here that « annule » could be about: the bookings, and the events that go with none
  _targets(chat) {
    const books = this._of(chat);
    return [...books.map((b) => ({ b, at: b.at, when: b.when, text: `${b.site} ${b.what} ${this._with(chat, b)?.title || ''}` })),
      ...this._mine(chat).filter((e) => !books.some((b) => near(b.when, e.fields.start))).map((e) => ({ e, at: e.at, when: e.fields.start, text: e.fields.title }))];
  }
  _means(chat, is) {
    const c = asksCancel(this.direct.his(chat));
    if (!c) return null;
    const hour = (iso) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    const day = (iso) => new Date(iso).toLocaleDateString('sv-SE');
    const fits = (t) => (!c.days.size || c.days.has(day(t.when))) && c.dates.every((d) => d === new Date(t.when).getDate()) && (!c.hours.length || c.hours.includes(hour(t.when))) && (!c.names.length || D.words(t.text).some((w) => c.names.some((x) => kin(x, w))));
    const all = this._targets(chat); const t = all.find(is);
    if (!t || !fits(t)) return null;
    if (c.all ? Date.now() - t.at > JUST_MS && !c.names.length : all.some((x) => x !== t && fits(x))) return null;
    return c;
  }
  // « annule » right after a line of Cortex: not its business alone when a booking goes with it (Direct.quick)
  _held(chat, made, text) { const l = this._of(chat); return l.length > 0 && (/tout/i.test(text) || made.some((e) => e.type === 'event' && l.some((b) => near(b.when, e.fields.start)))); }

  /** web_cancel, cleaned. -> { tell } (it goes) or { card, why } */
  async cancel(chat, a) {
    const b = this._match(chat, a);
    const event = await this._event(chat, b || a);
    const his = this.direct.his(chat);
    const means = b && this._means(chat, (t) => t.b === b);
    if (means?.agenda) return { tell: 'Il n\'a parlé que de son agenda : n\'annule rien sur le site. Appelle prepare_action type "event_delete" pour l\'événement.' };
    // already let go: worth the same message, or the one after his yes to the card, never a later « non, garde-le »
    const going = b && this._going(chat).includes(b) && (b.by === null || b.by === his) && !refuses(his) && !/(?<![a-z])gard/.test(D.plain(his));
    const sure = b && !a.fee && !a.details && (going || means);
    if (!sure) {
      if (b) b.state = 'made'; // the site wants something: his yes again
      return { card: { ...a, event }, why: a.fee || a.details ? 'le site pose une condition' : "l'annulation n'est pas clairement demandée dans son message" };
    }
    this._go(b, event); b.by = his;
    return { tell: `Vas-y, il l'a demandé lui-même : annule « ${clean(b.what)} » ${whereOf(b)} tout de suite, sans carte ni question. Si le site annonce des frais, un délai dépassé ou une condition, ne confirme pas : rappelle prepare_action type "web_cancel" avec fee ou details. Dès que le site a confirmé, ou si c'est impossible, appelle prepare_action type "web_done" (outcome "cancelled" ou "failed", reason) : Cortex retire alors l'événement de son agenda et le lui dit. N'écris rien à ce sujet, et n'appelle pas event_delete.` };
  }

  /** What the site answered. remove(card): the card's own door (lib/routes/actions.js). -> { line, tell } */
  async done(chat, a, remove, write) {
    const asked = this._of(chat).filter((b) => b.state === 'made' && !b.answered && b.ok && Date.now() - b.at < GO_MS && (!a.when || near(b.when, a.when)));
    if (a.outcome === 'booked' || (a.outcome === 'failed' && !this._going(chat).length && asked.length)) return this._booked(chat, a, asked, write);
    const going = this._going(chat);
    const l = a.when ? going.filter((b) => near(b.when, a.when)) : going;
    if (l.length !== 1) throw new Error(l.length ? 'Plusieurs annulations en cours : donne when.' : 'Aucune annulation en cours : appelle d\'abord prepare_action type "web_cancel", et suis sa réponse.');
    const [b] = l; const e = b.event; const where = whereOf(b);
    if (a.outcome !== 'cancelled') {
      b.state = 'made';
      const line = `Pas annulé ${where}${a.reason ? ` : ${clean(a.reason, 160).replace(/[.\s]+$/, '')}` : ''}.${e ? ' Le rendez-vous reste dans ton agenda.' : ''}`;
      this.direct.says(chat, line);
      return this._told(line);
    }
    b.state = 'gone';
    this.log({ what: 'réservation annulée (demandé par l\'utilisateur)', title: b.what, start: b.when });
    this._tidy(chat, b);
    let line = `C'est annulé ${where}.`;
    let off = null;
    if (e) {
      const mine = this._with(chat, b); // written by Cortex: « Annuler » can put it back
      try { if (mine) off = await this.direct.takeOff(mine); else await remove(this._card(chat, e)); line = `C'est annulé, ${where} et dans ton agenda.`; } catch (err) { line += ` Pas dans ton agenda : ${clean(err.message, 200)}`; }
    }
    if (off) this.direct.tookOff(chat, off, { line, back: `Remis dans ton agenda : ${clean(e.title)}. ${where[0].toUpperCase() + where.slice(1)}, ça reste annulé` });
    else this.direct.says(chat, line);
    return this._told(line);
  }
  async _booked(chat, a, l, write) {
    if (l.length !== 1) throw new Error(l.length ? 'Plusieurs réservations validées : donne when.' : 'Aucune réservation validée n\'attend de réponse : rien n\'est écrit.');
    const [b] = l;
    b.answered = true;
    let line;
    if (a.outcome === 'failed') {
      b.state = 'gone';
      line = `Pas réservé ${whereOf(b)}${a.reason ? ` : ${clean(a.reason, 160).replace(/[.\s]+$/, '')}` : ''}.`;
    } else if (await this._event(chat, b)) line = "C'est réservé, déjà dans ton agenda.";
    else {
      const place = String(b.site).split(/\s*[·|–—]\s*/).map((x) => clean(x, 60)).filter((x) => x && `sur ${x}` !== whereOf(b)).pop() || '';
      try {
        const { made } = await write({ type: 'event', title: [clean(b.what, 80), place].filter(Boolean).join(' chez '), start: b.when, ...(place ? { place } : {}) }, `${b.site} ${b.what}`);
        this.direct.adopt(chat, made);
        line = "C'est réservé, et dans ton agenda.";
      } catch (e) { line = e.dup ? "C'est réservé, déjà dans ton agenda." : `C'est réservé. Pas dans ton agenda : ${clean(e.message, 200)}`; }
    }
    this.direct.says(chat, line);
    return this._told(line);
  }
  /** The model wants to add the appointment of a booking: Cortex does it itself. -> { tell } or null: as ever. */
  async add(chat, a) {
    const b = this._of(chat).find((x) => x.ok && near(x.when, a.start));
    if (!b) return null;
    const asks = require('./direct').readRequest(this.direct.his(chat)).add;
    if (b.answered && await this._event(chat, b)) {
      if (!asks) return { tell: "C'est déjà dans son agenda, et déjà dit : n'en parle pas." };
      const line = 'Déjà dans ton agenda.';
      this.direct.says(chat, line);
      return this._told(line);
    }
    return b.answered || asks ? null : { tell: 'Cortex ajoute lui-même ce rendez-vous : appelle prepare_action type "web_done" (outcome "booked") dès que le site a confirmé.' };
  }
  _told(line) { return { line, tell: `C'est déjà dit à l'utilisateur : « ${line} ». N'ajoute rien à ce sujet.` }; }
  _card(chat, { accountId, uid, ref, ...current }) { return { type: 'event_delete', id: `web-${uid || ref}`, chatId: String(chat), accountId, uid, ref, current }; }
  // the cards of this conversation about it have nothing left to ask
  _tidy(chat, b) {
    for (const a of this.actions._of(chat)) {
      if (/^web_/.test(a.type) ? near(a.when, b.when) && alike(a.site, b.site) : b.event && ((a.uid && a.uid === b.event.uid) || (a.type === 'event' && near(a.start, b.when)))) this.actions.dismiss(a.id);
    }
  }

  /** event_delete, completed. -> { go, line }, { tell } (not now) or null: a card, as ever. */
  event(chat, a) {
    if (a.blocked || a.recurrenceId || a.current?.recurring || !a.uid) return null;
    if (this._going(chat).some((b) => b.event?.uid === a.uid)) return { tell: 'Rien à faire : Cortex retire lui-même cet événement dès que le site a confirmé (prepare_action type "web_done").' };
    const e = this._mine(chat).find((x) => x.which.uid === a.uid);
    if (!e) return null;
    const b = this._of(chat).find((x) => near(x.when, e.fields.start));
    if (!b) return this._means(chat, (t) => t.e === e) ? { go: e } : null;
    const c = this._means(chat, (t) => t.b === b);
    if (c?.agenda) return { go: e, line: `Supprimé : ${clean(e.title)}, ${D.whenOf(e.fields)}. La réservation ${whereOf(b)} tient toujours.` };
    return c ? { tell: 'Une réservation va avec cet événement : appelle prepare_action type "web_cancel" pour elle. Cortex retire l\'événement une fois le site d\'accord.' } : null;
  }

  /** The answer ends and the model never said what the site answered: '' or the line to say, once. */
  left(chat) {
    const l = this._going(chat).filter((b) => !b.told);
    if (!l.length || this.actions.list(chat).some((a) => a.type === 'site_login')) return '';
    return l.map((b) => { b.told = true; return `L'annulation n'est pas confirmée ${whereOf(b)}.${b.event ? ' Le rendez-vous reste dans ton agenda.' : ''}`; }).join(' ');
  }
}

module.exports = { Bookings, asksCancel, whereOf };
