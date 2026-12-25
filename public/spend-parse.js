// Une phrase tapée ou dictée → une dépense à vérifier (« café 2,50 hier » → Café, 2,50 €, hier, Alimentation), et la
// catégorie probable d'un marchand. Lecture sur place, sans IA, partagée par les pages (public/spend-add.js), le serveur
// (lib/spending.js) et les tests (require).
// Ce qui n'est pas sûr reste vide, jamais deviné :
// - le montant : un seul nombre avec €, sinon un seul nombre à virgule, sinon un seul entier placé comme un prix
//   (« courses 34 », « 20 chez Paul », jamais « 2 cafés ») ; deux montants, un calcul ou un prix à l'unité → rien ;
// - le jour : un jour nommé est le dernier passé, jamais le prochain (l'inverse de public/task-parse.js) ; « samedi »
//   dit un samedi = celui d'avant. Un jour à venir, impossible ou flou (« demain », « 31/02 », « la semaine dernière »)
//   → rien ; aucun jour dit → aujourd'hui.
(function (root) {
  'use strict';
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const MAX_DESC = 60;

  // ---------- la catégorie probable ----------
  // catégories par défaut de Mes Dépenses : ce qui les annonce chez un marchand ou dans l'objet d'un mail
  const GUESS = [
    ['Abonnements', /netflix|spotify|deezer|disney|canal\+?|prime video|amazon prime|icloud|google one|youtube premium|adobe|openai|chatgpt|anthropic|claude\.ai|microsoft 365|xbox game pass|playstation plus|free mobile|\bfree\b|orange|sfr|bouygues|sosh|red by sfr|b&you|abonnement/i],
    ['Transport', /sncf|ouigo|trainline|blablacar|\buber\b(?!.*eats)|bolt|heetch|ratp|navigo|idf ?mobilit|flixbus|air ?france|easyjet|ryanair|transavia|vueling|lime|dott|total ?energies|esso|shell|bp\b|carburant|p[ée]age|vinci autoroutes|sanef|parking|indigo|getaround|leasys|marcel/i],
    ['Alimentation', /uber ?eats|deliveroo|just ?eat|carrefour|auchan|leclerc|lidl|aldi|monoprix|franprix|intermarch|casino|picard|super ?u|biocoop|naturalia|grand frais|courses|drive|too good to go|mcdonald|burger king|kfc|domino|boulangerie|restaurant/i],
    ['Logement', /loyer|quittance|edf|engie|total ?energies? (?:electricit|gaz)|eau de|veolia|suez|assurance habitation|syndic|ikea|leroy merlin|castorama|but\b|conforama/i],
    ['Santé', /pharmacie|doctolib|mutuelle|ameli|optique|dentiste|m[ée]decin|laboratoire|alan\b|harmonie/i],
    ['Vêtements', /zalando|vinted|shein|h&m|zara|uniqlo|kiabi|celio|jules|asos|nike|adidas|courir|foot ?locker|primark|bershka|pull ?& ?bear/i],
    ['Loisirs', /fnac|cultura|steam|playstation|nintendo|epic games|ticketmaster|see ?tickets|fnac spectacles|billetterie|cin[ée]ma|ugc|path[ée]|mk2|decathlon|airbnb|booking\.com|concert|festival|mus[ée]e|amazon/i],
    ['Bar/Soirée', /\bbar\b|\bpub\b|soir[ée]e|club|bo[iî]te de nuit|shotgun|dice\.fm/i],
  ];
  // les mots d'une phrase tapée (sans accent, mots entiers) : essayés avant les marchands
  const WORDS = [
    ['Alimentation', 'cafes?|expressos?|espressos?|the|croissants?|pain|baguettes?|sandwichs?|kebabs?|tacos|pizzas?|burgers?|restos?|restau|cantine|dejeuner|diner|gouter|glaces?|supermarche|marche|epicerie|boucherie|fruits|legumes|snack|crepes?|sushis?|macdo|mcdo'],
    ['Bar/Soirée', 'bieres?|pintes?|apero|cocktails?|soiree|bar'],
    ['Transport', 'essence|gasoil|diesel|bus|metro|tram|train|taxi|vtc|velo|avion|parking|peage'],
    ['Santé', 'pharmacie|medecin|medicaments?|docteur|ordonnance|kine|lunettes'],
    ['Vêtements', 'chaussures|baskets|pull|pantalon|jean|t-?shirt|robe|veste|manteau|vetements?|fringues'],
    ['Logement', 'loyer|electricite|meubles?'],
    ['Abonnements', 'abonnement|forfait'],
    ['Loisirs', 'cine|concert|jeux?|livres?|mangas?|bd|musee|match|piscine|bowling|cadeaux?'],
  ].map(([name, src]) => [name, new RegExp(`(?<![a-z0-9])(?:${src})(?![a-z0-9])`)]);
  const ownName = (n, categories) => (categories || []).map((c) => c.name).find((x) => fold(x) === fold(n)) || null;
  // toujours une des catégories de l'utilisateur ; null : rien ne le dit
  function shopCategory(text, categories) {
    for (const [name, re] of GUESS) if (re.test(text) && ownName(name, categories)) return ownName(name, categories);
    return null;
  }
  // le genre d'un achat, même sans catégorie de ce nom (lib/spend-sense.js cherche alors la plus proche)
  function genreOf(text) {
    const t = ` ${fold(text).replace(/[^a-z0-9&+-]+/g, ' ')} `;
    return (GUESS.find(([, re]) => re.test(text)) || WORDS.find(([, re]) => re.test(t)) || [null])[0];
  }
  // les mêmes genres dans une phrase (lib/spend-said.js), chacun à sa place ; là, un nom d'enseigne doit être un mot entier,
  // et ceux qui sont aussi un prénom ou un mot de tous les jours ne disent rien. text : déjà passé par fold ; shop : par une enseigne
  const EVERYDAY = /\b(?:jules|jean|marcel|alan|orange|but|lime|bolt|club|courir|drive|amazon|indigo|harmonie|casino|en train|ca marche)\b/g;
  function saidGenres(text) {
    const t = text.replace(EVERYDAY, (w) => '-'.repeat(w.length));
    const out = [];
    for (const [genre, re] of WORDS) { const m = re.exec(t); if (m) out.push({ at: m.index, genre }); }
    for (const [genre, re] of GUESS) {
      const m = re.exec(t);
      if (m && !/[a-z0-9]/.test(t[m.index - 1] || ' ') && !/[a-z0-9]/.test(t[m.index + m[0].length] || ' ')) out.push({ at: m.index, genre, shop: true });
    }
    return out;
  }
  // le nom d'une de ses catégories dit dans la phrase passe avant toute déduction : « loisirs 12 », « un cadeau » pour
  // « Cadeaux », « fête » pour « Cadeaux & fêtes »
  const single = (s) => ` ${fold(s).replace(/[^a-z0-9+-]+/g, ' ').trim().split(' ').map((w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w)).join(' ')} `;
  function namedCategory(text, categories) {
    const t = single(text);
    const has = (x) => x.trim().length > 2 && t.includes(x);
    const names = (categories || []).map((c) => c.name);
    return names.find((n) => has(single(n)) && !/^ (?:autre|diver) $/.test(single(n)))
      || names.find((n) => /[/&,+]| et /i.test(n) && n.split(/[/&,+]| et /i).some((x) => has(single(x)) && !/^ (?:autre|diver) $/.test(single(x)))) || null;
  }
  function sayCategory(text, categories) {
    const t = ` ${fold(text).replace(/[^a-z0-9&+-]+/g, ' ')} `;
    const own = namedCategory(text, categories);
    if (own) return own;
    for (const [name, re] of WORDS) if (re.test(t) && ownName(name, categories)) return ownName(name, categories);
    // « autre 12 » : seulement si rien d'autre ne parle (« un autre resto »)
    return shopCategory(text, categories) || (categories || []).map((c) => c.name).find((n) => t.includes(` ${fold(n)} `)) || null;
  }

  // ---------- le jour ----------
  const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const MONTHS = ['janv(?:ier|\\.)?', 'f[eé]vr(?:ier|\\.)?', 'mars', 'avr(?:il|\\.)?', 'mai', 'juin', 'juil(?:let|\\.)?', 'ao[uû]t', 'sept(?:embre|\\.)?', 'oct(?:obre|\\.)?', 'nov(?:embre|\\.)?', 'd[eé]c(?:embre|\\.)?'];
  const NUM = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10 };
  const B = '(?<![\\p{L}\\d.,/])'; const E = '(?![\\p{L}\\d])';
  const NAME = `(?:${DAYS.join('|')})`;
  const PART = '(?:\\s+(?:matin|midi|apr[eè]s-midi|soir))?';
  const re = (src) => new RegExp(src, 'iu');
  const lastWeekday = (now, wd) => addDays(now, -(((now.getDay() - wd + 6) % 7) + 1)); // toujours avant aujourd'hui
  // le jour et le mois dits : la dernière fois ; avec l'année, ce jour-là ; null s'il n'existe pas ou est à venir
  function past(now, month, day, year) {
    const today = addDays(now, 0);
    for (const y of year ? [year] : [now.getFullYear(), now.getFullYear() - 1]) {
      const d = new Date(y, month, day);
      if (d.getMonth() === month && d.getDate() === day && d <= today) return d;
    }
    return null;
  }
  const NOT_PRICE = '(?!\\s*(?:€|eur|centimes?|cts?(?!\\p{L}))|[.,]\\d)'; // « le 12 € » n'est pas une date
  // dans l'ordre, le plus précis d'abord ; une lecture rend une date, ou null (dit, mais pas sûr)
  const WHEN = [
    [re(`${B}(?:le\\s+)?(\\d{4})-(\\d{2})-(\\d{2})${E}`), (m, now) => past(now, m[2] - 1, +m[3], +m[1])],
    [re(`${B}(?:le\\s+)?(?:${NAME}\\s+)?(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?${E}(?!/)`), (m, now) => past(now, m[2] - 1, +m[1], m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : 0)],
    [re(`${B}(?:le\\s+)?(?:${NAME}\\s+)?(\\d{1,2})(?:er)?\\s+(${MONTHS.join('|')})(?:\\s+(20\\d\\d))?${E}`), (m, now) => past(now, MONTHS.findIndex((x) => re(`^(?:${x})$`).test(m[2])), +m[1], +(m[3] || 0))],
    [re(`${B}(?:le\\s+|la\\s+)?(?:${NAME}\\s+)?(?:de\\s+)?(?:la\\s+)?(?:semaine|mois|ann[ée]e)\\s+(?:derni[eè]re?|pass[ée]e?|prochaine?)${E}`), () => null],
    [re(`${B}(?:apr[eè]s[- ])?demain${PART}${E}`), () => null],
    [re(`${B}(?:ce|le)\\s+week-?end(?:\\s+(?:dernier|pass[ée]|prochain))?${E}`), () => null],
    [re(`${B}avant[- ]hier${PART}${E}`), (m, now) => addDays(now, -2)],
    [re(`${B}hier${PART}${E}`), (m, now) => addDays(now, -1)],
    [re(`${B}(?:aujourd['’]hui|ce (?:matin|midi|soir)|cet apr[eè]s-midi)${E}`), (m, now) => addDays(now, 0)],
    [re(`${B}(?:il\\s+)?y\\s+a\\s+(\\d+|${Object.keys(NUM).join('|')})\\s+(jours?|semaines?)${E}`), (m, now) => addDays(now, -(NUM[m[1].toLowerCase()] || +m[1]) * (/^s/i.test(m[2]) ? 7 : 1))],
    [re(`${B}(?:le\\s+)?${NAME}\\s+prochain${E}`), () => null],
    // « samedi 19 » : le dernier samedi 19 ; pas un samedi → ce n'est pas une date (« courses samedi 34 »)
    [re(`${B}(?:le\\s+)?(${NAME})\\s+(\\d{1,2})(?:er)?${E}${NOT_PRICE}`), (m, now) => {
      for (let k = 0; k < 2; k++) {
        const d = new Date(now.getFullYear(), now.getMonth() - k, +m[2]);
        if (d.getDate() === +m[2] && d <= now && d.getDay() === DAYS.indexOf(m[1].toLowerCase())) return d;
      }
      return undefined;
    }],
    [re(`${B}(?:ce\\s+|le\\s+)?(${NAME})(?:\\s+(?:dernier|pass[ée]))?${PART}${E}`), (m, now) => lastWeekday(now, DAYS.indexOf(m[1].toLowerCase()))],
    [re(`${B}le\\s+(\\d{1,2})(?:er)?${E}${NOT_PRICE}`), (m, now) => {
      for (let k = 0; k < 2; k++) { const d = new Date(now.getFullYear(), now.getMonth() - k, +m[1]); if (d.getDate() === +m[1] && d <= now) return d; }
      return null;
    }],
  ];
  function takeDate(text, now) {
    const days = [];
    for (const [rx, read] of WHEN) {
      const m = rx.exec(text);
      if (!m) continue;
      const d = read(m, now);
      if (d === undefined) continue;
      days.push(d && ymd(d));
      text = `${text.slice(0, m.index)} \u0001 ${text.slice(m.index + m[0].length)}`; // la place du jour : « 34 hier Paul » reste lisible
    }
    if (!days.length) return { text, date: ymd(now), said: false };
    return { text, date: days.every((d) => d && d === days[0]) ? days[0] : null, said: true }; // deux jours : lequel ?
  }

  // ---------- le montant ----------
  const INT = '(?:\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+|\\d+)';
  const L = '(?<![\\p{L}\\d.,:/°-])'; const R = '(?![\\d:/°-]|[.,]\\d)';
  const EUR = '(?:€|euros?(?!\\p{L})|eur(?!\\p{L}))';
  // 2,50 € · 1 234,50 € · 2€50 · 2 euros 50 · € 12 · 90 centimes
  const PRICE = new RegExp(`${L}(\\d+)(?:\\s?€|\\s?euros?\\s)(\\d{2})(?![\\d.,])(?!\\s?${EUR})|${L}(${INT})(?:[.,](\\d{1,2}))?\\s?${EUR}|€\\s?(\\d+)(?:[.,](\\d{1,2}))?${R}|${L}(\\d{1,2})\\s?(?:centimes?|cts?)(?!\\p{L})`, 'giu');
  const PLAIN = new RegExp(`${L}(\\d+)(?:[.,](\\d{1,2}))?${R}(?!\\p{L})`, 'gu');
  const UNIT = /^\s?(?:%|(?:kg|kilos?|g|grammes?|l|litres?|cl|ml|km|m|cm|h|heures?|min|minutes?|jours?|mois|ans?)(?![\p{L}\d]))/iu;
  const CALC = /\d\s*(?:[+*×=]|x\s*(?=\d))\s*\d|\d\s*x(?!\p{L})|(?<!\p{L})x\s*\d/iu; // 2 x 3,50 · 2 + 3
  const EACH = /^\s*(?:l['’](?:un|une|unit[ée])|chacune?|pi[eè]ce|par (?:personne|mois|jour|nuit)|\/)/iu;
  const AFTER_PRICE = /^\s*(?:$|\u0001|[,;.!)–-]|(?:chez|[aà]|au|aux|pour|avec|dans|sur|de|d['’])(?!\p{L})|\p{Lu})/u;
  const valueOf = (int, cents) => Number(String(int).replace(/\D/g, '') + '.' + String(cents || '0').padEnd(2, '0'));
  // → { amount, index, length } ; amount null : absent, ou pas sûr
  function findAmount(text) {
    const none = { amount: null };
    if (CALC.test(text)) return none;
    const priced = [...text.matchAll(PRICE)].map((m) => ({ index: m.index, length: m[0].length, v: m[7] ? Number(m[7]) / 100 : valueOf(m[1] ?? m[3] ?? m[5], m[2] ?? m[4] ?? m[6]) }));
    const plain = [...text.matchAll(PLAIN)].map((m) => ({ index: m.index, length: m[0].length, v: valueOf(m[1], m[2]), cents: m[2] != null }))
      .filter((n) => !UNIT.test(text.slice(n.index + n.length)) && !priced.some((p) => n.index < p.index + p.length && p.index < n.index + n.length));
    const decimals = plain.filter((n) => n.cents);
    const ints = plain.filter((n) => !n.cents);
    let one = null;
    if (priced.length + decimals.length > 1) return none; // deux montants : lequel ?
    if (priced.length) one = priced[0];
    else if (decimals.length) one = decimals[0];
    else if (ints.length === 1) {
      // un entier seul : un prix (« courses 34 »), pas une quantité (« 2 cafés », « 3 Kebab »)
      const after = text.slice(ints[0].index + ints[0].length);
      const first = !/\p{L}/u.test(text.slice(0, ints[0].index));
      if (AFTER_PRICE.test(after) && !(first && /^\s*\p{Lu}/u.test(after)) && !/n[°ºo]\s*$/i.test(text.slice(0, ints[0].index))) one = ints[0];
    }
    if (!one || !(one.v > 0) || one.v > 1e6) return none;
    const before = text.slice(0, one.index);
    if (EACH.test(text.slice(one.index + one.length)) || (/(?<!\p{L})[aà]\s*$/iu.test(before) && ints.some((n) => n !== one && n.v > 1))) return none; // « 2 cafés à 2,50 »
    return { amount: one.v, index: one.index, length: one.length };
  }

  // ---------- la phrase ----------
  const LINK = "(?:chez|[aà]|au|aux|pour|de|du|d['’]|le|la|les|et|en)";
  function nameOf(text) {
    let t = text.replace(/\u0001/g, ' ').replace(/\s+/g, ' ').trim();
    t = t.replace(/^(?:j['’]ai\s+)?(?:pay[ée]|d[ée]pens[ée]|achet[ée])(?!\p{L})\s*/iu, '');
    const lead = new RegExp(`^(?:[\\s,;:.!–-]+|${LINK}(?!\\p{L})\\s*)`, 'iu');
    const tail = new RegExp(`(?:[\\s,;:.!–-]+|\\s${LINK})$`, 'iu');
    for (let was = null; was !== t;) { was = t; t = t.replace(lead, '').replace(/^d['’]\s*(?=\p{L})/u, '').replace(tail, ''); } // « 15 € d'essence » ; « D'Angelo » reste
    return (t ? t[0].toUpperCase() + t.slice(1) : '').slice(0, MAX_DESC).trim();
  }
  /**
   * « courses 34,20 Carrefour samedi » → { amount: 34.2, desc: 'Courses Carrefour', date: '2026-12-19',
   * category: 'Alimentation' }. amount, date ou category null : à remplir par l'utilisateur.
   * categories : celles de l'utilisateur, [{ name }].
   */
  function parseExpense(input, now = new Date(), { categories = [] } = {}) {
    const said = String(input || '').replace(/[\r\n\t\u0001]+/g, ' ').slice(0, 300).trim();
    const day = takeDate(said, now);
    const found = findAmount(day.text);
    const rest = found.amount == null ? day.text : `${day.text.slice(0, found.index)} ${day.text.slice(found.index + found.length)}`;
    const desc = nameOf(rest);
    return { amount: found.amount, desc, date: day.date, category: desc ? sayCategory(rest.replace(/\u0001/g, ' '), categories) : null };
  }

  /** Où parseExpense lit le montant et le jour, dans la phrase telle que tapée : [{ from, to, what: 'amount' | 'date' }]. */
  function marks(input, now = new Date()) {
    let text = String(input || '').replace(/[\r\n\t\u0001]/g, ' ').slice(0, 300); // même longueur que ce qui est tapé
    const out = [];
    for (const [rx, read] of WHEN) {
      const m = rx.exec(text);
      if (!m) continue;
      const d = read(m, now);
      if (d === undefined) continue;
      if (d) out.push({ from: m.index, to: m.index + m[0].trimEnd().length, what: 'date' });
      text = text.slice(0, m.index) + '\u0001'.repeat(m[0].length) + text.slice(m.index + m[0].length);
    }
    const a = findAmount(text.replace(/\u0001+/g, (x) => ' ' + '\u0001'.repeat(x.length - 1)));
    if (a.amount != null) out.push({ from: a.index, to: a.index + a.length, what: 'amount' });
    return out.sort((x, y) => x.from - y.from);
  }

  // un montant tapé (« 2,50 », « 1 234,50 € ») ; null s'il n'est pas clair (« 2.505 », « 1.234,50 »)
  function readAmount(v) {
    const t = String(v ?? '').replace(/[\s\u00a0\u202f€]/g, '');
    return /^\d{1,7}(?:[.,]\d{1,2})?$/.test(t) ? Number(t.replace(',', '.')) : null;
  }

  const api = { parseExpense, marks, readAmount, shopCategory, sayCategory, genreOf, saidGenres, fold, ymd };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexSpendParse = api;
})(typeof window !== 'undefined' ? window : globalThis);
