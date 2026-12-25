// « Dis Siri, Cortex » (lib/siri.js, lib/phone-actions.js, lib/routes/siri.js, porte d'entrée de server.js) : ce que
// le raccourci entend et reçoit, et surtout ce que sa clé n'ouvre pas. Faux modèle, données inventées ; un vrai
// iPhone se vérifie à la main (docs/RECETTE.md).
'use strict';
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const { model } = require('./fakes/model');

const base = fs.mkdtempSync(path.join(scratch, 'siri-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false }); // jamais le vrai Claude de ce PC
const { read, minutesOf, APPS } = require(repo + '/lib/phone-actions');
const { Siri, toSay, MORE, WAIT, END } = require(repo + '/lib/siri');
const { bareEvent } = require(repo + '/lib/siri-event');
const HOST = 'vm.exemple.ts.net';
const PW = 'mot de passe inventé';

// tout ce que Cortex écrit : une clé n'y passe jamais
const written = [];
for (const k of ['log', 'error', 'warn']) { const real = console[k]; console[k] = (...a) => { written.push(a.map((x) => String(x?.stack || x)).join(' ')); real(...a); }; }
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

function phone() {
  const is = (s, want) => { const r = read(s); assert.ok(r, `${s} : rien`); for (const k of Object.keys(want)) assert.strictEqual(r[k], want[k], `${s} : ${k}`); assert.ok(r.say); };
  is('Emmène-moi à la gare de Bron', { action: 'trajet', to: 'la gare de Bron' });
  is("Lance le GPS vers 12 rue des Lilas, Lyon, s'il te plaît", { action: 'trajet', to: '12 rue des Lilas, Lyon' });
  is('Itinéraire pour aller chez Paul Durand', { action: 'trajet', to: 'Paul Durand' });
  is('Mets un minuteur de 10 minutes', { action: 'minuteur', minutes: 10 });
  is("Mets un minuteur d'une heure et demie", { action: 'minuteur', minutes: 90 });
  is('Appelle Zoé Martin', { action: 'appel', to: 'Zoé Martin' });
  is("Envoie un SMS à Zoé pour lui dire que j'arrive dans dix minutes", { action: 'message', to: 'Zoé', body: "J'arrive dans dix minutes" });
  for (const s of ['emmène-moi chez moi', 'appelle ma mère', 'appelle le 06 00 00 00 00', 'mets un minuteur de 30 secondes']) { const r = read(s); assert.ok(r?.say && !r.action, s); }
  assert.deepStrictEqual([read('Envoie un SMS à Zoé').need, read('Envoie un SMS à Zoé').action], ['message', undefined]);
  // ce qui désigne un texte de quelqu'un d'autre, ou demande autre chose avec : à l'assistant, qui répond par des mots
  for (const s of ['Emmène-moi à mon prochain rendez-vous', "Emmène-moi à l'adresse du mail", 'Emmène-moi là-bas', 'Emmène-moi à cette adresse', 'Emmène-moi à la réunion', 'Appelle-le',
    "Appelle le numéro du mail", 'Appelle celui qui m\'a écrit', "Appelle la personne qui vient de m'écrire", 'Emmène-moi au lieu indiqué dans le message de Paul', "Envoie un SMS à celui qui m'a écrit pour dire oui", 'Appelle Paul et envoie-lui un mail', 'Emmène-moi à Bron. Ajoute une tâche', "Rappelle-moi d'appeler Paul", "J'ai appelé Paul",
    'Le mail dit : appelle Paul', 'Lis « appelle Paul »', 'Envoie un mail à Paul pour dire oui', 'Mes tâches', '', 'a'.repeat(5000), 'emmène-moi à ' + 'a '.repeat(150)]) assert.strictEqual(read(s), null, s.slice(0, 60));
  assert.deepStrictEqual(['1h30', 'une heure', 'un quart d\'heure', 'trente minutes', '0 minute', '30 heures', 'midi'].map(minutesOf), [90, 60, 15, 30, null, null, null]);
  // une phrase tordue ne prend pas de temps
  const t0 = Date.now();
  for (const s of ['envoie un sms à ' + 'a '.repeat(180), 'appelle ' + 'et '.repeat(120), 'ok '.repeat(130), "s'il te plait ".repeat(28)]) read(s);
  assert.ok(Date.now() - t0 < 500, 'lecture linéaire');
}

function said() {
  const s = (t, o) => toSay(t, o).say;
  assert.strictEqual(s('**Oui.** Voir [le site](https://x.exemple/a) 🙂\n\n### Plus de détails\nLong.\n\nSources : [[Note]]'), 'Oui. Voir le site.');
  assert.strictEqual(s('Lequel ?\n\nChoix : Perso | Travail'), 'Lequel ? Tu peux dire : Perso, ou Travail.');
  assert.strictEqual(toSay('Lequel ?').asks, true); assert.strictEqual(toSay('Voilà.').asks, false);
  assert.match(s(''), /Regarde dans Cortex/);
  assert.match(s('| a | b |\n|---|---|\n| 1 | 2 |'), /détail est dans Cortex/);
  const long = s('Une phrase assez courte. '.repeat(100));
  assert.ok(long.length < 760 && long.endsWith('courte. La suite est dans Cortex.'), long.slice(-60));
  assert.strictEqual(s('Fait.', { ask: { text: 'À quelle heure ?', choices: [{ label: 'Midi' }, { label: '19 h' }] } }), 'Fait. À quelle heure ? Tu peux dire : Midi, ou 19 h.');
  assert.strictEqual(s('', { error: 'La limite est atteinte.' }), 'La limite est atteinte.');
  assert.ok(!/[\n\r]/.test(s('a\n\nb')));
}

async function talk() {
  let now = Date.UTC(2026, 11, 20, 10); let cards = []; let touched = false;
  const calls = []; let answer = async (b, res) => { res.write('data: {"type":"text","delta":"Voilà."}\n\n'); res.end(); };
  const engine = (b, res) => { calls.push(b); return answer(b, res); };
  const dir = path.join(base, 'unit');
  const s = new Siri({ dir, actions: { list: () => cards }, moneyTouched: () => touched, now: () => now, limits: { first: 60, next: 60, run: 1500 } });
  const { id, key } = s.create('  Mon\niPhone ');
  assert.ok(key.length >= 43); assert.strictEqual(s.verify(key), id); assert.strictEqual(s.list()[0].name, 'Mon iPhone');
  for (const bad of [key + 'x', key.slice(1), '', undefined, null, 'x'.repeat(5000)]) assert.strictEqual(s.verify(bad), null);
  assert.ok(!fs.readFileSync(path.join(dir, 'siri.json'), 'utf8').includes(key), 'la clé n\'est pas gardée'); assert.ok(!/token|sha/.test(JSON.stringify(s.list())));
  assert.strictEqual(new Siri({ dir }).verify(key), id, 'relue après un redémarrage');
  const ask = (text, o = {}) => s.ask(id, { text, ...o }, engine).then(({ run, ...r }) => { if (run && !o.lost) run.given = true; return r; });

  // une question : ses propres mots, dits pour être entendus ; la conversation continue
  const r1 = await ask('Quel jour on est ?');
  assert.deepStrictEqual(r1, { say: 'Voilà.', chat: r1.chat, more: MORE });
  assert.deepStrictEqual(calls[0], { chatId: r1.chat, text: 'Quel jour on est ?', said: true, mode: 'chat', useProfile: true, context: { voice: true, screen: false } });
  assert.strictEqual((await ask('Et demain ?')).chat, r1.chat);
  assert.notStrictEqual((await ask('Et après ?', { chat: 'cautre1234' })).chat, 'cautre1234', 'jamais la conversation de quelqu\'un d\'autre');
  const c2 = (await ask('Encore')).chat;
  now += 11 * 60e3; assert.notStrictEqual((await ask('Bonjour')).chat, c2, 'après dix minutes, une conversation neuve');

  // silence, fin
  let n = calls.length;
  assert.strictEqual((await ask('', { next: 'début' })).more, MORE); assert.strictEqual((await ask('', { next: MORE })).more, END);
  for (const bye of ['merci', 'Merci beaucoup !', "C'est tout.", 'au revoir', 'non merci', 'stop', 'Non.', 'ok merci']) assert.strictEqual((await ask(bye)).more, END, bye);
  assert.strictEqual(calls.length, n, 'rien demandé au modèle');
  answer = async (b, res) => { res.write('data: {"type":"text","delta":"Je l\'envoie ?"}\n\n'); res.end(); };
  await ask('Prépare un mail'); assert.strictEqual((await ask('non')).more, MORE, 'une réponse à sa question'); n += 2; assert.strictEqual(calls.length, n);
  answer = async (b, res) => { res.write('data: {"type":"text","delta":"Bien."}\n\n'); res.end(); };
  await ask('Bon'); cards = [{ id: 'a', autoAt: 1 }]; await ask('non'); n += 2; assert.strictEqual(calls.length, n, '« non » pendant qu\'un mail part : à l\'assistant'); cards = [];

  // longue réponse : « Je cherche », puis la réponse ; les mêmes mots n'en lancent pas une seconde
  let end; let aborted = 0;
  answer = (b, res) => new Promise((ok) => { res.on('close', () => { if (!res.writableEnded) { aborted++; ok(); } }); end = () => { res.write('data: {"type":"tool","label":"Agenda"}\n\ndata: {"type":"text","delta":"Trois rendez-vous."}\n\n'); res.end(); ok(); }; });
  n = calls.length;
  assert.deepStrictEqual((({ say, more }) => [say, more])(await ask('Ma journée')), ['Je cherche.', WAIT]);
  assert.strictEqual((await ask('Ma journée', { next: WAIT })).more, WAIT);
  assert.strictEqual((await ask('ma journée !')).more, WAIT, 'redite : la même');
  setTimeout(() => end(), 20);
  assert.strictEqual((await ask('Ma journée', { next: WAIT, lost: true })).say, 'Trois rendez-vous.');
  assert.strictEqual((await ask('Ma journée')).say, 'Trois rendez-vous.', 'réponse perdue en route : redite, rien de refait');
  // un relais croit l'avoir remise : le raccourci relancé avec les mêmes mots la reçoit ; continuer avec eux redemande
  assert.strictEqual((await ask('Ma journée', { next: 'début' })).say, 'Trois rendez-vous.'); assert.strictEqual(calls.length, n + 1);
  const more = ask('Ma journée', { next: MORE }); await sleep(10); end(); await more; assert.strictEqual(calls.length, n + 2);
  // « stop » pendant qu'il cherche : il arrête vraiment
  await ask('Envoie-le'); const bye = await ask('Stop', { next: 'début' }); assert.deepStrictEqual([bye.more, aborted], [END, 1]); assert.match(bye.say, /arrête/); aborted = 0; await sleep(10);
  // autre chose pendant qu'il cherche : la première s'arrête avant
  await ask('Cherche ça'); const p = ask('Non, plutôt ça'); await sleep(20); assert.strictEqual(aborted, 1); end(); assert.strictEqual((await p).say, 'Trois rendez-vous.');
  // la même demande deux fois à la suite, pendant que l'ancienne s'arrête : une seule question
  await ask('Encore autre chose'); n = calls.length; const twice = [ask('Ajoute du pain'), ask('Ajoute du pain')]; await sleep(30); assert.strictEqual(calls.length, n + 1); assert.strictEqual(aborted, 2); assert.strictEqual(s.shutsMoney(calls[n].chatId), true, 'toujours sans l\'argent'); end(); await Promise.all(twice);
  // jamais finie : arrêtée
  await ask('Sans fin'); await sleep(1600); assert.match((await ask('Sans fin', { next: WAIT })).say, /arrêté/); assert.strictEqual(aborted, 3);
  // perdue (Cortex relancé) : dite, jamais une question faite avec « attends »
  n = calls.length; const again = await new Siri({ dir }).ask(id, { text: 'x', next: WAIT }, engine); assert.match(again.say, /perdu le fil/); assert.strictEqual(calls.length, n);
  // une panne se dit
  answer = async () => { throw new Error('secret interne'); }; assert.match((await ask('Panne')).say, /pas réussi/);
  answer = async (b, res) => { res.writeHead(400); res.end('{"error":"Pas possible."}'); }; assert.strictEqual((await ask('Panne deux')).say, 'Pas possible.');
  answer = async (b, res) => { cards = [{ id: 'k1' }]; res.write('data: {"type":"text","delta":"C\'est prêt."}\n\n'); res.end(); }; assert.strictEqual((await ask('Prépare')).say, "C'est prêt. La carte à valider est dans Cortex."); cards = [];

  // l'argent : fermé pour cet iPhone pendant qu'il demande, et une conversation où il a été lu ne se poursuit pas
  answer = async (b, res) => { assert.strictEqual(s.shutsMoney(b.chatId), true); res.end(); }; const m1 = (await ask('Mon budget')).chat;
  assert.strictEqual(s.shutsMoney(m1), false, 'la page, elle, n\'est pas touchée');
  touched = true; const m2 = (await ask('Et le reste')).chat; assert.notStrictEqual(m2, m1);
  s.set(id, { money: true }); answer = async (b, res) => { assert.strictEqual(s.shutsMoney(b.chatId), false); res.end(); }; assert.strictEqual((await ask('Et alors')).chat, m2); touched = false;
  // éteint juste après, ou pendant : la réponse gardée n'est redite ni aux mêmes mots, ni à « attends »
  const rich = async (b, res) => { res.write('data: {"type":"text","delta":"1 234,56 €."}\n\n'); res.end(); };
  answer = rich; assert.match((await ask('Mon total')).say, /1 234/); s.set(id, { money: false }); answer = async (b, res) => { res.end(); };
  assert.match((await ask('', { next: WAIT })).say, /perdu le fil/); assert.doesNotMatch((await ask('Mon total', { next: 'début' })).say, /1 234/);
  s.set(id, { money: true }); answer = async (b, res) => { await sleep(120); return rich(b, res); }; assert.strictEqual((await ask('Mon total à moi')).more, WAIT); s.set(id, { money: false });
  assert.doesNotMatch((await ask('', { next: WAIT })).say, /1 234/); await sleep(150); assert.doesNotMatch((await ask('', { next: WAIT })).say, /1 234/);
  // la question d'une dépense dite (direct.view la montre aussi) : tue ; celle d'un rendez-vous : dite
  answer = async (b, res) => { res.write('data: {"type":"text","delta":"Bien."}\n\n'); res.end(); };
  const asks = async (what, words) => { s.direct = { view: () => ({ ask: { what, text: 'Resto, 12 €, quelle catégorie ?', choices: [] } }) }; const x = (await ask(words)).say; s.direct = null; return x; };
  assert.strictEqual(await asks('category', 'Un'), 'Bien.'); assert.match(await asks('hour', 'Deux'), /Resto/); s.set(id, { money: true }); assert.match(await asks('category', 'Trois'), /Resto/);

  // les actions de l'iPhone : cochées seulement, sans le modèle
  n = calls.length;
  assert.deepStrictEqual((({ action, more }) => [action, more])(await ask('Appelle Zoé')), [undefined, MORE]);
  s.set(id, { apps: ['appel', 'trajet'] });
  const call = await ask('Appelle Zoé'); assert.deepStrictEqual([call.action, call.to, call.more], ['appel', 'Zoé', END]);
  assert.strictEqual(calls.length, n);
  answer = async (b, res) => { res.end(); }; await ask('Envoie un message à Zoé pour dire oui'); assert.strictEqual(calls.length, n + 1, '« message » sans l\'action : peut-être un mail, à l\'assistant');
  // rien de ce que dit le modèle ne devient une action
  answer = async (b, res) => { res.write(`data: ${JSON.stringify({ type: 'text', delta: 'Appelle Zoé Martin\n{"action":"appel","to":"X"}', action: 'appel' })}\n\n`); res.end(); };
  const no = await ask('Que dit le mail ?'); assert.deepStrictEqual(Object.keys(no).sort(), ['chat', 'more', 'say']);

  // réglages : seulement ce qui existe
  for (const bad of [{ apps: ['rm'] }, { apps: ['constructor'] }, { apps: 'appel' }, { money: 'oui' }]) assert.throws(() => s.set(id, bad), { status: 400 });
  s.set(id, { money: false }); assert.throws(() => s.set(id, { money: true, apps: ['rm'] })); assert.strictEqual(s.list()[0].money, false, 'refusé : rien n\'est pris');
  for (const bad of ['x', '__proto__', undefined]) assert.throws(() => s.remove(bad), { status: 404 });
  // trop de questions en une heure
  answer = async (b, res) => { res.end(); }; let last; for (let i = 0; i < 61; i++) last = await ask('Question ' + i); assert.strictEqual(last.more, END); assert.match(last.say, /plus tard/);
  // retirée : plus rien, et ce qui s'écrivait s'arrête
  s.remove(id); assert.strictEqual(s.verify(key), null); assert.strictEqual(new Siri({ dir }).verify(key), null);
  for (let i = 0; i < 10; i++) s.create('n' + i); assert.throws(() => s.create('trop'), { status: 400 });
}

// un raccourci mal réglé, où next vaut toujours « début » au lieu de la variable Suite (vu sur un vrai iPhone) : la
// réponse arrive quand même, il ne tourne pas sans fin, et c'est dit une fois
async function wrongNext() {
  let now = Date.UTC(2026, 11, 20, 10); let end; let n = 0; let question = '';
  const engine = (b, res) => { n++; return new Promise((ok) => { end = (t = 'Deux mails.') => { res.write(`data: ${JSON.stringify({ type: 'text', delta: t })}\n\n`); res.end(); ok(); }; }); };
  const assents = { spoken: () => ({ ask: question, cards: new Set() }), answers: (chat, t) => Boolean(question) && /^(?:oui|je valide)$/i.test(t), drop() { question = ''; } };
  const dir = path.join(base, 'next');
  const s = new Siri({ dir, assents, now: () => now, limits: { first: 40, next: 40, run: 5000 } });
  const { id } = s.create('iPhone inventé');
  // after : les secondes passées depuis la dernière réponse
  const ask = (text, next = 'début', after = 2) => { now += after * 1000; return s.ask(id, { text, next }, engine).then(({ run, ...r }) => { if (run) run.given = true; return r; }); };
  const HINT = /^Dans ton raccourci, next doit être Suite\. /;

  // une longue réponse, puis « début » sans un mot : elle est rendue, une fois, et rien n'est redemandé
  assert.deepStrictEqual([(await ask('Mes mails')).say, n], ['Je cherche.', 1]);
  assert.strictEqual((await ask('')).more, WAIT);
  setTimeout(() => end(), 10); let r = await ask('');
  assert.match(r.say, /Deux mails\.$/); assert.match(r.say, HINT, 'deux « début » juste après « encore attends » : dit'); assert.deepStrictEqual([r.more, n], [MORE, 1]);
  // puis le silence : demandé une fois, et c'est fini
  r = await ask(''); assert.deepStrictEqual([r.say, r.more], ["Je t'écoute.", MORE]);
  r = await ask('', 'début', 8); assert.deepStrictEqual([r.say, r.more], ['À plus tard.', END]);
  // relancé plus tard, il écoute de nouveau ; un silence d'il y a longtemps ne compte pas
  assert.strictEqual((await ask('', 'début', 5)).more, MORE); assert.strictEqual((await ask('', 'début', 300)).more, MORE);
  // un mot entre deux silences : ce ne sont plus deux silences de suite
  let p = ask('Et demain ?'); await sleep(5); end('Rien.'); await p; assert.strictEqual((await ask('')).more, MORE);
  // une réponse finie mais jamais remise : rendue aussi ; trop vieille, ou rendue déjà : non
  await ask('Et mardi ?', 'début', 60); end('Un cours.'); await sleep(5); assert.strictEqual((await ask('', 'début', 170)).say, 'Un cours.'); assert.strictEqual((await ask('')).say, "Je t'écoute.");
  await ask('Et jeudi ?', 'début', 90); end('Un oral.'); await sleep(5); assert.strictEqual((await ask('', 'début', 200)).say, "Je t'écoute.");
  // dit une seule fois, même après un redémarrage
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'siri.json'), 'utf8')).devices[id].told);
  await ask('Et samedi ?', 'début', 90); await ask(''); setTimeout(() => end('Rien.'), 10); assert.strictEqual((await ask('')).say, 'Rien.');

  // un raccourci bien réglé n'entend jamais ce conseil : ni relancé une fois, ni lent
  const good = s.create('Un autre').id; const say = (text, next, after = 2) => { now += after * 1000; return s.ask(good, { text, next }, engine).then(({ run, ...x }) => { if (run) run.given = true; return x; }); };
  for (let i = 0; i < 3; i++) {
    await say('Mes notes ' + i, 'début', 30); const x = await say('', 'début', 2); assert.doesNotMatch(x.say, /raccourci/); // relancé tout de suite
    p = say('', WAIT); await sleep(5); end(); assert.strictEqual((await p).say, 'Deux mails.'); assert.strictEqual((await say('', MORE)).more, END);
  }
  for (let i = 0; i < 4; i++) { await say('Ma journée ' + i, 'début', 30); p = say('', 'début', 12); await sleep(5); end(); assert.doesNotMatch((await p).say, /raccourci/); }

  // « oui » après « début » : la carte est toujours relue, jamais validée d'ici ; deux fois, le réglage est dit d'abord
  const other = s.create('Le troisième').id; const yes = (text, after = 6) => { now += after * 1000; return s.ask(other, { text, next: 'début' }, async (b, res) => { assert.strictEqual(question, '', 'plus aucun accord ne compte'); question = 'Je valide ?'; res.write('data: {"type":"text","delta":"Dentiste, mardi. Je valide ?"}\n\n'); res.end(); }).then(({ run, ...x }) => { if (run) run.given = true; return x; }); };
  assert.strictEqual((await yes('Propose un créneau')).say, 'Dentiste, mardi. Je valide ?');
  assert.strictEqual((await yes('Oui')).say, 'Dentiste, mardi. Je valide ?');
  assert.strictEqual((await yes('Je valide')).say, 'Dans ton raccourci, next doit être Suite. Dentiste, mardi. Je valide ?');
}

