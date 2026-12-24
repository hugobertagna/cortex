// Ce que Cortex ajoute au client du service de la banque (lib/bank.js) : le retour de la banque après l'accord, le mot de
// passe Cortex vérifié avant d'être confié au service, et la page prévenue quand l'état change.
//
// Le retour (https://<serveur>/banque/retour?code=…&state=…) arrive SANS session : le cookie de Cortex est
// SameSite=Strict, un navigateur ne l'envoie pas en revenant d'un autre site, et ce n'est pas toujours le même navigateur
// (l'application ouvre la banque dans celui du PC). Ce qui l'autorise : un state tiré au hasard par le service, jamais
// donné à la page, à usage unique, 15 minutes, demandé par une session encore ouverte. Le code ne va qu'au service ; ni
// lui ni le state ne sont journalisés, et la redirection vers ?r=… les retire de l'adresse. docs/banque/SECURITE.md.
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { BankError } = require('./bank');
const { writePrivate } = require('./secrets');

const LOOK_MS = 5 * 60e3;
const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => typeof a === 'string' && a !== '' && crypto.timingSafeEqual(digest(a), digest(b));

// ce que dit la page du retour : des textes d'ici, jamais un texte reçu
const PAGES = new Map(Object.entries({
  ok: ['La banque est reliée', 'Cortex lit tes opérations. Tu peux fermer cette page et revenir à Cortex.'],
  annule: ['Accord annulé', "Tu n'as pas donné ton accord : rien n'a changé."],
  expire: ['Demande expirée', "Cette réponse ne vient pas d'une demande en cours : dans Cortex, recommence « Relier »."],
  compte: ['Pas le bon compte', "Il faut un compte courant, et un seul : lie seulement celui-là chez Enable Banking, puis recommence « Relier »."],
  echec: ["La banque n'est pas reliée", "Quelque chose n'a pas marché pendant l'accord : dans Cortex, recommence « Relier »."],
}));
const RESULT = { cancelled: 'annule', state: 'expire', expired: 'expire', account: 'compte' };

