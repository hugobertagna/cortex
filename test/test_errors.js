// Errors said in French (public/errors.js) and the accounts that need the user: the dot on « Comptes », the line
// on the home page, « Reconnecter » and « Changer le mot de passe / le lien » (POST /api/accounts/renew).
// Fake mailbox, fake agenda server, fake Microsoft: never a real service.
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const E = require(repo + '/public/errors.js');
const { dataDir } = require(repo + '/lib/items');

// ---------- explain: what happened, what to do ----------
const k = (t, o) => E.explain(t, o).kind;
assert.deepStrictEqual(E.explain('fetch failed'), { kind: 'network', retry: true, message: 'Le service n\'a pas répondu à Cortex. Réessaie dans un instant.' });
for (const t of ['getaddrinfo ENOTFOUND imap.gmail.com', 'Connexion impossible au serveur de mails : read ECONNRESET', 'Connection error.', 'socket hang up', 'connect ECONNREFUSED 127.0.0.1:993']) assert.strictEqual(k(t), 'network', t);
const C = { claude: true }; // the assistant's call to the model
assert.strictEqual(k('API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', C), 'overloaded');
assert.strictEqual(k('API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}'), 'server');
assert.strictEqual(k('502 Bad Gateway'), 'server');
assert.strictEqual(k('Request timed out.'), 'timeout');
assert.strictEqual(k('The operation was aborted due to timeout'), 'timeout');
assert.strictEqual(k("Claude Code can't use your Claude subscription, usually because a payment is past due · Pay or renew at https://claude.ai/settings/billing", C), 'subscription', 'un abonnement impayé, pas une clé API');
assert.strictEqual(k('Prompt is too long', C), 'toolong');
assert.strictEqual(k('400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 210000 tokens > 200000 maximum"}}', C), 'toolong', 'read inside the JSON');
assert.strictEqual(k('Credit balance is too low to access the Anthropic API.', C), 'credit');
assert.strictEqual(k("EBUSY: resource busy or locked, open 'C:\\Notes\\Note.md'"), 'busy');
assert.strictEqual(k("EPERM: operation not permitted, rename 'a' -> 'b'"), 'denied');
assert.strictEqual(k('ENOSPC: no space left on device, write'), 'disk-full');
assert.strictEqual(k('Invalid PDF structure.'), 'pdf-broken');
assert.strictEqual(k('No password given'), 'pdf-password');
assert.strictEqual(k('Body too large'), 'toobig');
assert.strictEqual(k('self-signed certificate in certificate chain'), 'certificate');
assert.strictEqual(k(new Error('fetch failed')), 'network', 'an Error is read too');
// the usage limit of the Claude account, and when it comes back (the hour of this PC)
const at = new Date(); at.setHours(15, 0, 0, 0);
assert.match(E.explain(`Claude AI usage limit reached|${Math.floor(at / 1000)}`, C).message, /revient à 15 h\.$/);
assert.match(E.explain("You've hit your limit · resets 3pm (Europe/Paris)", C).message, /revient à 15 h\.$/);
assert.match(E.explain('5-hour limit reached ∙ resets 3:30pm', C).message, /revient à 15 h 30\.$/);
assert.match(E.explain('Weekly limit reached ∙ resets Dec 9, 5am', C).message, /revient le 9 déc\. à 5 h\.$/);
assert.match(E.explain('Session limit reached ∙ resets 12am', C).message, /à 0 h\./);
assert.strictEqual(E.resetTime('resets 12pm'), 'à 12 h');
assert.strictEqual(E.resetTime('rien'), '');
assert.match(E.explain('rate_limit_error', C).message, /réessaie un peu plus tard\.$/);
assert.strictEqual(E.explain('usage limit reached', C).retry, false, 'asking again at once changes nothing');
// Claude's own rules are for the assistant only: a 429 of an agenda or a download is the service's, never « ton compte Claude »
for (const t of ['usage limit reached', 'Overloaded', 'billing', 'Prompt is too long']) assert.strictEqual(k(t), null, t);
assert.deepStrictEqual(E.explain('Téléchargement refusé (429)'), { kind: 'throttled', retry: true, message: 'Le service reçoit trop de demandes : réessaie un peu plus tard.' });
assert.strictEqual(k('HTTP 429 Too Many Requests'), 'throttled');
assert.strictEqual(k('API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}', C), 'limit');
// a rule needs a technical signature: what Cortex's messages quote (a note, a folder, a document's text) never triggers one
for (const t of ['Fichier inconnu : Factures/Facture 429.pdf', 'Dossier introuvable : C:\\Users\\x\\Certificates', 'Note "Facture 429" not found.',
  'opération 1 (replace_text) : texte « 430 € » introuvable (son texte : « Loyer : 429 € — Certificate — fetch failed — timed out »)', 'Timeout réseau dans le paragraphe', 'Mon dossier Billing']) {
  assert.deepStrictEqual(E.explain(t), { kind: null, retry: false, message: t }, t);
}
for (const t of ['Fichier inconnu : Ecole/cert_scolarite.pdf', 'Dossier introuvable : C:\\Users\\Prénom Nom\\Documents\\Cert_Pix', 'Note introuvable : Cours/Réseau - connection refused',
  'opération 1 (replace_text) : texte « X » introuvable dans le paragraphe (son texte : « The request timed out while the connection reset']) { // the last one cut short
  assert.strictEqual(k(t), null, t);
}
assert.strictEqual(k('unable to get local issuer certificate'), 'certificate');
assert.strictEqual(k(Object.assign(new Error('x'), { code: 'CERT_HAS_EXPIRED' })), 'certificate');
assert.strictEqual(k("EBUSY: resource busy or locked, open 'C:\\Factures\\Facture 429.pdf'"), 'busy', 'the path is not read');
assert.strictEqual(k("ENOENT: no such file or directory, open 'C:\\Ecole\\Certificate de scolarité.pdf'"), 'gone');
assert.strictEqual(k("Le serveur d'agenda de l'école ne répond pas : connect ECONNREFUSED 1.2.3.4:443"), 'network', 'an apostrophe is not a quote');
assert.strictEqual(k(Object.assign(new Error('open failed'), { code: 'EACCES' })), 'denied', "an Error's code");
// Cortex's own messages are kept as they are
for (const fr of ["Identifiants refusés : vérifie l'adresse", "Le serveur d'agenda répond 503 (erreur de son côté)", 'Google Drive surchargé, réessaie plus tard.', 'Note introuvable', 'Limite de requêtes de la clé API atteinte : réessaie dans une minute.']) {
  assert.deepStrictEqual(E.explain(fr), { kind: null, retry: false, message: fr }, fr);
}
assert.strictEqual(E.explain('x'.repeat(900)).message.length, 400);
assert.strictEqual(E.explain('').message, 'Erreur inconnue.');
assert.strictEqual(E.explain(null).message, 'Erreur inconnue.');
// the page's own call to Cortex failed: Cortex is down (PC), or the phone has no network
assert.strictEqual(k('Failed to fetch', { where: 'page' }), 'cortex-down');
assert.strictEqual(k('TypeError: NetworkError when attempting to fetch resource.', { where: 'page' }), 'cortex-down');
assert.match(E.explain('Load failed', { where: 'phone' }).message, /ton PC est allumé/);
assert.strictEqual(k('Failed to fetch'), null, 'never said by the server');

