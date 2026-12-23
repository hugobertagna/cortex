// Un faux Enable Banking en https (certificat fait pour l'essai), avec des données inventées : ce que le service
// cortex-banque (scripts/vm/banque/) appelle, et rien d'autre. Toute demande est notée dans `calls`.
//   const eb = await startEnableBanking(); new Banque({ dir, redirect, net: eb.net })
//   eb.trust(certificat) : vérifie ensuite la signature de chaque jeton, comme le vrai
'use strict';
const crypto = require('crypto');
const https = require('https');
const path = require('path');
const { createCertificate } = require(path.join(__dirname, '..', '..', 'scripts', 'vm', 'banque', 'certificat'));

const APPLICATION = 'aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb';
const uuid = () => crypto.randomUUID();
const tx = (ref, day, label, amount, o = {}) => ({ entry_reference: ref, status: 'BOOK', credit_debit_indicator: amount < 0 ? 'DBIT' : 'CRDT', transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' }, booking_date: day, remittance_information: [label], ...o });

async function startEnableBanking({ tls = {} } = {}) {
  const own = await createCertificate();
  const st = {
    redirects: [], active: true, environment: 'PRODUCTION', authUrl: null, validity: 180 * 86400, sessions: new Map(), codes: new Map(),
    accounts: [{ uid: uuid(), cash_account_type: 'CACC', currency: 'EUR', identification_hash: 'compte-invente', account_id: { iban: 'FR7600000000000000000000000' }, name: 'TITULAIRE INVENTE' }],
    transactions: [], pageSize: 50, fail: null, raw: null, certificate: null, auths: [],
  };
  const calls = [];
  const server = https.createServer({ key: own.key, cert: own.certificate, ...tls }, (req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const url = new URL(req.url, 'https://eb.invalid');
      const p = url.pathname;
      const call = { method: req.method, path: p, query: Object.fromEntries(url.searchParams), body: body ? JSON.parse(body) : null, headers: req.headers };
      calls.push(call);
      const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      const no = (code, error) => send(code, { code, error, message: 'IBAN FR7600000000000000000000000 : texte à ne jamais montrer' });
      if (st.raw) return st.raw(req, res);
      const [h, b, s] = String(req.headers.authorization || '').replace(/^Bearer /, '').split('.');
      if (!s || (st.certificate && !crypto.verify('sha256', Buffer.from(`${h}.${b}`), new crypto.X509Certificate(st.certificate).publicKey, Buffer.from(s, 'base64url')))) return no(401, 'UNAUTHORIZED_ACCESS');
      const f = st.fail && st.fail(call);
      if (f) return no(f[0], f[1]);
      if (req.method === 'GET' && p === '/application') return send(200, { name: 'essai', kid: APPLICATION, environment: st.environment, active: st.active, redirect_urls: st.redirects });
      if (req.method === 'GET' && p === '/aspsps') return send(200, { aspsps: [{ name: 'Banque Inventée', country: 'FR' }, { name: 'La Banque Postale', country: 'FR', maximum_consent_validity: st.validity }] });
      if (req.method === 'POST' && p === '/auth') {
        st.auths.push(call.body);
        return send(200, { url: st.authUrl || 'https://tilisy.enablebanking.com/essai', authorization_id: uuid(), psu_id_hash: 'x' });
      }
      if (req.method === 'POST' && p === '/sessions') {
        const auth = st.codes.get(call.body.code);
        if (!auth) return no(422, 'WRONG_AUTHORIZATION_CODE');
        st.codes.delete(call.body.code);
        const id = uuid();
        st.sessions.set(id, 'AUTHORIZED');
        return send(200, { session_id: id, accounts: st.accounts, aspsp: auth.aspsp, access: auth.access });
      }
      let m = /^\/sessions\/([^/]+)$/.exec(p);
      if (req.method === 'DELETE' && m) {
        if (!st.sessions.has(m[1])) return no(404, 'SESSION_DOES_NOT_EXIST');
        st.sessions.delete(m[1]);
        return send(200, { message: 'OK' });
      }
      m = /^\/accounts\/([^/]+)\/transactions$/.exec(p);
      if (req.method === 'GET' && m) {
        if (!st.sessions.size) return no(401, 'EXPIRED_SESSION');
        const from = Number(call.query.continuation_key || 0);
        const list = st.transactions.filter((t) => !call.query.date_from || (t?.booking_date || '9') >= call.query.date_from);
        return send(200, { transactions: list.slice(from, from + st.pageSize), continuation_key: from + st.pageSize < list.length ? String(from + st.pageSize) : null });
      }
      return no(404, 'NOT_FOUND');
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    st, calls, tx,
    net: { host: '127.0.0.1', port: server.address().port, servername: 'cortex-banque', ca: [own.certificate] },
    trust: (certificate) => { st.certificate = certificate; },
    // la personne a dit oui chez sa banque : le code que la banque met dans l'adresse de retour
    agree: () => { const code = uuid(); st.codes.set(code, st.auths.at(-1)); return code; },
    close: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); },
  };
}

module.exports = { startEnableBanking, APPLICATION, tx };
