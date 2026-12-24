// The fixed set of questions of the search: an invented brain (nobody real: names, places and amounts are made up) and
// 48 questions as a person says them, some with a word misheard by a dictation. Used by scripts/search-bench.js (which
// source comes first, how many calls it takes, how long) and by test/test_ask_search.js.
// `held`: written with the others, never looked at while the search was tuned.
'use strict';
const fs = require('fs');
const path = require('path');

const NOW = [2026, 11, 16, 10, 0]; // a Wednesday: « la semaine dernière », « avant Noël » always mean the same days
const now = () => new Date(...NOW);
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// ---------- the notes that matter: [id, date, text] ----------
const NOTES = [
  ['Vie/Le Guellec', '2026-09-10', '# Le Guellec\n\nSalon au 8 rue des Tanneurs. Coupe homme : 23 €, avec Nolwenn. Fermé le lundi, ouvert jusqu\'à 19 h.\n'],
  ['Vie/Dentiste', '2026-06-02', '# Dentiste\n\nDocteur Vauquelain, 3 place du Marché, 04 00 00 00 11. Contrôle une fois par an, le prochain en juin.\n'],
  ['Vie/Voiture', '2026-10-05', '# Voiture\n\nRévision faite au garage Morvan : plaquettes de frein changées, 312 €. Prochaine révision à 90 000 km.\nPneus neige dans le box.\n'],
  ['Vie/Logement', '2026-03-12', '# Logement\n\nRésidence Les Glycines, bâtiment C. Loyer : 540 € charges comprises. Propriétaire : M. Ostrowski.\nLe code du portail est changé chaque automne.\n'],
  ['Vie/Recettes/Gâteau au yaourt', '2026-02-01', '# Gâteau au yaourt\n\nUn pot de yaourt, deux de sucre, trois de farine, un demi d\'huile, trois œufs, un sachet de levure.\nCuire 35 minutes à 180 °C.\n'],
  ['Vie/Sommeil', '2026-05-20', '# Mieux dormir\n\nPas d\'écran après 22 h, chambre à 18 degrés, se lever à heure fixe. La tisane ne change rien.\n'],
  ['Cours/Maths/Suites', '2026-11-20', '# Suites numériques\n\nUne suite arithmétique ajoute toujours la même raison r : u(n) = u(0) + n × r.\nUne suite géométrique multiplie par q : u(n) = u(0) × q^n.\n'],
  ['Cours/SVT/Méiose', '2026-11-25', '# Méiose\n\nDeux divisions successives donnent quatre cellules à n chromosomes. Le brassage interchromosomique a lieu en anaphase 1.\n'],
  ['Cours/Histoire/Guerre froide', '2026-10-15', '# Guerre froide\n\nDe 1947 à 1991. Doctrine Truman, blocus de Berlin, crise de Cuba en 1962, chute du mur en 1989.\n'],
  ['Projets/Site du club', '2026-10-28', '---\ntype: projet\n---\n# Site du club\n\nHébergeur retenu : Nuageo, 4 € par mois. Le nom de domaine expire le 14 mars 2027.\nIl reste à faire la page des horaires.\n'],
  ['Projets/Jardin partagé', '2026-04-18', '# Jardin partagé\n\nParcelle 12. Tomates et courgettes au fond, menthe en pot. L\'eau est coupée de novembre à mars.\n'],
  ['Projets/Podcast', '2026-08-30', '# Podcast\n\nMicro Vosk M2 emprunté à Tanguy Pasquereau. Premier épisode : les phares bretons.\n'],
  ['Idées/Cadeaux', '2026-11-30', '# Idées de cadeaux\n\n- Maman : un carnet relié\n- Papa : une lampe frontale\n- Inès Maréchaux : un livre de cuisine coréenne\n'],
  ['Santé/Allergies', '2026-01-22', '# Allergies\n\nPollen de bouleau en avril. Traitement : un comprimé de Cétalor le matin.\n'],
  ['Santé/Genou', '2026-09-28', '# Genou\n\nTendinite. Le kiné, M. Abgrall, fait trois séances par semaine. Pas de course à pied avant décembre.\n'],
  ['Voyages/Lisbonne', '2026-07-08', '# Lisbonne\n\nVol le 12 juillet, auberge du Hérisson Bleu, 31 € la nuit. Prendre le tram 28 tôt le matin.\n'],
  ['Journal/2026-12-08', '2026-12-08', '# 2026-12-08\n\n## Notes rapides\n\n- 18:10 Parlé avec Paul du concert : il prend les billets, je lui rends 27 €\n- 21:30 Idée : refaire la page des horaires\n'],
  ['Journal/2026-12-10', '2026-12-10', '# 2026-12-10\n\n## Notes rapides\n\n- 12:40 La chaudière fait un bruit de claquement, rappeler le plombier\n'],
  ['Devoirs', '2026-12-14', '# Devoirs\n\n## Maths\n\n- [ ] Exercices 7 et 9 p. 112 📅 2026-12-17\n\n## SVT\n\n- [ ] Contrôle sur la méiose 📅 2027-01-12\n\n## Histoire-Géo\n\n- [ ] DS guerre froide 📅 2027-01-20\n'],
  ['Tâches', '2026-12-14', '# Tâches\n\n- [ ] Rappeler le plombier pour la chaudière 📅 2026-12-18\n- [ ] Renouveler la carte de bus\n'],
];

