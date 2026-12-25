// « … et mets-le dans le Tricount Chalet » : ce qu'une phrase de l'utilisateur dit d'un Tricount. Du code pur, sans modèle,
// sans rien écrire : lib/spend-say.js pose les questions et fait, une fois le « oui » donné.
// - splitTri(phrase) → { text (la phrase sans le Tricount), name, spec, verb (« mets-le ») } ou null ;
// - pickList(nom, tricounts) → ceux que ce nom peut dire, sans accent, puis au son (lib/sounds.js) ;
// - readShare(texte) → le partage dit (« en 6 », « pour nous deux », « seulement avec Paul ») ; sharesFor en fait des poids ;
// - habitOf(lignes, tricount) → le partage habituel, `likeOf` la dernière du même nom, au mois près ; shareSaid(…) → comment le dire.
// Titres et prénoms viennent d'autres personnes : passés par `clean` avant d'être dits.
'use strict';
const { nameHeard, soundOf } = require('./sounds');
const { clean } = require('./assent');
const { ratio, fold, lastOf } = require('../public/tricount-add.js');

const MAX_TEXT = 260; // vérifié avant toute lecture
const HABIT_LINES = 12;
const HABIT_MIN = 3; // moins de lignes pareilles n'est pas une habitude
const key = (s) => fold(s).replace(/œ/g, 'oe').replace(/[^a-z0-9]+/g, ' ').trim();

// ---------- la phrase ----------
// « Tricount » tel qu'une dictée l'écrit
const TRI = /(?<!\p{L})(?:tri[- ]?(?:counts?|countes?|comptes?|counte|kounts?|kunt|caunts?|cunt)|tricots?)(?!\p{L})/iu;
const DO = '(?:r?ajoute[rsz]?|mets|mettre|mettez|note[rsz]?|inscris|inscrire|enregistre[rsz]?|partage[rsz]?|compte[rsz]?)';
const IT = '(?:[- ](?:le|la|les|moi|ça|ca|cela|celle-ci|celle-là|(?:cette|la) d[ée]pense))';
const TOO = '(?:aussi|[ée]galement|en même temps|en plus)';
// ce qui mène au mot « Tricount », en fin de texte : « , et mets-le aussi dans le »
const LEAD = new RegExp(`(?:^|[\\s,;.]+)(et |puis |et puis )?(?:${TOO} )?((?:(?:tu (?:peux|pourrais) |peux-tu |je veux |je voudrais )?(?:l['’]|le |la )?${DO}${IT}*(?!\\p{L}) ?))?(?:${TOO} )*(?:(?:seulement|uniquement|juste|que) )?(?:(?:dans|sur|à|pour) (?:(?:le|mon|notre|ce|mes) )?(?:groupe )?|aux? )$`, 'iu');
const SPEND_TOO = /[\s,]*(?:(?:et|puis)\s+)?(?:aussi\s+)?(?:dans|sur|à)\s+mes\s+d[ée]penses(?!\p{L})/iu;
const DAY = '(?:hier|avant-hier|aujourd|ce matin|ce midi|ce soir|cet apr[eè]s|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|il y a|le \\d)';
// où le nom du Tricount s'arrête ; une année en fait partie (« Ski 2026 »)
const NAME_END = new RegExp(`[,;.!?]|(?<![\\p{L}\\d])(?:(?!20\\d\\d(?!\\d))\\d|${DAY}(?!\\p{L}))|(?<!\\p{L})(?:et|avec|sans|sauf|seulement|juste|uniquement|partag\\p{L}*|divis\\p{L}*|c['’]est)(?!\\p{L})`, 'iu');
const EDGE = /^[\s,;.:!?-]+|[\s,;:-]+$/gu;

