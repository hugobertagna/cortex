// Temps de l'accueil : où tombe un événement dans le ruban de la journée et dans la frise, et où en est l'anneau
// « fait aujourd'hui ». Heures locales comptées depuis le minuit du jour (jour de 23 ou 25 h corrigé : jamais
// d'addition de millisecondes), tout coupé à [0, 24]. Sans dépendance au navigateur : partagé par la page
// (public/dashboard.js) et les tests (require).
(function (root) {
  'use strict';
  const DEFAULT_FROM = 8;
  const DEFAULT_TO = 21;
  const round2 = (x) => Math.round(x * 100) / 100;
  const midnight = (ymd) => {
    const [a, m, j] = String(ymd).split('-').map(Number);
    return new Date(a, m - 1, j);
  };
  // hours (decimal) of an ISO instant in local time since the midnight of ymd (can be < 0 or > 24)
  const hoursOf = (iso, ymd) => {
    const mid = midnight(ymd);
    const t = new Date(iso);
    return (t - mid) / 36e5 + (mid.getTimezoneOffset() - t.getTimezoneOffset()) / 60;
  };
  // the timed events that touch ymd, by start, cut to the day; no end = one hour
  const timed = (events, ymd) => {
    const out = [];
    for (const ev of events || []) {
      if (!ev || ev.allDay || !ev.start) continue;
      const s = hoursOf(ev.start, ymd);
      let e = ev.end ? hoursOf(ev.end, ymd) : s + 1;
      if (!(e > s)) e = s + 1;
      if (e <= 0 || s >= 24) continue;
      out.push({ ev, start: Math.max(0, s), end: Math.min(24, e) });
    }
    return out.sort((x, y) => x.start - y.start);
  };
  const dayRange = (items) => {
    let from = DEFAULT_FROM;
    let to = DEFAULT_TO;
    for (const i of items || []) {
      from = Math.min(from, Math.floor(i.start));
      to = Math.max(to, Math.ceil(i.end));
    }
    return { from, to };
  };
  const ribbon = (items, range) => {
    const span = range.to - range.from;
    return items.map((i) => {
      const s = Math.max(i.start, range.from);
      const e = Math.min(i.end, range.to);
      return { ev: i.ev, left: round2(((s - range.from) / span) * 100), width: round2((Math.max(0, e - s) / span) * 100) };
    });
  };
  // overlapping events share the width: a group is a run of overlaps, each takes the first free column
  const frieze = (items, range) => {
    const span = range.to - range.from;
    const out = [];
    let group = [];
    let groupEnd = -Infinity;
    const flush = () => {
      const cols = Math.max(1, ...group.map((g) => g.col + 1));
      for (const g of group) g.cols = cols;
      group = [];
    };
    for (const i of items) {
      if (i.start >= groupEnd) { flush(); groupEnd = -Infinity; }
      const ends = [];
      for (const g of group) ends[g.col] = Math.max(ends[g.col] ?? -Infinity, g.end);
      let col = 0;
      while (col < ends.length && ends[col] > i.start) col++;
      const s = Math.max(i.start, range.from);
      const e = Math.min(i.end, range.to);
      const o = { ev: i.ev, top: round2(((s - range.from) / span) * 100), height: round2((Math.max(0, e - s) / span) * 100), col, cols: 1, end: i.end };
      group.push(o);
      out.push(o);
      groupEnd = Math.max(groupEnd, i.end);
    }
    flush();
    return out.map(({ end, ...rest }) => rest); // eslint-disable-line no-unused-vars
  };
  const ticks = (range) => {
    const out = [];
    for (let h = range.from + (range.from % 2); h < range.to; h += 2) out.push(h);
    return out;
  };
  const phase = (item, nowHours) => (item.end <= nowHours ? 'past' : item.start <= nowHours ? 'cur' : '');
  // done today / (done today + still due today or late)
  const ring = (tasks, td) => {
    let done = 0;
    let open = 0;
    for (const t of tasks || []) {
      if (t.done) { if (t.doneAt === td) done++; } else if (t.due && t.due <= td) open++;
    }
    return { done, total: done + open };
  };
  const topLayout = ({ exams, cards }) => (exams && cards ? 'xc' : exams ? 'x' : cards ? 'c' : 'none');

  const api = { hoursOf, timed, dayRange, ribbon, frieze, ticks, phase, ring, topLayout };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CortexDashTime = api;
})(typeof self !== 'undefined' ? self : this);
