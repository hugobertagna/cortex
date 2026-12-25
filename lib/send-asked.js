// May a mail of the assistant leave by itself, without a click? Decided here, by plain code, on the user's own last
// message, never by the model. A closed list of orders (« envoie-le », « envoie un mail à Paul », « écris à Paul et
// envoie », « tu peux l'envoyer »): whatever is not one of them waits for a click. A mail that leaves by mistake is far
// worse than one click too many, so any doubt is a no. Pure (no file, no network).
//
// leaves(card, { text, people, shown, open }) -> { name } (it leaves, and to whom to say it went) or null (a click)
//   card:   a mail completed by lib/actions.js
//   text:   what the user typed or said; people: [{ address, name }] those he has already written to
//   shown:  the mail cards he had on the screen when he wrote; open: the id of the mail open next to the conversation
'use strict';
const { plain } = require('../public/task-parse');

const MAX_TEXT = 500; // longer: something is pasted in it
const E = '(?![\\p{L}\\p{N}])'; const B = '(?<![\\p{L}\\p{N}])';
const word = (src) => new RegExp(`${B}(?:${src})${E}`, 'u');
const bare = (s) => String(s || '').replace(/^.*<([^>]*)>.*$/, '$1').trim().toLowerCase();
const listOf = (s) => String(s || '').split(/[,;]/).map(bare).filter(Boolean);
const unquoted = (s) => s.replace(/```[\s\S]*?(?:```|$)/g, ' … ').replace(/^\s*>.*$/gm, ' … ').replace(/«[^»]*(?:»|$)/g, ' … ').replace(/“[^”]*(?:”|$)/g, ' … ').replace(/"[^"]*"/g, ' … ');

// anywhere in the message: he wants to see it first, later, not at all, or he speaks of something else
const HOLD = word(['montre\\w*', 'affiche\\w*', 'reli(?:re|s|t|se)', 'relu', 'relecture', 'verifi\\w*', 'corrige\\w*', 'avant (?:de|que|l.envoi)', "avant d'\\w+", "d'abord", 'je te dis', 'je te dirai', '\\w+-moi', 'voir', 'laisse\\w*', 'hesite\\w*', 'peut-etre', '(?:plus|trop) tard', 'tout a l.heure',
  'rappelle[sz]?[- ]moi', 'brouillons?', 'attend\\w*', 'annule\\w*', 'arrete\\w*', 'stop', 'propose\\w*', 'apercu', 'mon (?:accord|feu vert|ok)', 'que je (?:valide|confirme|voie|lise)', 'pas (?:encore|tout de suite|maintenant)', 'mais', 'sauf', 'non',
  "(?:me|te|lui|nous) demande(?:nt|s)? d(?:e|')", 'faut que je', "faut que j'\\w+", "(?:que|si) j'env\\w+", "j'env\\w+", 'dois', 'as-tu', 'tu as', 'sms', 'texto\\w*', 'whatsapp', 'messenger', 'insta\\w*', 'snap\\w*',
  "(?:ne|n'|pas|sans|jamais|rien) *(?:pas )?(?:l'|le |la |lui |les )?(?:env\\w+|expedi\\w+)", '(?:envoi\\w*|expedie\\w*)(?:-l[ea]s?|-lui)? (?:pas|rien|jamais|plus)', "n'envoi\\w*"].join('|'));
const RESUME = /(?<![\p{L}])r[ée]sume[sz]?(?![\p{L}])/iu; // « résume », not « le résumé »
// a condition, unless it is what he asks someone: « pour lui demander s'il vient »
const IF = new RegExp(`(?<!${B}(?:demander|savoir|dire) )${B}(?:si|s'(?:il|ils|elle|elles)|quand|lorsque|des que|une fois|aussitot|seulement)${E}`, 'u');
// a day or an hour for the sending itself; « le rendez-vous de demain » says which one
const LATER = new RegExp(`(?<!${B}(?:de|du) )${B}(?:demain|apres|ce (?:soir|midi)|cet aprem\\w*|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)|la semaine|dans (?:\\d+|une?|deux|trois|quelques)|(?:a|vers) (?:\\d+|midi|minuit)|le (?:\\d+|premier)|(?:ce |le |la )?(?:week-?end|prochaine?)|bientot|chaque|tous les|toutes les|en (?:fin|debut)|ou)${E}`, 'u');
const BODY = new RegExp(`:|${B}(?:que|demander)${E}|${B}qu'`, 'u'); // after it, what the mail says