// ---------- troubles: which accounts the home page tells about ----------
const now = Date.UTC(2026, 11, 7, 12);
const H = 3600e3;
const list = [
  { id: 'a', type: 'ics', label: 'Club', error: 'Pas de connexion.', retry: true, lastSync: now - H }, // passing, 1 h: not yet
  { id: 'b', type: 'ics', label: 'Lycée', error: 'Pas de connexion.', retry: true, lastSync: now - 3 * H }, // passing, 3 h
  { id: 'c', type: 'gmail', label: 'Gmail', error: 'Identifiants refusés.', renew: true, lastSync: now - H }, // a new password: at once
  { id: 'd', type: 'gcal', label: 'Agenda', relogin: true, error: 'x', lastSync: now - 30 * H }, // Google ended the access
  { id: 'e', type: 'caldav', label: 'iCloud', error: 'Bizarre.', lastSync: now - H }, // unknown, not passing: at once
  { id: 'f', type: 'gmail', label: 'Autre', error: 'x', syncing: { done: 0, total: 0 } }, // being synced right now
  { id: 'g', type: 'ics', label: 'Lien', error: 'x', shownBy: 'Agenda' }, // hidden behind the Google connection
  { id: 'h', type: 'outlook', label: 'Outlook', error: null, lastSync: now }, // fine
];
const T = E.troubles(list, now);
assert.deepStrictEqual(T.map((t) => [t.id, t.action]), [['d', 'reconnect'], ['c', 'renew'], ['b', 'sync'], ['e', 'sync']], 'the most urgent first');
assert.deepStrictEqual(T.map((t) => t.key), [`reconnect|${now - 30 * H}`, `Identifiants refusés.|${now - H}`, `Pas de connexion.|${now - 3 * H}`, `Bizarre.|${now - H}`], 'the same an hour later: a hidden line stays hidden');
// once repaired, the same failure coming back is a new one: « × » does not hide it
assert.notStrictEqual(E.troubles([{ ...list[3], lastSync: now - H }], now)[0].key, T[0].key);
assert.strictEqual(T[0].text, "ne se met plus à jour depuis 30 h : Google a mis fin à l'accès de Cortex. Reconnecte-le."); // after the name: « Agenda » ne se met…
assert.strictEqual(T[2].text, 'ne se met plus à jour depuis 3 h : Pas de connexion.');
assert.strictEqual(E.troubles([{ id: 'x', type: 'gmail', label: 'G', error: 'Oups.' }], now)[0].text, "ne s'est encore jamais synchronisé : Oups.");
assert.match(E.troubles([{ id: 'x', type: 'outlook', label: 'O', relogin: true, lastSync: now - 72 * H }], now)[0].text, /depuis le 4 décembre : Microsoft a mis fin/);
assert.deepStrictEqual(E.troubles([], now), []);
assert.deepStrictEqual(E.troubles(null, now), []);

