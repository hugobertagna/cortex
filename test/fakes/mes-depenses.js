// Un faux Mes Dépenses (api/expenses.js, categories.js, events.js, photo.js du dépôt mes-depenses), jamais le vrai.
'use strict';
const http = require('http');

const WRITE = 'md_' + 'w'.repeat(43);
const READ = 'md_' + 'r'.repeat(43);
function fakeApp() {
  const db = {
    categories: [
      { id: 'c1', name: 'Alimentation', icon: '🛒', color: '#0a0', budget: 200 }, { id: 'c2', name: 'Transport', icon: '🚆', color: '#00a', budget: null },
      { id: 'c3', name: 'Loisirs', icon: '🎮', color: '#a0a', budget: 50 }, { id: 'c4', name: 'Abonnements', icon: '🔁', color: '#aa0', budget: null },
      { id: 'c5', name: 'Autre', icon: '📦', color: '#888', budget: null }, { id: 'c6', name: 'Revenus', icon: '💶', color: '#0aa', budget: null },
    ],
    events: [{ id: 'ev1', name: 'Vacances Lyon', icon: '🏖️' }],
    expenses: [],
    photos: {},
    seen: [],
    fail: null, // au prochain ajout : 'lost' (écrit, réponse perdue), 'drop' (rien écrit, coupé), 'late' (coupé, écrit par db.arrive()), 500, 400
    list: null, // ce que rend GET /api/expenses à la place de la liste
    arrive: null,
  };
  let n = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const out = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      db.seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, token: req.headers['x-cortex-token'], cookie: req.headers.cookie });
      const key = String(req.headers.authorization || '').replace(/^Bearer /, '');
      if (key !== WRITE && key !== READ) return out(401, { error: 'Session expirée, reconnectez-vous.' });
      if (req.method !== 'GET' && key === READ) return out(403, { error: 'Cette clé API est en lecture seule.' });
      const b = body ? JSON.parse(body) : {};
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/api/categories') return out(200, db.categories);
      if (u.pathname === '/api/events') return out(200, db.events);
      if (u.pathname === '/api/photo' && req.method === 'PUT') { if (db.failPhoto) return out(413, { error: 'Image trop lourde.' }); db.photos[b.id] = b.data; return out(200, { ok: true }); }
      if (u.pathname !== '/api/expenses') return out(404, { error: 'introuvable' });
      if (req.method === 'GET') return out(200, db.list || db.expenses);
      const ok = Number(b.amount) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') && db.categories.some((c) => c.name === b.category) && String(b.note || '').length <= 280 && String(b.desc || '').length <= 60;
      if (!ok) return out(400, { error: 'Données de dépense invalides.' });
      if (req.method === 'PUT') return out(404, { error: 'Dépense introuvable.' });
      const e = { id: 'x' + ++n, desc: b.desc, note: b.note, amount: b.amount, category: b.category, date: b.date, myShare: b.myShare ?? null, sharedWith: b.sharedWith || '', eventId: b.eventId || null };
      const fail = db.fail;
      db.fail = null;
      if (fail === 'drop') return req.socket.destroy();
      if (fail === 'late') { db.arrive = () => db.expenses.push(e); return req.socket.destroy(); }
      if (fail === 500 || fail === 400) return out(fail, { error: 'Erreur serveur.' });
      db.expenses.push(e);
      if (fail === 'lost') return req.socket.destroy();
      return out(201, e);
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ db, server, url: `http://127.0.0.1:${server.address().port}` })));
}

module.exports = { fakeApp, WRITE, READ };
