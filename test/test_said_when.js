// Jours et heures tels que la dictée les écrit (« neuf à demi », « Sam Dix-S Jean-Vier ») : lib/said-when.js, lu par
// lib/direct.js. Phrases inventées : [phrase, jour, heure] ; null = rien à lire. Une heure du soir en donne deux.
const assert = require('assert');
const [repo] = require('./env').args;
const D = require(repo + '/lib/direct');
const { tidy } = require(repo + '/lib/said-when');
const now = new Date(2027, 0, 6, 10, 0); // mercredi 6 janvier 2027

const SET = [
  ['Ajoute dentiste demain à neuf heures et demie', '2027-01-07', '09:30'],
  ['Ajoute dentiste demain à neuf à demi', '2027-01-07', '09:30'],
  ['Ajoute dentiste demain à neuf et demi', '2027-01-07', '09:30'],
  ['Ajoute dentiste demain neuf heures à demi', '2027-01-07', '09:30'],
  ['Ajoute dentiste demain à 9 à demi', '2027-01-07', '09:30'],
  ['Ajoute dentiste demain à neuf heures trente', '2027-01-07', '09:30'],
  ['Ajoute dentiste demain à dix heures quinze', '2027-01-07', '10:15'],
  ['Ajoute dentiste demain à dix heures et quart', '2027-01-07', '10:15'],
  ['Ajoute dentiste demain à dix heures moins le quart', '2027-01-07', '09:45'],
  ['Ajoute dentiste demain à dix heures moins dix', '2027-01-07', '09:50'],
  ['Ajoute dentiste demain à quatorze heures quarante-cinq', '2027-01-07', '14:45'],
  ['Ajoute dentiste demain à 14 heure 30', '2027-01-07', '14:30'],
  ['Ajoute dentiste demain à 14h30', '2027-01-07', '14:30'],
  ['Ajoute dentiste demain à 14.30', '2027-01-07', '14:30'],
  ['Ajoute dentiste demain à quatorze trente', '2027-01-07', '14:30'],
  ['Ajoute dentiste demain à dix neuf heures', '2027-01-07', '19:00'],
  ['Ajoute dentiste demain à dix-neuf heures trente', '2027-01-07', '19:30'],
  ['Ajoute dentiste demain à vingt et une heures', '2027-01-07', '21:00'],
  ['Ajoute dentiste demain à sept heures du soir', '2027-01-07', '19:00'],
  ['Ajoute dentiste demain à cette heure et demie', '2027-01-07', '07:30'],
  ['Ajoute dentiste demain à midi trente', '2027-01-07', '12:30'],
  ['Ajoute dentiste demain à midi et demi', '2027-01-07', '12:30'],
  ['Ajoute dentiste demain à midi moins le quart', '2027-01-07', '11:45'],
  ['Ajoute dentiste demain à treize eures', '2027-01-07', '13:00'],
  ['Ajoute dentiste deux mains à 9h', '2027-01-07', '09:00'],
  ['Ajoute dentiste de main à 9h', '2027-01-07', '09:00'],
  ['Ajoute dentiste après deux mains à 9h', '2027-01-08', '09:00'],
  ['Ajoute dentiste samedi 16 janvier à 9h', '2027-01-16', '09:00'],
  ['Ajoute dentiste samedi seize janvier à 9h', '2027-01-16', '09:00'],
  ['Ajoute dentiste Sam Dix-S Jean-Vier à 9h', '2027-01-16', '09:00'],
  ['Ajoute dentiste sam dix seize janvier à 9h', '2027-01-16', '09:00'],
  ['Ajoute dentiste samedi 16 Jean Vier à 9h', '2027-01-16', '09:00'],
  ['Ajoute dentiste ça me dit à 9h', '2027-01-09', '09:00'],
  ['Ajoute dentiste vendre dit à 9h', '2027-01-08', '09:00'],
  ['Ajoute dentiste lundi vingt cinq janvier à 9h', '2027-01-25', '09:00'],
  ['Ajoute dentiste lundi vingt-cinq janvier à 9h', '2027-01-25', '09:00'],
  ['Ajoute dentiste le premier février à 9h', '2027-02-01', '09:00'],
  ['Ajoute dentiste le trois mars à 9h', '2027-03-03', '09:00'],
  ['Ajoute dentiste le 2 avril à 9h', '2027-04-02', '09:00'],
  ['Ajoute dentiste mardi prochain à 9h', '2027-01-12', '09:00'],
  ['Ajoute dentiste dans deux jours à 9h', '2027-01-08', '09:00'],
  ['Ajoute dentiste lundi en huit à 9h', '2027-01-18', '09:00'],
  ['Ajoute dentiste ce soir à huit heures', '2027-01-06', '20:00'],
  ['Ajoute train mardi seize heures cinquante-deux', '2027-01-12', '16:52'],
  ['Ajoute train demain à dix-huit heures zéro cinq', '2027-01-07', '18:05'],
  ['Ajoute dentiste Samedi 16 janvier à 9,30', '2027-01-16', '09:30'],
  ['Ajoute demain à 9,30 le dentiste', '2027-01-07', '09:30'],
  ['Ajoute dentiste demain vers 14,05', '2027-01-07', '14:05'],
  ['Ajoute dentiste dès 8,15 demain', '2027-01-07', '08:15'],
  ['Ajoute dentiste demain à neuve heures', '2027-01-07', '09:00'],
  ['Ajoute dentiste demain à dix-neuf heures cinq', '2027-01-07', '19:05'],
  ['Ajoute dentiste le seize à neuf heures', '2027-01-16', '09:00'],
  ['Ajoute dentiste le trente et un janvier à 9h', '2027-01-31', '09:00'],
  ['Ajoute dentiste samedi dix-sept janvier à 9h', '2027-01-17', '09:00', 'le nombre dit, même si le jour ne va pas'],
  // pièges : rien à corriger
  ['Ajoute repas demain à cette heure', '2027-01-07', null],
  ['Ajoute réunion demain à neuf heures quinze personnes', '2027-01-07', '09:00'],
  ['Donne un coup de main à 9h', null, '09:00'],
  ['Ça me dit bien, ajoute piscine demain à 9h', '2027-01-07', '09:00'],
  ['Ajoute un achat à 14.30 euros demain', '2027-01-07', null],
  ['Ajoute café avec Sam dix minutes demain à 9h', '2027-01-07', '09:00'],
  ['Ajoute repas chez Jean Vier à 12h', null, '12:00'],
  ['Ajoute dîner avec Sam demain à 9h', '2027-01-07', '09:00'],
  ['Ajoute café avec Jean Vier demain à 9h', '2027-01-07', '09:00'],
  ['Ajoute repas pour neuf demain à midi', '2027-01-07', '12:00'],
  ['Ajoute réunion à deux demain à 15h', '2027-01-07', '15:00'],
  ['Ajoute massage deux mains demain à 15h', '2027-01-07', '15:00'],
];

