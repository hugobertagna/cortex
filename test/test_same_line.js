// « Trier tout seul ce qui est sûr » : deux lignes du profil qui se répètent avec une autre forme (ordre, ponctuation, début
// de phrase, mot intercalé, préposition, mot qui nuance) vont en question à Claude (lib/same-line.js, lib/profile-sort.js).
// Ce qui changerait le fait (nombre, date, montant, nom, négation, personne, fait terminé, résumé Moi) n'est jamais demandé,
// et reste même si Claude dit oui à tout. Paires inventées, faux Claude.
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'same-'));
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');
const { ProfileSorter } = require(repo + '/lib/profile-sort');
const { covers, agrees } = require(repo + '/lib/same-line');

// la même chose, dite autrement : [ce qui est différent, la ligne qui part, celle qui reste, les mots à retrouver]
const SHAPES = [
  ['ordre', 'Développe Brico en Python', 'Brico : outil en Python que je développe pour le garage'],
  ['ordre', "J'utilise Figma et Blender", "J'utilise Blender et Figma pour mes maquettes"],
  ['coupure', 'Je joue de la basse dans un groupe', 'Je joue de la basse, surtout du jazz, dans un groupe'],
  ['coupure', 'Mon vélo Corvo sert au trajet', 'Mon vélo Corvo (gris) sert au trajet'],
  ['début', 'Club de robotique au gymnase', 'Vie du quartier : club de robotique au gymnase'],
  ['début', 'Je lis des polars', 'Côté lecture, plutôt le soir : je lis des polars'],
  ['deux mots de plus', 'Je construis un drone', 'Je construis surtout chez moi un petit drone'],
  ['nom intercalé', 'Je construis un drone', 'Je construis avec Arduino un drone'],
  ['nombre et ce qu\'il compte', "J'ai 3 imprimantes", "J'ai 3 petites imprimantes au garage"],
  ['préposition', 'Je prends le tram à Vaise', 'Je prends le tram de Vaise'],
  ['nuance ailleurs', 'Je développe Brico', 'Je développe Brico, prévu en version web après'],
  ['nuance ailleurs', "J'apprends le piano", "J'apprends le piano seul, quand la maison est vide"],
  ['passé ailleurs', "J'apprends le piano", "J'apprends le piano. Un cours existait au collège"],
  ['ordre, un mot changé', 'Je crée Brico en Python', 'En Python, je développe Brico', { crée: 'développe' }],
];
// [ce qui changerait, la ligne qui part, celle qui reste] : jamais demandé
const TRAPS = [
  ['date', 'Judo le mardi au gymnase', 'Au gymnase, judo le jeudi'],
  ['date', 'Bac de français le 12 juin', 'Le 14 juin, bac de français'],
  ['montant', 'Mon forfait coûte 12 €', 'Mon forfait, chez Zed, coûte 15 €'],
  ['montant', 'Ma box coûte 20 €', 'Ma box coûte 25 €, mon forfait 20 €'],
  ['ce que le nombre compte', "J'ai 20 ans", "J'ai 20 vélos depuis 3 ans"],
  ['nom', 'Je travaille le bois avec Zoé', 'Au garage, je travaille le bois'],
  ['nom en tête', 'Brico est écrit en Python', 'Écrit en Python, Potager est mon projet'],
  ['adresse', 'Mon mail est zoe@exemple.fr', 'Pour écrire : mon mail est leo@exemple.fr'],
  ['ne … plus', 'Je fais du judo', 'Je ne fais plus de judo'],
  ['ne … plus', 'Je fais du judo', 'Au gymnase, je ne fais plus de judo'],
  ['ne … pas', 'Je ne mange pas de noix', 'Le matin, je mange des noix'],
  ['frère', 'Je joue de la basse', 'Mon frère et moi : je chante, il joue de la basse'],
  ['frère', 'Mon frère joue de la basse', 'Dans le groupe, je joue de la basse'],
  ['ancien emploi', 'Je travaille chez Zed', "J'ai travaillé chez Zed"],
  ['ancien emploi', 'Je travaille chez Zed', 'Je travaille à la mairie, ancien emploi chez Zed'],
  ['ancien emploi', 'Je travaille chez Zed', 'Je travaillais chez Zed, au stock'],
  ['ancien emploi', 'Je suis moniteur de voile', "J'étais moniteur de voile au club nautique"],
  ['fait terminé', 'Je développe Brico', 'Je développe Brico, puis je l\'ai abandonné'],
  ['vendu', "J'ai une moto Corvo", 'Vendu : la moto Corvo que j\'ai'],
  ['doute', "J'ai le permis bateau", "Cet été, j'ai peut-être le permis bateau"],
  ['limite', 'Je loue un box', 'Je loue un box jusqu\'en mai'],
  ['envie', 'Je fais du surf', 'Un jour, je voudrais que je fais du surf'],
  ['nuance perdue', 'Je lis seulement des polars', 'Le soir, je lis des polars'],
  ['trop de mots absents', 'Je fabrique des étagères solides pour la cave', 'Au garage, je fabrique des radios'],
];
const at = (text, note = 'Moi/Vie') => ({ note, section: 'À retenir', text });

