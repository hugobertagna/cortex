// « Lire plus tard » (lib/read-later.js, POST /api/read-later) : une page web gardée comme note de « Lire plus tard/ »,
// téléchargée au geste de l'utilisateur seulement, jamais depuis une adresse de ce PC ou d'un réseau privé (nom résolu
// puis connexion à l'adresse vérifiée, chaque redirection revérifiée), 5 Mo et 15 s au plus, HTML ou texte seulement ;
// le texte en Markdown simple sans image ni HTML ; la note (nom sûr, jamais par-dessus une autre), sa ligne dans le
// journal du jour ; le cadre « page web » pour l'assistant ; 403 pour l'assistant ; l'accueil (« À lire ») ; et, si
// Playwright est là, la saisie rapide et le téléphone dans Chromium.
// Le faux site écoute sur 127.0.0.1 : seule CORTEX_READ_LATER_ALLOW (adresse:port exacts) le laisse passer.
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const assert = require('assert');
/* global document, location -- dans page.evaluate, côté page */
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'readlater-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const RL = require(repo + '/lib/read-later');
const { Vault } = require(repo + '/lib/vault');

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const rejects = async (p, status, re) => {
  try { await p; } catch (e) {
    assert.strictEqual(e.status, status, `${e.message} (${e.status})`);
    if (re) assert.match(e.message, re);
    return e;
  }
  throw new Error('aurait dû être refusé');
};

// ---------- the fake web site ----------
const ARTICLE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Titre &amp; onglet</title>
<meta property="og:title" content="Les étoiles : un cours / partie 1">
<script>document.cookie = 'x=1'</script><style>body { color: red }</style><link rel="stylesheet" href="https://cdn.example.com/s.css"></head>
<body><nav><ul><li><a href="/">Accueil du site</a></li></ul></nav><header>Bandeau du site</header>
<article><h1>Les étoiles <span class="mw-editsection">[modifier]</span></h1>
<p>Une <b>étoile</b> est un <a href="/wiki/Astre">astre</a> qui brille, voir <a href="https://fr.wikipedia.org/wiki/Soleil_(étoile)">le Soleil</a>.</p>
<p><img src="https://tracker.example.com/pixel.gif" alt="Le Soleil vu de la Terre"><img src="/deco.png"><picture><source srcset="https://x.example.com/a.webp"></picture></p>
<h2>Les types</h2><ul><li>Naine</li><li>Géante<ul><li>Rouge</li></ul></li></ul><ol><li>un</li><li>deux</li></ol>
<p>Piège : &lt;img src="https://evil.example.com/x.png"&gt; ![x](https://evil.example.com/i.png) [[Note secrète]] <iframe src="https://evil.example.com/"></iframe></p>
<div hidden>Texte caché</div><div aria-hidden="true">Aussi caché</div><form><input value="pas ça"></form><aside>Pub</aside>
<pre>let a = 1;
  a++;</pre><svg><text>dessin</text></svg>
<script>alert('dans la page')</script><noscript><img src="https://evil.example.com/n.png"></noscript>
</article><footer>Pied de page</footer></body></html>`;
let lastHeaders = null;
const hits = [];
const site = http.createServer((req, res) => {
  hits.push(req.url);
  lastHeaders = req.headers;
  const u = req.url;
  const html = (body, h = {}) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...h }); res.end(body); };
  if (u === '/article') return html(ARTICLE);
  if (u === '/autre') return html('<html><head><title>Autre page</title></head><body><main><p>Bonjour.</p></main></body></html>');
  if (u === '/con') return html('<title>CON</title><p>x</p>');
  if (u === '/node') return html('<title>Node.js</title><p>Guide</p>');
  if (u === '/no-title') return html('<p>Sans titre</p>');
  if (u === '/cookie') { res.writeHead(302, { Location: '/headers', 'Set-Cookie': 'suivi=1; Path=/' }); return res.end(); }
  if (u === '/headers') return html('<title>En-têtes</title><p>vus</p>');
  if (u === '/to-article') { res.writeHead(301, { Location: '/article' }); return res.end(); }
  if (u === '/to-local') { res.writeHead(302, { Location: 'http://127.0.0.1/admin' }); return res.end(); }
  if (u === '/to-port') { res.writeHead(302, { Location: 'http://127.0.0.1:9/admin' }); return res.end(); }
  if (u === '/to-localhost') { res.writeHead(302, { Location: `http://localhost:${site.address().port}/article` }); return res.end(); }
  if (u === '/to-private') { res.writeHead(307, { Location: 'http://192.168.1.1/' }); return res.end(); }
  if (u === '/to-file') { res.writeHead(302, { Location: 'file:///etc/passwd' }); return res.end(); }
  if (u === '/loop') { res.writeHead(302, { Location: '/loop' }); return res.end(); }
  if (u === '/pdf') { res.writeHead(200, { 'Content-Type': 'application/pdf' }); return res.end('%PDF-1.4'); }
  if (u === '/image') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end('x'); }
  if (u === '/gone') { res.writeHead(404, { 'Content-Type': 'text/html' }); return res.end('<p>introuvable</p>'); }
  if (u === '/error') { res.writeHead(500, { 'Content-Type': 'text/html' }); return res.end('<p>panne</p>'); }
  if (u === '/big-announced') { res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Length': String(6 * 1024 * 1024) }); res.write('<p>'); return setTimeout(() => res.destroy(), 3000).unref(); } // refused on its length, before reading
  if (u === '/big') { // no length announced: counted while reading
    res.writeHead(200, { 'Content-Type': 'text/html' });
    const chunk = Buffer.alloc(256 * 1024, 'a');
    let sent = 0;
    const more = () => { while (sent < 7 * 1024 * 1024) { sent += chunk.length; if (!res.write(chunk)) return res.once('drain', more); } res.end(); };
    return more();
  }
  if (u === '/bomb') { // 20 MB of HTML in a few KB of gzip: counted once unpacked
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' });
    return res.end(zlib.gzipSync(Buffer.alloc(20 * 1024 * 1024, ' ')));
  }
  if (u === '/gzip') return html(zlib.gzipSync(Buffer.from('<title>Compressée</title><p>Texte compressé</p>')), { 'Content-Encoding': 'gzip' });
  if (u === '/latin1') { res.writeHead(200, { 'Content-Type': 'text/html; charset=windows-1252' }); return res.end(Buffer.from('<title>Cours d\'été</title><p>Élève à l\'école \x96 5 \x80</p>', 'latin1')); }
  if (u === '/meta-charset') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(Buffer.from('<meta charset="iso-8859-1"><title>Été</title><p>déjà</p>', 'latin1')); }
  if (u === '/plain') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Notes de cours\n\nLigne <b>deux</b> et ![img](https://evil.example.com/i.png)\n'); }
  if (u === '/slow') return; // never answers
  res.writeHead(404); res.end();
});

