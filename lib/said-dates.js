// A time said in a question (« la semaine dernière », « avant Noël », « de janvier ») -> the days it means, so that a
// search can prefer what is from then. Pure, local time.
//   when(text, now) -> null, or { from, to (YYYY-MM-DD, inclusive ; null = open), said, words: [months named], at, end }
//   next: the same month to come, when no year is said (an agenda looks ahead)
//   at / end: where it stands in the text, to look for the other words alone
'use strict';
const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const NUM = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, dix: 10, quinze: 15, vingt: 20, trente: 30 };
const M = MONTHS.join('|');
const N = '(\\d{1,2}|' + Object.keys(NUM).join('|') + ')';
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// same length as the text, so that a place in one is a place in the other
const flat = (s) => [...String(s || '')].map((c) => { const f = c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); return f.length === c.length ? f : c; }).join('').replace(/[’`]/g, "'");

// what a moment named after « avant », « après », « depuis », « pour » is: [first day, last day]
const FEASTS = [['noel', 12, 24, 25], ['(?:le )?(?:nouvel an|jour de l\'an)', 1, 1, 1], ['(?:la )?toussaint', 11, 1, 1], ['(?:la )?rentree', 9, 1, 5]];

function when(text, now = new Date()) {
  const t = flat(text);
  const day = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12);
  const mondayOf = (n) => day(-((now.getDay() + 6) % 7) + 7 * n);
  const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
  const month = (y, m) => [new Date(y, m, 1, 12), new Date(y, m + 1, 0, 12)];
  // a month without its year: the last one that began (a year ahead only when the question looks ahead)
  const lastMonth = (m, y) => month(y || (m > now.getMonth() ? now.getFullYear() - 1 : now.getFullYear()), m);
  const nextMonth = (m, y) => month(y || (m < now.getMonth() ? now.getFullYear() + 1 : now.getFullYear()), m);
  const num = (s) => NUM[s] || Number(s);
  const make = (m, a, b, words = []) => ({ from: a ? ymd(a) : null, to: b ? ymd(b) : null, said: String(text).slice(m.index, m.index + m[0].length).trim(), words, at: m.index, end: m.index + m[0].length });
  const find = (re) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${re})(?![\\p{L}\\p{N}])`, 'u').exec(t);
  let m;

  // « avant Noël », « après le 12 mars », « depuis septembre »
  const named = (s, side, past) => { // past: « avant celui du 4 juillet », one already seen
    for (const [re, mo, a, b] of FEASTS) {
      if (!new RegExp(`^(?:${re})$`).test(s)) continue;
      const y = now.getFullYear();
      const here = new Date(y, mo - 1, b, 12);
      // « avant Noël », said before it: this one; « depuis la rentrée »: the last one
      const year = side === 'depuis' || side === 'apres' ? (here <= now ? y : y - 1) : (here >= day(0) ? y : y + 1);
      return [new Date(year, mo - 1, a, 12), new Date(year, mo - 1, b, 12)];
    }
    const x = new RegExp(`^(?:le )?(?:(\\d{1,2})(?:er)? )?(${M})(?: (\\d{4}))?$`).exec(s);
    if (!x) return null;
    const mo = MONTHS.indexOf(x[2]);
    const [a, b] = side === 'avant' && !past ? nextMonth(mo, Number(x[3])) : lastMonth(mo, Number(x[3]));
    if (!x[1]) return [a, b];
    const d = new Date(a.getFullYear(), mo, Number(x[1]), 12);
    return [d, d];
  };
  if ((m = find(`(avant|apres|depuis) (celui |celle |ceux |celles )?(?:du |de |d')?((?:le |la )?(?:\\d{1,2}(?:er)? )?(?:noel|nouvel an|jour de l'an|toussaint|rentree|${M})(?: \\d{4})?)`))) {
    const p = named(m[3], m[1], Boolean(m[2]));
    if (p) {
      // « avant Noël » before Christmas is about what is left until then, and what was received for it
      if (m[1] === 'avant') return make(m, null, plus(p[0], -1));
      return make(m, m[1] === 'depuis' ? p[0] : plus(p[1], 1), null);
    }
  }
  if ((m = find('avant-hier|avant hier'))) return make(m, day(-2), day(-2));
  if ((m = find('hier(?: (?:soir|matin))?'))) return make(m, day(-1), day(-1));
  if ((m = find('aujourd\'hui|ce matin|ce soir'))) return make(m, day(0), day(0));
  if ((m = find('(?:la )?semaine (?:derniere|passee|d\'avant)'))) return make(m, mondayOf(-1), plus(mondayOf(-1), 6));
  if ((m = find('(?:de |cette |la )semaine prochaine|semaine prochaine'))) return make(m, mondayOf(1), plus(mondayOf(1), 6));
  if ((m = find('cette semaine|de la semaine'))) return make(m, new Date(Math.min(mondayOf(0), day(-6))), plus(mondayOf(0), 6)); // « de la semaine », said on a Monday: the last seven days too
  if ((m = find('ce week-?end|le week-?end prochain'))) return make(m, plus(mondayOf(0), 5), plus(mondayOf(0), 6));
  if ((m = find('(?:le )?week-?end (?:dernier|passe)'))) return make(m, plus(mondayOf(-1), 5), plus(mondayOf(-1), 6));
  if ((m = find('(?:le )?mois (?:dernier|passe)'))) return make(m, ...month(now.getFullYear(), now.getMonth() - 1));
  if ((m = find('(?:le )?mois prochain'))) return make(m, ...month(now.getFullYear(), now.getMonth() + 1));
  if ((m = find('ce mois(?:-ci)?|du mois'))) return make(m, ...month(now.getFullYear(), now.getMonth()));
  if ((m = find('(?:l\'an|l\'annee|annee) (?:dernier|derniere|passe|passee)'))) return make(m, new Date(now.getFullYear() - 1, 0, 1, 12), new Date(now.getFullYear() - 1, 11, 31, 12));
  if ((m = find('cette annee'))) return make(m, new Date(now.getFullYear(), 0, 1, 12), new Date(now.getFullYear(), 11, 31, 12));
  if ((m = find(`il y a (?:environ )?${N} (jour|semaine|mois|an)s?`))) {
    const n = num(m[1]);
    const unit = { jour: 1, semaine: 7, mois: 30, an: 365 }[m[2]];
    const slack = Math.max(1, Math.round(unit * Math.max(0.6, n * 0.25)));
    return make(m, day(-n * unit - slack), day(-n * unit + slack));
  }
  if ((m = find(`(?:ces |les |des )?${N} derniers? (jour|semaine|mois)s?`))) return make(m, day(-num(m[1]) * { jour: 1, semaine: 7, mois: 30 }[m[2]]), day(0));
  if ((m = find(`(${DAYS.slice(1).concat(DAYS[0]).join('|')}) (?:dernier|passe)`))) { const back = ((now.getDay() - DAYS.indexOf(m[1]) + 7) % 7) || 7; return make(m, day(-back), day(-back)); }
  // « de janvier », « en mars 2025 », « le 12 mars »: a month alone is asked of the past, and kept as a word too
  if ((m = find(`(?:(?:de |d'|en |du mois de |du mois d'|au mois de |au mois d'|du |le |au |mi-|fin |debut )?(?:(\\d{1,2})(?:er)? )?)(${M})(?: (\\d{4}))?`)) && !(/^ma/.test(m[0]) && (!m.index || /(?:^|\s)(?:les?|des|un|une) $/.test(t.slice(0, m.index))))) { // « mai » is also a « mais » misheard
    const mo = MONTHS.indexOf(m[2]);
    const [a, b] = lastMonth(mo, Number(m[3]));
    if (m[1]) { const d = new Date(a.getFullYear(), mo, Number(m[1]), 12); return make(m, d, d, [m[2]]); }
    const r = make(m, a, b, [m[2]]);
    if (!m[3]) { const [x, y] = month(a.getFullYear() + 1, mo); if (y >= day(0)) r.next = [ymd(x), ymd(y)]; } // an event may be in the one to come
    return r;
  }
  if ((m = find('(?:en |de |d\')?(20[0-3]\\d)'))) return make(m, new Date(Number(m[1]), 0, 1, 12), new Date(Number(m[1]), 11, 31, 12), [m[1]]);
  return null;
}

module.exports = { when };