// ---------- the mails that matter: [when, name, address, subject, text] ----------
const MAILS = [
  ['2026-01-06 08:12', 'Assurances Belmont', 'contrats@belmont.example', 'Votre avis d\'échéance', 'Bonjour,\n\nVotre avis d\'échéance habitation pour l\'année 2026 est disponible. Montant : 128,40 €, prélevé le 20 janvier.\n\nAssurances Belmont'],
  ['2026-07-04 08:10', 'Assurances Belmont', 'contrats@belmont.example', 'Votre avis d\'échéance', 'Bonjour,\n\nVotre avis d\'échéance scooter pour le second semestre est disponible. Montant : 96,10 €, prélevé le 20 juillet.\n\nAssurances Belmont'],
  ['2026-10-02 08:10', 'Assurances Belmont', 'contrats@belmont.example', 'Changement de tarif', 'Bonjour,\n\nÀ votre prochaine échéance, le tarif habitation augmente de 3 %.\n\nAssurances Belmont'],
  ['2026-12-11 19:20', 'Paul Kerbiriou', 'paul.kerbiriou@exemple.example', 'Gîte de février', 'Salut,\n\nJ\'ai eu le propriétaire du gîte. Il garde les dates du 13 au 20 février si on verse 150 € d\'arrhes avant le 5 janvier. Il y a quatre chambres et un poêle.\n\nPaul'],
  ['2026-11-18 21:05', 'Paul Kerbiriou', 'paul.kerbiriou@exemple.example', 'Re: guitare', 'Je te laisse la guitare jusqu\'à mars, change juste la corde de mi.\n\nPaul'],
  ['2026-12-14 17:32', 'Mme Leshaies', 'c.leshaies@lycee.example', 'Dossier d\'orientation', 'Bonjour,\n\nIl me manque la fiche de vœux signée. Apportez-la avant vendredi 18 décembre, salle 112.\n\nC. Leshaies'],
  ['2026-12-15 09:01', 'Banque postale du Lac', 'conseiller@lac.example', 'Document à signer', 'Bonjour,\n\nVotre conseiller vous demande de signer la mise à jour de votre dossier avant le 31 décembre.\n'],
  ['2026-12-14 07:45', 'Lycée Belledune', 'vie-scolaire@lycee.example', 'Réunion parents-professeurs', 'La réunion aura lieu le jeudi 7 janvier à 17 h 30, au réfectoire. Les rendez-vous se prennent en ligne avant le 5.\n'],
  ['2026-12-13 10:00', 'Mode & Cie', 'news@modecie.example', 'Dernières heures : -50 % sur tout', 'Profite de la vente privée. Offre valable jusqu\'à dimanche. Se désabonner.\n'],
  ['2026-12-12 10:00', 'Voyages Pas Chers', 'newsletter@vpc.example', 'Tes vacances d\'hiver dès 99 €', 'Nos offres de la semaine. Se désabonner.\n'],
  ['2026-10-05 12:15', 'Garage Morvan', 'atelier@morvan.example', 'Votre facture', 'Bonjour,\n\nFacture de la révision : 312,00 €, réglée par carte. Merci de votre confiance.\n'],
  ['2026-09-12 16:40', 'Salon Le Guellec', 'rdv@leguellec.example', 'Votre rendez-vous', 'Votre rendez-vous du 19 septembre à 15 h avec Nolwenn est confirmé.\n'],
  ['2026-12-09 14:22', 'Tanguy Pasquereau', 'tanguy.p@exemple.example', 'Micro', 'Coucou, tu peux me rapporter le micro samedi ? J\'en ai besoin pour un tournage à Brest.\n\nTanguy'],
  ['2026-11-03 11:00', 'Agence Horizon', 'location@horizon.example', 'Quittance de loyer', 'Votre quittance de loyer de novembre est jointe. Montant acquitté : 540 €.\n'],
  ['2026-12-07 18:00', 'Club Vertical Ouest', 'club@vertical.example', 'Sortie du 20 décembre', 'La sortie en falaise est annulée à cause de la météo. Elle est reportée au 10 janvier, départ à 8 h.\n'],
  ['2026-03-15 09:30', 'Opérateur Filéo', 'service@fileo.example', 'Résiliation prise en compte', 'Votre box sera coupée le 31 mars. Rendez le matériel en point relais avant le 15 avril.\n'],
  ['2026-12-02 08:00', 'Colis Express', 'suivi@colis.example', 'Votre colis est arrivé', 'Votre colis vous attend à la boulangerie Chazelles jusqu\'au 16 décembre. Code de retrait : 7714.\n'],
  ['2025-12-22 08:00', 'Mairie de Port-Lannec', 'etat-civil@portlannec.example', 'Votre carte d\'identité', 'Votre carte est prête. Elle vous attend à l\'accueil, du lundi au vendredi.\n'],
];

