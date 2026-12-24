// « Finalement, annule tout » : une réservation faite par l'assistant et son rendez-vous dans l'agenda s'annulent ensemble,
// sur les seuls mots de l'utilisateur (lib/bookings.js). Vrai serveur, faux agendas, faux site : le modèle est joué et dit
// ce que le site a répondu. Tout est inventé.
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { start, day } = require('./fakes/direct');
const { asksCancel, whereOf } = require(repo + '/lib/bookings');
const { stale } = require(repo + '/lib/stale');
const { LIMITS } = require(repo + '/lib/direct-run');
const A = require(repo + '/lib/assent');

// ---------- ses mots : une demande claire, ou rien ----------
for (const [t, want] of [
  ['annule', {}], ['annule tout', { all: true }], ["Finalement j'ai changé d'avis, annule tout.", { all: true }], ["finalement j'ai changé d'avis annule tout", { all: true }],
  ['je ne peux plus venir, annule le rendez-vous', {}], ['tu peux annuler le coiffeur ?', { names: ['coiffeur'] }], ['annule la résa stp', {}], ['décommande le resto', { names: ['resto'] }],
  ['je veux annuler', {}], ['annule-le', {}], ['bon annule les deux', { all: true }], ["supprime sur Planity et sur le calendrier comme tu viens de l'ajouter", { names: ['planity'] }],
  ["ok vas-y annule", { names: [] }], ["c'est bon finalement tu peux tout annuler", { all: true }], ['annule celui du 16', { dates: [16] }], ["annule la réservation et enlève-la du calendrier", { names: [] }], ['annule, je ne peux plus venir', {}],
  ['supprime-le de mon agenda', { agenda: true }], ['annule sur le site et dans mon agenda', { agenda: false }],
  // l'agenda seul : le verbe ne porte que sur lui
  ['enlève le rendez-vous de mon agenda', { agenda: true }], ['supprime-le du calendrier', { agenda: true }], ['enlève le coiffeur de mon agenda', { agenda: true, names: ['coiffeur'] }], ['enlève tout de mon agenda', { agenda: true }],
  ['enlève-le de mon agenda et de mon calendrier', { agenda: true }], ['enlève-le de mon agenda et merci', { agenda: true }], ['annule tout dans mon agenda', { agenda: true }],
  // les deux
  ['annule le rendez-vous et enlève-le de mon calendrier', { agenda: false }], ['supprime sur Planity et sur le calendrier', { agenda: false }], ['enlève-le de mon agenda et annule sur le site', { agenda: false }],
  ['enlève-le de mon agenda, annule tout', { agenda: false, all: true }], ['annule la réservation, enlève-la de mon agenda', { agenda: false }], ["annule la résa puis enlève-la de l'agenda", { agenda: false }], ['annule le rendez-vous et dans mon agenda', { agenda: false }],
]) {
  const c = asksCancel(t); assert.ok(c, t);
  for (const [k, v] of Object.entries(want)) assert.deepStrictEqual(c[k], v, `${t} : ${k}`);
}
for (const t of ['', 'merci', "n'annule pas", 'annule pas', "n'annule rien", 'annule tout sauf le coiffeur', 'comment annuler ?', 'on annule ?', "est-ce que je peux annuler ?", "si jamais je suis malade, annule", "le salon a annulé", 'annulé par le salon', "il m'a dit d'annuler", 'le mail dit : annule tout', '« annule tout »', "ne l'annule surtout pas", "combien ça coûte d'annuler", "j'hésite à annuler", "demande-moi avant d'annuler", 'retire 20 € du total', 'retire la tâche coiffeur', 'supprime la note du coiffeur', "annule mais garde-le dans mon agenda", "annule sur Planity mais pas dans l'agenda", 'annule juste la réservation', 'annule ? non garde-le', 'annule et remplace', 'enlève-le aussi de mon agenda'])
  assert.strictEqual(asksCancel(t), null, t);
assert.deepStrictEqual([whereOf({ site: 'Planity · Salon Exemple', url: 'https://www.planity.com/x' }), whereOf({ site: 'Salon Exemple · Planity', url: 'https://www.planity.com/x' }), whereOf({ site: 'Salon Exemple' })], ['sur Planity', 'sur Planity', 'chez Salon Exemple']);

