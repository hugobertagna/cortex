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
    [re(`${B}${LEAD}(?:ce\\s+|le\\s+)?(${DAYS.join('|')})(\\s+prochain|\\s+en huit)?${PART}${E}`), (m, now) => ({ date: addDays(nextWeekday(now, DAYS.indexOf(m[1].toLowerCase())), /huit/i.test(m[2] || '') ? 7 : 0), part: m[3] })],
    [re(`${B}(?:pour|avant|d['’]ici|jusqu['’]au)\\s+le\\s+(\\d{1,2})(?:er)?${E}(?!\\s*(?:h|heures?|:|€|%|e\\b|[eè]me))`), (m, now) => {
      const d = +m[1];
      let date = new Date(now.getFullYear(), now.getMonth(), d);
      if (date < addDays(now, 0)) date = new Date(now.getFullYear(), now.getMonth() + 1, d);
      return { date: date.getDate() === d ? date : null };
    }],
  ];

  /**
   * « Rendre le DM de maths pour jeudi !! » -> { text: 'Rendre le DM de maths', due: '2026-12-10',
   * kind: 'devoir', subject: 'Maths', important: true }. La date quitte le texte ; le reste est gardé tel quel.
   * opts.subjects : matières déjà utilisées par l'utilisateur.
   */
  function parseQuick(input, now = new Date(), { subjects = [] } = {}) {
    let text = oneLine(input, 400);
    let important = false;
    if (/!{2,}\s*$/.test(text) || /(?:^|\s)(?:urgent|important)\s*[:!]?\s*$/i.test(text)) important = true;
    text = text.replace(/\s*!{2,}\s*$/, '');
    if (/^(?:urgent|important)\s*[:!-]\s*/i.test(text)) { important = true; text = text.replace(/^(?:urgent|important)\s*[:!-]\s*/i, ''); }
    let due = null;
    for (const [rx, read] of WHEN) {
      const m = rx.exec(text);
      if (!m) continue;
      const r = read(m, now);
      if (!r || !r.date) continue;
      due = ymd(r.date);
      if (!r.keep) {
        const part = r.part ? PART_TEXT[plain(r.part)] : '';
        text = (text.slice(0, m.index) + (part ? ` ${part} ` : ' ') + text.slice(m.index + m[0].length));
      }
      break;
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
    return { text, due, kind, subject, important };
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

  const api = { parseLine, formatLine, setDone, setDue, parseQuick, findSubject, dueLabel, oneLine, ymd, addDays, fromYmd, plain, SUBJECTS: SUBJECTS.map((s) => s[0]) };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexTasks = api;
})(typeof self !== 'undefined' ? self : this);