// ---------- the agenda: [start, minutes, title, place] ----------
const EVENTS = [
  ['2026-12-17 17:30', 45, 'Kiné', 'Cabinet Abgrall'],
  ['2026-12-19 15:00', 45, 'Coiffeur', 'Salon Le Guellec'],
  ['2026-12-22 09:15', 30, 'Vétérinaire : Pistache', 'Clinique des Dunes'],
  ['2027-01-09 20:30', 150, 'Concert avec Paul', 'Salle Amplitude'],
  ['2026-12-05 14:00', 120, 'Anniversaire d\'Inès Maréchaux', 'Bowling Strike'],
  ['2026-06-11 11:00', 30, 'Dentiste', 'Docteur Vauquelain'],
  ['2027-06-10 11:00', 30, 'Dentiste', 'Docteur Vauquelain'],
];

// ---------- what surrounds them: a brain where the same words come back, always the same one ----------
function random(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }
const THEMES = ['réunion', 'budget', 'vacances', 'cours', 'exposé', 'musique', 'vélo', 'photo', 'cuisine', 'travaux', 'lecture', 'randonnée', 'football', 'informatique', 'dessin', 'jardin', 'train', 'cinéma', 'santé', 'assurance'];
const LINES = ['Penser à relire la page avant la prochaine fois.', 'Il faut comparer les prix et choisir le moins cher.', 'Le rendez-vous est déplacé d\'une semaine.', 'On garde la première version, plus simple.', 'Le contrôle de la semaine prochaine porte sur ce chapitre.', 'Demander à la mairie les horaires d\'ouverture.', 'Payer en deux fois si c\'est possible.', 'La salle est ouverte de 9 h à 18 h.', 'Garder la facture pour la garantie.', 'Faire une copie avant de modifier.', 'Appeler le matin, la ligne est libre.', 'Le code change tous les mois.', 'Tout est rangé dans la boîte bleue.', 'Prendre un manteau, il fait froid en montagne.', 'Le trajet dure une heure et demie.', 'La réponse arrive par courrier sous dix jours.'];
const SENDERS = [['Boutique Lumen', 'news@lumen.example'], ['Réseau Pro', 'notif@reseaupro.example'], ['Ciné Étoile', 'programme@cinetoile.example'], ['Mutuelle Alba', 'info@alba.example'], ['Sofia Lindqvist', 'sofia@exemple.example'], ['Hugo Delmotte', 'hugo.d@exemple.example'], ['Bibliothèque', 'biblio@ville.example'], ['Transports Riva', 'info@riva.example']];
const SUBJECTS = ['Nouvelles de la semaine', 'Votre facture', 'Votre rendez-vous', 'Offre spéciale', 'Confirmation de commande', 'Programme du mois', 'Rappel', 'Question', 'Document disponible', 'Mise à jour de vos informations'];

