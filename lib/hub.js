// Plusieurs personnes sur le même serveur : chacune a son propre Cortex (son utilisateur Linux, son dossier de
// notes, ses comptes, sa clé des secrets, son port : scripts/vm/add-user.sh). Ce petit aiguillage écoute à la place
// de Cortex (l'adresse que Tailscale sert) et envoie chaque visite au Cortex de la personne choisie, retenue dans un
// cookie. Il ne lit ni ne garde rien d'autre : la connexion (mot de passe, code à 6 chiffres) reste celle de
// chaque Cortex. La liste des personnes n'est jamais montrée : on tape son identifiant.
// config : { users: { <nom>: { port, label } } } (/etc/cortex/hub.json, scripts/vm/cortex-hub.js)
'use strict';
const http = require('http');
const net = require('net');

const COOKIE = 'cortex_hub';
const OWNER_PORT = 4750; // le Cortex du propriétaire de la VM (add-user.sh)
const NAME = /^[a-z][a-z0-9-]{1,30}$/;
const cookieOf = (req, name) => {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
};
const norm = (s) => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9-]/g, '');

const PAGE = (err = '') => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Cortex</title>
<style>:root{color-scheme:dark;--bg:#15122a;--card:#1f1a3b;--line:#443c70;--fg:#f1effb;--fg2:#c0bada;--accent:#b9aeff;--on-accent:#17122f;--err:#ff9fb6}
@media (prefers-color-scheme: light){:root{color-scheme:light;--bg:#ebe9f5;--card:#fff;--line:#cbc6e0;--fg:#1b1730;--fg2:#4f4968;--accent:#4a3ac7;--on-accent:#fff;--err:#b3204f}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:16px}
form{width:100%;max-width:340px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:28px 24px}h1{margin:0 0 4px;font-size:22px}h1 span{color:var(--accent)}
p{margin:0 0 18px;color:var(--fg2);font-size:13.5px}input{width:100%;padding:11px 12px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:var(--fg);font:inherit}
button{width:100%;margin-top:12px;padding:11px;border:0;border-radius:9px;background:var(--accent);color:var(--on-accent);font:inherit;font-weight:600}.err{color:var(--err);font-size:13px;margin-top:10px;min-height:18px}</style></head>
<body><form method="post" action="/hub/choose"><h1><span>✦</span> Cortex</h1><p>Ce serveur accueille plusieurs personnes. Quel est ton Cortex ?</p>
<input name="user" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Ton nom sur ce serveur" autofocus required><button type="submit">Continuer</button><div class="err">${err}</div></form></body></html>`;

function createHub({ config }) {
  const userOf = (req) => {
    const name = cookieOf(req, COOKIE);
    const u = name && NAME.test(name) ? config().users?.[name] : null;
    return u && Number.isInteger(u.port) ? { name, ...u } : null;
  };
  const named = (name, owner) => {
    if (name === null) return owner() || null;
    const u = NAME.test(name) && Object.hasOwn(config().users || {}, name) ? config().users[name] : null;
    return u && Number.isInteger(u.port) ? { name, ...u } : null;
  };
  const secure = (req) => (String(req.headers['x-forwarded-proto'] || '').includes('https') || /\.ts\.net(:\d+)?$/i.test(String(req.headers.host || '')) ? '; Secure' : '');
  // toujours une adresse d'origine : un Cortex ne prend jamais une visite aiguillée pour une demande de son propre PC
  const forwarded = (req) => {
    const h = { ...req.headers };
    h['x-forwarded-for'] = h['x-forwarded-for'] || String(req.socket.remoteAddress || 'hub');
    h['x-cortex-hub'] = '1';
    return h;
  };
  const page = (res, status, html, extra = {}) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'", ...extra }); res.end(html); };

  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://hub').pathname;
    if (p === '/hub/choose' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        const name = norm(new URLSearchParams(body).get('user'));
        if (!NAME.test(name) || !config().users?.[name]) return page(res, 200, PAGE('Personne de ce nom sur ce serveur.'));
        res.writeHead(303, { Location: '/', 'Set-Cookie': `${COOKIE}=${encodeURIComponent(name)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${400 * 86400}${secure(req)}`, 'Cache-Control': 'no-store' });
        res.end();
      });
      return;
    }
    if (p === '/hub/choose') return page(res, 200, PAGE());
    // changer de personne : le choix oublié, et la session de l'autre Cortex avec (même adresse, même cookie)
    if (p === '/hub/switch') {
      res.writeHead(303, { Location: '/hub/choose', 'Set-Cookie': [`${COOKIE}=; Path=/; Max-Age=0`, 'cortex_session=; Path=/; Max-Age=0'], 'Cache-Control': 'no-store' });
      return res.end();
    }
    // le retour de la banque (lib/bank-door.js) : au propriétaire, seul à en avoir une, même dans un navigateur qui n'a
    // rien choisi ; jamais au Cortex d'une autre personne
    // le raccourci de Siri (lib/siri.js) n'a pas de cookie : son adresse porte le nom choisi (?u=), sinon le
    // propriétaire ; c'est la clé de l'iPhone, vérifiée par ce Cortex, qui ouvre ou non
    const owner = () => Object.values(config().users || {}).find((x) => x.port === OWNER_PORT);
    const u = p === '/banque/retour' ? owner() : p === '/api/siri/ask' ? named(new URL(req.url, 'http://hub').searchParams.get('u'), owner) : userOf(req);
    if (p === '/hub/me') { res.writeHead(u ? 200 : 404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(u ? { user: u.name, label: u.label || u.name } : { error: 'aucun' })); }
    if (!u) {
      if (p.startsWith('/api/') || p.startsWith('/file/')) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: 'Choisis ton Cortex.', hub: true })); }
      res.writeHead(302, { Location: '/hub/choose', 'Cache-Control': 'no-store' });
      return res.end();
    }
    const up = http.request({ host: '127.0.0.1', port: u.port, method: req.method, path: req.url, headers: forwarded(req) }, (r) => {
      res.writeHead(r.statusCode, r.headers); // plusieurs Set-Cookie : gardés (un tableau)
      r.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) page(res, 502, PAGE(`Le Cortex de ${u.label || u.name} ne répond pas pour l'instant.`)); else res.destroy(); });
    req.pipe(up);
  });
  // WebSocket (si un Cortex en ouvre) : même aiguillage
  server.on('upgrade', (req, sock, head) => {
    const u = userOf(req);
    if (!u) return sock.destroy();
    const up = net.connect(u.port, '127.0.0.1', () => {
      const h = forwarded(req);
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      if (head?.length) up.write(head);
      sock.pipe(up).pipe(sock);
    });
    up.on('error', () => sock.destroy());
    sock.on('error', () => up.destroy());
  });
  return server;
}

module.exports = { createHub, norm, NAME };
