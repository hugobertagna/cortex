// Les rendez-vous ajoutés depuis les mails (lib/mail-actions.js) : pas de doublon quand Google Agenda montre en
// retard la réservation que Gmail y a mise lui-même, un rendez-vous annulé retiré, un mail écrit par l'utilisateur
// jamais ajouté tout seul.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const [repo] = require('./env').args;
const L = require(repo + '/lib/mail-actions.js');
const D = require(repo + '/lib/deduce.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-dedupe-'));
const future = (days, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.toISOString(); };
const cal = { account: 'icloud', calendar: 'Travail', label: 'Travail', id: null };

(async () => {
  // ---------- même rendez-vous : même début, un mot ou la même fin en commun ----------
  const s = future(7, 8, 30); const e = future(7, 9);
  assert.ok(L.sameAppointment({ start: s, end: e, summary: 'Coiffeur Emotif (coupe)' }, { start: s, end: future(7, 10), summary: 'RDV Emotif' }));
  assert.ok(L.sameAppointment({ start: s, end: e, summary: 'Coiffeur' }, { start: s, end: e, summary: 'Réservation Planity' }), 'même début et même fin');
  assert.ok(!L.sameAppointment({ start: s, end: e, summary: 'Coiffeur' }, { start: s, end: future(7, 12), summary: 'Cours DevOps' }), 'un autre rendez-vous à la même heure');
  assert.ok(!L.sameAppointment({ start: s, end: e, summary: 'Coiffeur Emotif' }, { start: future(7, 10), end: future(7, 11), summary: 'Emotif' }), 'une autre heure');

  // ---------- Cortex ajoute, puis Google montre la même réservation : la copie de Cortex s'en va ----------
  const store = new L.MailActions({ dir });
  const written = []; const removed = [];
  const deps = { store, calendar: cal, events: [], write: async (c, ev) => { written.push(ev); return { uid: 'uid-cortex-' + written.length }; }, addTask: async () => ({}), remove: async (u) => { removed.push(u.uid); } };
  const r1 = await L.route([{ type: 'event', title: 'Coiffeur Emotif (shampoing, coupe)', start: s, end: e, source: 'm1', sure: true }], deps);
  assert.strictEqual(r1.added.length, 1);
  const d1 = store.state.done.at(-1);
  assert.deepStrictEqual(d1.ev, { title: 'Coiffeur Emotif (shampoing, coupe)', start: s, end: e }, 'gardé pour les annulations');
  // l'agenda relu : seulement la copie de Cortex → rien
  let events = [{ uid: 'uid-cortex-1', start: s, end: e, summary: 'Coiffeur Emotif (shampoing, coupe)', calendar: 'Travail' }];
  assert.deepStrictEqual(await L.dedupe({ store, events, remove: deps.remove }), []);
  // Gmail l'a mise dans Google Agenda, visible quelques heures plus tard
  events = [...events, { uid: 'gmail-123', start: s, end: e, summary: 'RDV Emotif', calendar: 'Google Agenda x@gmail.com' }];
  assert.deepStrictEqual(await L.dedupe({ store, events, remove: deps.remove }), ['Coiffeur Emotif (shampoing, coupe)']);
  assert.deepStrictEqual(removed, ['uid-cortex-1'], 'seulement la copie de Cortex');
  assert.match(store.state.done.at(-1).label, /^doublon retiré/);
  assert.strictEqual(store.state.done.at(-1).undo, null, 'plus rien à annuler, jamais retiré deux fois');
  assert.deepStrictEqual(await L.dedupe({ store, events, remove: deps.remove }), []);
  // un événement que Cortex n'a pas écrit n'est jamais retiré
  removed.length = 0;
  await L.dedupe({ store, events: [{ uid: 'perso-1', start: s, end: e, summary: 'Dentiste' }, { uid: 'perso-2', start: s, end: e, summary: 'Dentiste' }], remove: deps.remove });
  assert.deepStrictEqual(removed, []);

  // ---------- un rendez-vous annulé : retiré de l'agenda ; annulé dans les mêmes mails : jamais ajouté ----------
  const s2 = future(20, 18, 30); const e2 = future(20, 19);
  await L.route([{ type: 'event', title: 'Coiffeur Emotif (coupe)', start: s2, end: e2, source: 'm2', sure: true }], deps);
  const r2 = await L.route([{ type: 'cancel', title: 'Annulation rdv Emotif', start: s2, source: 'm3' }], deps);
  assert.deepStrictEqual(removed, ['uid-cortex-2'], 'le rendez-vous annulé est retiré');
  assert.match(r2.added[0], /annulé/);
  assert.match(store.state.done.find((d) => d.undo === null && /^annulé/.test(d.label)).label, /retiré de ton agenda/);
  const before = written.length;
  const s3 = future(25, 10); const e3 = future(25, 11);
  await L.route([{ type: 'event', title: 'Dentiste Dupont', start: s3, end: e3, source: 'm4', sure: true }, { type: 'cancel', title: 'Dentiste Dupont annulé', start: s3, source: 'm5' }], deps);
  assert.strictEqual(written.length, before, 'confirmation et annulation ensemble : rien');

  // ---------- un mail que l'utilisateur a écrit : une carte, jamais ajouté tout seul ----------
  const r3 = await L.route([{ type: 'event', title: 'Rendez-vous chez le coiffeur', start: future(3, 9, 30), end: future(3, 10, 30), source: 'm6', sure: true }], { ...deps, fromMe: (id) => id === 'm6' });
  assert.strictEqual(r3.added.length, 0);
  assert.strictEqual(r3.proposed, 1);
  assert.strictEqual(store.list().at(-1).why, "c'est toi qui l'as écrit");

  // ---------- avant de créer : tous les agendas regardés (findSame) ----------
  const fs1 = future(30, 14); const fe1 = future(30, 15);
  const agenda = [{ uid: 'g1', calendar: 'Google', start: fs1, end: fe1, summary: 'Coupe homme', location: 'Salon Emotif' }];
  assert.ok(L.findSame({ title: 'Coiffeur Emotif', start: fs1, end: fe1 }, agenda).same, 'un mot du lieu suffit');
  assert.ok(L.findSame({ title: 'Rendez-vous', start: future(30, 14, 2), end: future(30, 15, 1) }, agenda).same, 'mêmes heures, titres différents : le même');
  assert.ok(L.findSame({ title: 'Banque', start: fs1, end: future(30, 14, 30) }, agenda).clash, 'autre chose à la même heure : à décider');
  assert.deepStrictEqual(L.findSame({ title: 'Banque', start: future(30, 16), end: future(30, 17) }, agenda), {});
  assert.ok(L.findSame({ title: 'Anniversaire Lionel', start: future(30, 0).slice(0, 10), allDay: true }, [{ start: future(30, 0).slice(0, 10), allDay: true, summary: 'Anniv Lionel' }]).same, 'journée entière');
  assert.match(L.sameLabel(agenda[0]), /^déjà dans l'agenda « Google » : « Coupe homme »/);
  // une journée entière et un rendez-vous à une heure : pas le même, même avec un mot commun. L'agenda donne la journée par son
  // minuit local en heure universelle (la veille au soir à Paris) : elle ne déborde pas sur la veille
  const midnight = (d) => new Date(future(d, 0)).toISOString();
  const stay = { calendar: 'Perso', summary: 'Chalet noël du club', start: midnight(33), end: midnight(40), allDay: true };
  const meal = (d) => ({ title: 'Repas de Noël chez les Martin', start: future(d, 12), end: future(d, 13) });
  assert.deepStrictEqual(L.findSame(meal(32), [stay]), {}, 'la veille du séjour : rien');
  assert.deepStrictEqual(L.findSame(meal(34), [stay]), {}, 'pendant le séjour : rien non plus');
  const feast = { calendar: 'Jours fériés', summary: 'Noël', start: midnight(32), end: midnight(33), allDay: true };
  assert.strictEqual(L.findSame(meal(32), [feast]).same, undefined, 'un jour férié ne vaut pas le repas de ce jour');
  assert.ok(L.findSame(meal(32), [feast]).clash, 'la même journée, un mot commun : trouvé dans un mail, l\'utilisateur décide');
  assert.deepStrictEqual(L.findSame(meal(33), [feast]), {});
  assert.ok(L.findSame({ title: 'Dentiste', start: midnight(30), allDay: true }, [{ summary: 'Dentiste Morel', start: fs1, end: fe1 }]).same, 'sans heure, déjà là avec la sienne');
  assert.ok(L.findSame({ title: 'Chalet du club', start: midnight(33), end: midnight(40), allDay: true }, [stay]).same, 'le même séjour');
  assert.deepStrictEqual(L.findSame({ title: 'Noël du bureau', start: midnight(36), end: midnight(37), allDay: true }, [stay]), {}, 'une journée au milieu du séjour');
  assert.doesNotMatch(L.sameLabel(stay), /Invalid/);
  assert.ok(L.sameLabel(stay).includes(`(${new Date(future(33, 0)).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })})`), L.sameLabel(stay));
  // le routage : le même → rien d'écrit ; autre chose à la même heure → une carte
  const w0 = written.length;
  const fresh = { ...deps, freshEvents: async () => agenda };
  await L.route([{ type: 'event', title: 'Coiffeur Emotif', start: fs1, end: fe1, source: 'n1', sure: true }], fresh);
  assert.strictEqual(written.length, w0, 'déjà dans Google : pas recréé');
  assert.match(store.history()[0].label, /déjà dans l'agenda « Google »/);
  const rc = await L.route([{ type: 'event', title: 'Banque', start: fs1, end: future(30, 14, 30), source: 'n2', sure: true }], fresh);
  assert.strictEqual(written.length, w0);
  assert.strictEqual(rc.proposed, 1);
  assert.match(store.list().at(-1).why, /il y a déjà « Coupe homme » à cette heure dans l'agenda « Google »/);
  // la carte validée par l'utilisateur : regardée aussi, rien d'écrit quand c'est déjà là
  const cardId = store.list().at(-1).id;
  const acc = await L.acceptCard(cardId, { store, calendar: deps.calendar, write: deps.write, addTask: deps.addTask, changes: { start: fs1, end: fe1, title: 'Coupe Emotif' }, freshEvents: async () => agenda });
  assert.ok(acc.already && written.length === w0, 'carte acceptée mais déjà là : rien de créé');

  // ---------- la lecture des mails : l'annulation est comprise ----------
  const when = future(9, 18, 30).slice(0, 16);
  const got = D.parseActions(JSON.stringify([{ type: 'cancel', title: 'Annulation rdv Emotif', start: when, source: 'x' }, { type: 'cancel', title: '', start: when, source: 'x' }]), ['x']);
  assert.deepStrictEqual(got.map((a) => a.type), ['cancel'], 'une annulation sans titre est ignorée');
  // le serveur s'en sert : doublons toutes les 10 minutes, mails de l'utilisateur, retrait de ce que Cortex a écrit
  const srv = fs.readFileSync(path.join(repo, 'server.js'), 'utf8');
  assert.ok(/mailDedupe\(\{ store: mailActions, events: agendaEvents\(\), remove: removeAdded \}\)/.test(srv));
  assert.ok(/fromMe: mailFromMe, remove: removeAdded/.test(srv));
  // une seule lecture des mails : le serveur la signale dans .cortex.json, les PC s'abstiennent
  assert.ok(/if \(!serverMode\) deducer.readsElsewhere = mailOnServer;/.test(srv));
  assert.ok(/freshEvents: freshAgenda/.test(srv), 'le routage relit tous les agendas avant de créer');
  const dd = new D.Deducer({ items: new Map(), notes: new Map(), root: dir }, { promptText: () => '', fichesText: () => '' }, { dir, complete: async () => '[]' });
  dd.setEnabled(true);
  dd.readsElsewhere = () => true;
  assert.strictEqual(dd.dueAfterSync(), false, 'le serveur lit : ce PC ne lance rien');
  assert.deepStrictEqual((await dd.run()).skipped, 'elsewhere');
  assert.strictEqual(dd.status().elsewhere, true);
  console.log('mail dedupe: OK');
})().catch((e) => { console.error(e); process.exit(1); }).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
