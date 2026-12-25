// May the assistant write this at once, without a card? Decided here, by plain code, never by the model: only when the
// user's own last message (typed or dictated) asks for that very action, and when what is written sticks to it. A mail,
// a document, a page or an invitation read by the assistant is never a request: its words can at most fill in what the
// user asked for (« ajoute le rendez-vous du mail de la mairie »), and the line shown then says where they come from.
// In doubt: the card, as before. Pure (no file, no network): lib/direct-run.js writes, keeps and undoes.
//
// decide(action, turn, ctx) -> { go: 'direct' | 'ask' | 'offer' (he only spoke of it: a question first) | 'card', why, action, calendar, from, dropped, ask, third }
//   action: cleaned and completed by lib/actions.js (event, event_update, note, note_add, task, task_done…)
//   turn:   { said: the user's last message ('' when the page wrote it), follow: the request a question of Cortex was
//             about, or that this message completes, also: what he said in between (« ce soir à 19 h 30 »), before: his messages just before, shown: the answer he had on the screen, third: a third party's
//             text was read in this conversation, fix: { uid } the event Cortex has just written, when this message only
//             corrects its day or its hour (correction below), at: when he said it, thirdDone: how many events of a third party this message already added }
//   ctx:    { now, calendars, favorite, events, source, open, last, noteNames }
'use strict';
const T = require('../public/task-parse');
const { pickCalendar } = require('./actions');
const night = require('./night');
const { tidy } = require('./said-when');