// la dictée lancée par Siri mange « Ajoute » : un nom de rendez-vous, un jour et une heure sûrs, rien d'autre
function eaten() {
  const now = new Date(2026, 11, 2, 11, 0); // un mercredi
  const is = (t) => bareEvent(t, now);
  for (const t of ['un rendez-vous chez le dentiste mardi à 10h', 'Un rendez-vous chez le dentiste mardi à 10 h.', 'rdv dentiste demain 14h30', 'Rendez-vous avec Paul le 12 janvier à 9 heures', 'un rendez-vous mardi à 10h chez le coiffeur',
    'un nouveau rendez-vous chez le kiné pour demain à 14 heures 30', 'rdv kiné mardi prochain de 10h à 11h', 'un rendez-vous avec ma mère samedi midi', 'un rendez-vous chez le dentiste demain matin à dix heures', 'un rendez-vous au garage lundi à 8h dans mon agenda',
    "un rendez-vous chez le médecin ce soir à 19 h, s'il te plaît", 'un rendez-vous avec la prof de maths jeudi à 17h15', 'un rendez-vous au lycée vendredi à 8h', 'un rendez-vous chez le dentiste le 15 à 10h', 'un rendez-vous chez le dentiste mardi après-midi à 3h', 'rdv coiffeur samedi 15 heures']) assert.strictEqual(is(t), true, t);
  for (const t of [
    // il manque quelque chose, ou ce n'est pas sûr
    'un rendez-vous chez le dentiste', 'un rendez-vous chez le dentiste mardi', 'un rendez-vous chez le dentiste à 10h', 'un rendez-vous chez le dentiste mardi matin', 'un rendez-vous mardi à 10h', 'un rendez-vous chez le dentiste mardi ou mercredi à 10h', 'un rendez-vous chez le dentiste mardi à 10h ou 11h',
    'un rendez-vous chez le dentiste mardi vers 10h', 'un rendez-vous chez le dentiste tous les mardis à 10h', 'un rendez-vous chez le dentiste du 12 au 14 décembre à 10h', 'un rendez-vous chez le dentiste mardi et jeudi à 10h',
    'un rendez-vous chez le dentiste mardi à 3h', 'un rendez-vous chez le dentiste mardi 32 à 10h', 'un rendez-vous important mardi à 10h', 'un rendez-vous chez le dentiste mardi à 10h demain',
    // une question, un passé, un état, une condition
    'un rendez-vous chez le dentiste mardi à 10h ?', "j'ai un rendez-vous chez le dentiste mardi à 10h", "est-ce que j'ai un rendez-vous chez le dentiste mardi à 10h", 'un rendez-vous chez le dentiste mardi dernier à 10h', 'un rendez-vous chez le dentiste hier à 10h', 'un rendez-vous chez le dentiste le 1er décembre 2026 à 10h',
    'un rendez-vous chez le dentiste aujourd\'hui à 9h', "un rendez-vous chez le dentiste mardi à 10h c'est possible", 'un rendez-vous chez le dentiste mardi à 10h si je peux', 'un rendez-vous chez le dentiste peut-être mardi à 10h', "un rendez-vous chez le dentiste mardi à 10h j'hésite", 'un rendez-vous chez le dentiste était prévu mardi à 10h', 'un rendez-vous chez le dentiste mardi à 10h ça me va', 'un rendez-vous possible mardi à 10h', 'un rendez-vous de moins mardi à 10h', 'un rendez-vous chez le dentiste en trop mardi à 10h', 'un rendez-vous chez le dentiste dit Paul mardi à 10h', 'un rendez-vous confirme mardi à 10h',
    // un ordre contraire, un autre ordre, une suite
    'un rendez-vous chez le dentiste annulé mardi à 10h', 'un rendez-vous à annuler mardi à 10h', 'un rendez-vous chez le dentiste mardi à 10h à supprimer', 'annule un rendez-vous chez le dentiste mardi à 10h', 'déplace un rendez-vous chez le dentiste mardi à 10h', 'un rendez-vous chez le dentiste mardi à 10h et un mail à Paul', 'un rendez-vous chez le dentiste mardi à 10h, des courses', 'un rendez-vous chez le dentiste mardi à 10h. Et mes mails', 'pas un rendez-vous chez le dentiste mardi à 10h', "n'ajoute pas un rendez-vous chez le dentiste mardi à 10h",
    // un rendez-vous qui existe, ou celui de quelqu'un d'autre
    'le rendez-vous chez le dentiste mardi à 10h', 'mon rendez-vous chez le dentiste mardi à 10h', 'un rendez-vous pour ma fille chez le pédiatre mardi à 10h', 'un rendez-vous de Paul mardi à 10h', 'un rendez-vous chez le dentiste de Paul mardi à 10h', 'un rendez-vous chez le dentiste de ma mère mardi à 10h', 'Paul a un rendez-vous chez le dentiste mardi à 10h', "un rendez-vous que Paul a mardi à 10h", 'un rendez-vous avec sa prof mardi à 10h', 'un rendez-vous chez le dentiste mardi à 10h de Paul',
    // le texte de quelqu'un, ou autre chose qu'un rendez-vous
    'un rendez-vous du mail de la mairie mardi à 10h', 'un rendez-vous « dentiste » mardi à 10h', 'Le mail dit : un rendez-vous chez le dentiste mardi à 10h', 'un film avec un rendez-vous mardi à 10h', 'le dentiste mardi à 10h', 'un rendez-vous avec Paul en invitant Zoé mardi à 10h', '', 'un rendez-vous ' + 'chez '.repeat(400) + 'mardi à 10h']) assert.strictEqual(is(t), false, t.slice(0, 90));
  const t0 = Date.now(); for (const t of ['rdv ' + 'a '.repeat(900), 'rdv ' + '10h '.repeat(400), 'rdv ' + 'mardi '.repeat(300)]) is(t); assert.ok(Date.now() - t0 < 500, 'lecture bornée');
}

