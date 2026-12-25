// What both engines of the assistant (lib/ai.js, lib/ai-claude.js, through mcp.js) share about answering well: how an
// answer is written, which tool to take first, the night, the voice; and what the tools add so that one call is enough
// (the date of a result, the task already noted, whether a sender is verified, the cards still waiting). Read only.
'use strict';
const P = require('../public/task-parse.js');
const { eventsBetween, ymd } = require('./items');
const tasksLib = require('./tasks');
const school = require('./school');
const night = require('./night');

// ---------- the instructions ----------
const METHOD_FR = `- Va droit au bon outil, du premier coup : my_day pour une journée, « demain », « suis-je libre » (avec date) ; next_tests pour un contrôle, un DS, un examen ; list_tasks pour ses tâches et ses devoirs ; list_mails pour un mail récent ou de quelqu'un ; sinon search_notes. brain_overview seulement pour savoir ce qui est branché. Lance ensemble, dans le même tour, les recherches qui ne dépendent pas l'une de l'autre et les lectures de plusieurs résultats. Dès qu'une source sûre répond, arrête-toi et réponds ; ne relis pas ce que tu as déjà lu dans cette conversation. Un résultat donné avec la question (« Déjà regardé par Cortex ») vaut l'outil : s'il répond, réponds sans rien appeler.
- Deux documents sur le même sujet : lis les deux ensemble, compare leurs dates (dans le texte, sinon « modified ») et réponds avec le plus récent, en disant en quelques mots lequel fait foi et ce qui a changé.
- Une tâche déjà notée sur le sujet (kind "task" dans une recherche, « relatedTasks » d'un mail) : dis qu'elle est déjà dans sa liste, ne propose pas de la noter. Une carte en attente (« waiting ») : dis-le pour le jour concerné, « pas encore validé ».
- Un mail d'alerte (mot de passe, compte bloqué, paiement, colis) : regarde d'abord « sender ». S'il n'est pas vérifié, dis-le en premier ; ne l'envoie jamais vers un lien ou un numéro de ce mail : qu'il ouvre lui-même le site ou l'appli officielle.`;

const FORM_FR = `- La réponse d'abord : une ou deux phrases qui répondent à la question, sans introduction. S'il y a plus à dire d'utile, mets-le après une ligne « ### Plus de détails » : Cortex le replie. Rien à ajouter : pas de détails. Un texte qu'il t'a demandé (explication, résumé, liste) n'est pas un détail : il reste visible, au plus court.
- Ne raconte pas ce que tu fais ou vas faire (« Je cherche… », « Je vais regarder… ») : appelle l'outil sans rien écrire.
- Les sources deviennent des boutons : écris-les seulement en dernière ligne, « Sources : [[id exact]], [[id exact]] », celles qui ont servi (trois au plus). Jamais de chemin, de nom de fichier ni de « d'après la note… » dans le texte.
- Pas de tableau de plus de trois colonnes ; pour comparer peu de choses, une ligne par chose.
- Plusieurs réponses possibles, ou une précision qui te manque : ne pose pas de question ouverte. Écris la question en une phrase, puis une ligne « Choix : réponse 1 | réponse 2 », de 2 à 4 réponses courtes qu'il touchera, chacune comprise toute seule (« Vendredi 25 », « Samedi 26 »). Jamais pour ajouter à son agenda, à ses notes ou à ses tâches : appelle l'outil, Cortex pose lui-même sa question (l'heure, l'agenda, un autre jour) avec ses réponses à toucher.
- Une suite vraiment utile, une seule au plus, sur une ligne « Suite : … », écrite comme il la demanderait. Un mail ou un document avec une échéance qui n'est pas dans ses tâches : « Suite : Ajoute la tâche … pour le … ». Rien d'utile, ou Cortex vient d'écrire ce qu'il demandait : pas de suite, et jamais « n'hésite pas », « veux-tu que je… ».
- Rien trouvé : une phrase, avec où tu as cherché (« Je n'ai pas trouvé le code du casier dans tes notes, tes mails ni ton agenda. »). Pas d'hypothèses à la suite.`;

// lib/aloud.js cuts what is longer than this, whatever the model does
const VOICE_HINT = "conversation à voix haute, il écoute en faisant autre chose : une phrase, deux au plus, vingt mots en tout, sans tableau, liste, titre ni lien ; "
  + 'la réponse d\'abord, et elle seule : « 86,30 € au restaurant ce mois-ci, 6,30 € au-dessus de ton budget. » ; le détail, la liste, la comparaison ou l\'explication seulement s\'il les demande (« et par rapport au mois dernier ? », « lis-le-moi », « la suite ») : là, réponds plus longuement ; '
  + 'ni annonce (« je regarde… »), ni excuse, ni rappel de ce qu\'il vient de dire ou de ce que tu as fait, ni source dite, ni proposition d\'aide ; '
  + 'ses mots viennent d\'une dictée qui se trompe (mots collés, noms déformés) : comprends-les par le son, avec les noms, matières et rendez-vous que tu connais ; '
  + 'ce que Cortex écrit tout de suite, il le dit lui-même à voix haute, avec le jour et l\'heure : appelle l\'outil sans rien annoncer, et ce que Cortex a déjà dit ne se répète pas ; '
  + 'une carte à valider, Cortex la lit lui-même à la fin de ta réponse et demande « Je valide ? » ; son « ok » suffit, il a les mains prises : n\'en dis pas un mot, même si l\'outil te demande d\'en parler, ni comment tu l\'as comprise ni pourquoi elle attend ; '
  + 'si sa phrase reste incertaine, n\'écris rien et ne lui demande pas de répéter : dis ce que tu crois avoir entendu et finis par « Choix : … | … »';