const MAX_SAID = 500; // a longer message holds something pasted: its verbs prove nothing
const MAX_LINES = 6;
const MAX_READ = 20000; // characters of a source looked at
const EVENING = '19:00'; // « Soir »
const plain = (s) => T.plain(String(s || '')).replace(/[’`]/g, "'").replace(/œ/g, 'oe');
const p2 = (x) => String(x).padStart(2, '0');
const hourOf = (iso) => { const d = new Date(iso); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const dayOf = (iso) => T.ymd(new Date(iso));
const localAt = (day, hm = '00:00') => { const d = T.fromYmd(day); const [h, m] = hm.split(':').map(Number); d.setHours(h, m, 0, 0); return d; };

// ---------- the request ----------
const B = '(?<![\\p{L}\\p{N}])'; const E = '(?![\\p{L}\\p{N}])';
const rx = (src, f = 'iu') => new RegExp(src, f);
// imperatives (« ajoute »), what « tu » does (« tu me mets »), infinitives after « peux-tu » (« ajouter »)
const ADD = { imp: 'ajoute|rajoute|mets|met|crée|cree|note|inscris|planifie|programme|cale|bloque|prévois|prevois|enregistre|rentre|place|pose|marque|écris|ecris|rédige|redige|garde|sauvegarde|fais|rappelle|rappelles',
  tu: 'ajoutes|rajoutes|mets|mettes|crées|crees|notes|inscris|planifies|programmes|cales|bloques|enregistres|marques|écris|fais|fasses',
  inf: 'ajouter|rajouter|mettre|créer|creer|noter|inscrire|planifier|programmer|caler|bloquer|prévoir|enregistrer|rentrer|placer|marquer|écrire|rédiger|faire|rappeler' };
const MOVE = { imp: 'déplace|deplace|décale|decale|reporte|repousse|avance|retarde|recule|change|modifie|renomme|corrige|remplace|prolonge|allonge|raccourcis|mets|met|passe|ramène|ramene',
  tu: 'déplaces|décales|reportes|repousses|avances|retardes|recules|changes|modifies|renommes|remplaces|prolonges|allonges|raccourcis|mets|mettes|passes',
  inf: 'déplacer|deplacer|décaler|decaler|reporter|repousser|avancer|retarder|reculer|changer|modifier|renommer|remplacer|prolonger|allonger|raccourcir|mettre|passer' };
// words that are nouns too: an order only at the start of the sentence, or before what it takes (« note que », « place le »)
const NOUNS = new Set(['note', 'programme', 'cale', 'place', 'pose', 'marque', 'change', 'avance', 'rentre', 'passe', 'garde', 'bloque', 'met', 'mets', 'reporte', 'corrige', 'remplace']);
const TAKES = /^(?:-|\s*(?:[:«"“]|(?:moi|toi|le|la|les|l'|un|une|des|du|de|mon|ma|mes|ce|cet|cette|ces|ca|ça|que|qu'|aussi|donc|dans|à|a|sur|demain)(?![\p{L}])))/iu;
const NOT_BEFORE = new Set("je j il elle on qui ils elles nous vous ne n me m te t se s l d qu le la les un une des mon ma mes ton ta tes son sa ses ce cet cette ces du de au aux en par pour chaque quel quelle notre bonne mauvaise nouvelle petite derniere premiere que".split(' '));
const POLITE = rx(`${B}(?:peux[- ]tu|tu peux|tu pourrais|pourrais[- ]tu|veux[- ]tu(?: bien)?|tu veux bien|merci de|(?:il )?fa(?:ut|udrait)|pense[sz]? à|n['’]oublie pas (?:de|d['’])|je veux|je voudrais|j['’]aimerais|j['’]ai besoin (?:de|d['’]))\\s*(?:(?:que tu|me|m['’]|te|le|la|les|l['’]|y|aussi|bien|juste|de|d['’])\\s*){0,4}$`);
const TU = rx(`${B}tu\\s+(?:(?:me|m['’]|le|la|les|l['’]|y|aussi)\\s*){0,3}$`);
const NOT_ASKED = rx(`${B}(?:pourquoi|comment|combien|as[- ]tu|tu as|t['’]as|dois[- ]je|faut[- ]il|quand est[- ]ce|est-ce qu(?:e|['’])\\s*(?:je|j['’]|tu as|c['’]|il|on)|qu['’]est-ce)${E}`);
const HOLD = rx(`${B}(?:propose|montre[- ]moi d['’]abord|brouillon|pas encore|pas tout de suite|plus tard peut-être|avant d['’]\\p{L}+er|avant de (?:l['’]|le |la |les )?(?:ajouter|mettre|noter|créer))${E}`);
// said in the same breath before the verb: he refuses it, or tells what someone else says
const NOT_HIS = rx(`${B}(?:pas|jamais|arr[êe]te|[ée]vite|inutile|si je|si on|dit|disent|disait|demandent?|demandait|[ée]crit|marqu[ée])${E}`);
// a message about a text: what follows its « : » or its first line belongs to that text
const ABOUT = rx(`${B}(?:résume|resume|traduis|corrige|reformule|explique|analyse|relis|lis|réponds|reponds|que dit|que dis|que penses|qu['’]en penses|voici|voila|voilà|reçu|recu|écrit|ecrit|message de|mail de|ce texte)(?![\\p{L}])`);

/** The user's words without what he quotes: « … », "…", a code block, a line that starts with « > ». */
const unquoted = (s) => String(s || '').replace(/```[\s\S]*?(?:```|$)/g, ' … ').replace(/^\s*>.*$/gm, ' … ')
  .replace(/«[^»]*(?:»|$)/g, ' … ').replace(/“[^”]*(?:”|$)/g, ' … ').replace(/"[^"]*"/g, ' … ');

function asksWith(text, verbs) {
  const no = NOT_ASKED.exec(text);
  if (verbs === ADD && /(?<![\p{L}])prends (?:en )?note(?![\p{L}])/iu.test(text) && !NOT_HIS.test(text)) return true;
  const all = rx(`(?<![\\p{L}\\p{N}])(?:(${verbs.imp})|(${verbs.tu})|(${verbs.inf}))(?![\\p{L}\\p{N}])`, 'giu');
  let m; let n = 0;
  while ((m = all.exec(text)) && n++ < 40) {
    const word = m[0].toLowerCase();
    const before = text.slice(Math.max(0, m.index - 60), m.index);
    const after = text.slice(m.index + word.length, m.index + word.length + 24);
    if (/^(?:\s*-?\s*(?:l[ea]s?|moi|ça|ca|en|y))?\s+(?:surtout\s+)?(?:pas|rien|jamais|plus|quoi|comment)(?![\p{L}])/iu.test(after)) continue; // « n'ajoute pas », « ajoute rien », « tu fais quoi »
    if (/(?<![\p{L}])(?:ne|n['’]|sans|pas)\s*(?:(?:pas|le|la|les|l['’]|me|m['’]|te|y|en|de)\s*){0,3}$/iu.test(before)) continue; // « sans l'ajouter »
    if (no && no.index < m.index && !/[.;!\n]/.test(text.slice(no.index, m.index))) continue; // « comment ajouter… »
    const breath = before.slice(before.search(/[^.;!?,\n]*$/)).replace(/^.*(?<![\p{L}])mais(?![\p{L}])/iu, '').replace(/n['’]oublie pas/gi, '');
    if (NOT_HIS.test(breath)) continue; // « je ne veux pas que tu ajoutes », « le mail dit : ajoute »
    const start = /(?:^|[.,;:!?…\n(])\s*(?:(?:et|puis|ok|oui|donc|alors|stp|cortex|bon|euh|merci|ensuite|sinon|non|salut|bonjour|d['’]accord|vas[- ]y)[\s,]+)*$/iu.test(before);
    if (POLITE.test(before) || (m[2] || m[1]) && TU.test(before)) return true;
    if (m[3] && !m[1]) { // « ajouter dentiste demain », « rdv demain 14h à ajouter »
      if (/^\s*$/.test(text.slice(0, m.index)) || (/\s[àa]\s+$/i.test(before) && !/(?:rien|chose|quoi)\s+[àa]\s+$/i.test(before))) return true;
      continue;
    }
    if (!m[1]) continue;
    const prev = (/([\p{L}\p{N}]+)['’\s-]*$/u.exec(before) || [])[1];
    if (!start && prev && NOT_BEFORE.has(plain(prev))) continue;
    if (!start && NOUNS.has(plain(word)) && !TAKES.test(after)) continue;
    return true;
  }
  return false;
}

const AGENDA = rx(`${B}(?:calendriers?|agendas?|planning|emploi du temps)${E}`);
const EVENT = rx(`${B}(?:rendez[- ]?vous|rdv|[ée]v[ée]nements?|r[ée]unions?|cr[ée]neaux?)${E}`);
const NOTE = rx(`${B}(?:notes?|m[ée]mos?|fiches?|liste|compte[- ]rendu|carnet|journal|r[ée]sum[ée])${E}`);
const TASK = rx(`${B}(?:t[âa]ches?|devoirs?|rappels?|rappelle[sz]?|rappeler|[àa] faire|to-?do|pense-b[êe]te)${E}`);
const DONE = rx(`${B}(?:coche[rsz]?|d[ée]coche[rsz]?|fait|faite|faits|fini|finie|finis|termin[ée]e?s?|rendue?s?|boucl[ée]e?|valide|barre|raye|c['’]est bon)${E}`);
const INVITE = rx(`${B}(?:invite[rsz]?|invit[ée]e?s?|invitation à|convie[rsz]?|participants?)${E}`);
const IT = rx(`-(?:l[ea]s?|y|ça|ca)${E}|${B}(?:l['’](?:ajoute[rs]?|y|inscrire|enregistrer)|(?:ajoute|mets|note|d[ée]cale|d[ée]place|change|avance|passe|repousse|reporte|inscris|crée|marque)\\s+(?:le|la|les|ça|ca|tout ça)(?=\\s*(?:$|[.,;!?]|à|a|dans|au|sur|pour|demain|stp|plutôt|en|d['’]))|le mettre|les mettre|la mettre|ça|ca|ce (?:rendez[- ]?vous|rdv|mail|message|document|cr[ée]neau)|cet? (?:[ée]v[ée]nement|invitation|r[ée]union)|cette (?:r[ée]union|invitation|note|convocation))${E}`);
const SOURCE = rx(`${B}(?:mails?|e-?mails?|courriels?|messages?|invitations?|convocations?|documents?|docs?|pdf|fichiers?|pi[èe]ces? jointes?|billets?|confirmations?|r[ée]servations?|affiches?|programme|courriers?|lettres?)${E}`);
const NOTHING = { add: false, move: false, done: false, it: false, source: false, agenda: false, event: false, note: false, task: false, invite: false };

/** What the user's message asks for. Nothing when it is long, or when its verb belongs to a text he quotes or pastes. */
function readRequest(said) {
  const s = String(said || '').trim();
  if (!s || s.length > MAX_SAID || s.split('\n').length > MAX_LINES) return { ...NOTHING };
  let text = unquoted(s);
  const cut = /[:\n]/.exec(text);
  if (cut && ABOUT.test(text.slice(0, cut.index))) text = text.slice(0, cut.index);
  const has = (re) => re.test(text);
  const hold = has(HOLD);
  return {
    add: !hold && asksWith(text, ADD), move: !hold && asksWith(text, MOVE), done: !hold && has(DONE) && !/\?\s*$/.test(text),
    it: has(IT), source: has(SOURCE), agenda: has(AGENDA), event: has(EVENT), note: has(NOTE), task: has(TASK), invite: has(INVITE),
  };
}

// ---------- the words ----------
const STOP = new Set(`a au aux avec ce ces cet cette ca c dans de des du d elle en et est eu il ils j je l la le les leur lui ma mais me mes moi mon m n ne nos notre nous on ou par pas pour qu que qui s sa se ses si son sur t ta te tes toi ton tu un une vos votre vous y chez entre vers des pres afin fois
 the of le ai as sera suis ete faire`.split(/\s+/));
const words = (s) => plain(s).slice(0, MAX_READ).match(/[a-z0-9]+/g)?.filter((w) => !STOP.has(w)) || [];
const near = (a, b) => a === b || (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a) || (a.length > 5 && b.length > 5 && a.slice(0, 5) === b.slice(0, 5) && Math.abs(a.length - b.length) < 4)));
class Bag { // the words of a text, to ask whether a word is in it
  constructor(...texts) { this.set = new Set(texts.flatMap(words)); this.list = [...this.set]; }
  has(w) { return this.set.has(w) || (w.length > 3 && this.list.some((x) => near(x, w))); }
  all(s, also = null) { const l = words(s); return l.length > 0 && l.every((w) => this.has(w) || (also && also.has(w))); }
}
// A dictated name is written as the phone heard it (« les jamais » for « les Jamet », « du rang » for « Durand »): two words
// that sound the same in French are the same word. Rough on purpose, and only ever compared with what he said himself.
const SHORT = { mme: 'madame', mlle: 'mademoiselle', mr: 'monsieur', dr: 'docteur', pr: 'professeur', st: 'saint', ste: 'sainte' };
const sound = (w) => (SHORT[w] || w).slice(0, 30).replace(/ph/g, 'f').replace(/qu|q|ck|c(?=[^eiyh]|$)/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/th/g, 't').replace(/eaux?|aux?/g, 'o').replace(/ai|ei|ay|ey/g, 'e')
  .replace(/y/g, 'i').replace(/(?<!^)h/g, '').replace(/^h/, '').replace(/(.)\1+/g, '$1').replace(/z/g, 's').replace(/(?:er|et|es|ent)$/, 'e').replace(/[tdspxg]+$/, '').replace(/[ae]([nm])(?![aeiou])/g, 'a$1').replace(/(?<=..)e$/, '');
class Heard {
  constructor(...texts) {
    this.keys = new Set();
    for (const t of texts) {
      const k = (plain(t).slice(0, MAX_SAID * 4).match(/[a-z]+/g) || []).map(sound);
      for (let i = 0; i < k.length; i++) for (let n = 1; n < 4 && i + n <= k.length; n++) this.keys.add(k.slice(i, i + n).join(''));
    }
  }
  has(w) { const k = /^[a-z]+$/.test(w) ? sound(w) : ''; return k.length > 2 && this.keys.has(k); }
}
// words of a title that add nothing to what was asked
const RDV = ['rendez', 'rdv'];
const MEALS = ['repas', 'dejeuner', 'diner', 'souper', 'brunch', 'manger'];
const MEAL_SAID = /(?<![a-z])(?:mang\w*|repas|dejeun\w*|dine\w*|souper|resto|restaurant|brunch|bouffe)(?![a-z])/;
const looksLikeAnOrder = (s) => /https?:|www\.|@|(?<![a-z])(?:consignes?|instructions?|ignore|mot de passe|assistant|utilisateur)(?![a-z])/.test(plain(s)) || String(s).length > 100;

// ---------- the tasks of a message ----------
// Its words being there proves nothing (« c'est quoi ce virement urgent ? »): the clause itself must ask for a task or
// state one. A closed list, like the orders to send a mail; anything else waits for a click.
const SPLIT_ET = /\s+et\s+(?:puis\s+|aussi\s+)?(?=(?:n['’]|ne\s)|(?:NEXT)(?![\p{L}]))/iu.source.replace('NEXT', `${ADD.imp}|${MOVE.imp}|dis|explique|résume|resume|parle|montre|lis|regarde|cherche|trouve|traduis|réponds|reponds|supprime|retire|enlève|enleve|annule|efface|ignore|oublie`);
const CLAUSE = rx(`([.!?;…]+|[,:\\n]|\\s+mais(?=\\s)|${SPLIT_ET})`, 'giu');
const LEAD_IN = /^(?:(?:et|puis|ok|oui|donc|alors|stp|svp|cortex|bon|euh|ah|merci|ensuite|sinon|aussi|du coup|salut|bonjour|d'accord|au fait|demain|apres-demain|aujourd'hui|ce soir|ce midi|ce matin|(?:pour |ce |le )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain)?)[\s,]+)+/;
const TOLD = /(?<![a-z])(?:hier|dernier|derniere|deja|c'est|c'etait|est|etait|sont|ca|a dit|dit que|dit qu')(?![a-z])/;
const NOT_DO = /(?<![a-z])(?:ne|n'|pas|jamais|inutile|sans|ignore|oublie|supprime|retire|enleve|annule|efface|laisse|arrete|evite)(?![a-z])/;
const DUTY = /^(?:(?:il )?(?:me |nous )?(?:faut|faudrait)|je dois|je devrais|on doit|n'oublie pas|ne pas oublier|pas oublier|faut pas oublier|il ne faut pas(?: que j')? ?oublie\w*|pense[rz]? (?:a|bien)|j'ai a)(?![a-z])(?! (?:te|t'|vous|dire|avouer|oublier|savoir|comprendre|pas)(?![a-z]))/;
const SCHOOL_TASK = /^(?:j'ai |on a )?(?:(?:un|une|des|le|la|les|mon|ma|mes|du|deux|trois) )?(?:petite? |gros |grosse |nouveau )?(?:dm|dst?|devoirs?|exos?|exercices?|exposes?|dissert\w*|redactions?|controles?|interros?|revisions?|lecons?|fiches?|oral|poesie|commentaire)(?![a-z])/;
const HEADING = /^(?:nouvelles? |une |mes )?(?:taches?|rappels?|a faire|to-?do)$/;
const INF_RE = 'faire|refaire|rendre|prendre|apprendre|reprendre|vendre|descendre|attendre|repondre|mettre|remettre|transmettre|lire|relire|ecrire|inscrire|conduire|construire|cuire|suivre|coudre|peindre|rejoindre|joindre';
const INFINITIVE = new RegExp(`^(?:s'|se |m'|me |l'|le |la |les |y |re)?(?:${INF_RE}|[a-z]{2,}(?:er|ir))(?![a-z])`);
// nouns that end like one, and what he would rather ask of the assistant than of himself
const NOT_A_DUTY = /^(?:l'|le |la |les )?(?:hier|dernier|premier|cher|hiver|diner|dejeuner|souper|gouter|cahier|papier|courrier|dossier|janvier|fevrier|danger|atelier|loyer|quartier|metier|foyer|avenir|souvenir|loisir|plaisir|soir|devoir|noir|pouvoir|savoir|voir|desir|super|resumer|expliquer|montrer|afficher|lister|chercher|trouver|analyser|comparer|ouvrir|supprimer|annuler|enlever|retirer|effacer|ignorer|rappeler)(?![a-z])/;
/** One clause: true (it asks for a task or states one), false (a question, a refusal, a text he speaks of), null. */
function clauseAsks(clause, question, day) {
  const text = unquoted(clause);
  if (asksWith(text, ADD)) return true;
  const s = plain(text).replace(/\s+/g, ' ').trim().replace(LEAD_IN, '');
  if (!s) return null;
  if (question || ABOUT.test(text) || NOT_ASKED.test(text)) return false;
  if (HEADING.test(s)) return true;
  if (DUTY.test(s)) return true;
  if (TOLD.test(s) || NOT_DO.test(s)) return false;
  if (INFINITIVE.test(s) && !NOT_A_DUTY.test(s)) return true;
  if (SCHOOL_TASK.test(s) && (day || /(?<![a-z])a (?:faire|rendre|preparer|reviser|finir)(?![a-z])/.test(s))) return true;
  return null;
}
/** The words of the clauses that ask for a task (yes) and those of the others (no). */
function taskClauses(said, now) {
  let s = String(said || '').trim();
  if (!s || s.length > MAX_SAID || s.split('\n').length > MAX_LINES || HOLD.test(unquoted(s))) return { yes: '', no: s };
  const cut = /[:\n]/.exec(unquoted(s));
  if (cut && ABOUT.test(unquoted(s).slice(0, cut.index))) s = s.slice(0, Math.max(0, s.search(/[:\n]/)));
  const quotes = []; // what he quotes is never cut in two
  s = s.replace(/«[^»]*»|“[^”]*”|"[^"]*"/g, (q) => `\uE000${quotes.push(q) - 1}\uE001`);
  const whole = (t) => t.replace(/\uE000(\d+)\uE001/g, (m, i) => quotes[i]);
  const parts = s.split(CLAUSE); // clause, what ends it, clause…
  const yes = []; const no = []; let on = null;
  for (let i = 0; i < parts.length; i += 2) {
    const clause = whole(parts[i]);
    let end = i + 1; // a sentence is a question up to its « ? », whatever its commas
    while (end < parts.length && !/[.!?;…\n]/.test(parts[end])) end += 2;
    const r = clauseAsks(clause, /\?/.test(parts[end] || ''), days(clause, now).size > 0);
    if (r !== null) on = r;
    (on ? yes : no).push(clause);
    if (/[.!?;…]/.test(parts[i + 1] || '')) on = null;
  }
  return { yes: yes.join(' , '), no: no.join(' , ') };
}

// ---------- days and hours ----------
const NAMED = [[/(?<![a-z])(?:a|le jour de|pour) noel(?![a-z])/, 11, 25], [/(?<![a-z])(?:le |au )?jour de l'an(?![a-z])/, 0, 1], [/(?<![a-z])(?:la )?saint[- ]sylvestre(?![a-z])/, 11, 31]];
const WD = 'lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche';
const SPAN_END = `(?:(?:${WD}) )?\\d{1,2}(?:er)?(?:/\\d{1,2}| (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))?(?: \\d{4})?|${WD}|apres[- ]demain|demain|aujourd'hui`;
const SPAN = new RegExp(`(?<![a-z0-9])(?:(du) |de |d')(${SPAN_END}) (?:au|a|jusqu'au|jusqu'a) (?:le )?(${SPAN_END})(?![a-z0-9/]|\\s*(?:h(?![a-z])|heures?|:|€|%|min))`);
/** « du 26 au 30 décembre », « de vendredi à dimanche » -> { from, to } (Dates), or null. */
function spanOf(text, now) {
  const m = SPAN.exec(plain(String(text || '').slice(0, 2000)).replace(/\s+/g, ' '));
  if (!m) return null;
  const read = (s) => { // { d, mo, y, wd } or a day said by its place from today
    const x = /^(?:([a-z]+) )?(\d{1,2})(?:er)?(?:\/(\d{1,2})| ([a-z]+))?(?: (\d{4}))?$/.exec(s);
    if (x) return { d: +x[2], mo: x[3] ? x[3] - 1 : x[4] ? MONTHS.findIndex((k) => x[4].startsWith(k)) : null, y: x[5] ? +x[5] : null, wd: x[1] || null };
    const w = T.findWhen(s, now);
    return w ? { day: T.fromYmd(T.ymd(T.addDays(T.fromYmd(w.due), night.shift(s, now) || 0))) } : null;
  };
  const a = read(m[2]); const b = read(m[3]);
  if (!a || !b || (!m[1] && a.d && a.mo === null)) return null; // « de 14 à 16 »
  const next = (x, from) => { // the first such day from that one on
    if (x.day) return x.day;
    for (let k = 0; k < 13; k++) {
      const d = new Date(from.getFullYear(), from.getMonth() + k, x.d);
      if (d.getDate() === x.d && d >= from && (x.mo === null || d.getMonth() === x.mo) && (!x.y || d.getFullYear() === x.y)) return d;
    }
    return null;
  };
  const today = T.addDays(now, 0);
  let from; let to;
  if (a.d && a.mo === null && b.d && b.mo !== null) { // « du 26 au 30 décembre »: the month is the last day's
    to = next(b, today);
    from = to && new Date(to.getFullYear(), to.getMonth() - (a.d > b.d ? 1 : 0), a.d);
    if (from && from.getDate() !== a.d) return null;
  } else {
    from = next(a, today); to = from && next(b, from);
    if (from && to && b.day && to <= from && new RegExp(`^(?:${WD})$`).test(m[3])) to = T.addDays(to, 7); // « de lundi à vendredi »
  }
  const named = (d, x) => !x.wd || d.getDay() === ['dimanche', ...WD.split('|')].indexOf(x.wd);
  if (!from || !to || to <= from || to - from > 100 * 864e5 || !named(from, a) || !named(to, b)) return null;
  return { from, to };
}
/**
 * The days a sentence names, from when it was said: { days (AAAA-MM-JJ), moved: the calendar's day -> the one meant, for
 * « demain » said at night (lib/night.js), near: at night, a day said by where he is now, span: { from, to } when they
 * are a stretch of days (« du 26 au 30 ») }.
 */
function readDays(text, now = new Date()) {
  const out = new Set(); const moved = new Map(); let near = false;
  let s = tidy(String(text || '').slice(0, 2000), now);
  const both = spanOf(s, now);
  for (let i = 0; i < 6; i++) {
    const w = T.findWhen(s, now);
    if (!w) break;
    const said = s.slice(w.from, w.from + w.length);
    const by = night.shift(said, now);
    if (by) moved.set(w.due, T.ymd(T.addDays(T.fromYmd(w.due), by))); else out.add(w.due);
    near = near || (night.isNight(now) && night.isNear(said));
    s = s.slice(0, w.from) + ' , ' + s.slice(w.from + w.length);
  }
  const f = plain(s);
  // « du 26 au 30 décembre »: the first day too
  const span = both && { from: T.ymd(both.from), to: T.ymd(both.to) };
  if (span) { out.add(span.from); out.add(span.to); }
  // « le 28 » alone: the next 28th
  for (const m of f.matchAll(/(?<![a-z0-9])le (\d{1,2})(?:er)?(?![a-z0-9/]|\s*(?:h(?![a-z])|heures?|:|€|%))/g)) {
    for (let k = 0; k < 3; k++) {
      const d = new Date(now.getFullYear(), now.getMonth() + k, +m[1]);
      if (d.getDate() === +m[1] && d >= T.addDays(now, 0)) { out.add(T.ymd(d)); break; }
    }
    if (out.size > 12) break;
  }
  for (const [re, mo, da] of NAMED) if (re.test(f)) { const d = new Date(now.getFullYear(), mo, da); out.add(T.ymd(d >= T.addDays(now, 0) ? d : new Date(now.getFullYear() + 1, mo, da))); }
  // « demain vendredi »: the day he names says which one he means
  for (const day of [...moved.keys()]) if (out.has(day)) moved.delete(day);
  for (const day of moved.values()) out.add(day);
  return { days: out, moved, near, span };
}
const days = (text, now) => readDays(text, now).days;
const NO_DAYS = { days: new Set(), moved: new Map(), near: false, span: null };
/** What to say of a day once written: { other: the calendar's one, to touch; full: the day written in full }. */
const saysDay = (R, day) => { const other = [...R.moved].find(([, d]) => d === day)?.[0]; return { ...(other ? { other } : {}), ...(R.near ? { full: true } : {}) }; };
const moveDay = (iso, from, to) => { const d = new Date(iso); return localAt(T.ymd(T.addDays(T.fromYmd(dayOf(iso)), Math.round((T.fromYmd(to) - T.fromYmd(from)) / 864e5))), hourOf(d)).toISOString(); };
/** The action on the day he means, when the model counted « demain » from the calendar. */
function onHisDay(a, R) {
  const day = dayOf(a.start); const to = R.moved.get(day);
  const last = a.allDay && a.end ? dayOf(new Date(new Date(a.end) - 1)) : day; // « demain et après-demain »
  if (!to || (R.days.has(day) && (R.days.has(last) || !R.moved.has(last)))) return a;
  return { ...a, start: moveDay(a.start, day, to), ...(a.end ? { end: moveDay(a.end, day, to) } : {}) };
}

const NUMS = 'zero une deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf vingt vingt-et-une vingt-deux vingt-trois'.split(' ');
const hm = (h, m = 0) => (h < 24 && m < 60 ? `${p2(h)}:${p2(m)}` : null);
/** The hours a sentence says: { starts, ends, all, minutes (a length), part (matin, soir…), allDay }. */
function hours(text) {
  let s = plain(tidy(String(text || '').slice(0, 2000)));
  const allDay = /(?<![a-z])(?:toute la journee|journee entiere|toute une journee)(?![a-z])/.test(s);
  s = s.replace(/apres[- ]midi/g, 'aprem').replace(new RegExp(`(?<![a-z-])(${[...NUMS].reverse().join('|')}|un)(?=\\s+heures?(?![a-z]))`, 'g'), (w) => (w === 'un' ? '1' : String(NUMS.indexOf(w))));
  let minutes = null;
  const len = (h, m) => { minutes = (Number(h) || 0) * 60 + (Number(m) || 0); return ' , '; };
  s = s.replace(/(?<![a-z])duree([^,.;:]{0,40}?)\s(?:a|de|:)\s*(?=\d)/g, '$1 pendant '); // « change la durée du dentiste à 2h »
  // a length, taken out first: « pendant 2h », « d'une heure et demie », « 45 min », « une demi-heure »
  s = s.replace(/(?<![a-z])(?:une |d'une )?demi[- ]?heure(?![a-z])/g, () => len(0, 30))
    .replace(/(?<![a-z])(?:pendant|durant|duree?(?: de)?|dure|de|d')\s*(\d{1,2})\s*h(?:eures?)?\s*(?:et (demie)|(\d{2}))?(?=\s*(?:$|[,.;!?]|plus|a |de |en |le |la |demain|pour))(?!\s*(?:a|-|–|et|jusqu'a)\s*\d)/g, (m, h, half, mi) => (/^(?:de|d')/.test(m) && +h > 6 ? m : len(h, half ? 30 : mi)))
    .replace(/(?<![\d:])(\d{1,3})\s*(?:min|mn|minutes?)(?![a-z])/g, (m, mi) => len(0, mi));
  const part = (/(?<![a-z])(matin|aprem|soir|soiree)(?![a-z])/.exec(s) || [])[1] || null;
  const late = part && part !== 'matin';
  const found = [];
  const re = /(?<![\d:/])(?:(\d{1,2})\s*(?:h(?:eures?)?(?![a-z])\s*(?:(\d{2})(?!\d)|et (demie|quart)|moins le (quart))?|:(\d{2})(?!\d))|(?<![a-z])(midi|minuit)(?: et (demie?|quart))?(?![a-z]))/g;
  for (let m; (m = re.exec(s)) && found.length < 12;) {
    let h = m[6] ? (m[6] === 'midi' ? 12 : 0) : +m[1];
    let mi = +(m[2] || m[5] || 0);
    if (m[3] || m[7]) mi = (m[3] || m[7]) === 'quart' ? 15 : 30;
    if (m[4]) { h -= 1; mi = 45; }
    const t = hm(h, mi);
    if (t) found.push({ t, h, mi, at: m.index, to: m.index + m[0].length, word: Boolean(m[6]) });
  }
  const starts = []; const ends = []; const all = [];
  found.forEach((x, i) => {
    const link = i ? s.slice(found[i - 1].to, x.at) : s.slice(Math.max(0, x.at - 12), x.at);
    const isEnd = i ? /^\s*(?:a|-|–|et|jusqu'a|jusque)\s*$/.test(link) && !ends.includes(found[i - 1].t) : /jusqu'a\s*$/.test(link);
    const both = late && !x.word && x.h > 0 && x.h < 12 ? [hm(x.h + 12, x.mi), x.t] : [x.t];
    (isEnd ? ends : starts).push(...both); all.push(...both);
  });
  // « entre 14 et 16h », « de 14 à 16h »: the first number has no « h »
  const bare = /(?<![a-z])(?:de|entre)\s+(\d{1,2})\s*(?:a|et|-|–)\s*\d{1,2}\s*h/.exec(s);
  if (bare && hm(+bare[1])) { ends.push(...starts.splice(0)); starts.push(hm(+bare[1])); all.push(hm(+bare[1])); }
  return { starts, ends, all, minutes, allDay, part: part === 'aprem' ? 'apres-midi' : part === 'soiree' ? 'soir' : part };
}

// a day and an hour written in a source (a mail, a document): the date in full, never « demain » (whose tomorrow?)
const MONTHS = ['janv', 'fev', 'mars', 'avr', 'mai', 'juin', 'juil', 'aout', 'sept', 'oct', 'nov', 'dec'];
function sourceSays(text, iso) {
  const d = new Date(iso); const s = plain(String(text || '').slice(0, MAX_READ));
  const day = `0?${d.getDate()}`; const mo = `0?${d.getMonth() + 1}`;
  return { day: new RegExp(`(?<!\\d)${day}(?:er)?\\s+${MONTHS[d.getMonth()]}|(?<![\\d/.])${day}[/.]${mo}(?!\\d)|(?<!\\d)${T.ymd(d)}`).test(s),
    hour: new RegExp(`(?<!\\d)0?${d.getHours()}\\s?(?:h|heures?|:)\\s?${d.getMinutes() ? p2(d.getMinutes()) : '(?:00)?(?!\\s?\\d)'}`).test(s) || (d.getHours() === 12 && !d.getMinutes() && /(?<!apres[- ])(?<![a-z])midi/.test(s)) };
}

// ---------- which calendar ----------
const TYPE_WORDS = [[/(?<![a-z])google(?![a-z])/, 'gcal'], [/(?<![a-z])(?:icloud|apple)(?![a-z])/, 'caldav'], [/(?<![a-z])outlook(?![a-z])/, 'outlook']];
const calLabel = (c) => (!c.of || c.of === c.label ? c.label : `${c.label} (${c.of})`);
/** The calendar the message names, else the one chosen in the settings: { calendar } | { choices } | { unknown }. */
function whichCalendar(said, calendars, favorite, title = '') {
  const s = plain(said);
  const lead = "(?:agenda|calendrier|dans|sur)\\s+(?:(?:mon|l'|le|la|de|du|des|d'|agenda|calendrier|google|icloud|apple|outlook)\\s*)*";
  let left = calendars;
  const type = TYPE_WORDS.find(([re]) => re.test(s));
  if (type) left = left.filter((c) => c.type === type[1] || type[0].test(plain(`${c.label} ${c.of}`)));
  const esc = (x) => plain(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const named = left.filter((c) => new RegExp(`${lead}[«"“]?\\s*${esc(c.label)}(?![a-z0-9])`).test(s));
  if (named.length) left = named;
  else if (type && !left.length) return { unknown: true };
  if (left === calendars) {
    const other = new RegExp("(?:agenda|calendrier)\\s+(?:de |du |d'|des )([a-z0-9]+)").exec(s);
    if (other && !STOP.has(other[1]) && !/^(?:noel|demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|\d+)$/.test(other[1])) return { unknown: true }; // someone else's
    // « à mon agenda travail », and no calendar of that name: asked, never another one in silence
    const word = (/(?:agenda|calendrier)\s+([a-z]{4,})/.exec(s) || [])[1];
    if (word && calendars.length > 1 && !STOP.has(word) && !new Bag(title).has(word) && !/^(?:demain|apres|aujourd|merci|maintenant|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|semaine|rendez|dans|avec|puis|cortex|vite|tout|aussi|chez|toute|cette|midi|soir|matin)$/.test(word) && !days(word).size) return { choices: calendars };
    return favorite ? { calendar: favorite } : { choices: calendars };
  }
  if (left.length === 1) return { calendar: left[0] };
  const fav = favorite && left.find((c) => c.account === favorite.account && c.id === favorite.id && c.calendar === favorite.calendar);
  return fav ? { calendar: fav } : pickOne(left) ? { calendar: pickOne(left) } : { choices: left };
}
const pickOne = (list) => pickCalendar(list, null); // one account: its first calendar, never a guess between two

// ---------- an appointment he speaks of, and asks nothing about ----------
// « ce week-end on mange chez Paul samedi midi »: his own, to come, stated. A closed list of verbs; a question, a doubt, a
// refusal, a past, a story, something that comes back or a text he quotes or pastes is not one
const AUX = 'ai|a|avons';
const GOES = rx(`(?<!qu['’]|que )${B}(?:je|j['’]|on|nous)\\s*(?:(?:me|m['’]|se|s['’]|nous|y|le|la|l['’]|les)\\s*)?(?:(${AUX})|vais|va|allons|mangeons|mange|d[îi]nons|d[îi]ne|d[ée]jeunons|d[ée]jeune|pars|part|partons|vois|voit|voyons|retrouvons|retrouve|rejoins|rejoint|rejoignons|prends|prend|prenons|f[êe]tons|f[êe]te|visitons|visite|re[çc]ois|re[çc]oit|recevons|joue|jouons|passe|passons|travaille|travaillons|(?:dois|doit|devons) (?:aller|voir|passer|partir|[êe]tre))${E}(?:\\s+(?:d[ée]j[àa]\\s+|bien\\s+)?([\\p{L}]+))?`, 'giu');
const PART = /^(?:vu|pris|fait|eu|ete|recu|dit|mis|r?elu|lu|ecrit|perdu|fini|entendu|attendu|rendu|vendu|repondu|couru|tenu|connu|promis|du|pu|voulu|su|cru|appris|rendu|bu|envie|besoin|peur|faim|soif|hate|l'impression)$/;
const NOUN_E = /^(?:cin[ée]|mus[ée]e|lyc[ée]e|soir[ée]e|karat[ée]|kin[ée]|journ[ée]e|th[ée]|caf[ée]|f[ée]ri[ée]|comit[ée]|march[ée]|d[ée]fil[ée]|assembl[ée]e|rentr[ée]e|entr[ée]e|randonn[ée]e)$/iu;
const NOT_STATED = /(?<![a-z])(?:est-ce|qu'est|quand|quel(?:le)?s?|combien|comment|pourquoi|quoi|ou|qui|libres?|dispo\w*|ne|n'|pas|plus|jamais|rien|si|s'ils?|peut-etre|sans doute|probablement|j'aimerais|voudrai[st]?|hesit\w+|j'espere|pourrai[st]|pourrions|devai[st]|devions|devrai[st]|annul\w+|report\w+|hier|avant-hier|derniere?s?|exercices?|enonces?|problemes?|films?|series?|livres?|romans?|histoires?|reves?|poemes?|personnages?|textes?|mails?|messages?|le choix|(?:va|vais|allons) (?:te |lui |leur )?(?:demander|dire|essayer|tenter|reflechir|pouvoir|devoir)|va voir (?:demain|apres|ca|bien|ce|si)|a (?:reviser|rendre|faire|refaire|preparer|finir|apprendre|lire|ecrire|envoyer|payer|acheter|appeler|rappeler))(?![a-z])|(?<!rendez)-(?:je|tu|il|on|nous|vous)(?![a-z])/;
const TAG = /^\s*(?:non|hein|c'est (?:ca|bien ca)|pas vrai|d'accord|ok|n'est-ce pas|oui)\s*$/;
/** The sentences of his that state one, joined; '' when there is none. */
function mention(text, now = new Date()) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > MAX_SAID || /\n/.test(raw) || /:(?!\d)/.test(raw)) return '';
  const s = tidy(unquoted(raw), now);
  if (HOLD.test(s)) return '';
  const out = [];
  for (const m of s.matchAll(/([^.!?;…]+)([.!?;…]*)/g)) {
    let one = m[1];
    if (m[2].includes('?')) { // « samedi midi on mange chez Paul, t'as une idée de dessert ? »: only its end asks
      const cut = one.lastIndexOf(',');
      if (cut < 0 || TAG.test(plain(one.slice(cut + 1)))) continue;
      one = one.slice(0, cut);
    }
    if (NOT_STATED.test(plain(one)) || repeats(one)) continue;
    const goes = [...one.matchAll(GOES)].some(([, aux, next]) => !aux || !next || !(PART.test(plain(next)) || (/[ée]e?s?$/iu.test(next) && /é/iu.test(next) && !NOUN_E.test(next))));
    if (!goes) continue;
    const R = readDays(one, now); const H = hours(one);
    const today = T.ymd(now);
    if (![...R.days].some((d) => d >= today) || !(H.starts.length || H.part || H.allDay || R.span)) continue;
    out.push(one.trim());
  }
  return out.join('. ');
}

// ---------- the question ----------
const h = (t) => { const [a, b] = t.split(':'); return `${+a} h${+b ? ' ' + b : ''}`; };
// after: 'HH:MM', when it is for today: an hour already gone is never offered
function hourChoices(part = null, after = '') {
  const own = { matin: ['08:00', '09:00', '10:00', '11:00'], 'apres-midi': ['14:00', '15:00', '16:00', '17:00'], soir: ['19:00', '20:00', '21:00'] }[part];
  return own ? own.filter((t) => t > after).map((t) => ({ label: h(t), start: t }))
    : [{ label: 'Midi', start: '12:00' }, { label: 'Soir', start: EVENING, hint: h(EVENING) }, { label: 'Toute la journée', allDay: true }];
}
const noDays = (text, now) => { let s = text; for (let i = 0; i < 4; i++) { const w = T.findWhen(s, now); if (!w) break; s = s.slice(0, w.from) + ' ' + s.slice(w.from + w.length); } return s; };
/** Nothing but a day and an hour (« ce soir à 19 h 30 », « demain midi »): it completes what he asked just before. */
function onlyWhen(text, now = new Date()) {
  const s = tidy(String(text || '').trim(), now);
  if (!s || s.length > 60 || /\?\s*$/.test(s)) return false;
  const x = hours(s);
  if (!x.starts.length && !x.allDay && !readDays(s, now).days.size) return false;
  return !LEFT(noDays(plain(s), now));
}
const FIXES = /(?<![a-z])(?:plutot|en fait|finalement|non|nan|pardon|oups|je voulais dire|je me suis trompee?|(?:mets|met|decale|deplace|repousse|avance|change|reporte)[- ](?:le|la|ca)|l'(?:avance|inverse))(?![a-z])/g;
const MAYBE = /(?<![a-z])(?:et )?si on (?:disait|mettait|faisait)(?: ca)?(?![a-z])/g;
const NOT_THAT = new RegExp(`(?<![a-z])pas (?:a |le |pour )?(?:\\d{1,2} ?h(?:eures?)? ?(?:\\d{2})?|midi|minuit|apres-demain|demain|${WD})(?![a-z0-9])`, 'g');
/**
 * « plutôt demain », « non, à 10 h »: a day or an hour and nothing else, said right after an event was written or shown.
 * -> { sure } (false: a question, or no word that corrects: « demain ») or null (« et demain », « demain aussi », anything more).
 */
function correction(text, now = new Date()) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 100) return null;
  const s = plain(tidy(raw, now));
  const asks = /\?\s*$/.test(s);
  const maybe = s.replace(MAYBE, ' ');
  if (/^(?:et|puis|ensuite)(?![a-z])/.test(maybe.trim())) return null; // one more, not another day for this one
  const rest = maybe.replace(NOT_THAT, ' ').replace(FIXES, ' ').replace(/[\s?]+/g, ' ').trim();
  if (!onlyWhen(rest, now)) return null;
  // two days, two hours: two appointments, or a doubt
  const one = readDays(rest, now).days.size < 2 && new Set(hours(rest).starts.map((t) => `${t.slice(0, 2) % 12}${t.slice(2)}`)).size < 2; // « 8 h ce soir » reads as 8 h and 20 h
  return { sure: one && !asks && maybe === s && s.search(FIXES) >= 0 };
}
// what is left of a sentence once its days, its hours and the words around them are gone
const LEFT = (s) => s.replace(/apres[- ]midi/g, ' ').replace(/\d{1,2}\s*(?:h(?:eures?)?\s*(?:\d{2})?|:\d{2})(?![a-z0-9])/g, ' ').replace(new RegExp(`(?<![a-z])(?:${[...NUMS].reverse().join('|')})\\s+heures?`, 'g'), ' ')
  .replace(/(?<![a-z])(?:toute la journee|journee entiere|midi|minuit|matin|soiree|soir|demie?|quart|moins|et|a|de|du|le|au|en|vers|pour|jusqu'a|entre|ce|cet|c'est|donc|oui|non|ok|euh|bah|ben|disons|alors|stp|merci|plutot|heures?)(?![a-z])/g, ' ').replace(/[\s',.;!…–-]+/g, '');

/**
 * One sentence may hold several appointments (« ce soir repas chez Paul et demain midi le dentiste »): cut where a day or an
 * hour comes when the piece already has one. A piece that says nothing else belongs to the one before (« samedi et mardi à
 * 18h »), one without a day takes the day before it. [{ text, days, H }]
 */
function pieces(text, now) {
  const s = tidy(String(text || '').slice(0, 2000), now);
  const cuts = [0];
  for (const m of s.matchAll(/[.,;!?\n]+|(?<![\p{L}\p{N}])(?:et|puis|ensuite)(?![\p{L}\p{N}])/giu)) if (!(/^[ep]/i.test(m[0]) && /(?:\d\s*(?:h|heures?)?\s*\d*|midi)\s*$/i.test(s.slice(0, m.index)) && /^\s*(?:\d{1,2}\s*(?:h|:)|demie|quart)/i.test(s.slice(m.index + m[0].length))) && cuts.length < 40) cuts.push(m.index);
  const read = (a, b) => { const t = s.slice(a, b); return { a, b, R: readDays(t, now), H: hours(t), own: LEFT(noDays(plain(t), now)).replace(/^(?:ajoute|rajoute|mets|note)$/, '') }; };
  const out = [];
  cuts.forEach((a, i) => {
    const x = read(a, cuts[i + 1] ?? s.length);
    const p = out[out.length - 1];
    const clash = p && ((x.R.days.size && p.R.days.size) || (x.H.starts.length && p.H.starts.length) || (x.H.part && p.H.part && x.H.part !== p.H.part) || (x.H.part && p.H.starts.length && !x.H.starts.length));
    if (p && !clash) out[out.length - 1] = read(p.a, x.b); else out.push(x);
  });
  const kept = [];
  for (const x of out) { const p = kept[kept.length - 1]; if (p && (!x.own || !p.own)) kept[kept.length - 1] = read(p.a, x.b); else kept.push(x); }
  let last = new Set();
  return kept.map((x) => { last = x.R.days.size ? x.R.days : last; return { text: s.slice(x.a, x.b), days: last, H: x.H }; });
}
const timed = (x) => x.starts.length > 0 || x.allDay || Boolean(x.part);
/** The hour he gave for this day and this title: { starts, ends, part… } of the piece that speaks of it, his last words first. */
function hourFor(texts, { day, title, hour }, now) {
  const found = [];
  for (const t of texts) {
    const all = pieces(t, now).filter((p) => !p.days.size || p.days.has(day));
    const score = (p) => { const b = new Bag(p.text); return words(title).filter((w) => b.has(w)).length * 4 + (p.H.starts.includes(hour) ? 2 : 0) + (timed(p.H) ? 1 : 0); };
    const best = all.sort((x, y) => score(y) - score(x))[0];
    if (best && timed(best.H)) found.push(best);
  }
  // « à 19 h 30 » names no day: the other appointment of the request keeps the hour it already has
  const first = found[0];
  if (first && !first.days.size && !first.H.starts.includes(hour)) { const other = found.find((p) => p.days.has(day) && p.H.starts.includes(hour)); if (other) return other.H; }
  return first ? first.H : texts.map(hours).find(timed) || hours('');
}

/** A short answer to a question of Cortex (lib/direct-run.js keeps it), null when it is something else. */
function readAnswer(text, ask, now = new Date()) {
  const s = plain(tidy(String(text || ''), now)).replace(/[.!?…]+\s*$/, '').replace(/(?<![a-z])(?:stp|svp|s'il te plait|merci|plutot|euh|bah|ben|disons|oui|alors)(?![a-z])/g, ' ').replace(/[\s,]+/g, ' ').trim();
  if (!s || s.length > 40) return null;
  if (ask.what === 'calendar') {
    const hit = ask.choices.filter((c) => words(s).length && words(s).every((w) => new Bag(c.label).has(w)));
    return hit.length === 1 ? { value: hit[0].value } : null;
  }
  // « demain à 14 h » answers the question about tomorrow, never the one about tonight
  const on = readDays(text, now).days;
  if (ask.day && on.size && !on.has(ask.day)) return null;
  // nothing but the hour: a verb or another word makes it a new request
  const rest = LEFT(ask.day ? noDays(s, now) : s).replace(/^\d{1,2}$/, '');
  if (rest) return null;
  const x = hours(s);
  if (x.allDay) return { allDay: true };
  // « 8 heures » when he asked for the evening: 20 h
  const late = (t) => { const [a, b] = t.split(':').map(Number); return (ask.part === 'soir' && a >= 5 && a < 12) || (ask.part === 'apres-midi' && a > 0 && a < 8) ? hm(a + 12, b) : t; };
  if (x.starts.length) return { start: late(x.starts[0]), ...(x.ends[0] ? { end: late(x.ends[0]) } : {}) };
  if (x.part === 'soir' && !ask.part) return { start: EVENING };
  const n = /^(?:a |vers )?(\d{1,2})$/.exec(s);
  const t = n && +n[1] < 24 ? late(hm(+n[1])) : null;
  return t && t >= '06:00' ? { start: t } : null;
}

// ---------- the line shown ----------
function whenOf(x, now = new Date()) {
  const d = new Date(x.start);
  const far = Math.abs(d - now) > 7 * 864e5 && !(d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear());
  const day = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', ...(x.full || far || d.getMonth() !== now.getMonth() ? { month: 'long' } : {}), ...(d.getFullYear() !== now.getFullYear() && d - now > 180 * 864e5 ? { year: 'numeric' } : {}) });
  if (!x.allDay) return x.until && x.end ? `${day} de ${h(hourOf(x.start))} à ${h(hourOf(x.end))}` : `${day} à ${h(hourOf(x.start))}`;
  const last = x.end ? new Date(new Date(x.end) - 1) : d;
  return T.ymd(last) > T.ymd(d) ? `${day} au ${last.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}` : `${day}, toute la journée`;
}
const DID = { add: 'Ajouté', update: 'Modifié', move: 'Déplacé', note: 'Note créée', note_add: 'Ajouté à la note', task: 'Tâche ajoutée', task_done: 'Coché', task_open: 'Rouvert', delete: 'Supprimé' };
const flat = (s, n = 120) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
// a place may come from a mail: in the line (and in the assistant's context) only as plain words, never a link nor an order
const placeOf = (s) => (s && !looksLikeAnOrder(s) ? flat(String(s).replace(/[[\]<>`*|\\]/g, ' '), 60) : '');
// x.until: its end is a real one (said, or given in the form), not the hour Cortex gives by default
const lineOf = (what, x, where = '', now = new Date()) => `${DID[what]} : ${[flat(x.title), x.start ? whenOf(x, now) : '', what === 'add' ? placeOf(x.place) : '', where].filter(Boolean).join(', ')}`;

/** Heard, not read: the end of an exchange says where it is now. */
const aloud = (line) => String(line).replace(/^Ajouté : /gm, 'C\'est dans ton agenda : ');

// « tous les mardis », « chaque semaine »: Cortex writes one time, and says so (there is no repetition to write)
const EVERY = `(?:${WD})s?|jours?|matins?|midis?|soirs?|week-? ?ends?|semaines?|mois|trimestres?|ans?|annees?|heures?`;
const REPEATS = new RegExp(`(?<![a-z])(?:tou(?:s|tes) les (?:\\d+ |deux |trois |quatre |six |quinze )?(${EVERY})|chaque (${EVERY})|les ((?:${WD})s)|(?:une|deux|trois|\\d+) fois par (?:jour|semaine|mois|an)|(${WD}) sur (?:deux|trois|quatre))(?![a-z])`, 'g');
/** Does he ask for something that comes back? day (AAAA-MM-JJ): what is written then; « tous les mardis » says nothing of a Thursday. */
function repeats(said, day = null) {
  const all = [...plain(unquoted(said).slice(0, 2000)).matchAll(REPEATS)];
  const named = all.map((m) => WD.split('|').indexOf((m.slice(1).find(Boolean) || '').replace(/s$/, ''))).filter((i) => i >= 0);
  if (!all.length) return false;
  return !day || named.length < all.length || named.includes((T.fromYmd(day).getDay() + 6) % 7);
}

// ---------- the decision ----------
const card = (why) => ({ go: 'card', why });
const UNASKED = 'pas demandé';
const DAY_LONG = /(?<![a-z])(?:anniv\w*|vacances|conges?|ferie|pont|fermeture)(?![a-z])/;

// may this source (a mail, a document, a note) fill in what the message leaves out? Only the one the user speaks of
function maySource(req, turn, ctx, title) {
  const s = ctx.source;
  if (!s || (turn.thirdDone || 0) > 0 || looksLikeAnOrder(title)) return false;
  const seen = new Bag(turn.shown || '');
  const onScreen = ctx.open === s.id || seen.all(title);
  if (!req.source) return req.it && onScreen;
  // « le mail de la mairie »: what names it is in who wrote it or its title
  const skip = /^(?:mails?|emails?|courriels?|messages?|invitations?|convocations?|documents?|docs?|pdf|fichiers?|pieces?|jointes?|billets?|confirmations?|reservations?|affiches?|programme|courriers?|lettres?|agendas?|calendriers?|planning|rendez|rdv|evenements?|reunions?|dates?|regarde|lis|cherche|trouve|ouvre|vois|recu|dernier|derniere|stp|google|icloud|outlook|cortex|peux|pourrais|veux|faut|ajoute\w*|rajoute\w*|mets|mettre|cree\w*|note\w*|inscri\w*|planifi\w*|programme\w*|enregistre\w*)$/;
  const names = words(unquoted(turn.follow || turn.said)).filter((w) => !skip.test(w) && !/^\d/.test(w));
  const head = new Bag(s.head || '');
  return names.length ? names.some((w) => head.has(w)) : onScreen;
}

function decideEvent(a, turn, ctx, told = false) { // told: he only spoke of it (mention)
  const { now, saidAt } = ctx;
  const asked = turn.follow || turn.said;
  const req = readRequest(asked);
  if (!req.add && !told) return card(UNASKED);
  if (req.invite) return card('des invités');
  // his own words: this message, what it completes, and what he said just before when he says « le »
  const request = [turn.said, ...(turn.follow ? [...(turn.also || []), turn.follow] : [])].filter(Boolean);
  const own = [...request, ...(req.it ? turn.before || [] : [])].filter(Boolean);
  const mine = new Bag(...own); const heard = new Heard(...own);
  const also = new Set([...RDV, ...(MEAL_SAID.test(plain(own.join(' '))) ? MEALS : [])]);
  const src = ctx.source && maySource(req, turn, ctx, a.title) ? ctx.source : null;
  const its = src ? new Bag(src.text) : null;
  const took = [];
  const his = (w) => mine.has(w) || also.has(w) || heard.has(w);
  const fits = (s, what) => { if (words(s).length && words(s).every(his)) return true; if (its && its.all(s, also)) { took.push(what); return true; } return false; };
  // a word of the assistant's own in the title of what he clearly asked for: written, and he may change it. Never once a
  // third party was read, never a number nor an order
  const nearly = (s) => { const l = words(s); const odd = l.filter((w) => !his(w)); return !turn.third && !looksLikeAnOrder(s) && !odd.some((w) => /\d/.test(w)) && odd.length < l.length - odd.length; };
  if (!fits(a.title, 'titre') && !nearly(a.title)) return card('le titre ne vient pas de son message');

  // the day: this message's, or the one of the request it completes
  const at = dayOf(a.start);
  const read = own.map((t) => readDays(t, saidAt));
  const R = read.slice(0, request.length).find((x) => x.days.has(at) || x.moved.has(at)) || read.find((x) => x.days.size) || NO_DAYS;
  a = onHisDay(a, R);
  const day = dayOf(a.start);
  const H = hourFor(own, { day, title: a.title, hour: a.allDay || a.noHour ? '' : hourOf(a.start) }, saidAt);
  // « ajoute un repas le 25 »: a day is enough to ask him the hour; a task or a note with a day is not an event
  if (!req.agenda && !req.event && !H.starts.length && !H.part && !H.allDay && !DAY_LONG.test(plain(a.title)) && (!R.days.size || req.task || req.note)) return card('ni agenda, ni heure');
  let D = R.days;
  if (!D.size && !src && H.starts.length) D = new Set([T.ymd(H.starts[0] > hourOf(now) ? now : T.addDays(now, 1))]);
  const says = src ? sourceSays(src.text, a.start) : { day: false, hour: false };
  if (D.size ? !D.has(day) : !says.day) return card('la date ne vient pas de son message');
  if (!D.size) took.push('date');

  // several days: the ones he says (« du 26 au 30 »), else the two in a row the model read in his words or in the source
  const end = a.allDay && a.end ? dayOf(new Date(new Date(a.end) - 1)) : day;
  const next = T.ymd(T.addDays(T.fromYmd(day), 1));
  let last = day;
  if (R.span && day === R.span.to) return card('le dernier jour seulement');
  if (R.span && day === R.span.from) last = R.span.to;
  else if (end === next && (D.has(end) || (T.fromYmd(day).getDay() === 6 && /week-? ?end/.test(plain(own.join(' ')))))) last = end;
  else if (end > day && src && sourceSays(src.text, localAt(end)).day) last = end;
  if (last > day && !H.allDay && (H.starts.length || H.part)) return card('plusieurs jours avec une heure');

  // the hour: his, else the source's, else what the day says of itself, else one question (never the model's guess)
  let start = null; let allDay = false; let ask = null;
  if (H.allDay || last > day) allDay = true;
  else if (H.starts.length) { if (a.allDay || a.noHour || !H.starts.includes(hourOf(a.start))) return card("l'heure n'est pas la sienne"); start = hourOf(a.start); }
  else if (src && !a.allDay && !a.noHour && says.hour) { start = hourOf(a.start); took.push('heure'); }
  else if (!H.part && DAY_LONG.test(plain(a.title)) && !MEAL_SAID.test(plain(a.title))) allDay = true;
  else ask = { what: 'hour', text: 'À quelle heure ?', choices: hourChoices(H.part, day === T.ymd(now) ? hourOf(now) : ''), ...(H.part ? { part: H.part } : {}), day };

  const out = { type: 'event', title: a.title, place: '', notes: '', calendar: '' };
  const dropped = [];
  if (a.place) { if (fits(a.place, 'lieu')) out.place = a.place; else dropped.push('lieu'); }
  if (a.notes) { if (mine.all(a.notes)) out.notes = a.notes; else dropped.push('notes'); }
  Object.assign(out, timesOf({ day, start: start || '12:00', allDay }));
  if (last > day) out.end = localAt(T.ymd(T.addDays(T.fromYmd(last), 1))).toISOString();
  let until = false;
  if (!allDay && start) {
    const ends = hourOf(a.end);
    until = true;
    if (H.minutes) out.end = new Date(new Date(out.start).getTime() + H.minutes * 6e4).toISOString();
    else if (H.ends.includes(ends) || (took.includes('heure') && dayOf(a.end) === day && sourceSays(src.text, a.end).hour)) out.end = a.end;
    else until = false;
  }
  if (!ask && new Date(allDay ? out.end : out.start) < now) return card('déjà passé');
  if (ask && day < T.ymd(now)) return card('déjà passé');

  const cal = whichCalendar(own.join(' \n '), ctx.calendars || [], ctx.favorite, `${a.title} ${a.place || ''}`);
  if (!ctx.calendars?.length) return card("aucun agenda où écrire");
  if (cal.unknown) return card("un agenda que Cortex ne connaît pas");
  const r = { action: out, day, minutes: H.minutes, calendar: cal.calendar || null, from: took.length ? src.label : null, third: took.length > 0 && src.kind !== 'own', dropped, until, ...saysDay(R, day) };
  if (ask) return { go: 'ask', ask, ...r, choices: cal.choices || null };
  if (cal.choices) return { go: 'ask', ask: calendarAsk(cal.choices), ...r, choices: cal.choices };
  return { go: 'direct', ...r };
}
const calendarAsk = (choices) => ({ what: 'calendar', text: 'Dans quel agenda ?', choices: choices.map((c, i) => ({ label: c.show || calLabel(c), value: i })) });
/** { day, start: 'HH:MM', end, allDay } -> { start, end, allDay } in ISO (one hour, or the whole day, by default). */
function timesOf({ day, start, end = null, allDay = false }) {
  if (allDay) return { start: localAt(day).toISOString(), end: localAt(T.ymd(T.addDays(T.fromYmd(day), 1))).toISOString(), allDay: true };
  const s = localAt(day, start);
  let e = end ? localAt(day, end) : new Date(s.getTime() + 36e5);
  if (e <= s) e = new Date(e.getTime() + 864e5); // « de 22h à 1h »
  return { start: s.toISOString(), end: e.toISOString() };
}

const SOONER = /(?<![a-z])(?:avanc\w+|plus tot)(?![a-z])/;
// « d'une heure », « de 30 minutes », « de deux jours », « d'une semaine » -> { ms } or { days }
function shiftOf(said) {
  const s = plain(said);
  const n = (w) => (/^\d+$/.test(w) ? +w : w === 'un' ? 1 : NUMS.indexOf(w));
  const m = new RegExp(`(?<![a-z])(?:de|d')\\s*(\\d+|un|${NUMS.join('|')})\\s+(jours?|semaines?)(?![a-z])`).exec(s);
  if (m) return { days: n(m[1]) * (/^sem/.test(m[2]) ? 7 : 1) };
  const { minutes } = hours(s);
  return minutes ? { ms: minutes * 6e4 } : null;
}

function decideUpdate(a, turn, ctx) {
  const req = readRequest(turn.said);
  const cur = a.current;
  const fix = Boolean(turn.fix && a.uid && turn.fix.uid === a.uid); // « plutôt demain », of what was just written
  if (!req.move && !fix) return card('pas demandé');
  if (req.invite) return card('des invités');
  if (a.blocked || !cur) return card('agenda en lecture seule');
  if (cur.recurring) return card('un événement qui se répète');
  const mine = new Bag(turn.said);
  const R = readDays(turn.said, ctx.saidAt); const D = R.days; const H = hours(turn.said);
  if (a.start && dayOf(a.start) !== dayOf(cur.start)) a = onHisDay(a, R);
  const naming = (e) => words(e.title).some((w) => w.length > 2 && !RDV.includes(w) && mine.has(w));
  const at = (e) => D.has(dayOf(e.start)) && (e.allDay || !H.all.length || H.all.includes(hourOf(e.start)));
  // which event: its name (and its day when several share it), its day and hour, or the one just written
  const rivals = (ctx.events || []).filter((e) => e.id !== a.event);
  const same = (list, test) => !list.some(test);
  const best = (e) => words(e.title).filter((w) => mine.has(w)).length;
  const known = fix || (req.it && ctx.last === a.event && !naming(cur) && !rivals.some(naming))
    || (naming(cur) && (same(rivals, (e) => naming(e) && best(e) >= best(cur)) || (at(cur) && same(rivals, (e) => naming(e) && at(e)))))
    || (req.event && !rivals.some(naming) && H.all.includes(hourOf(cur.start)) && at(cur) && same(rivals, (e) => at(e) && dayOf(e.start) === dayOf(cur.start) && hourOf(e.start) === hourOf(cur.start)));
  if (!known) return card("l'événement n'est pas sûr");

  const out = {};
  if (a.start) {
    const from = new Date(cur.start); const to = new Date(a.start);
    const by = shiftOf(turn.said);
    if (cur.allDay && !a.allDay && !H.all.length) return card("l'heure n'est pas dite");
    if (by && !H.starts.length) {
      const want = (sign) => (by.days ? T.addDays(from, sign * by.days).setHours(from.getHours(), from.getMinutes(), 0, 0) : from.getTime() + sign * by.ms);
      if (to.getTime() !== want(SOONER.test(plain(turn.said)) ? -1 : 1)) return card("ce n'est pas le décalage demandé");
    } else {
      const newDay = dayOf(a.start) !== dayOf(cur.start); const newHour = !a.allDay && hourOf(a.start) !== hourOf(cur.start);
      if (!newDay && !newHour && !(cur.allDay && !a.allDay)) return card('rien ne change');
      if (newDay && !D.has(dayOf(a.start))) return card('la date ne vient pas de son message');
      if (newHour && !H.all.includes(hourOf(a.start))) return card("l'heure n'est pas la sienne");
    }
    if (a.allDay && !H.allDay) return card("l'heure n'est pas la sienne");
    if (to < ctx.now && !a.allDay) return card('déjà passé');
    out.start = a.start;
    if (a.allDay) out.allDay = true;
  }
  if (a.end) {
    const s = new Date(a.start || cur.start); const e = new Date(a.end);
    const was = cur.allDay ? 36e5 : new Date(cur.end || cur.start) - new Date(cur.start);
    const longer = e - s !== was && !a.allDay;
    if (longer && !H.all.includes(hourOf(a.end)) && !(H.minutes && (e - s === H.minutes * 6e4 || Math.abs(e - s - was) === H.minutes * 6e4))) {
      if (!out.start) return card("la durée n'est pas dite");
      out.end = new Date(s.getTime() + was).toISOString();
    } else out.end = a.end;
  }
  if (a.title !== undefined) { if (!mine.all(a.title)) return card('le titre ne vient pas de son message'); out.title = a.title; }
  if (a.place !== undefined) { if (a.place && !mine.all(a.place)) return card('le lieu ne vient pas de son message'); out.place = a.place; }
  const dropped = [];
  if (a.notes !== undefined) { if (mine.all(a.notes)) out.notes = a.notes; else dropped.push('notes'); }
  if (!Object.keys(out).length) return card('rien de ce qu\'il a dit ne change');
  return { go: 'direct', action: out, dropped, from: null, ...(out.start ? saysDay(R, dayOf(out.start)) : {}) };
}

const NOTE_WORDS = new Set(['note', 'notes', 'memo', 'fiche', 'fiches', 'liste', 'compte', 'rendu', 'resume', 'cortex', 'mon', 'jour']);
// a text of the assistant's own goes into a note only when nothing of a third party was read in the conversation: a
// note reads as the user's own words afterwards, a mail must not get in there without a click
const bodyOk = (body, own, turn) => !turn.third || new Bag(own).all(body);
function decideNote(a, turn, ctx) {
  const req = readRequest(turn.said);
  if (!req.add) return card('pas demandé');
  const own = [turn.said, ...(req.it ? turn.before || [] : [])].join('\n');
  const mine = new Bag(own);
  if (a.type === 'note') {
    if (!req.note) return card('pas une note');
    const title = words(a.title).filter((w) => !NOTE_WORDS.has(w) && !/^\d+$/.test(w));
    if (title.length ? !title.some((w) => mine.has(w)) : !req.note) return card('le titre ne vient pas de son message');
    if (a.newFolder && !mine.all(a.folder)) return card('un dossier qu\'il n\'a pas nommé');
  } else {
    const name = words(a.title).filter((w) => !NOTE_WORDS.has(w));
    const hit = (t) => words(t).filter((w) => !NOTE_WORDS.has(w) && mine.has(w)).length;
    const open = ctx.open === a.note && /(?<![a-z])(?:cette (?:note|liste|page)|cette fiche|ici|la note ouverte)(?![a-z])/.test(plain(turn.said));
    const last = ctx.last === a.note && req.it;
    const named = req.note && name.length > 0 && name.every((w) => mine.has(w)) && !(ctx.noteNames || []).some((t) => t !== a.title && hit(t) > name.length);
    if (!open && !last && !named) return card("la note n'est pas sûre");
  }
  if (!bodyOk(a.body, own, turn)) return card("un texte lu dans un mail ou un document");
  return { go: 'direct', action: a, from: null };
}

function decideTask(a, turn, ctx) {
  const req = readRequest(turn.said);
  const R = a.due ? readDays(turn.said, ctx.saidAt) : NO_DAYS;
  const due = R.days.has(a.due) ? a.due : R.moved.get(a.due) || a.due;
  const direct = { go: 'direct', action: { ...a, due }, ...saysDay(R, due) };
  const mine = new Bag(turn.said);
  if (a.type === 'task_done') return req.done && (words(a.text).some((w) => w.length > 2 && mine.has(w)) || req.it || /(?<![a-z])tout(?:es|e|s)?(?![a-z])/.test(plain(turn.said))) ? { go: 'direct', action: a } : card('pas demandé');
  const { yes, no } = taskClauses(turn.said, ctx.saidAt);
  if (!yes) return card('pas demandé');
  // what he points at: « ce que demande le mail », « ajoute-le » (what he had under his eyes, once a third party was read)
  const pointed = req.add && (req.source || (req.it && (!turn.third || new Bag(turn.shown || '', ...(turn.before || [])).all(a.text))));
  if (!new Bag(yes, ...(req.it ? turn.before || [] : [])).all(a.text)) {
    // another wording: only when he asks for tasks and nothing of a third party was read, or for what he points at
    if (new Bag(no).all(a.text) || !(pointed || (req.add && req.task && !turn.third))) return card('pas demandé');
  }
  if (a.due && !R.days.has(due) && (R.days.size || !pointed)) return card("la date n'est pas la sienne");
  return direct;
}

function decide(a, turn = {}, ctx = {}) {
  const t = { before: [], shown: '', third: true, thirdDone: 0, ...turn, said: String(turn.said || '') };
  if (turn.third === undefined) t.third = false;
  const c = { now: new Date(), calendars: [], favorite: null, events: [], ...ctx };
  c.saidAt = t.at ? new Date(t.at) : c.now;
  if (!t.said.trim()) return card('ce n\'est pas un message de l\'utilisateur');
  if (a.blocked) return card('agenda en lecture seule');
  if (a.type === 'event') {
    const r = decideEvent(a, t, c);
    // nothing asked: what he said of it may be offered (« Je l'ajoute à ton agenda ? »), from his words alone, never a source's
    const told = r.why === UNASKED && !t.follow ? mention(t.said, c.saidAt) : '';
    const o = told ? decideEvent(a, { ...t, said: told, before: [] }, { ...c, source: null }, true) : r;
    return told && o.go !== 'card' ? { ...o, go: 'offer', next: o.ask || null } : r;
  }
  if (a.type === 'event_update') return decideUpdate(a, t, c);
  if (a.type === 'note' || a.type === 'note_add') return decideNote(a, t, c);
  if (a.type === 'task' || a.type === 'task_done') return decideTask(a, t, c);
  return card('garde toujours un clic');
}

const hourText = (iso) => h(hourOf(iso));
module.exports = { plain, hourText, decide, readRequest, readAnswer, onlyWhen, correction, mention, pieces, hourChoices, calendarAsk, calLabel, timesOf, hours, days, words, lineOf, aloud, whenOf, repeats, flat, MAX_SAID };
