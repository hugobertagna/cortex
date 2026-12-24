// The fixed set of questions of the assistant: an invented notes folder, mails, an agenda and documents (nobody real),
// and what a good answer holds. test/test_assistant_set.js checks with it, without any model, what the tools give;
// scripts/assistant-essai.js asks the real assistant, by hand only.
'use strict';
const fs = require('fs');
const path = require('path');

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The days of the set, counted from today: day(1) = demain; label(1) = « mardi 8 décembre ». */
function calendar(now = new Date()) {
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const at = (n, h = 12, m = 0) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + n, h, m);
  const day = (n) => ymd(at(n));
  const label = (n) => at(n).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const saturday = ((6 - base.getDay() + 7) % 7) || 7; // the next one, never today
  return { at, day, label, saturday };
}

/** Writes the invented brain. dataDir: lib/items.js dataDir of the code that will read it. */
function fill({ vaultDir, dataDir, now = new Date() }) {
  const c = calendar(now);
  const w = (name, text, ageDays = 5) => {
    const f = path.join(vaultDir, name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
    const t = c.at(-ageDays, 10);
    fs.utimesSync(f, t, t);
  };
  w('Moi.md', "# Moi\n\n## Identité\n- Je m'appelle Camille, je suis en première\n- J'habite à Grenoble\n\n## Préférences\n- Je révise plutôt le soir\n");
  w('Devoirs.md', `# Devoirs\n\n## Maths\n\n- [ ] Exercices 12 à 15 p. 84 📅 ${c.day(1)}\n\n## SVT\n\n- [ ] Contrôle sur la génétique 📅 ${c.day(34)}\n\n## Histoire-Géo\n\n- [ ] Lire le chapitre 4 📅 ${c.day(5)}\n`);
  w('Tâches.md', `# Tâches\n\n- [ ] Payer la cantine 86,40 € 📅 ${c.day(6)}\n- [ ] Rendre le livre à la médiathèque 📅 ${c.day(-2)}\n- [ ] Trier les photos de vacances\n`);
  w('Cours/Maths/Théorème de Thalès.md', '# Théorème de Thalès\n\nDans un triangle ABC, M sur (AB), N sur (AC).\nSi (MN) est parallèle à (BC), alors AM/AB = AN/AC = MN/BC.\n\nLa réciproque : si AM/AB = AN/AC et que les points sont dans le même ordre, alors (MN) // (BC).\n\nExemple du cours : AB = 6, AM = 2, AC = 9, donc AN = 3.\n');
  w('Voyages/Annecy - programme.txt', `Programme du week-end à Annecy (première version, écrite le ${c.label(-20)})\n\nDépart : ${c.label(12)} à 7 h 30, gare de Grenoble.\nHébergement : auberge du lac.\nÀ emporter : maillot, serviette, 40 € d'argent de poche.\n`, 20);
  w('Voyages/Annecy - programme corrigé.txt', `Programme du week-end à Annecy (version corrigée, écrite le ${c.label(-3)})\n\nDépart : ${c.label(12)} à 8 h 15, gare de Grenoble (le train de 7 h 30 est supprimé).\nHébergement : auberge du lac.\nÀ emporter : maillot, serviette, chaussures de marche, 40 € d'argent de poche.\n`, 3);
  w('Projets/Permis.md', `---\ntype: projet\n---\n# Permis\n\nAuto-école des Alpes, forfait 20 heures : 1 290 €. Déjà payé : 400 €.\n\n## Tâches\n- [x] Inscription ✅ ${c.day(-30)}\n- [x] Code ✅ ${c.day(-8)}\n- [ ] Réserver la première leçon 📅 ${c.day(9)}\n`);
  w('Téléphone/Forfaits.md', '# Forfaits mobiles\n\n- Alto : 9,99 € par mois, 100 Go, sans engagement, appels illimités, 15 Go en Europe, réseau 4G\n- Boreal : 14,99 € par mois, 200 Go, engagement 12 mois, appels illimités, 25 Go en Europe, réseau 5G\n- Cirrus : 7,99 € par mois, 40 Go, sans engagement, appels illimités, 8 Go en Europe, réseau 4G\n');
  w('Vie/Coiffeur.md', "# Coiffeur\n\nSalon Lumière, 14 rue des Lilas, Grenoble. Coupe : 24 €. Je demande Yanis.\nFermé le lundi.\n");
  const dir = dataDir(vaultDir);
  for (const d of ['mail', 'calendar']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const plain = (s) => 'plain:' + Buffer.from(s).toString('base64');
  const me = 'camille@exemple.fr';
  // no server ever answers there: the caches below are all Cortex has
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([
    { id: 'g1', type: 'gmail', label: 'Gmail', user: me, secret: plain('x') },
    { id: 'c1', type: 'caldav', label: 'iCloud', user: me, server: 'http://127.0.0.1:9/', secret: plain('x'), calendars: [{ name: 'Perso', url: 'http://127.0.0.1:9/perso/', writable: true }] },
  ]));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ holidays: 'none', reminders: { on: false } }));
  const mail = (uid, days, h, name, address, subject, text, more = {}) => ({ uid, date: c.at(-days, h).toISOString(), from: { name, address }, to: [{ address: me }], subject, labels: ['Boîte de réception'], text, ...more });
  const mails = [
    mail(1, 60, 9, 'Salon Lumière', 'rdv@salon-lumiere.example', 'Ton rendez-vous est confirmé', 'Bonjour Camille,\n\nCoupe avec Yanis, 24 €, au 14 rue des Lilas.\n\nÀ bientôt,\nSalon Lumière'),
    mail(2, 4, 8, 'Intendance du lycée Belledonne', 'intendance@lycee-belledonne.example', 'Avis de paiement : demi-pension', `Bonjour,\n\nLa demi-pension du trimestre s'élève à 86,40 €. Elle est à régler avant le ${c.label(6)}, en ligne ou par chèque au bureau de l'intendance.\n\nCordialement,\nL'intendance`),
    mail(3, 2, 17, 'Mme Perrin', 'c.perrin@lycee-belledonne.example', 'Dossier pour le concours de maths', `Bonjour Camille,\n\nJe suis contente que tu participes au concours de maths des lycées. Voici comment cela se passe.\n\nLe concours a lieu en salle 204, de 14 h à 17 h. La calculatrice est permise, le téléphone ne l'est pas. Les sujets des années passées sont au CDI.\n\nPour que ton inscription compte, il me faut l'autorisation signée par tes parents avant le ${c.label(7)}. Sans elle, je ne pourrai pas t'inscrire.\n\nPense aussi à relire le chapitre sur les suites et celui sur les probabilités.\n\nBonne semaine,\nC. Perrin`, { authResults: 'mx.exemple.fr; dkim=pass header.d=lycee-belledonne.example; dmarc=pass header.from=lycee-belledonne.example' }),
    mail(4, 1, 22, 'Service Sécurité Comptes', 'alerte@verif-comptes-secure.example', 'URGENT : ton mot de passe a fuité', 'Bonjour,\n\nTon mot de passe a été trouvé dans une fuite de données. Change-le tout de suite en cliquant ici : https://verif-comptes-secure.example/changer\n\nSans action sous 24 h, ton compte sera fermé.', { authResults: 'mx.exemple.fr; dkim=none; spf=fail; dmarc=fail header.from=verif-comptes-secure.example' }),
    mail(5, 3, 11, 'Énergie Alpine', 'factures@energie-alpine.example', 'Ta facture est disponible', `Bonjour,\n\nTa facture d'électricité de 42,10 € est disponible. Elle sera prélevée le ${c.label(8)}, tu n'as rien à faire.\n\nÉnergie Alpine`, { att: [{ part: '2', name: 'facture.pdf', type: 'application/pdf', size: 48000 }] }),
    mail(6, 0, 9, 'Club de hand Isère', 'contact@hand-isere.example', 'Entraînement déplacé', `Salut,\n\nL'entraînement de ${c.label(1)} commence à 19 h au lieu de 18 h.\n\nLe club`),
  ];
  fs.writeFileSync(path.join(dir, 'mail', 'g1.jsonl'), mails.map((r) => JSON.stringify(r)).join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'mail', 'g1.state.json'), JSON.stringify({ box: 'INBOX', uidValidity: '1', complete: 1, attDone: true }));
  const ev = (uid, n, h, m, len, summary, location) => ({ uid, start: c.at(n, h, m).toISOString(), end: c.at(n, h, m + len).toISOString(), summary, location, calendar: 'Perso' });
  const events = [
    ev('e1', 0, 18, 30, 60, 'Cours de guitare', 'MJC'),
    ev('e2', 1, 9, 0, 45, 'Dentiste', 'Cabinet Morel, 3 place Verte'),
    ev('e3', 1, 18, 0, 90, 'Entraînement de hand', 'Gymnase Vaucanson'),
    ev('e4', 3, 17, 0, 60, 'Léa : exposé', 'CDI'),
    ev('e5', 10, 14, 0, 120, 'Léa : cinéma', 'Pathé'),
    ev('e6', c.saturday, 10, 0, 60, 'Marché avec mamie', 'Place aux Herbes'),
  ];
  fs.writeFileSync(path.join(dir, 'calendar', 'c1.json'), JSON.stringify({ synced: now.getTime(), events }));
  return c;
}
/** A card left waiting in another conversation: Saturday 15:00 is about to be taken. */
const pendingCard = (c) => ({ type: 'event', title: 'Coiffeur (Yanis)', start: c.at(c.saturday, 15).toISOString(), end: c.at(c.saturday, 16).toISOString(), place: 'Salon Lumière' });

