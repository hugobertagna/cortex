// « Lire plus tard » : a web page (an article, a lesson, a Wikipedia page) kept in the folder of notes as Markdown, at
// the user's gesture only (POST /api/read-later of lib/routes/capture.js: the quick capture window, the phone, the PC).
//   - fetched once, from this PC: http or https, port 80 or 443, never an address of this PC or of a private network.
//     The name is resolved first (every address must be public), then the connection goes to the address checked
//     (lookup of http(s).request: no second resolution, so no DNS rebinding); each redirection is checked again
//     (5 at most); 15 s in all, 5 MB at most counted while reading, text/html or text/plain only; no cookie, neutral
//     headers (« Cortex », nothing about the user).
//   - read in one pass over its tags (anyone writes a page: no pattern that goes back, as htmlToText of lib/mail.js):
//     title (og:title, <title>), main text (the article, else <main>, else <body>; scripts, styles, menus, footers
//     dropped) as simple Markdown: headings, paragraphs, lists, links in text. Never an image nor anything that
//     loads from the Internet: an image becomes « [image : texte alt] », HTML written in the text is escaped.
//   - written to « Lire plus tard/<titre>.md » (a name Windows takes, never over a note: « (2) »), with its source in
//     the front matter, and a line « - HH:MM [[Lire plus tard/Titre]] » in today's journal (lib/capture.js).
// Its text comes from a third party: framed for the assistant (originOf of lib/third-party.js, source « page web »).
'use strict';
const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { normalizeSite } = require('./web-sites');
const { winSafeName } = require('./names');
const { openJournal, addToJournal, ymd } = require('./capture');

const FOLDER = 'Lire plus tard';
const TAG = 'lire-plus-tard';
const MAX_BYTES = 5 * 1024 * 1024; // the page as received (and once unpacked)
const TIMEOUT = 15000; // ms, every redirection included
const MAX_REDIRECTS = 5;
const MAX_TEXT = 400000; // characters of Markdown kept in the note
const MAX_URL = 4000;
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

const LOCAL = "Cortex ne garde pas une page de ce PC ni d'un réseau privé (box, NAS, intranet) : seulement une page publique d'Internet.";