const FILL = "(?:(?:ok|okay|oui|d'accord|bon|bien|tres bien|parfait|super|nickel|top|merci|allez|alors|donc|vas[- ]y|c'est (?:bon|parfait|ok)|salut|bonjour|cortex|maintenant|finalement|et|puis|ensuite)[\\s,.!;]+)*";
const CAN = "(?:est-ce que )?(?:tu peux|peux[- ]tu|tu pourrais|pourrais[- ]tu|tu veux bien|veux[- ]tu(?: bien)?|merci d(?:e |')|(?:je veux|je voudrais|j'aimerais|il faut|faut) que tu)\\s*(?:(?:aussi|bien|maintenant|juste|directement) )*(?:l'|(?:le|la|les|lui|leur) ){0,2}";
const SEND = '(?:envoie[sz]?|envoi|envoyez|expedie[sz]?|transmets?)';
const SEND_INF = '(?:envoyer|envoies|expedier|expedies|transmettre|transmettes)';
const WRITE = '(?:ecris|ecrit|redige|prepare|reponds?|fais|compose)';
const WRITE_INF = '(?:ecrire|ecrives|rediger|rediges|preparer|prepares|repondre|repondes|faire|fasses)';
const IT = '(?:[- ](?:l[ea]s?|lui|leur)){0,2}';
const THING = "(?:mails?|e-?mails?|courriels?|reponses?|messages?|mot|dossiers?|fichiers?|documents?|pdf|pieces?|photos?|factures?|devis|cv|rapports?|resumes?|compte[- ]rendu|notes?|liens?|textes?|lettres?|attestations?|justificatifs?|planning|liste|exercices?|devoirs?|copie|version|presentation|expose)";
const SOON = '(?:[\\s,]*(?:maintenant|direct(?:ement)?|tout de suite|vite|merci|le mail|le message|la reponse|cortex))*[\\s.!]*$';
// what follows « envoie »: nothing, someone, or a thing a mail can be or carry
const AFTER = `(?=${IT}(?:\\s*(?:$|[.,!;:?])|\\s+(?:a|au|aux|maintenant|direct\\w*|tout de suite|vite|pour)${E}|\\s+(?:ca|(?:l'|(?:un|une|le|la|les|ce|cet|cette|mon|ma|mes|son|sa|ses|ton|ta|tes) )(?:\\p{L}+ )?${THING})${E}))`;
const ORDER = new RegExp(`^${FILL}(?:${SEND}${AFTER}|(${CAN})${SEND_INF}${AFTER})`, 'u');
const WRITTEN = new RegExp(`^${FILL}(?:${WRITE}|(${CAN})${WRITE_INF})${E}([^]*?)(?:[\\s,.;!]+(?:et|puis|ensuite)\\s+|[,.;!]\\s*)(?:(?:et|puis|ensuite|donc) )*(?:${SEND}${IT}|tu (?:l'|lui |le lui )?envoies|(?:l'|le |la |lui )?envoyer)(\\s*\\?)?${SOON}`, 'u');