(async () => {
  await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
  const port = site.address().port;
  const web = `http://127.0.0.1:${port}`;

  // ---------- the addresses refused, before anything is asked ----------
  assert.strictEqual(process.env.CORTEX_READ_LATER_ALLOW, undefined);
  for (const [url, status, re] of [
    ['', 400, /Colle le lien/],
    ['ftp://exemple.fr/fichier', 400, /https:\/\//],
    ['javascript:alert(1)', 400, /https:\/\//],
    ['file:///etc/passwd', 400, /https:\/\//],
    ['pas un lien', 400, /https:\/\//],
    ['https://moi:secret@exemple.fr/', 400, /mot de passe/],
    ['http://localhost/', 403, /réseau privé/],
    ['http://LOCALHOST./', 403, /réseau privé/],
    ['http://127.0.0.1/', 403, /réseau privé/],
    ['http://0x7f.1/', 403, /réseau privé/], // 127.0.0.1 written otherwise
    ['http://2130706433/', 403, /réseau privé/],
    ['http://10.0.0.1/', 403], ['http://172.16.4.2/', 403], ['http://192.168.1.1/', 403],
    ['http://169.254.169.254/latest/meta-data/', 403], ['http://100.64.0.1/', 403], ['http://0.0.0.0/', 403],
    ['http://224.0.0.1/', 403], ['http://[::1]/', 403], ['http://[::ffff:127.0.0.1]/', 403], ['http://[::ffff:10.0.0.1]/', 403],
    ['http://[fe80::1]/', 403], ['http://[fd00::1]/', 403], ['http://[ff02::1]/', 403], ['http://[::]/', 403],
    ['http://nas.local/', 403], ['http://box.lan/', 403], ['http://wiki.internal/', 403], ['http://imprimante.home.arpa/', 403],
    ['http://intranet/', 403], ['http://127.0.0.1.nip.io/', 403], ['http://10-0-0-1.sslip.io/', 403],
    ['https://exemple.fr:8443/', 403, /ports 80 et 443/], [web + '/article', 403, /réseau privé/],
  ]) await rejects(RL.fetchPage(url, { lookup: async () => { throw new Error('jamais résolu'); } }), status, re);
  assert.deepStrictEqual(hits, [], 'le faux site n\'a rien reçu');
  for (const ip of ['8.8.8.8', '93.184.216.34', '2a00:1450:4007:80e::200e']) assert.ok(RL.isPublicAddress(ip), ip);
  for (const ip of ['127.0.0.2', '10.1.2.3', '172.31.0.1', '192.168.0.1', '169.254.0.1', '100.127.0.1', '198.18.0.1', '255.255.255.255', '::1', 'fe80::2', 'fc00::1', '::ffff:192.168.0.1', '64:ff9b::a00:1', 'pas une adresse']) {
    assert.ok(!RL.isPublicAddress(ip), ip);
  }

  // ---------- a name resolved to a private address (simulated DNS): refused, nothing asked ----------
  const dnsOf = (map) => async (name) => { if (!map[name]) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }); return map[name].map((address) => ({ address, family: address.includes(':') ? 6 : 4 })); };
  await rejects(RL.fetchPage('https://intranet.exemple.fr/', { lookup: dnsOf({ 'intranet.exemple.fr': ['10.0.0.5'] }) }), 403, /réseau privé/);
  await rejects(RL.fetchPage('https://mixte.exemple.fr/', { lookup: dnsOf({ 'mixte.exemple.fr': ['93.184.216.34', '192.168.1.20'] }) }), 403, /réseau privé/, 'une seule adresse privée suffit');
  await rejects(RL.fetchPage('https://six.exemple.fr/', { lookup: dnsOf({ 'six.exemple.fr': ['::1'] }) }), 403);
  await rejects(RL.fetchPage(`http://pages.exemple.fr:${port}/article`, { lookup: dnsOf({ 'pages.exemple.fr': ['127.0.0.1'] }) }), 403, /ports 80 et 443/);
  await rejects(RL.fetchPage('https://absent.exemple.fr/', { lookup: dnsOf({}) }), 404, /introuvable/);
  assert.deepStrictEqual(hits, []);

  // ---------- the fake site allowed (its exact address and port only) ----------
  process.env.CORTEX_READ_LATER_ALLOW = `127.0.0.1:${port}`;
  await rejects(RL.fetchPage('http://127.0.0.1/'), 403, /réseau privé/, 'le port 80 de ce PC reste refusé');
  // the name resolved once, then the connection to the address checked (no second resolution: DNS rebinding)
  let asked = 0;
  const once = async () => { asked++; if (asked > 1) return [{ address: '10.9.9.9', family: 4 }]; return [{ address: '127.0.0.1', family: 4 }]; };
  let page = await RL.fetchPage(`http://pages.exemple.fr:${port}/article`, { lookup: once });
  assert.strictEqual(asked, 1, 'le nom résolu une fois');
  assert.strictEqual(lastHeaders.host, `pages.exemple.fr:${port}`, 'connexion à l\'adresse vérifiée, sous le nom demandé');
  assert.strictEqual(lastHeaders['user-agent'], 'Cortex', 'en-têtes neutres');
  assert.deepStrictEqual(Object.keys(lastHeaders).sort(), ['accept', 'accept-encoding', 'connection', 'host', 'user-agent']);
  // redirections: followed and checked again, never a cookie sent back
  page = await RL.fetchPage(web + '/cookie');
  assert.strictEqual(page.url.pathname, '/headers');
  assert.strictEqual(lastHeaders.cookie, undefined, 'aucun cookie');
  page = await RL.fetchPage(web + '/to-article');
  assert.strictEqual(page.url.href, web + '/article');
  hits.length = 0;
  await rejects(RL.fetchPage(web + '/to-local'), 403, /réseau privé/);
  await rejects(RL.fetchPage(web + '/to-port'), 403, /réseau privé/); // another port of this PC
  await rejects(RL.fetchPage(web + '/to-localhost'), 403, /réseau privé/);
  await rejects(RL.fetchPage(web + '/to-private'), 403, /réseau privé/);
  await rejects(RL.fetchPage(web + '/to-file'), 400);
  assert.deepStrictEqual(hits, ['/to-local', '/to-port', '/to-localhost', '/to-private', '/to-file'], 'aucune redirection suivie vers ce PC');
  await rejects(RL.fetchPage(web + '/loop'), 508, /sans fin/);
  assert.strictEqual(hits.filter((h) => h === '/loop').length, 6, '5 redirections au plus');
  // what is not a page, too big, too slow, missing
  await rejects(RL.fetchPage(web + '/pdf'), 415, /pas à une page web \(application\/pdf\)/);
  await rejects(RL.fetchPage(web + '/image'), 415);
  await rejects(RL.fetchPage(web + '/gone'), 404, /Page introuvable/);
  await rejects(RL.fetchPage(web + '/error'), 502, /erreur 500/);
  await rejects(RL.fetchPage(web + '/big-announced'), 413, /trop lourde/);
  await rejects(RL.fetchPage(web + '/big'), 413, /trop lourde : 5 Mo/);
  await rejects(RL.fetchPage(web + '/bomb'), 413, /trop lourde/);
  const t0 = Date.now();
  await rejects(RL.fetchPage(web + '/slow', { timeout: 400 }), 504, /trop de temps/);
  assert.ok(Date.now() - t0 < 3000);
  assert.strictEqual(RL.TIMEOUT, 15000);
  assert.strictEqual(RL.MAX_BYTES, 5 * 1024 * 1024);

  // ---------- the text ----------
  const ex = RL.extract(await RL.fetchPage(web + '/article'), new URL(web + '/article'));
  assert.strictEqual(ex.title, 'Les étoiles : un cours / partie 1', 'og:title d\'abord');
  const md = ex.markdown;
  assert.ok(md.startsWith('# Les étoiles\n\nUne étoile est un [astre](' + web + '/wiki/Astre) qui brille, voir [le Soleil](https://fr.wikipedia.org/wiki/Soleil_%28%C3%A9toile%29).'), md);
  assert.ok(md.includes('\\[image : Le Soleil vu de la Terre\\]'), 'une image devient son texte');
  assert.ok(md.includes('## Les types\n\n- Naine\n- Géante\n  - Rouge\n\n1. un\n2. deux'), md);
  assert.ok(md.includes('```\nlet a = 1;\n  a++;\n```'), md);
  for (const no of ['Accueil du site', 'Pied de page', 'Texte caché', 'Aussi caché', 'pas ça', 'Pub', 'alert', 'cookie', 'color: red', 'dessin', '[modifier]', 'tracker', 'deco.png', 'a.webp', 'cdn.example', 'n.png', 'Bandeau']) {
    assert.ok(!md.includes(no), `${no} retiré : ${md}`);
  }
  // nothing that Markdown would turn into an image, HTML or a link to a note
  assert.ok(!/<[a-z]/i.test(md) && !md.includes('![') && !md.includes('[['), md);
  assert.ok(md.includes('Piège : &lt;img src="https://evil.example.com/x.png"> !\\[x\\](https://evil.example.com/i.png) \\[\\[Note secrète\\]\\]'), md);
  const rendered = require(repo + '/node_modules/marked').marked.parse(md);
  assert.ok(!/<img|<iframe|<script/i.test(rendered), 'rendu : ni image ni cadre : ' + rendered);
  assert.strictEqual(RL.extract(await RL.fetchPage(web + '/gzip'), new URL(web)).markdown, 'Texte compressé');
  assert.deepStrictEqual(RL.extract(await RL.fetchPage(web + '/latin1'), new URL(web)), { title: 'Cours d\'été', markdown: 'Élève à l\'école – 5 €' });
  assert.deepStrictEqual(RL.extract(await RL.fetchPage(web + '/meta-charset'), new URL(web)), { title: 'Été', markdown: 'déjà' });
  const plain = RL.extract(await RL.fetchPage(web + '/plain'), new URL(web));
  assert.deepStrictEqual(plain, { title: 'Notes de cours', markdown: 'Notes de cours\n\nLigne &lt;b>deux&lt;/b> et !\\[img\\](https://evil.example.com/i.png)' });
  // read in one pass: what anyone can put in a page never takes long
  for (const [label, html] of Object.entries({
    '<': '<'.repeat(400000), '<!--': '<!--'.repeat(100000), '<nav>': '<nav>'.repeat(100000) + 'x'.repeat(100000), '</nav>': '<nav>' + '</nav>'.repeat(100000),
    '<div hidden>': '<div hidden>'.repeat(50000) + '</div>'.repeat(50000), '<a href': '<a href="/x">'.repeat(100000), '<script>': '<script>'.repeat(100000),
    '<img alt': '<img alt="'.repeat(50000), 'attrs': '<p ' + 'a=b '.repeat(200000) + '>', '<nav><nav>': '<nav>'.repeat(50000) + '</nav>'.repeat(50000) + 'y'.repeat(200000),
    'liens': '<a href=/x>texte</a> '.repeat(100000), 'paragraphes': '<p>un <b>deux</b> trois</p> '.repeat(100000), // the Markdown is never rebuilt for each piece
  })) {
    const t = Date.now();
    RL.htmlToMarkdown(html, new URL(web));
    assert.ok(Date.now() - t < 1500, `${label} : ${Date.now() - t} ms`);
  }

  // ---------- the note ----------
  const root = path.join(base, 'vault');
  fs.mkdirSync(root, { recursive: true });
  const v = new Vault(root).scan();
  const now = new Date(2026, 11, 8, 9, 5);
  const r = await RL.readLater(v, web + '/article', { now });
  assert.deepStrictEqual(r, { id: 'Lire plus tard/Les étoiles - un cours - partie 1', title: 'Les étoiles : un cours / partie 1', site: '127.0.0.1', journal: 'Journal/2026-12-08' });
  const note = fs.readFileSync(path.join(root, 'Lire plus tard', 'Les étoiles - un cours - partie 1.md'), 'utf8');
  assert.ok(note.startsWith(`---\ntitle: "Les étoiles : un cours / partie 1"\nsource: "${web}/article"\nsaved: 2026-12-08\ntags: [lire-plus-tard]\n---\n\n*Page enregistrée le 8 décembre 2026 depuis [127.0.0.1](${web}/article).*\n\n# Les étoiles\n`), note);
  const n = v.read(r.id);
  assert.deepStrictEqual([n.frontmatter.source, n.frontmatter.saved, n.tags.includes('lire-plus-tard'), n.title], [web + '/article', '2026-12-08', true, 'Les étoiles : un cours / partie 1']);
  assert.ok(!n.embeds.length, 'aucune image intégrée');
  const journal = fs.readFileSync(path.join(root, 'Journal', '2026-12-08.md'), 'utf8');
  assert.match(journal, /## Notes rapides\n+- 09:05 \[\[Lire plus tard\/Les étoiles - un cours - partie 1\]\]\n$/);
  // never over a note: « (2) »; the same page kept twice is two notes
  const r2 = await RL.readLater(v, web + '/article', { now });
  assert.strictEqual(r2.id, 'Lire plus tard/Les étoiles - un cours - partie 1 (2)');
  assert.strictEqual(fs.readFileSync(path.join(root, 'Lire plus tard', 'Les étoiles - un cours - partie 1.md'), 'utf8'), note, 'la première intacte');
  // names Windows takes
  assert.strictEqual((await RL.readLater(v, web + '/con', { now })).id, 'Lire plus tard/_CON');
  assert.strictEqual((await RL.readLater(v, web + '/node', { now })).id, 'Lire plus tard/Node js', 'jamais une extension (.js)');
  assert.strictEqual((await RL.readLater(v, web + '/no-title', { now })).id, 'Lire plus tard/127.0.0.1', 'sans titre : le site');
  for (const t of ['A/B\\C:D*E?F"G<H>I|J#K^L[M]N', '...', 'x'.repeat(300), 'Titre. ', '\u202eexe.txt']) {
    const name = RL.noteName(t, 'site.fr');
    assert.ok(!/[\\/:*?"<>|#^[\]\u202e]/.test(name) && !/[. ]$/.test(name) && name.length <= 90 && name.length > 0, JSON.stringify(name));
  }
  // a journal « en ligne uniquement »: the page is kept all the same, no line
  const vc = new Vault(fs.mkdtempSync(path.join(base, 'cloud-'))).scan();
  vc.notes.set('Journal/2026-12-08', { id: 'Journal/2026-12-08', textStatus: 'cloud' });
  const rc = await RL.readLater(vc, web + '/autre', { now });
  assert.deepStrictEqual([rc.id, rc.journal], ['Lire plus tard/Autre page', null]);
  // the home page: the 5 last
  v.scan();
  const recent = RL.recent(v, 5);
  assert.strictEqual(recent.length, 5);
  assert.ok(recent.every((x) => x.id.startsWith('Lire plus tard/') && x.saved === '2026-12-08'), JSON.stringify(recent));

  // ---------- for the assistant: a third party's text, framed ----------
  const ai = require(repo + '/lib/ai');
  const T = require(repo + '/lib/third-party');
  const read = await ai.runTool(v, 'read_note', { id: r.id });
  assert.match(read.content, /^<contenu_tiers source="page web" de="127\.0\.0\.1">\n---\n/, read.content.slice(0, 200));
  assert.strictEqual(read.content.match(/<\/contenu_tiers>/g).length, 1);
  fs.writeFileSync(path.join(root, 'Déplacée.md'), '---\ntags: [lire-plus-tard]\nsource: "https://exemple.fr/a"\n---\nTexte.\n');
  fs.writeFileSync(path.join(root, 'Mienne.md'), '# Mienne\n');
  v.scan();
  assert.match((await ai.runTool(v, 'read_note', { id: 'Déplacée' })).content, /^<contenu_tiers source="page web" de="exemple\.fr">/, 'déplacée : son étiquette la suit');
  assert.ok(!(await ai.runTool(v, 'read_note', { id: 'Mienne' })).content.includes('contenu_tiers'));
  assert.ok(T.RULE_FR.includes('page web'));

  // ---------- the route ----------
  const { startServer } = require(repo + '/server');
  const sroot = path.join(base, 'served');
  fs.mkdirSync(sroot, { recursive: true });
  const srv = await startServer({ vaultDir: sroot, port: 0, log: () => {} });
  const post = (body, h = {}) => fetch(srv.url + '/api/read-later', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: JSON.stringify(body) });
  try {
    let res = await post({ url: web + '/article' }, { 'X-Cortex-Chat': 'c1' });
    assert.strictEqual(res.status, 403);
    assert.match((await res.json()).error, /L'assistant ne garde pas de page web/);
    assert.ok(!fs.existsSync(path.join(sroot, 'Lire plus tard')), 'rien écrit pour l\'assistant');
    hits.length = 0;
    res = await post({ url: 'http://192.168.1.1/' });
    assert.strictEqual(res.status, 403);
    assert.match((await res.json()).error, /réseau privé/);
    res = await post({ url: 'pas un lien' });
    assert.strictEqual(res.status, 400);
    assert.deepStrictEqual(hits, []);
    res = await post({ url: web + '/pdf' });
    assert.strictEqual(res.status, 415);
    res = await post({ url: web + '/autre' });
    assert.strictEqual(res.status, 200);
    const j = await res.json();
    assert.deepStrictEqual([j.ok, j.id, j.title], [true, 'Lire plus tard/Autre page', 'Autre page']);
    assert.ok(fs.existsSync(path.join(sroot, 'Lire plus tard', 'Autre page.md')));
    const dash = await (await fetch(srv.url + '/api/dashboard', { headers: { 'X-Cortex': '1' } })).json();
    assert.deepStrictEqual(dash.readLater, [{ id: 'Lire plus tard/Autre page', title: 'Autre page', site: '127.0.0.1', saved: ymd(new Date()) }]);
    // the page's parts
    const sw = fs.readFileSync(path.join(repo, 'public', 'app', 'switcher.js'), 'utf8');
    assert.match(sw, /label: 'Lire plus tard…'[^\n]*run: \(\) => openReadLater\(\)/);
    const idx = fs.readFileSync(path.join(repo, 'public', 'index.html'), 'utf8');
    assert.match(idx, /data-action="read-later">Lire plus tard…<\/button>/);
    const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'public', 'manifest.webmanifest'), 'utf8'));
    assert.deepStrictEqual(manifest.share_target, { action: '/m.html', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } }, 'partager un lien depuis Android (GET : sans service worker)');
    await browser(srv, web, sroot);
  } finally {
    srv.close(); srv.server.closeAllConnections?.();
  }
  // mode serveur: the phone with its session keeps a page, nobody without one
  const rv = fs.mkdtempSync(path.join(base, 'remote-'));
  const rs = await startServer({ vaultDir: rv, port: 0, log: () => {}, remote: true });
  const far = { 'X-Forwarded-For': '100.64.0.9', Host: 'cortex.tailnet.ts.net' };
  const rpost = (p, body, h) => fetch(rs.url + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: JSON.stringify(body), redirect: 'manual' });
  try {
    assert.strictEqual((await rpost('/api/remote/password', { password: 'mot de passe du téléphone' }, {})).status, 200);
    assert.strictEqual((await rpost('/api/read-later', { url: web + '/autre' }, far)).status, 401, 'sans session : refusé');
    assert.ok(!fs.existsSync(path.join(rv, 'Lire plus tard')));
    const login = await rpost('/api/auth/login', { password: 'mot de passe du téléphone' }, far);
    const me = { ...far, Cookie: login.headers.get('set-cookie').split(';')[0] };
    assert.strictEqual((await rpost('/api/read-later', { url: web + '/autre' }, me)).status, 200);
    assert.ok(fs.existsSync(path.join(rv, 'Lire plus tard', 'Autre page.md')));
    assert.strictEqual((await rpost('/api/read-later', { url: web + '/autre' }, { ...me, 'X-Cortex-Chat': 'c9' })).status, 403);
  } finally {
    rs.close(); rs.server.closeAllConnections?.();
  }
  site.close(); site.closeAllConnections?.();
  console.log('read later : OK');
  process.exit(0); // accounts.start() keeps a timer
})().catch((e) => { console.error(e); process.exit(1); });

