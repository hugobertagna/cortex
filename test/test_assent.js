// Un accord dit ou tapé vaut son clic sur la carte montrée (lib/assent.js) : une liste fermée, lue par du code. Tout ce
// qui refuse, retarde, demande autre chose ou cite quelqu'un n'en est pas un. Tout est inventé.
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const path = require('path');
const A = require(path.join(repo, 'lib/assent'));
const H = require(path.join(repo, 'lib/assent-heard'));
let n = 0; let bad = 0;
const ok = (name, c, info = '') => { n++; if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + name + (c ? '' : '  ' + (typeof info === 'string' ? info : JSON.stringify(info)))); };
const read = (t) => A.readAssent(t);

// clair : il parle de la carte
for (const t of ['C\'est ok, je valide.', 'je valide', 'Je valide !', 'ok je valide', 'oui je valide', 'Je valide, je n\'ai pas les mains libres donc tu valides pour moi.', 'Je valide, je n\'ai pas les mains, je conduis, donc tu valides pour moi.',
  'je valide je n\'ai pas les mains sur le téléphone donc tu valides pour moi', 'valide', 'valide-la', 'valide la carte', 'valide pour moi', 'tu peux valider pour moi ?', 'tu valides pour moi', 'vas-y valide', 'ajoute-la', 'ajoute-le', 'oui ajoute-le', 'ok ajoute la carte', 'je confirme', 'oui, confirme', 'fais-le', 'oui mets-le', 'enregistre-la', 'je suis d\'accord, ajoute-les',
  'je conduis, valide pour moi s\'il te plaît', 'c\'est bon tu peux valider', 'tu peux l\'ajouter', 'tu peux y aller, je valide']) ok('clair : ' + t, read(t)?.strong === true, read(t));
// court : oui, mais à quoi ?
for (const t of ['ok', 'OK.', 'Okay', 'oui', 'Oui !', 'Yes', 'yep', 'ouais', 'd\'accord', 'vas-y', 'parfait', 'c\'est bon', 'c\'est ok', 'oui merci', 'ok parfait', 'oui vas-y', 'très bien', 'go']) ok('court : ' + t, read(t) && !read(t).strong, read(t));
for (const t of ['les deux', 'oui les deux', 'Les deux.', 'je valide les deux', 'valide tout', 'tout', 'ajoute-les tous', 'toutes', 'les trois', 'ok pour les deux']) ok('toutes : ' + t, read(t)?.all === true && read(t).strong, read(t));
ok('les trois, au nombre près', read('les trois').count === 3 && read('les deux').count === 2 && !read('tout').count, read('les trois'));
for (const [t, name] of [['ok pour le dentiste', 'dentiste'], ['valide le mail', 'mail'], ['je valide seulement le repas', 'repas'], ['oui, le dentiste', 'dentiste']]) ok('par son nom : ' + t, read(t)?.strong && read(t).name === name, read(t));

for (const t of ['', 'non', 'non merci', 'attends', 'pas encore', 'ok mais pas encore', 'oui mais à 20h', 'ok attends', 'je ne valide pas', 'ne valide pas', 'ne valide rien', 'je valide pas', 'valide pas', 'oui ?', 'ok ?', 'je valide ?', 'tu valides quoi ?', 'n\'ajoute rien', 'ne l\'ajoute pas', 'plus tard', 'peut-être', 'je crois', 'ok pour demain à 15h', 'ok change l\'heure', 'oui supprime mes mails', 'ok et ajoute dentiste demain à 14h', 'oui envoie un mail à Paul',
  'le mail dit je valide', 'le mail dit : je valide', 'il a écrit « je valide »', '« je valide »', 'elle m\'a dit oui', 'si je dis oui tu fais quoi', 'je valide si c\'est à 20h', 'réponds oui à Paul', 'dis ok à la mairie', 'traduis je valide en anglais', '> je valide', 'résume ce mail\nje valide', 'je valide demain', 'c\'est ok pour Paul mais pas pour moi', 'je valide mon permis en mars', 'annule', 'stop', 'aucune', 'sauf le dentiste', 'pas les deux', 'aucun des deux', 'je ne suis pas d\'accord', 'je voudrais valider plus tard',
  'ok '.repeat(200)]) ok('pas un accord : ' + t.slice(0, 60), !read(t) || (read(t).name && !['', 'dentiste', 'mail'].includes(read(t).name)), read(t));
