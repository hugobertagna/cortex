// Le secret local : un jeton aléatoire tiré à chaque lancement du serveur, exigé de toute requête de ce PC
// (127.0.0.1) vers /api/* et /file/*. Sans lui, un autre compte Windows du même PC, ou n'importe quel programme
// local, aurait le terminal intégré et toutes les données. Les appareils à distance gardent leur cookie de
// session (lib/remote.js).
// - la page : un cookie HttpOnly SameSite=Strict, posé par l'application (electron/main.js) avant d'ouvrir la
//   fenêtre, ou par l'adresse d'ouverture à usage unique que `npm run serve` affiche (/?k=…) ;
// - mcp.js (l'assistant, ou un client MCP de l'utilisateur) : l'en-tête X-Cortex-Token, lu dans un fichier des
//   données locales de ce PC (~/.cortex/data/local-auth/<port>.token, réservé à l'utilisateur), réécrit à chaque
//   lancement.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const HEADER = 'x-cortex-token';
const cookieName = (port) => `cortex_local_${Number(port) || 0}`; // un nom par port : les cookies ne distinguent pas les ports
const newSecret = () => crypto.randomBytes(32).toString('base64url');
const base = () => process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex', 'data');
const tokenFile = (port) => path.join(base(), 'local-auth', `${Number(port) || 0}.token`);

// égalité en temps constant (les deux côtés hachés : même longueur)
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const h = (s) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

function cookieOf(req, name) {
  const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  try { return m ? decodeURIComponent(m[1]) : null; } catch { return null; }
}

// le jeton qu'une requête présente : l'en-tête (mcp.js), sinon le cookie (la page)
const presented = (req, port) => (typeof req.headers[HEADER] === 'string' ? req.headers[HEADER] : null) || cookieOf(req, cookieName(port));
const verify = (req, port, token) => same(presented(req, port), token);

// le cookie de la page : de session (aucune date), pour ce PC seulement
const setCookie = (port, token) => `${cookieName(port)}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/`;

function writeToken(port, token) {
  const file = tokenFile(port);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, token, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* Windows : le dossier du profil est déjà réservé à l'utilisateur */ }
  return file;
}
// à l'arrêt : le fichier part, s'il est encore le nôtre (un autre lancement a pu le réécrire)
function removeToken(port, token) {
  try { if (fs.readFileSync(tokenFile(port), 'utf8').trim() === token) fs.unlinkSync(tokenFile(port)); } catch { /* déjà parti */ }
}
// le jeton du serveur à cette adresse (CORTEX_API_URL), lu dans son fichier ; null s'il n'y en a pas
function readToken(apiUrl) {
  try {
    const port = new URL(apiUrl).port;
    return fs.readFileSync(tokenFile(port), 'utf8').trim() || null;
  } catch { return null; }
}
// les en-têtes que mcp.js ajoute à chaque appel au serveur
function authHeaders(apiUrl) {
  const t = readToken(apiUrl);
  return t ? { 'X-Cortex-Token': t } : {};
}
// fetch() qui ajoute X-Cortex-Token aux appels pour lesquels tokenFor(adresse) donne un jeton (mcp.js : le serveur
// de CORTEX_API_URL ; l'application : son serveur), et rien aux autres adresses
function authFetch(plain, tokenFor) {
  return (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : String(input?.url || '');
    const token = tokenFor(url);
    if (!token) return plain(input, init);
    const headers = new Headers(init.headers || (typeof input === 'object' && input?.headers) || undefined);
    if (!headers.has(HEADER)) headers.set(HEADER, token);
    return plain(input, { ...init, headers });
  };
}

module.exports = { HEADER, cookieName, newSecret, same, cookieOf, presented, verify, setCookie, tokenFile, writeToken, removeToken, readToken, authHeaders, authFetch };