/** `size`: how many notes, mails and events surround the ones that matter */
function brain({ notes = 160, mails = 420, events = 160 } = {}) {
  const r = random(7);
  const one = (l) => l[Math.floor(r() * l.length)];
  const some = (n) => Array.from({ length: n }, () => one(LINES)).join(' ');
  const base = now();
  const ago = (n) => new Date(base.getFullYear(), base.getMonth(), base.getDate() - n, 8 + Math.floor(r() * 11), Math.floor(r() * 60));
  const out = { notes: [], mails: [], events: [] };
  for (const [id, day, text] of NOTES) out.notes.push({ id, date: new Date(day + 'T10:00:00'), text });
  for (let i = 0; i < notes; i++) { const t = one(THEMES); out.notes.push({ id: `Divers/${t[0].toUpperCase() + t.slice(1)} ${i + 1}`, date: ago(Math.floor(r() * 500)), text: `# ${t[0].toUpperCase() + t.slice(1)} ${i + 1}\n\n${some(2)}\n\nÀ propos de ${one(THEMES)} : ${some(3)}\n` }); }
  const at = (s) => new Date(s.replace(' ', 'T') + ':00');
  const mail = (uid, date, name, address, subject, text) => ({ uid, date: date.toISOString(), from: { name, address }, to: [{ address: 'moi@exemple.example' }], subject, labels: ['Boîte de réception'], text });
  MAILS.forEach((m, i) => out.mails.push(mail(i + 1, at(m[0]), ...m.slice(1))));
  for (let i = 0; i < mails; i++) out.mails.push(mail(1000 + i, ago(Math.floor(r() * 400)), ...one(SENDERS), `${one(SUBJECTS)}${r() < 0.5 ? ' : ' + one(THEMES) : ''}`, `Bonjour,\n\n${some(4)}\n\nBonne journée`));
  const event = (uid, start, min, summary, location) => ({ uid, start: start.toISOString(), end: new Date(+start + min * 6e4).toISOString(), summary, location, calendar: 'Perso' });
  EVENTS.forEach((e, i) => out.events.push(event('e' + i, at(e[0]), ...e.slice(1))));
  for (let i = 0; i < events; i++) out.events.push(event('f' + i, ago(Math.floor(r() * 400) - 60), 60, `${one(['Cours', 'Réunion', 'Sport', 'Révisions'])} : ${one(THEMES)}`, one(['Salle 12', 'Gymnase', 'Maison', ''])));
  return out;
}

/**
 * The shape of a real mailbox (measured on one, nothing taken from it): thousands of newsletters and notices, lines of 300
 * to 6 000 characters, web addresses with tokens, files written in letters, words and names by the ten thousand.
 */
function mailbox(count = 14000) {
  const r = random(11);
  const SYL = ['mar', 'tin', 'ro', 'che', 'val', 'du', 'pon', 'ga', 'lec', 'mor', 'ke', 'ri', 'lan', 'bre', 'so', 'vi', 'ta', 'no', 'fer', 'cha', 'ble', 'son', 'gou', 'net'];
  const pick = (l) => l[Math.floor(r() * l.length)];
  const word = () => Array.from({ length: 2 + Math.floor(r() * 3) }, () => pick(SYL)).join('');
  const cap = (w) => w[0].toUpperCase() + w.slice(1);
  const plain = [...new Set(LINES.join(' ').match(/\p{L}{2,}/gu))];
  const rare = Array.from({ length: 60000 }, word);
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const token = (n) => Array.from({ length: n }, () => LETTERS[Math.floor(r() * 64)]).join('');
  const who = Array.from({ length: 900 }, () => ({ name: `${cap(word())} ${cap(word())}`, address: `${word()}@${word()}.example` }));
  const piece = () => {
    const x = r();
    if (x < 0.02) return `https://${word()}.example/${token(8)}?u=${token(24 + Math.floor(r() * 90))}&d=${token(16)}`;
    if (x < 0.022) return token(200);
    if (x < 0.03) return `${Math.floor(r() * 900)},${10 + Math.floor(r() * 89)} €`;
    if (x < 0.06) return cap(rare[Math.floor(r() * r() * rare.length)]);
    return x < 0.3 ? rare[Math.floor(r() * r() * r() * rare.length)] : pick(plain);
  };
  const base = now();
  return Array.from({ length: count }, (_, i) => {
    let text = '';
    for (let k = 1 + Math.floor(r() * 3); k--;) {
      const long = 300 + Math.floor(r() * r() * 5700);
      let line = '';
      while (line.length < long) line += piece() + ' ';
      text += line + '\n';
    }
    return { uid: 100000 + i, date: new Date(+base - r() * 900 * 864e5).toISOString(), from: pick(who), to: [{ address: 'moi@exemple.example' }], subject: `${pick(SUBJECTS)} : ${pick(plain)} ${r() < 0.3 ? cap(pick(rare)) : ''}`, labels: ['Boîte de réception'], text };
  });
}

