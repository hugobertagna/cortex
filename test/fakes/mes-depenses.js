// Un faux Mes Dépenses (api/expenses.js, categories.js, events.js, photo.js du dépôt mes-depenses, et api/bank.js selon
// docs/banque/API.md de ce dépôt), jamais le vrai.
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
    failEdit: null, // à la prochaine modification ou suppression : 'lost' (écrite, réponse perdue), 'drop' (rien écrit, coupé), 500
    down: false, // plus rien ne répond
    fail: null, // au prochain ajout : 'lost' (écrit, réponse perdue), 'drop' (rien écrit, coupé), 'late' (coupé, écrit par db.arrive()), 500, 400
    list: null, // ce que rend GET /api/expenses à la place de la liste
    arrive: null,
    bank: true, // false : une appli d'avant cette route (404)
    shops: [], // [{ word, name, category, share, with }] : ce que l'appli sait des marchands
    refs: {}, // référence de la banque → id de la dépense
    failAt: 0, // au n-ième lien : 429, une fois
    links: 0, // dépenses reliées par linkTo
    dropAgain: null, // après 'drop' : le même sort au second essai
    asked: 0, // opérations vérifiées, en tout
  };
  const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
  // ce que l'appli dit d'une opération : déjà là, peut-être, ou nouvelle, avec le nom et la catégorie du marchand
  function look(o, taken = new Set()) {
    const day = o.paidOn || o.bookedOn;
    const shop = db.shops.find((x) => o.label.toLowerCase().includes(x.word));
    const base = (state, e, linked = false) => ({
      ref: o.ref, state, ...(e ? { expenseId: e.id, linked, existing: { desc: e.desc, date: e.date, amount: e.amount, category: e.category } } : {}),
      suggestion: { desc: shop?.name || o.label.replace(/^(ACHAT CB|PRELEVEMENT DE|VIREMENT (DE|A)( (MLE|MR|MME|M))?) | \d\d\.\d\d\.\d\d.*$| REF :.*$/g, '').toLowerCase().replace(/(^| )[a-z]/g, (x) => x.toUpperCase()).slice(0, 60) || 'Opération', date: day, category: shop?.category || (o.amount > 0 ? 'Revenus' : null), sure: Boolean(shop) && state === 'new', why: shop ? [] : ['marchand inconnu'], myShare: shop?.share ? Math.abs(o.amount) / shop.share : null, sharedWith: shop?.with || '' },
    });
    if (db.refs[o.ref]) return base('known', db.expenses.find((e) => e.id === db.refs[o.ref]), true);
    const like = db.expenses.filter((e) => Math.round(e.amount * 100) === Math.round(Math.abs(o.amount) * 100) && days(e.date, day) <= 10 && !Object.values(db.refs).includes(e.id) && !taken.has(e.id));
    const same = like.find((e) => shop && e.desc === shop.name);
    if (same) { taken.add(same.id); return base('known', same); }
    return like.length ? base('maybe', like[0]) : base('new');
  }
  let n = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const out = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      db.seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, token: req.headers['x-cortex-token'], cookie: req.headers.cookie });
      if (db.down) return req.socket.destroy();
      const key = String(req.headers.authorization || '').replace(/^Bearer /, '');
      if (key !== WRITE && key !== READ) return out(401, { error: 'Session expirée, reconnectez-vous.' });
      if (req.method !== 'GET' && key === READ) return out(403, { error: 'Cette clé API est en lecture seule.' });
      const b = body ? JSON.parse(body) : {};
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/api/kakeibo' && !db.noKakeibo) {
        const cut = req.method === 'PUT' && db.failEdit;
        if (cut) db.failEdit = null;
        if (cut === 'drop') return req.socket.destroy();
        const [code, body] = require('./kakeibo')(db, req.method, u, b);
        return cut === 'lost' ? req.socket.destroy() : out(code, body);
      }
      if (['/api/categories', '/api/events'].includes(u.pathname)) { // renommer une catégorie change ses dépenses
        const isCat = u.pathname === '/api/categories';
        const list = isCat ? db.categories : db.events;
        if (req.method === 'GET') return out(200, list);
        const cut = db.failEdit;
        db.failEdit = null;
        if (cut === 'drop') return req.socket.destroy();
        const name = String(b.name || '').trim().slice(0, isCat ? 30 : 40);
        if (!name) return out(400, { error: 'Le nom est requis.' });
        const old = list.find((x) => x.id === b.id);
        if (req.method === 'PUT' && !old) return out(404, { error: 'Introuvable.' });
        if (list.some((x) => x !== old && x.name.toLowerCase() === name.toLowerCase())) return out(409, { error: 'Existe déjà.' });
        const next = { name, icon: b.icon || '🏷️', ...(isCat ? { color: /^#[0-9a-f]{3,6}$/i.test(b.color || '') ? b.color : '#6b7280', budget: b.budget > 0 ? b.budget : null } : {}) };
        if (old) { if (isCat) for (const e of db.expenses) if (e.category === old.name) e.category = name; Object.assign(old, next); } else list.push({ id: 'n' + ++n, ...next });
        return cut === 'lost' ? req.socket.destroy() : out(old ? 200 : 201, old || list[list.length - 1]);
      }
      if (u.pathname === '/api/photo' && req.method === 'GET') { const d = db.photos[u.searchParams.get('id')]; return d ? out(200, { data: d }) : out(404, { error: 'Pas de photo.' }); }
      if (u.pathname === '/api/photo') {
        if (req.method === 'PUT' && db.failPhoto) return out(413, { error: 'Image trop lourde.' });
        const id = req.method === 'PUT' ? b.id : u.searchParams.get('id');
        if (req.method === 'PUT') db.photos[id] = b.data; else delete db.photos[id];
        const e = db.expenses.find((x) => x.id === id);
        if (e && 'hasPhoto' in e) e.hasPhoto = req.method === 'PUT';
        return out(200, { ok: true });
      }
      if (u.pathname === '/api/bank' && db.bank) {
        if (req.method !== 'POST') return out(405, { error: 'Méthode non autorisée.' });
        const no = (code, name, more = {}) => out(code, { error: 'Refusé : ' + name, code: name, ...more });
        const valid = (o) => typeof o.ref === 'string' && o.ref && o.ref.length <= 200 && o.label && o.label.length <= 500 && o.amount && Math.abs(o.amount) <= 1e6 && /^\d{4}-\d\d-\d\d$/.test(o.bookedOn);
        if (b.action === 'check') {
          if (db.bankFail) return no(500, 'server');
          if (!b.operations.length || b.operations.length > 200 || !b.operations.every(valid) || new Set(b.operations.map((o) => o.ref)).size !== b.operations.length) return no(400, 'invalid');
          db.asked += b.operations.length;
          const taken = new Set();
          return out(200, { operations: b.operations.map((o) => look(o, taken)) });
        }
        if (b.action !== 'add' || !valid(b)) return no(400, 'invalid');
        const done = (code, outcome, e) => out(code, { outcome, expense: { ...e, bankDate: b.bookedOn } });
        if (db.refs[b.ref]) return done(200, 'already', db.expenses.find((e) => e.id === db.refs[b.ref]));
        const fail = db.fail;
        db.fail = null;
        if (fail === 500) return no(500, 'server');
        if (fail === 400) return no(400, 'invalid');
        if (fail === 429) return no(429, 'too_many');
        if (fail === 'drop') { db.fail = db.dropAgain; db.dropAgain = null; return req.socket.destroy(); }
        if (b.linkTo) {
          if (db.failAt && db.links + 1 === db.failAt) { db.failAt = 0; return no(429, 'too_many'); }
          const e = db.expenses.find((x) => x.id === b.linkTo);
          if (!e) return no(404, 'not_found');
          if (Object.values(db.refs).includes(e.id)) return no(409, 'already_linked');
          if (Math.round(e.amount * 100) !== Math.round(Math.abs(b.amount) * 100)) return no(409, 'mismatch');
          db.refs[b.ref] = e.id;
          db.links++;
          return fail === 'lost' ? req.socket.destroy() : done(200, 'linked', e);
        }
        if (!b.desc || !/^\d{4}-\d\d-\d\d$/.test(b.date) || String(b.note || '').length > 280) return no(400, 'invalid');
        if (b.category !== 'Revenus' && !db.categories.some((c) => c.name === b.category)) return no(400, 'unknown_category');
        if (b.category !== 'Virements internes' && (b.amount > 0) !== ['Revenus', 'Remboursements reçus'].includes(b.category)) return no(400, 'wrong_category');
        const seen = look(b);
        if (seen.expenseId && !(b.notSameAs || []).includes(seen.expenseId)) return no(409, 'looks_known', { state: seen.state, expenseId: seen.expenseId, linked: false, existing: seen.existing });
        const e = { id: 'x' + ++n, desc: b.desc, note: b.note || '', amount: Math.abs(b.amount), category: b.category, date: b.date, myShare: b.myShare ?? null, sharedWith: b.sharedWith || '', eventId: null };
        db.expenses.push(e);
        db.refs[b.ref] = e.id;
        return fail === 'lost' ? req.socket.destroy() : done(201, 'created', e);
      }
      if (u.pathname !== '/api/expenses') return out(404, { error: 'introuvable' });
      if (req.method === 'GET') return out(200, db.list || db.expenses);
      const cut = req.method === 'POST' ? null : db.failEdit;
      if (cut) db.failEdit = null;
      if (cut === 'drop') return req.socket.destroy();
      if (cut === 500) return out(500, { error: 'Erreur serveur.' });
      const end = (o) => (cut === 'lost' ? req.socket.destroy() : out(200, o));
      if (req.method === 'DELETE') { // la dépense part avec sa photo et son lien de banque
        const id = u.searchParams.get('id');
        db.expenses = db.expenses.filter((e) => e.id !== id);
        delete db.photos[id];
        for (const [ref, x] of Object.entries(db.refs)) if (x === id) delete db.refs[ref];
        return end({ ok: true });
      }
      const ok = Number(b.amount) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') && db.categories.some((c) => c.name === b.category) && String(b.note || '').length <= 280 && String(b.desc || '').length <= 60;
      if (!ok) return out(400, { error: 'Données de dépense invalides.' });
      if (req.method === 'PUT') { // remplace toute la dépense, sauf le lien de banque et la photo ; un champ absent est vidé
        const i = db.expenses.findIndex((e) => e.id === b.id);
        if (i < 0) return out(404, { error: 'Dépense introuvable.' });
        if (b.myShare != null && !(b.myShare >= 0 && b.myShare <= b.amount)) return out(400, { error: 'Données de dépense invalides.' });
        if (b.eventId && !db.events.some((x) => x.id === b.eventId)) return out(400, { error: 'Événement introuvable.' });
        const e = { desc: b.desc || '', note: b.note || '', amount: b.amount, category: b.category, date: b.date, myShare: b.myShare ?? null, sharedWith: b.myShare == null ? '' : b.sharedWith || '', eventId: b.eventId || null };
        db.expenses[i] = { ...db.expenses[i], ...e };
        return end({ id: b.id, ...e, bankDate: db.expenses[i].bankDate ?? null });
      }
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
