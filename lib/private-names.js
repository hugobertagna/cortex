// Ce qui reste d'un nom de personne avant d'arriver à l'assistant (lib/money-answer.js) : son prénom, sa civilité, ou rien.
// Logique pure, sur place. Une enseigne, elle, reste lisible. Au doute, le nom est caché : un marchand caché coûte une question,
// un nom sorti ne se reprend pas. L'écran n'est pas concerné : il montre tout.
// Chaque mot a un genre : prénom connu (F), enseigne (K), mot d'entreprise (G : agence, SARL…), mot courant (B), liaison (P : de, la,
// ben…), civilité (C), ou inconnu (U), qui peut être un nom de famille. Des mots F et U qui se suivent font un nom (`runAt`).
// 1. Un virement (`transfer`) : une enseigne reconnue, sinon un prénom connu, où qu'il soit dans le nom, sinon « Un virement ».
//    Jamais le motif, jamais un mot inconnu seul.
// 2. Un autre texte (`redact`) : après une civilité, tout le nom ; dans un texte de remboursement, de loyer, de prêt, de cadeau… (OWED), deux
//    mots inconnus de suite ; partout, un prénom connu suivi ou précédé d'un mot inconnu. Il en reste le prénom.
'use strict';
const { saidGenres } = require('../public/spend-parse.js');

const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const set = (s) => new Set(s.trim().split(/\s+/));

