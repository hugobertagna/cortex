// Calendrier des notes du jour (comme l'extension Calendar d'Obsidian) : la grille d'un mois, semaine du lundi au
// dimanche, en heure locale (jours construits par new Date(a, m, j, 12) : jamais d'addition de millisecondes, le
// passage à l'heure d'été ne décale rien), le libellé d'un jour (« 3 devoirs · 1 contrôle · note de 240 mots »),
// la taille du point d'une note du jour selon sa longueur, et le HTML de la grille (tout échappé).
// Sans dépendance au navigateur : partagé par la page (public/app/journal.js), le téléphone (public/m/day.js), le
// serveur (lib/journal.js) et les tests (require).
(function (root) {
  'use strict';
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // a daily note: a note named AAAA-MM-JJ (Journal/ of Cortex first, then any folder, e.g. an Obsidian vault)
  const DAILY_RE = /(?:^|\/)(\d{4}-\d{2}-\d{2})$/;
  const FIRST_YEAR = 1900;
  const LAST_YEAR = 2199;

  // « AAAA-MM », a month of a sensible year
  const isMonth = (s) => {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(s ?? ''));
    return Boolean(m) && Number(m[1]) >= FIRST_YEAR && Number(m[1]) <= LAST_YEAR;
  };
  // « AAAA-MM-JJ », a day that exists (no 30 February), of a sensible year
  const isDay = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ''));
    if (!m || !isMonth(`${m[1]}-${m[2]}`)) return false;
    return ymd(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)) === s;
  };
  const parts = (month) => [Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1];
  const monthOf = (d) => (typeof d === 'string' ? d.slice(0, 7) : ymd(d).slice(0, 7));
  const shiftMonth = (month, n) => { const [y, m] = parts(month); return monthOf(new Date(y, m + n, 1, 12)); };
  const daysIn = (month) => { const [y, m] = parts(month); return new Date(y, m + 1, 0, 12).getDate(); };
  const addDays = (day, n) => { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
  const dateOf = (day) => new Date(day + 'T12:00:00');

  // the weeks shown for a month: Monday to Sunday, from the week of the 1st to the week of the last day
  // -> [[{ date, day, out }]] (out: a day of the month before or after, drawn faded)
  function weeks(month) {
    const [y, m] = parts(month);
    const back = (new Date(y, m, 1, 12).getDay() + 6) % 7; // days before the 1st since Monday
    const out = [];
    for (let w = 0; w < 6; w++) {
      const row = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(y, m, 1 - back + w * 7 + i, 12);
        row.push({ date: ymd(d), day: d.getDate(), out: d.getMonth() !== m });
      }
      if (w && row[0].out) break; // the month is over
      out.push(row);
    }
    return out;
  }

  const monthLabel = (month) => { const [y, m] = parts(month); return new Date(y, m, 1, 12).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); };
  const dayName = (day) => dateOf(day).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const dayShort = (day) => dateOf(day).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

  // the dot of a daily note: 1 (short), 2, 3 (long), like the dots of Obsidian's calendar
  const dotSize = (words) => (!(words > 0) ? 1 : words < 100 ? 1 : words < 400 ? 2 : 3);

  // « 3 devoirs · 1 contrôle · note de 240 mots » (what the day holds; empty: nothing)
  function summary(info = {}) {
    const out = [];
    if (info.ferie) out.push(`férié (${info.ferie})`);
    if (info.vacances) out.push('vacances');
    if (info.devoirs) out.push(plural(info.devoirs, 'devoir', 'devoirs'));
    if (info.controles) out.push(plural(info.controles, 'contrôle', 'contrôles'));
    if (info.events) out.push(plural(info.events, 'événement', 'événements'));
    if (info.note) out.push(`note de ${plural(info.words || 0, 'mot', 'mots')}`);
    else if (info.activity) out.push(plural(info.activity, 'note modifiée', 'notes modifiées'));
    return out.join(' · ');
  }
  const dayLabel = (day, info) => { const s = summary(info); return dayName(day) + (s ? ' · ' + s : ' · pas de note du jour'); };

  // the grid: the names of the days, then a button per day. days: { 'AAAA-MM-JJ': info } ; focus: the day that takes
  // the Tab key (one per grid: the arrows move it). Classes: out, today, sel, has-note (+ w1…w3), has-activity,
  // has-event, off (férié), vac (vacances), with the marks of a homework (.mk.hw) and of a test (.mk.ex)
  function gridHtml({ month, days = {}, today = '', sel = '', focus = '' }) {
    const rows = weeks(month);
    const all = rows.flat();
    const focused = all.some((c) => c.date === focus) ? focus : all.some((c) => c.date === sel) ? sel : all.some((c) => c.date === today) ? today : `${month}-01`;
    let html = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'].map((d, i) => `<span class="dow" aria-hidden="true" title="${['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'][i]}">${d}</span>`).join('');
    for (const c of all) {
      const info = days[c.date] || {};
      const cls = ['out', c.out, 'today', c.date === today, 'sel', c.date === sel, 'has-note', Boolean(info.note),
        'w' + dotSize(info.words), Boolean(info.note), 'has-activity', !info.note && Boolean(info.activity),
        'has-event', Boolean(info.events), 'off', Boolean(info.ferie), 'vac', Boolean(info.vacances)];
      const names = [];
      for (let i = 0; i < cls.length; i += 2) if (cls[i + 1]) names.push(cls[i]);
      const label = dayLabel(c.date, info);
      const marks = (info.devoirs ? '<i class="mk hw"></i>' : '') + (info.controles ? '<i class="mk ex"></i>' : '');
      html += `<button type="button" class="${names.join(' ')}" data-day="${c.date}" tabindex="${c.date === focused ? 0 : -1}"`
        + `${c.date === today ? ' aria-current="date"' : ''} title="${esc(label)}" aria-label="${esc(label)}">${c.day}${marks ? `<span class="mks">${marks}</span>` : ''}</button>`;
    }
    return html;
  }

  // the arrows in the grid: ← → a day, ↑ ↓ a week, Début / Fin the start / end of the week, Page ↑ ↓ a month
  function keyMove(day, key) {
    const wd = (dateOf(day).getDay() + 6) % 7;
    switch (key) {
      case 'ArrowLeft': return addDays(day, -1);
      case 'ArrowRight': return addDays(day, 1);
      case 'ArrowUp': return addDays(day, -7);
      case 'ArrowDown': return addDays(day, 7);
      case 'Home': return addDays(day, -wd);
      case 'End': return addDays(day, 6 - wd);
      case 'PageUp': case 'PageDown': {
        const m = shiftMonth(monthOf(day), key === 'PageUp' ? -1 : 1);
        return `${m}-${pad(Math.min(Number(day.slice(8)), daysIn(m)))}`;
      }
      default: return null;
    }
  }

  const api = { DAILY_RE, ymd, isMonth, isDay, monthOf, shiftMonth, daysIn, addDays, weeks, monthLabel, dayName, dayShort, dotSize, summary, dayLabel, gridHtml, keyMove };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexCal = api;
})(typeof self !== 'undefined' ? self : this);
