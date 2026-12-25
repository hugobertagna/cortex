// Tâches de Cortex : ce sont les cases à cocher des notes (« - [ ] texte 📅 2026-12-10 #devoir »).
// Ce fichier lit et écrit une ligne de tâche, et comprend une phrase tapée ou dictée (« DM de maths
// pour jeudi »). Sans dépendance au navigateur : partagé par le serveur (lib/tasks.js), les pages et
// les tests (require).
(function (root) {
  'use strict';
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const fromYmd = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
  const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

  // ---------- une ligne de note ----------
  const TASK_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/;
  const DUE_RE = /(?:📅|📆|🗓)️?\s*(\d{4}-\d{2}-\d{2})/u;
  const DONE_RE = /✅️?\s*(\d{4}-\d{2}-\d{2})/u;
  const IMPORTANT_RE = /⏫|🔺|❗/u;
  const TAG_RE = /(^|\s)#([\p{L}\d_/-]+)/gu;

  // « - [ ] Lire Candide 📅 2026-12-14 #devoir » -> { done, text, due, doneAt, tags, important }, sinon null
  function parseLine(line) {
    const m = TASK_RE.exec(String(line || ''));
    if (!m) return null;
    let rest = m[3];
    const due = (DUE_RE.exec(rest) || [])[1] || null;
    const doneAt = (DONE_RE.exec(rest) || [])[1] || null;
    const important = IMPORTANT_RE.test(rest);
    const tags = [];
    for (const t of rest.matchAll(TAG_RE)) tags.push(t[2].toLowerCase());
    rest = rest.replace(new RegExp(DUE_RE.source, 'gu'), ' ').replace(new RegExp(DONE_RE.source, 'gu'), ' ').replace(new RegExp(IMPORTANT_RE.source, 'gu'), ' ').replace(TAG_RE, ' ');
    const text = rest.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/\s+/g, ' ').trim();
    return { done: m[2] !== ' ', text, due, doneAt, tags, important, indent: m[1].length };
  }

  const oneLine = (s, max = 300) => String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/^\s*(?:[-*+]\s+)?(?:\[[ xX]\]\s+)?/, '').replace(/\s+/g, ' ').trim().slice(0, max);

  // une tâche -> sa ligne Markdown
  function formatLine({ text, due = null, important = false, tags = [], done = false, doneAt = null }) {
    const parts = [`- [${done ? 'x' : ' '}] ${oneLine(text)}`];
    if (important) parts.push('⏫');
    if (due) parts.push(`📅 ${due}`);
    if (done && doneAt) parts.push(`✅ ${doneAt}`);
    for (const t of tags) parts.push('#' + t);
    return parts.join(' ');
  }

  const tidy = (line) => line.replace(/(\S)[ \t]{2,}/g, '$1 ').replace(/\s+$/, ''); // l'indentation reste
  // cocher (avec la date du jour) ou décocher une ligne
  function setDone(line, done, today) {
    const m = TASK_RE.exec(line);
    if (!m) return line;
    let out = line.replace(/\[([ xX])\]/, done ? '[x]' : '[ ]').replace(new RegExp('\\s*' + DONE_RE.source, 'gu'), '');
    if (done && today) out += ` ✅ ${today}`;
    return tidy(out);
  }
  // changer, poser ou enlever (due = null) l'échéance d'une ligne
  function setDue(line, due) {
    if (!TASK_RE.test(line)) return line;
    if (DUE_RE.test(line)) return tidy(due ? line.replace(DUE_RE, `📅 ${due}`) : line.replace(new RegExp('\\s*' + DUE_RE.source, 'u'), ''));
    if (!due) return line;
    const done = DONE_RE.exec(line); // la date reste avant « ✅ fait le »
    return tidy(done ? line.slice(0, done.index) + `📅 ${due} ` + line.slice(done.index) : `${line.replace(/\s+$/, '')} 📅 ${due}`);
  }

  // ---------- les matières (devoirs) ----------
  // [nom affiché, formes reconnues (sans accent), ambiguë = seulement près d'un mot d'école]
  const SUBJECTS = [
    ['Maths', 'maths?|mathematiques'], ['Français', 'francais'], ['Histoire-Géo', 'histoire[- ]geo(?:graphie)?|hist[- ]geo|hg', 'histoire|geo(?:graphie)?'],
    ['Anglais', 'anglais'], ['Espagnol', 'espagnol'], ['Allemand', 'allemand'], ['Italien', 'italien'],
    ['Physique-Chimie', 'physique[- ]chimie|physique|chimie', 'pc'], ['SVT', 'svt'], ['SES', '', 'ses'], ['NSI', 'nsi'], ['SNT', 'snt'],
    ['Philosophie', 'philo(?:sophie)?'], ['EPS', 'eps'], ['Technologie', 'techno(?:logie)?'], ['Latin', '', 'latin'], ['Grec', '', 'grec'],
    ['EMC', 'emc'], ['HGGSP', 'hggsp'], ['HLP', 'hlp'], ['Enseignement scientifique', 'enseignement scientifique'],
    ['Arts plastiques', 'arts? plastiques?'], ['Musique', '', 'musique'], ['Économie', '', 'economie|eco'], ['Droit', '', 'droit'],
  ];
  const SCHOOL = /(?<![\p{L}\d])(devoirs?|dm|ds|dst|controle|interro(?:gation)?|eval(?:uation)?|exos?|exercices?|revis(?:er|ions?)|lecon|cours|chapitres?|bac|brevet|expose|oral|dissert(?:ation)?|redaction|tp|td|fiche)(?![\p{L}\d])/u;
  const word = (src) => new RegExp(`(?<![\\p{L}\\d])(?:${src})(?![\\p{L}\\d])`, 'u');

  // la matière dont parle une phrase, parmi les matières connues et celles déjà utilisées (extra)
  function findSubject(text, extra = []) {
    const p = plain(text);
    const school = SCHOOL.test(p);
    const prefix = /^([^:]{2,30})\s*:\s*\S/.exec(String(text || ''));
    for (const name of extra) { // les matières de l'utilisateur d'abord : « Spé maths », « Option théâtre »…
      const n = plain(name);
      if (!n) continue;
      if (prefix && plain(prefix[1]).trim() === n) return { subject: name, prefix: prefix[0].length - 1 };
      if (n.length > 3 && word(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(p)) return { subject: name };
    }
    for (const [name, sure, unsure] of SUBJECTS) {
      const all = [sure, unsure].filter(Boolean).join('|');
      if (prefix && new RegExp(`^(?:${all}|${plain(name)})$`, 'u').test(plain(prefix[1]).trim())) return { subject: name, prefix: prefix[0].length - 1 };
      if (sure && word(sure).test(p)) return { subject: name };
      if (unsure && school && word(unsure).test(p)) return { subject: name };
    }
    return null;
  }

  // ---------- une phrase -> une tâche ----------
  const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const MONTHS = ['janv(?:ier|\\.)?', 'f[eé]vr(?:ier|\\.)?', 'mars', 'avr(?:il|\\.)?', 'mai', 'juin', 'juil(?:let|\\.)?', 'ao[uû]t', 'sept(?:embre|\\.)?', 'oct(?:obre|\\.)?', 'nov(?:embre|\\.)?', 'd[eé]c(?:embre|\\.)?'];
  const NUM = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, quinze: 15 };
  const B = '(?<![\\p{L}\\d])'; const E = '(?![\\p{L}\\d])';
  const LEAD = "(?:(?:pour|avant|d['’]ici|jusqu['’][aà]|[aà] rendre|[aà] faire)\\s+)?";
  const PART = '(?:\\s+(matin|midi|apr[eè]s-midi|soir))?';
  const PART_TEXT = { matin: 'le matin', midi: 'à midi', 'apres-midi': "l'après-midi", soir: 'le soir' };
  const DAY_NAMES = `(?:${DAYS.join('|')})`;
  const nextWeekday = (now, wd) => addDays(now, ((wd - now.getDay() + 6) % 7) + 1); // toujours après aujourd'hui
  const inFuture = (now, month, day, year) => {
    let d = new Date(year || now.getFullYear(), month, day);
    if (!year && d < addDays(now, 0)) d = new Date(now.getFullYear() + 1, month, day);
    return d.getMonth() === month && d.getDate() === day ? d : null; // pas de 31 février
  };
  const re = (src) => new RegExp(src, 'iu');
  // dans l'ordre : la date la plus précise d'abord
  const WHEN = [
    [re(`${B}${LEAD}(?:le\\s+)?(\\d{4})-(\\d{2})-(\\d{2})${E}`), (m, now) => ({ date: inFuture(now, m[2] - 1, +m[3], +m[1]) })],
    [re(`${B}${LEAD}(?:le\\s+)?(?:${DAY_NAMES}\\s+)?(\\d{1,2})/(\\d{1,2})/(\\d{2}|\\d{4})${E}`), (m, now) => ({ date: inFuture(now, m[2] - 1, +m[1], m[3].length === 2 ? 2000 + +m[3] : +m[3]) })],
    // « 12/12 » seul peut être une fraction ou des numéros d'exercices : il faut « le », « pour », « avant »… ou le jour
    [re(`${B}(?:(?:pour|avant|d['’]ici|jusqu['’]au)\\s+(?:le\\s+)?|le\\s+|${DAY_NAMES}\\s+)(?:${DAY_NAMES}\\s+)?(\\d{1,2})/(\\d{1,2})${E}(?!/)`), (m, now) => ({ date: inFuture(now, m[2] - 1, +m[1], 0) })],
    [re(`${B}${LEAD}(?:le\\s+)?(?:${DAY_NAMES}\\s+)?(\\d{1,2})(?:er)?\\s+(${MONTHS.join('|')})(?:\\s+(\\d{4}))?${E}`), (m, now) => ({ date: inFuture(now, MONTHS.findIndex((x) => re(`^(?:${x})$`).test(m[2])), +m[1], +m[3] || 0) })],
    [re(`${B}${LEAD}apr[eè]s[- ]demain${PART}${E}`), (m, now) => ({ date: addDays(now, 2), part: m[1] })],
    [re(`${B}${LEAD}demain${PART}${E}`), (m, now) => ({ date: addDays(now, 1), part: m[1] })],
    [re(`${B}${LEAD}aujourd['’]hui${E}`), (m, now) => ({ date: addDays(now, 0) })],
    [re(`${B}ce (?:soir|midi|matin)${E}|${B}cet apr[eè]s-midi${E}|${B}cette nuit${E}`), (m, now) => ({ date: addDays(now, 0), keep: true })],
    [re(`${B}${LEAD}dans\\s+(\\d+|${Object.keys(NUM).join('|')})\\s+(jours?|semaines?|mois)${E}`), (m, now) => {
      const n = NUM[m[1].toLowerCase()] || +m[1];
      return { date: /^mois/i.test(m[2]) ? new Date(now.getFullYear(), now.getMonth() + n, now.getDate()) : addDays(now, n * (/^sem/i.test(m[2]) ? 7 : 1)) };
    }],
    [re(`${B}${LEAD}(?:la\\s+)?semaine prochaine${E}`), (m, now) => ({ date: nextWeekday(now, 1) })],
    [re(`${B}${LEAD}(?:(?:ce|le)\\s+)?week-?end${E}`), (m, now) => ({ date: now.getDay() === 6 || now.getDay() === 0 ? addDays(now, 0) : nextWeekday(now, 6) })],
    [re(`${B}${LEAD}(?:la\\s+)?fin de (?:la\\s+)?semaine${E}`), (m, now) => ({ date: now.getDay() === 5 ? addDays(now, 0) : nextWeekday(now, 5) })],
    [re(`${B}${LEAD}(?:la\\s+)?fin du mois${E}`), (m, now) => ({ date: new Date(now.getFullYear(), now.getMonth() + 1, 0) })],
    // « samedi 19 » : the 19th, this month or the next, when it is a Saturday; otherwise not a date (« samedi 3 exercices »).
    // The number must end the date: then the end, a punctuation, an hour or a linking word (never « 4 exercices »)
    [re(`${B}${LEAD}(?:le\\s+)?(${DAYS.join('|')})\\s+(\\d{1,2})(?:er)?${PART}${E}(?!\\s*(?:h(?!\\p{L})|heures?\\b|/|€|%)|:\\d)(?=\\s*(?:$|[,.;:!?)–-]|(?:[aà]|vers|d[eè]s|pour|de|entre|contre|chez|avec|au|aux)(?!\\p{L})|\\d))`), (m, now) => {
      const wd = DAYS.indexOf(m[1].toLowerCase());
      for (let k = 0; k < 2; k++) {
        const d = new Date(now.getFullYear(), now.getMonth() + k, +m[2]);
        if (d.getDate() === +m[2] && d >= addDays(now, 0) && d.getDay() === wd) return { date: d, part: m[3] };
      }
      return null;
    }],
    [re(`${B}${LEAD}(?:ce\\s+|le\\s+)?(${DAYS.join('|')})(\\s+prochain|\\s+en huit)?${PART}${E}`), (m, now) => ({ date: addDays(nextWeekday(now, DAYS.indexOf(m[1].toLowerCase())), /huit/i.test(m[2] || '') ? 7 : 0), part: m[3] })],
    [re(`${B}(?:pour|avant|d['’]ici|jusqu['’]au)\\s+le\\s+(\\d{1,2})(?:er)?${E}(?!\\s*(?:h|heures?|:|€|%|e\\b|[eè]me))`), (m, now) => {
      const d = +m[1];
      let date = new Date(now.getFullYear(), now.getMonth(), d);
      if (date < addDays(now, 0)) date = new Date(now.getFullYear(), now.getMonth() + 1, d);
      return { date: date.getDate() === d ? date : null };
    }],
  ];

  // ---------- une heure : « 15h30 », « 9h », « 14:00 », « de 14h à 16h » ----------
  const HOUR = '(?:(\\d{1,2})\\s*h(?:eures?)?\\s*(\\d{2})?|(\\d{1,2}):(\\d{2}))';
  const hm = (h, m) => { h = +h; m = +(m || 0); return h < 24 && m < 60 ? `${pad(h)}:${pad(m)}` : null; };
  const hourAt = (m, i) => hm(m[i] ?? m[i + 2], m[i + 1] ?? m[i + 3]);
  const TIMES = [
    [re(`${B}(?:de\\s+|entre\\s+)?${HOUR}\\s*(?:-|–|[aà]|et|jusqu['’][aà])\\s*${HOUR}${E}`), (m) => ({ start: hourAt(m, 1), end: hourAt(m, 5) })],
    [re(`${B}(?:de|entre)\\s+(\\d{1,2})\\s*(?:-|–|[aà]|et)\\s*${HOUR}${E}`), (m) => ({ start: hm(m[1]), end: hourAt(m, 2) })], // « de 14 à 15h »
    [re(`${B}(?:[aà]|vers|d[eè]s|pour)\\s+${HOUR}${E}`), (m) => ({ start: hourAt(m, 1), loose: /^pour/i.test(m[0]) })],
    [re(`${B}${HOUR}${E}`), (m) => ({ start: hourAt(m, 1), bare: true })], // seulement juste après la date : « 3h de révision » est une durée
    [re(`${B}[aà]\\s+midi${E}`), () => ({ start: '12:00' })], // après l'heure écrite : « jeudi midi 12h30 »
  ];
  // l'heure d'un rendez-vous dans le texte (la date déjà retirée, à la place [at, to]) -> { index, length, start, end }
  // free : le jour est donné d'avance (touché dans le calendrier), « Coiffeur 15h30 » est une heure
  function findTime(text, at, to, free = false) {
    for (const [rx, read] of TIMES) {
      const g = new RegExp(rx.source, 'giu');
      for (let m; (m = g.exec(text));) {
        const r = read(m);
        if (!r.start || (r.end === null)) continue;
        if (r.bare && !(free && at === null) && (at === null || m.index < to || !/^\s*$/.test(text.slice(to, m.index)))) continue; // « samedi 15h30 », not « réviser 3h demain »
        // « demain 2h », « lundi 3h de révision », « pour 2h », « lundi 1h30 de piano », « pour 2h30 » : a length, not an hour
        // (with its minutes and nothing around, « samedi 2h30 » stays an hour: a flight, a night train)
        const after = /^\s*d(?:e\s|['’])/i.test(text.slice(m.index + m[0].length));
        if ((r.bare || r.loose) && m[3] === undefined && (m[2] ? +m[1] < 7 && (r.loose || after) : +m[1] < 7 || after)) continue;
        // « entre 1 et 2h », « 1h-2h », « 2 à 3h » : night hours in a range (or the end of one) are a length too
        if ((r.end || /\d\s*h?\s*$/.test(text.slice(0, m.index))) && /^0[0-6]:00$/.test(r.start)) continue;
        // « réviser 2h demain à 14h », « contrôle de 2h demain à 10h » : the range would run across the date taken out;
        // a length, then the hour (« rdv de 14h demain à 16h » is a range)
        if (r.end && at !== null && m.index < at && m.index + m[0].trimEnd().length > at && !(/^(?:de|entre)\s/i.test(m[0]) && r.start >= '07:00')) continue;
        if (r.end && r.end <= r.start) r.end = undefined; // « de 22h à 2h » : the start is right, the end falls the next day
        return { index: m.index, length: m[0].length, start: r.start, end: r.end || null };
      }
    }
    return null;
  }
  const clean = (text) => text.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/^[\s,;:.-]+|[\s,;:-]+$/g, '').replace(/\s+(?:pour|avant|le|ce|d['’]ici|[aà]|de)$/i, '').trim();
  const upper = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

  // the day a sentence names, taken out of it: { text, due, at, to, said (the words put in its place), from, length }
  function findWhen(text, now) {
    for (const [rx, read] of WHEN) {
      const m = rx.exec(text);
      if (!m) continue;
      const r = read(m, now);
      if (!r || !r.date) continue;
      const w = { text, due: ymd(r.date), at: m.index, to: m.index + m[0].length, said: null, from: m.index, length: m[0].length };
      if (!r.keep) {
        const part = r.part ? PART_TEXT[plain(r.part)] : '';
        w.said = part ? ` ${part} ` : ' ';
        w.text = text.slice(0, m.index) + w.said + text.slice(m.index + m[0].length);
        w.to = w.at + w.said.length;
      }
      return w;
    }
    return null;
  }
  // « le 15 à 14h », « 12/12 à 20h », « samedi 20 à 15h » (not a Saturday): a day Cortex could not read is not
  // guessed (the sentence stays a task)
  function findHour(text, due, at, to, free) {
    const dayLeft = (!due && /(?<![\p{L}\d])\d{1,2}\/\d{1,2}(?![\p{L}\d])/u.test(text)) || /(?<![\p{L}\d])le\s+\d{1,2}(?:er)?(?![\p{L}\d])/iu.test(text)
      || (to !== null && /^\s*\d{1,2}(?:er)?(?![\p{L}\d]|\s*(?:h(?!\p{L})|heures?(?![\p{L}\d]))|:\d)/iu.test(text.slice(to)));
    return dayLeft ? null : findTime(text, at, to, free);
  }
  /**
   * Where parseQuick reads what it understands, in the sentence as typed: [{ from, to, what }], what: 'date', 'time',
   * 'subject' or 'important' (the box « Ajouter » highlights it, public/add-parse.js).
   */
  function marks(input, now = new Date(), { subjects = [], day = null } = {}) {
    const typed = String(input || '');
    const text = typed.replace(/[\r\n\t]/g, ' '); // same length: a place here is a place in what was typed
    const out = [];
    const add = (from, to, what) => { // without the spaces around
      while (from < to && /\s/.test(typed[from])) from++;
      while (to > from && /\s/.test(typed[to - 1])) to--;
      if (to > from) out.push({ from, to, what });
    };
    const bang = /!{2,}\s*$/.exec(text) || /(?<=^|\s)(?:urgent|important)\s*[:!]?\s*$/i.exec(text) || /^\s*(?:urgent|important)\s*[:!-]/i.exec(text);
    if (bang) add(bang.index, bang.index + bang[0].length, 'important');
    const w = findWhen(text, now);
    if (w) add(w.from, w.from + w.length, 'date');
    const left = w ? w.text : text;
    const time = findHour(left, w && w.due, w ? w.at : null, w ? w.to : null, Boolean(day));
    if (time) {
      const back = (i) => (!w || i <= w.at ? i : i < w.to ? w.from + w.length : i + w.length - (w.to - w.at));
      add(back(time.index), back(time.index + time.length), 'time');
    }
    const found = findSubject(oneLine(text, 400), subjects);
    const flat = plain(text);
    if (found && flat.length === text.length) { // an accent typed as two signs would shift the places
      const [, sure, unsure] = SUBJECTS.find((s) => s[0] === found.subject) || [];
      const names = [plain(found.subject).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), sure, unsure].filter(Boolean).join('|');
      const m = word(names).exec(flat);
      if (m) add(m.index, m.index + m[0].length, 'subject');
    }
    return out.sort((a, b) => a.from - b.from).filter((m, i, all) => !i || m.from >= all[i - 1].to);
  }

  /**
   * « Rendre le DM de maths pour jeudi !! » -> { text: 'Rendre le DM de maths', due: '2026-12-10',
   * kind: 'devoir', subject: 'Maths', important: true, event: null }. La date quitte le texte ; le reste est gardé tel quel.
   * Avec une heure, `event` propose un rendez-vous : « Match à Voiron samedi 15h30 » -> event { title: 'Match à Voiron',
   * date: '2026-12-12', start: '15:30', end: null } (le texte de la tâche, lui, garde l'heure).
   * opts.subjects : matières déjà utilisées par l'utilisateur. opts.day : le jour du rendez-vous si la phrase n'en dit pas.
   */
  function parseQuick(input, now = new Date(), { subjects = [], day = null } = {}) {
    let text = oneLine(input, 400);
    let important = false;
    if (/!{2,}\s*$/.test(text) || /(?:^|\s)(?:urgent|important)\s*[:!]?\s*$/i.test(text)) important = true;
    text = text.replace(/\s*!{2,}\s*$/, '');
    if (/^(?:urgent|important)\s*[:!-]\s*/i.test(text)) { important = true; text = text.replace(/^(?:urgent|important)\s*[:!-]\s*/i, ''); }
    let due = null;
    let at = null; let to = null; let said = null; // where the date was, and the words put in its place
    const w = findWhen(text, now);
    if (w) ({ text, due, at, to, said } = w);
    let event = null;
    const time = findHour(text, due, at, to, Boolean(day));
    if (time) {
      let title = text.slice(0, time.index) + ' ' + text.slice(time.index + time.length);
      if (said && said.trim()) title = title.replace(said.trim(), ' '); // « demain soir 20h » : the hour says it all
      let date = due || day;
      if (!date) { // no day: today if the hour is still to come, else tomorrow
        const [h, mi] = time.start.split(':').map(Number);
        date = ymd(now.getHours() * 60 + now.getMinutes() < h * 60 + mi ? now : addDays(now, 1));
      }
      event = { title: upper(clean(title)), date, start: time.start, end: time.end };
      if (!event.title) event = null;
    }
    text = text.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/^[\s,;:.-]+|[\s,;:-]+$/g, '').replace(/\s+(?:pour|avant|le|ce|d['’]ici)$/i, '').trim();
    let kind = 'task'; let subject = null;
    const lead = /^(?:devoirs?|[aà] faire)\s*(?:de\s+|d['’]|en\s+)?[:-]?\s*/i;
    if (/^devoirs?(?![\p{L}\d])/iu.test(text)) kind = 'devoir';
    const found = findSubject(text, subjects);
    if (found) {
      kind = 'devoir'; subject = found.subject;
      if (found.prefix) text = text.slice(found.prefix).trim(); // « Maths : exercices 4 à 7 » -> « exercices 4 à 7 »
    }
    if (kind === 'devoir' && /^devoirs?\s*:/i.test(text)) text = text.replace(lead, '');
    if (text) text = text[0].toUpperCase() + text.slice(1);
    return { text, due, kind, subject, important, event };
  }

  // « jeu. 10 déc. », « Aujourd'hui », « Demain », « Hier » ; { late } pour une date passée
  function dueLabel(due, now = new Date()) {
    if (!due) return '';
    const d = fromYmd(due);
    const diff = Math.round((d - addDays(now, 0)) / 864e5);
    if (diff === 0) return "Aujourd'hui";
    if (diff === 1) return 'Demain';
    if (diff === -1) return 'Hier';
    const opts = { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) };
    return d.toLocaleDateString('fr-FR', opts);
  }

  // ---------- cocher, à l'écran ----------
  /**
   * Cochée puis décochée avant la première réponse : la ligne de la note a déjà changé, et le second geste, envoyé avec
   * l'ancienne, serait refusé (409). Les gestes d'une même tâche partent donc l'un après l'autre, avec la ligne à jour.
   * send({ note, line, raw, done }) -> { raw }. ticker(t, done, rows : les tâches à l'écran, la même peut y être deux fois)
   * -> { error, last : aucun geste ne suit }
   */
  function ticker(send) {
    const going = new Map();
    return async function tick(t, done, rows = []) {
      const { note, line } = t;
      const key = `${note}#${line}`;
      const g = going.get(key) || { turn: Promise.resolve(), tasks: new Set(), left: 0 };
      going.set(key, g);
      g.left++;
      for (const x of [t, ...rows]) if (x.note === note && x.line === line) g.tasks.add(x);
      const mine = g.turn.then(async () => {
        const { raw } = t;
        const r = await send({ note, line, raw, done });
        if (r?.raw) for (const x of g.tasks) if (x.raw === raw) x.raw = r.raw;
      }).then(() => null, (e) => e);
      g.turn = mine;
      const error = await mine;
      const last = --g.left === 0;
      if (last) going.delete(key);
      return { error, last };
    };
  }

  const api = { ticker, parseLine, formatLine, setDone, setDue, parseQuick, findWhen, marks, findSubject, dueLabel, oneLine, ymd, addDays, fromYmd, plain, SUBJECTS: SUBJECTS.map((s) => s[0]) };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexTasks = api;
})(typeof self !== 'undefined' ? self : this);