const FIRST = set(`
aaron abdel abdelkader abdellah abdou abdoulaye abel achille ada adam adama adele adelaide adeline adem adil adrien adrienne agathe agnes ahmed aicha aida
aime aimee aissa aissatou alain alan alassane alban albane albert alberto albin alex alexandra alexandre alexia alexis alfred alice alicia aline alison alix alma aloys
alpha alphonse amadou amal amandine amaury amel amelie amin amina aminata amine amir amira anais anastasia anatole andre andrea andreas andree andrew andy
angela angele angelina angelique anna annabelle anne annette annie anouk anthony antoine antoinette antonin antonio anton apolline ariane arlette armand armelle arnaud
arsene arthur astrid aude audrey auguste augustin aurelie aurelien aurore awa axel axelle aya ayoub aziz baptiste barbara basile bastien beatrice benedicte
benjamin benoit bernadette bernard berthe bertrand bettina bilal blaise blanche blandine boris boubacar brahim brice brigitte bruno bryan camille candice
carine carla carlos carmen carole caroline catherine cathy cecile cedric celeste celia celine chaima chantal charlene charles charlie charline charlotte cheikh cheikha cherif
chloe chris christel christelle christian christiane christine christophe cindy claire clara clarisse claude claudette claudia claudie claudine clemence clement
cleo clotilde colette colin constance constant corentin corinne coralie cyprien cyril cyrille daisy dalila damien daniel daniela daniele danielle danny daphne david
deborah delphine denis denise diana diane didier diego dimitri dina djamel djamila djibril dominique donatien dora doriane dorian dorothee driss dylan eddy edgar edith
edmond edouard edwige eleonore elena eliane elias elie eliette elina eliot elisa elisabeth elise elliot elodie eloise elsa elvire emeline emeric emile emilie
emilien emma emmanuel emmanuelle enzo eric erica erik ernest erwan erwann esteban estelle esther ethan etienne eugene eugenie eva evan eve evelyne ezra fabien fabienne fabio
fabrice fadila fanny farah farid farida fatiha fatima fatimata fatou fatoumata felicie felix ferdinand fernand fernande fernando filipe firmin flavie flavien flora florent florian floriane
florine fouad franck francesca francesco francine francis francisco franco francois francoise fred frederic frederique gabin gabriel gabrielle gael gaelle gaetan gaspard gaston
gautier genevieve geoffrey george georges georgette gerald geraldine gerard germaine ghislain ghislaine gilbert gilles gina ginette giovanni gisele giulia
gladys gontran grace gregoire gregory guilhem guillaume gustave guy gwenael gwenaelle gwendoline habib hadrien hakim halima hamid hamza hana hanna hannah harold harry hassan hatem hedi helene
helena heloise henri henriette herve hicham hippolyte honore hortense houda hubert hugo hugues hussein ibrahim ibrahima idris idriss igor ilan ilian ilyas ilyes imad iman imane imene ines inaya ingrid irene
irina isaac isabelle isabel isidore ismael ismail issa ivan jack jacky jacob jacqueline jacques jade jalil jamal james jamila jan jana jane janine jason jasmine javier jawad
jean jeanine jeanne jeannette jeannine jennifer jenny jeremie jeremy jerome jessica jessy jimmy joachim joan joana joao joaquin joel joelle joey johan johann johanna john johnny jonas jonathan jordan
jorge jose josephine joseph josette joshua josiane josue joy joyce juan judith jules julia julian juliana julie julien julienne juliette justin justine kader kamel kamal kamila karen karim karima karine karl kathleen
katia kelly kenza kevin khadija khadidja khaled khalid kilian killian kim koffi laetitia laila lamia lana lara larbi larissa laura laure laureen laurence laurent laurene laurette lea leana leandre leila lena
leo leon leona leonard leonardo leonie leonor leopold leslie leyla lia liam lila lilia lilian liliane lili lilly lily lina linda line lino lionel lisa lise lison livia loane loic lois lola loris lorenzo lotfi louane louis louisa
louise louison louna luc luca lucas lucette lucia lucie lucien lucienne lucile ludivine ludovic luis luisa luka lukas luna lydie lylia lyna mael maelle maelys maeva magali mahamadou mahdi maia maelie
malak malek malik malika malo malou mamadou manon manel manolo manu manuel manuela marc marceau marcel marceline marcelle marco margaux margot marguerite maria mariam mariama marianne marie marielle
marilyn marina mario marion marius marjorie mark marlene marta martha marthe martin martine marwa marwan mary maryam maryline maryse maryvonne mateo matheo mathias mathieu mathilde mathis mathys
matteo matthias matthieu maud maude maurice mauricette max maxence maxime maya mayssa medhi mehdi melanie melina melissa melvin mia michael michel michele micheline michelle miguel mikael mila milan milo mina miriam mireille
mirella mohamed mohammed moise mokhtar mona monique morgan morgane mouhamed mounir mourad moussa muriel murielle mustafa mustapha myriam nabil nabila nada nadege nadia nadine nadir naima nancy naomi nassim natacha natalia nathalie nathan nathanael nawel
nelly nesrine nestor nicole nicolas nils nina ninon noa noah noam noe noelle noemie nolan nolwenn nora norah norbert nordine nour oceane octave octavie odette odile olga olivia olivier omar ophelie orane oriane orlane oscar
osman othmane otto oumar oumou ousmane owen pablo paola paolo pascal pascale pascaline patrice patricia patrick paul paula paulette pauline paulo pedro penelope peter philibert philippe philomene pierre pierrette pierrick quentin rabah rachel rachid
rachida rafael raissa ralph rania raoul raphael raphaelle rayan raymond raymonde rebecca regine regis reinhard remi remy renaud rene renee ricardo richard rita robert roberto robin rodolphe rodrigue roger roland romain romane romaric romeo romy ronan rosalie rosa rosemarie
rosine roxane ruben ruth ryad ryan sabine sabrina sacha sadia safia said saida salah saliha salim salima salma salome salomon salvador samia samir samira samuel samy sandra sandrine sandro sandy sara sarah sebastien segolene selena selim selma serena serge sergio severine
seydou sheila sibylle sidonie sihem simeon simon simone sixtine slimane sofiane sohan solal solange solene soline sonia sophia sophie soraya souad souleymane soumaya stanislas stefan stella stephan stephane stephanie steeve steve steven suzanne suzie suzy sybille sylvain sylvaine sylvette
sylviane sylvie tania tanguy tarek tatiana teddy teo tessa thais thea theo theodore theophile therese thibaud thibault thibaut thierry thiago thomas tiago tidiane tiffany tim timeo timothe timothee timothy titouan tom toma tomas tony toufik tristan ugo ulysse
urbain valentin valentina valentine valerie valery vanessa vera veronique vicky victor victoria vincent virgile virginie vivian viviane vladimir wafa wassim wendy wilfrid wilfried william willy xavier yacine yael yamina yana yanis yann yannick yannis yasmina yasmine yassine yassin yoan yoann yohan yohann yolande youcef youssef youssouf
yusuf yvan yves yvette yvon yvonne zacharie zahra zakaria zara zeinab zelie zineb zinedine zoe zohra zora`);
// des prénoms qui sont aussi des mots : prénoms seulement à côté d'un nom
const MAYBE_FIRST = set(`rose noel avril eden marine olive prune cerise reine ange victoire france florence sofia iris violette ambre perle capucine clementine sam lou
ali desire parfait fleur angel dolores mercedes soleil ocean lilas anis charly carla valence maman papa ben`);
// des prénoms qui sont souvent des noms de famille : un autre prénom du même nom passe devant
const ALSO_LAST = set(`martin bernard thomas robert richard simon laurent michel david vincent andre girard roger henri nicolas colin gerard lucas benoit denis raymond renaud
arnaud hubert guillaume philippe charles francois jacob daniel adam gilbert guy marcel jean paul pierre louis georges albert alexandre clement leon
aubert remy rey roland marc blaise lambert humbert gautier bertrand hamid said salah issa hassan hussein diego garcia mohamed ahmed omar joseph constant honore felix baptiste aime`);