function page(r) {
  const [title, text] = PAGES.get(r) || PAGES.get('expire');
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Cortex</title>
<style>:root{color-scheme:dark light}body{font:16px/1.5 system-ui,sans-serif;background:#16181d;color:#e6e6e6;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;box-sizing:border-box}main{max-width:420px;text-align:center}h1{font-size:20px}a{color:#b9aeff}@media (prefers-color-scheme: light){body{background:#fff;color:#1b1730}a{color:#4a3ac7}}</style></head>
<body><main><h1>${title}</h1><p>${text}</p><p><a href="/">Ouvrir Cortex</a></p></main></body></html>`;
}
const HEADERS = {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

class BankDoor {
  // file : l'empreinte du réglage du mot de passe avec lequel la banque a été fermée (données locales)
  constructor({ bank, remoteAuth, file, changed = () => {}, now = Date.now }) {
    Object.assign(this, { bank, remoteAuth, file, changed, now });
    this.pending = null; // { sid, state, until } : une demande d'accord en cours, en mémoire seulement
    this.installed = false; // vu par le dernier status() : tant que non, /banque/retour n'existe pas
    this._seen = null;
    this._timer = null;
    bank.known = () => fs.existsSync(this.file);
  }

  async status() {
    const s = await this.bank.status();
    this.installed = s.installed;
    if (s.state === 'new') this._forget(); // rien de préparé (tout effacé) : plus rien à attendre d'elle
    return s.installed ? { ...s, passwordChanged: this._passwordChanged() } : s;
  }
  // regardé de temps en temps : les lectures sans clic se font dans le service, sans que Cortex le sache
  watch() {
    if (!this.bank.socket) return;
    const look = async () => {
      const { state, lastRead, count, error } = await this.status();
      const seen = JSON.stringify([state, lastRead, count, error?.code]);
      if (this._seen !== null && seen !== this._seen) this.changed();
      this._seen = seen;
    };
    look();
    this._timer = setInterval(look, LOOK_MS);
    this._timer.unref();
  }
  stop() { clearInterval(this._timer); this.pending = null; }

  // ---------- le mot de passe Cortex ----------
  // Chaque mot de passe réglé tire un nouveau sel (lib/remote.js) : son empreinte dit s'il a changé, rien de plus.
  _mark() { const { salt } = this.remoteAuth.state; return salt ? digest('banque|' + salt).toString('hex') : null; }
  _passwordChanged() {
    let sealed = null;
    try { ({ sealed } = JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* pas encore préparée */ }
    return Boolean(sealed) && sealed !== this._mark();
  }
  _forget() { fs.rmSync(this.file, { force: true }); }
  _sealed() { writePrivate(this.file, JSON.stringify({ sealed: this._mark() })); }
  // freiné comme une connexion (ip) ; 400 et pas 401, que la page prend pour une session finie
  async _verify(password, ip) {
    if (typeof password !== 'string' || !(await this.remoteAuth.checkPassword(password, ip))) throw new BankError('Mot de passe Cortex incorrect.', 'password', 400);
  }

  // password : la première fois seulement ; ensuite, le même certificat
  async prepare(password, ip) {
    if (password != null) await this._verify(password, ip);
    const fresh = password != null && (await this.bank.status()).state === 'new';
    const r = await this.bank.prepare(password);
    if (fresh) this._sealed(); // un nouveau coffre, fermé avec le mot de passe d'aujourd'hui
    this.changed();
    return { certificate: r.certificate };
  }

  // old : l'ancien mot de passe Cortex, quand il a changé depuis que la banque a été fermée avec lui
  async unlock(password, old, ip) {
    await this._verify(password, ip);
    try { await this.bank.unlock(password, old); } catch (e) {
      if (e.code !== 'password') throw e;
      throw new BankError(old == null ? "Ton mot de passe Cortex a changé depuis que la banque a été fermée avec l'ancien : tape aussi l'ancien." : "L'ancien mot de passe n'ouvre pas la banque.", 'old', 400);
    }
    this._sealed();
    this.changed();
    return this.status();
  }

  // ---------- l'accord ----------
  // sid : la session qui demande (null : ce PC lui-même). La page n'a que l'adresse de la banque.
  // password : pour une nouvelle application ; le service l'exige lui-même
  async link(sid, application, password, ip) {
    if (password != null) await this._verify(password, ip);
    const { url, state, expiresAt } = await this.bank.link(application, password).catch((e) => {
      throw e.code === 'password' && password != null ? new BankError("Ton mot de passe Cortex a changé : mets d'abord la banque à jour avec l'ancien, juste au-dessus.", 'old', 400) : e;
    });
    this.pending = { sid, state, until: expiresAt };
    this.installed = true;
    return { url, expiresAt };
  }

  // retirer. Le service disparu du serveur (banque.sh remove) : « tout effacer » l'oublie ici aussi
  async remove({ all, force }) {
    try { return await this.bank.remove({ all, force }); } catch (e) {
      if (e.code !== 'gone' || !all || !force) throw e;
      this._forget();
      return { state: 'absent', closed: false };
    } finally { this.changed(); }
  }

  // le retour de la banque -> une des PAGES. Un state faux n'use pas la demande en cours.
  async back(query) {
    const p = this.pending;
    if (!p || !same(query.get('state'), p.state)) return 'expire';
    this.pending = null; // une seule fois
    if (p.until <= this.now() || (p.sid !== null && !this.remoteAuth.alive(p.sid))) return 'expire';
    const [code, error] = [query.get('code'), query.get('error')];
    try {
      await this.bank.finish({ state: p.state, ...(error !== null ? { error } : { code: code || '' }) });
      return 'ok';
    } catch (e) { return RESULT[e.code] || 'echec'; } finally { this.changed(); }
  }

  // GET /banque/retour, avant la vérification de session de server.js. Faux : pas pour nous (banque pas installée).
  async answer(req, res, url) {
    if (url.pathname !== '/banque/retour' || req.method !== 'GET' || !this.installed) return false;
    if (!url.searchParams.has('r')) {
      res.writeHead(303, { ...HEADERS, Location: '/banque/retour?r=' + await this.back(url.searchParams) });
      res.end();
    } else {
      res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8' });
      res.end(page(url.searchParams.get('r')));
    }
    return true;
  }
}

module.exports = { BankDoor };