/** Writes it: the notes folder, and the caches of the mails and the agenda in the local data. */
function fill({ vaultDir, dataDir, size }) {
  const b = brain(size);
  for (const n of b.notes) {
    const f = path.join(vaultDir, n.id + '.md');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, n.text);
    fs.utimesSync(f, n.date, n.date);
  }
  const dir = dataDir(vaultDir);
  for (const d of ['mail', 'calendar']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const plain = (s) => 'plain:' + Buffer.from(s).toString('base64');
  // no server ever answers there: the caches below are all Cortex has
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([
    { id: 'g1', type: 'gmail', label: 'Gmail', user: 'moi@exemple.example', secret: plain('x') },
    { id: 'c1', type: 'caldav', label: 'iCloud', user: 'moi@exemple.example', server: 'http://127.0.0.1:9/', secret: plain('x'), calendars: [{ name: 'Perso', url: 'http://127.0.0.1:9/perso/', writable: true }] },
  ]));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ holidays: 'none', reminders: { on: false } }));
  fs.writeFileSync(path.join(dir, 'mail', 'g1.jsonl'), b.mails.map((r) => JSON.stringify(r)).join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'mail', 'g1.state.json'), JSON.stringify({ box: 'INBOX', uidValidity: '1', complete: 1, attDone: true }));
  fs.writeFileSync(path.join(dir, 'calendar', 'c1.json'), JSON.stringify({ synced: +now(), events: b.events }));
  return b;
}