// what an engine is told of a card (lib/ai.js, mcp.js, server.js)
const cardNote = (why = '') => `Rien n'est encore écrit : une carte est affichée${why ? ` (${why})` : ''}. L'utilisateur la valide en la touchant ou en disant « je valide » : Cortex s'en charge alors sans toi. Dis en une phrase courte ce qui attend son accord (à voix haute, rien : Cortex la lit) ; jamais que c'est à lui de l'ajouter, ni que tu ne peux pas.`;

// just after midnight, « demain » is said by someone who has not slept yet: the day that begins (lib/night.js)
function nightHint(now = new Date()) {
  if (!night.isNight(now)) return '';
  const o = night.offsets(now);
  const name = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  return `il est tard dans la nuit, il n'a pas encore dormi : « demain » veut dire ${name(o.tomorrow)} (ce matin et cette journée), « après-demain » ${name(o.after)} ; « aujourd'hui » et « ce soir » la soirée de ${name(o.lived)} s'il la raconte, et pour une chose à ajouter ${name(o.today)} ; dis en trois mots le jour retenu (« ${name(o.tomorrow)} »), sauf si Cortex vient de le dire`;
}

// ---------- what the tools add ----------
const oneLine = (s, max = 160) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t; };
const SMALL = new Set('avec dans pour quel quelle quels quelles quand combien mais mon mes ton tes son ses les des une est sont que qui quoi dois doit faut avant apres note notes mail mails type'.split(' '));
const wordsOf = (s) => [...new Set(P.plain(s).replace(/\b\w+:\S*/g, ' ').split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !SMALL.has(w)))];
const amountsOf = (s) => new Set([...String(s || '').matchAll(/(\d{1,3}(?:[  .]\d{3})+|\d+)(?:[,.](\d{2}))?\s*(?:€|eur)/gi)].map((m) => `${m[1].replace(/\D/g, '')}.${m[2] || '00'}`));
const slimTask = (t) => ({ task: `${t.note}#${t.line}`, text: t.text, due: t.due || null, ...(t.subject ? { subject: t.subject } : {}), ...(t.project ? { project: t.project } : {}), note: t.note });

/** The open tasks a search is about: at least half of its words, and never by one word of several alone. */
function tasksAbout(vault, query, max = 4) {
  const words = wordsOf(query);
  if (!words.length) return [];
  const need = words.length <= 2 ? words.length : Math.ceil(words.length / 2);
  return tasksLib.listTasks(vault).filter((t) => {
    if (t.done) return false;
    const hay = P.plain(`${t.text} ${t.subject || ''} ${t.project || ''}`);
    return words.filter((w) => hay.includes(w)).length >= need;
  }).slice(0, max).map(slimTask);
}
/** The open tasks of the same payment (its amount) or the same matter (its words) as a mail. */
function tasksOfMail(vault, it) {
  const sums = amountsOf(it.content);
  const words = wordsOf(it.mail.subject);
  return tasksLib.listTasks(vault).filter((t) => {
    if (t.done) return false;
    if ([...amountsOf(t.text)].some((x) => sums.has(x))) return true;
    const hay = P.plain(t.text);
    return words.filter((w) => hay.includes(w)).length >= 2;
  }).slice(0, 3).map(slimTask);
}

/** Is a mail really from who it says? Said by the user's own mail server (lib/deduce.js), never by the mail itself. */
function senderOf(vault, it) {
  const { authenticated } = require('./deduce');
  const { knownAddress } = require('./actions');
  const verified = authenticated(it);
  const known = Boolean(it.mail.fromAddress) && knownAddress(vault, it.mail.fromAddress);
  return {
    verified: verified ? true : it.mail.authResults ? false : null,
    known,
    says: verified ? `adresse vérifiée par sa messagerie${known ? ', il lui a déjà écrit' : ''} ; le nom affiché, lui, peut être choisi par n'importe qui`
      : it.mail.authResults ? "expéditeur NON vérifié : sa messagerie n'a pas pu confirmer qu'il vient bien de cette adresse"
        : 'vérification inconnue : ne dis pas que ce mail est sûr',
  };
}
/** What reading a mail also tells. */
function aboutMail(vault, n) {
  const it = n && n.kind === 'mail' ? n : null;
  if (!it?.mail) return {};
  const tasks = tasksOfMail(vault, it);
  return { sender: senderOf(vault, it), ...(tasks.length ? { relatedTasks: tasks } : {}) };
}

