// What the iPhone's shortcut may do for the user (lib/siri.js): a closed list, read by plain code in the user's own
// words of this very message. Never named by the model, never taken from a mail, an event, a page or a note: a sentence
// that points at one of those (« mon prochain rendez-vous », « l'adresse du mail ») is for the assistant, which answers
// with words. A call or a message is only prepared: the iPhone asks before.
//
// read(text) -> { action, to?, body?, minutes?, say } | { say } (what to tell Siri instead) | null (for the assistant)
// Pure (no file, no network).
'use strict';

// what a shortcut may be able to do: the user ticks what he added to his (Réglages, « Siri »)
const APPS = {
  trajet: 'Itinéraire dans Plans',
  minuteur: 'Minuteur',
  appel: 'Appel, après ta confirmation',
  message: 'Message préparé, que tu envoies toi-même',
};
const MAX_TEXT = 400; const MAX_TO = 100; const MAX_BODY = 300;

const E = '(?![\\p{L}\\p{N}])';
const LEAD = "^(?:(?:ok|bon|alors|euh|dis|et|cortex|s'il te plait|stp)[\\s,]+)*(?:(?:est-ce que )?tu peux |peux-tu |tu pourrais )?";
const TAIL = "(?:[\\s,]+(?:s'il te plait|stp|merci))*[\\s.!?]*$";
const rx = (src) => new RegExp(LEAD + src + TAIL, 'iu');

// words that point at something Cortex would have to look up: a third party may have written it
const POINTS = new RegExp(`(?<![\\p{L}\\p{N}])(?:mon|ma|mes|ton|ta|tes|son|sa|ses|leur|leurs|notre|nos|ce|cet|cette|ces|celui|celle|ceux|la-bas|prochaine?|dernier|derniere|rendez-vous|rdv|reunion|cours|adresse|numero|mails?|messages?|sms|agenda|note|lieu|endroit|personne|indiquee?|ecrit|qui|ca|lui|elle|eux|demain|aujourd'hui)${E}`, 'iu');
const HOME = /^(?:chez moi|(?:à |a )?la maison|la maison|maison|(?:mon |au )?(?:travail|bureau|boulot))$/i;
// a second request in the same sentence: the assistant takes the whole
const MORE = /[.;?!\n]\s*\S|(?:\s|,)(?:et|puis|ensuite)\s+(?:ajoute|envoie|écris|dis|note|mets|rappelle|appelle|préviens|cherche|lis|regarde)(?![\p{L}])/iu;

const TRIP = rx("(?:emm[eè]ne[sz]?[- ]moi|m'emmener|conduis[- ]moi|guide[sz]?[- ]moi|(?:lance|mets|met|démarre|demarre|donne|donne[- ]moi|calcule|ouvre)\\s+(?:le |la |un |une |l')?(?:gps|itin[ée]raire|trajet|route|navigation)|itin[ée]raire)\\s+(?:pour aller\\s+)?(?:jusqu'(?:à|au|aux)|à|a|au|aux|en|vers|pour|chez)\\s+(.+?)");
const TIMER = rx('(?:mets|met|lance|démarre|demarre|règle|regle|fais)(?:[- ]moi)?\\s+(?:un |le )?(?:minuteur|compte à rebours|timer)\\s+(?:de |d\'|à |sur |pour |dans )?(.+?)');
const CALL = rx("(?:(?:appelle|téléphone à|telephone à|appeler|téléphoner à)|passe (?:un appel|un coup de (?:fil|téléphone)) à)\\s+(?!moi(?![\\p{L}]))(.+?)");
const TEXTO = "(sms|texto|imessage|message)";
const MESSAGE = rx(`(?:envoie|envoies|envoyer|écris|ecris|prépare|prepare)\\s+(?:un |le )?${TEXTO}\\s+à\\s+([\\p{L}][\\p{L}\\p{N}'’ -]{0,60}?)\\s*(?::|,|pour (?:lui |leur )?dire(?: que| qu'|\\s*:)?|disant(?: que| qu')?|(?:qui dit )?que|qu')\\s*(.+?)`);
const MESSAGE_ONLY = rx(`(?:envoie|envoies|envoyer|écris|ecris|prépare|prepare)\\s+(?:un |le )?${TEXTO}\\s+à\\s+([\\p{L}][\\p{L}\\p{N}'’ -]{0,60}?)`);

