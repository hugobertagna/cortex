// L'assistant sur le PC (public/app/{assistant,actions,ai-settings,chats}.js) dans Chromium : sans moteur, vide, en
// cours, arrêté, coupé ; ses cartes une à la fois ; ses conversations ; son profil. Le moteur et les gestes sont faux :
// le flux est tenu par l'essai, rien ne part.
/* global document, window, aiState, onActionsEvent, goScreen, CortexTheme, getComputedStyle -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { args: [repo, scratch], browserTrust } = require('./env');

const html = fs.readFileSync(path.join(repo, 'public', 'index.html'), 'utf8');
const panel = html.slice(html.indexOf('<div id="rpAI"'), html.indexOf('</aside>', html.indexOf('<div id="rpAI"')));
for (const id of ['aiSort', 'aiProfileSugg', 'aiMailSugg']) assert.ok(!panel.includes(`id="${id}"`), `${id} : parti dans « À valider »`);
const css = fs.readFileSync(path.join(repo, 'public', 'css', 'assistant.css'), 'utf8');
assert.strictEqual((css.match(/outline: none/g) || []).length, 1, 'un seul contour retiré : celui de la case, porté par son cadre');
assert.match(css, /\.ai-input-wrap:has\(textarea:focus-visible\) \{ outline: 2px/);

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('assistant page: OK (navigateur sauté : ' + why + ')');
};
const at = (days, h) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d.toISOString(); };
const mail = (id, o = {}) => ({ id, type: 'mail', to: 'hugo@exemple.fr', cc: '', from: 'moi@exemple.fr', subject: 'Planning', body: 'Bonjour Hugo', canSend: true, canDraft: true, unknown: [], files: [], ...o });
const update = (id, title) => ({ id, type: 'event_update', current: { title, start: at(3, 9), end: at(3, 10), place: 'Lyon 3', calendar: 'Perso' }, start: at(3, 11), end: at(3, 12) });

(async () => {
  let pw;
  try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const vaultDir = path.join(scratch, 'assistant-page-vault');
  fs.mkdirSync(path.join(vaultDir, 'Cours'), { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Cours', 'Suites.md'), '# Suites\n\nUne suite avance.\n');
  const { startServer } = require(path.join(repo, 'server'));
  const srv = await startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const origin = `http://127.0.0.1:${srv.port}`;
  const errors = [];
  const posts = [];
  const fake = { engine: 'account', fail: null, filled: true };
  const kept = { id: 'kvieux', title: 'Fiches <b>suites</b>', updated: Date.now() - 5 * 60e3, turns: 1, preview: 'Une suite' };
  const open = async (o = {}) => {
    const ctx = await chrome.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce', ...o });
    await browserTrust(ctx, srv);
    await ctx.addInitScript(() => {
      const real = window.fetch;
      window.asked = [];
      window.fetch = (url, opts = {}) => {
        if (String(url) !== '/api/ai/chat' || opts.method !== 'POST') return real(url, opts);
        window.asked.push(JSON.parse(opts.body));
        if (window.down) return Promise.reject(new TypeError('Failed to fetch'));
        let c;
        const body = new ReadableStream({ start(x) { c = x; } });
        window.push = (...evs) => evs.forEach((ev) => c.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(ev) + '\n\n')));
        window.finish = () => { window.push({ type: 'done' }); c.close(); };
        window.cut = () => c.error(new TypeError('Failed to fetch'));
        opts.signal.addEventListener('abort', () => c.error(new DOMException('arrêt', 'AbortError')));
        return Promise.resolve(new Response(body, { status: 200 }));
      };
    });
    await ctx.route('**/*', async (r) => {
      const u = new URL(r.request().url());
      const m = r.request().method();
      if (u.origin !== origin) return r.abort();
      if (u.pathname === '/api/ai/status') return r.fulfill({ json: { engine: fake.engine, account: { installed: true, loggedIn: Boolean(fake.engine) }, api: {}, models: [{ id: 'm', label: 'Opus', isDefault: true }], efforts: [{ id: 'medium', label: 'Moyen' }], defaults: { model: 'm', effort: 'medium' } } });
      if (u.pathname === '/api/ai/chats') return r.fulfill({ json: { chats: fake.gone ? [] : [kept] } });
      if (u.pathname === '/api/ai/chat' && m === 'DELETE') { fake.gone = true; return r.fulfill({ json: { removed: true } }); }
      if (u.pathname === '/api/ai/chat') return u.searchParams.get('id') === kept.id
        ? r.fulfill({ json: { ...kept, turns: [{ at: kept.updated, q: 'Les suites ?', a: 'Une **suite** avance.', steps: [{ label: 'Lit « Suites »', id: 'Cours/Suites' }, { label: 'Lit un PDF', err: 'Fichier absent' }], sources: [{ kind: 'note', id: 'Cours/Suites', label: 'Suites' }] }] } })
        : r.fulfill({ status: 404, json: { error: 'Conversation introuvable' } });
      if (u.pathname === '/api/profile' && m === 'GET') return r.fulfill({ json: { exists: true, filled: fake.filled, suggestions: [], sorts: [], sorting: false } });
      if (m === 'GET' && u.pathname === '/api/dashboard') {
        const d = await (await r.fetch()).json();
        const soon = new Date(Date.now() + 90 * 60e3).toISOString();
        return r.fulfill({ json: { ...d, events: [{ id: 'E', title: 'Histoire <img src=x>', start: soon, end: soon, lesson: true }] } });
      }
      if (m === 'POST' && u.pathname.startsWith('/api/actions/')) {
        const b = r.request().postDataJSON() || {};
        posts.push([u.pathname, b]);
        const f = fake.fail?.(u.pathname, b);
        if (f) return r.fulfill({ status: 500, json: { error: f } });
        return r.fulfill({ json: u.pathname.endsWith('/web') ? { ok: true, resume: 'Réservation validée, continue.' } : { ok: true, to: b.to, where: 'Perso', id: 'Fiches/Suites' } });
      }
      return r.continue();
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(6000);
    p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/favicon|status of (404|500)/.test(m.text())) errors.push('console: ' + m.text()); });
    await p.goto(origin + '/', { waitUntil: 'load' });
    await p.waitForFunction(() => typeof state !== 'undefined' && state.byId.size > 0); // eslint-disable-line no-undef -- côté page
    await p.evaluate(() => goScreen('assistant'));
    await p.waitForSelector('#rpAI:not(.hidden)');
    return p;
  };
  // eslint-disable-next-line no-undef -- aiActions : un « let » de public/app/actions.js, côté page
  const show = (p, list) => p.evaluate((l) => { onActionsEvent({ chatId: aiState.chatId, actions: l }); }, list);
  const text = (p, sel) => p.evaluate((s) => document.querySelector(s)?.innerText || '', sel);
  const asked = (p) => p.evaluate(() => window.asked);
  const ask = async (p, q) => { await p.fill('#aiInput', q); await p.press('#aiInput', 'Enter'); await p.waitForSelector('.ai-doing'); };
  const seen = (p, sel) => p.evaluate((s) => Boolean(document.querySelector(s)?.getClientRects().length), sel);
  try {
    // ---------- sans moteur : la seule chose à faire est de le brancher ----------
    fake.engine = null;
    let p = await open();
    await p.waitForSelector('#aiSetup:not(.hidden)');
    assert.match(await text(p, '#aiSetup'), /Brancher Claude sur ton cerveau[\s\S]*Se connecter avec Claude[\s\S]*Utiliser une clé API/);
    for (const s of ['#aiCompose', '#aiConvs', '#aiNew', '#aiSetupBack', '#aiProfileTalk']) assert.ok(!await seen(p, s), s + ' : caché tant que rien n\'est branché');
    assert.ok(await seen(p, '#aiProfile'), 'le profil se lit sans assistant');
    await p.context().close();

    // ---------- vide : quatre questions de la journée ; un titre d'agenda est montré, jamais envoyé ----------
    fake.engine = 'account';
    p = await open();
    await p.waitForSelector('.ai-asks button');
    assert.strictEqual(await p.locator('.ai-asks button').count(), 4);
    assert.match(await text(p, '.ai-asks'), /^Prépare-moi pour Histoire <img src=x>, (aujourd'hui|demain) à \d\d:\d\d/);
    await p.focus('.ai-asks button');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.ai-doing');
    let sent = (await asked(p))[0];
    assert.match(sent.text, /^Prépare-moi à mon cours/);
    assert.ok(!/Histoire/.test(sent.text), 'le titre du cours ne part pas');

    // ---------- en cours : une ligne dit ce qu'il fait, Envoyer devient Arrêter ----------
    assert.strictEqual(await p.getAttribute('.ai-doing', 'role'), 'status');
    await p.evaluate(() => window.push({ type: 'tool', label: 'Cherche « suites »' }, { type: 'tool', label: 'Lit « Suites »', id: 'Cours/Suites' }, { type: 'tool_error', label: 'Lit un PDF', message: 'Fichier absent' }));
    await p.waitForFunction(() => /Lit « Suites »/.test(document.querySelector('.ai-doing').innerText));
    assert.strictEqual(await p.getAttribute('#aiSend', 'aria-label'), 'Arrêter');
    await p.evaluate(() => { window.push({ type: 'text', delta: 'Une **suite** avance.' }, { type: 'sources', ids: [], items: [{ kind: 'note', id: 'Cours/Suites', label: 'Suites' }] }); window.finish(); });
    await p.waitForSelector('.ai-did');
    assert.ok(!await seen(p, '.ai-doing'));
    assert.strictEqual(await text(p, '.ai-did summary'), '2 étapes');
    assert.ok(!await p.isVisible('.ai-step.err'), 'une étape en échec ne s\'étale pas sous la question');
    assert.match(await p.textContent('.ai-did .ai-step.err'), /Lit un PDF : Fichier absent/, 'elle est dans les étapes, à déplier');
    assert.strictEqual(await p.getAttribute('#aiSend', 'aria-label'), 'Envoyer');
    // l'étape et la source s'ouvrent au clavier
    await p.focus('.ai-did summary');
    await p.keyboard.press('Enter');
    await p.keyboard.press('Tab');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => state.current?.id === 'Cours/Suites'); // eslint-disable-line no-undef -- côté page
    if (!await seen(p, '#rpAI')) await p.evaluate(() => goScreen('assistant'));
    assert.strictEqual(await p.getAttribute('.ai-sources .c-chip', 'data-note'), 'Cours/Suites');

    // ---------- le contexte : la note ouverte se retire et se remet ----------
    await p.waitForSelector('#aiCtx [data-drop="note"]');
    await p.click('#aiCtx [data-drop="note"]');
    assert.strictEqual(await p.locator('#aiCtx [data-drop="note"]').count(), 0);
    assert.strictEqual(await p.getAttribute('#aiClip', 'aria-pressed'), 'false');
    await p.click('#aiClip');
    assert.strictEqual(await p.locator('#aiCtx [data-drop="note"]').count(), 1);

    // ---------- l'essentiel d'abord : le reste plié, des réponses à cliquer, la capture en image, un tableau large en lignes ----------
    await ask(p, 'Je suis libre quand ?');
    await p.evaluate(() => { window.push({ type: 'text', delta: 'Deux jours possibles.\n\n### Plus de détails\n| Jour | Heure | Lieu | Prix |\n|---|---|---|---|\n| Vendredi | 15 h | Salon | 24 € |\n\nSources : [[Cours/Suites]]\nChoix : Vendredi 25 | Samedi 26' }, { type: 'shot', id: 'a'.repeat(24) }); window.finish(); });
    await p.waitForSelector('.ans-acts button');
    assert.deepStrictEqual(await p.locator('.ans-acts button').allInnerTexts(), ['Vendredi 25', 'Samedi 26']);
    assert.strictEqual((await text(p, '.ai-msg.bot:last-child .ai-body')).trim().replace(/\s+/g, ' '), 'Deux jours possibles. Plus de détails', 'le reste est plié, la ligne des sources ne s\'écrit pas');
    await p.click('.ai-msg.bot:last-child .ans-more summary');
    assert.strictEqual(await p.evaluate(() => getComputedStyle(document.querySelector('.ans-wide td')).display), 'flex', 'un tableau large tient dans le panneau');
    assert.ok(await p.evaluate(() => { const l = document.querySelector('.ai-flow'); return l.scrollWidth <= l.clientWidth; }));
    assert.match(await p.getAttribute('.ans-shot img', 'src'), /^\/api\/ai\/shot\?chat=[\w-]+&id=a{24}$/);
    await p.click('.ans-acts button >> nth=1');
    await p.waitForSelector('.ai-doing');
    assert.strictEqual((await asked(p)).at(-1).text, 'Samedi 26', 'le bouton envoie ce qu\'il écrit');
    assert.strictEqual(await p.locator('.ans-acts').count(), 0, 'les réponses de la question d\'avant s\'en vont');
    await p.evaluate(() => { window.push({ type: 'text', delta: 'Noté.' }); window.finish(); });
    await p.waitForFunction(() => !document.querySelector('.ai-doing'));

    // ---------- arrêté, coupé : le début reste ; Réessayer refait la même question, sauf si quelque chose a été écrit ----------
    await ask(p, 'Et ensuite ?');
    assert.strictEqual((await asked(p)).at(-1).context.note, 'Cours/Suites');
    await p.evaluate(() => window.push({ type: 'text', delta: 'Le début' }));
    await p.click('#aiSend');
    await p.waitForSelector('.ai-stopped');
    assert.match(await text(p, '.ai-msg.bot:last-child'), /Le début\s+Réponse arrêtée\./);

    await ask(p, 'Question coupée ?');
    await p.evaluate(() => { window.push({ type: 'text', delta: 'Un bout' }); setTimeout(() => window.cut(), 50); });
    await p.waitForSelector('.ai-error');
    assert.match(await text(p, '.ai-msg.bot:last-child'), /Un bout[\s\S]*La réponse s'est coupée\./);
    await p.click('.ai-error button');
    await p.waitForSelector('.ai-doing');
    sent = (await asked(p)).at(-1);
    assert.deepStrictEqual([sent.text, sent.retry], ['Question coupée ?', true]);
    assert.strictEqual(await p.locator('.ai-msg.user', { hasText: 'Question coupée ?' }).count(), 1, 'la question n\'est pas écrite deux fois');
    await p.evaluate(() => { window.push({ type: 'tool', label: 'Ajoute une tâche', write: true }); setTimeout(() => window.cut(), 50); });
    await p.waitForSelector('.ai-error');
    assert.strictEqual(await p.locator('.ai-error button').count(), 0, 'quelque chose a été écrit : pas de « Réessayer »');
    await p.evaluate(() => { window.down = true; });
    await p.fill('#aiInput', 'Hors ligne ?');
    await p.press('#aiInput', 'Enter');
    await p.waitForFunction(() => /L'assistant n'a pas répondu\./.test(document.querySelector('.ai-msg.bot:last-child').innerText));
    await p.evaluate(() => { window.down = false; });

    // ---------- les cartes : une à la fois, Modifier, adresse nouvelle à cocher ----------
    await show(p, [mail('m1', { unknown: ['hugo@exemple.fr'] }), update('u1', 'Match U18'), { id: 'w1', type: 'web_booking', site: 'Chez Marcel', what: 'Table pour 4', when: at(5, 20), url: 'https://marcel.exemple/' }, { id: 's1', type: 'site_login', site: 'Doctolib', url: 'https://doctolib.exemple/', reason: '<i>créneaux</i>' }]);
    assert.strictEqual(await p.locator('#aiActions .c-card').count(), 1);
    assert.match(await text(p, '#aiActions'), /1 sur 4/);
    assert.ok(!await seen(p, '#aiAll'), 'une seule modification : pas de « Tout modifier »');
    assert.ok(await p.isDisabled('#aiActions [data-main]'), 'adresse jamais écrite : à cocher d\'abord');
    assert.ok(!await seen(p, '#aiActions [data-pv="copy"]'), 'Copier est derrière « Plus »');
    await p.click('#aiActions [data-pv="more"]');
    await p.click('#aiActions [data-pv="edit"]');
    assert.ok(await seen(p, '#aiActions [data-pv="copy"]') && await seen(p, '#aiActions .pv-edit'));
    await p.click('#aiActions .c-ck');
    assert.ok(await p.isEnabled('#aiActions [data-main]'));

    // réserver, se connecter : l'assistant reprend la conversation
    await p.evaluate(() => aiCards.pile.go('a:w1')); // eslint-disable-line no-undef -- côté page
    assert.strictEqual(await p.getAttribute('#aiActions a.c-fact', 'href'), 'https://marcel.exemple/');
    await p.click('#aiActions [data-main]');
    await p.waitForFunction(() => window.asked.at(-1).text === 'Réservation validée, continue.');
    assert.deepStrictEqual(posts.at(-1), ['/api/actions/web', { id: 'w1' }]);
    await p.evaluate(() => window.finish());
    await show(p, [{ id: 's1', type: 'site_login', site: 'Doctolib', url: 'https://doctolib.exemple/', chatId: 'kvieux', reason: '<i>créneaux</i>' }]);
    assert.match(await text(p, '#aiActions'), /<i>créneaux<\/i>[\s\S]*Je ne tape jamais tes mots de passe/);
    // le bouton principal porte le nom du site, dans cette même fenêtre (l'application n'en ouvre pas d'autre) ; le vrai site est écrit
    assert.strictEqual((await text(p, '#aiActions a.main')).trim(), 'Se connecter à Doctolib');
    assert.deepStrictEqual([await p.getAttribute('#aiActions a.main', 'href'), await p.getAttribute('#aiActions a.main', 'target')], ['/bureau?a=s1&c=kvieux&pc=1', null]);
    assert.match(await text(p, '#aiActions .pv-sub'), /doctolib\.exemple/);
    if (process.env.CORTEX_SHOTS) await p.screenshot({ path: path.join(process.env.CORTEX_SHOTS, 'site-pc.png') });
    {
      // « C'est fait » sur l'écran du serveur ramène ici : sa conversation, puis la suite, une fois, sans prendre ces mots pour les siens
      const q = await open();
      await q.goto(origin + '/?web=s1&c=kvieux', { waitUntil: 'load' });
      await q.waitForFunction(() => window.asked.length === 1);
      const [a] = await asked(q);
      assert.deepStrictEqual([a.chatId, a.text, a.said], ['kvieux', 'Réservation validée, continue.', false]);
      assert.match(await text(q, '#aiLog'), /Les suites \?/);
      assert.strictEqual(new URL(q.url()).search, '', 'recharger la page ne redemande rien');
      // et l'aller : le lien part dans cette même fenêtre
      await q.evaluate(() => window.finish());
      await show(q, [{ id: 's1', type: 'site_login', site: 'Doctolib', url: 'https://doctolib.exemple/', chatId: 'kvieux', reason: '' }]);
      await q.route('**/bureau?*', (r) => r.fulfill({ contentType: 'text/html', body: 'écran du serveur' }));
      await q.click('#aiActions a.main');
      await q.waitForURL('**/bureau?a=s1&c=kvieux&pc=1');
      // une conversation qui n'est plus là : rien n'est demandé dans une autre
      const n = posts.length;
      await q.goto(origin + '/?web=s1&c=perdue', { waitUntil: 'load' });
      await q.waitForFunction(() => /pas retrouvé notre conversation/.test(document.querySelector('#toast, .toast')?.innerText || ''));
      assert.deepStrictEqual([await asked(q), posts.length], [[], n]);
      await q.context().close();
    }

    // plusieurs rendez-vous à modifier : tous montrés, un clic, l'échec dit et réessayable
    await show(p, [update('u2', 'Match U18'), update('u3', 'Match U20')]);
    assert.match(await text(p, '#aiAll'), /Match U18[\s\S]*11:00[\s\S]*Match U20[\s\S]*Tout modifier \(2\)/);
    fake.fail = (url, b) => (b.id === 'u3' ? 'Agenda occupé' : null);
    await p.click('[data-act-all]');
    await p.waitForFunction(() => /1 modifié, 1 en échec/.test(document.querySelector('#toast, .toast')?.innerText || ''));
    assert.deepStrictEqual(posts.filter((x) => x[0] === '/api/actions/event').map((x) => x[1].id), ['u2', 'u3']);
    fake.fail = null;
    assert.ok(await seen(p, '[data-act-all]'), 'de nouveau proposé');

    // l'envoi demandé dans la conversation : devant les autres, avec de quoi l'arrêter, sans « Envoyer »
    await show(p, [mail('m2'), mail('m3', { subject: 'Celui qui part', autoAt: Date.now() + 9000 })]);
    assert.match(await text(p, '#aiActions .c-card'), /Celui qui part[\s\S]*Envoi demandé\.\s*Il part dans \d+ s/);
    assert.strictEqual(await text(p, '#aiActions [data-pv="hold"]'), 'Annuler l\'envoi');
    assert.strictEqual(await p.locator('#aiActions [data-main]').count(), 0);
    await p.click('#aiActions [data-pv="hold"]');
    await p.waitForFunction(() => /Envoi annulé/.test(document.querySelector('#aiActions').innerText));
    assert.deepStrictEqual(posts.at(-1), ['/api/actions/cancel-send', { id: 'm3' }]);

    // ---------- les conversations : ouvertes, supprimées en deux clics ----------
    await p.click('#aiConvs');
    await p.waitForSelector('#aiChatsList [data-open]');
    assert.match(await text(p, '#aiChatsList'), /^(Aujourd'hui|Ces derniers jours)[\s\S]*Fiches <b>suites<\/b>/);
    assert.ok(!await seen(p, '#aiCompose'));
    await p.click('#aiChatsList [data-open]');
    await p.waitForFunction(() => aiState.chatId === 'kvieux' && document.querySelector('.ai-did'));
    assert.match(await text(p, '#aiLog'), /Les suites \?[\s\S]*1 étape[\s\S]*Une suite avance\.[\s\S]*Suites/);
    await p.click('#aiConvs');
    await p.waitForSelector('#aiChatsList [data-del]');
    await p.click('#aiChatsList [data-del]');
    assert.ok(!fake.gone, 'un seul clic ne supprime pas');
    await p.click('#aiChatsList [data-del]');
    await p.waitForFunction(() => /Pas encore de conversation/.test(document.querySelector('#aiChatsList').innerText));
    assert.ok(fake.gone);
    await p.click('#aiChatsClose');

    // ---------- ses réglages : le profil, l'entretien sur une conversation neuve ----------
    const was = await p.evaluate(() => aiState.chatId);
    await p.click('#aiSettings');
    assert.strictEqual(await text(p, '#aiTitle'), 'Réglages de l\'assistant');
    assert.strictEqual(await p.evaluate(() => document.activeElement.id), 'aiSetupBack');
    await p.click('#aiSetupBack');
    assert.strictEqual(await p.evaluate(() => document.activeElement.id), 'aiInput');
    await p.click('#aiSettings');
    await p.click('#aiProfileTalk');
    await p.waitForSelector('.ai-doing');
    sent = (await asked(p)).at(-1);
    assert.strictEqual(sent.mode, 'interview');
    assert.notStrictEqual(sent.chatId, was, 'l\'entretien a sa conversation à lui');
    await p.click('#aiSend');
    await p.waitForSelector('.ai-stopped');
    await p.click('#aiNew');
    await p.waitForSelector('.ai-asks button');
    assert.strictEqual(await p.evaluate(() => aiState.mode), 'chat', 'la conversation suivante n\'est plus l\'entretien');
    await p.context().close();

    // ---------- petite fenêtre, polices larges, clair et sombre : rien ne déborde du panneau ----------
    p = await open({ viewport: { width: 1093, height: 614 } });
    await p.waitForSelector('.ai-asks button');
    for (const font of ['Arial', 'Verdana']) {
      for (const theme of ['light', 'dark']) {
        await p.evaluate(([f, t]) => { CortexTheme.set(t); document.documentElement.style.setProperty('--num', f); document.body.style.fontFamily = f; }, [font, theme]);
        for (const list of [[], [mail('m1', { subject: 'Un objet '.repeat(12), unknown: ['hugo@exemple.fr'] }), update('u1', 'Match'), update('u2', 'Match')], [{ id: 'e1', type: 'event', title: 'Coiffeur', start: at(2, 15), end: at(2, 16), place: 'Rue de la République', targets: [{ id: 'g1', label: 'Perso' }, { id: 'g2', label: 'Famille nombreuse' }] }], [{ id: 'n1', type: 'note', title: 'Fiche', folder: 'Fiches', target: 'Fiches/Fiche', body: 'x'.repeat(300) }]]) {
          await show(p, list);
          const over = await p.evaluate(() => {
            const box = document.querySelector('#rpAI').getBoundingClientRect();
            return [...document.querySelectorAll('#rpAI *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && !e.closest('.c-sr, svg') && (r.right > box.right + 1 || r.left < box.left - 1); }).map((e) => e.className || e.tagName);
          });
          assert.deepStrictEqual(over, [], `${font} ${theme} : rien ne sort du panneau`);
        }
      }
    }
    assert.ok(await p.evaluate(() => getComputedStyle(document.querySelector('.sidebar.right')).animationName === 'none'), 'mouvement réduit');
    await p.context().close();
    assert.deepStrictEqual(errors, []);
  } finally { await chrome.close(); srv.close(); srv.server.closeAllConnections?.(); }
  console.log('assistant page: OK');
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