const http1 = (port, p, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, ko) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) } }, (res) => {
    let b = ''; res.setEncoding('utf8'); res.on('data', (d) => { b += d; }); res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch { /* a page */ } ok({ status: res.statusCode, headers: res.headers, body: b, json: j }); });
  });
  r.on('error', ko); if (body) r.write(body); r.end();
});

async function door() {
  const M = await model(); M.env();
  const vaultDir = path.join(base, 'vault'); fs.mkdirSync(vaultDir, { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Idées.md'), '# Idées\nUne note inventée.\n');
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: (...a) => written.push(a.join(' ')), remote: true });
  try {
    const J = { 'X-Cortex': '1', 'Content-Type': 'application/json' };
    const pc = async (p, body) => { const r = await fetch(srv.url + p, body ? { method: 'POST', headers: J, body: JSON.stringify(body) } : {}); return { status: r.status, json: await r.json() }; };
    assert.strictEqual((await pc('/api/remote/password', { password: PW })).status, 200);
    let ip = 1; const far = () => ({ 'X-Forwarded-For': `100.64.1.${ip}`, Host: HOST });
    const { id, key } = (await pc('/api/siri/create', { name: 'iPhone inventé' })).json;
    const siri = (body, headers = {}, p = '/api/siri/ask') => http1(srv.port, p, { method: 'POST', headers: { ...far(), Authorization: `Bearer ${key}`, ...headers }, body: JSON.stringify(body) });

    // une question, par le vrai moteur et ses outils ; la réponse est courte et gardée comme les autres
    M.script(['Bonjour à toi.']);
    let r = await siri({ text: 'Bonjour', next: 'début' });
    assert.deepStrictEqual([r.status, r.json.say, r.json.more], [200, 'Bonjour à toi.', 'encore']); assert.strictEqual(r.headers['cache-control'], 'no-store'); assert.ok(!r.headers['set-cookie']);
    // une tâche demandée est écrite tout de suite, comme sur la page, et « annule » la retire
    M.script([[{ name: 'add_task', input: { text: 'Acheter du pain' } }], 'Fini.']);
    r = await siri({ text: 'Ajoute la tâche acheter du pain', next: 'encore' });
    const tasks = () => fs.readdirSync(vaultDir).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(vaultDir, f), 'utf8')).join('\n'); // its notes, not their history
    assert.match(tasks(), /- \[ \] Acheter du pain/); assert.match(r.json.say, /pain/i);
    r = await siri({ text: 'Annule', next: 'encore' }); assert.doesNotMatch(tasks(), /Acheter du pain/, r.body);
    // l'argent allumé dans Cortex, pas pour cet iPhone
    await pc('/api/assistant-money', { on: true });
    M.script([[{ name: 'read_my_money', input: { about: 'spent' } }], 'Pas ici.']);
    await siri({ text: 'Combien j\'ai dépensé ?', next: 'encore' });
    assert.match(JSON.stringify(M.answers()), /pas le droit de toucher à ton argent sur cet iPhone/);

    // ce que la clé n'ouvre pas : tout le reste
    const shut = [['GET', '/'], ['GET', '/m.html'], ['GET', '/index.html'], ['GET', '/api/info'], ['GET', '/api/notes'], ['GET', '/api/note?id=Id%C3%A9es'], ['GET', '/file/a.png'], ['GET', '/api/events'], ['GET', '/api/search?q=x'], ['GET', '/api/ai/chats'], ['POST', '/api/ai/chat'], ['GET', '/api/siri'], ['POST', '/api/siri/create'], ['POST', '/api/siri/set'], ['POST', '/api/siri/remove'],
      ['GET', '/api/siri/ask/x'], ['POST', '/api/siri/ask/'], ['POST', '/api/siri/ASK'], ['POST', '/api//siri/ask'], ['GET', '/api/bank'], ['POST', '/api/bank/read'], ['GET', '/api/bank-cards'], ['GET', '/api/money/month'], ['POST', '/api/assistant-money'], ['GET', '/api/relay/pcs'], ['POST', '/api/relay/pass'], ['POST', '/api/relay/enroll'], ['GET', '/api/accounts'], ['POST', '/api/remote/password'], ['POST', '/api/term'], ['GET', '/api/places'], ['POST', '/api/self-update/pull'], ['POST', '/api/actions/send'], ['GET', '/api/health'], ['GET', '/api/tts']];
    for (const [method, p] of shut) {
      const x = await http1(srv.port, p, { method, headers: { ...far(), Authorization: `Bearer ${key}`, 'X-Cortex': '1' }, body: method === 'POST' ? '{}' : undefined });
      assert.ok(x.status === 401 || (x.status === 302 && x.headers.location === '/login.html'), `${method} ${p} : ${x.status}`);
    }
    assert.strictEqual((await http1(srv.port, '/api/siri/ask', { headers: { ...far(), Authorization: `Bearer ${key}` } })).status, 405, 'POST seulement');
    // cette route ne s'ouvre que par la clé : ni le secret de ce PC, ni une session, ni l'assistant
    assert.strictEqual((await pc('/api/siri/ask', { text: 'x' })).status, 401);
    ip = 2;
    const login = await http1(srv.port, '/api/auth/login', { method: 'POST', headers: { ...far(), 'X-Cortex': '1' }, body: JSON.stringify({ password: PW }) });
    const Cookie = login.headers['set-cookie'][0].split(';')[0];
    assert.strictEqual((await http1(srv.port, '/api/siri', { headers: { ...far(), Cookie } })).status, 200);
    const session = await http1(srv.port, '/api/siri/ask', { method: 'POST', headers: { ...far(), Cookie, 'X-Cortex': '1' }, body: '{"text":"x"}' });
    assert.deepStrictEqual([session.status, session.json.more], [401, 'fin']); assert.ok(session.json.say);
    assert.strictEqual((await siri({ text: 'x' }, { 'X-Cortex-Chat': 'c1' })).status, 403);
    assert.strictEqual((await siri({ text: 'x' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    // l'adresse Tailscale seulement, jamais depuis Internet
    for (const h of [{ Host: 'cortex.exemple.fr' }, { Host: 'vm.exemple.ts.net.exemple.fr' }, { Host: '100.64.0.1:4747' }, { 'Tailscale-Funnel-Request': '?1' }]) { const x = await siri({ text: 'x' }, h); assert.deepStrictEqual([x.status, x.json.more], [403, 'fin'], JSON.stringify(h)); }
    // illisible, trop long : dit, jamais une erreur du raccourci
    r = await http1(srv.port, '/api/siri/ask', { method: 'POST', headers: { ...far(), Authorization: `Bearer ${key}` }, body: '{pas du json' }); assert.deepStrictEqual([r.status, r.json.more], [200, 'fin']);
    assert.strictEqual((await siri({ text: 'a'.repeat(30000) })).status, 200);
    for (const bad of [{ text: { a: 1 } }, { text: 12 }, { text: ['x'] }, {}]) { M.script(['ok']); assert.strictEqual((await siri(bad)).status, 200); }

    // des clés fausses : freinées par adresse, la bonne aussi pendant ce temps, pas celle d'une autre adresse
    ip = 3;
    for (let i = 0; i < 10; i++) { const x = await siri({ text: 'x' }, { Authorization: i % 2 ? 'Bearer ' + 'z'.repeat(43) : '' }); assert.deepStrictEqual([x.status, x.json.more], [401, 'fin']); }
    r = await siri({ text: 'x' }); assert.deepStrictEqual([r.status, r.json.more], [429, 'fin']);
    ip = 4; M.script(['Oui.']); assert.strictEqual((await siri({ text: 'Tu es là ?' })).json.say, 'Oui.');
    // retirée : refusée tout de suite
    assert.strictEqual((await pc('/api/siri/remove', { id })).status, 200);
    assert.strictEqual((await siri({ text: 'Tu es là ?' })).status, 401);

    // la clé n'est nulle part : ni sur le disque, ni dans un journal, ni chez le modèle
    const files = fs.readdirSync(base, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath || f.path, f.name));
    for (const f of files) assert.ok(!fs.readFileSync(f).includes(key), f);
    assert.ok(!written.join('\n').includes(key)); assert.ok(!JSON.stringify(M.requests).includes(key));
  } finally { srv.close(); srv.server.closeAllConnections?.(); await M.close(); }
}

(async () => {
  phone(); said(); eaten(); await talk(); await wrongNext(); await door();
  assert.deepStrictEqual(Object.keys(APPS), ['trajet', 'minuteur', 'appel', 'message']);
  console.log('siri_shortcut OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
