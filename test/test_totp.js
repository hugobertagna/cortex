// Les codes à 6 chiffres (TOTP, RFC 6238) du second facteur de la connexion à distance : lib/totp.js.
'use strict';
const assert = require('assert');
const env = require('./env');
const [repo] = env.args;
const totp = require(repo + '/lib/totp');

// vecteurs de la RFC 6238 (SHA-1, secret ASCII « 12345678901234567890 »), sur 6 chiffres
const S = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
assert.strictEqual(totp.code(S, 59 * 1000), '287082');
assert.strictEqual(totp.code(S, 1111111109 * 1000), '081804');
assert.strictEqual(totp.code(S, 1234567890 * 1000), '005924');
// une fenêtre de ±1 pas de 30 s, pas plus
const t = 1234567890 * 1000;
assert.ok(totp.check(S, totp.code(S, t), t));
assert.ok(totp.check(S, totp.code(S, t - 30_000), t), 'le pas précédent passe');
assert.ok(totp.check(S, totp.code(S, t + 30_000), t), 'le pas suivant passe');
assert.ok(!totp.check(S, totp.code(S, t - 90_000), t), 'trois pas avant : refusé');
assert.ok(!totp.check(S, '', t) && !totp.check(S, 'abcdef', t) && !totp.check(S, '1234567', t), 'formats faux refusés');
assert.ok(totp.check(S, ' 005 924 ', t), 'espaces tolérés');
// un secret neuf : base32, 20 octets (32 caractères), différent à chaque fois
const a = totp.secret();
assert.match(a, /^[A-Z2-7]{32}$/);
assert.notStrictEqual(a, totp.secret());
assert.strictEqual(totp.uri(a, 'hugo'), `otpauth://totp/Cortex:hugo?secret=${a}&issuer=Cortex&algorithm=SHA1&digits=6&period=30`);
console.log('totp: OK');