const NUMBERS = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, douze: 12, quinze: 15, vingt: 20, 'vingt-cinq': 25, trente: 30, quarante: 40, 'quarante-cinq': 45, cinquante: 50, soixante: 60 };
const num = (s) => (/^\d+$/.test(s) ? Number(s) : NUMBERS[s] ?? NaN);
/** « 10 minutes », « une heure et demie », « 1h30 » -> minutes, or null */
function minutesOf(text) {
  const t = String(text).toLowerCase().trim();
  if (/^(?:une )?demi[- ]heure$/.test(t)) return 30;
  if (/^(?:un )?quart d['’]heure$/.test(t)) return 15;
  let m = /^([\p{L}\d-]+) ?(?:min|mins|minutes?|mn)$/u.exec(t);
  let n = m ? num(m[1]) : NaN;
  if (!m) {
    m = /^([\p{L}\d-]+) ?(?:heures?|h)(?: ?(?:et )?(demie?|quart|[\p{L}\d-]+)(?: ?(?:min|minutes?))?)?$/u.exec(t);
    if (!m) return null;
    n = num(m[1]) * 60 + (!m[2] ? 0 : /^demi/.test(m[2]) ? 30 : m[2] === 'quart' ? 15 : num(m[2]));
  }
  return Number.isInteger(n) && n >= 1 && n <= 24 * 60 ? n : null;
}

// letters without accents, same length: what a rule finds is read in the user's own spelling
const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const clean = (s, max) => String(s || '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const tellSiri = (what) => ({ say: `Pour ça, demande directement à Siri : « ${what} ».` });

function read(said) {
  const text = clean(String(said || '').replace(/[’`]/g, "'"), MAX_TEXT + 1);
  if (!text || text.length > MAX_TEXT) return null;
  const t = text.replace(/s'il te pla[îi]t/giu, "s'il te plait");
  let m = MESSAGE.exec(t);
  if (m) {
    const to = clean(m[2], MAX_TO);
    if (POINTS.test(plain(to)) || /\s(?:et|ou)\s/i.test(to)) return null;
    const body = cap(clean(m[3], MAX_BODY + 1));
    if (!/[\p{L}\p{N}]/u.test(body) || body.length > MAX_BODY) return null;
    return { action: 'message', to, body, say: `Message pour ${to} : « ${body} ». Relis-le et envoie-le toi-même.` };
  }
  if (MORE.test(t.replace(/[\s.!?]+$/, ''))) return null;
  m = MESSAGE_ONLY.exec(t);
  if (m && !POINTS.test(plain(m[2]))) return { need: 'message', say: `Redis-le avec le texte : « envoie un ${m[1].toLowerCase()} à ${clean(m[2], MAX_TO)} pour dire… ».` };
  m = TIMER.exec(t);
  if (m) {
    const minutes = minutesOf(m[1]);
    if (!minutes) return tellSiri('mets un minuteur');
    const [h, r] = [Math.floor(minutes / 60), minutes % 60];
    return { action: 'minuteur', minutes, say: `Minuteur de ${[h && `${h} heure${h > 1 ? 's' : ''}`, r && `${r} minute${r > 1 ? 's' : ''}`].filter(Boolean).join(' ')}.` };
  }
  m = TRIP.exec(t);
  if (m) {
    const to = clean(m[1], MAX_TO + 1);
    if (HOME.test(to) || /\bchez\s+moi(?![\p{L}])/iu.test(t)) return tellSiri('emmène-moi à la maison');
    if (to.length > MAX_TO || POINTS.test(plain(to))) return null;
    return { action: 'trajet', to, say: `Itinéraire vers ${to}.` };
  }
  m = CALL.exec(t);
  if (m) {
    const to = clean(m[1], MAX_TO + 1);
    // « appelle ma mère »: Siri knows the family, a search in the contacts does not
    // and it dials a number said aloud
    if (/^(?:mon|ma|mes)\s+[\p{L}-]+$/iu.test(to) || /\d/.test(to)) return tellSiri(`appelle ${to}`);
    if (to.length > 60 || POINTS.test(plain(to)) || /\s(?:pour|si|quand|que|et|ou)\s/iu.test(to)) return null;
    return { action: 'appel', to, say: `Appeler ${to} ? Ton iPhone te le demande.` };
  }
  return null;
}

module.exports = { read, minutesOf, APPS };