// ---------- which addresses a page may come from ----------
// two lists: an IPv4 address is also checked against the IPv6 rules of a list (::ffff:0:0/96 would take them all)
const blocked4 = new net.BlockList();
const blocked6 = new net.BlockList();
for (const [a, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked4.addSubnet(a, bits, 'ipv4');
for (const [a, bits] of [
  ['::', 128], ['::1', 128], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 32],
  ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
]) blocked6.addSubnet(a, bits, 'ipv6');

/** An address of a public site: not this PC, a private network, link-local, CGNAT, multicast, reserved, IPv4 mapped. */
function isPublicAddress(ip) {
  const family = net.isIP(String(ip || ''));
  if (!family) return false;
  if (family === 4) return !blocked4.check(ip, 'ipv4');
  return !blocked6.check(ip, 'ipv6') && !blocked4.check(ip, 'ipv6'); // ::ffff:10.0.0.1 also by the IPv4 rules
}

// for the tests only: « 127.0.0.1:43210,… », an address and port the fake web server listens on
function testAllowed(ip, port) {
  const list = String(process.env.CORTEX_READ_LATER_ALLOW || '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes(`${ip}:${port}`) || list.includes(`[${ip}]:${port}`);
}

/**
 * A link typed or pasted by the user -> a URL object, or an error in French. Only http and https, port 80 or 443,
 * no name nor password in it, a host that is a public name (normalizeSite of lib/web-sites.js: no localhost, no
 * single word, no .local / .lan / .internal / .home.arpa, no 127.0.0.1.nip.io) or a public address.
 */
function checkUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) throw fail('Colle le lien de la page à garder.');
  if (s.length > MAX_URL) throw fail('Ce lien est trop long.');
  let u;
  try { u = new URL(s); } catch { throw fail("Ce n'est pas un lien vers une page web : il doit commencer par https://"); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw fail("Ce n'est pas un lien vers une page web : il doit commencer par https://");
  if (u.username || u.password) throw fail("Ce lien contient un nom ou un mot de passe : Cortex ne l'ouvre pas.");
  u.hash = '';
  const host = hostOf(u);
  const port = portOf(u);
  if (net.isIP(host)) {
    if (!isPublicAddress(host) && !testAllowed(host, port)) throw fail(LOCAL, 403);
  } else if (!normalizeSite(host)) throw fail(LOCAL, 403);
  if (!STD_PORT(port) && !process.env.CORTEX_READ_LATER_ALLOW) throw fail(PORT, 403); // and again with the address (resolve)
  return u;
}
const STD_PORT = (port) => port === 80 || port === 443;
const PORT = "Cortex n'ouvre que les pages web ordinaires (ports 80 et 443).";
const hostOf = (u) => u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
const portOf = (u) => Number(u.port) || (u.protocol === 'https:' ? 443 : 80);

/** The addresses of the host, all of them public (one private address is enough to refuse). -> { address, family } */
async function resolve(u, { lookup = dns.promises.lookup } = {}) {
  const host = hostOf(u);
  const port = portOf(u);
  if (net.isIP(host)) {
    if (!STD_PORT(port) && !testAllowed(host, port)) throw fail(PORT, 403);
    return { address: host, family: net.isIP(host) };
  }
  let list;
  try { list = await lookup(host, { all: true, verbatim: true }); } catch { throw fail(`Le site « ${host} » est introuvable : vérifie le lien, ou ta connexion à Internet.`, 404); }
  list = (Array.isArray(list) ? list : [list]).filter((a) => a && net.isIP(a.address));
  if (!list.length) throw fail(`Le site « ${host} » est introuvable : vérifie le lien, ou ta connexion à Internet.`, 404);
  if (list.some((a) => !isPublicAddress(a.address) && !testAllowed(a.address, port))) throw fail(LOCAL, 403);
  if (!STD_PORT(port) && !list.every((a) => testAllowed(a.address, port))) throw fail(PORT, 403);
  return { address: list[0].address, family: net.isIP(list[0].address) };
}

// ---------- the request, to the address checked ----------
function requestOnce(u, addr, deadline) {
  return new Promise((ok, ko) => {
    const lib = u.protocol === 'https:' ? https : http;
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    const req = lib.request({
      protocol: u.protocol,
      hostname: hostOf(u),
      servername: net.isIP(hostOf(u)) ? undefined : hostOf(u),
      port: portOf(u),
      path: u.pathname + u.search,
      method: 'GET',
      agent: false, // no connection shared with anything else, no cookie (Node keeps none)
      // the address checked by resolve, never a second answer of the DNS (DNS rebinding)
      lookup: (_name, opts, cb) => (opts && opts.all ? cb(null, [{ address: addr.address, family: addr.family }]) : cb(null, addr.address, addr.family)),
      headers: {
        'User-Agent': 'Cortex',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
        'Accept-Encoding': 'gzip, deflate, br',
      },
    });
    const timer = setTimeout(() => { req.destroy(); finish(ko, fail("Le site met trop de temps à répondre : réessaie plus tard.", 504)); }, Math.max(1, deadline - Date.now()));
    req.on('error', (e) => finish(ko, e.status ? e : fail(`Le site ne répond pas (${e.code || e.message}) : vérifie le lien, ou réessaie plus tard.`, 502)));
    req.on('response', (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        req.destroy();
        return finish(ok, { redirect: String(res.headers.location) });
      }
      if (status === 404 || status === 410) { res.resume(); req.destroy(); return finish(ko, fail('Page introuvable (erreur ' + status + ') : vérifie le lien.', 404)); }
      if (status >= 400 || status < 200) { res.resume(); req.destroy(); return finish(ko, fail(`Le site a refusé de donner la page (erreur ${status}).`, 502)); }
      const type = String(res.headers['content-type'] || '').toLowerCase();
      const mime = type.split(';')[0].trim();
      if (!['text/html', 'application/xhtml+xml', 'text/plain'].includes(mime)) {
        res.resume(); req.destroy();
        return finish(ko, fail(`Ce lien ne mène pas à une page web${mime ? ` (${mime})` : ''} : Cortex ne garde que les pages (HTML ou texte).`, 415));
      }
      const tooBig = () => fail(`Page trop lourde : ${MAX_BYTES / 1048576} Mo au plus.`, 413);
      if (Number(res.headers['content-length']) > MAX_BYTES) { res.resume(); req.destroy(); return finish(ko, tooBig()); }
      const enc = String(res.headers['content-encoding'] || '').trim().toLowerCase();
      let stream = res;
      if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
      else if (enc && enc !== 'identity') { res.resume(); req.destroy(); return finish(ko, fail('Le site envoie la page sous une forme que Cortex ne sait pas lire.', 502)); }
      const parts = [];
      let size = 0;
      stream.on('data', (c) => {
        size += c.length;
        if (size > MAX_BYTES) { finish(ko, tooBig()); req.destroy(); stream.destroy?.(); return; } // counted while reading, unpacked
        parts.push(c);
      });
      stream.on('end', () => finish(ok, { buf: Buffer.concat(parts), type, mime }));
      stream.on('error', () => finish(ko, fail("La page n'est pas arrivée entière : réessaie.", 502)));
      res.on('aborted', () => finish(ko, fail("La page n'est pas arrivée entière : réessaie.", 502)));
    });
    req.end();
  });
}

