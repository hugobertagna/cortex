// Un mail demandé (« envoie-le ») ne part seul que s'il a été vu ou dit (lib/send-seen.js, public/send-seen.js) : jamais
// sans page, jamais d'une page perdue avant trois secondes, une fois pour deux pages, après la voix. Sinon la carte reste
// et le dit. Le vrai serveur, un faux SMTP, puis les vraies pages du PC et d'un iPhone dans Chromium. Tout est inventé.
/* global document, window, goScreen, talk -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const path = require('path');
const [repo, scratch] = require('./env').args;
const { LIMITS } = require(repo + '/lib/actions');
const ai = require(repo + '/lib/ai');
const { KEEP } = require(repo + '/public/send-seen.js');

assert.ok(LIMITS.autoSend >= 8000 && LIMITS.autoSendVoice >= 25e3 && KEEP >= 3000 && KEEP < LIMITS.autoSend, 'jamais plus court');
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (ok, what, ms = 15e3) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return; await wait(20); } throw new Error('attendu : ' + what); };
const PAUL = 'paul.martin@exemple.fr';

(async () => {
  const box = await require('./fakes/smtp').fakeSmtp();
  const { srv, close } = await require('./fakes/direct').start(repo, scratch, {
    smtp: box.port,
    mails: (me) => [{ uid: 11, date: new Date(Date.now() - 864e5).toISOString(), from: { name: 'Moi', address: me }, to: [{ name: 'Paul Martin', address: PAUL }], subject: 'Coucou', labels: ['Messages envoyés'], text: 'Salut Paul' }],
  });
  const was = { ...LIMITS };
  const post = async (p, b, h = {}) => {
    const r = await fetch(srv.url + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...h }, body: JSON.stringify(b) });
    const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch { /* un flux */ }
    return { status: r.status, text: t, ...j };
  };
  const card = async (chat) => (await (await fetch(srv.url + '/api/actions?chat=' + chat, { headers: { 'X-Cortex': '1' } })).json()).actions[0];
  const sent = (subject) => box.mails.filter((m) => m.raw.includes(subject)).length;
  // le modèle : prépare le mail par la porte de mcp.js, dit sa phrase, et s'arrête où l'essai le tient (hold)
  let plan = {};
  const real = ai.ask;
  ai.ask = async ({ chatId, emit }) => {
    const { subject, body = 'Bonjour Paul.', say = 'Je l\'envoie.', hold } = plan;
    const r = await post('/api/actions/propose', { type: 'mail', to: PAUL, subject, body }, { 'X-Cortex-Chat': chatId });
    assert.strictEqual(r.auto, true, 'il l\'a demandé');
    plan.ready?.(r.id);
    await hold;
    emit({ type: 'text', delta: say }); emit({ type: 'done' });
  };
  let n = 0;
  const chat = (text, o = {}) => post('/api/ai/chat', { chatId: o.chat, text, said: true, ...o.more });
  const order = async (subject, o = {}) => { plan = { subject, ...o }; const id = 'cvu' + String(++n).padStart(5, '0'); const r = await chat('Envoie un mail à Paul', { chat: id, more: o.more }); return { chat: id, id: (await card(id)).id, r }; };
  const seen = (id, o = {}, h = {}) => post('/api/actions/shown', { id, ...o }, h);
  const late = (a, what) => assert.deepStrictEqual([a.autoAt, a.autoLate], [null, true], what);
  try {
    Object.assign(LIMITS, { autoSend: 250, autoSendVoice: 400, letter: 0, seen: 900 });

    // la réponse est finie, aucune page : rien ne part, la carte le dit, et rien ne part plus tard tout seul
    const alone = await order('Sans-page');
    assert.ok((await card(alone.chat)).autoWait, 'elle attend d\'être vue');
    await until(async () => (await card(alone.chat)).autoLate, 'elle renonce');
    late(await card(alone.chat));
    await seen(alone.id, { kept: true }); await seen(alone.id, { said: true }); await wait(600);
    assert.strictEqual(sent('Sans-page'), 0, 'la page revenue n\'envoie rien');
    assert.strictEqual((await (await fetch(srv.url + '/api/pending', { headers: { 'X-Cortex': '1' } })).json()).mail, 1, 'dans « À valider »');
    assert.strictEqual((await post('/api/actions/send', { id: alone.id })).status, 200);
    assert.strictEqual(sent('Sans-page'), 1, 'son clic l\'envoie');

    // vue, puis la page perdue avant trois secondes : rien ne part
    const lost = await order('Page-perdue');
    await seen(lost.id);
    assert.ok(!(await card(lost.chat)).autoWait, 'elle compte');
    await until(async () => (await card(lost.chat)).autoLate, 'elle renonce');
    late(await card(lost.chat)); assert.strictEqual(sent('Page-perdue'), 0);

    // revenue à temps : elle compte de nouveau, en entier, et part
    LIMITS.seen = 5000;
    const back = await order('Page-revenue');
    await seen(back.id);
    await until(async () => (await card(back.chat)).autoWait, 'le délai fini sans elle, elle attend encore');
    assert.strictEqual(sent('Page-revenue'), 0);
    const t0 = Date.now();
    await seen(back.id, { kept: true });
    await until(() => sent('Page-revenue'), 'elle part');
    assert.ok(Date.now() - t0 >= LIMITS.autoSend - 100, 'jamais plus court');

    // deux pages : un seul délai, un seul mail
    LIMITS.autoSend = 500;
    const two = await order('Deux-pages');
    await Promise.all([seen(two.id), seen(two.id)]);
    const { autoAt } = await card(two.chat);
    await wait(120); await seen(two.id); await Promise.all([seen(two.id, { kept: true }), seen(two.id, { kept: true })]);
    assert.strictEqual((await card(two.chat)).autoAt, autoAt, 'la seconde ne change pas l\'heure');
    await until(() => sent('Deux-pages'), 'elle part'); await wait(700);
    assert.strictEqual(sent('Deux-pages'), 1, 'une fois');

    // l'assistant ne dit pas qu'il a été vu ; « dit à voix haute » ne vaut rien pour ce qui a été tapé
    const own = await order('Assistant');
    assert.strictEqual((await seen(own.id, { kept: true }, { 'X-Cortex-Chat': own.chat })).status, 403);
    await seen(own.id, { said: true });
    assert.ok((await card(own.chat)).autoWait, 'rien ne compte');
    await post('/api/actions/dismiss', { id: own.id });

    // à la voix : jamais avant que la réponse soit remise, même si une page montre la carte ; le délai part après
    const VOICE = { context: { voice: true } };
    let free; let id; const ready = new Promise((r) => { plan.ready = r; });
    plan = { subject: 'Voix', hold: new Promise((r) => { free = r; }), ready: plan.ready };
    const answer = chat('Envoie un mail à Paul', { chat: 'cvoix0001', more: VOICE });
    id = await ready;
    await seen(id, { kept: true }); await wait(900);
    assert.ok((await card('cvoix0001')).autoWait, 'la réponse s\'écrit encore');
    free();
    const evs = (await answer).text.split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    assert.deepStrictEqual(evs.filter((e) => e.type === 'leaves').map((e) => e.ids), [[id]]);
    assert.strictEqual(evs.filter((e) => e.type === 'say' && /^Le mail « Voix » part à paul\.martin@exemple\.fr dans \d+ secondes\. Dis « attends » pour l'arrêter\.$/.test(e.text)).length, 1, 'à qui, son objet, une fois');
    await wait(700); assert.strictEqual(sent('Voix'), 0, 'pas remise : rien ne part');
    LIMITS.letter = 10; // le temps de dire la réponse s'ajoute
    await seen(id, { said: true });
    const mine = (await card('cvoix0001')).autoAt - Date.now();
    assert.ok(mine > 200 && mine <= 400, `son délai : ${mine}`); // réglé quand la réponse a été écrite (0 par lettre alors)
    await until(() => sent('Voix'), 'il part'); assert.strictEqual(sent('Voix'), 1);
    plan = { subject: 'Longue' };
    await chat('Envoie un mail à Paul', { chat: 'cvoix0002', more: VOICE });
    id = (await card('cvoix0002')).id; await seen(id, { said: true });
    assert.ok((await card('cvoix0002')).autoAt - Date.now() > LIMITS.autoSendVoice + 500, 'le temps de l\'entendre en plus');
    plan = {}; await chat('non attends', { chat: 'cvoix0002', more: VOICE }).catch(() => {});
    assert.strictEqual((await card('cvoix0002')).autoAt, null, '« attends »');
    // coupée avant la fin (téléphone verrouillé) : rien
    LIMITS.seen = 900;
    const cut = new AbortController(); const up = new Promise((r) => { plan = { subject: 'Coupee', ready: r, hold: new Promise(() => {}) }; });
    fetch(srv.url + '/api/ai/chat', { method: 'POST', signal: cut.signal, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: 'cvoix0003', text: 'Envoie un mail à Paul', said: true, ...VOICE }) }).then((r) => r.text()).catch(() => {});
    await up; cut.abort();
    await until(async () => (await card('cvoix0003')).autoLate, 'elle renonce'); assert.strictEqual(sent('Coupee'), 0);

    await screens();
    console.log('send_seen: OK');
  } finally { ai.ask = real; Object.assign(LIMITS, was); await close(); await box.close?.(); }

  // ---------- les vraies pages ----------
  async function screens() {
    const skip = (why) => { if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error('navigateur exigé : ' + why); console.log('navigateur sauté : ' + why); };
    let pw; let chrome;
    try { pw = require('./browser'); } catch { skip('Playwright absent'); return; }
    try { chrome = await pw.chromium.launch(); } catch (e) { skip(e.message.split('\n')[0]); return; }
    const LONG = 'Une phrase de ce mail, assez longue pour tenir sur une ligne entière.\n\n'.repeat(40);
    // la page passe derrière, ou revient (un téléphone verrouillé)
    const hide = (p, on) => p.evaluate((h) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, on);
    try {
      for (const [name, v] of Object.entries({
        pc: { ctx: { viewport: { width: 1366, height: 768 } }, url: '/', box: '#aiInput', open: (p) => p.evaluate(() => { window.setPanel(true); window.setRightTab('ai'); }), leave: (p) => p.evaluate(() => window.setPanel(false)) },
        phone: { ctx: { ...pw.devices['iPhone 13'] }, url: '/m.html', box: '#q', open: (p) => p.evaluate(() => goScreen('chat')), leave: (p) => p.evaluate(() => goScreen('day')) },
      })) {
        const ctx = await chrome.newContext({ ...v.ctx, reducedMotion: 'reduce', locale: 'fr-FR' });
        await require('./env').browserTrust(ctx, srv);
        const p = await ctx.newPage(); p.setDefaultTimeout(10e3);
        const errors = []; p.on('pageerror', (e) => errors.push(e.message));
        await p.goto(srv.url + v.url, { waitUntil: 'load' }); await v.open(p);
        const stop = p.getByText('Annuler l\'envoi').first();
        const asks = async (subject, o = {}) => {
          plan = { subject, ...o };
          await p.fill(v.box, 'Envoie un mail à Paul'); await p.press(v.box, 'Enter');
          if (name === 'phone') await p.evaluate(() => { if (document.querySelector('#q').value.trim()) document.querySelector('#f').requestSubmit(); });
          await stop.waitFor();
        };
        const shot = async (what) => { if (process.env.CORTEX_SHOTS) await p.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `mail-${what}-${name}.png`) }); };

        // il la regarde : elle compte et part, même longue
        Object.assign(LIMITS, { autoSend: 4300, seen: 60e3, letter: 0 });
        await asks('Regarde-' + name, { body: LONG });
        await p.getByText(/Il part dans/).first().waitFor(); await shot('part');
        await until(() => sent('Regarde-' + name), name + ' : elle part', 12e3);
        await p.getByText(/Mail envoyé à paul/).first().waitFor();

        // le téléphone verrouillé tout de suite : rien ne part ; déverrouillé, le délai recommence
        await asks('Verrou-' + name);
        await p.getByText(/Il part dans/).first().waitFor(); await hide(p, true);
        await p.getByText(/seulement si tu vois/).first().waitFor(); await wait(400);
        assert.strictEqual(sent('Verrou-' + name), 0, name + ' : pas vue assez longtemps');
        await hide(p, false);
        // verrouillé après trois secondes : elle part
        const kept = p.waitForRequest((r) => r.url().endsWith('/api/actions/shown') && JSON.parse(r.postData()).kept);
        await kept; await wait(200); await hide(p, true);
        assert.strictEqual(sent('Verrou-' + name), 0);
        await until(() => sent('Verrou-' + name), name + ' : vue assez longtemps', 9e3);
        await hide(p, false);
        await stop.waitFor({ state: 'detached' });

        // il est parti sur un autre écran : rien ne part, la carte le dit à son retour, et attend son clic
        LIMITS.seen = 2500;
        let go; const held = new Promise((r) => { go = r; });
        await p.route('**/api/actions/shown', async (r) => { await held; await r.abort().catch(() => {}); });
        await asks('Ailleurs-' + name); await v.leave(p); go();
        await wait(300); await p.unrouteAll({ behavior: 'wait' });
        await wait(3000); await v.open(p);
        await p.getByText('Pas encore envoyé :').first().waitFor(); await shot('pas-vu');
        assert.ok(!(await stop.isVisible()) && await p.getByRole('button', { name: 'Envoyer', exact: true }).first().isVisible(), name + ' : « Envoyer »');
        await wait(KEEP + 500); assert.strictEqual(sent('Ailleurs-' + name), 0, name + ' : revenue, rien ne part seul');

        // revenue à temps : la carte est ramenée en entier sous ses yeux, compte et part
        LIMITS.seen = 60e3;
        await asks('Retour-' + name, { body: LONG }); await v.leave(p); await wait(LIMITS.autoSend + 300);
        assert.strictEqual(sent('Retour-' + name), 0);
        await v.open(p); await until(() => sent('Retour-' + name), name + ' : revue, elle part', 9e3);

        // l'écran de la voix par-dessus : la carte n'est pas vue
        if (name === 'phone') {
          LIMITS.seen = 60e3;
          await p.evaluate(() => { const el = document.querySelector('#voice'); el.hidden = false; });
          plan = { subject: 'Dessous' };
          const asked = []; p.on('request', (r) => { if (r.url().endsWith('/api/actions/shown')) asked.push(1); });
          await p.evaluate(() => window.send('Envoie un mail à Paul', { said: true }));
          await stop.waitFor({ state: 'attached' }); await wait(1500);
          assert.strictEqual(asked.length, 0, 'couverte par l\'écran de la voix');
          // le mode vocal ouvert : la page a entendu la réponse, elle le dit, et le délai de la voix part
          Object.assign(LIMITS, { autoSendVoice: 600 }); plan = { subject: 'Entendu' };
          const heard = p.waitForRequest((r) => r.url().endsWith('/api/actions/shown') && JSON.parse(r.postData()).said === true);
          const said = await p.evaluate(async () => { const out = []; talk.isOpen = () => true; await window.send('Envoie un mail à Paul', { said: true, voice: { onText() {}, onStep() {}, onSay: (t) => out.push(t) } }); return out.join(' '); });
          assert.match(said, /Le mail « Entendu » part à paul/);
          await heard; await until(() => sent('Entendu'), 'dit, puis parti');
        }
        assert.deepStrictEqual(errors, [], name);
        await ctx.close();
      }
    } finally { await chrome.close(); }
  }
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