const bad = [];
for (const [said, day, hour] of SET) {
  const days = [...D.days(said, now)]; const { starts } = D.hours(said);
  if ((day ? !(days.includes(day) && days.length === 1) : days.length) || (hour ? !(starts.includes(hour) && starts.length <= 2) : starts.length)) bad.push(`${said} -> ${days} ${starts} (voulu : ${day} ${hour})`);
}
assert.deepStrictEqual(bad, [], `${SET.length - bad.length} sur ${SET.length}`);

// toutes les heures et toutes les dates en lettres, avec et sans trait d'union
const UNIT = 'zéro un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf'.split(' ');
const inWords = (n) => { if (n < 20) return UNIT[n]; const t = ['vingt', 'trente', 'quarante', 'cinquante'][Math.floor(n / 10) - 2]; return n % 10 === 0 ? t : n % 10 === 1 ? `${t} et un` : `${t}-${UNIT[n % 10]}`; };
const p2 = (n) => String(n).padStart(2, '0');
const MONTHS = 'janvier février mars avril mai juin juillet août septembre octobre novembre décembre'.split(' ');
for (const bare of [false, true]) {
  const as = (t) => (bare ? t.replace(/-/g, ' ') : t);
  for (let h = 2; h < 24; h++) for (let m = 0; m < 60; m++) {
    if (m === 1) continue; // « neuf heures une » : personne ne le dit
    const t = as(`${h === 21 ? 'vingt et une' : inWords(h)} heures${m ? ` ${m < 10 ? 'zéro ' : ''}${inWords(m)}` : ''}`);
    assert.deepStrictEqual(D.hours(`Ajoute kiné demain à ${t}`).starts, [`${p2(h)}:${p2(m)}`], t);
  }
  MONTHS.forEach((month, i) => {
    for (let d = 1; d <= new Date(2027, i + 1, 0).getDate(); d++) {
      const t = as(`le ${d === 1 ? 'premier' : inWords(d)} ${month}`);
      const year = new Date(2027, i, d) < new Date(2027, 0, 6) ? 2028 : 2027;
      assert.deepStrictEqual([...D.days(`Ajoute kiné ${t} à 9h`, now)], [`${year}-${p2(i + 1)}-${p2(d)}`], t);
    }
  });
}

