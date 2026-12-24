// « un rendez-vous chez le dentiste mardi à 10h »: what is left of « Ajoute un rendez-vous… » when the dictation started by
// Siri eats the first word (seen on a real iPhone). By Siri only (lib/siri.js), such a sentence is worth the order it
// lost. Closed on purpose: an appointment, its name, one day, one sure hour, and nothing else at all. Anything more (a
// question, a past, a condition, someone else's appointment, a second request) and nothing changes: Cortex asks, as before.
// The rest is still decided by lib/direct.js, on these very words: the title, the day, the hour, a guest, « Annuler ».
// Pure, bounded: 200 characters at most.
'use strict';
const T = require('../public/task-parse');
const D = require('./direct');
const { tidy } = require('./said-when');

const MAX = 200;
const HEAD = /^(?:(?:un )?nouveau |un )?(?:rendez[- ]?vous|rdv)(?![a-z0-9])/; // never « le », « mon »: one he already has
const TAIL = /(?:[\s,]+(?:s'il te plait|stp|svp|merci|(?:dans|a|sur) (?:mon |l')?(?:agenda|calendrier)))+$/;
const HOUR = '(?:\\d{1,2}\\s*(?:h(?:eures?)?(?:\\s*\\d{2}| et (?:demie?|quart)| moins le quart)?|:\\d{2})|midi(?: et (?:demie?|quart))?|minuit)';
const WHEN = new RegExp(`(?<![a-z0-9])(?:(?:de|entre) ${HOUR} (?:a|et) ${HOUR}|(?:(?:a|pour) )?${HOUR}|(?:(?:le|ce|cet|en|dans l'|l')\\s*)?(?:matin|apres[- ]midi|aprem|soir|soiree))(?![a-z0-9])`, 'g');
// a word that makes the sentence more than a name
const MORE = new RegExp(`(?<![a-z])(?:${[
  "je|j'|tu|t'|il|elle|on|nous|vous|ils|elles|me|m'|te|se|s'|lui|leurs?|ca|cela|c'|ce|cette|ces|celui|celle|sa|ses|ta|tes|ton|votre|vos|quelqu'un",
  "est|es|sont|etait|etaient|sera|serait|ai|as|ont|avait|aura|vais|va|vont|peux|peut|pourrait|faut|dois|doit|veux|veut|voudrais|aimerais|hesite",
  "ne|n'|pas|plus|jamais|non|rien|sans|sauf|si|ou|et|mais|donc|puis|ensuite|que|qu'|qui|quoi|dont|quand|quel|quelle|comment|pourquoi|combien|parce|car|comme|pour|vers|environ|avant|apres|depuis|jusqu'a|peut-etre|eventuellement|normalement",
  "dernier|derniere|passe|passee|hier|annul\\w*|suppr\\w*|enlev\\w*|retir\\w*|deplac\\w*|decal\\w*|report\\w*|repouss\\w*|modifi\\w*|chang\\w*|ajout\\w*|not[eé]\\w*|rappel\\w*|invit\\w*|prevus?|manqu\\w*|rat[eé]\\w*",
  "dit|disent|libres?|possibles?|impossibles?|dispo\\w*|moins|trop|confirm\\w*|important|urgent|merci",
  "mails?|e-?mails?|messages?|courriels?|documents?|pdf|convocations?|invitations?|taches?|notes?|listes?|films?|exercices?",
].join('|')})(?![a-z])`);
const ORDER = /(?<![a-z])(?:a|de|d')\s*(?:l'|le |la |les )?[a-z]{2,}(?:er|ir|re)(?![a-z])/; // « à annuler », « à faire »
const DONE = /(?<!\p{L})(?!(?:lycée|musée|kiné|ciné|café|marché|comité|santé|soirée|assemblée|université|société|faculté)(?!\p{L}))\p{L}+(?:é|ée|és|ées)(?!\p{L})/iu; // « annulé », « prévu »
const HIS = /(?<!\p{L})(?:du|des|de la|de l['’]|de|d['’])\s*(?:(?:m(?:a|on|es)|notre|nos)(?!\p{L})|\p{Lu})/u; // « de Paul », « de ma mère »
const KIN = /(?<![a-z])(?:du|des|de la|de l'|de|d')\s*(?:petite?s?|grande?s?|enfants?|filles?|fils|garcons?|mere|pere|parents|maman|papa|frere|soeur|femme|mari|copain|copine|amie?s?|voisine?s?|bebe)(?![a-z])/;

/** Is this whole sentence an appointment he names, with its day and its hour, and nothing else? */
function bareEvent(text, now = new Date()) {
  const raw = String(text || '').trim().replace(/[.!…\s]+$/, '');
  if (!raw || raw.length > MAX || /[?!;:«»"“”\n]|\.(?!\d)/.test(raw.replace(/\d:\d/g, '')) || /(?<!\p{L})a(?!\p{L})/u.test(raw) || DONE.test(raw) || HIS.test(raw)) return false;
  let s = D.plain(tidy(raw, now)).replace(/\s+/g, ' ').replace(TAIL, '');
  const head = HEAD.exec(s);
  if (!head || D.repeats(s)) return false;
  // one day, still to come, and one hour (« 8 h ce soir » reads as 8 h and 20 h: the same)
  const days = [...D.days(s, now)]; const H = D.hours(s);
  if (days.length !== 1 || days[0] < T.ymd(now) || H.minutes || H.allDay || !H.starts.length || H.ends.length > 2) return false;
  if (new Set(H.starts.map((t) => `${t.slice(0, 2) % 12}${t.slice(2)}`)).size !== 1) return false;
  if (!H.part && H.starts[0] > '00:59' && H.starts[0] < '07:00') return false; // « mardi à 3 h »: the afternoon?
  if (days[0] === T.ymd(now) && H.starts[0] <= `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`) return false;
  // what is left once they are out: one name, in one piece
  s = s.slice(head[0].length);
  const alone = /(?<![a-z0-9])le \d{1,2}(?:er)?(?= )/.exec(s); // « le 15 »
  const day = T.findWhen(s, now) || (alone && { from: alone.index, length: alone[0].length });
  if (!day) return false;
  s = `${s.slice(0, day.from)} | ${s.slice(day.from + day.length)}`.replace(WHEN, ' | ');
  const left = s.split('|').map((x) => x.replace(/^[\s,]+|[\s,]+$/g, '')).filter(Boolean);
  if (left.length !== 1 || left[0].includes(',') || /\d/.test(left[0]) || left[0].split(' ').length > 8) return false;
  const name = left[0];
  if (!/^(?:chez|avec|aux?|a|dans) /.test(name) && (/^(?:(?:de|du|des|en) |d')/.test(name) || name.split(' ').length > 3)) return false; // « dentiste », « coiffeur »
  return /[a-z]{3}/.test(name.replace(/^(?:chez|avec|au|aux|a la|a l'|a|dans|le|la|l')(?![a-z])/, '')) && !MORE.test(name) && !ORDER.test(name) && !KIN.test(name);
}

module.exports = { bareEvent };