/** The user's order to send, or null: { who: the names or addresses it is for, [] when he names nobody }. */
function sendOrder(said) {
  const raw = unquoted(String(said || '').trim()).replace(/[’`]/g, "'");
  if (!raw || raw.length > MAX_TEXT || RESUME.test(raw)) return null;
  const text = plain(raw).replace(/\n+/g, ' . ').replace(/s'il (?:te|vous) plait|(?<![a-z])(?:stp|svp)(?![a-z])/g, ' ').replace(/\s+/g, ' ').replace(/ ([,.])/g, '$1').trim();
  if (HOLD.test(text) || IF.test(text)) return null;
  const cut = BODY.exec(text.replace(/que tu /g, '___ __ '));
  const head = cut ? text.slice(0, cut.index) : text;
  let m = WRITTEN.exec(text.replace(/\?\s*$/, (q) => q.trim()));
  if (m) {
    const between = m[2];
    // « écris à Paul : prends le dossier et envoie-le » is what the mail says, not an order
    if (/:|…/.test(between) || /(?<![a-z])(?:de |d')(?:\w+ )?\w+(?:er|ir|re)(?![a-z])/.test(between) || (m[3] && !m[1])) return null;
    const own = BODY.exec(between);
    const first = own ? between.slice(0, own.index) : between;
    return LATER.test(first) ? null : { who: whoOf(first) };
  }
  m = ORDER.exec(text);
  if (!m || (/\?\s*$/.test(text) && !m[1]) || LATER.test(head)) return null;
  return { who: whoOf(head.slice(m[0].length)) };
}

const GIVEN = new RegExp(`${B}(?:ca|(?:l'|(?:un|une|le|la|les|ce|cet|cette|mon|ma|mes|son|sa|ses|ton|ta|tes) )(?:\\p{L}+ )?${THING})${E}`, 'u');
const NOISE = new Set(['monsieur', 'madame', 'mme', 'mr', 'm', 'mon', 'ma', 'mes', 'la', 'le', 'les', 'l', 'maintenant', 'directement', 'direct', 'vite', 'merci', 'aussi']);
// « à Paul et à la mairie pour… » -> [['paul'], ['mairie']]
function whoOf(part) {
  const mails = [];
  const s = part.replace(/[^\s,;<>:]+@[^\s,;<>:]+/g, (x) => `adresse${mails.push(x.replace(/[.!?]+$/, '')) - 1}`)
    .replace(/(?<![a-z])au (?:pire|cas|fait|moins|plus|passage)(?![a-z])[^]*$/, ' ')
    .split(new RegExp(`[.,;:!?…]|${B}(?:pour|concernant|sur|avec|disant|afin|comme|dont|je|on|nous|il|elle)${E}|${B}j'`, 'u'))[0];
  const at = /(?:^|\s)(?:a|au|aux)\s+/.exec(s);
  if (!at) return [];
  return s.slice(at.index + at[0].length).split(/\s+(?:et\s+)?(?:a|au|aux)\s+|\s+et\s+/).map((g) => {
    const mail = /adresse(\d+)/.exec(g);
    if (mail) return mails[Number(mail[1])];
    const said = g.trim().replace(/^(?:l'|(?:la|le|les|mon|ma|mes) )/, '');
    const thing = GIVEN.exec(said); // « à Paul le dossier »; anything else after the name stays, and matches nobody
    return ((thing ? said.slice(0, thing.index) : said).match(/[a-z0-9]+/g) || []).filter((w) => !NOISE.has(w));
  });
}

const nameWords = (p) => new Set(plain(`${p.name || ''} ${p.address.replace('@', ' ')}`).match(/[a-z0-9]+/g) || []);
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const everyone = (a) => [...new Set([...listOf(a.to), ...listOf(a.cc)])];
const subject = (s) => plain(s).replace(/\s+/g, ' ').trim();

function leaves(a, { text = '', people = [], shown = [], open = null } = {}) {
  if (a.type !== 'mail' || !a.canSend || a.blocked || (a.unknown || []).length) return null;
  const order = sendOrder(text);
  const to = everyone(a);
  const known = to.map((x) => people.find((p) => p.address === x));
  if (!order || !to.length || known.some((p) => !p)) return null;
  if (order.who.length) {
    const asked = order.who.map((w) => {
      if (typeof w === 'string') return w;
      const hits = w.length ? people.filter((p) => { const has = nameWords(p); return w.every((x) => has.has(x)); }) : [];
      return hits.length === 1 ? hits[0].address : null; // two Paul: which one?
    });
    if (asked.includes(null) || !same([...new Set(asked)], to)) return null;
  } else {
    // « envoie-le »: the one mail he had under his eyes, or the answer to the mail that is open
    const seen = shown.length > 0 && shown.every((c) => same(everyone(c), to)) && shown.some((c) => subject(c.subject) === subject(a.subject));
    if (!seen && !(open && a.replyTo === open && to.length === 1 && (!a.reply || bare(a.reply.from) === to[0]))) return null;
  }
  return { name: known.map((p) => (p.name || '').replace(/[^\p{L}\p{N} .'’-]/gu, '').trim().slice(0, 60) || p.address).join(' et ') };
}

/** « non attends », « annule » while a mail counts down: it stays. */
const HALT = word('non|stop|attend\\w*|annule\\w*|arrete\\w*|laisse tomber|tais[- ]toi|silence|pas|surtout');
const halts = (text) => HALT.test(plain(text).replace(/[’`]/g, "'"));

module.exports = { leaves, sendOrder, halts };
