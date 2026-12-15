// La clé maîtresse du mode serveur (lib/master-key.js) : les secrets des comptes chiffrés par une clé tirée du mot de
// passe Cortex et gardée en mémoire seulement. Après un redémarrage, Cortex est verrouillé ; un mauvais mot de passe
// ne donne jamais de clé ; les relevés des comptes attendent la connexion sans écrire d'erreur.
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'master-key-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const { MasterKey } = require(repo + '/lib/master-key');
const PW = 'bon mot de passe 12';

(async () => {
  const dir = path.join(base, 'mk');
  const mk = new MasterKey({ dir });
  assert.strictEqual(mk.unlocked, false);
  await assert.rejects(mk.protect('x'), (e) => e.code === 'LOCKED', 'verrouillé avant la première connexion');
  await mk.unlock(PW);
  assert.strictEqual(mk.unlocked, true);
  const enc = await mk.protect('mot de passe gmail');
  assert.ok(enc.startsWith('mk1:'), enc);
  assert.ok(!enc.includes('gmail') && !Buffer.from(enc.slice(4), 'base64').toString('latin1').includes('gmail'), 'chiffré');
  assert.strictEqual(await mk.unprotect(enc), 'mot de passe gmail');
  assert.notStrictEqual(await mk.protect('mot de passe gmail'), enc, 'un vecteur neuf à chaque fois');
  const st = fs.statSync(path.join(dir, 'master-key.json'));
  if (process.platform !== 'win32') assert.strictEqual(st.mode & 0o777, 0o600);
  assert.ok(!fs.readFileSync(path.join(dir, 'master-key.json'), 'utf8').includes(PW));

  // redémarrage simulé : verrouillé, rien de lisible
  const again = new MasterKey({ dir });
  assert.strictEqual(again.unlocked, false);
  await assert.rejects(again.unprotect(enc), (e) => e.code === 'LOCKED');
  // un mauvais mot de passe ne déverrouille pas (Review Focus 2)
  await assert.rejects(again.unlock('mauvais mot de passe'));
  assert.strictEqual(again.unlocked, false);
  await again.unlock(PW);
  assert.strictEqual(await again.unprotect(enc), 'mot de passe gmail', 'même clé après redémarrage');
  // changer de mot de passe garde les secrets lisibles
  await again.rewrap('nouveau mot de passe 34');
  const third = new MasterKey({ dir });
  await assert.rejects(third.unlock(PW));
  await third.unlock('nouveau mot de passe 34');
  assert.strictEqual(await third.unprotect(enc), 'mot de passe gmail');
  third.lock();
  assert.strictEqual(third.unlocked, false);
  // repartir de zéro : n'importe quel mot de passe crée une nouvelle clé, l'ancien secret est illisible
  third.forget();
  await third.unlock('encore un autre mot de passe');
  await assert.rejects(third.unprotect(enc));

  // les secrets de Cortex passent par la clé maîtresse
  const secrets = require(repo + '/lib/secrets');
  const mk2 = new MasterKey({ dir: path.join(base, 'mk2') });
  secrets.useMasterKey(mk2);
  assert.strictEqual(secrets.locked(), true);
  await assert.rejects(secrets.protect('a'), (e) => e.code === 'LOCKED');
  await mk2.unlock(PW);
  assert.strictEqual(secrets.locked(), false);
  const e2 = await secrets.protect('secret');
  assert.ok(e2.startsWith('mk1:'));
  assert.strictEqual(await secrets.unprotect(e2), 'secret');

  // les relevés : verrouillé → mis de côté, sans erreur sur le compte (Review Focus 1) ; déverrouillé → ils repartent
  const { Accounts } = require(repo + '/lib/accounts');
  const vault = { root: path.join(base, 'vault'), items: new Map() };
  fs.mkdirSync(vault.root, { recursive: true });
  let synced = 0;
  const deps = { secrets, calendar: { fetchIcs: async () => { synced++; return []; }, parseIcs: () => [], windowRange: () => ({}) } };
  const acc = new Accounts(vault, { deps });
  const id = 'a1';
  acc._all = () => [{ id, type: 'ics', name: 'Cours', secret: e2 }];
  acc._update = (i, patch) => { acc.lastPatch = patch; };
  // « rester déverrouillé » : la clé relue au démarrage suivant ; décoché, verrouillé de nouveau
  const sealed = await mk2.protect('secret du compte');
  assert.strictEqual(mk2.kept, false);
  mk2.keep(true);
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(mk2.keepFile).mode & 0o777, 0o600, 'lisible par le service seul');
  const boot = new MasterKey({ dir: path.join(base, 'mk2') });
  assert.ok(boot.unlockFromKeep() && boot.unlocked, 'redémarré : déverrouillé sans mot de passe');
  assert.strictEqual(await boot.unprotect(sealed), 'secret du compte');
  mk2.keep(false);
  const boot2 = new MasterKey({ dir: path.join(base, 'mk2') });
  assert.ok(!boot2.unlockFromKeep() && !boot2.unlocked, 'décoché : verrouillé au redémarrage');
  const cold = new MasterKey({ dir: path.join(base, 'mk3') });
  assert.throws(() => cold.keep(true), /verrouillé/, 'jamais gardée sans avoir été ouverte');
  mk2.lock();
  const r = await acc.sync(id);
  assert.deepStrictEqual(r, { skipped: 'locked' });
  assert.strictEqual(acc.lastPatch, undefined, "aucune erreur écrite sur le compte");
  assert.strictEqual(synced, 0, 'rien relevé tant que verrouillé');
  console.log('master key: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