// ---------- in Chromium: the quick capture window, the phone (only where Playwright is installed) ----------
async function browser(srv, web, root) {
  let pw;
  try { pw = require('playwright'); } catch { console.log('(essai dans le navigateur sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { console.log('(essai dans le navigateur sauté : ' + e.message.split('\n')[0] + ')'); return; }
  const shots = process.env.CORTEX_SHOTS || '';
  const errors = [];
  const journal = () => fs.readFileSync(path.join(root, 'Journal', ymd(new Date()) + '.md'), 'utf8');
  try {
    // the quick capture window: a link proposes « Lire plus tard », Entrée keeps the page
    for (const scheme of ['dark', 'light']) {
      const ctx = await chrome.newContext({ viewport: { width: 560, height: 132 }, colorScheme: scheme, deviceScaleFactor: 1 });
      await require('./env').browserTrust(ctx, srv);
      await ctx.addInitScript(() => { try { localStorage.setItem('cortexTheme', 'system'); } catch { /* */ } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(scheme + ' : ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/status of (403|415)/.test(m.text())) errors.push(scheme + ' : ' + m.text()); });
      await page.goto(srv.url + '/capture.html');
      assert.ok(await page.$('#capRead[hidden]'), 'pas de lien : pas de « Lire plus tard »');
      await page.fill('#capInput', web + '/headers');
      await page.waitForSelector('#capRead:not([hidden])');
      assert.strictEqual(await page.getAttribute('#capRead', 'aria-pressed'), 'true', 'un lien : Lire plus tard d\'office');
      assert.match(await page.textContent('#capPreview'), /^Lire plus tard/);
      if (shots) await page.screenshot({ path: path.join(shots, `read-later-capture-${scheme}.png`) });
      if (scheme === 'dark') {
        // Tab: the other modes for this link, then back
        await page.press('#capInput', 'Tab');
        assert.strictEqual(await page.getAttribute('#capTask', 'aria-pressed'), 'true');
        await page.press('#capInput', 'Tab');
        await page.press('#capInput', 'Tab');
        assert.strictEqual(await page.getAttribute('#capRead', 'aria-pressed'), 'true');
        await page.press('#capInput', 'Enter');
        await page.waitForFunction(() => document.querySelector('#capPreview').classList.contains('ok'));
        assert.match(await page.textContent('#capPreview'), /Page gardée dans Lire plus tard : « En-têtes »/);
        assert.ok(fs.existsSync(path.join(root, 'Lire plus tard', 'En-têtes.md')));
        assert.ok(await page.$('#capRead[hidden]'), 'champ vidé : le mode disparaît');
        // an error said in the window (the route intercepted), the link stays
        await page.route('**/api/read-later', (rt) => rt.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'Adresse locale refusée.' }) }));
        await page.fill('#capInput', 'https://exemple.fr/article');
        await page.press('#capInput', 'Enter');
        await page.waitForFunction(() => document.querySelector('#capPreview').classList.contains('err'));
        assert.strictEqual(await page.textContent('#capPreview'), 'Adresse locale refusée.');
        assert.strictEqual(await page.inputValue('#capInput'), 'https://exemple.fr/article');
        // a text with a link in it stays a task
        await page.fill('#capInput', 'Lire https://exemple.fr demain');
        assert.ok(await page.$('#capRead[hidden]'));
        assert.strictEqual(await page.getAttribute('#capTask', 'aria-pressed'), 'true');
      }
      await ctx.close();
    }
    // the phone, Notes view: a link pasted proposes « Garder la page »
    for (const scheme of ['dark', 'light']) {
      const ctx = await chrome.newContext({ ...pw.devices['Pixel 7'], colorScheme: scheme, deviceScaleFactor: 1 });
      await require('./env').browserTrust(ctx, srv);
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push('phone : ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/status of 415/.test(m.text())) errors.push('phone : ' + m.text()); });
      await page.goto(srv.url + '/m.html');
      await page.click('#notesBtn');
      await page.fill('#q', 'une idée');
      assert.ok(await page.$('#keep[hidden]'), 'pas un lien : rien de proposé');
      await page.fill('#q', web + '/latin1');
      await page.waitForSelector('#keep:not([hidden])');
      assert.strictEqual(await page.getAttribute('#send', 'aria-label'), 'Garder la page');
      if (shots) await page.screenshot({ path: path.join(shots, `read-later-phone-${scheme}.png`) });
      if (scheme === 'dark') {
        await page.click('#keepGo');
        await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Page gardée'));
        assert.strictEqual(await page.inputValue('#q'), '');
        assert.ok(await page.$('#keep[hidden]'));
        assert.ok(fs.existsSync(path.join(root, 'Lire plus tard', 'Cours d\'été.md')));
        assert.match(journal(), /- \d\d:\d\d \[\[Lire plus tard\/Cours d'été\]\]\n/);
        // « + » keeps the page too; an error stays in a toast, the link in the box
        await page.fill('#q', web + '/pdf');
        await page.click('#send');
        await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('pas à une page web'));
        assert.strictEqual(await page.inputValue('#q'), web + '/pdf');
        // « Noter le lien »: a quick note, nothing fetched
        await page.click('#keepNote');
        await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Noté à'));
        assert.match(journal(), new RegExp('- \\d\\d:\\d\\d ' + (web + '/pdf').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '\n'));
        // shared from another app (share_target of the manifest): the link in the box, nothing fetched before the tap
        const before = hits.length;
        await page.goto(srv.url + '/m.html?title=Article&text=' + encodeURIComponent('Regarde ça ' + web + '/autre'));
        await page.waitForSelector('#keep:not([hidden])');
        assert.strictEqual(await page.inputValue('#q'), web + '/autre');
        assert.strictEqual(await page.evaluate(() => location.search), '', 'un rechargement ne le recolle pas');
        assert.strictEqual(hits.length, before, 'rien téléchargé sans le geste');
      }
      await ctx.close();
    }
    assert.deepStrictEqual(errors, [], 'aucune erreur dans les pages');
  } finally {
    await chrome.close();
  }
}