const CIVIL = set('m mr mrs mme mmes mlle mlles melle mle monsieur messieurs madame mesdames mademoiselle dr docteur me maitre pr professeur veuve');
const CIVIL_FR = { m: 'M.', mr: 'M.', monsieur: 'M.', mme: 'Mme', madame: 'Mme', mlle: 'Mlle', mle: 'Mlle', melle: 'Mlle', mademoiselle: 'Mlle', dr: 'Dr', docteur: 'Dr', me: 'Me', maitre: 'Me' };
const LINK = set('de du des d la le les l el al ben bin ibn von van der den di da do dos del della bel ould ait');
const PREP = set('a au aux de du des d pour vers par chez avec from to');
const AND = set('et ou ni sur sous dans en entre sans car mais donc puis plus moins est son sa ses mon ma mes ton ta tes leur leurs notre nos votre vos ce cet cette ces un une qui que');

// un mot d'entreprise : un seul mot inconnu à côté est son nom (« Garage Martin »)
const FIRM = set(`sarl sas sasu eurl sa sci scp snc selarl scea gaec ltd gmbh inc corp agence agences immobilier immobiliere immo cabinet residence fonciere foncier
notaire notaires etude societe ste ets etablissements pharmacie laboratoire garage boulangerie patisserie boucherie epicerie traiteur restaurant brasserie bistrot
hotel camping librairie fromagerie primeur fleuriste coiffure coiffeur transports taxi taxis plomberie menuiserie editions studio groupe holding consulting solutions technologies`);
// un organisme : lisible, mais le mot d'à côté est peut-être une personne
const BRAND = set(`caisse association asso mutuelle mutuelles banque bank assurance assurances mairie commune prefecture tresor drfip universite lycee college ecole ehpad creche hopital clinique syndic regie federation comite fondation club
sncf ratp caf cpam ameli msa carsat agirc arrco edf engie gdf grdf enedis veolia suez orange sfr free sosh bouygues crous mgen lmde smerep heyme maif macif matmut maaf gmf axa allianz groupama generali
swisslife april alptis malakoff ag2r pacifica direct boursorama boursobank fortuneo monabanq hsbc lcl cic bnp paribas bred sg natixis revolut n26 nickel qonto lydia sumeria paypal wero paylib sumup zettle leetchi lyf stripe payplug alma klarna oney
cofidis cetelem sofinco floa franfinance younited fnac darty boulanger amazon cdiscount rakuten vinted leboncoin ebay aliexpress temu shein zalando ikea conforama castorama decathlon intersport zara mango etam jennyfer
lidl aldi auchan carrefour monoprix franprix intermarche leclerc picard casino cora biocoop naturalia sephora nocibe marionnaud yves-rocher action gifi netflix spotify deezer disney apple google microsoft
adobe steam nintendo playstation blablacar uber bolt lime deliveroo flixbus ouigo easyjet ryanair transavia airbnb booking abritel foncia nexity citya orpi century21 laforet guy-hoquet visale loca-pass urssaf dgfip pajemploi cesu ircantec cnav
cultura ticketmaster ugc pathe mk2 basicfit fitness doctolib alan harmonie nike adidas courir celio jules kiabi undiz mcdonald mcdonalds quick starbucks subway kfc domino dominos chronopost colissimo mondial relay ups dhl`);
// ces enseignes sont aussi des noms de famille ou des prénoms : à côté d'un prénom ou d'une civilité, un nom
const NAMELIKE = set('leclerc picard boulanger casino marcel jules alan april alma zara celio jennyfer lime cora');
// des enseignes qui ont un nom de personne, ou plusieurs mots
const PHRASES = `air france|france travail|france televisions|la poste|la banque postale|banque postale|banque populaire|caisse d epargne|credit agricole|credit mutuel|societe generale|credit lyonnais|pole emploi|action logement
e leclerc|leroy merlin|yves rocher|alain afflelou|jean louis david|franck provost|marie blachere|louis vuitton|hugo boss|paul smith|michael kors|tommy hilfiger|calvin klein|ralph lauren|christian dior|marc orian|julien d orcel
jacques dessange|camille albane|guy hoquet|stephane plaza|pierre et vacances|pierre vacances|pierre herme|leon de bruxelles|victor hugo|jules verne|jean jaures|thomas cook|marie claire|jean moulin|charles de gaulle|louise michel|marie curie|mr bricolage|monsieur bricolage|dr martens|monsieur cuisine|madame figaro
burger king|foot locker|pull bear|pull and bear|grand frais|grand optical|super u|hyper u|just eat|uber eats|too good to go|maisons du monde|bureau vallee|nature et decouvertes|jardiland|mondial relay|free mobile|bouygues telecom|red by sfr|canal plus|h m|c a
google play|google one|prime video|disney plus|apple store|epic games|basic fit|fitness park|keep cool|big mamma|le bon coin|total energies|vinci autoroutes|trade republic|direct assurance|direct energie|carte bleue|visa|san marina|sainte marie`
  .split(/[|\n]/).map((x) => x.split(' '));

