// Les sauvegardes du serveur (lib/backup.js) : chiffrées avec la clé des secrets, sans ce qui se retélécharge,
// restaurées avec le seul mot de passe (la clé enveloppée gardée à côté), les 14 dernières gardées.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const { MasterKey } = require(repo + '/lib/master-key');
const { Backup, restore } = require(repo + '/lib/backup');

(async () => {
  const base = fs.mkdtempSync(path.join(scratch, 'backup-'));
  const data = path.join(base, 'data');
  const dest = path.join(base, 'coffre', '.cortex-serveur', 'sauvegardes');
  fs.mkdirSync(path.join(data, 'chats'), { recursive: true });
  fs.mkdirSync(path.join(data, 'mail'), { recursive: true });
  fs.writeFileSync(path.join(data, 'chats', 'c1.json'), '{"title":"Conversation secrète"}');
  fs.writeFileSync(path.join(data, 'deduce.json'), '{"seen":["a"]}');
  fs.writeFileSync(path.join(data, 'mail', 'box.json'), 'copie des mails, retéléchargeable');
  const mk = new MasterKey({ dir: data });
  let now = Date.parse('2026-12-15T10:00:00Z');
  const b = new Backup({ dataDir: data, destDir: dest, masterKey: mk, now: () => now });
  assert.deepStrictEqual(b.run(), { skipped: 'locked' }, 'verrouillé : pas de clé, rien');
  await mk.unlock('mot de passe');
  const r = b.run();
  assert.strictEqual(r.files, 3, 'chats, deduce et master-key.json, pas la copie des mails');
  const raw = fs.readFileSync(path.join(dest, '2026-12-15.cortexbak'));
  assert.ok(!raw.includes(Buffer.from('secrète')) && !raw.includes(Buffer.from('seen')), 'chiffrée');
  assert.ok(fs.existsSync(path.join(dest, 'master-key.json')), 'la clé enveloppée à côté');
  assert.strictEqual(b.status().latest, '2026-12-15');
  assert.ok(Math.abs(b.status().latestAt - fs.statSync(path.join(dest, '2026-12-15.cortexbak')).mtimeMs) < 1, 'la date du dernier fichier, pour le carnet de santé après un redémarrage');

  // restaurer sur une VM neuve : le mot de passe ouvre la clé gardée à côté
  const fresh = path.join(base, 'neuve');
  fs.mkdirSync(fresh);
  fs.copyFileSync(path.join(dest, 'master-key.json'), path.join(fresh, 'master-key.json'));
  const mk2 = new MasterKey({ dir: fresh });
  await assert.rejects(() => mk2.unlock('faux'), /incorrect/);
  await mk2.unlock('mot de passe');
  const back = restore(mk2.key, path.join(dest, '2026-12-15.cortexbak'), fresh);
  assert.strictEqual(back.files, 3);
  assert.strictEqual(fs.readFileSync(path.join(fresh, 'chats', 'c1.json'), 'utf8'), '{"title":"Conversation secrète"}');
  assert.ok(!fs.existsSync(path.join(fresh, 'mail')));
  // un fichier abîmé est refusé
  const bad = Buffer.from(raw); bad[bad.length - 1] ^= 1;
  fs.writeFileSync(path.join(base, 'abime.cortexbak'), bad);
  assert.throws(() => restore(mk2.key, path.join(base, 'abime.cortexbak'), fresh));

  // les 14 dernières seulement
  for (let i = 1; i <= 16; i++) { now += 24 * 3600e3; b.run(); }
  assert.strictEqual(b.list().length, 14);
  assert.strictEqual(b.list()[0], '2026-12-18.cortexbak');
  console.log('backup: OK');
})().catch((e) => { console.error(e); process.exit(1); });
