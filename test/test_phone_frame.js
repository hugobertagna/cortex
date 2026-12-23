// Le cadre du téléphone (public/m.html, public/m/core.js, public/m/add.js) dans Chromium : cinq onglets, ouverture sur
// Aujourd'hui, Retour ferme la couche du dessus, ＋ et sa case (tâche, rendez-vous, note, lien, dépense et son reçu, photo,
// dictée), la page ⋯, les conversations dans l'Assistant, registerScreen / goScreen, les cibles de 44 px, le clavier.
// Sauté sans Playwright. CORTEX_SHOTS = dossier des captures (390 × 844, clair et sombre).
/* global window, document, history, location, innerWidth, innerHeight, getComputedStyle, state, CortexTheme, registerScreen, goScreen -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

(async () => {
  // ---------- les fichiers ----------
  const html = fs.readFileSync(path.join(repo, 'public', 'm.html'), 'utf8');
  assert.ok(!/<style|<script(?![^>]*\ssrc=)|\son[a-z]+="/.test(html), 'ni style, ni script, ni on…= dans la page');
  assert.ok(!/Version complète|id="full"/.test(html), 'la page faite pour un PC n\'est plus proposée');
  for (const s of ['/icons.js', '/add-parse.js', '/add-box.js', '/m/add.js']) assert.ok(html.indexOf(`src="${s}"`) > 0 && html.indexOf(`src="${s}"`) < html.indexOf('src="/m/boot.js"'), s);

  let pw;
  try { pw = require('playwright'); } catch { console.log('phone frame: OK (navigateur sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { console.log('phone frame: OK (navigateur sauté : ' + e.message.split('\n')[0] + ')'); return; }
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'pf-'));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(vaultDir, rel)), { recursive: true }); fs.writeFileSync(path.join(vaultDir, rel), text); };
  const now = new Date();
  const today = ymd(now);
  put('Cours/Suites.md', '# Suites\n\nUne suite, voir [[Dérivées]].\n');
  put('Cours/Dérivées.md', '# Dérivées\n\nTexte.\n');
  put('Tâches.md', `# Tâches\n\n- [ ] Résilier l'assurance 📅 ${ymd(new Date(now - 5 * 864e5))}\n- [ ] Appeler mamie 📅 ${today}\n`);
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const base = `http://localhost:${srv.port}`;
  const errors = [];
  const shots = process.env.CORTEX_SHOTS;
  const read = (rel) => { try { return fs.readFileSync(path.join(vaultDir, rel), 'utf8'); } catch { return ''; } };
  const JOURNAL = `Journal/${today}.md`;

  async function open({ url = '/m.html', scheme = 'light', init = null, routes = null, ...more } = {}) {
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, colorScheme: scheme, reducedMotion: 'reduce', ...more });
    await env.browserTrust(ctx, srv);
    const m = await ctx.newPage();
    m.setDefaultTimeout(6000);
    m.on('pageerror', (e) => errors.push(e.message));
    if (init) await m.addInitScript(init);
    if (routes) await routes(m);
    await m.goto(base + url, { waitUntil: 'load' });
    return m;
  }
  const shown = (m) => m.evaluate(() => ['day', 'notes', 'log', 'convs', 'review'].filter((id) => !document.getElementById(id).hidden).join());
  const is = (m, want) => m.waitForFunction((w) => ['day', 'notes', 'log', 'convs', 'review'].filter((id) => !document.getElementById(id).hidden).join() === w, want).catch(async () => { throw new Error(`attendu ${want}, à l'écran : ${await shown(m)}`); });
  const lit = (m) => m.$$eval('#tabs [aria-current="page"]', (l) => l.map((b) => b.textContent.trim()).join());
  const focus = (m) => m.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
  const added = (m, re) => m.waitForFunction((s) => new RegExp(s).test(document.querySelector('#dadded.show')?.textContent || ''), re.source);
  const closed = (m, sel) => m.waitForSelector(sel, { state: 'hidden' });

  const scenes = {
    async 'cinq onglets, ouverture sur Aujourd\'hui, Retour'() {
      const m = await open();
      await is(m, 'day');
      assert.deepStrictEqual(await m.$$eval('#tabs button', (l) => l.map((b) => b.getAttribute('aria-label') || b.textContent.trim())), ['Aujourd\'hui', 'Mails', 'Ajouter', 'Notes', 'Assistant']);
      assert.strictEqual(await lit(m), 'Aujourd\'hui');
      await m.waitForFunction(() => /en retard/.test(document.querySelector('#sub').textContent));
      assert.ok(await m.$('#f[hidden]'), 'Aujourd\'hui n\'a pas de case : c\'est ＋');
      for (const [tab, view, name, title] of [['#mailsTab', 'notes', 'Mails', 'Mails'], ['#notesBtn', 'notes', 'Notes', 'Notes'], ['#chatTab', 'log', 'Assistant', 'Assistant']]) {
        await m.click(tab);
        await is(m, view);
        assert.strictEqual(await lit(m), name);
        assert.strictEqual(await m.textContent('#title'), title);
        assert.strictEqual(await focus(m), 'title', 'le focus va au titre');
      }
      await m.goBack(); // une seule couche au-dessus d'Aujourd'hui
      await is(m, 'day').catch((e) => { throw new Error('Retour : ' + e.message); });
      await m.waitForFunction(() => history.state?.depth === 0);
      // l'appli rouverte (l'icône) : Aujourd'hui, jamais le dernier écran ; rechargée sur place : le même écran
      await m.click('#notesBtn');
      await m.reload({ waitUntil: 'load' });
      await is(m, 'notes');
      await m.goto('about:blank'); // l'icône : une visite neuve, pas un rechargement
      await m.goto(base + '/m.html', { waitUntil: 'load' });
      await is(m, 'day');
      await m.context().close();
    },
    async 'une réponse en cours : l\'assistant à l\'ouverture'() {
      const m = await open({ init: () => localStorage.setItem('cortexChat', JSON.stringify({ id: 'mx', at: Date.now(), busy: true })) });
      await is(m, 'log');
      await m.context().close();
    },
    async 'Mails : la recherche de Notes, sur les mails seulement'() {
      const mail = require(repo + '/lib/items').mailItem({ uid: 1, date: Date.now() - 864e5, subject: 'Attestation', text: 'Bonjour', from: { address: 'x@exemple.fr' } }, { id: 'essai', label: 'Moi' });
      srv.vault.items.set(mail.id, mail); srv.vault._ver++;
      const m = await open();
      await m.click('#mailsTab');
      await m.waitForSelector('#nlist .nitem b >> text=Attestation');
      assert.strictEqual(await m.$$eval('#nlist .nitem', (l) => l.length), 1, 'les mails seuls');
      assert.strictEqual(await m.isVisible('#nmails'), false);
      assert.strictEqual(await m.isVisible('#f'), false, 'une note rapide ne s\'écrit pas dans Mails');
      await m.click('#nlist .nitem');
      await m.waitForSelector('#nbody .mv');
      assert.strictEqual(await m.isVisible('#tabs'), false, 'un mail lu prend tout l\'écran');
      await m.goBack();
      await m.waitForSelector('#nlist .nitem b >> text=Attestation');
      assert.strictEqual(await lit(m), 'Mails');
      await m.click('#notesBtn');
      await m.waitForSelector('#nlist .nitem b >> text=Suites');
      await m.click('#find');
      assert.strictEqual(await focus(m), 'nq');
      srv.vault.items.clear(); srv.vault._ver++;
      await m.context().close();
    },
    async 'registerScreen et goScreen'() {
      const m = await open();
      const r = await m.evaluate(() => {
        const seen = [];
        const el = document.createElement('section'); el.id = 'essai'; el.hidden = true; document.querySelector('#tabs').before(el);
        registerScreen('mails', { el, title: 'Mails', open(args) { seen.push(['open', args.id]); }, close() { seen.push(['close']); } });
        goScreen('mails', { id: 'M1' });
        const on = [!el.hidden, document.querySelector('#notes').hidden, document.querySelector('#title').textContent, document.querySelector('#tabs [aria-current]').id];
        goScreen('notes');
        return { seen, on, after: el.hidden };
      });
      assert.deepStrictEqual(r, { seen: [['open', 'M1'], ['close']], on: [true, true, 'Mails', 'mailsTab'], after: true });
      await m.context().close();
    },
    async '＋ : une tâche, annulée ; un échec garde la phrase'() {
      const m = await open();
      await m.click('#plus');
      await m.waitForSelector('#addBox:not([hidden])');
      assert.strictEqual(await focus(m), 'addInput');
      assert.deepStrictEqual(await m.$eval('#addBox', (b) => [b.getAttribute('role'), b.getAttribute('aria-modal')]), ['dialog', 'true']);
      assert.ok(await m.evaluate(() => document.querySelector('#tabs').inert && document.querySelector('#day').inert), 'le reste ne prend plus le focus');
      await m.fill('#addInput', 'Ranger le bureau demain');
      await m.click('#addBox [data-go]');
      await closed(m, '#addBox');
      await added(m, /Tâche ajoutée/);
      assert.match(read('Tâches.md'), /Ranger le bureau/);
      await m.click('#dadded .added-undo');
      await added(m, /Ajout annulé/);
      assert.doesNotMatch(read('Tâches.md'), /Ranger le bureau/);
      assert.ok(await m.evaluate(() => !document.querySelector('#tabs').inert));
      // coupure : la phrase reste, l'erreur est dite dans la feuille ; fermée puis rouverte, elle est là
      await m.route('**/api/tasks', (r) => r.abort(), { times: 1 });
      await m.click('#plus');
      await m.fill('#addInput', 'Acheter du pain');
      await m.click('#addBox [data-go]');
      await m.waitForSelector('#addBox .c-add-note .c-say');
      assert.strictEqual(await m.inputValue('#addInput'), 'Acheter du pain');
      await m.goBack();
      await closed(m, '#addBox');
      await is(m, 'day');
      await m.click('#plus');
      assert.strictEqual(await m.inputValue('#addInput'), 'Acheter du pain');
      await m.keyboard.press('Escape');
      await closed(m, '#addBox');
      assert.strictEqual(await focus(m), 'plus', 'le focus revient au bouton');
      // renvoyée après une réponse perdue : une seule fois dans la note
      await m.route('**/api/tasks', async (r) => { await r.fetch(); await r.abort(); }, { times: 1 });
      await m.click('#plus');
      await m.click('#addBox [data-go]');
      await m.waitForSelector('#addBox .c-add-note .c-say');
      await m.click('#addBox [data-go]');
      await closed(m, '#addBox');
      assert.strictEqual(read('Tâches.md').match(/Acheter du pain/g).length, 1);
      await m.context().close();
    },
    async '＋ : note, lien, rendez-vous, dépense et son reçu'() {
      const sent = [];
      let photoFails = 1;
      const m = await open({ routes: async (p) => {
        const json = (r, body, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        await p.route('**/api/calendar/favorite', (r) => json(r, { writable: [{ account: 'a1', calendar: 'Perso', id: 'c1', label: 'Perso', of: 'Moi' }], chosen: null }));
        await p.route('**/api/spending/form', (r) => json(r, { account: { connected: true }, categories: [{ name: 'Courses', icon: '' }] }));
        await p.route('**/api/calendar/event', (r) => { sent.push(['event', r.request().postDataJSON()]); return json(r, { title: 'Coiffeur', undo: 'u1' }); });
        await p.route('**/api/spending/add', (r) => { sent.push(['spend', r.request().postDataJSON()]); return json(r, { ok: true, expense: { desc: 'Courses', amount: 34 } }); });
        await p.route('**/api/spending/photo', (r) => { sent.push(['photo', r.request().postDataJSON()]); return photoFails-- > 0 ? json(r, { error: 'Mes Dépenses ne répond pas.' }, 502) : json(r, { ok: true }); });
        await p.route('**/api/read-later', (r) => { sent.push(['link', r.request().postDataJSON()]); return json(r, { title: 'Un article' }); });
      } });
      const say = async (text) => { await m.click('#plus'); await m.waitForSelector('#addBox:not([hidden])'); await m.fill('#addInput', text); };
      const go = () => m.click('#addBox [data-go]');
      await say('note : une idée');
      await m.click('#addBox [data-k=note]');
      await go();
      await added(m, /Note ajoutée/);
      assert.match(read(JOURNAL), /une idée/);
      // un rendez-vous, défait par « Annuler »
      await say('coiffeur demain 15h30');
      await m.waitForFunction(() => /Perso/.test(document.querySelector('#addBox [data-f=calendar]')?.textContent || ''));
      await go();
      await added(m, /Rendez-vous ajouté/);
      await m.click('#dadded .added-undo');
      await added(m, /Ajout annulé/);
      assert.deepStrictEqual(sent.splice(0).map(([, b]) => [b.op, b.undo || b.calendarId]), [['create', 'c1'], ['undo', 'u1']]);
      // un lien : rien de lu avant le bouton
      await say('https://exemple.fr/article');
      assert.strictEqual(sent.length, 0);
      await go();
      await added(m, /Page gardée/);
      assert.strictEqual(sent.pop()[1].url, 'https://exemple.fr/article');
      // une dépense : Entrée n'envoie rien ; son reçu, refusé une fois, repart seul avec le même numéro
      await say('courses 34 €');
      await m.waitForSelector('#addBox [data-f=photo]');
      await m.keyboard.press('Enter');
      assert.strictEqual(sent.length, 0);
      const px = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
      const [pick] = await Promise.all([m.waitForEvent('filechooser'), m.click('#addBox [data-cam]')]);
      await pick.setFiles({ name: 'recu.png', mimeType: 'image/png', buffer: px });
      await m.waitForFunction(() => /recu/.test(document.querySelector('#addBox [data-f=photo]').textContent));
      if (await m.$('#addBox [data-f=category].miss')) { await m.click('#addBox [data-f=category]'); await m.selectOption('#addBox [name=category]', 'Courses'); }
      await go();
      await m.waitForFunction(() => /photo/i.test(document.querySelector('#addBox .c-add-note')?.textContent || ''));
      await go();
      await added(m, /Dépense/);
      assert.deepStrictEqual(sent.map((x) => x[0]), ['spend', 'photo', 'spend', 'photo']);
      assert.strictEqual(new Set(sent.map((x) => x[1].id)).size, 1, 'le même numéro : jamais deux fois');
      await m.context().close();
    },
    async '＋ : une photo va dans le journal du jour'() {
      const m = await open();
      await m.click('#plus');
      await m.fill('#addInput', 'Le tableau');
      const png = await require('sharp')({ create: { width: 40, height: 30, channels: 3, background: '#357' } }).png().toBuffer();
      const [pick] = await Promise.all([m.waitForEvent('filechooser'), m.click('#addBox [data-cam]')]);
      await pick.setFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
      await closed(m, '#addBox');
      await m.waitForFunction(() => /Photo ajoutée/.test(document.querySelector('#toast').textContent));
      assert.match(read(JOURNAL), /!\[\[Journal\/Photos\/[^\]]+\]\] Le tableau/);
      await m.click('#plus');
      assert.strictEqual(await m.inputValue('#addInput'), '', 'la légende est partie avec la photo');
      // refusée : la légende revient dans la case
      await m.fill('#addInput', 'Autre');
      await m.setInputFiles('#addGalIn', { name: 'b.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('pas une image') });
      await m.waitForFunction(() => /n'est pas une photo/.test(document.querySelector('#toast').textContent));
      await m.waitForFunction(() => document.querySelector('#addInput').value === 'Autre');
      for (let i = errors.length - 1; i >= 0; i--) if (/415/.test(errors[i])) errors.splice(i, 1);
      await m.context().close();
    },
    async '＋ : la dictée remplit la case, sans rien envoyer'() {
      const m = await open({ init: () => {
        window.SpeechRecognition = window.webkitSpeechRecognition = class {
          start() { setTimeout(() => { this.onresult({ results: [[{ transcript: 'appeler Paul demain' }]] }); this.onend(); }, 30); }
          stop() { this.onend?.(); }
        };
      } });
      await m.click('#plus');
      await m.click('#addBox [data-mic]');
      await m.waitForFunction(() => document.querySelector('#addInput').value === 'appeler Paul demain');
      await m.waitForTimeout(150);
      assert.doesNotMatch(read('Tâches.md'), /Paul/, 'relu avant d\'ajouter');
      await m.click('#addBox [data-go]');
      await added(m, /Tâche ajoutée/);
      await m.context().close();
    },
    async 'un lien partagé ouvre ＋ rempli, rien de lu'() {
      const asked = [];
      const m = await open({ url: '/m.html?title=x&text=' + encodeURIComponent('Regarde https://exemple.fr/a'), routes: async (p) => { p.on('request', (r) => { if (/read-later/.test(r.url())) asked.push(r.url()); }); } });
      await m.waitForSelector('#addBox:not([hidden])');
      assert.strictEqual(await m.inputValue('#addInput'), 'https://exemple.fr/a');
      assert.strictEqual(await m.getAttribute('#addBox [data-k=link]', 'aria-pressed'), 'true');
      assert.strictEqual(await m.evaluate(() => location.search), '');
      assert.deepStrictEqual(asked, []);
      await m.context().close();
    },
    async 'la page ⋯ : tout y est, Retour ferme une couche à la fois'() {
      const m = await open({ routes: async (p) => {
        await p.route('**/api/remote', (r) => r.fulfill({ contentType: 'application/json', body: '{"remote":true,"locked":false}' }));
        await p.route('**/hub/me', (r) => r.fulfill({ contentType: 'application/json', body: '{"label":"Camille"}' }));
        await p.route('**/api/remote/logout', (r) => r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }));
      } });
      await m.click('#more');
      await m.waitForSelector('#moreBox:not([hidden])');
      for (const id of ['monthBtn', 'healthBtn', 'seeing', 'themeSw', 'speak', 'voiceset', 'hubSwitch', 'lockBtn']) await m.waitForSelector('#' + id, { state: 'visible' });
      assert.match(await m.textContent('#hubSwitch'), /Camille/);
      for (const [b, box] of [['#seeing', '#seenBox'], ['#voiceset', '#vsetBox'], ['#healthBtn', '#healthBox']]) {
        await m.click(b);
        await m.waitForSelector(box + ':not([hidden])');
        await m.goBack();
        await closed(m, box);
        assert.ok(await m.isVisible('#moreBox'), 'la page ⋯ est restée dessous');
        assert.strictEqual('#' + await focus(m), b);
      }
      // le thème : celui du téléphone, sinon clair ou sombre
      assert.strictEqual(await m.isChecked('#themeSw'), true);
      assert.strictEqual(await m.isVisible('#themePick'), false);
      await m.click('#themeSw');
      assert.strictEqual(await m.evaluate(() => document.documentElement.dataset.theme), 'light', 'rien ne change d\'un coup');
      await m.click('#themePick [data-theme-set=dark]');
      assert.strictEqual(await m.evaluate(() => document.documentElement.dataset.theme), 'dark');
      await m.click('#themeSw');
      assert.strictEqual(await m.evaluate(() => CortexTheme.choice()), 'system');
      await m.click('#speak');
      assert.strictEqual(await m.evaluate(() => state.speak), true);
      // le mois et le bilan
      await m.click('#monthBtn');
      await m.waitForSelector('#monthBox .dmgrid button');
      assert.ok(await m.isVisible('#monthBox [data-weekly]'), 'le bilan, tous les jours');
      await m.goBack();
      await closed(m, '#monthBox');
      await m.goBack();
      await closed(m, '#moreBox');
      await is(m, 'day');
      await m.click('#more');
      await Promise.all([m.waitForURL(/login\.html|\/$/).catch(() => {}), m.waitForRequest('**/api/remote/logout'), m.click('#lockBtn')]);
      await m.context().close();
    },
    async 'les conversations, dans l\'Assistant'() {
      const m = await open();
      await m.click('#chatTab');
      await m.waitForSelector('#log .empty [data-voice]');
      await m.click('#chats');
      await is(m, 'convs');
      assert.strictEqual(await lit(m), 'Assistant');
      await m.click('#convsBack');
      await is(m, 'log');
      await m.click('#chats');
      await m.goBack();
      await is(m, 'log');
      // ce qui est tapé reste dans son écran
      await m.fill('#q', 'Une question à moitié');
      await m.click('#title');
      await m.click('#notesBtn');
      assert.strictEqual(await m.inputValue('#q'), '');
      await m.click('#chatTab');
      assert.strictEqual(await m.inputValue('#q'), 'Une question à moitié');
      await m.context().close();
    },
    async 'une note lue : tout l\'écran, « Réviser » au pied, Retour'() {
      const m = await open();
      await m.click('#notesBtn');
      await m.click('#nlist .nitem b >> text=Suites');
      await m.waitForSelector('#nbody a.wl');
      assert.deepStrictEqual([await m.isVisible('#tabs'), await m.isVisible('#top'), await m.isVisible('#f')], [false, false, false]);
      await m.goBack();
      await m.waitForSelector('#nlist .nitem');
      assert.ok(await m.isVisible('#tabs'));
      await m.click('#ntoday');
      await m.waitForFunction(() => !document.querySelector('#nread').hidden);
      assert.ok(await m.isVisible('#f'), 'le journal du jour garde sa case');
      await m.context().close();
    },
    async 'cibles de 44 px, rien ne dépasse, clair et sombre'() {
      const small = (m) => m.evaluate(() => {
        const bad = [];
        const top = [...document.querySelectorAll('.panel:not([hidden])')].pop() || document.body;
        for (const el of top.querySelectorAll('button, input:not([type=file]), textarea, select, summary, a[href]')) {
          if (!el.checkVisibility() || el.closest('[inert]') || el.matches('.nbody a, .bot a')) continue; // un lien dans le texte suit sa ligne
          const r = el.getBoundingClientRect();
          if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
          const label = (el.matches('input[type=checkbox]') && el.closest('label')) || (el.matches('.c-add textarea') && el.closest('.c-add'));
          const b = label ? label.getBoundingClientRect() : r;
          if (b.width < 43.5 || b.height < 43.5) bad.push(`${el.id || el.className || el.textContent.slice(0, 20)} ${Math.round(b.width)}×${Math.round(b.height)}`);
          if (el.matches('input:not([type=checkbox]), textarea, select') && parseFloat(getComputedStyle(el).fontSize) < 16) bad.push(`${el.id} : ${getComputedStyle(el).fontSize}`);
        }
        const over = document.documentElement.scrollWidth - innerWidth;
        if (over > 0) bad.push(`dépasse de ${over} px`);
        return bad;
      });
      const wrong = [];
      for (const scheme of ['light', 'dark']) {
        const m = await open({ scheme });
        const look = async (name) => { await m.waitForTimeout(350); for (const x of await small(m)) wrong.push(`${name} ${scheme} : ${x}`); if (shots) await m.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) }); };
        await m.waitForSelector('#day .drow');
        await look('aujourdhui');
        await m.click('#plus');
        await m.fill('#addInput', 'DM de maths pour jeudi');
        await look('ajouter');
        await m.goBack();
        await closed(m, '#addBox');
        await m.click('#mailsTab'); await m.waitForSelector('#nlist > *'); await look('mails');
        await m.click('#notesBtn'); await m.waitForSelector('#nlist .nitem'); await look('notes');
        await m.click('#nlist .nitem b >> text=Suites'); await m.waitForSelector('#nbody a.wl'); await m.waitForTimeout(300); await look('note');
        await m.goBack();
        await m.click('#chatTab'); await look('assistant');
        await m.click('#chats'); await look('conversations');
        await m.click('#today');
        await m.click('#more'); await m.waitForTimeout(300); await look('reglages');
        await m.click('#monthBtn'); await m.waitForSelector('#monthBox .dmgrid button'); await look('mois');
        await m.context().close();
      }
      assert.deepStrictEqual(wrong, []);
    },
  };
  const failed = [];
  try {
    for (const [name, run] of Object.entries(scenes)) {
      if (process.env.CORTEX_FRAME_SCENE && !name.includes(process.env.CORTEX_FRAME_SCENE)) continue;
      const n = errors.length;
      try { await run(); } catch (e) { failed.push(`${name} : ${e.message.split('\n').slice(0, 12).join('\n    ')}`); }
      if (errors.length > n) failed.push(`${name} : erreur de la page : ${errors.slice(n).join(' | ')}`);
      for (const c of chrome.contexts()) await c.close().catch(() => {});
    }
  } finally { await chrome.close(); srv.close(); srv.server.closeAllConnections?.(); }
  assert.ok(!failed.length, `${failed.length} en échec\n- ${failed.join('\n- ')}`);
  console.log(`phone frame: OK (${Object.keys(scenes).length} essais dans Chromium)`);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
