// Changer le texte d'une tâche (POST /api/tasks/edit, editTask de lib/tasks.js) : seul le texte change ; la case, la
// date, ⏫, « faite le », les étiquettes et les liens restent ; une ligne changée ailleurs n'est jamais écrasée.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const T = require(repo + '/lib/tasks');

(async () => {
  const root = fs.mkdtempSync(path.join(scratch, 'tasks-edit-'));
  const file = path.join(root, 'Tâches.md');
  const put = (...lines) => { fs.writeFileSync(file, lines.join('\r\n')); return new Vault(root).scan(); };
  const edit = (raw, text) => { const v = put('# Tâches', '', raw, ''); T.editTask(v, { note: 'Tâches', line: 2, raw, text }); return fs.readFileSync(file, 'utf8').split('\r\n')[2]; };

  // ce qui n'est pas le texte reste, à l'identique
  assert.strictEqual(edit('- [ ] Apeler Paul 📅 2026-12-24', 'Appeler Paul'), '- [ ] Appeler Paul 📅 2026-12-24');
  assert.strictEqual(edit('  * [x] Rendre ⏫ 📅 2026-12-20 ✅ 2026-12-19 #devoir #maths', 'Rendre le DM'), '  * [x] Rendre le DM ⏫ 📅 2026-12-20 ✅ 2026-12-19 #devoir #maths');
  assert.strictEqual(edit('1. [ ] 📆 2026-12-20 Lire', 'Relire'), '1. [ ] Relire 📆 2026-12-20');
  // un lien reste un lien tant que son texte est là
  assert.strictEqual(edit('- [ ] Relire [[Cours/Chapitre 3|le chapitre]] et [[Candide]]', 'Finir le chapitre et Candide'), '- [ ] Finir [[Cours/Chapitre 3|le chapitre]] et [[Candide]]');
  assert.strictEqual(edit('- [ ] Voir [[Art]] avec **Léa**', 'Voir Artémis avec Léa'), '- [ ] Voir Artémis avec **Léa**', 'jamais au milieu d\'un mot');
  // le texte tapé n'ajoute ni seconde date, ni étiquette en double, ni HTML, ni image, ni ligne
  assert.strictEqual(edit('- [ ] A 📅 2026-12-24 #maths', 'B 📅 2027-01-01 ✅ 2027-01-01 #maths'), '- [ ] B #maths 📅 2026-12-24');
  assert.strictEqual(edit('- [ ] A', 'B ![x](https://pirate.io/a.png)\n- [ ] C <img src=x>'), '- [ ] B [x](https://pirate.io/a.png) - [ ] C');
  assert.strictEqual(edit('- [ ] A ⏫', 'A'), '- [ ] A ⏫', 'rien de changé');

  // le texte vide ou trop long
  const v = put('# Tâches', '', '- [ ] A 📅 2026-12-24', '- [ ] B');
  const ref = { note: 'Tâches', line: 2, raw: '- [ ] A 📅 2026-12-24' };
  for (const text of ['', '   ', '📅 2027-01-01', undefined]) assert.throws(() => T.editTask(v, { ...ref, text }), /Écris le texte/);
  assert.throws(() => T.editTask(v, { ...ref, text: 'x'.repeat(1001) }), /1 000/);
  // la ligne a changé ailleurs : refusé, rien d'écrit ; seulement déplacée : retrouvée
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => T.editTask(v, { ...ref, raw: '- [ ] Autre', text: 'Z' }), (e) => e.status === 409);
  assert.throws(() => T.editTask(v, { ...ref, note: 'Rien', text: 'Z' }), (e) => e.status === 404);
  assert.throws(() => T.editTask(v, { note: 'Tâches', line: 0, raw: '# Tâches', text: 'Z' }), /pas une tâche/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  assert.deepStrictEqual(T.editTask(v, { ...ref, line: 9, text: 'Z' }), { note: 'Tâches', line: 2, raw: '- [ ] Z 📅 2026-12-24' });

  // par la route
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  const post = async (body, h = {}) => { const r = await fetch(srv.url + '/api/tasks/edit', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  try {
    const b = { note: 'Tâches', line: 3, raw: '- [ ] B', text: 'B bis' };
    assert.strictEqual((await post(b, { 'X-Cortex-Chat': 'c1' })).status, 403);
    assert.deepStrictEqual(await post(b), { status: 200, ok: true, note: 'Tâches', line: 3, raw: '- [ ] B bis' });
    assert.strictEqual((await post(b)).status, 409, 'la ligne vue par la page n\'est plus la bonne');
    assert.match(fs.readFileSync(file, 'utf8'), /- \[ \] B bis/);
  } finally { srv.close(); srv.server.closeAllConnections?.(); }
  console.log('tasks edit OK');

})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 1500).unref());