// ---------- the accounts of a running Cortex ----------
const AUTH = "Identifiants refusés : vérifie l'adresse et le mot de passe d'application.";
const ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:m@club\r\nDTSTART:20261212T140000Z\r\nDTEND:20261212T160000Z\r\nSUMMARY:Match\r\nEND:VEVENT\r\nEND:VCALENDAR';
const web = http.createServer((req, res) => {
  if (req.url === '/nouveau.ics') { res.writeHead(200, { 'Content-Type': 'text/calendar' }); res.end(ics); }
  else if (req.url === '/occupe.ics') { res.writeHead(503); res.end(); } // a busy server, a moment
  else if (req.url === '/trop.ics') { res.writeHead(429); res.end(); } // too many requests
  else { res.writeHead(404); res.end(); }
});
const until = async (fn) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timeout'); };

web.listen(0, '127.0.0.1', async () => {
  const link = (p) => `http://127.0.0.1:${web.address().port}/${p}`;
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'errors-'));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
  const dir = dataDir(vaultDir);
  const plain = (s) => 'plain:' + Buffer.from(s).toString('base64'); // no DPAPI here: test_accounts covers it
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([
    { id: 'g1', type: 'gmail', label: 'Gmail', user: 'moi@gmail.com', secret: plain('ancien'), lastSync: Date.now() - 5 * H },
    { id: 'i1', type: 'ics', label: 'Club', secret: plain(link('ancien.ics')), lastSync: Date.now() - 5 * H },
    { id: 'o1', type: 'outlook', label: 'Outlook', user: 'moi@outlook.fr', clientId: '00000000-0000-0000-0000-000000000000', write: true, secret: plain(JSON.stringify({ refresh: 'r' })) },
    { id: 'i2', type: 'ics', label: 'Lycée', secret: plain(link('occupe.ics')), lastSync: Date.now() - 15 * 60e3 },
    { id: 'i3', type: 'ics', label: 'Basket', secret: plain(link('trop.ics')), lastSync: Date.now() - 15 * 60e3 },
  ]));
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  try {
    // the fake services: Gmail knows one app password, Microsoft ended the access
    let good = 'nouveaumotdepasse';
    const tried = [];
    const deps = srv.accounts.deps;
    const check = (password) => { tried.push(password); if (password !== good) throw Object.assign(new Error(AUTH), { code: 'auth' }); };
    deps.mail = { ...deps.mail, testMail: async ({ password }) => check(password), syncMail: async ({ password }) => { check(password); return { added: 0 }; } };
    let msEnded = true;
    deps.microsoft = { ...deps.microsoft,
      refresh: async () => {
        if (msEnded === 'offline') throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND secret-host'), { code: 'ENOTFOUND' }) });
        if (msEnded === 'busy') throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new AggregateError([Object.assign(new Error('connect ETIMEDOUT 1.2.3.4:443'), { code: 'ETIMEDOUT', address: '1.2.3.4' }), Object.assign(new Error('connect ENETUNREACH 2a00::1'), { code: 'ENETUNREACH', address: '2a00::1' })]), { code: 'ETIMEDOUT' }) });
        if (msEnded) throw Object.assign(new Error('Connexion Microsoft expirée ou révoquée : reconnecte le compte.'), { code: 'relogin' });
        return { access_token: 't' };
      },
      outlookEvents: async () => [], syncOutlookMail: async () => ({ added: 0 }) };
    const api = async (p, method = 'GET', body, headers = {}) => {
      const r = await fetch(srv.url + p, { method, headers: method === 'GET' ? {} : { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json();
      return Array.isArray(j) ? j : { status: r.status, ...j };
    };
    const acct = async (id) => (await api('/api/accounts')).find((a) => a.id === id);

    await srv.accounts.syncAll();
    let L = await api('/api/accounts');
    const [g, i, o] = ['g1', 'i1', 'o1'].map((id) => L.find((a) => a.id === id));
    assert.deepStrictEqual([g.error, g.renew, g.renewable, g.relogin, g.retry], [AUTH, true, 'password', undefined, undefined]);
    assert.match(i.error, /Ce lien d'agenda ne marche plus/);
    assert.deepStrictEqual([i.renew, i.renewable], [true, 'url']);
    assert.deepStrictEqual([o.relogin, o.renewable], [true, undefined], 'Outlook: « Reconnecter », like Google');
    assert.deepStrictEqual(E.troubles(L).map((t) => [t.id, t.action]), [['o1', 'reconnect'], ['g1', 'renew'], ['i1', 'renew']]);
    // a busy agenda server is a passing failure, said by Cortex itself: not on the home page before 2 h, never « Claude »
    const [i2, i3] = ['i2', 'i3'].map((id) => L.find((a) => a.id === id));
    assert.deepStrictEqual([i2.error, i2.retry, i2.renew], ["Le serveur d'agenda répond 503 (erreur de son côté)", true, undefined]);
    assert.deepStrictEqual([i3.error, i3.retry], ["Le serveur d'agenda reçoit trop de demandes en ce moment : réessaie un peu plus tard.", true]);
    assert.strictEqual(E.troubles([{ ...i3, lastSync: Date.now() - 3 * H }]).length, 1, 'told after 2 h');

    // a new app password: a wrong one is refused and changes nothing; the assistant may not do it
    let r = await api('/api/accounts/renew', 'POST', { id: 'g1', value: 'faux mot de passe' });
    assert.strictEqual(r.status, 400); assert.match(r.error, /Identifiants refusés/);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8').includes(plain('ancien')), true, 'the old one stays');
    r = await api('/api/accounts/renew', 'POST', { id: 'g1', value: 'nouveau mot de passe' }, { 'X-Cortex-Chat': 'c1' });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(tried.filter((p) => p === 'nouveaumotdepasse').length, 0, 'not even tried for the assistant');
    // the right one, typed with Google's spaces: checked, kept encrypted, then the box syncs again
    r = await api('/api/accounts/renew', 'POST', { id: 'g1', value: 'nouveau motde passe' });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.error, null);
    await until(async () => { const a = await acct('g1'); return !a.syncing && a.lastSync > Date.now() - 60e3; });
    assert.strictEqual((await acct('g1')).error, null);
    assert.ok(!fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8').includes('nouveaumotdepasse'), 'never in clear');
    // a link that no longer works, then the new one
    r = await api('/api/accounts/renew', 'POST', { id: 'i1', value: link('ancien.ics') });
    assert.strictEqual(r.status, 400); assert.match(r.error, /ne marche plus/);
    r = await api('/api/accounts/renew', 'POST', { id: 'i1', value: link('nouveau.ics') });
    assert.strictEqual(r.status, 200);
    await until(async () => { const a = await acct('i1'); return !a.syncing && a.events === 1; });
    assert.strictEqual((await acct('i1')).error, null);
    // Outlook is signed in again on Microsoft's page, not here
    r = await api('/api/accounts/renew', 'POST', { id: 'o1', value: 'x' });
    assert.strictEqual(r.status, 400); assert.match(r.error, /page de Microsoft/);
    assert.strictEqual((await api('/api/accounts/renew', 'POST', { id: 'nope', value: 'x' })).status, 400);
    // an ended access stays ended through a network failure: « Reconnecter » is still offered
    msEnded = 'offline';
    await srv.accounts.sync('o1');
    assert.deepStrictEqual([(await acct('o1')).relogin, (await acct('o1')).error], [true, 'Pas de connexion à Internet, ou le service ne répond pas. Réessaie dans un instant.']);
    // every address timed out: the log says why (codes only), the sentence does not accuse the Internet connection
    msEnded = 'busy';
    const logged = []; const log = console.error; console.error = (...x) => logged.push(x.join(' '));
    try { await srv.accounts.sync('o1'); } finally { console.error = log; }
    assert.match(logged.join('\n'), /^synchro outlook o1 : réseau, ETIMEDOUT \(IPv4\), ENETUNREACH \(IPv6\) ; boucle retenue \d+ ms au plus$/m);
    assert.ok(!/1\.2\.3\.4|2a00/.test(logged.join('\n') + JSON.stringify(await acct('o1'))), 'no address');
    assert.strictEqual((await acct('o1')).error, 'Le service met trop de temps à répondre. Réessaie dans un instant.');
    assert.ok(require('net').getDefaultAutoSelectFamilyAttemptTimeout() >= 2500, 'the server gives each address time to answer');
    // once Microsoft lets Cortex in again, the account is fine
    msEnded = false;
    await srv.accounts.sync('o1');
    assert.deepStrictEqual([(await acct('o1')).relogin, (await acct('o1')).error], [false, null]);
    assert.deepStrictEqual(E.troubles(await api('/api/accounts')), []);

    // what a route answers when a service fails is said in French, with retry when trying again may work
    deps.calendar = { ...deps.calendar, syncIcs: async () => { throw new Error('fetch failed'); } };
    r = await api('/api/accounts', 'POST', { type: 'ics', label: 'X', url: link('autre.ics') });
    assert.deepStrictEqual([r.status, r.error, r.retry], [400, 'Le service n\'a pas répondu à Cortex. Réessaie dans un instant.', true]);
    r = await api('/api/accounts', 'POST', { type: 'nope' });
    assert.deepStrictEqual([r.status, r.error, r.retry], [400, 'Type de compte inconnu', undefined], 'its own messages are kept');
    // the page and the phone load the translator
    for (const page of ['/', '/m.html']) assert.match(await (await fetch(srv.url + page)).text(), /<script src="\/errors\.js"><\/script>/);
    assert.match(await (await fetch(srv.url + '/errors.js')).text(), /CortexErrors/);
    console.log('errors: OK');
  } catch (err) { console.error(err); process.exitCode = 1; }
  srv.close(); srv.server.closeAllConnections?.(); web.close();
  process.exit(process.exitCode || 0);
});
