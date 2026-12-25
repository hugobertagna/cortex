// La banque dans Cortex, côté Cortex : le client du service cortex-banque (scripts/vm/banque/), un programme à part, sous
// un autre utilisateur Linux, qui garde seul la clé et parle seul à la banque. On lui parle par une socket Unix : une
// ligne JSON par demande, une par réponse, et une liste fermée d'ordres. Cortex n'a jamais la clé, l'identifiant de
// l'accord ni un IBAN : aucun ordre ne les rend. Menaces et limites : docs/banque/SECURITE.md.
//
// Ce que le reste de Cortex utilise :
//   await bank.status()      -> { installed, state, until, lastRead, error, readsLeft, count }, ne lève jamais.
//       state : 'absent' (service pas installé : tout reste caché) · 'down' (installé, ne répond pas) · 'new' (rien de
//       préparé) · 'locked' (le mot de passe Cortex est attendu) · 'unlinked' (pas d'accord) · 'ok' · 'renew' (14
//       derniers jours) · 'expired'. until et lastRead en millisecondes ; error : { message, code, at } de la dernière
//       lecture, null si elle a réussi. Déverrouillée : aussi redirect (l'adresse de retour), certificateUntil, application.
//   await bank.operations()  -> [{ ref, label, amount, bookedOn, paidOn }], la plus récente d'abord : ce que le service
//       garde de ses lectures (aucun appel à la banque). amount en euros, négatif = débité ; bookedOn = date de la
//       banque ; paidOn = jour du paiement écrit dans le libellé, ou null (AAAA-MM-JJ tous les deux). Jamais une
//       opération en cours. Lève une BankError (code 'absent', 'locked', 'unlinked', 'down', 'gone', 'silent', 'format'…) :
//       jamais une liste vide à la place d'une panne. L'accord fini, les opérations déjà lues restent lisibles.
//   await bank.waiting()     -> [{ label, amount, on }] : les opérations en cours à la dernière lecture, à montrer seulement.
//       Sans référence : libellé, montant et date (on, ou null) changent encore jusqu'au débit. Mêmes erreurs qu'operations().
// Rien de ce que rendent operations() et waiting() ne s'écrit sur le disque de Cortex, dans le vault ni dans un journal : garder au plus
// la référence (ref). L'assistant n'en reçoit que quelques lignes nettoyées, si l'utilisateur l'a
// permis (lib/money-answer.js).
// Essais : test/fakes/banque.js (faux service), CORTEX_BANK_SOCKET.
'use strict';
const net = require('net');

const SOCKET = '/run/cortex-banque/banque.sock';
const MAX_ANSWER = 16 * 1024 * 1024;
const QUICK = 5000; // une réponse du service lui-même
const SLOW = 180e3; // un ordre qui attend la banque

class BankError extends Error {
  constructor(message, code, status = 502) { super(message); this.code = code; this.status = status; }
}
const STATUS = { absent: 404, locked: 423, password: 400, unlinked: 409, busy: 429, limit: 429, state: 400, application: 400, cancelled: 400, refused: 400, account: 400, new: 409, exists: 409, expired: 400 };
const DAY = /^\d{4}-\d\d-\d\d$/;
const isOperation = (o) => Boolean(o) && typeof o === 'object' && typeof o.ref === 'string' && o.ref !== '' && typeof o.label === 'string'
  && Number.isFinite(o.amount) && DAY.test(o.bookedOn) && (o.paidOn === null || DAY.test(o.paidOn));

const isWaiting = (o) => Boolean(o) && typeof o === 'object' && typeof o.label === 'string' && Number.isFinite(o.amount) && (o.on === null || DAY.test(o.on));

// la socket de ce Cortex : celui du propriétaire de la VM seulement (jamais un Cortex invité, jamais un PC)
function socketPath(env = process.env) {
  if (env.CORTEX_BANK_SOCKET) return env.CORTEX_BANK_SOCKET;
  return env.CORTEX_SERVER === '1' && env.CORTEX_OWNER === '1' ? SOCKET : null;
}

