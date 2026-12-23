// Les appels à Enable Banking, et eux seuls : https vers un hôte fixe, certificat vérifié avec les autorités livrées dans
// Node, TLS 1.2 au moins, aucun proxy, aucune redirection suivie, réponses de taille et de durée bornées. Lecture
// seulement : ce qui n'est pas dans PERMIS est refusé avant de partir, et aucun paiement n'y figure.
// Doc : https://enablebanking.com/docs/api/reference/
'use strict';
const crypto = require('crypto');
const https = require('https');
const tls = require('tls');
const { Refus } = require('./erreur');

// fixe : ni option, ni variable d'environnement ; service.js n'en donne pas d'autre (les essais passent `net`)
const LIVE = Object.freeze({ host: 'api.enablebanking.com', port: 443, servername: 'api.enablebanking.com', ca: tls.rootCertificates });
const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT = 120e3;
const ID = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const isId = (s) => typeof s === 'string' && new RegExp(`^${ID}$`).test(s);

const PERMIS = Object.freeze([
  /^GET \/application$/, /^GET \/aspsps$/, /^POST \/auth$/, /^POST \/sessions$/,
  new RegExp(`^DELETE /sessions/${ID}$`), new RegExp(`^GET /accounts/${ID}/transactions$`),
]);

const ENDED = "L'accord avec ta banque est terminé : relie-la de nouveau.";
const BANK = 'Ta banque ne répond pas bien en ce moment. Cortex réessaiera.';
const REFUSED = "Enable Banking refuse l'accès : vérifie l'identifiant de ton application, le certificat déposé, et qu'elle est active sur leur site.";
const LIMIT = 'Trop de lectures : ta banque en limite le nombre par jour. Réessaie dans 6 heures.';
const ERRORS = {
  EXPIRED_SESSION: ['ended', ENDED], REVOKED_SESSION: ['ended', ENDED], CLOSED_SESSION: ['ended', ENDED], SESSION_DOES_NOT_EXIST: ['ended', ENDED], WRONG_SESSION_STATUS: ['ended', ENDED],
  ASPSP_RATE_LIMIT_EXCEEDED: ['limit', LIMIT],
  ASPSP_ERROR: ['bank', BANK], ASPSP_TIMEOUT: ['bank', BANK],
  ASPSP_PSU_ACTION_REQUIRED: ['bank', 'Ta banque attend une action de ta part : va sur son site ou son appli, puis réessaie.'],
  ASPSP_ACCOUNT_NOT_ACCESSIBLE: ['ended', "Ta banque ne donne plus accès à ce compte : relie-la de nouveau."],
  ACCOUNT_DOES_NOT_EXIST: ['ended', 'Compte introuvable chez Enable Banking : relie ta banque de nouveau.'],
  NO_ACCOUNTS_ADDED: ['refused', "Aucun compte lié à ton application : sur le site d'Enable Banking, « Activate by linking accounts »."],
  WRONG_TRANSACTIONS_PERIOD: ['period', "Ta banque ne donne pas d'opérations aussi anciennes."],
  REDIRECT_URI_NOT_ALLOWED: ['refused', "L'adresse de retour n'est pas celle notée dans ton application Enable Banking."],
  WRONG_AUTHORIZATION_CODE: ['expired', "La réponse de la banque n'est plus acceptée : recommence « Relier »."],
  EXPIRED_AUTHORIZATION_CODE: ['expired', 'La réponse de la banque a expiré : recommence « Relier ».'],
  ACCESS_DENIED: ['refused', REFUSED],
};
const BY_STATUS = { 401: ['refused', REFUSED], 403: ['refused', REFUSED], 408: ['bank', BANK], 429: ['limit', LIMIT] };

// ce qui, dans l'environnement, affaiblirait TLS, chargerait du code ou écrirait des secrets dans le journal : les noms
// seulement. service.js refuse de démarrer s'il y en a.
const UNSAFE = ['NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS', 'NODE_OPTIONS', 'NODE_DEBUG', 'NODE_DEBUG_NATIVE', 'NODE_PATH', 'NODE_USE_SYSTEM_CA', 'NODE_V8_COVERAGE',
  'OPENSSL_CONF', 'OPENSSL_MODULES', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'SSLKEYLOGFILE', 'LD_PRELOAD', 'LD_LIBRARY_PATH'];
