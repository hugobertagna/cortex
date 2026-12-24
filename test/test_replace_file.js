// Remplacer un fichier d'un coup (lib/replace-file.js) : Windows refuse parfois un renommage pendant quelques millisecondes
// (EPERM : un antivirus ou l'indexation tient encore le fichier). Refus simulés, jamais laissés à la chance : une fois,
// sans fin, disque plein. Puis les numéros d'envoi (lib/once.js) : une note impossible → le mail ne part pas et la raison
// est dite ; un échec après l'envoi ne fait jamais croire qu'il n'est pas parti, ni partir un second.
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { replaceFile, replaceFileSoon } = require(repo + '/lib/replace-file');
const { Once } = require(repo + '/lib/once');
const { explain } = require(repo + '/public/errors');

const real = { renameSync: fs.renameSync, rename: fs.promises.rename, readFileSync: fs.readFileSync, writeFileSync: fs.writeFileSync };
const err = (code) => Object.assign(new Error(`${code}: refus simulé, rename 'a' -> 'b'`), { code });
// n refus de code, puis comme d'habitude ; rend le nombre d'essais
function refusing(code, n, f) {
  let tries = 0;
  const no = () => { if (++tries <= n) throw err(code); };
  fs.renameSync = (...a) => { no(); return real.renameSync(...a); };
  fs.promises.rename = async (...a) => { no(); return real.rename(...a); };
  const done = () => { Object.assign(fs, { renameSync: real.renameSync }); fs.promises.rename = real.rename; };
  let r;
  try { r = f(); } catch (e) { done(); throw e; }
  if (r?.then) return r.then(() => { done(); return tries; }, (e) => { done(); throw e; });
  done();
  return tries;
}
const ID = (n) => String(n).padStart(32, '0');

