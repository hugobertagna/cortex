// Un faux authentificateur WebAuthn (une clé d'accès de téléphone) pour les tests : une clé P-256, des réponses
// d'enregistrement (attestation « none ») et de connexion signées comme le ferait un iPhone.
'use strict';
const crypto = require('crypto');
const { isoCBOR, isoBase64URL } = require('@simplewebauthn/server/helpers');

const b64u = (b) => Buffer.from(b).toString('base64url');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();

function authenticator({ rpId, origin }) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = crypto.randomBytes(16);
  let counter = 0;
  const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
  const client = (type, challenge, o = origin) => Buffer.from(JSON.stringify({ type, challenge, origin: o, crossOrigin: false }));
  return {
    id: b64u(credId),
    register(options, o) {
      const head = Buffer.concat([sha256(Buffer.from(rpId)), Buffer.from([0x45]), Buffer.alloc(4)]);
      const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
      const authData = Buffer.concat([head, Buffer.alloc(16), len, credId, Buffer.from(cose)]);
      const att = isoCBOR.encode(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
      return { id: b64u(credId), rawId: b64u(credId), type: 'public-key', clientExtensionResults: {},
        response: { clientDataJSON: b64u(client('webauthn.create', options.challenge, o)), attestationObject: b64u(att), transports: ['internal'] } };
    },
    sign(challenge, o) {
      counter += 1;
      const c = Buffer.alloc(4); c.writeUInt32BE(counter);
      const authData = Buffer.concat([sha256(Buffer.from(rpId)), Buffer.from([0x05]), c]);
      const cd = client('webauthn.get', challenge, o);
      const signature = crypto.sign('sha256', Buffer.concat([authData, sha256(cd)]), privateKey);
      return { id: b64u(credId), rawId: b64u(credId), type: 'public-key', clientExtensionResults: {},
        response: { clientDataJSON: b64u(cd), authenticatorData: b64u(authData), signature: b64u(signature) } };
    },
  };
}
module.exports = { authenticator, isoBase64URL };