const unsafe = (env, execArgv) => [...UNSAFE.filter((k) => env[k] !== undefined), ...execArgv.map((a) => a.split('=')[0])];

// jeton signé par la clé : fait à chaque appel, valable 5 minutes, jamais gardé
function token(key, application, now) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(now / 1000);
  const start = `${b64({ typ: 'JWT', alg: 'RS256', kid: application })}.${b64({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 300 })}`;
  return `${start}.${crypto.sign('sha256', Buffer.from(start), key).toString('base64url')}`;
}

function request({ net, method, path, headers, body, timeout }) {
  return new Promise((resolve, reject) => {
    const agent = new https.Agent({ keepAlive: false, maxCachedSessions: 0 }); // à soi : ni proxy, ni réglage commun
    const fail = (code, message) => { clearTimeout(timer); reject(new Refus(code, message)); req.destroy(); };
    const req = https.request({
      host: net.host, port: net.port, servername: net.servername, ca: net.ca, agent, method, path, headers,
      rejectUnauthorized: true, minVersion: 'TLSv1.2', checkServerIdentity: tls.checkServerIdentity, autoSelectFamilyAttemptTimeout: 2500,
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400) return fail('redirect', "Enable Banking a voulu m'envoyer vers une autre adresse : refusé.");
      if (Number(res.headers['content-length']) > MAX_BYTES) return fail('format', TOO_BIG);
      const chunks = [];
      let size = 0;
      res.on('data', (d) => { size += d.length; if (size > MAX_BYTES) fail('format', TOO_BIG); else chunks.push(d); });
      res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }); });
      res.on('error', () => fail('network', NETWORK));
    });
    // la durée entière, pas le silence : une réponse au compte-gouttes s'arrête aussi
    const timer = setTimeout(() => fail('timeout', 'Enable Banking met trop de temps à répondre. Cortex réessaiera.'), timeout);
    req.on('error', (e) => (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO|ALTNAME|EPROTO|ISSUER/.test(String(e.code))
      ? fail('tls', "Le certificat du site n'est pas celui d'Enable Banking, ou la connexion n'est pas sûre : rien n'a été envoyé.")
      : fail('network', NETWORK)));
    req.end(body);
  });
}
const NETWORK = 'Enable Banking ne répond pas. Cortex réessaiera.';
const TOO_BIG = "Réponse d'Enable Banking bien trop grosse : refusée.";
const UNREADABLE = "Réponse illisible d'Enable Banking.";

function createApi({ key, application, now = Date.now, net = LIVE, timeout = TIMEOUT }) {
  return async function call(method, path, { params, body } = {}) {
    if (!PERMIS.some((r) => r.test(`${method} ${path}`)) || /[\r\n]/.test(method + path)) throw new Refus('forbidden', "Appel non prévu : refusé, rien n'est parti.");
    const q = new URLSearchParams(Object.entries(params ?? {}).filter(([, v]) => v != null)).toString();
    const text = body === undefined ? undefined : JSON.stringify(body);
    const headers = { Accept: 'application/json', Authorization: `Bearer ${token(key, application, now())}`, ...(text === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }) };
    const res = await request({ net, method, path: path + (q && '?' + q), headers, body: text, timeout });
    let data = null;
    try { data = JSON.parse(res.text); } catch { /* illisible */ }
    if (res.status >= 200 && res.status < 300) {
      if (data && typeof data === 'object') return data;
      if (method === 'DELETE') return {};
      throw new Refus('format', UNREADABLE);
    }
    // seul un code connu est lu : le texte d'une erreur peut contenir des données du compte
    const known = typeof data?.error === 'string' && Object.hasOwn(ERRORS, data.error) ? ERRORS[data.error] : null;
    throw new Refus(...(known || BY_STATUS[res.status] || (res.status >= 500 ? ['service', 'Enable Banking est en panne. Cortex réessaiera.'] : ['service', 'Enable Banking a refusé la demande.'])));
  };
}

module.exports = { createApi, isId, unsafe, LIVE, PERMIS };
