// « ok », « je valide », « les deux », said or typed: is it the user's yes to the cards he was just shown? Read by plain
// code, on his own words only, from a closed list: whatever refuses, waits, asks, quotes or wants something else is not
// a yes. Pure (no file, no network): lib/assent-run.js knows the cards, and does what their button does.
//   readAssent(text) -> { strong, all, count, name } or null
//     strong: it speaks of the card (« je valide », « ajoute-la »), not only « ok »; all, count: « les deux »;
//     name: the words that name one card (« ok pour le dentiste »)
//   refuses(text): nothing but a no (« non », « pas encore », « attends »)
//   lineOf(card, now): what validating it would do, from the card itself, never from the model's words
//   heardOf(card, now): the same, short, for the ear; what goes to someone else or is deleted keeps its whole words
//   mark(card): changes with anything the user would read on it; pays(card): it speaks of money
'use strict';
const crypto = require('crypto');
const T = require('../public/task-parse');
const D = require('./direct');
const { whenSaid, dueSaid } = require('./aloud');

const MAX = 200;
const plain = (s) => T.plain(String(s || '')).replace(/[’`]/g, "'");
const COUNTS = { deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6 };
const EXCUSE = /(?<![a-z])(?:(?:car|parce que|vu que|comme) )?(?:je (?:n'ai|ai) pas (?:les|mes) mains(?: libres?| (?:sur|dans) (?:le|la|mon|ma) [a-z]+)?|(?:car |parce que )?je (?:conduis|roule)|je suis (?:au volant|en voiture|en train de conduire)|au volant)(?![a-z])/g;
const PLEASE = /(?<![a-z])(?:s'il (?:te|vous) plait|stp|svp)(?![a-z])/g;
// anywhere: a no, a wait, a condition, a question about something, another day or hour
const NOT = /(?<![a-z])(?:pas|ne|n'[a-z]+|non|jamais|rien|aucune?s?|attend[sz]?|attendez|encore|tard|mais|sauf|si|s'ils?|quand|lorsque|peut-etre|annule[rsz]?|stop|arrete[rsz]?|quoi|quel(?:le)?s?|comment|pourquoi|plutot|sans|avant|apres|d'abord|a dit|dit|dis)(?![a-z])|\d\s*(?:h|:)/;
const FILL = "merci|et|puis|donc|alors|bon|euh|bah|ben|cortex|maintenant|tout de suite|aussi|du coup|pour moi|voila|hein|allez|direct(?:ement)?";
const WEAK = "ok|okay|oki|oui|ouais|ouaip|yes|yep|dac|d'accord|je suis d'accord|parfait|super|nickel|top|tres bien|c'est (?:tres bien|bon|ok|parfait|bien|ca)|(?:tu peux y aller|vas[- ]y|allez[- ]y)|go|exact(?:ement)?|volontiers|je veux bien";
const ASK = "(?:(?:je|tu|tu me|tu peux|peux[- ]tu|tu pourrais|pourrais[- ]tu|il faut|faut) )?";
const END = "(?=\\s*(?:$|;|tous|toutes|pour moi|maintenant|merci|donc))";
const CARD = "(?:la|cette|ma|ta|les|ces|mes) cartes?";
const YES = 'valide[rsz]?|confirme[rsz]?|accepte[rsz]?';
const DO = 'ajoute[rsz]?|enregistre[rsz]?|mets|mettre|fais|faire';
const rules = [
  ['all', new RegExp(`(?:pour )?(?:(?:tou(?:te)?s )?les (deux|trois|quatre|cinq|six|[2-9])|toutes(?: les cartes)?|tous|tout)(?![a-z])`, 'y')],
  ['strong', new RegExp(`${ASK}(?:l'|(le|la) |(les) )?(?:${YES})(?:-(?:l[ea]|ca|moi|(les)))*(?: ${CARD}(?![a-z])| (?:ca|la|le|(les))${END})?(?![a-z'-])`, 'y')],
  ['strong', /c'est (?:tout )?valide(?![a-z'-])/y],
  // « ajoute » alone says nothing of the card: « ajoute-la », « l'ajouter », « ajoute la carte »
  ['strong', new RegExp(`${ASK}(?:(?:l'|le |la |(les) )(?:${DO})|(?:${DO})(?:-(?:l[ea]|ca|(les))|(?: ${CARD}(?![a-z])| (?:ca|la|le|(les))${END})))(?![a-z'-])`, 'y')],
  ['weak', new RegExp(`(?:${WEAK})(?![a-z'])`, 'y')],
  ['fill', new RegExp(`(?:${FILL})(?![a-z'])`, 'y')],
  ['name', new RegExp(`(?:(?:pour|seulement|juste|uniquement) )*(?:l'|(?:le|la|mon|ma|celui de|celle de) |(?<=pour ))([a-z0-9][a-z0-9' -]{1,40})$`, 'y')],
];

function readAssent(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > MAX || /[«»“”"`\n:>]/.test(raw)) return null;
  let s = plain(raw).replace(/[.,;!…]+/g, ' ; ').replace(/\s+/g, ' ').replace(PLEASE, ' ').replace(EXCUSE, ' ').replace(/\s+/g, ' ').trim();
  if (/\?/.test(s)) { // « tu peux valider pour moi ? » asks for it; « je valide ? » asks whether
    if (!/(?<![a-z])(?:tu peux|peux[- ]tu|tu pourrais|pourrais[- ]tu)(?![a-z])/.test(s) || !/\?\s*$/.test(s)) return null;
    s = s.replace(/\s*\?\s*$/, '');
  }
  if (NOT.test(s)) return null;
  const out = { strong: false, all: false, count: 0, name: '' };
  let any = false; let at = 0;
  while (at < s.length) {
    if (/[\s;]/.test(s[at])) { at++; continue; }
    let hit = null;
    for (const [kind, re] of rules) { re.lastIndex = at; const m = re.exec(s); if (m && (kind !== 'name' || any)) { hit = { kind, m }; break; } }
    if (!hit) return null;
    const { kind, m } = hit;
    at += m[0].length;
    if (kind === 'fill') continue;
    any = true;
    if (kind === 'all') { out.all = out.strong = true; out.count = m[1] ? COUNTS[m[1]] || Number(m[1]) : out.count; }
    if (kind === 'strong') { out.strong = true; if (m.slice(1).includes('les')) out.all = true; }
    if (kind === 'name') { out.strong = true; out.name = m[1].trim(); }
  }
  return any ? out : null;
}

// « et l'autre ? », once one of the cards is dealt with: { yes } true when it is « ok pour l'autre »
const OTHER = /^(?:et |alors )*(ok |oui |d'accord |valide |ajoute )?(?:et |pour )*(?:l'autre|les autres|la (?:deuxieme|seconde|suivante|derniere)|le (?:deuxieme|second|suivant|dernier|reste))(?: carte| rendez-vous)?(?: aussi)?$/;
function readOther(text) {
  const s = plain(String(text || '').slice(0, MAX)).replace(/[\s,;.!…]+/g, ' ').trim();
  const m = OTHER.exec(s.replace(/\s*\?$/, ''));
  return m ? { yes: Boolean(m[1]) && !s.endsWith('?') } : null;
}

const NO = /^(?:(?:non|merci|attends?|attendez|stop|annule|rien|bof|laisse(?: tomber)?|pas (?:encore|maintenant|tout de suite)|surtout pas|plus tard|(?:je )?ne (?:l[ea]s? )?valide[sz]? (?:pas|rien)|n'ajoute (?:pas|rien)|aucune?(?: des (?:deux|trois|quatre))?|euh|bon|finalement|cortex)(?![a-z'])[\s;]*)+$/;
function refuses(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > MAX) return false;
  const s = plain(raw).replace(/[.,;!…]+/g, ' ; ').replace(PLEASE, ' ').replace(/\s+/g, ' ').trim();
  return NO.test(s) && !/^(?:(?:merci|euh|bon|finalement|cortex)[\s;]*)+$/.test(s);
}

// ---------- the card, in one line ----------
// a title may come from a mail: plain words only, never a link nor a layout
const clean = (s, n = 80) => D.flat(String(s || '').replace(/https?:\S+/g, ' ').replace(/[[\](){}<>*`|\\_#]/g, ' '), n);
const dayText = (ymd) => new Date(ymd + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const people = (a) => [a.to, a.cc].filter(Boolean).join(', ').split(/[,;]/).map((x) => clean(x.replace(/^.*<([^>]*)>.*$/, '$1'))).filter(Boolean);
const peopleOf = (a) => { const to = people(a); return to.length > 1 ? `${to.slice(0, -1).join(', ')} et ${to[to.length - 1]}` : to[0] || ''; };
const TIDY = { read: ['marquer', 'comme lus'], archive: ['archiver', ''], trash: ['mettre', 'à la corbeille'] };

function lineOf(a, now = new Date(), ear = false) {
  const q = (s) => (ear ? clean(s) : `« ${clean(s)} »`);
  const when = (x) => (ear ? whenSaid(x, now) : D.whenOf(x, now));
  if (a.type === 'event') return `ajouter ${q(a.title)}, ${when(a)}${a.place ? `, ${clean(a.place, 60)}` : ''}${a.notes ? ', avec des notes' : ''}`;
  if (a.type === 'event_update') {
    const c = a.current;
    const changes = [a.start ? when(a) : a.end ? `jusqu'à ${D.hourText(a.end)}` : '', a.title !== undefined && a.title !== c.title ? `titre ${q(a.title)}` : '', a.place !== undefined && a.place !== (c.place || '') ? (a.place ? `lieu ${q(a.place)}` : 'sans lieu') : '', a.notes !== undefined ? 'notes' : ''].filter(Boolean);
    return `modifier ${q(c.title)}, ${when(c)}${c.recurring ? ', cette fois seulement' : ''} : ${changes.join(', ')}`;
  }
  if (a.type === 'event_delete') return `supprimer ${q(a.current.title)}, ${when(a.current)}${a.current.recurring ? ', cette fois seulement' : ''}`;
  if (a.type === 'task') return `ajouter la tâche ${q(a.text)}${a.due ? `, pour ${dayText(a.due)}` : ''}`;
  if (a.type === 'note') return `créer la note ${q(a.title)}`;
  if (a.type === 'note_add') return `compléter la note ${q(a.title)}`;
  if (a.type === 'mail') { const files = [...(a.files || []), ...(a.mailFiles || [])].map((x) => q(x.name)); return `envoyer le mail ${q(a.subject)} à ${peopleOf(a)}${files.length ? ` avec ${files.join(' et ')}` : ''}`; }
  if (a.type === 'mail_tidy') { const [verb, how] = TIDY[a.op] || TIDY.archive; const n = a.items.length; return `${verb} ${n} mail${n > 1 ? 's' : ''}${how ? ' ' + (n > 1 ? how : how.replace('lus', 'lu')) : ''}`; }
  if (a.type === 'web_booking') return `réserver ${q(a.what)} chez ${clean(a.site, 60)}, ${when({ start: a.when })}${priceThere(a)}`;
  if (a.type === 'web_cancel') return `annuler ${q(a.what)} chez ${clean(a.site, 60)}, ${when({ start: a.when })}${a.fee ? `, ${String(a.fee).replace('.', ',')} € de frais` : ''}${a.details ? `, ${clean(a.details, 120)}` : ''}${a.event ? `, et retirer ${q(a.event.title)} de ton agenda` : ''}`;
  return '';
}

const heardOf = (a, now = new Date()) => {
  const s = a.type === 'task' ? `Tâche ${clean(a.text)}${a.due ? `, ${dueSaid(a.due, now)}` : ''}` : lineOf(a, now, !/^(?:mail|mail_tidy|event_delete)$/.test(a.type)).replace(/^ajouter /, '');
  return s && s[0].toUpperCase() + s.slice(1);
};

const STATE = new Set(['id', 'at', 'turn', 'more', 'anyway', 'busy', 'autoAt', 'autoWait', 'autoLate', 'autoTo', 'autoError', 'known', 'rev']);
const mark = (a) => crypto.createHash('sha256').update(JSON.stringify(Object.keys(a).filter((k) => !STATE.has(k)).sort().map((k) => [k, a[k]]))).digest('hex').slice(0, 16);
const PAYS = /€|(?<![a-z])(?:euros?|eur|pay\w*|pai\w*|achat\w*|achet\w*|cb|(?:carte|empreinte) (?:bancaire|bleue|de credit)|acomptes?|arrhes|cautions?|prix|tarifs?|factur\w*|debit\w*|abonnement\w*)(?![a-z])/;
// « 25 €, payé au salon »: nothing leaves by the site. Only when that is written, and nothing beside it asks for money now
const THERE = /(?<![a-z])(?:sur place|(?:pay\w*|pai\w*|regle\w*) (?:directement )?(?:(?:au|a la|a l'|chez (?:le |la |l')?) ?(?:salon|cabinet|resto\w*|restau\w*|comptoir|guichet|caisse|coiffeu\w+|barbier|institut|garage|clinique|spa|club|medecin|dentiste)|le jour (?:meme|j|du rendez-vous))|(?:pas|aucun|sans|rien a) (?:de )?(?:paiement|payer|regler) (?:en ligne|maintenant|a l'avance|d'avance))/;
const NONE = /(?<![a-z])(?:pas|aucune?|sans|rien a|ni) (?:de |d')?(?:pre-?paiement|paiement|payer|regler|acompte|arrhes|caution|empreinte|carte)(?: (?:bancaire|en ligne|maintenant|a l'avance|d'avance))*(?![a-z])/g;
// what it costs not to come is a condition he must see; a free cancellation is none
const FREE = /(?<![a-z])(?:(?:annulation|modification|annulable|modifiable)s? (?:gratuite?(?:ment)?|sans (?:aucuns? )?frais|offerte)|(?:sans|aucuns?|pas de) frais(?: (?:d'annulation|de (?:reservation|dossier|modification)))?)(?![a-z])/g;
const NOW = /(?<![a-z])(?:en ligne|maintenant|d'avance|a l'avance|(?:a|de) la reservation|reserver|confirmer|le reste|solde|pre-?pa\w*|acomptes?|arrhes|cautions?|empreintes?|cb|cartes?|achat\w*|achet\w*|billets?|prelev\w*|debit\w*|factur\w*|abonnement\w*|frais|penalit\w*|annul\w*|rembours\w*|absen\w*|no[- ]show|non[- ]present\w*|ne (?:venez|viens|vient)|dues?|dus|amende|en cas|retenue?s?|indemnit\w*|sinon|ensuite|au-dela)(?![a-z])/;
// any amount beside it is the price paid there, or he must see it: one only, next to nothing but « prix », the service…
const AMOUNT = /\d+(?:[.,]\d{1,2})? ?(?:€|euros?|%)/g;
const PLAIN = 'prix total tarif montant cout au a la le l de du d en payer paye payee paiement regler regle reglement par cb carte bancaire especes ou homme femme enfant adulte personne personnes coupe barbe soin shampoing seance consultation menu table'.split(' ');
/** -> null (not paid there, or not only), '' (no amount given) or the amount */
function paidThere(a) {
  const flat = (x) => plain(x || '').replace(/[’`]/g, "'");
  const s = `${flat(a.what)} ${flat(a.details)}`;
  if (!THERE.test(s) || NOW.test(s.replace(FREE, ' ').replace(NONE, ' ').replace(/ (?:par|en) (?:cb|carte(?: bancaire)?)(?![a-z])/g, ' '))) return null;
  const parts = [a.what, a.details].flatMap((x) => flat(x).split(/[;:()\n]|[.,](?!\d)/)).filter((x) => x.match(AMOUNT));
  const l = parts.flatMap((x) => x.match(AMOUNT));
  if (!l.length) return '';
  const known = new Set([...PLAIN, ...(flat(a.what).match(/[a-z]+/g) || [])]);
  const beside = parts[0].replace(AMOUNT, ' ').replace(new RegExp(THERE, 'g'), ' ').match(/[a-z]+/g) || [];
  return l.length === 1 && !l[0].includes('%') && beside.every((w) => known.has(w)) ? l[0].replace(/ ?(?:€|euros?)$/, ' €') : null;
}
const pays = (a) => PAYS.test(plain(`${a.what || ''} ${a.details || ''}`)) && paidThere(a) === null;
const priceThere = (a) => { const p = paidThere(a); return p === null ? '' : `, ${p ? `${p} ` : ''}à payer sur place`; };

module.exports = { readAssent, readOther, refuses, rules, NOT, MAX, plain, lineOf, mark, pays, clean, peopleOf, heardOf };