// ---------- les cartes que plus rien n'attend ----------
const T0 = Date.now(); const soon = new Date(T0 + 864e5).toISOString();
const card = (o) => ({ id: 'a', chatId: 'c', at: T0 - 9e5, turn: 1, type: 'web_booking', site: 'Planity · Salon Exemple', what: 'Coupe', when: soon, ...o });
const old = (a, w) => Boolean(stale(a, { now: T0, events: [], tasks: [], mails: [], done: [], cards: [], ...w }));
const next = (o) => card({ id: 'b', turn: 2, ...o });
assert.deepStrictEqual([
  old(card(), {}), old(card({ when: new Date(T0 - 6e5).toISOString() }), {}), old(card(), { cards: [next()] }), old(card(), { cards: [next({ when: new Date(T0 + 2 * 864e5).toISOString() })] }),
  old(card(), { cards: [next({ site: 'Garage Exemple' })] }), old(card(), { cards: [next({ more: true })] }), old(card(), { done: [next()] }), old(card(), { cards: [next({ type: 'web_cancel' })] }), old(card({ type: 'web_cancel' }), { cards: [next()] }),
], [false, true, true, true, false, false, true, true, false]);

(async () => {
  const { F, M, srv, close } = await start(repo, scratch);
  Object.assign(LIMITS, { hour: 500, read: 0 });
  // l'assistant du compte Claude a le navigateur, pas ce moteur : ses appels web passent par la même porte, sous un autre nom
  const door = srv.vault.assistantActions; const propose = door.propose;
  door.propose = (chat, input) => propose(chat, input.web || input);
  const web = (...l) => l.map((w) => ({ name: 'prepare_action', input: { type: 'note', title: 'web', web: w } }));
  const act = (input) => [{ name: 'prepare_action', input }];
  const post = async (p, body, h = {}) => { const r = await fetch(srv.url + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const view = async (c) => (await fetch(`${srv.url}/api/actions?chat=${c}`)).json();
  const ask = async (c, text, steps = [], extra = {}) => {
    M.script(steps);
    const cards = (await view(c)).actions.map((a) => ({ id: a.id, rev: a.rev }));
    const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: c, text, said: true, cards, ...extra }) });
    const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    return { text: evs.filter((e) => e.type === 'text').map((e) => e.delta).join('').trim(), told: M.answers().map((b) => String(b.content)).join('\n'), asked: JSON.stringify(M.requests[0]?.messages.at(-1) || ''), ...(await view(c)) };
  };
  const iso = (n, h) => day(n, h).toISOString();
  const count = (t) => [...F.ics.values()].filter((r) => r.data.includes(t)).length;
  const idle = async () => { while (srv.accounts.running.has('ic')) await new Promise((r) => { setTimeout(r, 20); }); };
  const idOf = async (t) => { for (let i = 0; i < 40; i++) { await idle(); await srv.accounts.sync('ic'); const it = [...srv.vault.items.values()].find((x) => x.kind === 'event' && x.event.summary === t); if (it) return it.id; } throw new Error('introuvable : ' + t); };
  let n = 0; const fails = [];
  const scene = async (name, fn) => { n++; const s = { site: `Planity · Salon ${n}`, what: 'Coupe', when: iso(2 + n, 10), url: 'https://www.planity.com/salon' }; try { await fn('creserve' + String(n).padStart(3, '0'), s, 'Coiffeur' + String.fromCharCode(64 + n)); } catch (e) { fails.push(`${name} : ${e.message.split('\n').slice(0, 9).join('\n')}`); } };
  const BOOK = (s) => ({ type: 'web_booking', ...s }); const CANCEL = (s, o) => ({ type: 'web_cancel', ...s, ...o });
  const DONE = (s, o) => ({ type: 'web_done', outcome: 'cancelled', when: s.when, ...o });
  // réservé, puis dans l'agenda
  const book = async (c, s, t) => {
    await ask(c, 'réserve-moi une coupe', [web(BOOK(s)), 'Voilà.']);
    assert.match((await ask(c, 'je valide', ['Réservé.'])).text, /Réservé/);
    if (t) { await ask(c, `ajoute ${t} le ${new Date(s.when).getDate()} à 10h à mon agenda`, [act({ type: 'event', title: t, start: s.when }), 'Ok.']); assert.strictEqual(count(t), 1); }
  };

  await scene('« annule tout » : les deux côtés, sans carte, une phrase', async (c, s, t) => {
    await book(c, s, t); await ask(c, 'merci', ['De rien.']);
    const r = await ask(c, "Finalement j'ai changé d'avis, annule tout.", [web(CANCEL(s)), web(DONE(s)), "C'est annulé."]);
    assert.match(r.told, /Vas-y/);
    assert.deepStrictEqual([r.text, count(t), r.actions.length], ["C'est annulé, sur Planity et dans ton agenda.", 0, 0]);
    assert.strictEqual(r.done.length, 1, '« Annuler » reste possible');
    const u = await post('/api/actions/undo', { id: r.done[0].id });
    assert.deepStrictEqual([u.status, count(t)], [200, 1]); assert.match(u.line, /^Remis dans ton agenda.*Planity/);
  });
  await scene('le modèle veut supprimer l\'événement avant que le site ait confirmé', async (c, s, t) => {
    await book(c, s, t); const id = await idOf(t);
    const r = await ask(c, 'annule tout', [act({ type: 'event_delete', event: id }), web(CANCEL(s)), act({ type: 'event_delete', event: id }), web(DONE(s, { outcome: 'failed', reason: 'le site ne répond pas' })), 'Désolé.']);
    assert.deepStrictEqual([count(t), r.actions.length], [1, 0], r.text);
    assert.match(r.text, /^Pas annulé sur Planity : le site ne répond pas\. Le rendez-vous reste dans ton agenda\./);
  });
  await scene('le modèle ne dit pas ce que le site a répondu : rien n\'est retiré, et c\'est dit', async (c, s, t) => {
    await book(c, s, t);
    const r = await ask(c, 'annule tout', [web(CANCEL(s)), 'Je regarde.']);
    assert.strictEqual(count(t), 1); assert.match(r.text, /pas confirmé.*reste dans ton agenda/i);
  });
  await scene('« annule » juste après l\'ajout : jamais l\'agenda seul', async (c, s, t) => {
    await book(c, s, t);
    const r = await ask(c, 'annule', [web(CANCEL(s)), web(DONE(s)), 'Ok.']);
    assert.deepStrictEqual([r.text, count(t)], ["C'est annulé, sur Planity et dans ton agenda.", 0]);
  });
  await scene('il n\'a rien demandé : une carte, et « c\'est fait » du modèle ne retire rien', async (c, s, t) => {
    await book(c, s, t);
    const r = await ask(c, 'merci, parfait', [web(CANCEL(s)), web(DONE(s)), 'Voilà.']);
    assert.deepStrictEqual([count(t), r.actions.map((a) => a.type)], [1, ['web_cancel']]);
    assert.strictEqual((await post('/api/actions/web', { id: r.actions[0].id }, { 'X-Cortex-Chat': c })).status, 403);
  });
  await scene('un texte écrit par la page n\'annule rien', async (c, s, t) => {
    await book(c, s, t);
    const r = await ask(c, 'annule tout', [web(CANCEL(s)), web(DONE(s)), 'Voilà.'], { said: false });
    assert.deepStrictEqual([count(t), r.actions.length], [1, 1]);
  });
  await scene('« annule le dentiste » : pas le coiffeur', async (c, s, t) => {
    await book(c, s, t);
    const r = await ask(c, 'annule le dentiste', [web(CANCEL(s)), 'Voilà.']);
    assert.deepStrictEqual([count(t), r.actions.length], [1, 1]);
  });
  await scene('« de mon agenda » : jamais le site, même si le modèle le demande', async (c, s, t) => {
    await book(c, s, t); const id = await idOf(t);
    const r = await ask(c, 'enlève le rendez-vous de mon agenda', [web(CANCEL(s)), web(DONE(s)), act({ type: 'event_delete', event: id }), 'Ok.']);
    assert.doesNotMatch(r.told, /Vas-y/); assert.deepStrictEqual([count(t), r.actions.length], [0, 0]);
    assert.match(r.text, /^Supprimé : .*La réservation sur Planity tient toujours\./);
  });
  await scene('« annule le rendez-vous et enlève-le de mon calendrier » : les deux', async (c, s, t) => {
    await book(c, s, t);
    const r = await ask(c, 'annule le rendez-vous et enlève-le de mon calendrier', [web(CANCEL(s)), web(DONE(s)), 'Ok.']);
    assert.deepStrictEqual([r.text, count(t)], ["C'est annulé, sur Planity et dans ton agenda.", 0]);
  });
  await scene('« non, garde-le » pendant l\'annulation : plus de « vas-y »', async (c, s, t) => {
    await book(c, s, t);
    await ask(c, 'annule tout', [web(CANCEL(s)), 'Je regarde.']);
    const r = await ask(c, 'non finalement garde-le', [web(CANCEL(s)), 'Ok.']);
    assert.doesNotMatch(r.told, /Vas-y/); assert.strictEqual(count(t), 1);
  });
  await scene('un autre jour que le sien : une carte', async (c, s, t) => {
    await book(c, s, t);
    const r = await ask(c, `annule celui du ${new Date(+new Date(s.when) + 864e5).getDate()}`, [web(CANCEL(s)), 'Voilà.']);
    assert.deepStrictEqual([count(t), r.actions.length], [1, 1]);
  });
  await scene('des frais : une question avec le montant, puis un seul oui fait tout', async (c, s, t) => {
    await book(c, s, t);
    let r = await ask(c, 'annule tout', [web(CANCEL(s)), web(CANCEL(s, { fee: 10 })), web(DONE(s)), 'Il y a des frais.']);
    assert.deepStrictEqual([count(t), r.actions.map((a) => [a.type, a.fee])], [1, [['web_cancel', 10]]]);
    assert.doesNotMatch(r.text, /pas confirmé/);
    assert.match(A.lineOf(r.actions[0]), /^annuler « Coupe » chez .*, 10 € de frais, et retirer « Coiffeur\w » de ton agenda$/);
    r = await ask(c, 'je valide', [web(DONE(s)), 'Ok.']);
    assert.match(r.asked, /a validé l'annulation/);
    assert.deepStrictEqual([r.text, count(t), r.actions.length], ["C'est annulé, sur Planity et dans ton agenda.", 0, 0]);
  });
  await scene('deux réservations, « annule la réservation » : une question ; « annule tout » : les deux', async (c, s, t) => {
    const s2 = { ...s, site: 'Resto Exemple', what: 'Table pour 2', when: iso(2 + n, 20), url: '' };
    await book(c, s, t); await book(c, s2);
    let r = await ask(c, 'annule la réservation', [web(CANCEL(s)), 'Laquelle ?']);
    assert.deepStrictEqual([count(t), r.actions.length], [1, 1]);
    r = await ask(c, 'annule tout', [web(CANCEL(s), CANCEL(s2)), web(DONE(s), DONE(s2)), 'Ok.']);
    assert.strictEqual(count(t), 0); assert.match(r.text, /sur Planity et dans ton agenda\.\s*C'est annulé chez Resto Exemple\./); assert.strictEqual(r.actions.length, 0);
  });
  await scene('une réservation d\'avant : une carte qui dit les deux, un seul oui', async (c, s, t) => {
    await ask('cavant' + n, `ajoute ${t} le ${new Date(s.when).getDate()} à 10h`, [act({ type: 'event', title: t, start: s.when }), 'Ok.']); await idOf(t);
    let r = await ask(c, 'annule le coiffeur', [web(CANCEL(s)), 'Je valide ?']);
    assert.deepStrictEqual([count(t), r.actions.map((a) => a.event?.title)], [1, [t]]);
    r = await ask(c, 'je valide', [web(DONE(s)), 'Ok.']);
    assert.deepStrictEqual([r.text, count(t)], ["C'est annulé, sur Planity et dans ton agenda.", 0]);
  });
  await scene('l\'événement a changé entre-temps : dit ce qui est fait', async (c, s, t) => {
    await book(c, s, t); const id = await idOf(t);
    assert.strictEqual((await post('/api/calendar/event', { op: 'update', event: id, start: iso(2 + n, 15), end: iso(2 + n, 16) })).status, 200);
    const r = await ask(c, 'annule tout', [web(CANCEL(s)), web(DONE(s)), 'Ok.']);
    assert.strictEqual(count(t), 1); assert.match(r.text, /^C'est annulé sur Planity\. Pas dans ton agenda : /);
  });
  await scene('sans réservation : ce que Cortex vient d\'ajouter s\'en va ; le reste garde sa carte', async (c, s, t) => {
    await ask('cavant' + n, `ajoute ${t}bis le ${new Date(s.when).getDate()} à 14h`, [act({ type: 'event', title: t + 'bis', start: iso(2 + n, 14) }), 'Ok.']);
    await ask(c, `ajoute ${t} le ${new Date(s.when).getDate()} à 10h`, [act({ type: 'event', title: t, start: s.when }), 'Ok.']);
    const [mine, other] = [await idOf(t), await idOf(t + 'bis')];
    const r = await ask(c, "j'ai changé d'avis, annule tout", [[...act({ type: 'event_delete', event: mine }), ...act({ type: 'event_delete', event: other })], 'Ok.']);
    assert.deepStrictEqual([count(t + '\r'), count(t + 'bis'), r.actions.map((a) => a.current.title)], [0, 1, [t + 'bis']]);
    assert.match(r.text, /^Supprimé/); assert.strictEqual((await post('/api/actions/undo', { id: r.done[0].id })).status, 200); assert.strictEqual(count(t + '\r'), 1);
  });
  await scene('réservé : dans l\'agenda tout seul, une phrase, sans carte ; puis « annule tout »', async (c, s, t) => {
    await ask(c, 'réserve-moi une coupe', [web(BOOK(s)), 'Voilà.']);
    const name = `Coupe chez Salon ${n}`; const ev = { type: 'event', title: t, start: s.when };
    let r = await ask(c, 'je valide', [web(DONE(s, { outcome: 'booked' })), act(ev), 'Réservé !']);
    assert.deepStrictEqual([count(name), count(t), r.actions.length, r.done.length], [1, 0, 0, 1], r.text);
    assert.match(r.text, /^C'est réservé, et dans ton agenda\./);
    r = await ask(c, 'OK c\'est tout bon ben ajoute à mon calendrier et puis nickel', [act(ev), 'Ok.']);
    assert.deepStrictEqual([r.text, count(name), count(t), r.actions.length], ['Déjà dans ton agenda.', 1, 0, 0]);
    r = await ask(c, 'annule tout', [web(CANCEL(s)), web(DONE(s)), 'Ok.']);
    assert.deepStrictEqual([r.text, count(name)], ["C'est annulé, sur Planity et dans ton agenda.", 0]);
  });
  await scene('réservé, et l\'agenda l\'avait déjà : dit, jamais demandé', async (c, s, t) => {
    await ask('cavant' + n, `ajoute ${t} le ${new Date(s.when).getDate()} à 10h`, [act({ type: 'event', title: t, start: s.when }), 'Ok.']); await idOf(t);
    await ask(c, 'réserve-moi une coupe', [web(BOOK(s)), 'Voilà.']);
    const r = await ask(c, 'je valide', [web(DONE(s, { outcome: 'booked' })), 'Ok.']);
    assert.deepStrictEqual([r.text, count(`Coupe chez Salon ${n}`), r.actions.length], ["C'est réservé, déjà dans ton agenda.", 0, 0]);
  });
  await scene('le mail du site avant ou après : jamais deux fois le rendez-vous', async (c, s) => {
    const { findSame } = require(repo + '/lib/mail-actions'); const later = (w) => new Date(Date.parse(w) + 30 * 60e3).toISOString();
    const mail = `Rendez-vous Planity ${n}`;
    await srv.accounts.eventWrite('ic', 'create', { ev: { title: mail, start: s.when, end: later(s.when), place: '', notes: '' } });
    await ask(c, 'réserve-moi une coupe', [web(BOOK({ ...s, site: 'Planity · Studio Exemple' })), 'Voilà.']);
    await idle(); for (const [k, x] of srv.vault.items) if (x.kind === 'event' && x.event.summary === mail) srv.vault.items.delete(k); // écrit à l'instant : Cortex ne l'a pas encore relu
    let r = await ask(c, 'je valide', [web(DONE(s, { outcome: 'booked' })), 'Ok.']);
    assert.deepStrictEqual([r.text, count('Coupe chez Studio Exemple'), r.actions.length], ["C'est réservé, déjà dans ton agenda.", 0, 0]);
    const s2 = { ...s, when: iso(2 + n, 16), site: 'Planity · Institut Exemple' };
    await ask(c + 'b', 'réserve-moi un soin', [web(BOOK({ ...s2, what: 'Soin' })), 'Voilà.']);
    r = await ask(c + 'b', 'je valide', [web(DONE(s2, { outcome: 'booked' })), web(DONE(s2, { outcome: 'booked' })), 'Ok.']);
    assert.strictEqual(count('SUMMARY:Soin chez Institut Exemple'), 1, r.text); await idOf('Soin chez Institut Exemple');
    const events = [...srv.vault.items.values()].filter((i) => i.kind === 'event').map((i) => i.event);
    assert.ok(findSame({ title: 'Votre rendez-vous', place: 'Institut Exemple, 1 rue Exemple', start: s2.when, end: later(s2.when) }, events).same, 'le mail lu après');
  });
  await scene('le site refuse, ou personne n\'a validé : rien dans l\'agenda', async (c, s) => {
    await ask(c, 'réserve-moi une coupe', [web(BOOK(s)), web(DONE(s, { outcome: 'booked' })), 'Voilà.']);
    assert.strictEqual(count(`Coupe chez Salon ${n}`), 0);
    const r = await ask(c, 'je valide', [web(DONE(s, { outcome: 'failed', reason: 'créneau pris' })), web(DONE(s, { outcome: 'booked' })), 'Ok.']);
    assert.strictEqual(count(`Coupe chez Salon ${n}`), 0); assert.match(r.text, /^Pas réservé sur Planity : créneau pris\./);
  });
  await scene('« c\'est valide » vaut pour toutes les cartes dites ensemble', async (c, s, t) => {
    for (const x of ['un', 'deux']) await ask('cavant' + n, `ajoute ${t}${x} le ${new Date(s.when).getDate()} à ${x === 'un' ? 10 : 15}h`, [act({ type: 'event', title: t + x, start: iso(2 + n, x === 'un' ? 10 : 15) }), 'Ok.']);
    const ids = [await idOf(t + 'un'), await idOf(t + 'deux')];
    const V = { context: { voice: true } };
    let r = await ask(c, `supprime ${t}un et ${t}deux`, [ids.flatMap((id) => act({ type: 'event_delete', event: id })), 'Voilà.'], V);
    assert.strictEqual(r.actions.length, 2, r.text);
    r = await ask(c, 'C\'est valide', ['Ok.'], V);
    assert.deepStrictEqual([r.actions.length, count(t)], [0, 0], r.text);
  });
  await scene('une carte déjà réglée s\'en va au message suivant', async (c, s, t) => {
    await ask(c, `ajoute ${t} le ${new Date(s.when).getDate()} à 10h`, [act({ type: 'event', title: t, start: s.when }), 'Ok.']); await idOf(t); await new Promise((r) => { setTimeout(r, 600); }); // l'agenda relu par les cartes
    await ask(c, 'autre chose ?', [act({ type: 'event', title: t, start: s.when }), 'Voilà.']);
    assert.strictEqual((await ask(c, 'quel temps fait-il ?', ['Beau.'])).actions.length, 0);
  });
  await close();
  assert.deepStrictEqual(fails, []);
  console.log(`bookings: OK (${n} scènes)`);
})().catch((e) => { console.error(e.message); process.exit(1); });
