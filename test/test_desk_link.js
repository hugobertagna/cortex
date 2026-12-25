// Un site attend l'utilisateur : se connecter, taper un code, regarder (public/desk-link.js). Le bouton et la phrase, les
// mêmes partout ; ce que Cortex dit à la voix et par Siri ; la vue du serveur (public/bureau.js), qui ouvre la page du
// site par le clavier de noVNC (faux ici). L'aller-retour du mode vocal est dans test_voice_mode, le PC dans
// test_assistant_page. Un vrai iPhone et le vrai Chrome du serveur se vérifient à la main.
/* global window, document -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const [repo, scratch] = require('./env').args;
const Desk = require(repo + '/public/desk-link');
const { cleanAction, resumeText, Actions } = require(repo + '/lib/actions');
const { listener } = require(repo + '/lib/aloud');
const { start } = require('./fakes/direct');

const URL_IN = 'https://www.planity.com/connexion?next=%2Fcompte';
const card = (o = {}) => ({ id: 'abc_1', chatId: 'm42', type: 'site_login', site: 'Planity', url: URL_IN, reason: '', ...o });

function words() {
  assert.deepStrictEqual([undefined, 'code', 'look'].map((need) => Desk.label(card({ need }))), ['Se connecter à Planity', 'Taper le code pour Planity', 'Voir l\'écran de Planity']);
  assert.strictEqual(Desk.host(card()), 'planity.com');
  assert.strictEqual(Desk.host(card({ url: '' })), '');
  assert.ok(Desk.label(card({ site: 'x'.repeat(200) })).length < 60, 'un nom trop long tient dans le bouton');
  assert.strictEqual(Desk.href(card(), 'm42', { voice: true }), '/bureau?a=abc_1&c=m42&v=1');
  assert.strictEqual(Desk.href(card(), '', { pc: true }), '/bureau?a=abc_1&c=m42&pc=1', 'la conversation de la carte');
  assert.ok(!Desk.href(card(), 'm42').includes('planity'), 'l\'adresse du site n\'est jamais dans le lien');

  // ce que l'assistant prépare
  const c = cleanAction({ type: 'site_login', site: 'Planity', url: URL_IN, need: 'code' });
  assert.strictEqual(c.need, 'code');
  assert.ok(!('need' in cleanAction({ type: 'site_login', site: 'Planity', need: 'autre' })), 'autre chose : une connexion');
  assert.match(resumeText(c), /^J'ai tapé le code pour Planity\. Reprends/);
  assert.throws(() => cleanAction({ type: 'site_login', site: 'Ma banque', url: 'https://www.credit-agricole.fr/acceder' }), /banque/, 'jamais le site d\'une banque');
  // un seul bouton à la fois, par conversation
  const A = new Actions();
  A.propose('c1', card({ id: undefined })); A.propose('c2', card({ id: undefined })); A.propose('c1', { type: 'note', title: 'x', body: 'y' });
  const last = A.propose('c1', card({ id: undefined, site: 'Doctolib' }));
  assert.deepStrictEqual(A.list('c1').map((a) => a.site || a.type), ['Doctolib', 'note']);
  assert.strictEqual(A.list('c1')[0].id, last.id);
  assert.strictEqual(A.list('c2').length, 1, 'l\'autre conversation garde la sienne');
}

// ce que le modèle dit de la connexion est tu : Cortex le dit ; le reste de sa réponse s'entend
function quiet() {
  const heard = (text, cards) => { const out = []; const e = listener({ out: (x) => out.push(x), cards: () => cards }); e({ type: 'text', delta: text }); e({ type: 'text', delta: Desk.line(card()), own: Desk.line(card()) }); e({ type: 'done' }); return out.filter((x) => x.type === 'say').map((x) => x.text || '').join(' ').trim(); };
  const L = Desk.line(card());
  assert.strictEqual(heard('Planity me demande une connexion pour voir tes rendez-vous.', [card()]), L);
  assert.strictEqual(heard('Je n\'ai pas pu lire la page, ta session a expiré.', [card()]), L);
  assert.strictEqual(heard('Le salon est ouvert demain.', [card()]), `Le salon est ouvert demain. ${L}`);
}

async function said() {
  const S = await start(repo, scratch);
  const { M, srv } = S;
  let n = 0;
  const ask = async (context, more = 'Planity me demande de me connecter, touche la carte.') => {
    const chatId = 'csite0000' + ++n;
    // seul le compte Claude a le navigateur : la carte passe par la même porte que mcp.js, pendant que le modèle travaille
    const login = () => { srv.vault.assistantActions.propose(chatId, { type: 'site_login', site: 'Planity', url: URL_IN, reason: 'Voir tes rendez-vous' }).catch((e) => console.error(e)); return {}; };
    M.script([[{ name: 'list_tasks', input: login }], more]);
    const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, text: 'Regarde mes rendez-vous sur Planity', said: true, ...(context ? { context } : {}) }) });
    const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    const cards = (await (await fetch(srv.url + '/api/actions?chat=' + chatId)).json()).actions;
    return { chatId, cards, heard: evs.filter((e) => e.type === 'say').map((e) => e.text || '').join(' ').trim(), shown: evs.filter((e) => e.type === 'text').map((e) => e.delta).join('') };
  };
  try {
    const v = await ask({ voice: true });
    assert.deepStrictEqual(v.cards.map((a) => [a.type, a.site]), [['site_login', 'Planity']]);
    assert.strictEqual(v.heard, 'Planity te demande de te connecter. Touche le bouton à l\'écran.', 'dit une fois, par Cortex');
    const s = await ask({ voice: true, screen: false });
    assert.match(s.heard, /^Planity te demande de te connecter\. Ouvre Cortex, puis Assistant, puis tes conversations/);
    assert.doesNotMatch(s.heard, /Touche le bouton/);
    const w = await ask(null);
    assert.strictEqual(w.heard, ''); assert.doesNotMatch(w.shown, /Touche le bouton/, 'à l\'écrit, la carte suffit');
    // une autre question ensuite : l'ancienne carte n'est pas redite
    M.script(['Il fera beau.']);
    const r = await (await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: v.chatId, text: 'Et la météo ?', said: true, context: { voice: true } }) })).text();
    assert.doesNotMatch(r, /te demande de te connecter/);
  } finally { await S.close(); }
}

// ---------- la vue : un faux noVNC note les touches envoyées ----------
const FAKE_RFB = `export default class RFB { constructor(el) { this.on = {}; window.rfbs = (window.rfbs || 0) + 1; window.last = this; setTimeout(() => this.on.connect?.(), 20); }
  addEventListener(n, f) { this.on[n] = f; } sendKey(sym, code, down) { (window.keys ||= []).push([sym, code || '', down === undefined ? '' : down]); } disconnect() {} sendCredentials() {} _handleGesture() {} }`;
async function view() {
  const must = process.env.CORTEX_TEST_BROWSER === '1';
  let pw; let chrome;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) { if (must) throw e; return false; }
  const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css' };
  const cards = { m42: [card(), card({ id: 'code1', need: 'code' }), card({ id: 'sans', url: '' }), { ...card({ id: 'autre' }), type: 'web_booking' }] };
  const server = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x');
    const send = (type, body) => { r.writeHead(200, { 'Content-Type': type }); r.end(body); };
    if (u.pathname === '/api/desktop') return send('application/json', '{"password":"x"}');
    if (u.pathname === '/api/actions') return send('application/json', JSON.stringify({ actions: cards[u.searchParams.get('chat')] || [] }));
    if (u.pathname.endsWith('/rfb.js')) return send('text/javascript', FAKE_RFB);
    if (u.pathname.startsWith('/vendor/novnc/')) return send('text/javascript', fs.readFileSync(path.join(repo, 'node_modules/@novnc/novnc', u.pathname.slice(14))));
    if (u.pathname === '/m.html' || u.pathname === '/') return send('text/html', 'retour');
    const f = path.join(repo, 'public', u.pathname === '/bureau' ? 'bureau.html' : path.basename(u.pathname));
    if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    return send(types[path.extname(f)] || 'text/plain', fs.readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${server.address().port}`;
  try {
    const p = await (await chrome.newContext({ ...pw.devices['iPhone 13'] })).newPage();
    const errors = []; p.on('pageerror', (e) => errors.push(e.message));
    const settled = async () => { await p.waitForFunction(() => document.querySelector('#state').textContent === 'Connecté'); await p.waitForTimeout(800); return p.evaluate(() => (window.keys || [])); };
    await p.goto(at + Desk.href(card(), 'm42', { voice: true }) + '&url=' + encodeURIComponent('https://piege.exemple/'));
    const keys = await settled();
    assert.deepStrictEqual(keys.slice(0, 3), [[0xffe3, 'ControlLeft', true], [0x74, 'KeyT', ''], [0xffe3, 'ControlLeft', false]], 'un nouvel onglet');
    assert.strictEqual(String.fromCharCode(...keys.slice(3, -2).map((k) => k[0])), URL_IN, 'l\'adresse de la carte, jamais celle du lien');
    assert.deepStrictEqual(keys.slice(-2).map((k) => k[1]), ['Delete', 'Enter']);
    assert.ok(await p.isHidden('#veil'));
    // la connexion coupée puis revenue, la page rechargée : rien n'est retapé
    await p.evaluate(() => { window.keys = []; window.last.on.disconnect(); });
    await p.waitForFunction(() => window.rfbs === 2);
    assert.deepStrictEqual(await settled(), []);
    await p.reload();
    assert.deepStrictEqual(await settled(), [], 'une fois par carte');
    // un code : l'onglet de l'assistant reste ; sans adresse, une autre carte, une conversation inconnue : rien
    for (const q of ['?a=code1&c=m42', '?a=sans&c=m42', '?a=autre&c=m42', '?a=abc_2&c=m42', '?a=abc_1&c=ailleurs', '']) { await p.goto(at + '/bureau' + q); assert.deepStrictEqual(await settled(), [], q); }
    // « C'est fait » : le mode vocal reprend, ou la page du PC
    for (const [o, back] of [[{ voice: true }, '/m.html?web=abc_1&c=m42&vocal=1'], [{}, '/m.html?web=abc_1&c=m42'], [{ pc: true }, '/?web=abc_1&c=m42']]) {
      await p.goto(at + Desk.href(card(), 'm42', o)); await settled();
      assert.strictEqual(await p.textContent('#done'), "C'est fait");
      await p.click('#done'); await p.waitForURL(at + back);
    }
    assert.deepStrictEqual(errors, []);
  } finally { await chrome.close(); server.closeAllConnections(); server.close(); }
  return true;
}

(async () => {
  words(); quiet(); await said();
  const shown = await view();
  console.log('desk link: OK' + (shown ? '' : ' (navigateur sauté : Playwright absent)'));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
