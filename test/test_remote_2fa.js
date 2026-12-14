// La connexion à distance en deux étapes (lib/remote.js) : identifiant + mot de passe, puis code à 6 chiffres,
// code de récupération (une seule fois chacun) ou clé d'accès. Sans second facteur réglé, la connexion d'un seul
// coup reste celle des PC ; le mode serveur l'exige (requireSecond).
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'remote-2fa-'));
const { Remote } = require(repo + '/lib/remote');
const totp = require(repo + '/lib/totp');
const PW = 'mot de passe du serveur';
// secrets factices : on vérifie seulement qu'ils passent par protect/unprotect
const box = { protect: async (s) => 'x:' + Buffer.from(s).toString('base64'), unprotect: async (e) => Buffer.from(e.slice(2), 'base64').toString() };

(async () => {
  let now = 1_800_000_000_000;
  const r = new Remote({ dir: path.join(base, 'a'), now: () => now, secrets: box });
  await r.setPassword(PW);
  // PC : sans second facteur, la connexion d'un seul coup (jeton) comme avant
  assert.strictEqual(typeof await r.login(PW, '1.1.1.1'), 'string');

  // identifiant + second facteur
  r.setUser('hugo');
  const secret = await r.totpStart();
  assert.match(secret, /^[A-Z2-7]{32}$/);
  await assert.rejects(r.totpConfirm('000000'), /code/i, 'un mauvais code ne règle rien');
  const recovery = await r.totpConfirm(totp.code(secret, now));
  assert.strictEqual(recovery.length, 10);
  assert.ok(recovery.every((c) => /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(c)));
  assert.ok(!fs.readFileSync(path.join(base, 'a', 'remote.json'), 'utf8').includes(secret), 'le secret TOTP est chiffré');
  assert.ok(!fs.readFileSync(path.join(base, 'a', 'remote.json'), 'utf8').includes(recovery[0]), 'codes de récupération hachés');
  assert.deepStrictEqual(r.status().second, { totp: true, passkeys: 0, recovery: 10 });

  // mauvais identifiant + bon mot de passe : refusé comme un mauvais mot de passe
  assert.strictEqual(await r.login(PW, '2.2.2.2', '', { user: 'autre' }), null);
  // bon couple : pas de jeton, une étape de plus
  const first = await r.login(PW, '2.2.2.2', '', { user: 'Hugo ' });
  assert.strictEqual(typeof first, 'object');
  assert.strictEqual(first.step, 'second');
  assert.ok(first.ticket && !first.token);
  // TOTP juste : le jeton
  const tok = await r.secondFactor(first.ticket, { totp: totp.code(secret, now) }, '2.2.2.2');
  assert.strictEqual(typeof tok, 'string');
  assert.ok(r.verify(tok));
  assert.strictEqual(await r.secondFactor(first.ticket, { totp: totp.code(secret, now) }, '2.2.2.2'), null, 'un ticket ne sert qu\'une fois');

  // ticket périmé (6 min)
  const t2 = await r.login(PW, '3.3.3.3', '', { user: 'hugo' });
  now += 6 * 60_000;
  assert.strictEqual(await r.secondFactor(t2.ticket, { totp: totp.code(secret, now) }, '3.3.3.3'), null);

  // code de récupération : une fois, pas deux (Review Focus 3)
  const t3 = await r.login(PW, '4.4.4.4', '', { user: 'hugo' });
  assert.strictEqual(typeof await r.secondFactor(t3.ticket, { recovery: recovery[0].toUpperCase() }, '4.4.4.4'), 'string');
  const t4 = await r.login(PW, '4.4.4.4', '', { user: 'hugo' });
  assert.strictEqual(await r.secondFactor(t4.ticket, { recovery: recovery[0] }, '4.4.4.4'), null);
  assert.strictEqual(r.status().second.recovery, 9);

  // les échecs du second facteur comptent dans le frein : 5 ratés, puis pause
  now += 10 * 60_000;
  for (let i = 0; i < 4; i++) {
    const t = await r.login(PW, '5.5.5.5', '', { user: 'hugo' });
    assert.strictEqual(await r.secondFactor(t.ticket, { totp: '000000' }, '5.5.5.5'), null);
  }
  const t5 = await r.login(PW, '5.5.5.5', '', { user: 'hugo' });
  await r.secondFactor(t5.ticket, { totp: '000000' }, '5.5.5.5');
  await assert.rejects(r.login(PW, '5.5.5.5', '', { user: 'hugo' }), (e) => e.status === 429);

  // clés d'accès : ajoutées et retrouvées par leur id ; le compteur suit
  r.addPasskey({ id: 'cred1', publicKey: 'pk', counter: 0, name: 'iPhone' });
  assert.strictEqual(r.status().second.passkeys, 1);
  assert.strictEqual(r.passkey('cred1').name, 'iPhone');
  const t6 = await r.login(PW, '6.6.6.6', '', { user: 'hugo' });
  assert.ok(t6.challenge, 'un défi pour la clé d\'accès');
  assert.strictEqual(r.ticketChallenge(t6.ticket), t6.challenge);
  const tok6 = await r.secondFactor(t6.ticket, { passkey: { id: 'cred1', counter: 3 } }, '6.6.6.6');
  assert.strictEqual(typeof tok6, 'string');
  assert.strictEqual(r.passkey('cred1').counter, 3);

  // mode serveur : sans second facteur réglé, pas de connexion du tout
  const s = new Remote({ dir: path.join(base, 'b'), now: () => now, secrets: box, requireSecond: true });
  await s.setPassword(PW);
  await assert.rejects(s.login(PW, '7.7.7.7'), /second facteur|code/i);

  // tout persiste (redémarrage)
  const again = new Remote({ dir: path.join(base, 'a'), now: () => now, secrets: box });
  assert.deepStrictEqual(again.status().second, { totp: true, passkeys: 1, recovery: 9 });
  console.log('remote 2fa: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