class Bank {
  constructor({ socket = socketPath(), timeout = null } = {}) {
    this.socket = socket;
    this.timeout = timeout;
    this.known = () => false; // déjà préparée ici (lib/bank-door.js) : une socket disparue est alors une panne, pas une absence
  }

  // un ordre, sa réponse. Une connexion par ordre.
  ask(order, args = {}, wait = QUICK) {
    if (!this.socket) return Promise.reject(new BankError("La banque n'est pas installée sur ce Cortex.", 'absent', 404));
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      const c = net.connect(this.socket);
      const end = (err, value) => { clearTimeout(timer); c.destroy(); if (err) reject(err); else resolve(value); };
      const timer = setTimeout(() => end(new BankError('Le service de la banque ne répond pas.', 'silent')), this.timeout || wait);
      c.on('connect', () => c.write(JSON.stringify({ ...args, order }) + '\n'));
      c.on('error', (e) => end(['ENOENT', 'ENOTDIR', 'EACCES'].includes(e.code)
        ? this.known() ? new BankError('Le service de la banque ne répond pas.', 'gone') : new BankError("La banque n'est pas installée sur ce Cortex.", 'absent', 404)
        : new BankError('Le service de la banque ne répond pas.', 'down')));
      c.on('data', (d) => { size += d.length; if (size > MAX_ANSWER) end(new BankError('Réponse illisible du service de la banque.', 'format')); else chunks.push(d); });
      c.on('end', () => {
        let j = null;
        try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* format */ }
        if (j?.ok === true && j.result && typeof j.result === 'object') return end(null, j.result);
        if (j?.ok === false && typeof j.error?.message === 'string') return end(new BankError(j.error.message, String(j.error.code), STATUS[j.error.code] || 502));
        end(new BankError('Réponse illisible du service de la banque.', 'format'));
      });
    });
  }

  async status() {
    try { return { installed: true, ...await this.ask('status') }; } catch (e) {
      return e.code === 'absent' ? { installed: false, state: 'absent' } : { installed: true, state: 'down', error: { message: e.message, code: e.code, at: Date.now() } };
    }
  }

  async operations() {
    const { operations } = await this.ask('read');
    if (!Array.isArray(operations) || !operations.every(isOperation)) throw new BankError('Réponse illisible du service de la banque.', 'format');
    return operations.map(({ ref, label, amount, bookedOn, paidOn }) => ({ ref, label, amount, bookedOn, paidOn }));
  }

  async waiting() {
    const { waiting = [] } = await this.ask('read'); // un service d'avant cette liste n'en dit rien
    if (!Array.isArray(waiting) || !waiting.every(isWaiting)) throw new BankError('Réponse illisible du service de la banque.', 'format');
    return waiting.map(({ label, amount, on }) => ({ label, amount, on }));
  }

  // ---------- les gestes de l'utilisateur (lib/routes/bank.js), jamais appelés d'ailleurs ----------
  prepare(password) { return this.ask('prepare', password == null ? {} : { password }, SLOW); } // -> { certificate }
  unlock(password, old) { return this.ask('unlock', { password, ...(old == null ? {} : { old }) }, SLOW); }
  link(application, password) { return this.ask('link', { ...(application == null ? {} : { application }), ...(password == null ? {} : { password }) }, SLOW); } // -> { url, state, expiresAt }
  finish(answer) { return this.ask('finish', answer, SLOW); } // { state, code } ou { state, error }
  async refresh() { const r = await this.ask('read', { fresh: true }, SLOW); return { lastRead: r.lastRead, count: Array.isArray(r.operations) ? r.operations.length : 0 }; }
  remove({ all = false, force = false } = {}) { return this.ask('remove', { all, force }, SLOW); }
}

module.exports = { Bank, BankError, socketPath, SOCKET };