(async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'replace-'));
  const to = path.join(dir, 'a.json');
  const tmp = to + '.tmp';
  const set = () => { fs.writeFileSync(to, 'ancien'); fs.writeFileSync(tmp, 'nouveau'); };

  // ---------- le renommage ----------
  for (const [name, go] of [['sync', () => replaceFile(tmp, to)], ['async', () => replaceFileSoon(tmp, to, [1, 1, 1])]]) {
    for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
      set();
      assert.strictEqual(await refusing(code, 1, go), 2, `${name} ${code} : un nouvel essai suffit`);
      assert.strictEqual(fs.readFileSync(to, 'utf8'), 'nouveau');
      set();
      const t0 = Date.now();
      let tries = 0;
      await assert.rejects(async () => { await refusing(code, 1e9, () => { const r = go(); return r; }); }, (e) => { tries++; return e.code === code; });
      assert.ok(tries === 1 && Date.now() - t0 < 1000, `${name} ${code} : borné`);
      assert.strictEqual(fs.readFileSync(to, 'utf8'), 'ancien', `${name} ${code} : l'ancien fichier est resté entier`);
    }
    for (const code of ['ENOSPC', 'ENOENT', 'EXDEV']) {
      set();
      let tries = 0;
      const one = fs.renameSync; const oneP = fs.promises.rename;
      fs.renameSync = () => { tries++; throw err(code); }; fs.promises.rename = async () => { tries++; throw err(code); };
      await assert.rejects(async () => go(), (e) => e.code === code);
      fs.renameSync = one; fs.promises.rename = oneP;
      assert.strictEqual(tries, 1, `${name} ${code} : jamais réessayé`);
      assert.strictEqual(fs.readFileSync(to, 'utf8'), 'ancien');
    }
  }

  // ---------- les numéros d'envoi d'un mail ----------
  const box = (d) => { const mails = []; return { mails, once: new Once(d), send(id, more) { return this.once.send('mail', id, async () => { mails.push(id); await more?.(); return { sent: true }; }); } }; };
  const fresh = () => fs.mkdtempSync(path.join(scratch, 'once-'));
  {
    const b = box(fresh());
    await refusing('EPERM', 1, () => b.send(ID(1)));
    assert.deepStrictEqual(b.mails, [ID(1)], 'un refus d\'un instant : le mail part');
  }
  for (const [code, says, never] of [['EPERM', /Windows|empêche/, /disque plein/i], ['EACCES', /Windows|empêche/, /disque plein/i], ['ENOSPC', /disque est plein/i, /Windows|empêche/]]) {
    const d = fresh();
    const b = box(d);
    await b.send(ID(1));
    let said = '';
    await assert.rejects(refusing(code, 1e9, () => b.send(ID(2))), (e) => { said = e.message; return !e.unsure; });
    assert.match(said, /^Rien n'est parti/);
    assert.match(said, says); assert.doesNotMatch(said, never);
    assert.strictEqual(explain(said).message, said, 'la page montre cette phrase telle quelle');
    assert.deepStrictEqual(b.mails, [ID(1)], `${code} : numéro pas noté, mail pas parti`);
    await b.send(ID(2));
    assert.deepStrictEqual(b.mails, [ID(1), ID(2)], 'le même numéro ressert ensuite');
  }
  {
    // le mail est parti, puis plus rien ne s'écrit : c'est « envoyé », et jamais un second, même après un redémarrage
    const d = fresh();
    const b = box(d);
    const out = await b.send(ID(3), async () => { fs.renameSync = () => { throw err('EPERM'); }; });
    assert.strictEqual(out.sent, true, 'parti : dit parti');
    assert.strictEqual((await b.send(ID(3))).again, true);
    fs.renameSync = real.renameSync;
    const after = box(d);
    await assert.rejects(after.send(ID(3)), (e) => e.unsure === true && e.status === 409 && /peut-être déjà parti/.test(e.message));
    assert.deepStrictEqual([b.mails.length, after.mails.length], [1, 0]);
  }
  {
    // la liste des numéros ne se lit pas un instant : elle n'est ni crue vide ni écrasée
    const d = fresh();
    await box(d).send(ID(4));
    const b = box(d);
    fs.readFileSync = (f, ...a) => { if (String(f).endsWith('capture-once.json')) throw err('EBUSY'); return real.readFileSync(f, ...a); };
    await assert.rejects(b.send(ID(4)), /^Error: Rien n'est parti/);
    await assert.rejects(b.send(ID(5)), /^Error: Rien n'est parti/);
    const ran = await b.once.run('tâche', ID(6), async () => ({ ok: true }));
    assert.deepStrictEqual(ran, { ok: true }, 'une tâche s\'ajoute quand même');
    fs.readFileSync = real.readFileSync;
    assert.strictEqual((await b.send(ID(4))).again, true, 'relue : ce mail est connu');
    assert.strictEqual((await b.once.run('tâche', ID(6), async () => ({ ok: 'deux fois' }))).again, true);
    assert.deepStrictEqual(b.mails, []);
  }

  // ---------- personne n'écrit plus « fichier temporaire puis renommage » à la main ----------
  // déplacements d'un fichier de l'utilisateur, d'un mail ou d'un ancien cache : ce ne sont pas des remplacements
  const MOVES = { 'accounts.js': 1, 'bank-box.js': 1, 'groups.js': 1, 'history.js': 1, 'internal-copies.js': 1, 'pdf.js': 1, 'relay.js': 3, 'semantic.js': 1, 'spend-lots.js': 1, 'subscriptions-box.js': 1, 'tricount-cards.js': 1, 'tricount-write.js': 1, 'vault.js': 2, 'replace-file.js': 2 };
  const seen = {};
  for (const f of fs.readdirSync(path.join(repo, 'lib'), { recursive: true }).filter((x) => x.endsWith('.js'))) {
    const n = (fs.readFileSync(path.join(repo, 'lib', f), 'utf8').match(/fs\.(?:promises\.rename|renameSync)\(/g) || []).length;
    if (n) seen[f] = n;
  }
  assert.deepStrictEqual(seen, MOVES, 'un remplacement passe par lib/replace-file.js');
  console.log('replace file: OK');
})().catch((e) => { console.error(e); process.exit(1); });