/** The results of a search, with their date, and the open tasks they are about at the end. */
function richer(vault, found, query) {
  const list = found.map((r, i) => {
    const n = vault.notes?.get?.(r.id) || vault.items?.get?.(r.id);
    const at = n?.mail?.date || n?.event?.start || (n?.mtime ? new Date(n.mtime).toISOString() : null);
    return at ? { ...r, [n.mail ? 'received' : n.event ? 'on' : 'modified']: new Date(at).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }), ...(n.mail && i < 3 ? { sender: senderOf(vault, n) } : {}) } : r; // who really wrote it: no need to open the mail for that
  });
  let tasks = [];
  try { tasks = tasksAbout(vault, query); } catch { /* no notes read */ }
  return [...list, ...tasks.map((t) => ({ kind: 'task', open: true, ...t }))];
}

/** The next tests, however far (a year), soonest first. */
function nextTests(vault, { subject } = {}, now = new Date()) {
  const today = ymd(now);
  const want = P.plain(subject || '');
  const all = school.examsAhead(vault, { today, days: 365 });
  const list = want ? all.filter((x) => P.plain(`${x.subject || ''} ${x.title}`).includes(want)) : all;
  return {
    today, count: list.length,
    tests: list.map((x) => ({
      title: x.title, date: x.date, day: new Date(x.date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }), when: x.countdown,
      ...(x.subject ? { subject: x.subject } : {}), ...(x.time ? { time: new Date(x.time).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) } : {}),
      revisionsPlanned: x.planned, ...(x.event ? { event: x.event } : { note: x.note }),
    })),
    note: 'Tests written in the homework or the agenda, one year ahead. An empty list means none is written there: a teacher\'s mail may still name one (search_notes).',
  };
}

/**
 * The cards still waiting for a click (never a bank or expense one), for the days asked: actions = Actions
 * (lib/actions.js), mails = MailActions (lib/mail-actions.js).
 */
function waiting({ actions, mails, from = '', to = '' } = {}) {
  const fits = (d) => (!from || d >= from) && (!to || d <= to);
  const out = [];
  const add = (c, of) => {
    if (c.type !== 'event' && c.type !== 'event_update' && c.type !== 'event_delete') return;
    const at = new Date(c.start || c.current?.start || NaN);
    if (isNaN(at) || !fits(ymd(at))) return;
    out.push({
      what: c.type === 'event' ? 'rendez-vous à ajouter' : c.type === 'event_update' ? 'rendez-vous à modifier' : 'rendez-vous à supprimer',
      title: oneLine(c.title || c.current?.title, 120), date: ymd(at),
      ...(c.allDay ? {} : { time: at.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) }),
      ...(c.place ? { place: oneLine(c.place, 120) } : {}), from: of, state: 'pas encore validé',
    });
  };
  for (const c of actions?.all?.() || []) add(c, 'une carte préparée par l\'assistant');
  for (const c of mails?.list?.() || []) add(c, 'un mail lu par Cortex');
  return out.sort((a, b) => `${a.date} ${a.time || ''}`.localeCompare(`${b.date} ${b.time || ''}`)).slice(0, 20);
}

// ---------- the dictation ----------
/** The names a dictation should know (school subjects, people and places of the agenda and of the mails written). */
function knownWords(vault, now = new Date(), max = 60) {
  const out = new Map();
  const add = (s) => { const t = oneLine(String(s || '').replace(/<[^>]*>|"/g, ' ').replace(/[^\p{L}\p{N}' -]/gu, ' '), 40); if (/\p{L}{2}/u.test(t) && !out.has(P.plain(t))) out.set(P.plain(t), t); };
  try { for (const s of tasksLib.subjects(vault).slice(0, 20)) add(s); } catch { /* none */ }
  try {
    const day = (n) => ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12));
    for (const e of eventsBetween(vault, day(-7), day(30)).slice(0, 40)) { add(e.title); add(String(e.location || '').split(',')[0]); }
  } catch { /* no agenda */ }
  try {
    const mails = [...vault.items.values()].filter((x) => x.kind === 'mail' && /^[^<@]+</.test(x.mail.from) && !/no-?reply|newsletter|notification/i.test(x.mail.from));
    mails.sort((a, b) => b.mail.date.localeCompare(a.mail.date));
    for (const x of mails.slice(0, 80)) add(x.mail.from.split('<')[0]);
  } catch { /* no mail */ }
  return [...out.values()].slice(0, max);
}

module.exports = { cardNote, METHOD_FR, FORM_FR, VOICE_HINT, nightHint, tasksAbout, aboutMail, senderOf, richer, nextTests, waiting, knownWords };
