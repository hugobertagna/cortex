// Les groupes (écran Argent) : un projet partagé (des vacances, une coloc, un cadeau) à travers plusieurs tricounts, la
// banque et ce que l'utilisateur note à la main. Cortex lit, rapproche et demande ; il n'écrit rien dans un tricount d'ici.
// Tout se compte en centimes, par des fonctions pures (`compute`) ; `Groups` lit les sources et garde les choix.
// - Trois choses, jamais mélangées : un ACHAT (son prix, qui l'avance, la part de chacun), ses PAIEMENTS (acompte, solde)
//   et les REMBOURSEMENTS. Une même chose se voit à plusieurs endroits, chacun avec sa clé : `b:<réf>` une opération de la
//   banque, `t:<clé>` une ligne de tricount, `n:<id>` une ligne notée à la main.
// - Vu deux fois : compté une fois. Réuni sans demander seulement si c'est la même personne, le même montant, à SURE_DAYS
//   jours près, à deux endroits, sans autre candidat ; au moindre doute, une question (`asks`), et une seule fois compté en
//   attendant la réponse. Une opération de la banque n'entre dans un groupe que par un clic.
// - « M'a remboursé », « Tout le monde m'a remboursé » (`ok`, `settled`) : la parole de l'utilisateur suffit, sans preuve ni question
//   ensuite. Elle couvre ce qui restait ce jour-là (`upTo`) ; une preuve trouvée après ne compte pas en plus.
// - « Tout le monde m'a remboursé cet achat » (`paid`) : la même parole pour un seul achat payé par l'utilisateur. Le groupe reste
//   ouvert ; les autres dettes, dans les deux sens, ne bougent pas. Un remboursement déjà vu n'est mis sur cet achat que s'il va
//   avec lui (`cover`) : il ne compte alors pas en plus de la parole, ni en moins des autres dettes.
// - Un virement dont le motif nomme autre chose (`elsewhere`) n'est demandé que si son montant va avec le groupe.
// - Un prénom ne fait pas une personne : le membre d'un tricount n'est relié à quelqu'un du groupe que par un clic (`who`).
// - Ce que chacun doit : sa part des achats avancés par l'utilisateur, moins la part de l'utilisateur dans les siens, moins
//   ses remboursements. Le prix total compte dès qu'il est connu, même payé en plusieurs fois.
// - Dans Mes Dépenses, la somme des parts d'un groupe ne dépasse jamais la part de l'utilisateur (`left`), revérifiée à l'envoi ;
//   un remboursement noté en « Revenus » en plus d'une dépense déjà réduite à sa part est dit (`alerts`) ; en « Remboursements reçus »,
//   il est à sa place : Mes Dépenses ne le compte pas dans le budget.
// `groups.json` des données locales, chiffré en entier par lib/secrets.js : noms, choix, lignes notées ; de la banque, la
// référence seulement, jamais un libellé ni un montant (docs/banque/SECURITE.md). Banque illisible : le groupe le dit et rien ne s'envoie.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const secrets = require('./secrets');
const { replaceFile } = require('./replace-file');
const { readOperations, dayOf, readable } = require('./bank-cards');
const { refIn, typedRef } = require('./spending');
const { pickCategory, isIncome, isRefund, INSIDE } = require('./spend-sense');
const { idOf } = require('./tricount-cards');
const { tie, lineFor, whoKey, owedBack, named, sameWord } = require('./group-links');
const { paybackOf, paidParts, advances, unseenBacks, buysOf } = require('./payback');
const { wordsOf } = require('./spend-words');

const ME = 'me';
const DAY = 864e5;
const SETTLED = 5; // centimes : un arrondi, pas une dette
const SURE_DAYS = 3;
const SAME_DAYS = 60; // un même remboursement noté bien après
const NOTED_DAYS = 45; // une date notée de mémoire
const SPENT_DAYS = 10; // comme l'import bancaire de Mes Dépenses
const BEFORE_DAYS = 200; // on rembourse parfois avant
const AFTER_DAYS = 400;
const WORTH = 2000; // 20 € : en dessous, un montant égal ne dit rien à lui seul
const MAX_PEOPLE = 60;
const MAX_ROWS = 40;
// les mots d'un motif qui ne disent pas pour quoi
const PLAIN = /^(?:virements?|rembours\w*|remb|rbt|rembt|merci|parts?|argent|dettes?|comptes?|acompte|arrhes|solde|reste|total|totalite|moitie|paiement|tricount|facture|euros?|eur|mois|jour|semaine|vacances|voyage|sejour|week|end|weekend|bisous?|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|une?|les|des|mon|mes|ton|tes|son|ses|notre|nos|vos|tout|toute|tous|que|qui|est|sur|par)$/;
const PROJECT = /vacance|week-?end|voyage|\bski\b|s[ée]jour|anniv|cadeau|coloc|mariage|\bev[jgf]+\b|camping|road ?trip|festival|no[ëe]l|r[ée]veillon/i;
const fail = (message, status = 400, more = {}) => Object.assign(new Error(message), { status, ...more });
const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const cents = (v) => Math.round(Number(v) * 100);
const plainly = (c) => (c / 100).toFixed(2).replace('.', ',');
const euro = (c) => (c / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: c % 100 ? 2 : 0 });
const num = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / DAY);
const isMonth = (d) => /^\d{4}-\d{2}$/.test(d || '');
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !Number.isNaN(Date.parse(d)) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const dayFr = (d) => (isMonth(d) ? `en ${MONTHS[d.slice(5) - 1]}` : `le ${Number(d.slice(8)) === 1 ? '1er' : Number(d.slice(8))} ${MONTHS[d.slice(5, 7) - 1]}`);

// ---------- les calculs ----------
/** Un montant en centimes partagé selon des parts ({ id: poids }) : la somme tombe toujours juste ; les centimes qui restent vont un par un, l'utilisateur d'abord. */
function split(total, parts) {
  const ids = Object.keys(parts).filter((id) => parts[id] > 0).sort((a, b) => (b === ME) - (a === ME));
  const sum = ids.reduce((n, id) => n + parts[id], 0);
  const out = {};
  let left = total;
  for (const id of ids) { out[id] = Math.floor((total * parts[id]) / sum); left -= out[id]; }
  for (const id of ids) if (left > 0) { out[id]++; left--; }
  return out;
}
// jours d'écart ; une date sans son jour (« juin ») vaut tout le mois
function gap(a, b) {
  const ends = (d) => { if (!isMonth(d)) return [num(d), num(d)]; const [y, m] = d.split('-').map(Number); return [num(d + '-01'), num(new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10))]; };
  const [a1, a2] = ends(a);
  const [b1, b2] = ends(b);
  return Math.max(0, b1 - a2, a1 - b2);
}
const emptyWorld = () => ({ lists: [], ops: null, blind: false, marks: {}, tri: {}, expenses: null, money: null, ties: null });
// ce que les autres groupes ont pris ligne par ligne : une ligne choisie passe avant un tricount pris en entier
function takenBy(others) {
  return { ids: new Set(others.flatMap((o) => [...Object.keys(o.links), ...Object.values(o.lists).flatMap((l) => (l.all ? [] : l.keys.map((k) => 't:' + k)))])), lists: new Set(others.flatMap((o) => Object.keys(o.lists).filter((id) => o.lists[id].all))) };
}

const sum2 = (list) => list.reduce((n, v) => n + v, 0);
// « M'a remboursé », « J'ai rendu » : ce qui manque pour arriver à ce qui était dû ce jour-là, sans preuve ; ce qui s'ajoute après reste
// dû, dans les deux sens (most, other : ce qui restait, et ce qui était dû dans l'autre sens ; with : les achats dits remboursés qu'il compte aussi ; absents d'avant)
function wordOf(ok, p, got) {
  if (!ok) return 0;
  const most = ok.most ?? Infinity;
  const since = ok.other === undefined ? 0 : Math.max(0, (ok.up ? p.owe : p.lend) - ok.other);
  if (ok.up) return Math.min(most, Math.max(0, ok.upTo - got), Math.max(0, p.rest + since));
  return -Math.min(most, Math.max(0, got - ok.upTo), Math.max(0, since - p.rest)) || 0;
}
/**
 * Les remboursements d'une personne qui vont avec les achats qu'elle a déjà remboursés (la parole de l'utilisateur) : la parole ne
 * couvre que ce qui manque (`word`), et le reste de ses remboursements compte pour ses autres dettes. paid : [{ s: sa part, at, had }] ;
 * ins : ses remboursements ; others : les montants de ses autres dettes. Pour un achat, dans l'ordre :
 * - ceux qui font exactement sa part, seuls ou à plusieurs, reçus avant le clic (SURE_DAYS de plus : le temps de la banque) ;
 * - sinon ceux d'avant le clic qui ne sont pas le montant exact d'une autre dette. Dans le doute, donc, l'autre dette reste due.
 * Une ligne notée à la main après le clic est pour autre chose, sauf si elle ne tombe juste que sur cet achat.
 */
function cover(paid, ins, others) {
  const left = new Map(ins.map((m) => [m, m.amount]));
  const like = (a) => others.some((v) => v > SETTLED && Math.abs(v - a) <= SETTLED);
  for (const x of [...paid].sort((a, b) => a.at - b.at)) {
    const day = localDay(x.at);
    // noté à la main avant le clic : avant, même daté de demain (le téléphone a passé minuit, pas le serveur)
    const before = (m, days) => m.ids.some((id) => x.had.includes(id)) || (isMonth(m.date) ? m.date <= day.slice(0, 7) : num(m.date) - num(day) <= days);
    const after = (m) => m.ids.some((id) => id.startsWith('n:') && !x.had.includes(id));
    const free = ins.filter((m) => left.get(m) > 0);
    const sum = (list) => list.reduce((n, m) => n + left.get(m), 0);
    const exact = (list, want, picked = []) => {
      if (picked.length && Math.abs(want) <= SETTLED) return picked;
      if (want <= SETTLED) return null;
      for (const [i, m] of list.entries()) { const hit = exact(list.slice(i + 1), want - left.get(m), [...picked, m]); if (hit) return hit; }
      return null;
    };
    const hit = exact(free.filter((m) => before(m, SURE_DAYS) && !(after(m) && like(left.get(m)))).slice(-12), x.s);
    const some = hit || free.filter((m) => before(m, 0) && !after(m) && !like(left.get(m)));
    x.seen = hit ? sum(hit) : Math.min(x.s, sum(some));
    x.word = x.s - x.seen;
    let take = x.seen;
    for (const m of some) { const n = Math.min(take, left.get(m)); left.set(m, left.get(m) - n); take -= n; }
  }
}

/** Le motif de ce virement parle d'autre chose que ce groupe. themes : le nom du groupe, de ses achats, de ses tricounts. Sans motif lisible : non. */
function elsewhere(o, themes, names, ops) {
  const { person, name, memo } = readable(o.label);
  if (!person || !memo) return false;
  const kin = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
  const said = wordsOf(memo);
  if (said.some((a) => themes.some((t) => wordsOf(t).some((b) => kin(a, b))))) return false;
  // un second nom de famille n'est pas un motif : il est dans chaque virement de cette personne
  const twins = ops.filter((x) => x.ref !== o.ref).map((x) => readable(x.label)).filter((x) => x.person && x.name.replace(/^Virement \S+ ?/, '') === name.replace(/^Virement \S+ ?/, ''));
  return said.some((a) => !PLAIN.test(a) && !names.some((n) => named(a, n)) && !(twins.length && twins.every((x) => wordsOf(x.memo).includes(a))));
}

/**
 * Un groupe et ce que l'on sait maintenant → tout ce que l'écran montre. world : { lists (tricounts lus), ops (opérations de la banque, ou null),
 * blind (reliée mais illisible), marks (bank-cards.json), tri (tricount-cards.json), expenses (Mes Dépenses, ou null) }.
 * asks : les questions, la première d'abord ; chacune porte ses effets (`does`), retirés avant l'écran.
 */
