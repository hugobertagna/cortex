// « Ajouter, une seule case » (docs/refonte/DESIGN.md) : ce que dit une phrase. « coiffeur vendredi 15h30 » est un
// rendez-vous, « courses 34 € » une dépense, « DM de maths jeudi » un devoir. Ce fichier choisit le type et rassemble ce
// qui est compris ; la lecture elle-même reste dans public/task-parse.js (parseQuick) et public/spend-parse.js
// (parseExpense). Pur, partagé par la page, la saisie rapide (public/capture.js), le téléphone, l'application
// (lib/capture-app.js) et les tests (require).
//   understand(texte, maintenant, { subjects, categories, canSpend, kind, day }) → ce qui est compris (kind : type forcé ;
//     day : le jour touché dans le calendrier, pris si la phrase n'en dit pas)
//   missing(type, valeur) → ce qui manque avant d'ajouter ; request(type, valeur, id) → la route et son corps
//   context(get) → ce que la case doit savoir (matières, projets, agendas, Mes Dépenses)
// Le premier vrai gagne : un lien seul, « note : », un montant en euros, une heure, une matière ou un mot d'école, sinon
// une tâche. Un verbe à l'infinitif au début bat le montant : « Payer 50 € à Jules » est une tâche.
(function (root) {
  'use strict';
  const inNode = typeof module === 'object' && module.exports;
  const T = inNode ? require('./task-parse') : root.CortexTasks;
  const S = inNode ? require('./spend-parse') : root.CortexSpendParse;

  const KINDS = ['task', 'devoir', 'event', 'spend', 'note', 'link'];
  const URL_RE = /https?:\/\/[^\s<>"]+/i;
  const ONLY_URL = /^\s*https?:\/\/[^\s<>"]+\s*$/i;
  const NOTE_RE = /^\s*note(?:r|\s+rapide)?\s*:\s*/i;
  const MONEY = /\d\s?(?:€|euros?(?!\p{L}))|€\s?\d/iu;
  // une liste, pas « finit par -er » : « déjeuner 12 € », « loyer 600 € », « boulanger 4 € » sont des dépenses
  const VERBS = new Set(('acheter ajouter aller annuler appeler apporter chercher changer commander comparer contester cotiser demander deposer dire donner '
    + 'economiser emprunter encaisser envoyer epargner facturer faire gagner garder louer mettre negocier offrir partager passer payer penser prendre '
    + 'preparer preter prevoir racheter ramener reclamer recuperer regarder regler rembourser rendre renvoyer reserver resilier retirer revendre toucher '
    + 'transferer trouver vendre verifier verser virer').split(' '));
  const startsWithVerb = (s) => VERBS.has((/^[\s–-]*(?:ne pas\s+)?(\p{L}+)/u.exec(T.plain(s)) || [])[1]);
  // « ds » en minuscules veut souvent dire « dans » ; « contrôle » seul peut être technique : une matière le précise
  const SCHOOL = /(?<![\p{L}\d])(?:devoirs?|dm|dst|exos?|exercices?|exposes?|dissert(?:ation)?s?|interros?|interrogations?)(?![\p{L}\d])/u;
  const isSchool = (s) => SCHOOL.test(T.plain(s)) || /(?<![\p{L}\d])DS(?![\p{L}\d])/u.test(s);

  /**
   * → { kind, marks: [{ from, to, what }], title, date, time, end, amount, subject, category, url, important }
   * Ce qui n'est pas dit est null. kind forcé : la même phrase, lue comme ce type.
   */
  function understand(text, now = new Date(), { subjects = [], categories = [], canSpend = false, kind = null, day = null } = {}) {
    const raw = String(text || '');
    const mine = subjects.filter((x) => !T.SUBJECTS.includes(x)); // les autres sont connues : « musique » seul n'est pas un devoir
    const q = T.parseQuick(raw, now, { subjects: mine, day });
    const url = (URL_RE.exec(raw) || [])[0] || null;
    const note = NOTE_RE.exec(raw);
    const school = q.kind === 'devoir' || isSchool(raw);
    const k = KINDS.includes(kind) ? kind
      : ONLY_URL.test(raw) ? 'link'
        : note ? 'note'
          : canSpend && MONEY.test(raw) && !startsWithVerb(raw) ? 'spend'
            : q.event ? 'event'
              : school ? 'devoir' : 'task';
    const out = { kind: k, marks: [], title: '', date: null, time: null, end: null, amount: null, subject: null, category: null, url, important: false };
    const seen = (...what) => T.marks(raw, now, { subjects: mine, day }).filter((m) => what.includes(m.what));
    if (k === 'link') {
      const from = url ? raw.indexOf(url) : 0;
      return { ...out, title: url || raw.trim(), marks: url ? [{ from, to: from + url.length, what: 'url' }] : [] };
    }
    if (k === 'note') {
      const from = note ? raw.search(/\S/) : 0;
      return { ...out, title: raw.slice(note ? note[0].length : 0).trim(), marks: note ? [{ from, to: note[0].trimEnd().length, what: 'note' }] : [] };
    }
    if (k === 'spend') {
      const p = S.parseExpense(raw, now, { categories });
      return { ...out, title: p.desc, date: p.date, amount: p.amount, category: p.category, marks: S.marks(raw, now) };
    }
    if (k === 'event') {
      const e = q.event;
      return { ...out, title: e ? e.title : q.text, date: e ? e.date : q.due || day, time: e ? e.start : null, end: e ? e.end : null, marks: seen('date', 'time') };
    }
    if (k === 'devoir') return { ...out, title: q.text, date: q.due, subject: q.subject, important: q.important, marks: seen('date', 'subject', 'important') };
    // « Maths : exercices 4 à 7 » voulu en tâche : la matière n'a plus de case à elle, elle reste dans le texte
    const cut = q.subject && T.findSubject(q.text, mine)?.subject !== q.subject;
    return { ...out, title: (cut ? `${q.subject} : ${q.text}` : q.text).replace(/^Http(?=s?:)/, 'http'), date: q.due, important: q.important, marks: seen('date', 'important') };
  }

  // ---------- avant d'ajouter ----------
  // → [[champ, « l'heure »]…] ; rien d'écrit, rien d'envoyé tant que la liste n'est pas vide
  function missing(kind, v) {
    const list = [];
    const need = (ok, name, label) => { if (!ok) list.push([name, label]); };
    if (kind === 'spend') {
      need(v.amount > 0, 'amount', 'le montant');
      need(v.date, 'date', 'la date');
      need(v.title, 'text', 'le nom');
      need(v.category, 'category', 'la catégorie');
      need(!v.shared || v.myShare != null, 'myShare', 'ta part');
    } else if (kind === 'event') {
      need(v.title, 'text', 'le titre');
      need(v.date, 'date', 'le jour');
      need(v.time, 'time', 'l\'heure');
      need(v.calendar, 'calendar', 'l\'agenda');
    } else if (kind === 'link') need(v.url, 'text', 'le lien');
    else need(v.title, 'text', 'le texte');
    return list;
  }

  const str = (s, max) => String(s ?? '').slice(0, max);
  const HOUR = /^\d{2}:\d{2}$/;
  /**
   * La demande qui ajoute : { path, body }. Une heure est celle de ce PC. id : 32 chiffres hexadécimaux tirés pour cette
   * saisie ; le serveur s'en sert pour ne pas ajouter deux fois une tâche, une note, une page ou une dépense.
   */
  function request(kind, v, id) {
    const once = id ? { once: id } : {};
    if (kind === 'task' || kind === 'devoir') {
      return { path: '/api/tasks', body: { text: str(v.title, 400), due: v.date || undefined, important: Boolean(v.important), ...(kind === 'devoir' ? { kind, subject: v.subject || undefined } : { kind, project: v.project || undefined }), ...once } };
    }
    if (kind === 'note') return { path: '/api/capture', body: { text: str(v.title, 4000), ...once } };
    if (kind === 'link') return v.keep === false ? { path: '/api/capture', body: { text: str(v.url, 2000), ...once } } : { path: '/api/read-later', body: { url: str(v.url, 2000), ...once } };
    if (kind === 'spend') {
      return { path: '/api/spending/add', body: {
        id, desc: str(v.title, 60), amount: v.amount, date: v.date, category: v.category,
        ...(v.shared ? { shared: true, myShare: v.myShare, sharedWith: str(v.sharedWith, 60) } : {}),
        ...(Array.isArray(v.anyway) ? { anyway: v.anyway.map(String).slice(0, 20) } : {}),
      } };
    }
    if (kind === 'event') {
      if (!HOUR.test(v.time) || (v.end && !HOUR.test(v.end))) throw new Error('Heure illisible.');
      const start = new Date(`${v.date}T${v.time}:00`);
      const end = v.end ? new Date(`${v.date}T${v.end}:00`) : new Date(start.getTime() + 36e5);
      if (isNaN(start) || isNaN(end)) throw new Error('Date ou heure illisible.');
      if (end <= start) throw new Error('La fin doit être après le début.');
      const c = v.calendar || {};
      return { path: '/api/calendar/event', body: { op: 'create', accountId: c.account, calendar: c.calendar, calendarId: c.id || undefined, title: str(v.title, 300), place: v.place ? str(v.place, 200) : undefined, start: start.toISOString(), end: end.toISOString() } };
    }
    throw new Error('Type inconnu.');
  }

  /**
   * get(chemin) → la réponse JSON, ou lève. → { subjects, projects, calendars, calendar, canEvent, canSpend, categories } ;
   * canEvent null : pas de réponse, on ne dit pas « aucun agenda ». canSpend n'est vrai que si Mes Dépenses a répondu.
   */
  async function context(get) {
    const ask = (p) => get(p).catch(() => null);
    const [day, cal, spend] = await Promise.all([ask('/api/dashboard?days=1'), ask('/api/calendar/favorite'), ask('/api/spending/form')]);
    const calendars = cal?.writable || day?.writable || null;
    return {
      subjects: day?.subjects || [],
      projects: (day?.projects || []).filter((p) => !p.archived).map((p) => p.name),
      calendars: calendars || [],
      calendar: cal?.chosen || (calendars?.length === 1 ? calendars[0] : null),
      canEvent: calendars ? calendars.length > 0 : null,
      canSpend: Boolean(spend?.account?.connected && spend.categories),
      categories: (spend?.categories || []).filter((c) => S.fold(c.name) !== 'revenus').map(({ name, icon }) => ({ name, icon })),
    };
  }

  const api = { understand, missing, request, context, KINDS };
  if (inNode) module.exports = api;
  else root.CortexAddParse = api;
})(typeof window !== 'undefined' ? window : globalThis);