// phrases ordinaires : aucun jour, aucune heure n'y est inventé
for (const t of ["j'ai couru dix kilomètres", 'lis-moi le mail de Jean Vier', 'deux mains sur le volant', 'il a neuf ans et demi', 'le prix passe de 12.50 à 14.30 euros', 'des pommes à 9,30 €', 'des pommes à 9,30€', 'des pommes à 9,30 euros', 'des pommes à 9,30 le kilo', 'des pommes à 9,30 la barquette', 'un menu à 9,30 par personne',
  'de 9,30 à 10,15 euros', 'de 9,30 à 10,15 le kilo', 'le prix passe de 9,30 à 10,15', 'ma moyenne passe de 9,30 à 10,15', 'à 9,75', 'à 25,30', 'à 9,3', 'à 9,305', 'de 9,30 à 10,75', 'de neuf à dix ans', 'à dix reprises', 'à neuf cent mètres',
  'ajoute 12 euros de resto', 'ça me dit rien', 'un an et demi', 'page quinze, exercice trois', 'prends deux demis', 'un repas pour deux trois amis']) assert.deepStrictEqual([tidy(t, now), D.hours(t).starts, [...D.days(t, now)]], [t, [], []], t);

// une durée reste une durée, une plage reste une plage
const has = (t, want) => { const { starts, ends, minutes } = D.hours(t); assert.deepStrictEqual({ starts, ends, minutes }, want, t); };
has('demain à neuf heures pendant deux heures trente', { starts: ['09:00'], ends: [], minutes: 150 });
has('demain de quatorze à seize heures', { starts: ['14:00'], ends: ['16:00'], minutes: null });
has('de 9,30 à 10,15 demain', { starts: ['09:30'], ends: ['10:15'], minutes: null });
has('demain entre 9.30 et 10.15', { starts: ['09:30'], ends: ['10:15'], minutes: null });
has('demain de 9,30 à 11h', { starts: ['09:30'], ends: ['11:00'], minutes: null });
has('demain de neuf heures trente à onze heures', { starts: ['09:30'], ends: ['11:00'], minutes: null });

// « Dix-S » : seize ou dix-sept, c'est le jour dit qui décide ; sans lui, rien n'est deviné
assert.deepStrictEqual([...D.days('dimanche dix-s janvier', now)], ['2027-01-17']);
assert.deepStrictEqual([...D.days('le dix-s janvier', now)], []);

// une réponse à « À quelle heure ? »
const ask = { what: 'hour', day: '2027-01-07', choices: [] };
for (const [said, start] of [['neuf à demi', '09:30'], ['à neuf heures trente', '09:30'], ['dix heures moins dix', '09:50'], ['quatorze trente', '14:30'], ['vingt et une heures', '21:00']]) assert.deepStrictEqual(D.readAnswer(said, ask, now), { start }, said);

// rien à corriger : le texte tel quel ; long texte : vite
for (const t of ['Ajoute dentiste demain à 9h', 'Où en est le dossier Été ?', '']) assert.strictEqual(tidy(t, now), t);
const t0 = Date.now(); tidy('dix '.repeat(50000), now); tidy('à neuf '.repeat(50000), now); assert.ok(Date.now() - t0 < 2000, 'lecture bornée');

// jusqu'à la décision : écrit seulement si le modèle a compris la même heure
const turn = { said: 'Ajoute dentiste Sam Dix-S Jean-Vier à neuf à demi', before: [], also: [], follow: '' };
const cal = { account: 'a', id: 'c', calendar: 'c', label: 'Perso', type: 'caldav' };
const act = (h, m) => ({ type: 'event', title: 'Dentiste', start: new Date(2027, 0, 16, h, m).toISOString(), end: new Date(2027, 0, 16, h + 1, m).toISOString() });
const go = (a) => D.decide(a, turn, { now, saidAt: now, calendars: [cal], favorite: cal }).go;
assert.deepStrictEqual([go(act(9, 30)), go(act(9, 0))], ['direct', 'card']);
turn.said = 'Ajoute dentiste Samedi 16 janvier à 9,30';
assert.deepStrictEqual([go(act(9, 30)), go(act(9, 0))], ['direct', 'card']);

console.log(`said_when: OK (${SET.length} phrases)`);