function splitTri(said) {
  const raw = String(said || '');
  if (raw.length > MAX_TEXT) return null;
  const t = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (/[«»"“”]|https?:|@/.test(t)) return null;
  const m = TRI.exec(t);
  if (!m || TRI.test(t.slice(m.index + m[0].length))) return null;
  const lead = LEAD.exec(t.slice(0, m.index));
  if (!lead) return null;
  const before = readShare(t.slice(0, lead.index), { strict: true });
  let after = t.slice(m.index + m[0].length).replace(SPEND_TOO, ' ');
  const how = readShare(after);
  after = how.rest.replace(/^\s*(?:de |des |du |pour |d['’])?/iu, '').replace(/^(?:la |le |les |l['’])/iu, '');
  const end = NAME_END.exec(after);
  const name = (end ? after.slice(0, end.index) : after).replace(EDGE, '');
  const tail = (end ? after.slice(end.index) : '').replace(EDGE, '');
  let text = [before.rest.replace(EDGE, ''), tail].filter(Boolean).join(tail && /^\p{L}/u.test(tail) ? ', ' : ' ');
  // « j'ai payé 32 € chez le boucher, mets-le dans… », « ajoute au Tricount Chalet 32 € de pain » : l'ordre est dans ce qui a été ôté
  const bare = text.replace(new RegExp(`^(?:(?:ok|bon|alors|euh|cortex|et|oui)(?!\\p{L})[\\s,]*)+`, 'iu'), '').replace(SPEND_TOO, '').replace(new RegExp(`^${TOO}$`, 'iu'), '').replace(EDGE, '');
  if (bare && lead[2] && !new RegExp(`(?<!\\p{L})${DO}(?!\\p{L})`, 'iu').test(bare)) text = `ajoute ${bare}`;
  return { text: bare ? text : '', name, spec: how.spec || before.spec, verb: Boolean(lead[2]) };
}

// ---------- le partage dit ----------
const NUMBERS = { deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12 };
const N = `(\\d{1,2}|${Object.keys(NUMBERS).join('|')})`;
const CUT = '(?:partag\\p{L}*|divis\\p{L}*|coup\\p{L}*)';
const ONLY = '(?:seulement|juste|uniquement|rien que)';
const STOP = `(?=\\s*(?:$|[;.!?]|(?<!\\p{L})(?:dans|sur|${DAY})(?!\\p{L})))`;
const WHO = `(\\p{L}[\\p{L}'’ ,-]{0,80}?)${STOP}`;
const rule = (src) => new RegExp(`[\\s,]*(?<!\\p{L})(?:${src})`, 'iu');
const END = '(?![\\p{L}\\d€])(?! ?(?:€|euros?|fois|h(?!\\p{L})|heures?|jours?|%))';
const EVERY = rule(`(?:${CUT} )?(?:(?:entre|pour|avec|à) )(?:tout le monde|nous tous|tous|toutes|tout le groupe)${END}`);
const TWO = rule(`(?:(?:${CUT}|${ONLY}) )?(?:(?:pour|entre|à) nous (?:deux|2)|moiti[ée][- ]moiti[ée])${END}`);
const COUNT = rule(`${CUT} (?:en|entre|par|à|pour) (?:nous )?${N}(?: (?:parts?(?: [ée]gales)?|personnes))?${END}`);
const COUNT_END = rule(`(?:(?:pour|entre) nous |en |à |entre |on est |pour )${N}(?: (?:parts?(?: [ée]gales)?|personnes))?${END}(?=\\s*(?:$|[,;.!?]))`);
const WITH = rule(`(?:${CUT} (?:seulement |juste |uniquement )?|${ONLY} )(avec|entre|pour) ${WHO}`);
const WITH_AFTER = rule(`(avec|entre) ${WHO}`);
const BUT = rule(`(?:tout le monde )?(?:sans|sauf|pas pour) ${WHO}`);
/** strict : dans la phrase elle-même, où « resto avec Paul » dit la dépense ; sinon (après le Tricount, ou en réponse) → { spec, rest } */
function readShare(text, { strict = false } = {}) {
  const t = String(text || '').slice(0, MAX_TEXT);
  const take = (re, of) => { const m = re.exec(t); return m && { spec: of(m), rest: `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}` }; };
  const count = (m) => ({ n: NUMBERS[m[1].toLowerCase()] || Number(m[1]) });
  const people = (m) => ({ names: m[2], mine: m[1].toLowerCase() !== 'pour' });
  return take(EVERY, () => ({ all: true })) || take(TWO, () => ({ n: 2 })) || take(COUNT, count) || take(WITH, people)
    || (!strict && (take(BUT, (m) => ({ without: m[1] })) || take(WITH_AFTER, people) || take(COUNT_END, count))) || { spec: null, rest: t };
}

// ---------- quel Tricount, quelles personnes ----------
const SMALL = new Set('de du des d la le les l a au aux pour en et nos notre mon ma mes ce'.split(' '));
const COMMON = new Set('vacances weekend week end voyage groupe tricount depenses annee mois noel ete hiver'.split(' '));
/** lists : [{ id, title }] → un seul : c'est lui ; plusieurs : à demander ; aucun : pas reconnu */
function pickList(name, lists) {
  const said = key(name).split(' ').filter((w) => w && !SMALL.has(w));
  if (!said.length) return lists.length === 1 ? lists : [];
  const scored = lists.map((l) => {
    const title = key(l.title).split(' ').filter((w) => w && !SMALL.has(w));
    const hit = said.filter((w) => title.includes(w));
    // un mot propre à ce titre compte plus que « vacances » ; tout le titre dit départage
    return { l, n: hit.reduce((s, w) => s + (COMMON.has(w) || /^\d+$/.test(w) ? 1 : 10), 0) * 4 + (hit.length && title.every((w) => said.includes(w)) ? 2 : 0) + (hit.length === said.length ? 1 : 0) };
  });
  const top = Math.max(0, ...scored.map((x) => x.n));
  // « vacances » seul ne reconnaît qu'un titre entier : le nom propre dit à côté peut être celui d'un autre, mal entendu
  if (top >= 40 || (top && said.every((w) => COMMON.has(w)))) return scored.filter((x) => x.n === top).map((x) => x.l);
  const words = said.filter((w) => !COMMON.has(w)).join(' ');
  if (!words) return [];
  // un mot du titre d'abord, puis tous ses mots propres : « Montagne » et « Montagne 2026 » ne se font pas concurrence
  for (const parts of [(t) => t, (t) => [t.join(' ')]]) {
    const of = new Map();
    for (const l of lists) for (const w of new Set(parts(key(l.title).split(' ').filter((x) => !COMMON.has(x) && !SMALL.has(x) && !/^\d+$/.test(x))))) if (w.length >= 3) of.set(w, [...(of.get(w) || []), l]);
    const heard = sounds(words, [...of.keys()]);
    if (heard) return of.get(heard);
  }
  return [];
}
// un nom court (« Pol ») : exactement le même son, et un seul
function sounds(said, names) {
  const long = nameHeard(said, names);
  if (long) return long;
  const same = names.filter((n) => soundOf(n.replace(/ /g, '')) === soundOf(said.replace(/ /g, '')));
  return same.length === 1 ? same[0] : null;
}
/** Les personnes nommées → { who: [uuid], me } ou { unknown: le nom qui manque } */
function people(text, list) {
  const others = list.members.filter((m) => m.uuid !== list.me);
  const who = [];
  let me = false;
  for (const one of String(text || '').split(/,|(?<!\p{L})(?:et|avec|puis)(?!\p{L})/iu).map((x) => key(x)).filter(Boolean)) {
    if (/^(?:moi|nous|toi|je|moi meme)$/.test(one)) { me = true; continue; }
    let hit = others.filter((m) => key(m.name) === one);
    if (!hit.length) hit = others.filter((m) => key(m.name).split(' ')[0] === one);
    if (!hit.length) {
      const heard = sounds(one, [...new Set(others.flatMap((m) => [key(m.name), key(m.name).split(' ')[0]]))].filter(Boolean));
      hit = heard ? others.filter((m) => key(m.name) === heard || key(m.name).split(' ')[0] === heard) : [];
    }
    if (hit.length !== 1) return { unknown: clean(one, 40) };
    who.push(hit[0].uuid);
  }
  return { who: [...new Set(who)], me };
}

// ---------- pour qui, et combien chacun ----------
const equal = (who) => Object.fromEntries(who.map((u) => [u, 1]));
const plain = (e) => e.active && e.kind === 'expense' && e.coherent && !e.foreign;
const usable = (e, list) => plain(e) && Object.keys(e.shares).every((u) => list.members.some((m) => m.uuid === u));
const weightsIn = (e) => { const s = Object.fromEntries(Object.entries(e.shares).filter(([, v]) => v > 0).map(([u, v]) => [u, Math.round(v * 100)])); return ratio(s) || s; };
/** La dernière qu'il a payée sous ce nom, au mois près (« Loyer mai » pour « Loyer juin »), si tout le monde est encore là */
function likeOf(entries, list, desc) {
  const x = lastOf(entries.filter((e) => plain(e) && e.payer === list.me && Object.keys(weightsIn(e)).length).sort((a, b) => b.date.localeCompare(a.date)), desc);
  return x && usable(x, list) ? x : null;
}
/** La dernière dépense de ce nom, sinon ce que le groupe fait le plus souvent, sinon tout le monde → { membre: poids } */
function habitOf(entries, list, desc) {
  const past = entries.filter((e) => usable(e, list) && Object.keys(weightsIn(e)).length).sort((a, b) => b.date.localeCompare(a.date));
  const same = likeOf(entries, list, desc);
  if (same) return weightsIn(same);
  const seen = new Map();
  const recent = past.filter((e) => Object.values(e.shares).filter((v) => v > 0).length > 1).slice(0, HABIT_LINES);
  for (const e of recent) { const w = weightsIn(e); const k = JSON.stringify(Object.entries(w).sort()); seen.set(k, { w, n: (seen.get(k)?.n || 0) + 1 }); }
  const top = [...seen.values()].sort((a, b) => b.n - a.n)[0];
  return top && top.n >= HABIT_MIN && top.n * 2 > recent.length && top.w[list.me] ? top.w : equal(list.members.map((m) => m.uuid));
}
const names = (list) => list.members.filter((m) => m.uuid !== list.me).map((m) => clean(m.name, 40));
const and = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} et ${all[all.length - 1]}` : all[0] || '');
/** Le partage dit, ou l'habituel → { weights, like : le nom de la dépense dont il est repris } ou { ask } : ce qu'il faut demander */
function sharesFor(spec, list, entries, desc) {
  const all = list.members.map((m) => m.uuid);
  const habit = habitOf(entries, list, desc);
  if (!spec) { const like = likeOf(entries, list, desc); return { weights: habit, ...(like ? { like: fold(like.desc) === fold(desc) ? '' : like.desc } : {}) }; }
  const whom = `Avec qui ? Dans ce Tricount, il y a ${and(names(list).slice(0, 12))}.`;
  if (spec.all) return { weights: equal(all) };
  if (spec.n) {
    if (spec.n === all.length) return { weights: equal(all) };
    if (spec.n === Object.keys(habit).length) return { weights: equal(Object.keys(habit)) };
    return { ask: spec.n > all.length ? `Vous n'êtes que ${all.length} dans ce Tricount. ${whom}` : whom };
  }
  const p = people(spec.names || spec.without, list);
  if (p.unknown) return { ask: `Je ne trouve pas « ${p.unknown} ». ${whom}` };
  if (spec.without) { const left = all.filter((u) => !p.who.includes(u) && !(p.me && u === list.me)); return left.length ? { weights: equal(left) } : { ask: whom }; }
  const who = [...(p.me || spec.mine ? [list.me] : []), ...p.who];
  return p.who.length || p.me ? { weights: equal(who) } : { ask: whom };
}
/** shares : en centimes → « partagé en 10 », « partagé entre toi et Paul », « partagé en parts inégales, dont Paul 10,67 € » */
function shareSaid(shares, list, euro) {
  const who = Object.keys(shares).filter((u) => shares[u] > 0);
  const nameOf = (u) => (u === list.me ? 'toi' : clean(list.members.find((m) => m.uuid === u)?.name, 40) || '?');
  const order = [...who.filter((u) => u === list.me), ...who.filter((u) => u !== list.me)];
  const v = who.map((u) => shares[u]);
  if (who.length === 1) return `pour ${nameOf(who[0])} seulement`;
  if (Math.max(...v) - Math.min(...v) > 1) return `partagé en parts inégales${who.length <= 4 ? ` : ${order.map((u) => `${nameOf(u)} ${euro(shares[u] / 100)}`).join(', ')}` : ` entre ${who.length} personnes`}`;
  if (who.length === list.members.length && who.length > 2) return `partagé en ${who.length}`;
  if (who.length <= 4) return `partagé entre ${and(order.map(nameOf))}`;
  const out = list.members.filter((m) => !who.includes(m.uuid)).map((m) => nameOf(m.uuid));
  return `partagé en ${who.length}${out.length <= 3 ? `, sans ${and(out)}` : ''}`;
}

/** « Boucher, le rôti farci » → { shop: 'Boucher, rôti farci', thing: 'Rôti farci' } : le groupe lit ce que c'est, la banque dira le marchand */
function thingOf(desc) {
  const m = /^([^,]{2,40}),\s*(?:c['’](?:est|[ée]tait)\s+)?(?:(?:le|la|les|un|une|des|du)\s+|l['’])(.{2,})$/iu.exec(desc);
  if (!m) return { shop: desc, thing: desc };
  const thing = m[2].trim();
  return { shop: `${m[1].trim()}, ${thing}`.slice(0, 60).trim(), thing: thing[0].toUpperCase() + thing.slice(1) };
}

module.exports = { TRI, splitTri, pickList, readShare, sharesFor, shareSaid, habitOf, people, thingOf, MAX_TEXT };