// des mots courants d'une dépense : jamais un nom de famille répandu ici (petit, grand, blanc, fontaine, marchand…)
const COMMON = set(`
virement virements vir remboursement remboursements rembourse rembourser remb rbt loyer loyers pret prets dette dettes avance avances caution pension pensions salaire salaires don dons cagnotte paiement paiements prelevement prelevements prlv achat achats
interne internes recu recus emis entrant sortant instantane permanent perm inst sepa mensuel mensuelle mensualite trimestre trimestriel annuel annuelle hebdomadaire compte comptes joint commun commune courant epargne livret livrets pel cel ldd ldds lep pea bourse bourses placement assurance vie
facture factures frais charge charges provision regularisation depot garantie echeance solde total part parts partie moitie reste acompte arrhes participation cotisation cotisations contribution indemnite indemnites prime primes aide aides allocation allocations
apl retraite chomage alimentaire impot impots taxe taxes amende timbre timbres note notes ticket tickets billet billets place places entree entrees carte cartes bon cheque cheques especes liquide retrait commission
janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre lundi mardi mercredi jeudi vendredi samedi dimanche matin midi soir nuit hier semaine semaines mois annee an ans jour jours week end weekend ete hiver automne printemps noel paques
repas resto restau restaurant dejeuner diner brunch gouter petit-dejeuner pizza pizzas burger tacos kebab sushi sushis cafe cafes the biere bieres verre verres apero aperos boisson boissons bouteille vin vins alcool pain sandwich sandwichs glace glaces gateau gateaux chocolat fromage fromages viande legumes fruits
courses course supermarche marche epicerie nourriture alimentation cantine self traiteur snack livraison commande commandes colis achat article articles
train trains bus metro tram tramway avion avions vol vols taxi vtc trajet trajets transport transports covoiturage velo velos trottinette voiture voitures auto moto scooter essence gasoil carburant plein peage peages parking autoroute location louer permis reparation revision pneus controle technique
voyage voyages vacances sejour hotel hotels camping gite airbnb appartement appart maison studio chambre chambres colocation coloc bail locataire proprietaire quittance logement logements residence meuble meubles demenagement travaux bricolage jardin
eau gaz electricite chauffage internet box mobile telephone forfait forfaits abonnement abonnements assurances mutuelle
medecin docteur dentiste kine pharmacie medicaments ordonnance lunettes optique consultation sante soin soins hopital osteopathe psy
cinema cine film concert concerts festival spectacle theatre musee expo match foot football rugby tennis basket natation piscine danse yoga musique escalade ski judo gym sport sports salle licence club jeu jeux console livre livres manga mangas bd magazine journal cours stage stages
ecole lycee college universite inscription scolarite scolaire etudiant etudiante etudiants etudes fournitures rentree sortie sorties formation examen concours
cadeau cadeaux anniversaire anniv mariage naissance bapteme fete fetes enterrement garcon fille evjf evg soiree soirees commun fleurs bouquet
vetement vetements chaussures baskets pull pantalon robe veste manteau tshirt shirt maillot sac bijou bijoux coiffeur coiffure parfum maquillage
ordinateur ordi pc clavier souris casque ecouteurs chargeur cable imprimante machine laver lave linge vaisselle frigo four micro ondes aspirateur lit matelas table chaise chaises canape lampe outil outils
baby sitting babysitting garde menage nounou enfant enfants bebe chien chat animaux veterinaire croquettes
ami amis amie amies famille parents maman papa mere pere frere soeur cousin cousine tante oncle mamie papi grand-mere grands coloc collegue collegues copain copine groupe tous tout toute nous moi toi lui elle eux
nouveau nouvelle nouveaux ancien ancienne premier premiere dernier derniere deuxieme double simple gros grosse petite petites grande divers diverse autre autres depense depenses argent euros euro ma mon trop percu erreur annulation annule retour retours
paris lyon marseille toulouse nice nantes montpellier strasbourg bordeaux lille rennes reims toulon grenoble dijon angers nimes annecy chambery geneve londres madrid barcelone rome berlin bruxelles centre gare
la le les restante restant retard rappel loisir loisirs shopping boutique magasin occasion neuf achete paye regle prochain prochaine passe passee bancaire bancaires banque operation numero`);
const OWED = /(?<![a-z])(?:virements?|vir|rembours\w*|remb|rbt|loyers?|prets?|prete|dettes?|avances?|cautions?|pensions?|salaires?|dons?|cagnottes?|cotisations?|participations?|doit|dois|paypal|lydia|sumeria|wero|paylib|sumup|zettle|leetchi|lyf|cadeaux?|anniv\w*|avec|part|moitie)(?![a-z])/;
const QUALITY = set('instantane instantanee inst immediat permanent perm sepa recu recue emis emise europeen en votre faveur web internet ponctuel automatique auto programme differe occasionnel bancaire wero par mobile app compte tiers beneficiaire');

