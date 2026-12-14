// Clés d'accès (WebAuthn, Face ID / empreinte) de la connexion à distance, vérifiées par @simplewebauthn/server.
// Le site (rpId) est le nom d'hôte de la requête : l'adresse ts.net de Tailscale, en https. Une clé enregistrée pour
// cette adresse ne sert qu'à elle. Les clés gardées par lib/remote.js : { id, publicKey (base64url), counter }.
'use strict';
const { generateRegistrationOptions, verifyRegistrationResponse, verifyAuthenticationResponse } = require('@simplewebauthn/server');

const TIMEOUT = 120000;
const hostOf = (req) => String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
const originOf = (req) => {
  // tailscale serve ne sert qu'en HTTPS : une adresse *.ts.net l'est, même sans X-Forwarded-Proto
  const host0 = String(req.headers.host || '').toLowerCase().split(':')[0];
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (host0.endsWith('.ts.net') ? 'https' : 'http');
  return `${proto}://${String(req.headers.host || '').toLowerCase()}`;
};

async function registrationOptions(user, existing, req) {
  return generateRegistrationOptions({
    rpName: 'Cortex', rpID: hostOf(req), userName: String(user || 'cortex'), attestationType: 'none', timeout: TIMEOUT,
    excludeCredentials: existing.map((k) => ({ id: k.id, type: 'public-key' })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
}

// la nouvelle clé { id, publicKey, counter }, ou null si la réponse n'est pas la bonne
async function verifyRegistration(response, challenge, req) {
  try {
    const v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: originOf(req), expectedRPID: hostOf(req), requireUserVerification: true });
    if (!v.verified) return null;
    const c = v.registrationInfo.credential;
    return { id: c.id, publicKey: Buffer.from(c.publicKey).toString('base64url'), counter: c.counter };
  } catch { return null; }
}

// ticket : { challenge, passkeys: [id] } rendu par Remote.login
function authenticationOptions(ticket, req) {
  return { challenge: ticket.challenge, rpId: hostOf(req), allowCredentials: ticket.passkeys.map((id) => ({ id, type: 'public-key' })), userVerification: 'required', timeout: TIMEOUT };
}

// { id, counter } si la signature est celle de cette clé pour ce défi, null sinon
async function verifyAuthentication(response, key, challenge, req) {
  try {
    const v = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: originOf(req), expectedRPID: hostOf(req), requireUserVerification: true,
      credential: { id: key.id, publicKey: new Uint8Array(Buffer.from(key.publicKey, 'base64url')), counter: key.counter || 0 },
    });
    return v.verified ? { id: key.id, counter: v.authenticationInfo.newCounter } : null;
  } catch { return null; }
}

module.exports = { registrationOptions, verifyRegistration, authenticationOptions, verifyAuthentication, originOf };