/**
 * Fetch a page the user asked for. -> { url (the last one, after redirections), buf, type, mime }.
 * opts.lookup: dns.promises.lookup by default (replaced by the tests); opts.timeout.
 */
async function fetchPage(raw, { lookup, timeout = TIMEOUT } = {}) {
  let u = checkUrl(raw);
  const deadline = Date.now() + timeout;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const addr = await Promise.race([
      resolve(u, { lookup }),
      new Promise((_, ko) => setTimeout(() => ko(fail("Le site met trop de temps à répondre : réessaie plus tard.", 504)), Math.max(1, deadline - Date.now())).unref?.()),
    ]);
    const r = await requestOnce(u, addr, deadline);
    if (!r.redirect) return { url: u, ...r };
    let next;
    try { next = new URL(r.redirect, u); } catch { throw fail('Le site renvoie vers une adresse invalide.', 502); }
    u = checkUrl(next.href); // every jump checked again: a public page may send to 127.0.0.1
  }
  throw fail('Le site renvoie de page en page sans fin : Cortex abandonne.', 508);
}

// ---------- the text: charset, then HTML -> Markdown in one pass ----------
function charsetOf(type, buf) {
  const from = (s) => {
    const at = s.indexOf('charset=');
    if (at < 0) return null;
    let i = at + 8;
    while (s[i] === '"' || s[i] === "'" || s[i] === ' ') i++;
    let j = i;
    while (j < s.length && /[a-z0-9_.:-]/.test(s[j])) j++;
    return s.slice(i, j) || null;
  };
  return from(type) || from(buf.subarray(0, 4096).toString('latin1').toLowerCase()) || 'utf-8';
}
function decode(buf, type) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return new TextDecoder('utf-8').decode(buf);
  try { return new TextDecoder(charsetOf(type, buf)).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

const ENT = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", euro: '€', pound: '£', cent: '¢', yen: '¥',
  rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', sbquo: '‚', bdquo: '„', laquo: '«', raquo: '»', hellip: '…',
  mdash: '—', ndash: '–', minus: '−', times: '×', divide: '÷', plusmn: '±', deg: '°', middot: '·', bull: '•',
  copy: '©', reg: '®', trade: '™', sect: '§', para: '¶', iexcl: '¡', iquest: '¿', shy: '', zwnj: '', zwj: '', thinsp: ' ', ensp: ' ', emsp: ' ',
  oelig: 'œ', OElig: 'Œ', aelig: 'æ', AElig: 'Æ', szlig: 'ß', sup2: '²', sup3: '³', frac12: '½', frac14: '¼', frac34: '¾',
};
const ACCENT = { acute: '́', grave: '̀', circ: '̂', uml: '̈', cedil: '̧', tilde: '̃', ring: '̊' };
const entity = (m, d, h, n) => {
  if (d || h) { const c = d ? Number(d) : parseInt(h, 16); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; }
  if (ENT[n] !== undefined) return ENT[n];
  if (ENT[n.toLowerCase()] !== undefined) return ENT[n.toLowerCase()];
  const a = n.match(/^([a-zA-Z])(acute|grave|circ|uml|cedil|tilde|ring)$/);
  return a ? (a[1] + ACCENT[a[2]]).normalize('NFC') : m;
};
const decodeEntities = (s) => String(s).replace(/&(?:#(\d{1,8})|#x([0-9a-f]{1,8})|([a-z][a-z0-9]{1,10}));/gi, entity);

// the attributes of a tag (« <a href="x" class=y hidden> ») read in one pass -> { href: 'x', class: 'y', hidden: '' }
function attrsOf(tag) {
  const out = {};
  let i = tag.search(/[\s/>]/);
  if (i < 0) return out;
  const n = tag.length;
  while (i < n) {
    while (i < n && /[\s/>]/.test(tag[i])) i++;
    let j = i;
    while (j < n && !/[\s=/>]/.test(tag[j])) j++;
    if (j === i) { i++; continue; }
    const name = tag.slice(i, j).toLowerCase();
    i = j;
    while (i < n && /\s/.test(tag[i])) i++;
    let value = '';
    if (tag[i] === '=') {
      i++;
      while (i < n && /\s/.test(tag[i])) i++;
      const q = tag[i];
      if (q === '"' || q === "'") {
        const end = tag.indexOf(q, i + 1);
        value = tag.slice(i + 1, end < 0 ? n : end);
        i = end < 0 ? n : end + 1;
      } else {
        j = i;
        while (j < n && !/[\s>]/.test(tag[j])) j++;
        value = tag.slice(i, j);
        i = j;
      }
    }
    if (!(name in out)) out[name] = decodeEntities(value);
  }
  return out;
}

// elements whose content is not text (skipped to their closing tag, no tag inside)
const RAW = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'title', 'xmp', 'iframe', 'object', 'canvas', 'video', 'audio', 'select']);
// elements dropped with what they hold (counted by depth: a menu inside a menu)
const DROP = new Set(['head', 'nav', 'footer', 'aside', 'form', 'button', 'svg', 'math', 'dialog', 'menu']);
const DROP_CLASS = /(^|\s)(mw-editsection|noprint|navbox|sr-only|visually-hidden)(\s|$)/;
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'blockquote', 'figure', 'figcaption', 'dl', 'dd', 'dt', 'address', 'details', 'summary', 'table', 'caption']);
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr', 'area', 'base', 'col', 'embed', 'param', 'track']);