/** Les mots d'un texte, chacun avec sa place et son genre */
function read(text, { strict = false } = {}) {
  const list = [...text.matchAll(/[\p{L}\p{M}][\p{L}\p{M}\d]*/gu)].map((m) => ({ at: m.index, end: m.index + m[0].length, raw: m[0], w: fold(m[0]) }));
  const upper = (t) => /^\p{Lu}/u.test(t.raw);
  const cased = !strict && list.some((t, i) => i && upper(t) && /\p{Ll}/u.test(t.raw)); // des majuscules : un mot sans elle n'est pas un nom
  const known = (t) => FIRST.has(t.w);
  list.forEach((t, i) => {
    const before = text[t.at - 1] || ' ';
    if (t.k) return; // dans une enseigne de plusieurs mots
    const p = PHRASES.find((x) => x.every((w, n) => list[i + n]?.w === w));
    if (p) { p.forEach((w, n) => { list[i + n].k = 'K'; }); return; }
    const alone = t.w === 'm' ? t.raw === 'M' && !/[&'’\d]/.test(before) && /^(?:\.|\s|$)/.test(text.slice(t.end)) : t.w === 'me' || t.w === 'pr' ? upper(t) : true;
    if (CIVIL.has(t.w) && alone && list[i + 1]) t.k = 'C';
    else if (known(t)) t.k = 'F';
    else if (LINK.has(t.w)) t.k = 'P';
    else if (PREP.has(t.w) || AND.has(t.w)) t.k = t.w === 'sa' && t.raw === 'SA' && i > 1 ? 'G' : 'S';
    else if (BRAND.has(t.w)) t.k = 'K';
    else if (FIRM.has(t.w)) t.k = 'G';
    else if (COMMON.has(t.w) || COMMON.has(t.w.replace(/[sx]$/, '')) || /\d/.test(t.w)) t.k = 'B';
    else if (saidGenres(t.w).length) t.k = saidGenres(t.w)[0].shop ? 'K' : 'B';
    else t.k = 'U';
    if (t.k === 'U' && cased && !upper(t)) t.low = true;
  });
  const near = (i, kinds) => [list[i - 1], list[i + 1]].some((x) => x && kinds.includes(x.k) && !x.low);
  list.forEach((t, i) => {
    if (MAYBE_FIRST.has(t.w) && !(t.k === 'K' && !NAMELIKE.has(t.w))) { t.k = near(i, ['U', 'F']) || list[i - 1]?.k === 'C' ? 'F' : 'B'; t.maybe = true; }
    else if (t.k === 'K' && NAMELIKE.has(t.w) && near(i, strict ? ['F', 'C', 'U'] : ['F', 'C'])) t.k = 'U';
    else if (FIRST.has(t.w) && NAMELIKE.has(t.w) && !near(i, ['U', 'F', 'C'])) t.k = strict ? 'F' : 'K';
    // « Saint Martin » est un lieu, sauf dans un nom
    else if (/^(?:saint|sainte|st|ste)$/.test(t.w) && list[i + 1] && !['F', 'U', 'C'].includes(list[i - 1]?.k)) { t.k = 'B'; list[i + 1].k = 'B'; }
  });
  return list;
}
/** Le nom qui commence à ce mot : [début, fin[, et combien de mots il a (« Paul de la Plaine » : 2) */
function runAt(list, from, isName) {
  let end = from + 1;
  let count = 1;
  for (let i = end; i < list.length; i++) {
    if (list[i].k === 'P') continue;
    if (!isName(list[i], i)) break;
    end = i + 1;
    count++;
  }
  return { from, end, count };
}
const nice = (raw) => (raw.length > 1 && raw === raw.toUpperCase() ? raw[0] + raw.slice(1).toLowerCase() : raw);
/** Le prénom d'un nom : un prénom connu qui n'est pas aussi un nom de famille d'abord ; '' si aucun n'est connu */
function firstIn(words, text) {
  const all = words.filter((t) => t.k === 'F');
  const best = all.find((t) => !ALSO_LAST.has(t.w) && !t.maybe) || all.find((t) => !t.maybe) || all[0];
  if (!best) return '';
  const next = words[words.indexOf(best) + 1];
  return nice(best.raw) + (next?.k === 'F' && text.slice(best.end, next.at) === '-' ? '-' + nice(next.raw) : ''); // Jean-Pierre
}
/** Le prénom d'une personne que l'utilisateur a nommée lui-même ; '' si rien ne le dit */
function firstName(name) {
  const text = String(name || '').trim();
  const list = read(text, { strict: true });
  for (const t of list) if (FIRST.has(t.w) || MAYBE_FIRST.has(t.w)) t.k = 'F';
  return firstIn(list, text);
}

const VIR = /^\s*(?:un\s+)?(?:virements?|vir|vrt)(?![\p{L}\p{M}])[\s.:/-]*/iu;
const CUT = /(?<![\p{L}\p{M}])(?:r[ée]f(?:[ée]rence)?|ident|mandat|motif|iban|bic|libell[ée]|objet|message)(?![\p{L}\p{M}]).*$/iu;
const isTransfer = (text) => VIR.test(String(text || ''));
// le nom écrit après « virement » : ses mots, sans « instantané », « SEPA », « de »…
function payee(text) {
  const rest = text.replace(VIR, '').replace(CUT, '');
  const list = read(rest, { strict: true });
  let link = '';
  let i = 0;
  for (; i < list.length; i++) {
    const { w, k } = list[i];
    if (k === 'K' && !QUALITY.has(w)) break;
    if (PREP.has(w)) link = /^(?:de|du|des|d|par|from)$/.test(w) ? 'de' : 'à';
    else if (!QUALITY.has(w)) break;
  }
  return { rest, list: list.slice(i), link };
}
/** Un virement (libellé de la banque, ou dépense qui commence par « virement ») → ce que l'assistant en lit. income : reçu ou payé */
function transfer(text, { income } = {}) {
  const s = String(text || '').slice(0, 300).replace(/\s+/g, ' ').trim();
  const { rest, list, link } = payee(s);
  const isName = (t) => t.k === 'F' || t.k === 'U';
  const way = link || (income == null ? '' : income ? 'de' : 'à');
  const say = (who) => `Virement ${way === 'de' && /^[aeiouyàâéèêëîïôûh]/i.test(who) ? 'd\'' : way && way + ' '}${who}`;
  if (!CUT.test(s) && list.every((t) => ['B', 'K', 'G', 'P', 'S'].includes(t.k)) && list.length) return s; // rien d'une personne
  // une enseigne d'abord : ses mots, et un seul mot inconnu contre un mot d'entreprise (« Martin Immobilier »)
  const lead = [];
  for (let i = 0; i < list.length;) {
    const t = list[i];
    if (t.k === 'B' && lead.some((x) => x.k === 'K' || x.k === 'G')) break; // après une enseigne, le motif
    if (['K', 'G', 'B'].includes(t.k) || (t.k === 'P' && ['K', 'G'].includes(list[i + 1]?.k))) { lead.push(t); i++; continue; }
    if (!isName(t)) break;
    const run = runAt(list, i, isName);
    if (run.count > 1 || !(list[i - 1]?.k === 'G' || list[i + 1]?.k === 'G')) break;
    lead.push(t);
    i++;
  }
  const word = (t) => (t.k === 'B' ? t.raw.toLowerCase() : t.raw.length < 5 || t.raw !== t.raw.toUpperCase() ? t.raw : nice(t.raw));
  if (lead.some((t) => t.k === 'K' || t.k === 'G')) return say(lead.map(word).join(' '));
  const at = list.findIndex((t) => isName(t) || t.k === 'C');
  if (at >= 0) {
    if (list[at].k === 'C') {
      const after = list.slice(at).findIndex((t) => t.k !== 'C' && t.k !== 'S' && t.k !== 'P');
      const name = after < 0 ? '' : firstIn(list.slice(at + after, runAt(list, at + after, isName).end), rest);
      return say(name || CIVIL_FR[list[at].w] || list[at].raw);
    }
    const name = firstIn(list.slice(at, runAt(list, at, isName).end), rest);
    if (name) return say(name);
  }
  return lead.length && lead.every((t) => t.k === 'B') ? `Virement ${lead.map(word).join(' ')}` : 'Un virement';
}
/** Le nom entier d'un virement, à couper partout ailleurs ; '' si ce n'est pas une personne */
function wholeName(text) {
  const { rest, list } = payee(String(text || '').replace(/\s+/g, ' ').trim());
  const at = list.findIndex((t) => t.k !== 'C');
  if (at < 0 || !['F', 'U'].includes(list[at].k) || list[at + 1]?.k === 'G') return '';
  const run = runAt(list, at, (t) => t.k === 'F' || t.k === 'U');
  // deux mots, trois avec deux prénoms : la suite est peut-être déjà le motif
  const names = list.slice(at, run.end).filter((t) => t.k !== 'P');
  const last = names[Math.min(names.length, names[0].k === 'F' && names[1]?.k === 'F' ? 3 : 2) - 1];
  return names.length > 1 ? rest.slice(list[at].at, last.end) : '';
}

/** Un texte de dépense ou de groupe, sans nom de famille */
function redact(text) {
  const s = String(text || '').slice(0, 300).replace(/\s+/g, ' ').trim();
  if (isTransfer(s)) return transfer(s);
  const list = read(s);
  const owed = OWED.test(fold(s));
  // un mot sans majuscule n'est un nom que contre un prénom, dans un texte d'argent rendu ou prêté
  const isName = (t, i) => t.k === 'F' || (t.k === 'U' && (!t.low || (owed && (list[i - 1]?.k === 'F' || list[i + 1]?.k === 'F'))));
  const cuts = [];
  for (let i = 0; i < list.length;) {
    const t = list[i];
    if (t.k === 'C') {
      let j = i + 1;
      while (j < list.length && (list[j].k === 'C' || (list[j].k === 'S' && list[j + 1]?.k === 'C'))) j++; // « M. et Mme »
      while (list[j]?.k === 'P') j++;
      // le mot d'après est le nom, même s'il existe aussi comme mot courant ou enseigne ; pas « Docteur consultation »
      const own = list[j] && list[j].k !== 'S' && !list[j].low && !(list[j].k === 'B' && !/^\p{Lu}/u.test(list[j].raw));
      if (!own && list[j]?.k !== 'F' && !(list[j]?.k === 'U')) { i = j; continue; }
      const run = runAt(list, j, (x) => x.k === 'F' || x.k === 'U');
      const name = firstIn(list.slice(j, run.end), s);
      cuts.push(name ? { at: t.at, end: list[run.end - 1].end, by: name } : { at: list[j - 1].k === 'P' ? list[i].end : list[j - 1].end + (s[list[j - 1].end] === '.' ? 1 : 0), end: list[run.end - 1].end, by: '' });
      i = run.end;
      continue;
    }
    if (!isName(t, i)) { i++; continue; }
    const run = runAt(list, i, isName);
    const words = list.slice(i, run.end);
    const sure = words.some((x) => x.k === 'F' && !x.maybe);
    if (run.count > 1 && (owed || sure)) {
      const name = firstIn(words, s);
      let from = i;
      if (!name) while (from > 0 && ['P', 'S'].includes(list[from - 1].k)) from--; // « à », « de » n'ont plus de suite
      cuts.push({ at: list[from].at, end: list[run.end - 1].end, by: name });
    }
    i = run.end;
  }
  let out = s;
  for (const c of cuts.reverse()) out = out.slice(0, c.at) + c.by + out.slice(c.end);
  return cuts.length ? out.replace(/\(\s*\)/g, '').replace(/\s+/g, ' ').replace(/\s+([,.;)])/g, '$1').replace(/^[\s,;:.\-–—/]+|[\s,;:\-–—/]+$/g, '').trim() : s;
}

module.exports = { redact, transfer, isTransfer, wholeName, firstName, FIRST, COMMON, BRAND, FIRM };
