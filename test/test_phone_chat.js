// L'assistant et l'habillage du mode vocal sur le téléphone (public/m/chat.js, public/m/voice.js) dans Chromium, contre le
// vrai serveur ; le flux de la réponse et l'envoi des cartes sont simulés dans la page : jamais le vrai Claude, aucun mail.
// Sauté sans Playwright. CORTEX_CHAT_SCENE filtre les scènes ; CORTEX_SHOTS = dossier des captures (390 × 844).
/* global window, document, innerWidth, getComputedStyle, AudioContext, DOMMatrix, state, onLive, renderActions -- dans page.evaluate */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'phone-chat-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;

function fakes() {
  const W = (window.__t = { asked: [], chats: [], posts: [], reply: {} });
  const real = window.fetch.bind(window);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url, o = {}) => {
    const p = String(url);
    if (p === '/api/ai/chat' && o.method === 'POST') {
      W.asked.push(JSON.parse(o.body));
      if (W.down) throw new TypeError('Failed to fetch');
      let c;
      const body = new ReadableStream({ start(x) { c = x; } });
      const enc = new TextEncoder();
      const chat = { ev: (e) => c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`)), end: () => c.close(), cut: () => c.error(new TypeError('network error')) };
      o.signal?.addEventListener('abort', () => { chat.aborted = true; try { c.error(new DOMException('coupé', 'AbortError')); } catch { /* déjà fini */ } });
      W.chats.push(chat);
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    if (p.startsWith('/api/actions/')) { W.posts.push([p, JSON.parse(o.body)]); const r = W.reply[p]; return r ? json(...r) : json({ ok: true, to: 'hugo@x.exemple', id: 'Notes/Bilan', box: 'Brouillons' }); }
    if (p === '/api/stt' && !o.method) return json({ available: true });
    if (p === '/api/tts' && !o.method) return json({ available: false });
    return real(url, o);
  };
  navigator.mediaDevices.getUserMedia = async () => { const ctx = new AudioContext(); return ctx.createMediaStreamDestination().stream; };
  window.speechSynthesis.speak = () => {};
  window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined;
}

(async () => {
  let pw;
  const must = process.env.CORTEX_TEST_BROWSER === '1';
  try { pw = require('./browser'); } catch (e) { if (must) throw e; console.log('phone chat: OK (sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { if (must) throw e; console.log('phone chat: OK (sauté : ' + e.message.split('\n')[0] + ')'); return; }
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(path.join(vaultDir, 'Cours'), { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Cours', 'Suites numériques.md'), '# Suites numériques\n\nUne suite est une liste.\n');
  fs.writeFileSync(path.join(vaultDir, 'Planning.md'), '# Planning\n\nJanvier.\n');
  const dir = require(repo + '/lib/items').dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'mail'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ id: 'o2', type: 'outlook', label: 'École', user: 'moi@outlook.fr', clientId: 'c', secret: 'plain:' + Buffer.from('{"refresh":"rt"}').toString('base64') }]));
  fs.writeFileSync(path.join(dir, 'mail', 'o2.jsonl'), JSON.stringify({ uid: 'aa', date: new Date(Date.now() - 864e5).toISOString(), from: { name: 'Hugo', address: 'hugo@x.exemple' }, to: [{ address: 'moi@outlook.fr' }], subject: 'Planning de janvier', labels: [], text: 'Tu viens quand ?' }) + '\n');
  const { Chats } = require(repo + '/lib/chats');
  const kept = new Chats(dir);
  kept.record('cvieux001', { q: 'Résume mes mails de la semaine', a: 'Rien d\'urgent.' });
  kept.record('chier0001', { q: 'Où en sont les suites ?', a: 'Voir [[Cours/Suites numériques]].', steps: [{ label: 'Cherche « suites »' }], sources: [{ kind: 'note', id: 'Cours/Suites numériques', label: 'Suites numériques' }] });
  { const f = path.join(dir, 'chats', 'cvieux001.json'); const c = JSON.parse(fs.readFileSync(f, 'utf8')); c.updated = new Date(Date.now() - 20 * 864e5).toISOString(); if (typeof c.created === 'number') c.updated = Date.now() - 20 * 864e5; fs.writeFileSync(f, JSON.stringify(c)); }
  require(repo + '/lib/ai-claude').status = async () => ({ installed: true, loggedIn: true }); // un compte Claude : sans lui, l'assistant le dit d'abord (test_welcome)
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const mails = await (await fetch(`http://127.0.0.1:${srv.port}/api/mails?limit=5`)).json();
  const mail = mails.items[0].id;
  assert.ok(mail);
  const shots = process.env.CORTEX_SHOTS;
  const errors = [];
  const failed = [];

  async function open({ scheme = 'light', chat = true, init = null, ...more } = {}) {
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, colorScheme: scheme, reducedMotion: 'reduce', ...more });
    await env.browserTrust(ctx, srv);
    const m = await ctx.newPage();
    m.setDefaultTimeout(6000);
    m.on('pageerror', (e) => errors.push(e.message));
    await m.addInitScript(fakes);
    if (init) await m.addInitScript(init);
    await m.goto(`http://localhost:${srv.port}/m.html`, { waitUntil: 'load' });
    if (chat) { await m.click('#chatTab'); await m.waitForSelector('.empty'); }
    return m;
  }
  const shot = async (m, name) => { if (shots) { await m.waitForTimeout(420); await m.screenshot({ path: path.join(shots, name + '.png') }); } };
  const flat = async (m, sel) => (await m.innerText(sel)).replace(/\s+/g, ' ').trim();
  const says = async (m, sel, re) => { try { await m.waitForFunction(([s, r]) => new RegExp(r, 'i').test((document.querySelector(s)?.innerText || '').replace(/\s+/g, ' ')), [sel, re.source], { timeout: 5000 }); } catch { throw new Error(`attendu ${re} dans ${sel}, lu : ${await flat(m, sel).catch(() => '(absent)')}`); } };
  const ask = async (m, text = 'Où en sont les suites ?', more = 1) => { const n = await m.evaluate(() => window.__t.chats.length) - 1 + more; await m.fill('#q', text); await m.click('#send'); await m.waitForFunction((k) => window.__t.chats.length > k, n); };
  const ev = (m, ...list) => m.evaluate((l) => { const c = window.__t.chats.at(-1); for (const e of l) if (e === 'end') c.end(); else if (e === 'cut') c.cut(); else c.ev(e); }, list);
  const MAIL = { id: 'a1', type: 'mail', to: 'hugo@x.exemple', subject: 'Planning de janvier', body: 'Bonjour Hugo,\n\nJe suis là le 4.', canSend: true, from: 'moi@gmail.com' };
  const cards = (m, list) => m.evaluate((l) => { if (document.querySelector('.empty')) document.querySelector('#log').innerHTML = ''; onLive({ type: 'actions', chatId: state.chatId, actions: l }); }, list);
  const fits = (m, sel) => m.evaluate((s) => {
    const bad = [...document.querySelectorAll(`${s} :is(button, a, summary, input, textarea)`)].filter((x) => x.getClientRects().length && !x.closest('p, li')).filter((x) => { const r = x.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5; }).map((x) => x.outerHTML.slice(0, 90));
    if (document.documentElement.scrollWidth > innerWidth) bad.push('la page dépasse');
    return bad;
  }, sel);

  const scenes = [
    ['vide : parler, trois questions, les dernières conversations', async () => {
      const m = await open();
      await says(m, '.empty', /Parler avec Cortex Mains libres, il te répond à voix haute Qu'est-ce que je dois faire avant vendredi \? .* Résume les mails de cette semaine/);
      await m.waitForSelector('.recent [data-open]');
      assert.deepStrictEqual(await fits(m, '#log'), []);
      await shot(m, 'chat-vide');
    }],
    ['pendant la réponse : ce qu\'il fait, puis Arrêter', async () => {
      const m = await open();
      await ask(m);
      assert.strictEqual(await m.getAttribute('#send', 'aria-label'), 'Arrêter la réponse');
      await ev(m, { type: 'tool', label: 'Cherche dans tes notes' }, { type: 'tool', label: 'Cherche dans ton agenda' });
      await says(m, '.bot .doing', /^Cherche dans ton agenda$/);
      await shot(m, 'chat-encours');
      await m.fill('#q', 'La suite');
      await m.keyboard.press('Enter');
      assert.strictEqual(await m.evaluate(() => Boolean(window.__t.chats[0].aborted)), false, 'écrire la suite n\'arrête rien');
      await ev(m, { type: 'text', delta: 'Un début' });
      await says(m, '.bot .body', /Un début/);
      await m.waitForTimeout(700); // un double toucher sur Envoyer n'arrête pas
      await m.click('#send');
      await m.waitForFunction(() => window.__t.chats[0].aborted);
      await says(m, '.bot', /Un début.*Réponse arrêtée/);
      assert.strictEqual(await m.getAttribute('#send', 'aria-label'), 'Envoyer');
      assert.match(await m.inputValue('#q'), /La suite/, 'ce qui est tapé reste');
      assert.strictEqual(await m.locator('.bot .doing').count(), 0);
    }],
    ['un double toucher sur Envoyer n\'arrête pas la réponse', async () => {
      const m = await open();
      await m.fill('#q', 'Bonjour');
      await m.dblclick('#send');
      await m.waitForFunction(() => window.__t.chats.length === 1);
      await m.waitForTimeout(100);
      assert.strictEqual(await m.evaluate(() => Boolean(window.__t.chats[0].aborted)), false);
    }],
    ['M1 : les [[liens]] s\'ouvrent, Retour ramène à la conversation', async () => {
      const m = await open();
      await ask(m);
      await ev(m, { type: 'text', delta: 'Voir [[Cours/Suites numériques]], [[Planning|le planning]] et `[[code]]`, [une note](Planning.md), [un site](https://exemple.fr/x).\n\n```\n[[bloc]]\n```\n' }, 'end');
      await says(m, '.bot .body', /Voir Suites numériques, le planning et \[\[code\]\], une note, un site\. \[\[bloc\]\]/);
      assert.deepStrictEqual(await m.$$eval('.bot .body a', (l) => l.map((a) => a.dataset.wl || a.getAttribute('target'))), ['Cours/Suites numériques', 'Planning', 'Planning', '_blank']);
      await m.click('.bot .body a >> nth=0');
      await says(m, '#ntitle', /Suites numériques/);
      await says(m, '#nbody', /Une suite est une liste/);
      await m.goBack();
      await m.waitForSelector('.bot .body');
      assert.strictEqual(await m.evaluate(() => state.view), 'chat');
      await m.click('.bot .body a >> nth=1');
      await says(m, '#ntitle', /Planning/);
      await m.click('#nback');
      await m.waitForSelector('.bot .body');
      await m.goBack();
      await m.waitForFunction(() => state.view === 'day');
    }],
    ['M1 : un lien piégé reste du texte', async () => {
      const m = await open();
      await ask(m);
      await ev(m, { type: 'text', delta: '[[<img src=x onerror=PWNED=1>|<b>x</b>]] [[a"onclick="PWNED=1]] [z](javascript:PWNED=1) ![](https://pirate.exemple/p.png)' }, 'end');
      await m.waitForFunction(() => !state.busy);
      await m.waitForTimeout(100);
      assert.strictEqual(await m.evaluate(() => typeof window.PWNED), 'undefined');
      assert.strictEqual(await m.locator('.bot [onclick], .bot [onerror], .bot [href^=javascript], .bot img[src^=http]').count(), 0);
    }],
    ['M1 : l\'essentiel d\'abord, le reste plié, des réponses à toucher', async () => {
      const m = await open();
      await ask(m);
      await ev(m, { type: 'text', delta: 'Quel jour pour le coiffeur ?\n\n### Plus de détails\n| Jour | Heure | Lieu | Prix |\n|---|---|---|---|\n| Vendredi | 15 h | Salon Lumière | 24 € |\n\nChoix : Vendredi 25 | Samedi 26' }, 'end');
      await m.waitForSelector('.ans-acts button');
      assert.strictEqual((await m.innerText('.bot .body')).trim().replace(/\s+/g, ' '), 'Quel jour pour le coiffeur ? Plus de détails');
      assert.ok(await m.evaluate(() => [...document.querySelectorAll('.ans-acts button, .ans-more summary')].every((b) => b.getBoundingClientRect().height >= 44)), 'assez grand pour le doigt');
      await m.click('.ans-more summary');
      assert.deepStrictEqual(await fits(m, '#log'), []);
      await shot(m, 'chat-choix');
      await m.click('.ans-acts button >> nth=0');
      await m.waitForFunction(() => [...document.querySelectorAll('.me, .user')].some((x) => x.innerText.trim() === 'Vendredi 25'));
      assert.strictEqual(await m.locator('.ans-acts').count(), 0);
    }],
    ['M2 : les sources s\'ouvrent', async () => {
      const m = await open();
      await ask(m);
      await ev(m, { type: 'text', delta: 'Voilà.' }, { type: 'sources', items: [{ kind: 'note', id: 'Planning', label: 'Planning' }, { kind: 'mail', id: mail, label: 'Planning de janvier' }, { kind: 'web', url: 'https://exemple.fr/', label: 'exemple.fr' }] }, 'end');
      await m.waitForSelector('.srcs [data-src]');
      assert.deepStrictEqual(await fits(m, '#log'), []);
      assert.deepStrictEqual(await m.$$eval('path[d="undefined"]', (l) => l.map((x) => x.closest('[id], [class]:not(svg)').outerHTML.slice(0, 200))), []);
      await shot(m, 'chat-reponse');
      await m.click('.srcs [data-src] >> nth=1');
      await m.waitForSelector('#mailBox:not([hidden])');
      await m.goBack();
      await m.waitForSelector('#mailBox', { state: 'hidden' });
      assert.strictEqual(await m.evaluate(() => state.view), 'chat');
      await m.click('.srcs [data-src] >> nth=0');
      await says(m, '#ntitle', /Planning/);
    }],
    ['réseau coupé : la question gardée, le début aussi, Réessayer', async () => {
      const m = await open();
      await ask(m, 'Et demain ?');
      await ev(m, { type: 'text', delta: 'Demain, tu as' });
      await says(m, '.bot .body', /Demain, tu as/);
      await ev(m, 'cut');
      await says(m, '.bot', /Demain, tu as .*n'a pas répondu.*Réessayer/);
      assert.deepStrictEqual(await fits(m, '#log'), []);
      await shot(m, 'chat-erreur');
      await m.click('.again');
      await m.waitForFunction(() => window.__t.asked.length === 2);
      assert.deepStrictEqual(await m.evaluate(() => [window.__t.asked[1].text, window.__t.asked[1].retry]), ['Et demain ?', true]);
      assert.strictEqual(await m.locator('.me').count(), 1);
    }],
    // la page jetée par l'iPhone, puis rouverte (lib/chats-open.js, state.unsent)
    ['une question que Cortex n\'a pas reçue : revenue, renvoyée une fois, au doigt', async () => {
      const m = await open();
      await m.evaluate(() => { window.__t.down = true; });
      await ask(m, 'Ajoute la tâche acheter du pain', 0);
      await says(m, '.bot', /Réessayer/);
      await m.reload();
      await says(m, '#log', /Ajoute la tâche acheter du pain.*Cortex ne l'a pas reçue.*Réessayer/);
      assert.deepStrictEqual(await m.evaluate(() => window.__t.asked.length), 0, 'rien ne part tout seul');
      assert.deepStrictEqual(await fits(m, '#log'), []);
      await shot(m, 'chat-pas-recue');
      await m.click('.again');
      await m.waitForFunction(() => window.__t.asked.length === 1);
      assert.deepStrictEqual(await m.evaluate(() => [window.__t.asked[0].text, window.__t.asked[0].said, window.__t.asked[0].retry]), ['Ajoute la tâche acheter du pain', true, true]);
      assert.deepStrictEqual([await m.locator('.me').count(), await m.locator('.again').count()], [1, 0]);
      await ev(m, { type: 'text', delta: 'C\'est fait.' }); await ev(m, 'end');
      await m.waitForFunction(() => !state.busy);
      assert.strictEqual(await m.evaluate(() => JSON.parse(localStorage.getItem('cortexChat')).unsent), undefined);
    }],
    ['une réponse coupée par un redémarrage : Réessayer, sauf si quelque chose a été écrit', async () => {
      for (const [id, turn, again] of [['ccoupe0001', { q: 'Et mes mails ?', said: true }, 1], ['ccoupe0002', { q: 'Ajoute une tâche', said: true, wrote: true }, 0]]) {
        fs.mkdirSync(path.join(dir, 'chats-open'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'chats-open', id + '.json'), JSON.stringify({ at: Date.now() - 36e5, pid: 1, money: false, turn }));
        const m = await open({ chat: false, init: `localStorage.setItem('cortexChat', JSON.stringify({ id: '${id}', at: Date.now(), busy: true }))` });
        await says(m, '#log', again ? /Et mes mails \?.*Cortex s'est arrêté pendant sa réponse\..*Réessayer/ : /Cortex s'est arrêté.*vérifie-le avant de reposer/);
        assert.strictEqual(await m.locator('.again').count(), again);
        if (again) { await m.click('.again'); await m.waitForFunction(() => window.__t.asked.length === 1); assert.deepStrictEqual(await m.evaluate(() => [window.__t.asked[0].chatId, window.__t.asked[0].text, window.__t.asked[0].said]), [id, turn.q, true]); }
        new Chats(dir).remove(id); // les autres scènes lisent la liste
      }
    }],
    ['après une écriture, pas de Réessayer', async () => {
      const m = await open();
      await ask(m);
      await ev(m, { type: 'tool', label: 'Ajoute une tâche', write: true });
      await says(m, '.bot .doing', /Ajoute/);
      await ev(m, 'cut');
      await says(m, '.bot', /vérifie-le avant de reposer la question/);
      assert.strictEqual(await m.locator('.again').count(), 0);
    }],
    ['carte mail : modifier, envoyer ce qui est écrit', async () => {
      const m = await open();
      await cards(m, [MAIL]);
      assert.match(await flat(m, '.card'), /^Planning de janvier à hugo@x\.exemple.* Bonjour Hugo, Je suis là le 4\. Ignorer Plus Envoyer$/);
      assert.deepStrictEqual(await fits(m, '.card'), []);
      await shot(m, 'chat-carte');
      await m.click('[data-act=more]');
      await m.click('[data-act=edit]');
      await m.fill('.card [data-f=body]', 'Bonjour Hugo, le 5.');
      await m.evaluate(() => renderActions()); // Cortex redit les cartes : la saisie reste
      assert.strictEqual(await m.inputValue('.card [data-f=body]'), 'Bonjour Hugo, le 5.');
      assert.deepStrictEqual(await fits(m, '.card'), []);
      await shot(m, 'chat-carte-modifier');
      await m.click('[data-act=send]');
      await says(m, '[data-act=send]', /Annuler \(\d s\)/);
      assert.strictEqual(await m.isEditable('.card [data-f=body]'), false, 'rien ne change pendant le compte');
      const calm = () => m.waitForFunction(() => !document.querySelector('.c-new'));
      await calm(); // un second appui immédiat ne compterait pas
      await m.click('[data-act=send]');
      await says(m, '[data-act=send]', /^Envoyer$/);
      await calm();
      assert.strictEqual(await m.isEditable('.card [data-f=body]'), true);
      assert.strictEqual(await m.evaluate(() => window.__t.posts.length), 0);
      await m.click('[data-act=send]');
      await m.waitForFunction(() => window.__t.posts.length, null, { timeout: 8000 });
      assert.deepStrictEqual(await m.evaluate(() => window.__t.posts), [['/api/actions/send', { id: 'a1', to: 'hugo@x.exemple', subject: 'Planning de janvier', body: 'Bonjour Hugo, le 5.', confirmUnknown: false }]]);
    }],
    ['carte mail : un double appui n\'annule pas, un envoi annulé est dit', async () => {
      const m = await open();
      await cards(m, [MAIL]);
      const at = async (sel) => { const b = await m.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
      const tap = (xy) => m.touchscreen.tap(...xy);
      const xy = await at('[data-act=send]');
      await tap(xy); await tap(xy);
      await m.waitForTimeout(300);
      assert.match(await flat(m, '[data-act=send]'), /^Annuler \(\d s\)$/, 'le second appui ne compte pas');
      assert.strictEqual(await m.isVisible('#toast.on, #toast.show'), false);
      await m.waitForFunction(() => window.__t.posts.length, null, { timeout: 8000 });
      assert.strictEqual(await m.evaluate(() => window.__t.posts.length), 1);
      // « tous les mardis » : la carte dit qu'une seule fois sera écrite
      await cards(m, [{ id: 'e1', type: 'event', title: 'Yoga', start: '2026-12-29T07:00:00Z', targets: [], once: 'Une seule fois : Cortex ne répète pas les rendez-vous.' }, { id: 't1', type: 'task', text: 'Bac jaune', once: 'Une seule fois : Cortex ne répète pas les tâches.' }]);
      assert.match(await flat(m, '[data-aid=e1]'), /Une seule fois : Cortex ne répète pas les rendez-vous/);
      assert.match(await flat(m, '[data-aid=t1]'), /Une seule fois : Cortex ne répète pas les tâches/);
      // plus tard, un appui annule, et le dit ; deux appuis ne relancent pas l'envoi
      await cards(m, [{ ...MAIL, id: 'a2' }]);
      await m.click('[data-aid=a2] [data-act=send]');
      await m.waitForTimeout(900);
      const xy2 = await at('[data-aid=a2] [data-act=send]');
      await tap(xy2); await tap(xy2);
      await says(m, '#toast', /Envoi annulé : le mail attend sur la carte/);
      await m.waitForTimeout(300);
      assert.strictEqual(await flat(m, '[data-aid=a2] [data-act=send]'), 'Envoyer');
      // « Annuler l'envoi » d'un mail qui part seul : « Envoyer » arrive à sa place, le second appui ne l'envoie pas
      await cards(m, [{ ...MAIL, id: 'a3', autoAt: Date.now() + 60e3 }]);
      const xy3 = await at('[data-act=cancel-auto]');
      await tap(xy3);
      await cards(m, [{ ...MAIL, id: 'a3' }]); // ce que dit Cortex
      await tap(await at('[data-aid=a3] [data-act=send]'));
      await m.waitForTimeout(300);
      assert.strictEqual(await flat(m, '[data-aid=a3] [data-act=send]'), 'Envoyer');
      await m.waitForTimeout(600);
      await m.click('[data-aid=a3] [data-act=send]'); await says(m, '[data-aid=a3] [data-act=send]', /Annuler/);
    }],
    ['carte mail : une adresse nouvelle se confirme, changée elle se reconfirme', async () => {
      const m = await open();
      await m.evaluate(() => { window.__t.reply['/api/actions/send'] = [{ error: 'Tu n\'as jamais écrit à zoe@x.exemple.' }, 409]; });
      await cards(m, [MAIL]);
      await m.click('[data-act=more]');
      await m.click('[data-act=edit]');
      await m.fill('.card [data-f=to]', 'zoe@x.exemple');
      await m.click('[data-act=send]');
      await m.waitForFunction(() => /Confirmer/.test(document.querySelector('[data-act=send]').textContent), null, { timeout: 9000 });
      await m.fill('.card [data-f=to]', 'autre@x.exemple');
      assert.strictEqual(await flat(m, '[data-act=send]'), 'Envoyer');
      await m.click('[data-act=send]');
      await m.waitForFunction(() => window.__t.posts.length === 2, null, { timeout: 9000 });
      assert.deepStrictEqual(await m.evaluate(() => window.__t.posts.map((p) => [p[1].to, p[1].confirmUnknown])), [['zoe@x.exemple', false], ['autre@x.exemple', false]]);
    }],
    ['carte note : modifier, enregistrer ; sans envoi possible, copier', async () => {
      const m = await open();
      await cards(m, [{ id: 'n1', type: 'note', title: 'Bilan', folder: 'Notes', body: 'Texte', target: 'Notes/Bilan' }, { ...MAIL, id: 'a2', canSend: false }]);
      assert.match(await flat(m, '[data-aid=a2]'), /Ignorer Plus Copier$/);
      await m.click('[data-aid=n1] [data-act=more]');
      await m.click('[data-aid=n1] [data-act=edit]');
      await m.fill('[data-f=title]', 'Bilan de décembre');
      await m.click('[data-act=note]');
      await m.waitForFunction(() => window.__t.posts.length);
      assert.deepStrictEqual(await m.evaluate(() => window.__t.posts[0]), ['/api/actions/note', { id: 'n1', title: 'Bilan de décembre', body: 'Texte' }]);
    }],
    ['conversations : par jour, rouvrir, liens et sources vivants, supprimer en deux fois', async () => {
      const m = await open();
      await m.click('#chats');
      await m.waitForSelector('#clist [data-open]');
      assert.match(await flat(m, '#clist'), /^Aujourd'hui .*Où en sont les suites \? 1 question.*Plus tôt .*Résume mes mails de la semaine 1 question/);
      assert.deepStrictEqual(await fits(m, '#convs'), []);
      await shot(m, 'chat-conversations');
      await m.click('#clist [data-del] >> nth=1');
      await says(m, '#clist .sure', /Supprimer \?/);
      await m.click('#clist [data-open] >> nth=0');
      await m.waitForSelector('.bot .body a.wl');
      await says(m, '.bot', /Voir Suites numériques/);
      await m.click('.srcs [data-src]');
      await says(m, '#ntitle', /Suites numériques/);
    }],
    ['mode vocal : le dessin de chaque étape, clair et sombre pareils', async () => {
      const looks = [];
      for (const scheme of ['light', 'dark']) {
        const m = await open({ scheme });
        await m.click('#talk');
        await m.waitForFunction(() => document.querySelector('#voice').dataset.phase === 'listen');
        looks.push(await m.evaluate(() => {
          const r = document.querySelector('#vorb').getBoundingClientRect(); const s = document.querySelector('#vorb svg'); const v = getComputedStyle(document.querySelector('#voice'));
          return [Math.round(r.width), Math.round(r.height), parseFloat(getComputedStyle(s).width), v.color, v.backgroundImage !== 'none', document.querySelector('#voice').getBoundingClientRect().height, getComputedStyle(s).animationName];
        }));
        assert.deepStrictEqual(await fits(m, '#voice'), []);
        await shot(m, 'voix-' + scheme);
        if (scheme === 'light') for (const p of ['think', 'speak', 'idle']) { await m.evaluate((x) => { document.querySelector('#voice').dataset.phase = x; if (x === 'speak') { document.querySelector('#vbot').innerHTML = '<p>Demain à 14 heures, tu as un trou entre 11 heures et 17 heures.</p>'; document.querySelector('#vcards').hidden = false; document.querySelector('#vcardsText').textContent = 'Une carte attend ta validation.'; } }, p); await shot(m, 'voix-' + p); }
      }
      assert.deepStrictEqual(looks[0], [190, 190, 132, 'rgb(255, 255, 255)', true, 844, 'none'], 'étoile fixe quand les animations sont réduites');
      assert.deepStrictEqual(looks[1].slice(0, 6), looks[0].slice(0, 6));
    }],
    ['mode vocal : l\'étoile suit la voix, tourne, bat ; elle ne bouge pas quand rien n\'écoute', async () => {
      const m = await open({ reducedMotion: 'no-preference' });
      await m.click('#talk');
      await m.waitForFunction(() => document.querySelector('#voice').dataset.phase === 'listen');
      const at = (p, lvl) => m.evaluate(async ([x, l]) => { document.querySelector('#voice').dataset.phase = x; const o = document.querySelector('#vorb'); o.querySelector('svg').style.setProperty('--lvl', l); await new Promise((r) => setTimeout(r, 160)); const s = getComputedStyle(o.querySelector('svg')); return [s.animationName !== 'none', new DOMMatrix(s.transform).a]; }, [p, lvl]);
      const [a, b] = [(await at('listen', '0'))[1], (await at('listen', '1'))[1]];
      assert.ok(b > a + 0.2, `plus grande quand la voix monte (${a}, ${b})`);
      assert.deepStrictEqual([(await at('think', '0'))[0], (await at('speak', '0'))[0], (await at('idle', '0'))[0]], [true, true, false]);
    }],
  ];
  for (const [name, run] of scenes) {
    if (process.env.CORTEX_CHAT_SCENE && !name.includes(process.env.CORTEX_CHAT_SCENE)) continue;
    try { await run(); } catch (e) { failed.push(name); console.error(`✗ ${name}\n ${e.stack}\n`); }
    for (const c of chrome.contexts()) await c.close();
  }
  await chrome.close();
  await srv.close();
  assert.deepStrictEqual(errors, [], 'aucune erreur dans la page');
  if (failed.length) { console.error(`${failed.length} scène(s) en échec`); process.exit(1); }
  console.log(`phone chat: OK (${scenes.length} essais dans Chromium)`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