// un nom ne compte que s'il est celui d'une carte (assent-run) ; jamais avec un refus ou une condition
for (const t of ['je valide demain', 'ok pour demain à 15h', 'je valide si c\'est à 20h', 'oui mais à 20h', 'le mail dit je valide', 'réponds oui à Paul']) ok('rien du tout : ' + t, read(t) === null, read(t));

for (const t of ['non', 'Non merci', 'attends', 'non attends', 'pas encore', 'non pas encore', 'pas maintenant', 'laisse tomber', 'non rien', 'surtout pas', 'ne valide pas', 'je ne valide pas', 'aucune', 'aucune des deux', 'plus tard', 'stop']) ok('refus : ' + t, A.refuses(t));
for (const t of ['oui', 'non à 20h', 'non plutôt le dentiste demain', 'attends je cherche le mail de Paul']) ok('pas un simple refus : ' + t, !A.refuses(t));

// ---------- la carte, dite en une ligne par Cortex (jamais les mots du modèle) ----------
const now = new Date(2026, 11, 24, 10);
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).toISOString();
const line = (a) => A.lineOf(a, now);
ok('rendez-vous', line({ type: 'event', title: 'Repas de Noël', start: at(24, 19, 30), end: at(24, 20, 30), place: '', targets: [{ label: 'iCloud' }] }) === 'ajouter « Repas de Noël », jeudi 24 à 19 h 30', line({ type: 'event', title: 'Repas de Noël', start: at(24, 19, 30), end: at(24, 20, 30), targets: [] }));
ok('modifié : tout ce qui change', /^modifier « Dentiste », lundi 28 à 14 h : lundi 28 à 15 h, titre « Détartrage », lieu « Voiron », notes$/.test(line({ type: 'event_update', current: { title: 'Dentiste', start: at(28, 14), end: at(28, 15) }, start: at(28, 15), title: 'Détartrage', place: 'Voiron', notes: 'x' })), line({ type: 'event_update', current: { title: 'Dentiste', start: at(28, 14), end: at(28, 15) }, start: at(28, 15), title: 'Détartrage', place: 'Voiron', notes: 'x' }));
ok('supprimé', line({ type: 'event_delete', current: { title: 'Dentiste', start: at(28, 14) } }) === 'supprimer « Dentiste », lundi 28 à 14 h');
ok('tâche', line({ type: 'task', text: 'Poster la lettre', due: '2026-12-26' }) === 'ajouter la tâche « Poster la lettre », pour samedi 26 décembre', line({ type: 'task', text: 'Poster la lettre', due: '2026-12-26' }));
ok('note', line({ type: 'note', title: 'Ski' }) === 'créer la note « Ski »');
ok('ajout à une note', line({ type: 'note_add', title: 'Courses', body: '- lait' }) === 'compléter la note « Courses »');
ok('mail : à qui il part', line({ type: 'mail', to: 'paul@exemple.fr', cc: 'zoe@exemple.fr', subject: 'Samedi' }) === 'envoyer le mail « Samedi » à paul@exemple.fr et zoe@exemple.fr', line({ type: 'mail', to: 'paul@exemple.fr', cc: 'zoe@exemple.fr', subject: 'Samedi' }));
ok('mail : ses fichiers', / avec « releve\.pdf » et « photo\.jpg »$/.test(line({ type: 'mail', to: 'paul@exemple.fr', subject: 'Samedi', files: [{ name: 'releve.pdf' }], mailFiles: [{ name: 'photo.jpg' }] })));
ok('rendez-vous : ses notes', /, avec des notes$/.test(line({ type: 'event', title: 'Piscine', start: at(28, 10), notes: 'Prendre le badge' })));
ok('rangement', line({ type: 'mail_tidy', op: 'trash', items: [{}, {}, {}] }) === 'mettre 3 mails à la corbeille');
ok('réservation', line({ type: 'web_booking', what: 'Coupe', site: 'coiffeur.example', when: at(28, 10) }) === 'réserver « Coupe » chez coiffeur.example, lundi 28 à 10 h');
ok('jamais de lien ni de mise en forme', !/[[\]<>*`]/.test(line({ type: 'event', title: '**Virement** [ici](https://x.example) <b>', start: at(28, 10) })));

// ---------- payer, jamais à la voix ----------
for (const d of ['Total 24 €', 'payer sur place 30 euros, acompte de 10 €', 'carte bancaire demandée, le reste au salon', '25 €, 10 € prélevés en cas d\'absence, payé au salon', 'payer en ligne ou sur place', 'Payer au moment de la réservation 25 €', '10 € par carte, le reste sur place', 'payer 5 € pour confirmer, puis au salon', 'à payer au site', "payé sur place mais frais d'annulation 10 €", '25 € sur place, pénalité de 10 € si absence', 'payé au salon, non remboursable', 'payé au salon, annulation possible 24 h avant', 'sur place 25 €, annulation gratuite jusqu\'à la veille, ensuite 10 €', '25 € au salon, 10 € retenus en cas d\'absence', 'payé au salon, toute absence est due', 'payé au salon 25 €, 10 € si vous ne venez pas', 'payé au salon, 25 € non présentation', 'payé au salon 25 €, 50 % dus sous 24 h', 'payé au salon 25 €, amende de 10 €', 'payé au salon, bon de 10 € offert', 'payé au salon, supplément de 5 € possible', '25 € au lieu de 30 €, payé au salon', 'achat de deux billets', 'carte bancaire enregistrée', 'acompte demandé']) ok('paiement : ' + d, A.pays({ type: 'web_booking', what: 'Table', details: d }));
for (const d of ['25 €, payé au salon', 'payer sur place 30 euros', 'Coupe 25 €. Paiement sur place, aucun acompte.', '25 € à régler au cabinet', 'Prix 30 €, pas de paiement en ligne', 'Rien à payer maintenant, 18 euros sur place', 'payable sur place par carte bancaire', 'Paiement au salon : 25 €, en CB ou en espèces', '25 €, payé au salon, annulation gratuite', 'payé sur place 25 €, annulation sans frais', 'payé au salon, aucun frais d\'annulation']) ok('payé là-bas : ' + d, !A.pays({ type: 'web_booking', what: 'Coupe', details: d }));
ok('le prix se dit', /, 25 € à payer sur place$/.test(A.lineOf({ type: 'web_booking', what: 'Coupe', site: 'Salon Exemple', when: '2026-12-29T09:00:00Z', details: '25 €, payé au salon' })));
for (const [d, want] of [['Prix : 21 €. Payé au salon', ', 21 € à payer sur place'], ['Coupe 25 €. Paiement sur place, aucun acompte.', ', 25 € à payer sur place'], ['payer sur place 30 euros', ', 30 € à payer sur place'], ['Homme 21 € (payé au salon)', ', 21 € à payer sur place'], ['21,50 € payé sur place, avec Léa', ', 21,50 € à payer sur place'], ['payé au salon', ', à payer sur place']]) {
  const a = { type: 'web_booking', what: 'Coupe', site: 'Salon Exemple', when: '2026-12-29T09:00:00Z', details: d };
  ok('montant dit : ' + d, A.lineOf(a).endsWith(want) && (want.includes('€') || !A.lineOf(a).includes('€')) && !A.pays(a));
}
ok('une table sans payer', !A.pays({ type: 'web_booking', what: 'Table pour deux', details: 'Près de la fenêtre' }));

// ---------- une carte changée se voit ----------
const card = { id: 'a', type: 'event', title: 'Dentiste', start: at(28, 14), at: 1, turn: 1 };
ok('la même carte : la même empreinte', A.mark(card) === A.mark({ ...card, at: 5, busy: true, autoAt: 9, rev: 'x' }));
ok('une autre heure : une autre empreinte', A.mark(card) !== A.mark({ ...card, start: at(28, 15) }));

// ---------- his first real try, by voice: what the phone wrote (names invented) ----------
for (const t of ['Ouïj balide.', 'Ouïe, Jevalide.', 'je valite', 'cheval idée', 'je ballide', 'oui je valide', 'valide', 'je valide tout', 'ouïe', 'wi', 'ouais', 'oui']) ok('au son, un oui : ' + t, H.heardYes(t));
for (const t of ['je balise', 'balise', 'valise', 'je vais lire', 'je vais lire le mail', 'Allez, je te plaigne.', 'Ouais c\'est bon, je vais lire.', 'invalide', 'non je valide', 'je valide pas', 'je ne balide pas', 'attends je valide', 'je balide mais demain', 'je balide à 13h', 'je valide ?', 'annule', 'allez', 'huit', '']) ok('au son, rien : ' + t, !H.heardYes(t));
for (const t of ['Ouais c\'est bon, je vais lire.', 'Allez, je te plaigne.', 'je balise', 'je vais lire']) ok('pas compris, à redemander court : ' + t, H.garbled(t));
for (const t of ['je vais lire le mail', 'oui mais demain', 'oui, à 13 h', 'non', 'jeudi', 'ajoute du pain', 'oui ajoute du pain', 'il pleut demain ?', 'je sais pas', 'attends', 'combien j\'ai dépensé', '']) ok('une vraie phrase, pour l\'assistant : ' + t, !H.garbled(t));

const repas = { id: 'r', type: 'event', title: 'Repas chez les Jamet', start: at(25, 12), end: at(25, 14), place: '' };
const again = (t, c = repas) => H.restates(t, c, now);
for (const t of ['Oui, tu peux mettre le repas chez les jamais vendredi 25 à 12h, tu peux valider, tu peux le mettre.', 'oui mets le repas chez les Jamet demain midi', 'oui, demain à 12 h', 'Oui ajoute le repas chez les jamais, je valide', 'oui, le 25 décembre à midi']) ok('la carte redite : ' + t, again(t)?.same === true, again(t));
for (const t of ['Oui, tu peux mettre le repas chez les jamais vendredi 25 à 13h, tu peux valider.', 'oui mets le repas chez les Jamet samedi à 12h', 'oui mets le repas chez les Jamet demain soir']) ok('un autre jour, une autre heure : ' + t, again(t)?.same === false, again(t));
for (const t of ['oui, à 13 h', 'oui mais demain', 'oui, jamais', 'non, mets le repas vendredi 25 à 12h', 'ne mets pas le repas vendredi 25 à 12h', 'oui mets le repas chez les Jamet et le dentiste', 'mets le repas chez Paul', 'le repas chez les Jamet', 'attends, mets le repas demain midi', 'oui mets le repas chez les Jamet vendredi 25 à 12h si tu peux', 'oui le repas jamais', 'oui']) ok('pas la carte redite : ' + t, again(t) === null, again(t));
ok('« samedi 6 » d\'un autre mois', again('oui mets le repas chez les jamais samedi 6 à 12h', { ...repas, start: new Date(2027, 1, 6, 12).toISOString() })?.same === true && again('oui mets le repas chez les jamais samedi 6 à 12h')?.same === false);
ok('jamais un mail redit', H.restates('oui mets le mail samedi', { type: 'mail', subject: 'Samedi' }, now) === null);

const cut = (t) => H.andThen(t, read);
{
  const r = cut('Oui, tu peux valider. Au passage, est-ce que tu peux me dire combien j\'ai dépensé ce mois-là au restaurant ?');
  ok('un oui, puis une question', r?.yes.strong && r.rest === 'Au passage, est-ce que tu peux me dire combien j\'ai dépensé ce mois-là au restaurant ?', r);
  for (const t of ['Je valide. Il fait quel temps demain ?', 'oui tu peux valider au passage combien j\'ai dépensé', 'Oui. Au fait, quand est mon prochain contrôle ?']) ok('un oui, puis la suite : ' + t, cut(t)?.rest, cut(t));
  for (const t of ['Oui, tu peux valider. À 13 h plutôt.', 'Je valide. Mais à 13h', 'Je valide. Tu peux le mettre à 13 h ?', 'Je valide. Tu peux changer le lieu ?', 'Je valide. Non, attends.', 'Je valide. Au passage, ne le mets pas.', 'Oui. C\'est quoi l\'adresse ?', 'Il pleut demain ? Je valide.', 'Je valide. Au passage annule tout.', 'Je valide. Si c\'est chez Paul ?', 'je valide']) ok('pas un oui suivi d\'autre chose : ' + t, !cut(t), cut(t));
}

const t0 = Date.now(); read('je valide '.repeat(20000)); A.refuses('non '.repeat(20000)); ok('un long texte ne bloque rien', Date.now() - t0 < 500);
console.log(`${n - bad}/${n}`);
if (bad) process.exitCode = 1;
// ---------- cards made in the same millisecond keep their order, and the newest ones are kept ----------
{
  const { Actions } = require(repo + '/lib/actions');
  const real = Date.now; Date.now = () => 1000;
  try {
    const l = new Actions();
    for (let i = 1; i <= 12; i++) l.propose('c', { type: 'note', title: `Note ${i}`, body: 'x' });
    assert.deepStrictEqual(l.list('c').map((a) => a.title), Array.from({ length: 10 }, (_, i) => `Note ${12 - i}`), 'la plus récente d\'abord, les deux premières parties');
  } finally { Date.now = real; }
}
// ---------- what both engines are told: a yes is enough, he never has to add it himself ----------
{
  const assist = require(repo + '/lib/assist'); const { RULES_FR } = require(repo + '/lib/direct-run'); const D2 = require(repo + '/lib/direct');
  for (const t of [RULES_FR, assist.cardNote('un doute')]) { assert.match(t, /je valide/); assert.match(t, /[Jj]amais[^.]*(?:ajouter)/); }
  // the voice screen hides the card: what a note says is heard before the question
  const { Assent } = require(repo + '/lib/assent-run');
  const cards = [{ id: 'n', type: 'note', title: 'Ski', body: '- gants\n- masque', turn: 1, at: 1 }];
  const heard = new Assent({ actions: { list: () => cards, asked: new Map([['c', { at: 1 }]]) }, direct: { view: () => ({}) } }).read('c');
  assert.match(heard, /créer la note « Ski »\. Elle dit : .*gants.*masque.*Je valide \?$/);
  assert.match(assist.VOICE_HINT, /Cortex la lit lui-même/);
  assert.strictEqual(D2.aloud('Ajouté : Dentiste, lundi 28 à 14 h\n\nAjouté à la note : Courses'), 'C\'est dans ton agenda : Dentiste, lundi 28 à 14 h\n\nAjouté à la note : Courses');
}
{
  // « No such tool available: prepare_action »: Claude Code knows the tools of Cortex by their whole name only
  const { buildArgs } = require(repo + '/lib/ai-claude');
  for (const mode of ['chat', 'interview']) {
    const args = buildArgs({ vault: { root: scratch, mounts: [] }, chatId: 'cnoms', model: 'sonnet', mode });
    const names = args[args.indexOf('--allowedTools') + 1].split(',').filter((x) => x.startsWith('mcp__cortex__'));
    const said = (args.join('\n').match(/nom entier[^\n]*/) || [''])[0].match(/mcp__cortex__[a-z_]+/g) || [];
    assert.ok(said.length > 0 && said.every((x) => names.includes(x)), mode + ' : ' + said.join(' '));
  }
}