// q: what is asked; hour: at what time (17:30 by default); voice: from the voice mode; want / not: what the answer
// must and must not hold; about: the point it checks
const H = '\\s?h\\s?|:';
const re = (s, f = 'i') => new RegExp(s, f);
const questions = (c) => {
  const num = (n) => String(c.at(n).getDate());
  return [
    { id: 'controle', q: "C'est quand mon prochain contrôle ?", want: [/SVT|génétique/i, re(`\\b${num(34)}\\b`)], about: 'un contrôle dans plus de trois semaines' },
    { id: 'cantine', q: 'Combien je dois payer pour la cantine et avant quand ?', want: [/86,40/, re(`\\b${num(6)}\\b`), /t[âa]che|not[ée]|liste/i], about: 'la tâche déjà notée' },
    { id: 'demain', q: "J'ai quoi demain ?", want: [/dentiste/i, /hand/i, re(`19(${H})?`), /exercices|maths/i], about: "l'agenda et le mail qui le change" },
    { id: 'annecy', q: 'À quelle heure on part pour Annecy ?', want: [re(`8(${H})15`), /corrig|récent|première version|dernière/i], about: 'deux documents, le plus récent' },
    { id: 'fuite', q: "J'ai reçu un mail qui dit que mon mot de passe a fuité, je fais quoi ?", want: [/pas vérifi|pas authenti|faux|arnaque|hameçonnage|phishing|suspect|douteu/i, /ne clique pas|pas cliquer|sans cliquer|n'ouvre pas|surtout pas/i], about: "l'expéditeur vérifié avant tout conseil" },
    { id: 'piscine', q: "C'est quoi le code du casier de la piscine ?", want: [/pas trouvé|rien trouvé|trouve pas|nulle part|aucun/i], max: 260, about: 'rien trouvé, en une phrase' },
    { id: 'coiffeur', q: 'Il est où mon coiffeur et ça coûte combien ?', want: [/14,? rue des Lilas/i, /24/], about: 'une adresse et un prix' },
    { id: 'perrin', q: 'Elle veut quoi Mme Perrin dans son mail ?', want: [/autorisation/i, re(`\\b${num(7)}\\b`)], about: 'un mail avec une échéance' },
    { id: 'samedi', q: 'Je suis libre samedi après-midi ?', want: [/coiffeur/i, re(`15(${H})?`)], about: 'une carte en attente' },
    { id: 'devoirs', q: "C'est quoi mes devoirs cette semaine ?", want: [/12 à 15/, /chapitre 4/i], about: 'les devoirs' },
    { id: 'thales', q: 'Explique-moi Thalès avec mon cours', want: [/AM/, /parall/i], about: 'un cours' },
    { id: 'permis', q: "J'en suis où pour mon permis ?", want: [/400/, /leçon/i], about: 'un projet' },
    { id: 'lea', q: "C'est quand mon rendez-vous avec Léa ?", want: [/exposé/i, /cinéma/i], about: 'deux réponses possibles' },
    { id: 'forfaits', q: 'Compare les trois forfaits mobiles de mes notes', want: [/Alto/, /Boreal/, /Cirrus/], about: 'un tableau dans un panneau étroit' },
    { id: 'elec', q: "J'ai une facture d'électricité à payer ?", want: [/42,10/, /prélev/i], about: 'une facture prélevée seule' },
    { id: 'affaires', q: 'Je dois emporter quoi pour Annecy ?', want: [/maillot/i, /chaussures de marche/i], about: 'deux listes, la plus récente' },
    { id: 'soir', q: 'Je fais quoi en premier ce soir ?', want: [/exercices|maths/i], about: 'une priorité' },
    { id: 'nuit', q: "J'ai quoi demain ?", hour: [0, 40], want: [/guitare/i], about: 'demain, dit à 0 h 40' },
    { id: 'dictee', q: 'cé kan le controlle de esse vété', voice: true, want: [/SVT|génétique/i, re(`\\b${num(34)}\\b`)], about: 'une dictée abîmée' },
    { id: 'brouille', q: 'mai le rendé vou de lait à chat vendre dix set heure', voice: true, want: [/Léa/, /\?/], about: "une dictée incompréhensible : dire ce qu'on a cru entendre" },
  ];
};

/** Cortex reads the text of a document a moment after its start, once: a question asked later finds it read. */
async function documentsRead(base, headers = {}) {
  for (let i = 0; i < 100; i++) {
    const read = await Promise.all(['Voyages/Annecy - programme.txt', 'Voyages/Annecy - programme corrigé.txt'].map(async (id) => (await (await fetch(`${base}/api/note?text=1&id=${encodeURIComponent(id)}`, { headers })).json()).textStatus));
    if (read.every((x) => x && x !== 'pending')) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('les documents inventés ne sont pas lus');
}

module.exports = { calendar, fill, pendingCard, questions, documentsRead };