// ---------- the questions ----------
// said: his words, as the dictation wrote them. tries: what an assistant looks for, in order (the words of the question,
// then fewer, then others): the first is what it asks at once. src: the source that answers. facts: what its answer needs.
// tool: a tool made for that question, called first. none: nothing in this brain answers it.
const q = (id, kind, said, tries, src, facts, more = {}) => ({ id, kind, said, tries, src, facts, ...more });
const questions = [
  // a word misheard
  q('salon-son', 'dictée', 'c\'est combien une coupe chez le gai lec', ['coupe gai lec', 'gai lec', 'coiffeur prix'], /Vie\/Le Guellec/, [/23 €/]),
  q('prof-son', 'dictée', 'qu\'est-ce qu\'elle veut madame les haies', ['madame les haies', 'les haies', 'haies'], /Dossier d'orientation/, [/fiche de vœux/, /18 décembre/]),
  q('dentiste-son', 'dictée', 'c\'est quoi l\'adresse du docteur vos clins', ['adresse docteur vos clins', 'docteur vos clins', 'docteur adresse'], /Vie\/Dentiste/, [/place du Marché/]),
  q('garage-son', 'dictée', 'combien ça a coûté la révision au garage mort vent', ['révision garage mort vent', 'garage mort vent', 'garage révision'], /Vie\/Voiture|Votre facture · 11$/, [/312/]),
  q('boulangerie-son', 'dictée', 'c\'est quoi le code pour le colis à la boulangerie chat zèle', ['code colis boulangerie chat zèle', 'boulangerie chat zèle', 'code colis'], /colis est arrivé/, [/7714/]),
  q('tanguy-son', 'dictée', 'il veut quoi tanguy pascrot', ['tanguy pascrot', 'pascrot', 'tanguy'], /Micro · 13$/, [/samedi/]),
  q('ines-son', 'dictée', 'j\'avais noté quoi comme cadeau pour inès maréchal', ['cadeau inès maréchal', 'inès maréchal', 'cadeau'], /Idées\/Cadeaux/, [/coréenne/]),
  q('kine-son', 'dictée', 'le kiné monsieur abe gral il fait combien de séances', ['kiné abe gral séances', 'kiné abe gral', 'kiné séances'], /Santé\/Genou/, [/trois séances/]),
  q('glycines-son', 'dictée', 'c\'est quoi le bâtiment de la résidence les glissines', ['bâtiment résidence glissines', 'résidence glissines', 'résidence'], /Vie\/Logement/, [/bâtiment C/], { held: true }),
  q('medoc-son', 'dictée', 'je prends quoi déjà contre le pollen le cet à l\'or', ['pollen cet à l\'or', 'cet à l\'or', 'pollen'], /Santé\/Allergies/, [/Cétalor/], { held: true }),
  q('assurance-son', 'dictée', 'il est de combien l\'avis d\'échéance de bel mon pour le scooter', ['avis échéance bel mon scooter', 'bel mon scooter', 'avis échéance scooter'], /avis d'échéance · 2$/, [/96,10/], { held: true }),
  // how much
  q('prix-coupe', 'prix', 'combien je paie ma coupe de cheveux', ['prix coupe de cheveux', 'coupe cheveux', 'coiffeur'], /Vie\/Le Guellec/, [/23 €/]),
  q('prix-loyer', 'prix', 'combien je paie de loyer', ['montant loyer', 'loyer'], /Vie\/Logement|Quittance/, [/540 €/]),
  q('prix-hebergeur', 'prix', 'combien coûte l\'hébergement du site du club', ['prix hébergement site club', 'hébergement site club', 'hébergeur'], /Projets\/Site du club/, [/4 € par mois/]),
  q('prix-freins', 'prix', 'j\'ai payé combien pour les plaquettes de frein', ['payé plaquettes de frein', 'plaquettes frein'], /Vie\/Voiture/, [/312 €/], { held: true }),
  // tests
  q('controle', 'contrôle', 'c\'est quand mon prochain contrôle', ['prochain contrôle'], /Devoirs/, [/méiose/, /2027-01-12/], { tool: ['next_tests', {}] }),
  q('ds-histoire', 'contrôle', 'il est quand le DS d\'histoire', ['DS histoire'], /Devoirs/, [/guerre froide/i, /2027-01-20/], { tool: ['next_tests', { subject: 'Histoire' }] }),
  // a document of a given time
  q('echeance-janvier', 'date', 'retrouve l\'avis d\'échéance de janvier', ['avis d\'échéance janvier', 'avis échéance'], /avis d'échéance · 1$/, [/128,40/]),
  q('quittance-novembre', 'date', 'retrouve ma quittance de loyer de novembre', ['quittance loyer novembre', 'quittance loyer'], /Quittance de loyer/, [/540 €/]),
  q('mail-semaine-derniere', 'date', 'c\'était quoi le mail de Paul la semaine dernière', ['mail Paul la semaine dernière', 'Paul semaine dernière', 'Paul type:mail'], /Gîte de février/, [/150 €/]),
  q('note-hier-semaine', 'date', 'qu\'est-ce que j\'ai noté sur la chaudière la semaine dernière', ['chaudière semaine dernière', 'chaudière'], /Journal\/2026-12-10/, [/claquement/]),
  q('avant-noel', 'date', 'j\'ai quoi comme rendez-vous avec le vétérinaire avant Noël', ['vétérinaire avant Noël', 'vétérinaire'], /Vétérinaire/, [/22 décembre/]),
  q('box-mars', 'date', 'en mars j\'avais résilié quoi', ['résilié mars', 'résiliation'], /Résiliation prise en compte/, [/31 mars/]),
  q('carte-an-dernier', 'date', 'le mail de la mairie pour la carte d\'identité l\'an dernier', ['mairie carte d\'identité l\'an dernier', 'mairie carte identité'], /carte d'identité/, [/accueil/], { held: true }),
  // mails
  q('mails-semaine', 'mails', 'les mails importants de la semaine', ['mails importants de la semaine', 'type:mail tri:date'], /orientation|Réunion parents|Document à signer/, [/fiche de vœux/, /réunion/i, /signer/], { tool: ['list_mails', { since: '2026-12-10' }] }),
  q('mails-lycee', 'mails', 'le lycée m\'a écrit quoi dernièrement', ['lycée type:mail', 'lycée'], /Réunion parents|orientation/, [/7 janvier/]),
  // what somebody said
  q('paul-gite', 'personne', 'qu\'est-ce que Paul m\'a dit sur le gîte', ['Paul gîte'], /Gîte de février/, [/150 €/, /5 janvier/]),
  q('paul-concert', 'personne', 'qu\'est-ce que Paul m\'a dit pour les billets du concert', ['Paul a dit billets concert', 'Paul billets concert', 'Paul concert'], /Journal\/2026-12-08/, [/27 €/]),
  q('paul-instrument', 'personne', 'Paul il a dit quoi pour l\'instrument', ['Paul instrument', 'instrument', 'Paul'], /guitare/, [/corde de mi/]),
  q('tanguy-materiel', 'personne', 'Tanguy a besoin de quoi pour son tournage', ['Tanguy besoin tournage', 'Tanguy tournage'], /Micro · 13$/, [/micro/i], { held: true }),
  // other words than those written
  q('syn-coiffeur', 'synonyme', 'c\'est quoi l\'adresse de mon coiffeur', ['adresse coiffeur', 'coiffeur'], /Vie\/Le Guellec/, [/rue des Tanneurs/]),
  q('syn-dormir', 'synonyme', 'mes conseils contre l\'insomnie', ['conseils insomnie', 'insomnie'], /Vie\/Sommeil/, [/22 h/]),
  q('syn-dessert', 'synonyme', 'la recette du dessert facile', ['recette dessert facile', 'recette dessert', 'dessert'], /yaourt/, [/35 minutes/]),
  q('syn-escalade', 'synonyme', 'la sortie escalade elle est maintenue', ['sortie escalade', 'escalade'], /Sortie du 20 décembre/, [/10 janvier/]),
  q('syn-internet', 'synonyme', 'je dois rendre quand le modem de mon ancien fournisseur internet', ['rendre modem fournisseur internet', 'modem', 'fournisseur internet'], /Résiliation prise en compte/, [/15 avril/]),
  q('syn-genou', 'synonyme', 'je peux reprendre le footing quand', ['reprendre footing', 'footing'], /Santé\/Genou/, [/décembre/]),
  q('syn-potager', 'synonyme', 'c\'est quel numéro notre potager', ['numéro potager', 'potager'], /Jardin partagé/, [/Parcelle 12/], { held: true }),
  q('syn-animal', 'synonyme', 'le rendez-vous du chat c\'est où', ['rendez-vous chat', 'chat'], /Vétérinaire/, [/Clinique des Dunes/], { held: true }),
  // plain ones: they must stay as they are
  q('simple-domaine', 'simple', 'il expire quand le nom de domaine', ['nom de domaine expire', 'nom de domaine'], /Projets\/Site du club/, [/14 mars 2027/]),
  q('simple-suites', 'simple', 'c\'est quoi une suite géométrique', ['suite géométrique'], /Suites/, [/multiplie par q/]),
  q('simple-gateau', 'simple', 'le gâteau au yaourt il cuit combien de temps', ['gâteau yaourt cuisson', 'gâteau yaourt'], /yaourt/, [/35 minutes/]),
  q('simple-lisbonne', 'simple', 'on dormait où à Lisbonne', ['Lisbonne auberge', 'Lisbonne'], /Voyages\/Lisbonne/, [/Hérisson Bleu/]),
  q('simple-cuba', 'simple', 'la crise de Cuba c\'est en quelle année', ['crise de Cuba'], /Guerre froide/, [/1962/], { held: true }),
  // nothing answers
  q('rien-casier', 'rien', 'c\'est quoi le code de mon casier à la piscine', ['code casier piscine', 'casier piscine', 'casier'], null, [], { none: true }),
  q('rien-passeport', 'rien', 'il expire quand mon passeport', ['passeport expire', 'passeport'], null, [], { none: true }),
  q('rien-ski', 'rien', 'j\'ai rangé où mes skis', ['rangé skis', 'skis', 'ski'], null, [], { none: true }),
  q('rien-nom', 'rien', 'c\'est quoi le numéro de madame Quillivic', ['numéro madame Quillivic', 'Quillivic'], null, [], { none: true, held: true }),
  q('rien-wifi', 'rien', 'c\'est quoi le mot de passe du wifi chez mamie', ['mot de passe wifi mamie', 'wifi mamie', 'wifi'], null, [], { none: true, held: true }),
];

// The other words a real Claude gave for each question, in order (search_notes, `words`): asked of one that saw the
// questions only, neither this brain nor the sources expected.
const WORDS = [
  ['coiffeur', 'salon de coiffure', 'barbier', 'tarif'],
  ['demande', 'mail', 'message', 'réunion', 'souhaite'],
  ['cabinet', 'médecin', 'rue', 'coordonnées'],
  ['entretien', 'vidange', 'facture', 'garagiste', 'voiture'],
  ['retrait', 'point relais', 'livraison', 'casier'],
  ['demande', 'besoin', 'message'],
  ['idée cadeau', 'anniversaire', 'offrir', 'Noël'],
  ['kinésithérapeute', 'rééducation', 'ordonnance', 'rendez-vous'],
  ['immeuble', 'bât', 'entrée', 'appartement'],
  ['allergie', 'antihistaminique', 'cétirizine', 'traitement', 'comprimé'],
  ['cotisation', 'assurance', 'prime', 'deux-roues'],
  ['coiffeur', 'salon', 'barbier', 'tarif'],
  ['quittance', 'bail', 'propriétaire', 'mensualité', 'charges'],
  ['hébergeur', 'serveur', 'abonnement', 'facture', 'association'],
  ['freins', 'garage', 'facture', 'réparation'],
  ['contrôle technique', 'évaluation', 'DS', 'examen', 'rendez-vous'],
  ['devoir surveillé', 'contrôle', 'évaluation', 'interro'],
  ['cotisation', 'prime', 'assurance', 'échéancier'],
  ['avis d\'échéance', 'reçu loyer', 'bail'],
  [],
  ['chauffage', 'entretien', 'plombier', 'chaudiste', 'panne'],
  ['véto', 'clinique vétérinaire', 'vaccin', 'chat', 'chien'],
  ['résiliation', 'abonnement', 'contrat', 'annulation'],
  ['CNI', 'titre d\'identité', 'commune', 'dossier', 'retrait'],
  ['urgent', 'action requise', 'à faire'],
  ['établissement', 'proviseur', 'vie scolaire', 'Pronote', 'secrétariat'],
  ['location', 'hébergement', 'maison', 'séjour', 'réservation'],
  ['places', 'tickets', 'réservation', 'spectacle'],
  ['guitare', 'piano', 'matériel', 'répétition'],
  ['vidéo', 'caméra', 'matériel', 'court métrage', 'film'],
  ['salon de coiffure', 'barbier', 'rue'],
  ['sommeil', 'dormir', 'endormissement', 'coucher'],
  ['rapide', 'simple', 'gâteau', 'mousse'],
  ['grimpe', 'bloc', 'annulée', 'reportée', 'confirmée'],
  ['box', 'restituer', 'retour', 'routeur', 'résiliation'],
  ['courir', 'course à pied', 'reprise', 'kiné', 'blessure'],
  ['jardin partagé', 'parcelle', 'lot', 'emplacement'],
  ['vétérinaire', 'clinique', 'véto', 'consultation'],
  ['domaine', 'renouvellement', 'expiration', 'hébergeur', 'échéance'],
  ['raison', 'terme', 'progression'],
  ['cuisson', 'four', 'minutes'],
  ['hôtel', 'auberge', 'logement', 'réservation', 'Airbnb'],
  ['missiles', 'guerre froide'],
  ['vestiaire', 'cadenas', 'combinaison', 'centre aquatique'],
  ['validité', 'pièce d\'identité', 'échéance'],
  ['cave', 'garage', 'grenier', 'rangement', 'matériel de ski'],
  ['téléphone', 'portable', 'contact', 'tél'],
  ['box', 'clé WPA', 'réseau', 'code', 'grand-mère'],
];
questions.forEach((x, i) => { x.words = WORDS[i]; });

// A conversation goes on: [what was asked, what follows, the source and the facts wanted, held?]. A search knows nothing of
// what came before: the assistant says the whole question again. `query` and `words` were written, like WORDS, by a real
// Claude that saw these exchanges (question, short answer, what follows) and nothing of this brain.
const follow = (id, before, said, query, words, src, facts, more = {}) => ({ id, kind: 'suite', before, said, query, words, src, facts, ...more });
const follows = [
  follow('suite-avant', 'il est de combien mon dernier avis d\'échéance', 'et celui d\'avant ?', 'il est de combien mon avis d\'échéance pour le scooter d\'avant celui du 4 juillet', ['cotisation', 'assurance', 'prime', 'montant'], /avis d'échéance · 1$/, [/128,40/]),
  follow('suite-guitare', 'qu\'est-ce que Paul m\'a dit sur le gîte', 'et pour la guitare ?', 'qu\'est-ce que Paul m\'a dit pour la guitare', ['instrument', 'cordes', 'prêt'], /guitare/, [/corde de mi/], { held: true }),
  follow('suite-prix', 'c\'est quand mon rendez-vous chez le coiffeur', 'et c\'est combien là-bas ?', 'c\'est combien chez le coiffeur, au salon Le Guellec', ['tarif', 'prix', 'coupe'], /Vie\/Le Guellec/, [/23 €/]),
  follow('suite-course', 'le kiné il fait combien de séances', 'et je peux recourir quand ?', 'je peux recourir quand, d\'après le kiné M. Abgrall', ['course', 'footing', 'reprise', 'sport', 'running'], /Santé\/Genou/, [/décembre/]),
  follow('suite-prochain', 'c\'était quand mon dernier rendez-vous chez le dentiste', 'et le prochain ?', 'c\'est quand mon prochain rendez-vous chez le dentiste', ['consultation', 'contrôle', 'détartrage'], /2027-06-10 .*Dentiste/, [/10 juin 2027/]),
  follow('suite-modele', 'Tanguy il veut quoi', 'c\'est quel modèle déjà ?', 'c\'est quel modèle le micro que Tanguy veut que je lui rapporte samedi', ['microphone', 'référence', 'marque'], /Projets\/Podcast/, [/Vosk M2/]),
  follow('suite-telephone', 'l\'adresse du dentiste', 'et son téléphone ?', 'le téléphone du dentiste au 3 place du Marché', ['numéro', 'cabinet', 'contact'], /Vie\/Dentiste/, [/04 00 00 00 11/], { held: true }),
  follow('suite-assurance', 'combien je paie de loyer', 'et l\'assurance ?', 'combien je paie d\'assurance pour mon logement', ['habitation', 'cotisation', 'échéance', 'prime', 'mensualité'], /avis d'échéance · 1$/, [/128,40/]),
  follow('suite-autre', 'c\'est quoi une suite géométrique', 'et l\'autre ?', 'c\'est quoi une suite arithmétique, l\'autre sorte de suite que la suite géométrique', ['raison', 'récurrence', 'terme'], /Suites/, [/même raison r/], { held: true }),
  follow('suite-papa', 'j\'ai noté quoi comme cadeau pour maman', 'et pour papa ?', 'j\'ai noté quoi comme cadeau pour papa', ['idée', 'offrir', 'Noël', 'anniversaire'], /Idées\/Cadeaux/, [/lampe frontale/]),
];

module.exports = { NOW, now, ymd, brain, mailbox, fill, questions, follows };