function rules() {
  for (const [what, gone, kept, mots] of SHAPES) {
    const c = covers(at(gone), at(kept));
    assert.strictEqual(c.verdict, 'ask', `${what} : « ${gone} » / « ${kept} »`);
    assert.deepStrictEqual(c.words, Object.keys(mots || {}), what);
    // tout, rien ne manque, chaque mot cité ; au moindre manque, non
    const yes = { tout: true, manque: '', mots: mots || {} };
    assert.strictEqual(agrees(c, yes), true, what);
    for (const no of [{ ...yes, tout: false }, { ...yes, manque: 'le lieu' }, { tout: true, mots: mots || {} }, { ...yes, tout: 'oui' }, null]) assert.strictEqual(agrees(c, no), false, `${what} ${JSON.stringify(no)}`);
  }
  for (const [what, gone, kept] of TRAPS) {
    const c = covers(at(gone), at(kept));
    assert.strictEqual(c.verdict, 'no', `${what} : « ${gone} » / « ${kept} »`);
    assert.ok(c.why, `${what} : la raison est dite`);
    assert.strictEqual(agrees(c, { tout: true, manque: '', mots: {} }), false);
  }
  // le résumé Moi ne perd pas une ligne pour une fiche, même dans un autre ordre
  assert.strictEqual(covers(at(SHAPES[0][1], 'Moi'), at(SHAPES[0][2])).verdict, 'no');
  // ce qui nuance dans la ligne gardée est montré à Claude
  assert.deepStrictEqual(covers(at('Je développe Brico'), at('Je développe Brico, prévu en version web après')).check, ['prévu', 'après']);
}

let n = 0;
function world(pairs, claude) {
  const root = path.join(base, 'v' + ++n);
  fs.mkdirSync(path.join(root, 'Moi'), { recursive: true });
  const text = `# Vie\n\n${pairs.map(([, gone, kept], i) => `## Cas ${i}\n- ${gone}\n- ${kept}\n`).join('\n')}`;
  fs.writeFileSync(path.join(root, 'Moi', 'Vie.md'), text);
  const p = new Profile(new Vault(root).scan());
  const asked = [];
  const S = new ProfileSorter(p.vault, p, { dir: path.join(base, 's' + n), complete: async (o) => {
    if (!/Paires/.test(o.prompt)) return '[]';
    asked.push(o.prompt);
    return JSON.stringify([...o.prompt.matchAll(/^(R\d+) : « (.*?) » → « (.*?) »/gm)].map(([, pair, gone, kept]) => ({ pair, ...claude(gone, kept) })));
  } });
  for (const [, fact, keeps] of pairs) p.suggest({ section: 'Doublon', fact, fiche: 'Vie', replaces: fact, remove: true, keeps, reason: 'x', origin: 'tri' });
  return { S, p, asked, text, read: () => fs.readFileSync(path.join(root, 'Moi', 'Vie.md'), 'utf8') };
}
const removed = (run) => (run?.items || []).filter((x) => x.did === 'removed').length;

async function whole() {
  // une phrase une seule fois dans le jeu : chaque carte trouve sa ligne
  const once = (list) => list.filter(([, gone], i) => list.findIndex((x) => x[1] === gone) === i);
  const shapes = once(SHAPES);
  const traps = once(TRAPS).filter(([, gone]) => !shapes.some((x) => x[1] === gone));
  const mots = (gone) => SHAPES.find((x) => x[1] === gone)?.[3] || {};
  // Claude dit oui à tout : les formes partent, aucun piège n'est même demandé
  let w = world([...shapes, ...traps], (gone) => ({ tout: true, manque: '', mots: mots(gone) }));
  const cards = w.p.suggestions.length;
  let run = await w.S.auto({ full: true });
  assert.strictEqual(w.asked.length, 1, 'une seule question');
  assert.strictEqual(removed(run), shapes.length);
  for (const [what, gone, kept] of traps) assert.ok(w.read().includes(`- ${gone}\n- ${kept}\n`) && !w.asked[0].includes(`« ${gone} » →`), what);
  assert.strictEqual(w.p.suggestions.length, cards - shapes.length, 'les autres cartes restent');
  const said = `${shapes.length} sur ${shapes.length} formes parties, ${traps.length} pièges sur ${traps.length} restés`;
  // journalisé, et tout revient
  assert.strictEqual(w.p.journal.filter((e) => e.kind === 'supprimé').length, shapes.length);
  assert.strictEqual(w.S.undo(run.id).undone, shapes.length);
  assert.strictEqual(w.read(), w.text);

  // Claude dit ce qui manque, ou « non » : rien ne part, et ce n'est pas redemandé sans fin
  for (const a of [{ tout: false, manque: 'le lieu', mots: {} }, { tout: true, manque: 'peut-être le lieu', mots: {} }]) {
    w = world(shapes, () => a);
    run = await w.S.auto({ full: true });
    assert.deepStrictEqual([removed(run), w.read(), w.asked.length], [0, w.text, 1]);
    await w.S.auto({ full: true });
    assert.strictEqual(w.asked.length, 1);
  }
  // la ligne gardée change pendant la question : les refus nets sont revus après la réponse
  w = world([SHAPES[0]], () => { fs.writeFileSync(path.join(base, 'v' + n, 'Moi', 'Vie.md'), w.text.replace('garage', 'garage de mon frère')); return { tout: true, manque: '', mots: {} }; });
  assert.strictEqual(removed(await w.S.auto({ full: true })), 0);
  return said;
}

(async () => {
  rules();
  console.log(`même ligne: ${await whole()}. OK`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
