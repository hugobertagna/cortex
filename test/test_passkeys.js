// Les clés d'accès (lib/passkeys.js) : enregistrement et connexion vérifiés pour le nom d'hôte de la requête (l'adresse
// ts.net de Tailscale), défi, origine et site refusés quand ils ne sont pas les bons.
'use strict';
const assert = require('assert');
const env = require('./env');
const [repo] = env.args;
const passkeys = require(repo + '/lib/passkeys');
const { authenticator } = require('./fakes/authenticator');

const host = 'vm.tailnet.ts.net';
const req = { headers: { host, 'x-forwarded-proto': 'https' } };
const origin = `https://${host}`;

(async () => {
  const phone = authenticator({ rpId: host, origin });
  const opts = await passkeys.registrationOptions('hugo', [], req);
  assert.strictEqual(opts.rp.id, host);
  assert.strictEqual(opts.rp.name, 'Cortex');
  assert.strictEqual(opts.authenticatorSelection.userVerification, 'required');
  assert.ok(opts.challenge);
  // une réponse pour un autre défi : refusée
  assert.strictEqual(await passkeys.verifyRegistration(phone.register({ challenge: 'autre' }), opts.challenge, req), null);
  // une autre origine (page piégée) : refusée
  assert.strictEqual(await passkeys.verifyRegistration(phone.register(opts, 'https://evil.example'), opts.challenge, req), null);
  const key = await passkeys.verifyRegistration(phone.register(opts), opts.challenge, req);
  assert.ok(key && key.id === phone.id && typeof key.publicKey === 'string' && key.counter === 0);

  // connexion
  const ticket = { challenge: 'Y2hhbGxlbmdlLWRlLXRlc3QtMTIzNDU2Nzg5MA', passkeys: [key.id] };
  const ao = passkeys.authenticationOptions(ticket, req);
  assert.deepStrictEqual(ao, { challenge: ticket.challenge, rpId: host, allowCredentials: [{ id: key.id, type: 'public-key' }], userVerification: 'required', timeout: 120000 });
  const ok = await passkeys.verifyAuthentication(phone.sign(ticket.challenge), key, ticket.challenge, req);
  assert.deepStrictEqual(ok, { id: key.id, counter: 1 });
  assert.strictEqual(await passkeys.verifyAuthentication(phone.sign('autre-defi'), key, ticket.challenge, req), null, 'mauvais défi');
  assert.strictEqual(await passkeys.verifyAuthentication(phone.sign(ticket.challenge, 'https://evil.example'), key, ticket.challenge, req), null, 'mauvaise origine');
  // une autre clé (autre téléphone) ne passe pas pour la nôtre
  const other = authenticator({ rpId: host, origin });
  const forged = other.sign(ticket.challenge); forged.id = key.id; forged.rawId = key.id;
  assert.strictEqual(await passkeys.verifyAuthentication(forged, key, ticket.challenge, req), null, 'signature d\'une autre clé');
  console.log('passkeys: OK');
})().catch((e) => { console.error(e); process.exit(1); });
