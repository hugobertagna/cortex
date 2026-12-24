// Les jours de l'agenda déjà lus (événements et jours fériés), gardés par la page : « Les jours suivants » de l'accueil
// les montre sans attendre. Lus par paquets de deux semaines (du lundi au dimanche), d'avance, par
// GET /api/dashboard?only=days. Un geste ne fait que changer ce qu'on veut voir (want) : jamais plus de deux demandes en
// même temps, et une demande pas encore partie que plus personne ne veut ne part pas.
// Sans dépendance au navigateur : partagé par la page (public/dashboard.js) et les tests (require).
//
//   CortexDays.create({ read(from, count), changed(from, to), now }) →
//     want(from, to) : lit ce qui manque ou a vieilli, le milieu d'abord ; day(jour) → { known, failed, events, holiday } ;
//     put(from, count, { events, holidays }) : ce qu'une autre lecture a rapporté ; hold(from, count) → fin() : elle est en
//     route, ne pas demander ces jours une seconde fois ; old() : tout est à relire (ce qui est lu reste montré) ;
//     find(id), all() : les événements lus.
(function (root) {
  'use strict';
  const SPAN = 14; // days of a block
  const MOST = 3; // blocks read at once: 42 days, what the route gives at most
  const FLIGHTS = 2;
  const AGAIN_MS = 5000; // a block that failed is not asked again before
  const DAY_MS = 864e5;
  const MONDAY = 4; // 5 January 1970, in days since the 1st: the blocks begin on a Monday
  const pad = (n) => String(n).padStart(2, '0');
  const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  // days counted in UTC: a change of hour moves nothing
  const number = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY_MS; };
  const name = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);
  const blockOf = (ymd) => Math.floor((number(ymd) - MONDAY) / SPAN);
  const startOf = (block) => name(block * SPAN + MONDAY);
  // the first and the last local day of an event; one that ends at midnight is not on the day after
  function cover(e) {
    const start = new Date(e.start);
    const end = e.end ? new Date(e.end) : start;
    return [local(start), local(end > start ? new Date(end - 1) : start)];
  }

  function create({ read, changed = () => {}, now = () => Date.now() }) {
    const days = new Map(); // day -> { events, holiday }
    const blocks = new Map(); // block -> the age it was read at
    const failed = new Map(); // block -> when
    const held = new Map(); // block -> how many readings under way
    let age = 0;
    let flights = 0;
    let wish = [];

    const lacks = (b) => !held.has(b) && blocks.get(b) !== age && !(now() - failed.get(b) < AGAIN_MS);
    function hold(from, count) {
      const list = [];
      for (let b = blockOf(from); b <= blockOf(name(number(from) + count - 1)); b++) list.push(b);
      for (const b of list) held.set(b, (held.get(b) || 0) + 1);
      let over = false;
      return () => {
        if (over) return;
        over = true;
        for (const b of list) if (held.get(b) > 1) held.set(b, held.get(b) - 1); else held.delete(b);
        pump();
      };
    }
    function put(from, count, data, at = age) {
      const first = number(from);
      const taken = new Set();
      for (let b = blockOf(from); (b + 1) * SPAN + MONDAY <= first + count; b++) {
        if (b * SPAN + MONDAY < first || blocks.get(b) > at) continue; // cut, or read since
        blocks.set(b, at);
        failed.delete(b);
        for (let i = 0; i < SPAN; i++) { const day = name(b * SPAN + MONDAY + i); taken.add(day); days.set(day, { events: [], holiday: '' }); }
      }
      for (const e of data.events || []) {
        const [a, z] = cover(e);
        for (let n = Math.max(number(a), first); n <= Math.min(number(z), first + count - 1); n++) if (taken.has(name(n))) days.get(name(n)).events.push(e);
      }
      for (const h of data.holidays || []) if (taken.has(h.date)) days.get(h.date).holiday = h.name;
    }
    async function ask(lo, hi) {
      const from = startOf(lo);
      const count = (hi - lo + 1) * SPAN;
      const at = age;
      const done = hold(from, count);
      flights++;
      try { put(from, count, await read(from, count), at); } catch { for (let b = lo; b <= hi; b++) failed.set(b, now()); }
      flights--;
      changed(from, name(number(from) + count - 1));
      done();
    }
    function pump() {
      while (flights < FLIGHTS) {
        const b = wish.find(lacks);
        if (b === undefined) return;
        let lo = b; let hi = b;
        const more = (x) => hi - lo + 1 < MOST && wish.includes(x) && lacks(x);
        while (more(hi + 1)) hi++;
        while (more(lo - 1)) lo--;
        ask(lo, hi);
      }
    }
    return {
      want(from, to) {
        const a = blockOf(from); const z = blockOf(to);
        wish = Array.from({ length: z - a + 1 }, (_, i) => a + i).sort((x, y) => Math.abs(x - (a + z) / 2) - Math.abs(y - (a + z) / 2));
        pump();
      },
      day: (ymd) => ({ known: days.has(ymd), failed: failed.has(blockOf(ymd)), events: days.get(ymd)?.events || [], holiday: days.get(ymd)?.holiday || '' }),
      put, hold,
      old() { age++; failed.clear(); },
      all: () => [...new Set([...days.values()].flatMap((d) => d.events))],
      // moved to another day, it may still be in a block not read again since: the latest reading is right
      find(id) {
        let found = null; let best = -1;
        for (const [day, d] of days) {
          const at = blocks.get(blockOf(day));
          const e = at > best && d.events.find((x) => x.id === id);
          if (e) { found = e; best = at; }
        }
        return found;
      },
    };
  }

  const api = { create, blockOf, startOf, cover, SPAN, MOST };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexDays = api;
})(typeof self !== 'undefined' ? self : this);