// in a text: nothing that Markdown would read as HTML, an image, a link or a note's link
const escText = (s) => s.replace(/\\/g, '\\\\').replace(/</g, '&lt;').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
const cleanAlt = (s) => String(s || '').replace(/[[\]<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

/** The part of the page that holds the article: one <article>, else <main>, else <body>, else everything. */
function mainPart(html, low) {
  const between = (name) => {
    const open = low.indexOf('<' + name);
    if (open < 0 || !/[\s>]/.test(low[open + name.length + 1] || '')) return null;
    const start = low.indexOf('>', open);
    const end = low.lastIndexOf('</' + name);
    return start > 0 && end > start ? html.slice(start + 1, end) : null;
  };
  const articles = low.split('<article').length - 1;
  return (articles === 1 && between('article')) || between('main') || between('body') || html;
}

/** The title of the page: og:title, else <title>, else its first <h1>. One pass, linear. */
function titleOf(html, low) {
  let og = null;
  let i = 0;
  const head = low.indexOf('</head>');
  const stop = head > 0 ? head : Math.min(low.length, 200000);
  while (i < stop && !og) {
    const at = low.indexOf('<meta', i);
    if (at < 0 || at > stop) break;
    const gt = low.indexOf('>', at);
    if (gt < 0) break;
    const a = attrsOf(html.slice(at, gt + 1));
    if ((a.property || a.name || '').toLowerCase() === 'og:title' && a.content) og = a.content;
    i = gt + 1;
  }
  const textIn = (name) => {
    const at = low.indexOf('<' + name);
    if (at < 0) return '';
    const gt = low.indexOf('>', at);
    const end = gt < 0 ? -1 : low.indexOf('</' + name, gt);
    if (end < 0) return '';
    const inner = html.slice(gt + 1, end);
    return (name === 'title' ? decodeEntities(inner) : htmlToMarkdown(inner, null).replace(/\\([[\]\\])/g, '$1').replace(/&lt;/g, '<').replace(/^#+ /, '')).replace(/\s+/g, ' ').trim();
  };
  return String(og || '').replace(/\s+/g, ' ').trim() || textIn('title') || textIn('h1');
}

/**
 * HTML -> simple Markdown, in one pass over the tags. base: the page's URL (relative links made absolute; null: no
 * link kept). Images become « [image : alt] ».
 */
function htmlToMarkdown(html, base) {
  const s = String(html);
  const low = s.toLowerCase();
  const noClose = new Set(); // closings found nowhere after a point: not searched again (linear)
  const parts = []; // the Markdown, piece by piece: never one string rebuilt for each piece (linear)
  let last = ''; // its last character
  const put = (x) => { if (x) { parts.push(x); last = x[x.length - 1]; } };
  const lists = []; // { ordered, n }
  let link = null; // { href, start }
  let pre = 0;
  let i = 0;
  const nl = (k) => put(k === 2 ? '\n\n' : '\n');
  // the end of an element named name opened before from, counted by depth; -1 if it never closes
  const isName = (at, len) => { const ch = low[at + len]; return ch === undefined || /[\s>/]/.test(ch); };
  const closeAt = (name, from) => {
    if (noClose.has(name)) return -1;
    let depth = 1;
    let at = from;
    let o = low.indexOf('<' + name, from); // only ever moved forward: each part of the page read once
    for (;;) {
      let c = low.indexOf('</' + name, at);
      while (c >= 0 && !isName(c, name.length + 2)) c = low.indexOf('</' + name, c + 1);
      if (c < 0) { noClose.add(name); return -1; }
      while (o >= 0 && o < c) {
        if (isName(o, name.length + 1)) depth++;
        o = low.indexOf('<' + name, o + 1);
      }
      depth--;
      const gt = low.indexOf('>', c);
      if (gt < 0) { noClose.add(name); return -1; }
      if (depth === 0) return gt + 1;
      at = gt + 1;
    }
  };
  const text = (t) => {
    if (!t) return;
    let v = decodeEntities(t);
    if (pre) { put(v.replace(/```/g, '`\u200b``')); return; }
    v = v.replace(/[\s\u00a0]+/g, ' ');
    if (v === ' ' && (!parts.length || /\s/.test(last))) return;
    put(escText(v));
  };
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { text(s.slice(i)); break; }
    text(s.slice(i, lt));
    if (low.startsWith('<!--', lt)) {
      const end = noClose.has('-->') ? -1 : low.indexOf('-->', lt + 4);
      if (end < 0) { noClose.add('-->'); i = s.length; break; }
      i = end + 3;
      continue;
    }
    const gt = s.indexOf('>', lt + 1);
    if (gt < 0) { text(s.slice(lt)); break; }
    const tag = s.slice(lt, gt + 1);
    i = gt + 1;
    const m = /^<(\/?)([a-z][a-z0-9-]*)/i.exec(tag);
    if (!m) { if (!/^<[!?]/.test(tag)) text(tag); continue; } // « a < b > c »: text; <!doctype>, <?xml?>: nothing
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    if (!closing && RAW.has(name)) {
      const end = noClose.has(name) ? -1 : low.indexOf('</' + name, i);
      if (end < 0) { noClose.add(name); continue; }
      const g = low.indexOf('>', end);
      i = g < 0 ? s.length : g + 1;
      continue;
    }
    if (!closing && !VOID.has(name) && !tag.endsWith('/>')) {
      let drop = DROP.has(name);
      if (!drop && /\s(hidden|aria-hidden|class)/i.test(tag)) {
        const a = attrsOf(tag);
        drop = 'hidden' in a || a['aria-hidden'] === 'true' || DROP_CLASS.test(a.class || '');
      }
      if (drop) {
        const end = closeAt(name, i);
        if (end >= 0) { i = end; continue; }
      }
    }
    if (/^h[1-6]$/.test(name)) {
      if (closing) nl(2); else { nl(2); put('#'.repeat(Number(name[1])) + ' '); }
    } else if (name === 'br') nl(1);
    else if (name === 'hr') put('\n\n---\n\n');
    else if (BLOCK.has(name)) { if (lists.length) put(' '); else nl(2); } // a paragraph in a list item stays in it
    else if (name === 'ul' || name === 'ol') {
      if (closing) { lists.pop(); if (!lists.length) nl(2); } else { if (!lists.length) nl(2); lists.push({ ordered: name === 'ol', n: 0 }); }
    } else if (name === 'li' && !closing) {
      const l = lists[lists.length - 1] || { ordered: false, n: 0 };
      nl(1);
      put('  '.repeat(Math.max(0, lists.length - 1)) + (l.ordered ? `${++l.n}. ` : '- '));
    } else if (name === 'tr' && !closing) nl(1);
    else if ((name === 'td' || name === 'th') && !closing) put(' ');
    else if (name === 'pre') {
      if (closing) { if (pre) { pre--; put('\n```\n\n'); } } else { pre++; put('\n\n```\n'); }
    } else if (name === 'code' && !pre) put('`');
    else if (name === 'img' && !closing) {
      const alt = cleanAlt(attrsOf(tag).alt);
      if (alt) put(` \\[image : ${alt.replace(/\\/g, '\\\\')}\\] `); // a text, never ![…](…): nothing loads
    } else if (name === 'a') {
      if (!closing && !link && base) {
        const href = attrsOf(tag).href;
        let abs = null;
        try { abs = href && !href.startsWith('#') ? new URL(href.trim(), base) : null; } catch { abs = null; }
        if (abs && (abs.protocol === 'https:' || abs.protocol === 'http:') && !abs.username && !abs.password) link = { href: abs.href, start: parts.length };
      } else if (closing && link) {
        const inner = parts.splice(link.start).join('').replace(/\s+/g, ' ').trim();
        last = parts.length ? parts[parts.length - 1].slice(-1) : '';
        if (inner) put(`[${inner}](${link.href.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/ /g, '%20')})`);
        link = null;
      }
    }
  }
  return parts.join('');
}

// Markdown as written in the note: no line of spaces, at most one empty line in a row, cut at MAX_TEXT
function tidyMarkdown(md) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t]+$/, ''));
  const out = [];
  let fence = false;
  for (const l0 of lines) {
    let l = l0;
    if (!fence) {
      const rest = l0.trimStart().replace(/ {2,}/g, ' ');
      l = /^(?:-|\d+\.) /.test(rest) ? l0.slice(0, l0.length - l0.trimStart().length) + rest : rest; // a nested item keeps its indent
    }
    if (l.startsWith('```')) fence = !fence;
    if (!fence && !l.trim() && (!out.length || !out[out.length - 1].trim())) continue;
    if (!fence && /^(?:- |\d+\. )$/.test(l.trim())) continue; // an empty list item
    if (!fence && /^#{1,6} ?$/.test(l.trim())) continue; // an empty heading
    out.push(l);
  }
  let text = out.join('\n').trim();
  if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT).replace(/\n[^\n]*$/, '') + '\n\n*(Page trop longue : la suite n\'est pas gardée.)*';
  return text;
}

/** A fetched page -> { title, markdown } (plain text: its lines as they are, escaped). */
function extract({ buf, type, mime }, url) {
  const raw = decode(buf, type);
  if (mime === 'text/plain') {
    const first = raw.split('\n').map((l) => l.trim()).find(Boolean) || '';
    return { title: first.slice(0, 120), markdown: tidyMarkdown(raw.split('\n').map((l) => escText(l)).join('\n')) };
  }
  const low = raw.toLowerCase();
  const title = titleOf(raw, low);
  const md = tidyMarkdown(htmlToMarkdown(mainPart(raw, low), url));
  return { title, markdown: md };
}

// ---------- the note ----------
// a title -> a name of note: no character Windows refuses, nothing that breaks a [[link]], never an extension
function noteName(title, host) {
  let t = String(title || '').replace(/\s*:\s*/g, ' - ').replace(/[\\/|]/g, '-').replace(/[#^[\]{}?*"<>]/g, '').replace(/\s+/g, ' ').trim();
  if (/\.[A-Za-z0-9]{1,8}$/.test(t)) t = t.replace(/\.([A-Za-z0-9]{1,8})$/, ' $1'); // « Node.js » is not a .js file
  t = t.replace(/^\.+/, '');
  return winSafeName(t, { fallback: host || 'Page', max: 90 });
}
function freeId(vault, name) {
  for (let i = 1; i < 100; i++) {
    const id = `${FOLDER}/${name}${i > 1 ? ` (${i})` : ''}`;
    if (!vault.exists(id) && !vault.notes.has(id)) return id;
  }
  throw fail('Trop de pages portent ce titre dans « Lire plus tard ».', 409);
}
const DATE_FR = (d) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const yamlStr = (s) => '"' + String(s).replace(/[\r\n]+/g, ' ').replace(/["\\]/g, (c) => (c === '"' ? '\u201d' : '/')) + '"';

function noteContent({ url, title, markdown, now }) {
  const host = hostOf(url).replace(/^www\./, '');
  return [
    '---',
    `title: ${yamlStr(title || host)}`,
    `source: ${yamlStr(url.href)}`,
    `saved: ${ymd(now)}`,
    `tags: [${TAG}]`,
    '---',
    '',
    `*Page enregistrée le ${DATE_FR(now)} depuis [${host}](${url.href.replace(/\(/g, '%28').replace(/\)/g, '%29')}).*`,
    '',
    markdown || '*(Cette page ne contient pas de texte lisible.)*',
    '',
  ].join('\n');
}

/**
 * Keep a page: fetched, turned into a note of « Lire plus tard/ », and a line in today's journal.
 * -> { id, title, site, journal } (journal: the id of the journal, or null when it could not be written, e.g. online only)
 */
async function readLater(vault, raw, { now = new Date(), lookup, timeout, newNote } = {}) {
  const page = await fetchPage(raw, { lookup, timeout });
  const { title, markdown } = extract(page, page.url);
  const host = hostOf(page.url).replace(/^www\./, '');
  const id = freeId(vault, noteName(title, host));
  vault.write(id, noteContent({ url: page.url, title: title || host, markdown, now }), { reason: 'read-later' });
  let journal = null;
  try {
    const j = await openJournal(vault, now);
    journal = addToJournal(vault, j, [`[[${id}]]`], { now, newNote }).id;
  } catch { /* the journal online only, or not writable: the page is kept all the same */ }
  return { id, title: title || host, site: host, journal };
}

/** The pages kept, newest first (the home page: « À lire »). -> [{ id, title, site, saved }] */
function recent(vault, limit = 5) {
  const out = [];
  for (const n of vault.notes.values()) {
    if (!n.id.startsWith(FOLDER + '/') || (n.kind && n.kind !== 'md')) continue;
    const fm = n.frontmatter || {};
    let site = '';
    try { site = fm.source ? new URL(fm.source).hostname.replace(/^www\./, '') : ''; } catch { /* written by hand */ }
    out.push({ id: n.id, title: fm.title || n.id.slice(FOLDER.length + 1), site, saved: /^\d{4}-\d{2}-\d{2}$/.test(fm.saved || '') ? fm.saved : '', mtime: n.mtime || 0 });
  }
  return out.sort((a, b) => (b.saved || '').localeCompare(a.saved || '') || b.mtime - a.mtime).slice(0, limit).map(({ mtime, ...r }) => r);
}

/** A note kept from the web (its folder, or its tag when it was moved): its site, for the assistant's frame. */
function webOrigin(n) {
  if (!n || (n.kind && n.kind !== 'md')) return null;
  const inFolder = String(n.id || '').startsWith(FOLDER + '/');
  if (!inFolder && !(n.tags || []).includes(TAG)) return null;
  let site = '';
  try { site = new URL(n.frontmatter?.source).hostname.replace(/^www\./, ''); } catch { /* none */ }
  return { source: 'page web', from: site };
}

module.exports = { readLater, fetchPage, checkUrl, resolve, isPublicAddress, extract, htmlToMarkdown, noteName, noteContent, recent, webOrigin, FOLDER, TAG, MAX_BYTES, TIMEOUT };
