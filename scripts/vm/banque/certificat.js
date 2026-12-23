// La clé RSA du service et son certificat autosigné, équivalents aux deux commandes openssl de la doc d'Enable Banking
// (https://enablebanking.com/docs/api/reference/). Node sait lire un certificat X.509, pas en créer : on écrit ici le
// strict nécessaire en DER. La clé naît ici et ne va que dans le coffre ; le certificat n'a rien de secret.
'use strict';
const crypto = require('crypto');
const { promisify } = require('util');

const DAY = 864e5;
const VALID_DAYS = 365; // comme l'exemple de la doc

function tlv(type, ...parts) {
  const body = Buffer.concat(parts);
  let size = [body.length];
  if (body.length > 127) {
    const bytes = [];
    for (let n = body.length; n > 0; n >>= 8) bytes.unshift(n & 255);
    size = [128 | bytes.length, ...bytes];
  }
  return Buffer.concat([Buffer.from([type, ...size]), body]);
}
const hex = (s) => Buffer.from(s, 'hex');
const SEQ = 0x30;
const SET = 0x31;
const OCTETS = 0x04;
const OID = {
  sha256RSA: hex('06092a864886f70d01010b'), country: hex('0603550406'), organisation: hex('060355040a'), name: hex('0603550403'),
  constraints: hex('0603551d13'), keyId: hex('0603551d0e'),
};
// jusqu'en 2049 (UTCTime)
const time = (d) => tlv(0x17, Buffer.from(d.toISOString().replace(/\.\d+Z$/, 'Z').replace(/[-:T]/g, '').slice(2)));
const attribute = (oid, type, text) => tlv(SET, tlv(SEQ, oid, tlv(type, Buffer.from(text, 'utf8'))));

async function createCertificate(now = new Date()) {
  const { privateKey, publicKey } = await promisify(crypto.generateKeyPair)('rsa', { modulusLength: 4096 });
  const algorithm = tlv(SEQ, OID.sha256RSA, hex('0500'));
  const serial = crypto.randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40; // positif et sans zéro de tête
  // aucun nom de personne ni de machine : ce certificat est envoyé à Enable Banking
  const subject = tlv(SEQ, attribute(OID.country, 0x13, 'FR'), attribute(OID.organisation, 0x0c, 'Usage personnel'), attribute(OID.name, 0x0c, 'cortex-banque'));
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const id = crypto.createHash('sha1').update(spki).digest();
  const extensions = tlv(0xa3, tlv(SEQ,
    tlv(SEQ, OID.keyId, tlv(OCTETS, tlv(OCTETS, id))),
    tlv(SEQ, OID.constraints, hex('0101ff'), tlv(OCTETS, tlv(SEQ, hex('0101ff'))))));
  const start = new Date(Math.floor(now.getTime() / 1000) * 1000);
  const until = new Date(start.getTime() + VALID_DAYS * DAY);
  const body = tlv(SEQ, tlv(0xa0, hex('020102')), tlv(0x02, serial), algorithm, subject, tlv(SEQ, time(new Date(start.getTime() - 36e5)), time(until)), subject, spki, extensions);
  const der = tlv(SEQ, body, algorithm, tlv(0x03, hex('00'), crypto.sign('sha256', body, privateKey)));
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    certificate: `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`,
    until,
  };
}

module.exports = { createCertificate, VALID_DAYS };