function compute(g, world, others = []) {
  const w = { ...emptyWorld(), ...world };
  const taken = takenBy(others);
  const asks = [];
  const apart = [];
  const lost = [];
  let blind = false;
  const shut = Boolean(g.settled); // réglé, l'utilisateur l'a dit : plus rien n'est cherché ni demandé
  const people = new Map(g.people.map((p) => [p.id, { id: p.id, name: p.name, parts: p.parts, due: 0, got: 0, backs: [] }]));
  const nameFor = (id) => people.get(id)?.name || 'quelqu\'un';
  const parts = Object.fromEntries(g.people.map((p) => [p.id, p.parts]));
  const titleOf = (id) => w.lists.find((l) => l.id === id)?.title || 'Tricount';
  const ops = new Map((w.ops || []).map((o) => [o.ref, { ...o, c: Math.abs(cents(o.amount)), day: dayOf(o) }]));
  const linked = (kind) => Object.entries(g.links).filter(([id, l]) => id.startsWith('b:') && l[kind]).map(([id, l]) => ({ id, l, op: ops.get(id.slice(2)) }));

  // ----- qui est qui : le membre d'un tricount → une personne du groupe -----
  const findPerson = (list, uuid, sure = true) => {
    if (uuid === list.me) return ME;
    const said = own(g.who, `${list.id}:${uuid}`);
    if (said) return said === 'none' || !people.has(said) ? null : said;
    if (sure) return null; // le même prénom : une proposition, jamais une réponse
    const name = list.members.find((m) => m.uuid === uuid)?.name || '';
    const alone = (key) => { const hits = g.people.filter((p) => p.id !== ME && key(p.name) === key(name)); return key(name) && hits.length === 1 && list.members.filter((m) => key(m.name) === key(name)).length === 1 ? hits[0].id : null; };
    return alone(fold) || alone((n) => fold(n).split(' ')[0]);
  };
  const strangers = new Map(); // membres sans personne : comptés sous leur nom, et demandés
  const personOf = (list, uuid) => {
    const known = findPerson(list, uuid);
    if (known) return known;
    const id = `${list.id}:${uuid}`;
    if (!people.has(id)) {
      people.set(id, { id, name: list.members.find((m) => m.uuid === uuid)?.name || 'Quelqu\'un', parts: 0, guest: true, due: 0, got: 0, backs: [] });
      if (!own(g.who, id)) strangers.set(id, { list, uuid });
    }
    return id;
  };

  // ----- les lignes des tricounts du groupe -----
  const costs = [];
  const sights = []; // remboursements vus : { id, place, from, to, amount, date }
  const refund = (e, list) => Object.keys(e.shares).filter((u) => u !== e.payer && e.shares[u] > 0).map((u) => ({ id: 't:' + e.key, place: list.id, from: personOf(list, e.payer), to: personOf(list, u), amount: cents(e.shares[u]), date: e.date }));
  const needMe = [];
  for (const [id, sel] of Object.entries(g.lists)) {
    const list = w.lists.find((l) => l.id === id);
    if (!list) { lost.push({ id: 'l:' + id, text: 'Un Tricount de ce groupe n\'est plus branché : ses lignes ne comptent plus.' }); blind = true; continue; }
    if (!list.me) { needMe.push({ id: list.id, title: list.title, members: list.members }); blind = true; continue; }
    for (const e of list.entries) {
      const key = 't:' + e.key;
      if (!(sel.all ? !taken.ids.has(key) : sel.keys.includes(e.key))) continue;
      const line = { id: key, label: e.desc || 'Dépense', date: e.date, amount: cents(e.amount), place: list.id };
      if (!e.active) { if (!sel.all) apart.push({ ...line, why: 'supprimée dans Tricount' }); continue; }
      if (own(g.links, key)?.back) continue; // compté plus bas comme un remboursement
      if (e.kind === 'income' || e.kind === 'other') { apart.push({ ...line, why: e.kind === 'income' ? 'un revenu du groupe, pas une dépense' : 'une ligne que Cortex ne connaît pas' }); continue; }
      if (e.currency !== 'EUR' || (e.kind === 'expense' && !e.coherent)) { apart.push({ ...line, amount: null, why: e.currency !== 'EUR' ? 'dans une autre monnaie que l\'euro' : 'ses montants ne tombent pas juste' }); continue; }
      const said = own(g.said, 'eur:' + e.key);
      if (e.foreign && said !== 'yes') {
        if (!said) asks.push({ id: 'eur:' + e.key, kind: 'eur', holds: true, text: `« ${line.label} » a été payé dans une autre monnaie. Tricount l'a converti en ${euro(line.amount)}. On compte ce montant ?`, choices: [{ v: 'yes', label: 'Oui, ce montant', does: [['said', 'eur:' + e.key, 'yes']] }, { v: 'no', label: 'Non, laisse-le', does: [['said', 'eur:' + e.key, 'no']] }] });
        else apart.push({ ...line, why: 'dans une autre monnaie, laissé de côté' });
        continue;
      }
      if (e.kind === 'refund') { sights.push(...refund(e, list)); continue; }
      const shares = {};
      for (const [u, v] of Object.entries(e.shares)) if (v) { const p = personOf(list, u); shares[p] = (shares[p] || 0) + cents(v); }
      const by = personOf(list, e.payer);
      const off = line.amount - Object.values(shares).reduce((n, v) => n + v, 0); // un centime d'arrondi de Tricount : pour celui qui avance
      if (off) shares[by] = (shares[by] || 0) + off;
      costs.push({ ...line, by, shares, pays: [], tri: [e.key] });
    }
  }

  // ----- les achats notés à la main, leurs paiements -----
  const hand = g.costs.map((c) => ({ id: c.id, label: c.label, total: c.total, by: c.by, date: null, place: 'hand', pays: [], tri: [] }));
  const costOf = (id) => hand.find((c) => c.id === id) || costs.find((c) => c.id === id);
  const replaced = new Set(); // une ligne notée, retrouvée depuis à la banque
  for (const { id, l, op } of linked('pay')) {
    const c = costOf(l.pay);
    if (l.same) replaced.add(l.same);
    if (!c || !op) { blind = true; if (w.ops && !op) lost.push({ id, text: 'Un paiement relié n\'est plus dans la liste de ta banque.' }); continue; }
    c.pays.push({ id, also: l.same || null, amount: op.c, date: op.day, from: 'bank' });
  }
  for (const n of g.notes) {
    if (n.kind !== 'pay' || replaced.has('n:' + n.id)) continue;
    const c = costOf(n.cost);
    if (c) c.pays.push({ id: 'n:' + n.id, amount: n.amount, date: n.date, from: 'hand' });
  }
  const sum = (list, k = 'amount') => list.reduce((n, x) => n + x[k], 0);
  for (const c of hand) {
    c.pays.sort((a, b) => a.date.localeCompare(b.date));
    c.amount = c.total ?? sum(c.pays);
    c.date = c.pays[0]?.date || null;
    c.shares = split(c.amount, parts);
    if (c.total != null && sum(c.pays) > c.total + SETTLED) {
      const now = sum(c.pays);
      const key = `over:${c.id}:${now}`;
      if (!own(g.said, key)) asks.push({ id: key, kind: 'over', holds: true, text: `Tu as payé ${euro(now)} pour « ${c.label} », plus que le prix prévu (${euro(c.total)}). Le vrai prix est ${euro(now)} ?`, choices: [{ v: 'yes', label: `Oui, ${euro(now)}`, does: [['total', c.id, now]] }, { v: 'no', label: 'Non', does: [['said', key, 'no']] }] });
      else c.over = true;
    }
  }

  // ----- le même achat à deux endroits : compté une fois -----
  const drop = new Set();
  const absorb = (c, list, sure) => {
    for (const t of list) { drop.add(t.id); c.tri.push(...t.tri); c.also = [...(c.also || []), t.place]; c.pays.push(...t.pays); }
    if (!sure) c.check = true;
    if (sum(list) !== c.amount) return; // un paiement seulement : le partage reste celui du groupe
    c.shares = {};
    for (const t of list) for (const [p, v] of Object.entries(t.shares)) c.shares[p] = (c.shares[p] || 0) + v;
  };
  const free = (c, t) => !drop.has(t.id) && t.by === c.by && t.id !== c.id && !own(g.said, `cost:${c.id}:${t.id}`);
  const askCost = (c, list) => {
    const said = (v) => list.map((t) => ['said', `cost:${c.id}:${t.id}`, v]);
    asks.push({
      id: `cost:${c.id}:${list.map((t) => t.id).join('+')}`, kind: 'cost', holds: true, text: `${list.map((t) => `« ${t.label} », ${euro(t.amount)}`).join(' et ')} dans « ${titleOf(list[0].place)} » : c'est déjà compté dans « ${c.label} » (${euro(c.amount)}) ?`, why: 'Compté une seule fois en attendant ta réponse.',
      choices: [{ v: 'yes', label: 'Oui, le même achat', does: list.map((t) => ['link', t.id, { same: c.id }]) }, { v: 'no', label: 'Non, un autre', does: said('no') }],
    });
  };
  for (const c of hand) absorb(c, costs.filter((t) => own(g.links, t.id)?.same === c.id), true);
  for (const c of hand) {
    if (!c.amount) continue;
    const mine = costs.filter((t) => free(c, t));
    const kin = (t) => sameWord(t.label, c.label) || /\b(acompte|solde|arrhes)\b/i.test(t.label);
    let hit = mine.filter((t) => t.amount === c.amount && (t.amount >= WORTH || kin(t))).slice(0, 1);
    if (!hit.length) {
      const some = mine.filter(kin).slice(0, 20);
      for (const [i, a] of some.entries()) for (const [j, b] of some.entries()) {
        if (hit.length || j <= i || a.place !== b.place) continue;
        if (a.amount + b.amount === c.amount) hit = [a, b];
        else { const x = some.slice(j + 1).find((y) => y.place === a.place && a.amount + b.amount + y.amount === c.amount); if (x) hit = [a, b, x]; }
      }
    }
    if (!hit.length) hit = mine.filter((t) => c.pays.some((p) => p.amount === t.amount && gap(p.date, t.date) <= NOTED_DAYS) && (t.amount >= WORTH || kin(t))).slice(0, 1);
    if (hit.length) { askCost(c, hit); absorb(c, hit, false); }
  }
  for (const [i, a] of costs.entries()) {
    if (drop.has(a.id)) continue;
    const told = costs.filter((t) => own(g.links, t.id)?.same === a.id && !drop.has(t.id));
    if (told.length) absorb(a, told, true);
    const twin = costs.slice(i + 1).find((t) => free(a, t) && t.place !== a.place && t.amount === a.amount && gap(t.date, a.date) <= SPENT_DAYS);
    if (twin) { askCost(a, [twin]); absorb(a, [twin], false); }
  }
  const all = [...hand, ...costs.filter((c) => !drop.has(c.id))].filter((c) => c.amount || c.total != null || c.pays.length);

  // ----- les remboursements, chacun une fois -----
  for (const { id, l, op } of linked('back')) {
    if (!op && (shut || own(g.ok, l.back))) continue; // réglé : il ne manque à personne
    if (!op) { blind = true; if (w.ops) lost.push({ id, text: `Un virement de ${nameFor(l.back)} n'est plus dans la liste de ta banque.` }); continue; }
    sights.push({ id, place: 'bank', from: op.amount > 0 ? l.back : ME, to: op.amount > 0 ? ME : l.back, amount: op.c, date: op.day });
  }
  for (const [id, l] of Object.entries(g.links)) {
    if (!id.startsWith('t:') || !l.back) continue;
    const list = w.lists.find((x) => id.startsWith(`t:${x.id}:`));
    const e = list?.entries.find((x) => 't:' + x.key === id && x.active);
    if (!e && (shut || own(g.ok, l.back))) continue;
    if (!e) { lost.push({ id, text: `Un remboursement de ${nameFor(l.back)} n'est plus dans Tricount.` }); blind = true; continue; }
    sights.push({ id, place: list.id, from: l.back, to: ME, amount: cents(e.shares[list.me] || 0), date: e.date, spent: e.kind === 'expense' });
  }
  for (const n of g.notes) if (n.kind === 'back') sights.push({ id: 'n:' + n.id, place: 'hand', from: n.out ? ME : n.who, to: n.out ? n.who : ME, amount: n.amount, date: n.date });
  const moves = merge(sights.filter((s) => (s.from === ME) !== (s.to === ME)), g.said);
  for (const m of moves) {
    for (const q of shut || own(g.ok, m.from === ME ? m.to : m.from) ? [] : m.asks) {
      const label = (s) => `${dayFr(s.date)} ${s.place === 'bank' ? 'sur ton compte' : s.place === 'hand' ? 'noté par toi' : `dans « ${titleOf(s.place)} »`}`;
      asks.push({ id: q.id, kind: 'same', text: `${m.from === ME ? `Tu as rendu ${euro(m.amount)} à ${nameFor(m.to)}` : `${nameFor(m.from)} : ${euro(m.amount)}`} ${label(q.a)}, et ${euro(m.amount)} ${label(q.b)}. C'est le même remboursement ?`, why: 'Compté une seule fois en attendant ta réponse.', choices: [{ v: 'yes', label: 'Oui, le même', does: [['said', q.id, 'yes']] }, { v: 'two', label: 'Non, il y en a deux', does: [['said', q.id, 'two']] }] });
    }
  }

  // ----- ce que chacun doit -----
  for (const p of people.values()) Object.assign(p, { lend: 0, owe: 0, paid: [], said: 0 });
  const dues = new Map(); // personne → ce qu'elle doit pour chaque achat pas dit remboursé
  for (const c of all) {
    if (c.by !== ME) { people.get(c.by).owe += c.shares[ME] || 0; continue; }
    const told = [...new Set([c.id, ...c.tri.map((k) => 't:' + k)])].map((k) => own(g.paid, k)).filter(Boolean);
    const by = {};
    for (const t of told) for (const [k, v] of Object.entries(t.by)) { const p = people.has(k) ? k : own(g.who, k); by[p] = (by[p] || 0) + v; }
    if (told.length) c.paid = { at: Math.max(...told.map((t) => t.at)), had: told.flatMap((t) => t.had) };
    for (const [id, v] of Object.entries(c.shares)) {
      if (id === ME) continue;
      const p = people.get(id);
      p.lend += v;
      const s = Math.min(v, own(by, id) || 0); // une part qui a grandi depuis : le surplus reste dû
      if (s > 0) p.paid.push({ cost: c.id, label: c.label, s, ...c.paid });
      if (v - s > 0) dues.set(id, [...(dues.get(id) || []), v - s]);
    }
  }
  for (const p of people.values()) p.due = p.lend - p.owe;
  for (const m of moves) {
    const p = people.get(m.from === ME ? m.to : m.from);
    p.got += m.from === ME ? -m.amount : m.amount;
    p.backs.push(m);
  }
  const crowd = [...people.values()].filter((p) => p.id !== ME);
  for (const p of crowd) {
    if (p.paid.length) {
      const more = dues.get(p.id) || [];
      cover(p.paid, p.backs.filter((m) => m.from === p.id), [...more, sum2(more), sum2(more) - p.owe]);
      p.said = p.paid.reduce((n, x) => n + x.word, 0);
    }
    // ce qui reste hors des achats dits remboursés : ce que l'écran montre pour cette personne
    p.open = p.due - p.paid.reduce((n, x) => n + x.s, 0);
    p.back = p.got - p.paid.reduce((n, x) => n + x.seen, 0);
    const got = p.got + p.said;
    p.rest = Math.abs(p.due - got) <= SETTLED ? 0 : p.due - got;
    p.word = wordOf(own(g.ok, p.id), p, got);
    p.rest = Math.abs(p.rest - p.word) <= SETTLED ? 0 : p.rest - p.word;
  }
  const total = sum(all);
  const myShare = all.reduce((n, c) => n + (c.shares[ME] || 0), 0);

  // ----- la banque : ce qui est peut-être pour ce groupe -----
  const usedOps = new Set([...Object.keys(g.links), ...taken.ids].filter((id) => id.startsWith('b:')).map((id) => id.slice(2)));
  const dates = [...all.map((c) => c.date), ...moves.map((m) => m.date), localDay(g.at)].filter(Boolean).sort();
  const near = (d) => gap(d, dates[0]) <= (d < dates[0] ? BEFORE_DAYS : AFTER_DAYS);
  const open = [...ops.values()].filter((o) => !usedOps.has(o.ref) && near(o.day));
  const unsaid = (o) => !own(g.said, 'op:' + o.ref);
  const echoes = new Set();
  const echo = (o) => { echoes.add(o.ref); usedOps.add(o.ref); };
  // relié dans « Virements » (lib/group-links.js) : dit sur sa ligne, et plus demandé ici ; écarté là-bas : jamais relié ici
  const tied = new Map((w.ties?.links || []).filter((t) => t.money.id.startsWith('b:')).flatMap((t) => t.lines.map((l) => [l.key.split('#')[0], t])));
  const apartOf = (o, keys) => keys.some((k) => own(w.ties?.no, `b:${o.ref}|${k}`));
  const seenAs = (keys) => { const t = keys.map((k) => tied.get(k)).find(Boolean); return t && open.find((o) => 'b:' + o.ref === t.money.id); };
  // déjà compté, et vu aussi sur le compte : dit, jamais ajouté
  for (const m of moves) {
    if (m.places.includes('bank')) continue;
    const o = seenAs(m.ids) || (m.from !== ME && open.find((x) => !usedOps.has(x.ref) && !apartOf(x, m.ids) && x.amount > 0 && x.c === m.amount && named(nameFor(m.from), x.label) && gap(x.day, m.date) <= SPENT_DAYS));
    if (o) { m.echo = 'b:' + o.ref; echo(o); }
  }
  for (const c of all) {
    if (c.by !== ME || c.place === 'hand' || c.pays.length) continue;
    const known = seenAs([c.id]);
    const hits = known ? [known] : open.filter((x) => !usedOps.has(x.ref) && !apartOf(x, [c.id]) && x.amount < 0 && x.c === c.amount && (gap(x.day, c.date) <= SURE_DAYS || (gap(x.day, c.date) <= SPENT_DAYS && sameWord(x.label, c.label))));
    if (hits.length === 1) { c.pays.push({ id: 'b:' + hits[0].ref, amount: c.amount, date: hits[0].day, from: 'bank', echo: true }); echo(hits[0]); }
  }
  for (const c of all) c.rest = c.by === ME && (c.place === 'hand' || c.pays.length) ? Math.max(0, c.amount - sum(c.pays)) : 0;
  const mine = all.filter((c) => c.by === ME);
  const still = shut ? [] : open.filter((o) => !usedOps.has(o.ref) && unsaid(o));
  const themes = [g.name, ...all.map((c) => c.label), ...Object.keys(g.lists).map(titleOf)];
  const aside = (o) => elsewhere(o, themes, g.people.map((p) => p.name), [...ops.values()]);
  const noOp = (o) => ({ v: 'no', label: 'Non', does: [['said', 'op:' + o.ref, 'no']] });

  // les virements reçus, et les remboursements écrits dans un autre tricount
  const offers = [];
  for (const o of still) {
    if (o.amount < 0) continue;
    // son montant va avec ce que cette personne doit : tout, ou un achat
    const fair = (p) => [p.rest, ...(dues.get(p.id) || [])].some((v) => Math.abs(v - o.c) <= SETTLED);
    let who = crowd.filter((p) => p.rest > 0 && named(p.name, o.label) && o.c <= p.rest + SETTLED && o.c >= 100);
    if (who.length && !who.some(fair) && aside(o)) who = [];
    const exact = who.length ? who : crowd.some((p) => named(p.name, o.label)) ? [] : /\b(virement|wero|paylib|lydia|paypal|revolut)\b/.test(fold(o.label)) && o.c >= WORTH ? crowd.filter((p) => Math.abs(p.rest - o.c) <= SETTLED) : [];
    if (exact.length) offers.push({ id: 'b:' + o.ref, said: 'op:' + o.ref, who: exact, named: who.length > 0, amount: o.c, date: o.day, label: o.label, where: 'sur ton compte' });
  }
  for (const list of shut ? [] : w.lists) {
    if (!list.me || own(g.lists, list.id)?.all || taken.lists.has(list.id)) continue;
    for (const e of list.entries) {
      const key = 't:' + e.key;
      const back = e.active && !e.foreign && e.payer !== list.me && (e.kind === 'refund' || (e.kind === 'expense' && e.coherent)) && Object.keys(e.shares).filter((u) => e.shares[u] > 0).join() === list.me;
      if (!back || taken.ids.has(key) || own(g.links, key) || own(g.lists, list.id)?.keys.includes(e.key) || own(g.said, 'op:' + e.key)) continue;
      const p = crowd.find((x) => x.id === findPerson(list, e.payer, false));
      const c = cents(e.shares[list.me]);
      if (!p || !(p.rest > 0) || !near(e.date) || !(Math.abs(p.rest - c) <= SETTLED || (c < p.rest && (sameWord(e.desc, g.name) || all.some((x) => sameWord(e.desc, x.label)))))) continue;
      offers.push({ id: key, said: 'op:' + e.key, who: [p], named: true, amount: c, date: e.date, label: e.desc, where: `dans « ${list.title} »`, spent: e.kind === 'expense', is: [['who', `${list.id}:${e.payer}`, p.id]] });
    }
  }
  const askBack = (f) => {
    const does = (p) => [['link', f.id, { back: p.id }], ...(f.is || []), ...(f.spent ? [['hide', f.id.slice(2)]] : [])];
    const about = f.spent ? 'Si oui, sa carte part d\'« À valider » : ce n\'est pas une dépense.' : null;
    const no = { v: 'no', label: f.who.length > 1 || !f.named ? 'Rien à voir' : 'Non', does: [['said', f.said, 'no']] };
    if (f.named && f.who.length === 1) return { id: 'back:' + f.id, kind: 'back', text: `${f.who[0].name} t'a envoyé ${euro(f.amount)} ${dayFr(f.date)}, ${f.where}. C'est pour « ${g.name} » ?`, note: f.label, why: about, choices: [{ v: 'yes', label: 'Oui', does: does(f.who[0]) }, no] };
    return { id: 'back:' + f.id, kind: 'back', text: `Tu as reçu ${euro(f.amount)} ${dayFr(f.date)}. ${f.named ? 'C\'est qui' : `C'est le montant exact d'une part de « ${g.name} ». C'est qui`} ?`, note: f.label, choices: [...f.who.slice(0, 8).map((p) => ({ v: p.id, label: p.name, does: does(p) })), no] };
  };
  offers.sort((a, b) => b.named - a.named);
  // le bon nom et le montant exact, un seul chacun : une question pour tous
  const clear = offers.filter((f) => f.named && f.who.length === 1 && Math.abs(f.who[0].rest - f.amount) <= SETTLED && offers.filter((x) => x.who.includes(f.who[0])).length === 1);
  const batch = clear.length > 1 && !own(g.said, 'batch') ? clear : [];
  if (batch.length) {
    asks.push({ id: 'backs:' + crypto.createHash('sha256').update(batch.map((f) => f.id).join()).digest('hex').slice(0, 16), kind: 'backs', text: `Ces ${batch.length} remboursements ont le bon nom et le bon montant. Ils sont pour « ${g.name} » ?`, items: batch.map((f) => ({ name: f.who[0].name, amount: f.amount, sub: `${dayFr(f.date)}, ${f.where}` })), choices: [{ v: 'yes', label: 'Oui, tous', does: batch.flatMap((f) => askBack(f).choices[0].does) }, { v: 'one', label: 'Un par un', does: [['said', 'batch', 'no']] }] });
  }
  for (const f of offers) if (!batch.includes(f)) asks.push(askBack(f));
  // les débits : l'acompte noté, le reste à payer, ou le même nom
  for (const o of still) {
    const f = o.amount < 0 && fits(o, mine, g, aside);
    if (!f) continue;
    const text = `${euro(o.c)} payés ${dayFr(o.day)}, « ${readable(o.label).name} ».`;
    asks.push(f.note ? { id: 'pay:' + o.ref, kind: 'pay', holds: true, text: `${text} C'est le paiement que tu avais noté ${dayFr(f.note.date)} pour « ${f.cost.label} » ?`, choices: [{ v: 'yes', label: 'Oui, c\'est lui', does: [['link', 'b:' + o.ref, { pay: f.cost.id, same: f.note.id }]] }, noOp(o)] }
      : { id: 'pay:' + o.ref, kind: 'pay', holds: true, text: `${text} C'est pour « ${f.cost.label} » ?`, why: f.why, choices: [{ v: 'yes', label: 'Oui', does: [['link', 'b:' + o.ref, { pay: f.cost.id }]] }, noOp(o)] });
  }
  // qui est qui : le même prénom est proposé d'abord, plusieurs d'un coup s'ils vont tous, jamais réunis sans réponse
  const blur = hand.some((c) => c.by !== ME); // un achat avancé par un ami : le même, vu dans un tricount ?
  const whos = new Map();
  for (const [id, { list, uuid }] of shut ? [] : strangers) {
    const p = people.get(id);
    const there = new Set(list.members.map((m) => findPerson(list, m.uuid)).filter(Boolean));
    const maybe = g.people.filter((x) => !there.has(x.id) && x.id !== ME);
    if (!maybe.length || (!p.due && !p.got)) continue;
    const first = maybe.find((x) => x.id === findPerson(list, uuid, false));
    if (first) maybe.sort((x, y) => (y === first) - (x === first));
    if (!whos.has(list)) whos.set(list, []);
    whos.get(list).push({ first, does: first && ['who', id, first.id], name: p.name, ask: { id: 'who:' + id, kind: 'who', holds: blur, text: `Dans « ${list.title} », « ${p.name} », c'est qui ?`, choices: [...maybe.slice(0, 12).map((x) => ({ v: x.id, label: x.name, does: [['who', id, x.id]] })), { v: 'none', label: 'Quelqu\'un d\'autre', does: [['who', id, 'none']] }] } });
  }
  for (const [list, all4] of whos) {
    const same = all4.filter((x) => x.first);
    const several = same.length > 1 && !own(g.said, 'whos:' + list.id);
    asks.unshift(...(several ? [{ id: 'whos:' + list.id, kind: 'whos', holds: blur, text: `Dans « ${list.title} », ce sont les mêmes personnes que dans ce groupe ?`, note: same.map((x) => (x.name === x.first.name ? x.name : `${x.name} = ${x.first.name}`)).join(', '), choices: [{ v: 'yes', label: 'Oui, tous', does: same.map((x) => x.does) }, { v: 'one', label: 'Un par un', does: [['said', 'whos:' + list.id, 'no']] }] }] : []), ...all4.filter((x) => !several || !x.first).map((x) => x.ask));
  }

  const budget = budgetOf({ g, w, all, moves, words: crowd.flatMap((p) => [p, ...p.paid].filter((x) => x.word > 0).map((x) => ({ name: p.name, word: x.word }))), near, myShare, asks, nameFor });
  const holds = asks.some((a) => a.holds);
  if (w.blind && (linked('pay').length || linked('back').length)) blind = true;
  return { all, moves, people: [...people.values()], crowd, total, myShare, asks, apart, lost, needMe, blind, holds, budget, echoes, mine, aside };
}

/** Un débit et les achats avancés par l'utilisateur : { cost, note, why, rank }, ou null ; deux achats possibles : aucun */
function fits(o, mine, g, aside = () => false) {
  const c = Math.abs(cents(o.amount));
  const day = dayOf(o);
  const hits = [];
  for (const cost of mine) {
    const note = cost.pays.find((p) => p.from === 'hand' && p.amount === c && gap(p.date, day) <= NOTED_DAYS);
    const words = sameWord(o.label, cost.label) || sameWord(o.label, g.name);
    if (note) hits.push({ cost, note, rank: 3, why: 'le paiement que tu avais noté' });
    else if (cost.rest > SETTLED && Math.abs(c - cost.rest) <= SETTLED && (c >= WORTH || words)) hits.push({ cost, rank: 2, why: cost.pays.length ? `C'est exactement ce qu'il restait à payer sur ${euro(cost.amount)}.` : 'C\'est exactement son prix.' });
    else if (words && c <= cost.rest + SETTLED && c >= 100 && !aside(o)) hits.push({ cost, rank: 1, why: `Le même nom ; il reste ${euro(cost.rest)} à payer.` });
  }
  hits.sort((a, b) => b.rank - a.rank);
  return hits.length && !(hits[1]?.rank === hits[0].rank) ? hits[0] : null;
}

/** Le même remboursement vu à plusieurs endroits → { from, to, amount, date, ids, places, check, spent, asks } */
function merge(sights, said) {
  const groups = sights.map((s) => ({ list: [s], asks: [] }));
  const key = (s) => [s.from, s.to, s.amount].join();
  const pairs = [];
  for (const [i, a] of sights.entries()) for (const b of sights.slice(i + 1)) {
    if (key(a) !== key(b) || a.place === b.place) continue;
    const id = 'same:' + [a.id, b.id].sort().join('|');
    const days = gap(a.date, b.date);
    const word = own(said, id);
    if (word === 'two' || (!word && days > SAME_DAYS)) continue;
    const rival = sights.some((x) => x !== a && x !== b && key(x) === key(a) && ((x.place === a.place && gap(x.date, b.date) <= SAME_DAYS) || (x.place === b.place && gap(x.date, a.date) <= SAME_DAYS)));
    pairs.push({ a, b, id, days, word, sure: word === 'yes' || (days <= SURE_DAYS && !rival) });
  }
  pairs.sort((x, y) => (y.word === 'yes') - (x.word === 'yes') || y.sure - x.sure || x.days - y.days);
  const split2 = (x, y) => own(said, 'same:' + [x.id, y.id].sort().join('|')) === 'two';
  for (const p of pairs) {
    const ga = groups.find((x) => x.list.includes(p.a));
    const gb = groups.find((x) => x.list.includes(p.b));
    if (ga === gb || ga.list.some((x) => gb.list.some((y) => x.place === y.place || split2(x, y)))) continue;
    ga.list.push(...gb.list);
    ga.asks.push(...gb.asks, ...(p.sure ? [] : [{ id: p.id, a: p.a, b: p.b }]));
    groups.splice(groups.indexOf(gb), 1);
  }
  return groups.map(({ list, asks }) => {
    const best = list.find((x) => x.place === 'bank') || list.find((x) => x.place !== 'hand') || list[0];
    return { from: best.from, to: best.to, amount: best.amount, date: best.date, ids: list.map((x) => x.id), places: list.map((x) => x.place), check: asks.length > 0, spent: list.filter((x) => x.spent).map((x) => x.id), asks };
  }).sort((a, b) => a.date.localeCompare(b.date));
}

// ---------- Mes Dépenses : la part de l'utilisateur, une fois pour tout le projet ----------
const partOf = (e) => cents(e.myShare ?? e.amount);
const sendId = (g, note) => 'grp-' + crypto.createHash('sha256').update(`groupe:${g.id}:${note}`).digest('hex').slice(0, 40);
// une catégorie d'achat : ni une rentrée, ni « Virements internes » (l'argent va d'un de ses comptes à l'autre : jamais un achat, une part ni un remboursement)
const isBuy = (c) => !isIncome(c) && !INSIDE.test(c || '');
function budgetOf({ g, w, all, moves, words = [], near = () => true, myShare, asks, nameFor }) {
  if (!w.expenses) return null;
  const byId = new Map(w.expenses.map((e) => [String(e.id), e]));
  const byRef = new Map(w.expenses.map((e) => [refIn(e), e]).filter(([r]) => r));
  const income = (e) => isIncome(e.category || '');
  const markOf = (ref) => { const m = own(w.marks, ref); return m?.id && ['sent', 'same', 'there'].includes(m.status) ? byId.get(String(m.id)) : null; };
  const triOf = (key) => { const m = own(w.tri, key); return (m?.remoteId && byId.get(String(m.remoteId))) || byRef.get(typedRef(idOf(key))) || null; };
  const seen = (id) => (id.startsWith('b:') ? markOf(id.slice(2)) : id.startsWith('t:') ? triOf(id.slice(2)) : byRef.get(typedRef(sendId(g, id.replace(/^n:/, '')))))
    || w.expenses.find((e) => own(g.spent, String(e.id)) === id && isBuy(e.category)) || null;
  const counted = new Map(); // dépense → l'achat, ou null
  const costPart = new Map();
  // paid : le paiement que cette dépense note ; null : pas connu
  const add = (e, cost, paid = null) => { if (!e || !isBuy(e.category) || counted.has(String(e.id))) return; counted.set(String(e.id), { e, cost, paid }); if (cost) costPart.set(cost.id, (costPart.get(cost.id) || 0) + partOf(e)); };
  // « ma part compte quand je rembourse » : ses virements ajoutés sont sa part ; notée aussi pour elle-même, elle est de trop (`over`)
  const backs = new Set();
  if (w.later) for (const m of moves) if (m.from === ME) for (const id of new Set([...m.ids, ...m.spent, m.echo].filter(Boolean))) { const e = id.startsWith('b:') ? markOf(id.slice(2)) : id.startsWith('t:') ? triOf(id.slice(2)) : null; if (e && !counted.has(String(e.id))) { add(e, null); backs.add(String(e.id)); } }
  const waiting = [];
  let spent = 0; // tout ce que l'utilisateur a payé
  for (const c of all) {
    for (const k of c.tri) { const e = triOf(k); add(e, c, e && cents(e.amount)); }
    if (c.by !== ME) { add(seen(c.id), c); continue; }
    const pays = c.pays.length ? c.pays : c.place === 'hand' ? [] : [{ id: c.id, amount: c.amount, date: c.date, from: 'tricount' }];
    for (const p of pays) {
      spent += p.amount;
      const e = seen(p.id) || (p.also && seen(p.also));
      if (e) { p.sent = true; add(e, c, p.amount); } else if (c.tri.some((k) => triOf(k)) && c.pays.length < 2) p.sent = true; else waiting.push({ c, p });
    }
  }
  // une dépense de l'appli qui dit ce groupe (« partagée avec »), sans lien : comptée par prudence
  for (const e of w.expenses) if (e.sharedWith && fold(e.sharedWith) === fold(g.name)) add(e, null);
  // une dépense du même montant, au même moment : est-ce ce paiement ?
  const claimed = new Set();
  for (const { c, p } of waiting) {
    const e = w.expenses.find((x) => isBuy(x.category) && !counted.has(String(x.id)) && !claimed.has(String(x.id)) && cents(x.amount) === p.amount && gap(String(x.date).slice(0, 10), p.date) <= SPENT_DAYS && !own(g.said, `spent:${x.id}:${p.id}`));
    if (!e) continue;
    claimed.add(String(e.id));
    const id = `spent:${e.id}:${p.id}`;
    asks.push({ id, kind: 'spent', holds: true, text: `Dans Mes Dépenses, il y a « ${e.desc} », ${euro(cents(e.amount))} ${dayFr(String(e.date).slice(0, 10))}${e.myShare != null ? ` (ta part : ${euro(cents(e.myShare))})` : ''}. C'est ce que tu as payé pour « ${c.label} » ?`, choices: [{ v: 'yes', label: 'Oui, c\'est ça', does: [['spent', String(e.id), p.id]] }, { v: 'no', label: 'Non', does: [['said', id, 'no']] }] });
  }
  const list = [...counted.values()];
  const count = list.reduce((n, x) => n + partOf(x.e), 0);
  const reduced = list.reduce((n, x) => n + cents(x.e.amount) - partOf(x.e), 0);
  // les remboursements notés en rentrée d'argent
  const noted = new Map();
  for (const m of moves) {
    if (m.from === ME) continue;
    for (const id of [...m.ids, m.echo].filter(Boolean)) if (id.startsWith('b:')) { const e = markOf(id.slice(2)); if (e && income(e)) noted.set(String(e.id), { e, m }); }
    if ([...noted.values()].some((x) => x.m === m)) continue;
    const e = w.expenses.find((x) => income(x) && !noted.has(String(x.id)) && cents(x.amount) === m.amount && gap(String(x.date).slice(0, 10), m.date) <= SPENT_DAYS && named(nameFor(m.from), `${x.desc} ${x.note || ''} ${x.sharedWith || ''}`));
    if (e) noted.set(String(e.id), { e, m });
  }
  // « M'a remboursé », dit sans preuve : la rentrée d'argent du même nom et du même montant
  for (const p of words) {
    const e = w.expenses.find((x) => income(x) && !noted.has(String(x.id)) && cents(x.amount) === p.word && near(String(x.date).slice(0, 10)) && named(p.name, `${x.desc} ${x.note || ''} ${x.sharedWith || ''}`));
    if (e) noted.set(String(e.id), { e, m: null });
  }
  // En vue Perso (celle des budgets), Mes Dépenses compte « ma part » et les « Revenus », jamais les « Remboursements reçus ».
  // En vue Compte, le montant sorti et tout ce qui rentre. « Remboursements reçus » est donc juste à côté de « ma part ».
  const sum = (l) => l.reduce((n, x) => n + cents(x.e.amount), 0);
  const gains = [...noted.values()].filter((x) => !isRefund(x.e.category));
  const [back, gain] = [sum([...noted.values()]), sum(gains)];
  const twice = Math.min(gain, reduced, Math.max(0, myShare - (count - gain)));
  const hisOwn = list.filter((x) => (x.cost ? x.cost.by === ME : !backs.has(String(x.e.id)))); // pour ce qu'il a payé, lui
  const written = sum(hisOwn);
  // tout ce qu'il a payé est noté au prix entier, et chaque remboursement en « Revenus » : une autre façon juste de compter
  const whole = gain > 0 && gain === back && !reduced && written >= spent - SETTLED && count > myShare + SETTLED;
  // sa part seule notée comme si c'était le prix : le compte n'a pas vu sortir ce que les autres rendent
  const bare = back > 0 && !reduced && Math.abs(count - myShare) <= SETTLED && hisOwn.some((x) => cents(x.e.amount) < (x.paid ?? spent) - SETTLED) ? Math.min(back, Math.max(0, spent - written)) : 0;
  const alerts = [];
  const line = (x) => ({ id: String(x.e.id), desc: x.e.desc, amount: cents(x.e.amount), date: String(x.e.date).slice(0, 10) });
  if (twice > SETTLED) alerts.push({ kind: 'twice', amount: twice, title: `Compté deux fois : ${euro(twice)}`, text: 'Tes dépenses ne comptent déjà que ta part, et des remboursements sont aussi notés en « Revenus ». Dans Mes Dépenses, range-les dans « Remboursements reçus ».', items: gains.map(line) });
  if (bare > SETTLED) alerts.push({ kind: 'twice', amount: bare, title: `Compté deux fois : ${euro(bare)}`, text: 'Ta dépense n\'est notée qu\'au montant de ta part, et des remboursements sont notés à côté. Dans Mes Dépenses, note le prix payé avec « ma part », ou retire ces remboursements.', items: [...noted.values()].map(line) });
  if (!whole && count > myShare + SETTLED) alerts.push({ kind: 'over', amount: count - myShare, title: `${euro(count - myShare)} de trop dans ton budget`, text: `Il compte ${euro(count)} pour ce groupe, et ta part est ${euro(myShare)}. Corrige « ma part » dans Mes Dépenses.`, items: list.map(line) });
  const wrong = moves.flatMap((m) => m.spent).map((id) => triOf(id.slice(2))).filter((e) => e && !INSIDE.test(e.category || '') && !counted.has(String(e.id)));
  if (wrong.length) alerts.push({ kind: 'spent', amount: 0, title: 'Un remboursement noté en dépense', text: 'Cet argent t\'a été rendu, ou tu l\'as rendu : ce n\'est pas une dépense de plus. Retire-la dans Mes Dépenses.', items: wrong.map((e) => line({ e })) });
  // ses parts des achats des autres attendent son virement (réglage) ; un achat noté à la main ici n'a que ce groupe pour le dire
  const later = w.later && !whole ? Math.min(Math.max(0, myShare - count), all.reduce((n, c) => n + (c.by !== ME && c.place !== 'hand' && c.shares[ME] && !costPart.has(c.id) ? c.shares[ME] : 0), 0)) : 0;
  let left = whole ? 0 : Math.max(0, myShare - count) - later;
  const out = { counted: count, left: left > SETTLED ? left : 0, later, whole, alerts, todo: [], costLeft: new Map() };
  if (left <= SETTLED) return out;
  for (const c of all) out.costLeft.set(c.id, Math.max(0, (c.shares[ME] || 0) - (costPart.get(c.id) || 0)));
  const room = new Map(out.costLeft);
  const push = (item, part) => { const n = Math.min(part, left); if (n > SETTLED || (n > 0 && n === part)) { out.todo.push({ ...item, part: n }); left -= n; } return n; };
  waiting.sort((a, b) => (b.p.from === 'bank') - (a.p.from === 'bank') || b.p.date.localeCompare(a.p.date));
  for (const { c, p } of waiting) {
    room.set(c.id, room.get(c.id) - push({ key: p.id, cost: c.id, label: c.label, amount: p.amount, date: p.date, from: p.from }, Math.min(p.amount, room.get(c.id))));
  }
  for (const c of all) if (c.by !== ME && c.shares[ME] && !costPart.has(c.id) && !(w.later && c.place !== 'hand')) push({ key: c.id, cost: c.id, label: c.label, amount: c.shares[ME], date: c.date, from: c.place === 'hand' ? 'hand' : 'tricount', owed: nameFor(c.by) }, c.shares[ME]);
  return out;
}

/** Ce que la carte d'ajout montre pour cette opération (en euros), ou null. myShare, already : tout le groupe ; part : à mettre sur cette opération. refund : une rentrée d'argent, skip : jamais en « Revenus », seulement en « Remboursements reçus » */
const viewsOf = (groups, world) => groups.map((g) => ({ g, v: compute(g, world, groups.filter((x) => x !== g)) }));
function hintOf(op, groups, world, views = viewsOf(groups, world)) {
  const hits = [];
  for (const { g, v } of views) {
    if (v.blind) continue;
    const over = g.settled || g.archived; // réglé ou rangé : seulement ce qui y est déjà
    const base = { id: g.id, name: g.name, people: headcount(v), total: v.total / 100, myShare: v.myShare / 100, already: (v.budget?.counted || 0) / 100 };
    const id = 'b:' + op.ref;
    if (op.amount > 0) {
      const c = cents(op.amount);
      const m = v.moves.find((x) => x.from !== ME && (x.ids.includes(id) || x.echo === id));
      const p = m ? v.people.find((x) => x.id === m.from) : !over && v.crowd.find((x) => x.rest > 0 && named(x.name, op.label) && Math.abs(x.rest - c) <= SETTLED);
      if (p) hits.push({ rank: m ? 9 : 4, hint: { ...base, part: 0, refund: { name: p.name, skip: !v.budget?.whole }, why: `C'est ${m ? '' : 'peut-être '}le remboursement de ${p.name} pour « ${g.name} ». ${v.budget?.whole ? 'Tu notes ces remboursements en « Revenus ».' : 'Seule ta part compte : jamais en « Revenus », mais en « Remboursements reçus ».'}` } });
      continue;
    }
    if (own(g.said, 'op:' + op.ref)) continue;
    const at = v.mine.find((x) => x.pays.some((p) => p.id === id));
    const f = at ? { cost: at, rank: 9, why: `Ce paiement est dans « ${g.name} ».` } : over ? null : fits(op, v.mine, g, v.aside);
    if (!f) continue;
    const mine = f.cost.shares[ME] || 0;
    const left = v.budget ? Math.min(v.budget.costLeft.get(f.cost.id) ?? 0, v.budget.left) : mine;
    const share = Math.min(Math.abs(cents(op.amount)), left);
    hits.push({ rank: f.rank, hint: { ...base, part: share / 100, why: share ? `« ${f.cost.label} » coûte ${euro(f.cost.amount)} en tout. Ta part est ${euro(mine)}${share < mine ? `, dont ${euro(share)} ici` : ''}.` : `Ta part de « ${g.name} » est déjà comptée (${euro(v.budget?.counted || 0)}) : ici, elle est de 0 €.`, ...(at && !mine && !at.pays.some((p) => p.id === id && p.echo) ? { others: { to: Object.keys(at.shares).filter((p) => at.shares[p] > 0).map((p) => v.people.find((x) => x.id === p)?.name).filter(Boolean).join(', '), list: '', line: at.label } } : at && !mine ? { zero: true } : {}) } }); // zero : ce paiement n'y est que supposé (hintFor)
  }
  hits.sort((a, b) => b.rank - a.rank);
  return hits.length && hits[1]?.rank !== hits[0].rank ? hits[0].hint : null;
}
/** Aucun groupe ne la prend : ce que les Tricounts, ou une dépense partagée, disent de cette opération. Même forme que hintOf ; kind : 'tricount'
 *  ou 'friend' ; sure faux : la carte pose la question, rien n'est appliqué */
function lineHint(op, w) {
  if (w.blind) return null;
  const found = lineFor('b:' + op.ref, w.ties);
  const line = found?.line;
  if (op.amount > 0) {
    if (line?.kind === 'back') {
      return { id: line.key, kind: 'tricount', sure: found.sure, name: line.list || 'Tricount', refund: { name: line.name || 'quelqu\'un', skip: true }, why: `${found.sure ? '' : 'Peut-être : '}${line.name || 'quelqu\'un'} te rend ${euro(line.c)}, noté dans Tricount ${dayFr(line.date)}. Ce n'est pas un revenu.` };
    }
    const back = owedBack({ ...op, date: dayOf(op) }, { ...w, soon: op.soon });
    if (!back) return null;
    const { e, t, list, o, name } = back;
    if (!e) { // l'argent est arrivé avant que l'achat soit ajouté
      const label = t ? t.desc || 'Dépense' : o.desc;
      const names = t ? list.members.map((m) => m.name) : [name];
      const sure = back.sure && !elsewhere(op, [label, t ? list.title : ''], names, w.ops || []);
      const why = t ? `Tu l'as payée ${dayFr(t.date)}, et la part de ${name} dans le Tricount « ${text(list.title, 40)} » est de ${euro(cents(op.amount))}. ` : `Tu l'as payée ${dayFr(o.date)} et tu partages d'habitude avec ${name}. `;
      return { id: t ? 't:' + t.key : 'b:' + o.ref, kind: 'friend', sure, name: label.slice(0, 80), total: t ? t.amount : o.amount, myShare: t ? t.shares[list.me] || 0 : o.myShare, refund: { name, skip: true }, why: why + (back.whole ? 'Mais tes dépenses la comptent en entier.' : 'Seule ta part comptera : ce n\'est pas un revenu.') };
    }
    return { id: 'e:' + e.id, kind: 'friend', sure: back.sure, name: String(e.desc || 'Dépense').slice(0, 80), total: Number(e.amount), myShare: Number(e.myShare), refund: { name: back.name, skip: true }, why: `Tu l'as payée ${dayFr(String(e.date).slice(0, 10))} et partagée. Seule ta part est comptée : ${back.sure ? 'cet argent est' : 'si cet argent est'} le reste, ce n'est pas un revenu.` };
  }
  if (line?.kind === 'back') return paybackHint(op, w);
  if (line?.kind !== 'buy') return null;
  const key = line.key.slice(2);
  const list = w.lists.find((l) => l.entries.some((e) => e.key === key));
  const e = list.entries.find((x) => x.key === key);
  const share = Math.min(cents(e.shares[list.me] || 0), Math.abs(cents(op.amount)));
  if (share >= cents(e.amount)) return null; // toute pour lui : rien à partager
  const mark = own(w.tri || {}, key);
  const counted = Boolean(mark?.remoteId) && Boolean(w.expenses?.some((x) => String(x.id) === String(mark.remoteId)));
  // payé en entier pour d'autres, et c'est bien ce paiement : au centime, et dit par lui, du même jour ou du même nom
  const others = !share && found.sure && line.c === Math.abs(cents(op.amount)) && (found.you || line.date === dayOf(op) || sameWord(op.label, line.label))
    ? { to: list.members.filter((m) => e.shares[m.uuid] > 0).map((m) => m.name).join(', '), list: list.title || '', line: line.label } : null;
  return {
    ...(others ? { others } : {}), id: line.key, kind: 'tricount', sure: found.sure, name: list.title || 'Tricount', line: line.label, people: Object.values(e.shares).filter((v) => v > 0).length, total: e.amount, myShare: share / 100, already: counted ? share / 100 : 0, part: counted ? 0 : share / 100,
    why: `« ${line.label} » y est noté${found.sure ? '' : ', au même prix'}, ${dayFr(line.date)}.`,
  };
}
/** Un virement qui rembourse quelqu'un, noté dans un Tricount : `out` dit ce que la carte montre et ce que chaque réponse range. L'id change avec
 *  la situation (une part ajoutée entre-temps) : une carte périmée n'envoie rien */
function paybackHint(op, w) {
  const p = paybackOf(op, w);
  if (!p) return null;
  const { advice, parts, sure, who } = p;
  const said = (state) => { const some = parts.filter((x) => x.state === state); return some.length && `« ${some.slice(0, 4).map((x) => `${text(x.label, 30)}, ${euro(x.c)}`).join(' », « ')} »${some.length > 4 ? ` et ${some.length - 4} de plus` : ''}`; };
  const why = advice === 'counted' ? `Tes parts sont déjà dans Mes Dépenses : ${said('in')}. Ajouter ce virement les compterait une seconde fois.`
    : w.later && parts.every((x) => x.state === 'out') ? `Tu comptes ta part quand tu rembourses. Ajoute-le une fois : tes parts ne compteront pas en plus.${parts.length ? ` Il règle ${p.exact ? '' : 'peut-être '}: ${said('out')}.` : ''}`
    : advice === 'add' ? `Tu as déjà ajouté ton virement d'avant à ${who}. Si tu ajoutes celui-ci, tes parts qu'il règle ne te seront plus proposées : ${said('out')}.`
      : !parts.length ? 'Cortex ne trouve pas quelles parts il règle. Si elles sont déjà dans Mes Dépenses, ne l\'ajoute pas : il compterait deux fois.'
        : [['in', 'Déjà dans Mes Dépenses'], ['maybe', 'Peut-être déjà dans Mes Dépenses'], ['out', 'Pas encore dans Mes Dépenses']].map(([s, t]) => said(s) && `${t} : ${said(s)}.`).filter(Boolean).join(' ')
          + (parts.every((x) => x.state === 'in') ? ` ${sure ? 'L\'' : `Si c'est bien ${who}, l'`}ajouter ${p.covers ? 'compterait deux fois' : 'en compterait une partie deux fois'}.` : ` Ajoute ce virement ou tes parts, pas les deux : c'est le même argent.${p.hides ? ' Si tu l\'ajoutes, elles ne te seront plus proposées.' : ''}`);
  const id = crypto.createHash('sha256').update(JSON.stringify([advice, sure, parts.map((x) => [x.key, x.state])])).digest('hex').slice(0, 12);
  return {
    id: `p:${id}:${p.line.key}`, kind: 'tricount', sure, name: text(p.list.title, 80) || 'Tricount', why,
    out: { name: text(who, 40), date: p.line.date, advice, keys: p.keys, ...(advice === 'add' && w.later ? { buys: buysOf(p.list, parts).slice(0, 20) } : {}), hides: p.hides ? parts.map((x) => x.key) : [], text: `Noté dans Tricount « ${text(p.list.title, 40)} », ${dayFr(p.line.date)} : ${sure ? `tu rembourses ${text(who, 40)}.` : `c'est ce remboursement à ${text(who, 40)} ?`}` },
  };
}
const headcount = (v) => v.people.filter((p) => !p.guest || p.due || p.got).length;

/** Des groupes tout prêts : un tricount qui ne parle que d'un projet, ou un gros achat dans un tricount qui sert à tout */
function ideasOf(groups, world, dismissed = {}, now = Date.now()) {
  const taken = takenBy(groups);
  const out = [];
  for (const l of world.lists) {
    if (!l.me || taken.lists.has(l.id)) continue;
    const costs = l.entries.filter((e) => e.active && e.kind === 'expense' && !taken.ids.has('t:' + e.key));
    if (!costs.length || l.members.length < 2) continue;
    const used = groups.some((g) => own(g.lists, l.id));
    const days = costs.map((e) => e.date).sort();
    const name = (u) => (u === l.me ? null : l.members.find((m) => m.uuid === u)?.name);
    if (!used && !own(dismissed, 'l:' + l.id) && (PROJECT.test(l.title) || (gap(days[0], days[days.length - 1]) <= 45 && costs.length > 1))) {
      out.push({ id: 'l:' + l.id, title: l.title || 'Tricount', people: l.members.map((m) => m.uuid), total: costs.reduce((n, e) => n + (e.currency === 'EUR' ? cents(e.amount) : 0), 0), sub: `Tout le Tricount : ${costs.length} dépense${costs.length > 1 ? 's' : ''}`, names: l.members.map((m) => name(m.uuid)).filter(Boolean), at: days[days.length - 1] });
      continue;
    }
    const big = costs.filter((e) => e.payer === l.me && e.coherent && !e.foreign && cents(e.amount) >= 15000 && Object.values(e.shares).filter((v) => v > 0).length >= 3 && num(localDay(now)) - num(e.date) <= 365 && !own(dismissed, 'e:' + e.key)).sort((a, b) => b.amount - a.amount)[0];
    if (big) out.push({ id: 'e:' + big.key, title: big.desc || 'Un gros achat', people: Object.keys(big.shares).filter((u) => big.shares[u] > 0), total: cents(big.amount), sub: `Une ligne de « ${l.title} »`, names: Object.keys(big.shares).filter((u) => big.shares[u] > 0).map(name).filter(Boolean), at: big.date });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3);
}

// ---------- ce que l'écran voit ----------
function viewOf(g, v, w) {
  const place = (p) => (p === 'bank' ? 'Virement reçu' : p === 'hand' ? 'Noté par toi' : w.lists.find((l) => l.id === p)?.title || 'Tricount');
  const person = (p) => ({
    id: p.id, name: p.name, parts: p.parts, guest: Boolean(p.guest), due: p.open, got: p.back, rest: p.rest, word: p.word, wordAt: p.word ? localDay(own(g.ok, p.id).at) : null, paid: p.paid.map((x) => ({ cost: x.cost, label: x.label, amount: x.s, word: x.word, at: localDay(x.at) })),
    backs: p.backs.map((m) => ({ id: m.ids[0], ids: m.ids, amount: m.amount, date: m.date, out: m.from === ME, places: [...m.places.map(place), ...(m.echo ? ['vu sur ton compte'] : [])], check: m.check, can: m.ids.every((id) => id.startsWith('n:') || own(g.links, id)) })),
  });
  const pays = v.mine.flatMap((c) => {
    const list = c.pays.length ? c.pays : c.place === 'hand' ? [] : [{ id: c.id, amount: c.amount, date: c.date, from: 'tricount' }];
    const done = list.reduce((n, p) => n + p.amount, 0);
    const rows = list.map((p, i) => ({
      id: p.id, cost: c.id, amount: p.amount, date: p.date, from: p.from, can: !p.echo && p.from !== 'tricount', check: Boolean(c.check),
      label: list.length === 1 && c.rest <= SETTLED ? c.label : i === 0 ? `Acompte, ${c.label}` : i === list.length - 1 && c.rest <= SETTLED ? `Solde, ${c.label}` : `Paiement ${i + 1}, ${c.label}`,
      sub: p.from === 'bank' ? 'Sur ton compte' : p.from === 'hand' ? 'Noté par toi' : `Dans « ${place(c.place)} »`,
    }));
    if (c.rest > SETTLED) rows.push({ id: 'rest:' + c.id, cost: c.id, amount: c.rest, date: null, from: 'rest', label: done ? `Reste, ${c.label}` : c.label, sub: 'Le reste du prix' });
    return rows;
  }).sort((a, b) => (a.date === null) - (b.date === null) || String(a.date).localeCompare(String(b.date)));
  const doing = v.crowd.filter((p) => p.open > SETTLED || p.paid.length);
  const places = new Set([...v.moves.flatMap((m) => m.places), ...v.all.flatMap((c) => [c.place, ...(c.also || []), ...c.pays.map((p) => p.from)])]);
  const big = v.all.length === 1 && fold(v.all[0].label) !== fold(g.name) ? v.all[0].label : null;
  return {
    id: g.id, name: g.name, start: g.start, end: g.end, count: headcount(v), total: v.total, totalLabel: big || 'En tout', myShare: v.myShare,
    owed: v.crowd.reduce((n, p) => n + Math.max(0, p.rest), 0), owe: v.crowd.reduce((n, p) => n + Math.max(0, -p.rest), 0),
    unpaid: v.mine.reduce((n, c) => n + c.rest, 0), paid: v.mine.reduce((n, c) => n + c.amount - c.rest, 0),
    closed: g.settled ? localDay(g.settled) : null, archived: Boolean(g.archived),
    people: v.crowd.filter((p) => !p.guest || p.due || p.got).map(person), meParts: g.people.find((p) => p.id === ME).parts, settled: doing.filter((p) => p.rest <= 0).length, owing: doing.length,
    pays, others: v.all.filter((c) => c.by !== ME).map((c) => ({ id: c.id, label: c.label, amount: c.amount, date: c.date, by: v.people.find((p) => p.id === c.by)?.name, share: c.shares[ME] || 0 })),
    // un achat sur sa page : son nom, son prix, qui doit quoi pour lui, s'il est dit remboursé
    buys: v.all.map((c) => ({
      id: c.id, label: c.label, amount: c.amount, total: c.place === 'hand' ? c.total : c.amount, hand: c.place === 'hand', mine: c.by === ME, by: v.people.find((p) => p.id === c.by)?.name, share: c.shares[ME] || 0, from: c.place === 'hand' ? null : place(c.place),
      owed: c.by !== ME ? [] : Object.entries(c.shares).filter(([p, n]) => p !== ME && n > 0).map(([p, n]) => { const who = v.people.find((x) => x.id === p); const x = who.paid.find((y) => y.cost === c.id); return { id: p, name: who.name, share: n, left: Math.max(0, n - (x?.s || 0)) }; }),
      paid: c.paid ? localDay(c.paid.at) : null,
    })),
    costs: g.costs.map((c) => ({ ...c })), notes: g.notes.map((n) => ({ ...n })),
    sources: [...(places.has('bank') ? [{ kind: 'bank', name: 'Mon compte' }] : []), ...w.lists.filter((l) => own(g.lists, l.id) || places.has(l.id)).map((l) => ({ kind: 'tricount', id: l.id, name: l.title, all: Boolean(own(g.lists, l.id)?.all), n: own(g.lists, l.id)?.keys.length || 0, readAt: l.readAt, error: l.error || null })), ...(places.has('hand') ? [{ kind: 'hand', name: 'Noté par toi' }] : [])],
    apart: v.apart, lost: v.lost, needMe: v.needMe, blind: v.blind,
    asks: v.asks.filter((a) => !g.settled || a.holds).map((a) => ({ id: a.id, kind: a.kind, text: a.text, why: a.why || null, note: a.note || null, items: a.items || null, choices: a.choices.map(({ v: x, label }) => ({ v: x, label })) })),
    budget: v.budget && { counted: v.budget.counted, left: v.budget.left, later: v.budget.later, whole: v.budget.whole, alerts: v.budget.alerts, todo: v.budget.todo, ready: !v.blind && !v.holds },
  };
}

// ---------- ce que l'utilisateur donne, vérifié ----------
const text = (v, max) => [...String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim(); // un émoji n'est jamais coupé en deux
function money(v) {
  const t = String(v ?? '').replace(/[\s\u00a0\u202f€]/g, '');
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(t) || !cents(t.replace(',', '.'))) throw fail('Montant illisible : tape un nombre, par exemple 120,50.');
  return cents(t.replace(',', '.'));
}
const when = (v) => { if (!isDay(v) && !(isMonth(v) && v.slice(5) >= '01' && v.slice(5) <= '12')) throw fail('Date invalide.'); return v; };
// ce que dit le paiement : le motif d'un virement, ou le nom du marchand ; rien si ça ne dit pas pour quoi
function aimOf(o) {
  const { person, name, memo } = readable(o.label);
  const said = person || name.startsWith('Virement ') ? memo : name;
  return wordsOf(said).some((x) => !PLAIN.test(x)) ? text(said, 60) : '';
}
const newId = () => crypto.randomBytes(8).toString('hex');
const maybeDay = (v) => (v ? (isDay(v) ? v : when('')) : null);
// un ami : son nom, ses parts (0 à 20, au demi près : un enfant, un couple)
function readPeople(list, was = []) {
  if (!Array.isArray(list) || list.length > MAX_PEOPLE) throw fail(`${MAX_PEOPLE} personnes au plus.`);
  const half = (v) => { const n = Number(v ?? 1); if (!(n >= 0 && n <= 20) || n * 2 % 1) throw fail('Nombre de parts invalide.'); return n; };
  const out = [];
  for (const raw of list) {
    const p = typeof raw === 'string' ? { name: raw } : raw || {};
    const id = p.id === ME || was.some((x) => x.id === p.id) ? p.id : newId();
    const name = id === ME ? 'Toi' : text(p.name, 60);
    if (!name || out.some((x) => x.id === id)) continue;
    if (out.some((x) => fold(x.name) === fold(name))) throw fail(`Il y a deux « ${name} » : ajoute une lettre pour les distinguer.`);
    out.push({ id, name, parts: half(p.parts) });
  }
  if (!out.some((p) => p.id === ME)) out.unshift({ id: ME, name: 'Toi', parts: 1 });
  out.sort((a, b) => (b.id === ME) - (a.id === ME));
  if (!out.some((p) => p.parts > 0)) throw fail('Il faut au moins une personne qui paie une part.');
  return out;
}

class Groups {
  constructor({ dir, tricount, tricountCards, spending, client, bank, bankBox, now = Date.now }) {
    Object.assign(this, { dir, tricount, tricountCards, spending, client, bank, bankBox, now });
    this.file = path.join(dir, 'groups.json');
    this.state = null;
    this.before = null; // { id, json } : le dernier geste, pour « Annuler »
    this.written = null; // () → { 'b:<réf>': '<tricount>:<ligne>' } : ce que Cortex a écrit dans un tricount pour un paiement (lib/tricount-write.js)
    this.tieBefore = null; // le même, pour « Virements »
    this.turn = Promise.resolve();
  }
  _alone(run) { const mine = this.turn.then(run).finally(() => { this.soon = null; }); this.turn = mine.catch(() => {}); return mine; }
  async _load() {
    if (this.state) return this.state;
    let raw = null;
    try { raw = fs.readFileSync(this.file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw fail('Tes groupes ne se lisent pas.', 500); }
    let s = null;
    if (raw != null) {
      if (secrets.locked()) throw fail('Cortex est verrouillé : tape ton mot de passe pour voir tes groupes.', 423);
      const clear = await secrets.unprotect(raw);
      try { s = JSON.parse(clear); } catch { fs.renameSync(this.file, this.file + '.abime'); }
    }
    if (!this.state) this.state = { v: 1, groups: [], dismissed: {}, ties: { yes: {}, no: {} }, ...s };
    for (const g of this.state.groups) { g.ok = g.ok || {}; g.paid = g.paid || {}; }
    return this.state;
  }
  async _save() {
    const data = await secrets.protect(JSON.stringify(this.state));
    secrets.privateDir(this.dir);
    secrets.writePrivate(this.file + '.tmp', data);
    replaceFile(this.file + '.tmp', this.file);
  }

  // ce que l'on sait maintenant ; fresh : Mes Dépenses relu tout de suite
  async _world({ fresh = false } = {}) {
    const w = emptyWorld();
    w.lists = this.tricount.status().lists.map((l) => ({ ...l, entries: this.tricount.entries(l.id) }));
    w.tri = this.tricountCards.marks;
    Object.assign(w, { later: this.tricountCards.later(), wasLater: this.tricountCards.later() || Boolean(this.tricountCards.part().since) }); // « ma part compte quand je rembourse »
    const st = await this.bank.status();
    w.bank = st.state;
    if (['ok', 'renew', 'expired'].includes(st.state)) {
      try { w.ops = readOperations(await this.bank.operations()).ops; } catch { w.blind = true; }
      try { await this.bankBox._load(); w.marks = this.bankBox.state.marks; } catch { w.blind = true; w.ops = null; }
    } else if (['locked', 'down'].includes(st.state)) w.blind = true;
    if (this.client.status().connected) {
      try { const r = await this.spending._remote(fresh); w.expenses = r.expenses; w.categories = r.categories; w.read = r; } catch (e) { w.money = e.message; }
    }
    // un paiement qu'un groupe a pris pour un achat noté à la main n'est pas aussi celui d'un tricount
    const busy = new Set(this.state.groups.flatMap((g) => Object.keys(g.links).filter((k) => k.startsWith('b:') && g.links[k].pay && !g.links[k].pay.startsWith('t:'))));
    const written = await Promise.resolve(this.written?.()).catch(() => null) || {};
    w.ties = { ...tie({ ...w, said: this.state.ties, busy, written }), no: this.state.ties.no, who: this.state.ties.who };
    return w;
  }
  _group(id) {
    const g = this.state.groups.find((x) => x.id === id);
    if (!g) throw fail('Ce groupe n\'existe plus.', 404);
    return g;
  }
  _compute(g, w) { return compute(g, w, this.state.groups.filter((x) => x !== g)); }
  _view(g, w) {
    const v = this._compute(g, w);
    const out = viewOf(g, v, w);
    const names = (w.categories || []).map((c) => c.name).filter(isBuy);
    const t = v.budget?.todo[0];
    const known = t && w.expenses.find((e) => fold(e.sharedWith) === fold(g.name) && names.includes(e.category))?.category; // celle déjà choisie pour ce groupe
    const pick = known ? { category: known } : t ? pickCategory({ name: t.label, text: g.name, amount: t.amount / 100 }, { expenses: w.expenses, categories: names }) : {};
    return { ...out, bank: w.bank, canPick: Boolean(w.ops), connected: this.client.status().connected, money: w.money, undo: this.before?.id === g.id, ...(out.budget ? { categories: (w.categories || []).filter((c) => isBuy(c.name)).map((c) => ({ name: c.name, icon: c.icon || '' })), category: pick.category || '', guessed: pick.from === 'usual' } : {}) };
  }

  // un groupe à l'écran : sa part, avec la catégorie que « Mon compte » montre pour ce même paiement
  async _show(g, w) {
    const v = this._view(g, w);
    const key = v.budget?.todo[0]?.key;
    const c = key?.startsWith('b:') ? await this.bankBox.categoryOf(key.slice(2)).catch(() => null)
      : key?.startsWith('t:') && v.guessed ? await this.tricountCards.categoryOf(key.slice(2)).catch(() => null) : null;
    return c && v.categories?.some((x) => x.name === c.category) ? { ...v, category: c.category, guessed: c.guessed } : v;
  }

  /** L'onglet : chaque groupe en une ligne, et les groupes tout prêts */
  async list() {
    const s = await this._load();
    const w = await this._world();
    const groups = s.groups.map((g) => { const v = this._view(g, w);
      const calm = v.closed || v.archived; // ne réclame plus rien
      const done = calm || (v.owing > 0 && !v.owed && !v.owe && !v.asks.length && !v.blind && v.budget && !v.budget.left && !v.budget.alerts.length);
      return { id: v.id, name: v.name, start: v.start, end: v.end, count: v.count, total: v.total, owed: v.closed ? 0 : v.owed, owe: v.owe, asks: calm ? 0 : v.asks.length, blind: !calm && v.blind, done: Boolean(done), closed: Boolean(v.closed) };
    });
    return {
      groups, bank: w.bank, ties: { links: w.ties.links.length, asks: w.ties.asks.length }, ideas: ideasOf(s.groups, w, s.dismissed, this.now()), gone: this.before?.gone ? { id: this.before.id, name: JSON.parse(this.before.json).name } : null,
      lists: w.lists.map((l) => ({ id: l.id, title: l.title, me: l.me, members: l.members, used: s.groups.filter((g) => own(g.lists, l.id)?.all).map((g) => g.name)[0] || null, error: l.error || null })),
    };
  }
  /** Y a-t-il un groupe ? Rien d'autre n'est lu */
  async any() { return (await this._load()).groups.length > 0; }
  async one(id) { const s = await this._load(); const g = this._group(id); void s; return this._show(g, await this._world()); }
  /** Les lignes d'un tricount, à cocher */
  async lines(id, listId) {
    await this._load();
    const g = this._group(id);
    const list = this._list(listId);
    const taken = takenBy(this.state.groups.filter((x) => x !== g));
    const sel = own(g.lists, listId);
    const nameFor = (u) => (u === list.me ? 'toi' : list.members.find((m) => m.uuid === u)?.name || 'quelqu\'un');
    return { id: listId, title: list.title, all: Boolean(sel?.all), lines: this.tricount.entries(listId).filter((e) => e.active && !own(g.links, 't:' + e.key)?.back).map((e) => ({ key: e.key, label: e.desc || 'Dépense', amount: e.currency === 'EUR' ? cents(e.amount) : null, date: e.date, by: nameFor(e.payer), kind: e.kind, on: Boolean(sel && (sel.all || sel.keys.includes(e.key))), taken: taken.ids.has('t:' + e.key) })).sort((a, b) => b.date.localeCompare(a.date)) };
  }
  _list(id) {
    const list = this.tricount.status().lists.find((l) => l.id === id);
    if (!list) throw fail('Ce Tricount n\'est plus branché.', 404);
    if (!list.me) throw fail(`Dis d'abord qui tu es dans « ${list.title} ».`, 409, { needMe: id });
    return list;
  }

  // ---------- « Virements » : l'argent du compte et les lignes des tricounts (lib/group-links.js) ----------
  /** Ce qui est relié, avec sa raison, et ce qui reste à confirmer */
  async ties() { await this._load(); return this._ties(await this._world()); }
  _ties(w) {
    const line = (l) => ({ kind: l.kind, out: l.dir < 0, label: l.label, name: l.name || null, amount: l.c, date: l.date, list: l.list });
    const from = (m) => ({ id: m.id, name: m.name, amount: m.c, date: m.date, bank: m.id.startsWith('b:') });
    const { links, asks, blind } = w.ties;
    return {
      bank: w.bank, blind, undo: Boolean(this.tieBefore), links: links.map((t) => ({ money: from(t.money), lines: t.lines.map(line), why: t.why, by: t.by })),
      asks: asks.map((a) => {
        const [l] = a.lines;
        const who = l.name || 'quelqu\'un';
        if (a.kind === 'bundle') {
          return { id: a.id, kind: a.kind, text: `${euro(a.money.c)} ${l.dir > 0 ? 'reçus' : 'envoyés'} ${dayFr(a.money.date)}, « ${a.money.name} ». C'est ${l.dir > 0 ? `${who} qui rend` : `pour rendre à ${who}`} ces ${a.lines.length} sommes d'un coup ?`, items: a.lines.map((x) => ({ name: x.label, amount: x.c, sub: `${dayFr(x.date)}, « ${x.list} »` })), choices: [{ v: 'yes', label: 'Oui' }, { v: 'no', label: 'Non' }] };
        }
        const what = l.kind === 'buy' ? `Tu as payé « ${l.label} », ${euro(l.c)}` : l.dir > 0 ? `${who} t'a rendu ${euro(l.c)}` : `Tu as rendu ${euro(l.c)} à ${who}`;
        const some = a.choices.filter((c) => c.money);
        const name = (m) => `${euro(m.c)}, ${dayFr(m.date)}, ${m.name}`;
        return { id: a.id, kind: a.kind, text: `${what} ${dayFr(l.date)}, dans « ${l.list} ». ${some.length > 1 ? 'C\'est lequel sur ton compte ?' : 'C\'est ce paiement ?'}`, note: some.length > 1 ? null : name(some[0].money), why: a.round ? 'Un peu plus que dans Tricount : sans doute arrondi.' : null, items: null, choices: a.choices.map((c) => ({ v: c.v, label: !c.money ? (some.length > 1 ? 'Aucun' : 'Non') : some.length > 1 ? name(c.money) : 'Oui' })) };
      }),
    };
  }
  /** { ask, choice } : la réponse à une question ; { not } : « Ce n'est pas ça » ; { undo } : le dernier geste défait */
  tied({ ask, choice, not, undo } = {}) {
    return this._alone(async () => {
      await this._load();
      const was = JSON.stringify(this.state.ties);
      const { yes, no } = this.state.ties;
      if (undo) {
        if (!this.tieBefore) throw fail('Il n\'y a plus rien à annuler.', 409);
        this.state.ties = JSON.parse(this.tieBefore);
      } else {
        const { ties } = await this._world();
        if (not) {
          const t = ties.links.find((x) => x.money.id === String(not));
          if (!t) throw fail('Ce lien a changé : regarde la liste.', 409);
          delete yes[t.money.id];
          if (t.lines[0].who) delete this.state.ties.who?.[whoKey(t.money.name, t.lines[0].who)]; // « c'est elle » ne vaut plus
          no[`${t.money.id}|${t.lines.map((l) => l.key).join('+')}`] = 1;
        } else {
          const c = ties.asks.find((x) => x.id === ask)?.choices.find((x) => x.v === choice);
          if (!c) throw fail('Cette question a changé : regarde la suivante.', 409);
          for (const [what, key, keys] of c.does) if (what === 'yes') yes[key] = keys; else no[key] = 1;
        }
      }
      this.tieBefore = undo ? null : was;
      await this._save();
      return this._ties(await this._world());
    });
  }

  // ---------- les gestes : chacun s'annule une fois ----------
  _change(id, run) {
    return this._alone(async () => {
      await this._load();
      const g = this._group(id);
      const json = JSON.stringify(g);
      const more = await run(g);
      if (JSON.stringify(g) !== json) { this.before = { id, json, ...(more || {}) }; await this._save(); }
      return this._show(g, await this._world());
    });
  }
  /** Le dernier geste défait : une réponse, une ligne notée, un groupe supprimé */
  undo(id) {
    return this._alone(async () => {
      await this._load();
      if (!this.before || this.before.id !== id) throw fail('Il n\'y a plus rien à annuler.', 409);
      const g = JSON.parse(this.before.json);
      const i = this.state.groups.findIndex((x) => x.id === id);
      if (i < 0) this.state.groups.push(g); else this.state.groups[i] = g;
      if (this.before.hidden?.length) this.tricountCards.undoIgnore(this.before.hidden);
      this.before = null;
      await this._save();
      return this._show(g, await this._world());
    });
  }
  /** Un nouveau groupe : { idea } d'un clic, ou { name, people, total, label, start, end, lists: { id: 'all' | 'some' } } */
  create(f = {}) {
    return this._alone(async () => {
      await this._load();
      const g = { id: newId(), at: this.now(), name: '', start: null, end: null, people: [], costs: [], notes: [], lists: {}, who: {}, links: {}, said: {}, spent: {}, ok: {}, paid: {} };
      const from = {};
      if (f.idea) {
        const idea = ideasOf(this.state.groups, await this._world(), {}, this.now()).find((x) => x.id === f.idea);
        if (!idea) throw fail('Ce Tricount a changé : recharge la page.', 409);
        const listId = idea.id.startsWith('l:') ? idea.id.slice(2) : idea.id.slice(2).split(':')[0];
        g.name = text(idea.title, 60);
        g.lists[listId] = idea.id.startsWith('l:') ? { all: true, keys: [] } : { all: false, keys: [idea.id.slice(2)] };
        from[listId] = idea.people;
      } else {
        g.name = text(f.name, 60);
        if (!g.name) throw fail('Donne un nom au groupe.');
        g.start = maybeDay(f.start);
        g.end = maybeDay(f.end);
        if (g.start && g.end && g.end < g.start) throw fail('La fin est avant le début.');
        for (const [id, how] of Object.entries(f.lists || {})) {
          const list = this._list(id);
          if (how === 'all') this._whole(g, id);
          g.lists[id] = { all: how === 'all', keys: [] };
          if (how === 'all') from[id] = list.members.map((m) => m.uuid);
        }
      }
      g.people = readPeople((f.idea ? [] : f.people) || []);
      // une personne prise dans un tricount par son nom affiché : c'est ce membre-là
      for (const p of f.idea ? [] : f.people || []) {
        const [listId, uuid] = String(p?.who || '').split(':');
        const me = g.people.find((x) => fold(x.name) === fold(p?.name) && x.id !== ME);
        if (me && this.tricount.status().lists.some((l) => l.id === listId && l.me !== uuid && l.members.some((m) => m.uuid === uuid))) g.who[`${listId}:${uuid}`] = me.id;
      }
      // les membres d'un tricount pris en entier (ou de la ligne) sont du groupe
      for (const [id, uuids] of Object.entries(from)) {
        const list = this._list(id);
        for (const m of list.members) {
          if (m.uuid === list.me || !uuids.includes(m.uuid)) continue;
          if (own(g.who, `${id}:${m.uuid}`)) continue;
          const there = (n) => g.people.some((x) => fold(x.name) === fold(n));
          let name = m.name || 'Quelqu\'un';
          if (there(name)) {
            if (list.members.filter((x) => fold(x.name) === fold(name)).length === 1) continue; // le même prénom ailleurs : demandé (« c'est qui ? »)
            let i = 2;
            while (there(`${name} ${i}`)) i++;
            name = `${name} ${i}`;
          }
          const p = { id: newId(), name, parts: 1 };
          g.people.push(p);
          g.who[`${id}:${m.uuid}`] = p.id;
        }
      }
      // un gros achat à part : son prix, et ses paiements choisis sur le compte
      const refs = f.idea ? [] : [...new Set([].concat(f.ops || []).map(String))].slice(0, 20);
      const price = !f.idea && String(f.total ?? '').trim() ? money(f.total) : null;
      if (price != null || refs.length) {
        const cost = { id: newId(), label: text(f.label, 60) || g.name, total: price, by: ME };
        const w = refs.length ? await this._world() : null;
        let paid = 0;
        for (const ref of refs) { paid += Math.abs(cents(this._debit(w, ref).amount)); g.links['b:' + ref] = { pay: cost.id }; }
        if (price != null && paid > price + SETTLED) throw fail(`Tu as choisi ${euro(paid)} de paiements : c'est plus que le prix total.`);
        g.costs.push(cost);
      }
      if (this.state.groups.length >= 100) throw fail('100 groupes au plus : supprimes-en un.');
      this.state.groups.push(g);
      this.before = null;
      await this._save();
      return this._show(g, await this._world());
    });
  }
  // un débit de la banque que personne n'a pris ; other : le groupe qui a le droit de l'avoir
  _debit(w, ref) {
    const o = (w.ops || []).find((x) => x.ref === ref && x.amount < 0);
    if (!o) throw fail('Ce paiement n\'est plus dans la liste de ta banque.', 404);
    const g = this.state.groups.find((x) => own(x.links, 'b:' + ref));
    if (g) throw fail(`Ce paiement est déjà dans « ${g.name} ».`, 409);
    return o;
  }
  /** Les débits du compte à choisir pour un groupe : le même nom d'abord, puis les plus récents ; q : des mots, ou un montant */
  async debits({ q = '', id = null } = {}) {
    await this._load();
    const w = await this._world();
    const name = id ? this._group(id).name : '';
    const words = fold(q).slice(0, 80).split(' ').filter(Boolean);
    const rows = (w.ops || []).filter((o) => o.amount < 0 && !this.state.groups.some((g) => own(g.links, 'b:' + o.ref)))
      .map((o) => ({ ref: o.ref, name: readable(o.label).name, amount: Math.abs(cents(o.amount)), date: dayOf(o), near: Boolean(name) && sameWord(o.label, name), text: fold(`${readable(o.label).name} ${o.label}`), memo: aimOf(o) }))
      .filter((o) => (words.length ? words.every((x) => o.text.includes(x) || plainly(o.amount).startsWith(x.replace('.', ','))) : o.near || o.amount >= WORTH))
      .sort((a, b) => b.near - a.near || b.date.localeCompare(a.date));
    return { bank: w.bank, blind: w.blind, more: rows.length > MAX_ROWS, rows: rows.slice(0, MAX_ROWS).map(({ text: t, near, ...o }) => o) };
  }
  /** Un paiement choisi sur le compte : pour un achat du groupe, ou un nouveau, que l'utilisateur nomme (label, et total s'il n'a pas tout payé). Le libellé de la banque n'est pas gardé. */
  link(id, f = {}) {
    return this._change(id, async (g) => {
      const ref = String(f.ref || '');
      const o = this._debit(await this._world(), ref);
      let cost = f.cost ? g.costs.find((c) => c.id === f.cost && c.by === ME) : null;
      if (f.cost && !cost) throw fail('Cet achat n\'existe plus.', 404);
      if (!cost) {
        if (g.costs.length >= 100) throw fail('Trop d\'achats notés dans ce groupe.');
        const label = text(f.label, 60);
        if (!label) throw fail('Dis ce que c\'est.');
        const total = String(f.total ?? '').trim() ? money(f.total) : null;
        if (total != null && total < Math.abs(cents(o.amount)) - SETTLED) throw fail('Le prix total est plus petit que ce paiement.');
        g.costs.push(cost = { id: newId(), label, total, by: ME });
      }
      g.links['b:' + ref] = { pay: cost.id };
      delete g.said['op:' + ref];
    });
  }
  /**
   * « M'a remboursé », « Je lui ai rendu » (who), « Tout le monde m'a remboursé » (all) : la parole de l'utilisateur, sans preuve ; on : false le défait.
   * cost : pour ce seul achat, payé par l'utilisateur ; avec who et on : false, tous sauf cette personne.
   */
  settle(id, { who, cost, on = true } = {}) {
    return this._change(id, async (g) => {
      const v = this._compute(g, await this._world());
      const at = this.now();
      if (cost) {
        const c = v.all.find((x) => x.id === cost && x.by === ME);
        if (!c) throw fail('Cet achat n\'est plus là, ou un autre l\'a payé.', 404);
        const keys = [...new Set([c.id, ...c.tri.map((k) => 't:' + k)])];
        const mates = Object.entries(c.shares).filter(([p, n]) => p !== ME && n > 0);
        if (on) {
          if (!mates.length) throw fail('Personne ne te doit rien pour cet achat.', 409);
          if (mates.every(([p, n]) => v.people.find((x) => x.id === p).paid.some((x) => x.cost === c.id && x.s === n))) throw fail('C\'est déjà réglé.', 409);
          const old = own(g.paid, c.id);
          for (const [p, n] of mates) {
            // déjà dit « M'a remboursé » pour autre chose : cet achat s'y ajoute, il ne le remplace pas
            const who1 = v.people.find((x) => x.id === p);
            const ok = own(g.ok, p);
            const more = !ok?.up ? 0 : Math.min(n - (who1.paid.find((x) => x.cost === c.id)?.s || 0), Math.max(0, who1.rest + who1.owe - (ok.other ?? who1.owe)));
            if (more > 0) { ok.upTo += more; ok.with = { ...ok.with, [c.id]: (ok.with?.[c.id] || 0) + more }; }
          }
          for (const k of keys) delete g.paid[k];
          g.paid[c.id] = { at: old?.at || at, had: old?.had || g.notes.filter((n) => n.kind === 'back').map((n) => 'n:' + n.id), by: Object.fromEntries(mates) };
          return;
        }
        const out = v.people.filter((p) => (!who || p.id === who) && p.paid.some((x) => x.cost === c.id));
        if (!out.length) throw fail('Cette ligne n\'est plus là.', 404);
        for (const p of out) {
          // dit réglé depuis, en comptant cet achat : seulement le reste était visé
          const ok = own(g.ok, p.id);
          const s = own(ok?.with, c.id);
          if (s) { ok.upTo -= s; if (!ok.up) ok.other -= s; delete ok.with[c.id]; }
          for (const k of keys) for (const b of Object.keys(own(g.paid, k)?.by || {})) if (b === p.id || own(g.who, b) === p.id) delete g.paid[k].by[b];
        }
        for (const k of keys) if (own(g.paid, k) && !Object.keys(g.paid[k].by).length) delete g.paid[k];
        return;
      }
      const word = (p) => ({ upTo: p.due, up: p.rest > 0, at, most: Math.abs(p.rest), other: p.rest > 0 ? p.owe : p.lend, with: Object.fromEntries(p.paid.map((x) => [x.cost, x.s])) });
      if (who === 'all') {
        for (const k of Object.keys(g.ok)) if (g.ok[k].all) delete g.ok[k];
        if (!on) { g.settled = null; return; }
        for (const p of v.crowd) if (p.rest > 0) g.ok[p.id] = { ...word(p), all: true };
        g.settled = at;
        return;
      }
      if (!on) { if (!own(g.ok, who)) throw fail('Cette ligne n\'est plus là.', 404); delete g.ok[who]; return; }
      const p = v.crowd.find((x) => x.id === who);
      if (!p) throw fail('Cette personne n\'est plus dans le groupe.', 404);
      if (!p.rest) throw fail('C\'est déjà réglé.', 409);
      g.ok[who] = word(p);
    });
  }
  _whole(g, id) {
    const other = this.state.groups.find((x) => x !== g && own(x.lists, id)?.all);
    if (other) throw fail(`Ce Tricount est déjà en entier dans « ${other.name} ».`, 409);
  }
  dismiss(idea) {
    return this._alone(async () => { const s = await this._load(); s.dismissed[String(idea).slice(0, 200)] = this.now(); await this._save(); return { ok: true }; });
  }
  /** Le nom, les dates, les personnes et leurs parts, le prix d'un achat noté */
  save(id, f = {}) {
    return this._change(id, (g) => {
      if (f.name !== undefined) { const name = text(f.name, 60); if (!name) throw fail('Donne un nom au groupe.'); g.name = name; }
      const start = f.start === undefined ? g.start : maybeDay(f.start);
      const end = f.end === undefined ? g.end : maybeDay(f.end);
      if (start && end && end < start) throw fail('La fin est avant le début.');
      Object.assign(g, { start, end });
      if (f.archived !== undefined) g.archived = f.archived ? this.now() : null;
      if (f.people !== undefined) {
        const people = readPeople(f.people, g.people);
        for (const p of g.people) {
          if (people.some((x) => x.id === p.id)) continue;
          if (g.notes.some((n) => n.who === p.id) || g.costs.some((c) => c.by === p.id) || Object.values(g.links).some((l) => l.back === p.id)) throw fail(`${p.name} a déjà un remboursement ou un achat ici : retire-le d'abord.`, 409);
          for (const [k, v] of Object.entries(g.who)) if (v === p.id) delete g.who[k];
          delete g.ok[p.id];
        }
        g.people = people;
      }
      for (const c of [].concat(f.costs || [])) {
        const cost = g.costs.find((x) => x.id === c.id);
        if (!cost) throw fail('Cet achat n\'existe plus.', 404);
        if (c.label !== undefined) cost.label = text(c.label, 60) || cost.label;
        if (c.total !== undefined) cost.total = String(c.total ?? '').trim() ? money(c.total) : null;
      }
    });
  }
  /** Noté à la main : un paiement ({ kind: 'pay', cost ou label et total, by }) ou un remboursement ({ kind: 'back', who, out }) */
  note(id, f = {}) {
    return this._change(id, (g) => {
      const known = (p) => { if (!g.people.some((x) => x.id === p)) throw fail('Dis qui.'); return p; };
      if (g.notes.length >= 500 || g.costs.length >= 100) throw fail('Trop de lignes notées dans ce groupe.');
      const amount = money(f.amount);
      if (f.kind === 'back') { if (f.who === ME) throw fail('Dis qui.'); g.notes.push({ id: newId(), kind: 'back', who: known(f.who), out: Boolean(f.out), amount, date: when(f.date) }); return; }
      if (f.kind !== 'pay') throw fail('Demande illisible.');
      const by = f.by ? known(f.by) : ME;
      let cost = f.cost && (g.costs.find((c) => c.id === f.cost)?.id || (String(f.cost).startsWith('t:') && this.tricount.status().lists.some((l) => String(f.cost).startsWith(`t:${l.id}:`)) ? String(f.cost) : null));
      if (f.cost && !cost) throw fail('Cet achat n\'existe plus.', 404);
      if (!cost) {
        const label = text(f.label, 60);
        if (!label) throw fail('Dis ce que c\'est.');
        const total = String(f.total ?? '').trim() ? money(f.total) : null;
        if (total != null && total < amount) throw fail('Le prix total est plus petit que ce paiement.');
        g.costs.push({ id: cost = newId(), label, total, by });
      }
      g.notes.push({ id: newId(), kind: 'pay', cost, amount, date: when(f.date) });
    });
  }
  /** Une ligne notée ou reliée à la main s'en va ; « b:… », « t:… », « n:… », « l:<tricount> » */
  drop(id, line) {
    return this._change(id, (g) => {
      const key = String(line || '');
      if (key.startsWith('l:')) { delete g.lists[key.slice(2)]; return; }
      if (key.startsWith('n:')) {
        const n = g.notes.find((x) => 'n:' + x.id === key);
        if (!n) throw fail('Cette ligne n\'est plus là.', 404);
        g.notes.splice(g.notes.indexOf(n), 1);
        // un achat sans prix et sans paiement n'est plus rien
        g.costs = g.costs.filter((c) => c.total != null || g.notes.some((x) => x.cost === c.id) || Object.values(g.links).some((l) => l.pay === c.id || l.same === c.id));
        return;
      }
      const l = own(g.links, key);
      if (!l) throw fail('Cette ligne n\'est plus là.', 404);
      delete g.links[key];
      g.said['op:' + key.slice(2)] = 'no';
      if (l.back && key.startsWith('t:')) this.tricountCards.undoIgnore([key.slice(2)]);
    });
  }
  /** Les lignes d'un tricount retenues : tout, ou celles qui sont cochées ; aucune : il n'est plus dans le groupe */
  pick(id, listId, { all = false, keys = [] } = {}) {
    return this._change(id, (g) => {
      this._list(listId);
      if (all) { this._whole(g, listId); g.lists[listId] = { all: true, keys: [] }; return; }
      const there = new Set(this.tricount.entries(listId).map((e) => e.key));
      const taken = takenBy(this.state.groups.filter((x) => x !== g));
      const list = [...new Set([].concat(keys).map(String))].filter((k) => there.has(k) && !taken.ids.has('t:' + k));
      if (list.length) g.lists[listId] = { all: false, keys: list }; else delete g.lists[listId];
    });
  }
  /** La réponse à une question, telle qu'elle est posée maintenant */
  answer(id, ask, v) {
    return this._change(id, async (g) => {
      const q = this._compute(g, await this._world()).asks.find((a) => a.id === ask);
      if (!q) throw fail('Cette question a changé : regarde la suivante.', 409);
      const c = q.choices.find((x) => x.v === v);
      if (!c) throw fail('Réponse inconnue.');
      const hidden = [];
      for (const [what, key, value] of c.does) {
        if (what === 'said') g.said[key] = value;
        else if (what === 'link') g.links[key] = value;
        else if (what === 'who') g.who[key] = value;
        else if (what === 'spent') g.spent[key] = value;
        else if (what === 'total') g.costs.find((x) => x.id === key).total = value;
        else if (what === 'hide' && this.tricountCards.ignore([key]).ignored) hidden.push(key);
      }
      return { hidden };
    });
  }
  remove(id) {
    return this._alone(async () => {
      await this._load();
      const g = this._group(id);
      this.before = { id, json: JSON.stringify(g), gone: true };
      this.state.groups.splice(this.state.groups.indexOf(g), 1);
      await this._save();
      return { ok: true, name: g.name };
    });
  }

  /**
   * « Ajouter ma part à mes dépenses » : le clic de l'utilisateur, un paiement à la fois. key, part : ce que l'écran montrait ; recalculé ici
   * avec Mes Dépenses relu, un envoi à la fois : la somme des parts ne dépasse jamais celle de l'utilisateur.
   */
  send(id, f = {}) {
    return this._alone(async () => {
      await this._load();
      const g = this._group(id);
      const w = await this._world({ fresh: 'expenses' });
      const v = this._compute(g, w);
      if (!v.budget) throw fail('Mes Dépenses ne répond pas : rien n\'est envoyé.', 502);
      if (v.blind) throw fail('Une partie de ce groupe ne se lit pas pour l\'instant : rien n\'est envoyé.', 409);
      if (v.holds) throw fail('Réponds d\'abord à la question du groupe : elle change peut-être ta part.', 409);
      const t = v.budget.todo.find((x) => x.key === f.key);
      if (!t || t.part !== f.part) throw fail('Ta part a changé, ou elle est déjà comptée : regarde de nouveau.', 409);
      const day = isDay(t.date) ? t.date : maybeDay(f.date);
      if (!day) throw fail('Donne le jour de ce paiement.');
      const shared = !t.owed && t.part < t.amount;
      // « Non » à « C'est ce que tu as payé ? » : pas redemandé ; un virement interne du même montant : jamais demandé
      const told = w.expenses.filter((e) => own(g.said, `spent:${e.id}:${t.key}`) === 'no' || (INSIDE.test(e.category || '') && cents(e.amount) === t.amount && gap(String(e.date).slice(0, 10), day) <= SPENT_DAYS)).map((e) => String(e.id));
      const anyway = [...new Set([...told, ...[].concat(f.anyway || []).map(String)])].slice(0, 20);
      const body = { amount: String(t.amount / 100), date: day, desc: text(f.desc, 60) || t.label, category: String(f.category || ''), note: `Groupe « ${g.name} »`, shared, myShare: shared ? String(t.part / 100) : null, sharedWith: shared ? g.name : '', anyway };
      const ref = t.key.slice(2);
      let r;
      if (t.key.startsWith('b:')) r = await this.bankBox.send(ref, body);
      else if (t.key.startsWith('t:')) r = await this.tricountCards.send(ref, { ...body, ...(t.owed ? { owed: true, amount: String(t.part / 100) } : {}) });
      else r = await this.spending.add(sendId(g, t.owed ? t.key : ref), { ...body, ...(t.owed ? { amount: String(t.part / 100) } : {}) }, { noDebit: Boolean(t.owed) });
      return { ok: true, already: Boolean(r.already), group: await this._show(g, await this._world()) };
    });
  }
  /** « C'est la même » : cette dépense de Mes Dépenses est ce paiement */
  same(id, key, expenseId) {
    return this._change(id, async (g) => {
      const w = await this._world({ fresh: 'expenses' });
      const e = w.expenses?.find((x) => String(x.id) === String(expenseId));
      if (!e) throw fail('Cette dépense n\'est plus dans Mes Dépenses.', 409);
      if (INSIDE.test(e.category || '')) throw fail('C\'est un virement entre tes comptes, pas un achat.', 409);
      if (!this._compute(g, w).budget.todo.some((t) => t.key === key)) throw fail('Ce paiement est déjà compté.', 409);
      g.spent[String(expenseId)] = key;
    });
  }

  /** Pour la carte d'ajout : { id, name, people, total, myShare, already, part, why, refund } en euros, ou null. op : { ref, label, amount, income, date }, ou une opération de la banque. Ne lève jamais. */
  // une liste de cartes demande pour chacune : tout est lu et calculé une fois, et relu dès que Mes Dépenses a changé (un envoi vide spending.cache)
  _soon(s) {
    const old = this.soon;
    if (!old || this.now() - old.at > 3000 || (old.read && old.of !== this.spending.cache)) {
      const soon = this.soon = { at: this.now(), read: false };
      soon.world = this._world().then((w) => { Object.assign(soon, { read: true, of: w.read || this.spending.cache }); return { w, views: viewsOf(s.groups, w) }; });
    }
    return this.soon.world;
  }
  async hintFor(op) {
    try {
      const s = await this._load();
      const day = op.date ? { bookedOn: op.date, paidOn: op.date } : {};
      const amount = op.income === undefined ? op.amount : op.income ? Math.abs(op.amount) : -Math.abs(op.amount);
      const o = { ...op, ...day, amount, label: op.label || op.name || '' };
      const { w, views } = await this._soon(s);
      const found = hintOf(o, s.groups, null, views);
      // un groupe qui ne fait que ressembler passe après le remboursement noté dans un Tricount
      const back = found && amount < 0 && !views.some(({ v }) => v.mine?.some((x) => x.pays.some((y) => y.id === 'b:' + op.ref))) ? lineHint(o, w) : null;
      if (back?.out && back.sure) return back;
      const { others } = (found?.zero && lineHint(o, w)) || {}; // supposé dans le groupe : la ligne du Tricount, elle, peut être sûre
      return others ? { ...found, others } : found || lineHint(o, w);
    } catch { return null; }
  }
  /** Ses remboursements des Tricounts dont l'argent ne se voit nulle part (lib/payback.js) ; null : la banque ne se lit pas en ce moment */
  async unseenBacks() { try { return unseenBacks((await this._soon(await this._load())).w); } catch { return null; } }
  /** Les parts qu'un virement déjà dans Mes Dépenses a réglées, et ses avances qu'il compte peut-être (`over`) (lib/payback.js), pour leurs
   *  cartes de Tricount. Ne lève jamais */
  async paidParts() { try { const { w } = await this._soon(await this._load()); return new Map([...advances(w), ...paidParts(w)]); } catch { return new Map(); } }
  /** Les paiements partagés, dans un groupe ou sur une ligne de Tricount → Set de références ; null : quelque chose ne se lit pas, donc on ne sait
   *  pas (lib/auto-add.js) */
  async sharedOps() {
    try {
      const s = await this._load();
      const { w } = await this._soon(s);
      if (w.blind || w.money || !w.ops || !w.expenses) return null;
      const ids = [...s.groups.flatMap((g) => Object.keys(g.links)), ...w.ties.links.map((t) => String(t.money.id))];
      return new Set(ids.filter((k) => k.startsWith('b:')).map((k) => k.slice(2)));
    } catch { return null; }
  }
  /** L'opération ajoutée depuis sa carte avec l'indice de ce groupe : reliée au groupe, sans rien redemander. Rend false si elle n'y va pas. */
  accept(id, op, how = {}) {
    return this._alone(async () => {
      try {
        if (id.startsWith('p:')) return await this._acceptPayback(op, how);
        if (/^[te]:/.test(id)) return await this._acceptLine(id, op);
        const g = (await this._load()).groups.find((x) => x.id === id);
        if (!g || own(g.links, 'b:' + op.ref)) return Boolean(g);
        const q = this._compute(g, await this._world()).asks.find((a) => a.id === 'pay:' + op.ref || a.id === 'back:b:' + op.ref);
        const link = q?.choices.length === 2 && q.choices[0].does.find(([what]) => what === 'link');
        if (!link) return false;
        const json = JSON.stringify(g);
        g.links[link[1]] = link[2];
        this.before = { id, json };
        await this._save();
        return true;
      } catch { return false; }
    });
  }
  /** how : { out, does: 'add' | 'skip' | 'who' | 'not' }. Ajouté : les parts qu'il règle sont comptées par lui, et reviennent si on l'annule (`uncount`).
   *  Laissé, ou « c'est bien elle » : le lien est retenu, et la personne pour ses prochains virements ; « Non » (`not`) aussi. → { tied, cards } pour `release` */
  async _acceptPayback(op, { out, sure, does }) {
    const s = await this._load();
    const id = 'b:' + op.ref;
    const plain = out.keys.filter((k) => !k.includes('#')).map((k) => k.slice(2)); // sa carte à elle, dans les cartes de Tricount
    if (does === 'add') {
      const spent = this.bankBox.spentAs(op.ref);
      for (const key of [...out.hides, ...(sure ? plain : [])]) this.tricountCards.counted(key, spent);
      return true;
    }
    if (does === 'skip' && !sure) return null; // pas sûr que ce soit elle : le virement est laissé, rien d'autre n'est retenu
    if (does === 'who' || does === 'not') {
      const { name, person } = readable(op.label || '');
      const line = lineFor(id, (await this._world()).ties)?.line;
      if (person && line?.who) (s.ties.who ||= {})[whoKey(name, line.who)] = does === 'who' ? 1 : 0;
      if (does === 'not') { s.ties.no[`${id}|${out.keys.join('+')}`] = 1; this.tieBefore = null; await this._save(); return {}; }
    }
    const tied = !own(s.ties.yes, id);
    if (tied) { s.ties.yes[id] = out.keys; this.tieBefore = null; await this._save(); }
    const cards = does === 'skip' ? plain.filter((k) => this.tricountCards.waits(k)) : [];
    if (cards.length) this.tricountCards.ignore(cards);
    return { tied, cards };
  }
  /** Son virement laissé de côté est remis : ce que `accept` avait rangé avec lui revient */
  release(op, { tied, cards = [] } = {}) {
    return this._alone(async () => {
      const s = await this._load();
      if (cards.length) this.tricountCards.undoIgnore(cards);
      if (tied && own(s.ties.yes, 'b:' + op.ref)) { delete s.ties.yes['b:' + op.ref]; await this._save(); }
    });
  }
  // sans groupe : le « oui » à une ligne probable est retenu, et la carte de Tricount de cette dépense a sa réponse
  async _acceptLine(id, op) {
    await this._load();
    const found = lineFor('b:' + op.ref, (await this._world()).ties);
    if (found?.line.key !== id) return false;
    if (!found.sure) { this.state.ties.yes['b:' + op.ref] = found.keys; this.tieBefore = null; await this._save(); }
    if (found.line.kind === 'buy') this.tricountCards.counted(id.slice(2), this.bankBox.spentAs(op.ref));
    return true;
  }
}


module.exports = { Groups, compute, elsewhere, split, gap, merge, hintOf, ideasOf, viewOf, readPeople, sendId, ME, SETTLED };
