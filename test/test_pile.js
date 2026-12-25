// La pile (public/pile.js) dans Chromium : une carte à la fois, « 1 sur 3 », un clic = une carte, Entrée tenue ou tapée
// deux fois n'en envoie jamais deux, l'échec reste sur la carte, « Annuler » la remet, une liste relue n'efface pas ce qui
// est tapé, une carte qui vient d'arriver ne part pas, la réponse perdue d'un envoi, le clavier, l'état vide, clair et sombre. CORTEX_SHOTS : un dossier où garder les captures.
'use strict';
/* global document, window, getComputedStyle, CortexPile, CortexIcons -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo] = require('./env').args;
const read = (f) => fs.readFileSync(path.join(repo, 'public', f), 'utf8');

assert.ok(!/tout envoyer"|Tout envoyer</.test(read('pile.js')), 'aucun bouton « Tout envoyer »');

(async () => {
  let chrome;
  try { chrome = await require('./browser').chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('pile : OK (navigateur sauté)'); process.exit(0);
  }
  const errors = [];
  try {
    for (const theme of ['dark', 'light']) {
      for (const reducedMotion of ['no-preference', 'reduce']) {
        const page = await chrome.newPage({ viewport: { width: 640, height: 480 }, reducedMotion });
        page.on('pageerror', (e) => errors.push(e.message));
        await page.setContent(`<!doctype html><html lang="fr" data-theme="${theme}"><body style="background:var(--st-app);padding:30px"><button id="out">Ailleurs</button><div id="p"></div></body></html>`);
        for (const f of ['css/tokens.css', 'css/base.css', 'css/components.css']) await page.addStyleTag({ content: read(f) });
        for (const f of ['icons.js', 'pile.js']) await page.addScriptTag({ content: read(f) });
        await page.evaluate(() => {
          const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
          window.log = []; window.seen = [];
          window.item = (id, more = {}) => ({ id, name: 'Achat ' + id, ...more });
          window.pile = CortexPile.mount(document.querySelector('#p'), {
            items: [1, 2, 3, 4].map((i) => window.item(i)), hint: 'Rien ne part sans ton clic',
            card: (x) => `<div class="c-row"><b class="c-grow">${esc(x.name)}</b><span class="c-amount">12,50 €</span></div><input class="c-in" aria-label="Note"><div class="c-row"><button type="button" class="c-b text" data-skip>Ignorer</button><span class="c-grow"></span><button type="button" class="c-b main" data-main>Ajouter à Mes Dépenses</button></div>`,
            main: async (x) => { window.log.push('main ' + x.id); await new Promise((r) => setTimeout(r, 60)); if (window.deny) throw new Error(window.deny); if (window.stay) return false; return x.name + ' : ajoutée'; },
            skip: async (x) => { window.log.push('skip ' + x.id); return { said: x.name + ' : ignorée', undo: async () => { window.log.push('undo ' + x.id); await window.late; } }; },
            empty: `<div class="c-void">${CortexIcons.icon('check')}<b>Tout est rangé</b></div>`,
            went: () => window.now, onShow: (x) => window.seen.push(x && x.id),
          });
        });
        const pos = () => page.textContent('[data-n]');
        const card = () => page.textContent('.c-card b');
        const said = () => page.textContent('[data-said]');
        const log = () => page.evaluate(() => window.log.splice(0));
        const until = (name) => page.waitForFunction((n) => document.querySelector('.c-card b')?.textContent === n && !document.querySelector('.c-card[aria-busy]'), name);
        const settled = () => page.waitForFunction(() => !document.querySelector('.c-new')); // la carte prend les gestes
        const focused = () => page.evaluate(() => { const a = document.activeElement; return a.matches('.c-card') ? 'carte' : a.matches('[data-main]') ? 'bouton' : a.id || a.tagName; });
        assert.deepStrictEqual([await pos(), await card(), await said()], ['1 sur 4', 'Achat 1', 'Rien ne part sans ton clic']);
        if (process.env.CORTEX_SHOTS && reducedMotion === 'reduce') await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `pile-${theme}.png`) });
        assert.strictEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY', 'la pile ne prend pas le focus toute seule');
        // ← → outside a field
        await page.focus('.c-card');
        await page.keyboard.press('ArrowLeft'); assert.strictEqual(await pos(), '1 sur 4');
        await page.keyboard.press('ArrowRight');
        assert.deepStrictEqual([await pos(), await card(), await focused()], ['2 sur 4', 'Achat 2', 'carte']);
        await page.focus('.c-card input'); await page.keyboard.press('ArrowLeft'); await page.keyboard.type('i');
        assert.deepStrictEqual([await pos(), await log()], ['2 sur 4', []], 'dans un champ, les touches écrivent');
        // a list read again: what is typed stays; the card stays on screen even if its place changes
        await page.evaluate(() => window.pile.set([window.item(9), window.item(1), window.item(2, { budget: 3 }), window.item(3), window.item(4)]));
        assert.deepStrictEqual([await pos(), await card(), await page.inputValue('.c-card input')], ['3 sur 5', 'Achat 2', 'i']);
        await page.evaluate(() => { window.pile.set([1, 2, 3, 4].map((i) => window.item(i))); window.pile.go(1); });
        // two clicks, Entrée held then pressed twice: one card
        await settled();
        await page.focus('[data-main]');
        await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter');
        await page.keyboard.press('Enter');
        await until('Achat 2');
        assert.deepStrictEqual([await log(), await pos(), await said(), await focused()], [['main 1'], '1 sur 3', 'Achat 1 : ajoutée', 'carte']);
        await page.keyboard.press('Enter');
        assert.deepStrictEqual(await log(), [], 'le focus est sur la carte, pas sur son bouton');
        // un second appui au même endroit, juste après l'arrivée de la carte : rien ne part, au doigt, au clavier ou par un script
        const spot = await page.locator('[data-main]').boundingBox();
        const [x, y] = [spot.x + spot.width / 2, spot.y + spot.height / 2];
        await page.evaluate(() => { window.pile.go(3); });
        await page.mouse.click(x, y);
        await page.focus('[data-main]');
        await page.keyboard.press('Enter');
        await page.evaluate(() => { document.querySelector('[data-main]').click(); document.querySelector('[data-skip]').click(); });
        await page.focus('.c-card'); await page.keyboard.press('i');
        assert.deepStrictEqual([await log(), await card()], [[], 'Achat 3'], 'une carte qui vient d\'arriver ne part pas');
        assert.strictEqual(await page.locator('[data-main]').isEnabled(), true, 'le bouton n\'est pas dit éteint');
        await page.fill('.c-card input', 'vite'); // écrire n'attend pas
        // « Annuler l'envoi » d'un mail non plus
        assert.deepStrictEqual(await page.evaluate(() => {
          const b = Object.assign(document.createElement('button'), { onclick: () => { b.done = true; } });
          b.dataset.pv = 'hold';
          document.querySelector('.c-new').append(b);
          b.click();
          const out = [b.done, getComputedStyle(b).pointerEvents];
          b.remove();
          return out;
        }), [true, 'auto']);
        await page.waitForTimeout(750);
        await page.evaluate(() => { window.pile.go(2); });
        await settled();
        // the server's list, read just before, still has the card that left
        await page.evaluate(() => window.pile.set([1, 2, 3, 4].map((i) => window.item(i))));
        assert.strictEqual(await pos(), '1 sur 3');
        // a failure stays on the card, and says why
        await page.evaluate(() => { window.deny = 'Mes Dépenses ne répond <b>pas</b>.'; });
        await page.fill('.c-card input', 'ma note');
        await page.click('[data-main]');
        await page.waitForSelector('[data-pile-say] .c-say');
        assert.deepStrictEqual([await page.textContent('[data-pile-say]'), await card(), await page.inputValue('.c-card input'), await page.isEnabled('[data-main]')], ['Mes Dépenses ne répond <b>pas</b>.', 'Achat 2', 'ma note', true]);
        await page.evaluate(() => { window.deny = ''; window.stay = true; });
        await page.click('[data-main]');
        await page.waitForFunction(() => !document.querySelector('[aria-busy]'));
        assert.deepStrictEqual([await card(), await log()], ['Achat 2', ['main 2', 'main 2']]);
        await page.evaluate(() => { window.stay = false; });
        // la réponse perdue : la raison reste quand la liste est relue, puis la carte dit ce qu'elle est devenue, sans montrer la suivante
        await page.evaluate(() => { window.deny = 'Peut-être partie.'; window.now = null; });
        await page.click('[data-main]');
        await page.waitForSelector('[data-pile-say] .c-say');
        await page.evaluate(() => window.pile.set([1, 2, 3, 4].map((i) => window.item(i, { retry: i === 2 }))));
        assert.deepStrictEqual([await card(), await page.textContent('[data-pile-say]')], ['Achat 2', 'Peut-être partie.'], 'relue : la raison reste');
        await page.evaluate(() => { window.pile.set([3, 4].map((i) => window.item(i))); });
        assert.deepStrictEqual([await card(), await page.textContent('[data-pile-say]')], ['Achat 2', 'Peut-être partie.'], 'on ne sait pas : elle reste');
        await page.evaluate(() => { window.now = 'Achat 2 : ajoutée'; window.pile.set([3, 4].map((i) => window.item(i))); });
        assert.deepStrictEqual([await card(), await said(), await page.locator('[data-main]').count()], ['Achat 2 : ajoutée', 'Achat 2 : ajoutée', 0]);
        await page.evaluate(() => window.pile.set([3, 4].map((i) => window.item(i))));
        assert.strictEqual(await card(), 'Achat 2 : ajoutée', 'relue encore : toujours pas la suivante');
        await page.click('[data-pile-on]');
        assert.deepStrictEqual([await card(), await pos(), await log()], ['Achat 3', '1 sur 2', ['main 2']]);
        // elle peut dire comment l'annuler : la carte revient
        await page.evaluate(() => { window.deny = 'Peut-être partie.'; window.now = null; });
        await page.click('[data-main]');
        await page.waitForSelector('[data-pile-say] .c-say');
        await page.evaluate(() => { window.now = { said: 'Achat 3 : ajoutée', undo: async () => { window.log.push('undo 3'); } }; window.pile.set([window.item(4)]); });
        assert.deepStrictEqual([await card(), await said(), await page.isVisible('[data-undo]')], ['Achat 3 : ajoutée', 'Achat 3 : ajoutée', true]);
        await page.click('[data-undo]');
        await until('Achat 3');
        assert.deepStrictEqual([await log(), await page.isVisible('[data-undo]')], [['main 3', 'undo 3'], false]);
        await page.evaluate(() => { window.now = null; window.deny = 'Peut-être partie.'; window.pile.set([3, 4].map((i) => window.item(i))); });
        // relue pendant l'envoi : la réponse seule s'est perdue, elle est partie
        await page.click('[data-main]');
        await page.evaluate(() => { window.now = 'Achat 3 : ajoutée'; window.pile.set([window.item(4)]); });
        await until('Achat 4');
        assert.deepStrictEqual([await said(), await log()], ['Achat 3 : ajoutée', ['main 3']]);
        await page.evaluate(() => { window.deny = ''; window.pile.set([]); window.pile.set([2, 3, 4].map((i) => window.item(i))); window.pile.go(2); });
        // I ignores, « Annuler » puts it back in its place
        await page.focus('.c-card'); await page.keyboard.press('ArrowRight'); await settled(); await page.keyboard.press('i');
        await until('Achat 4');
        assert.deepStrictEqual([await log(), await said(), await pos()], [['skip 3'], 'Achat 3 : ignorée', '2 sur 2']);
        await page.click('[data-undo]');
        await until('Achat 3');
        assert.deepStrictEqual([await log(), await pos(), await page.isVisible('[data-undo]')], [['undo 3'], '2 sur 3', false]);
        // rendue par « Annuler » : un redessin avec la liste d'avant, puis une relecture partie avant elle, ne l'enlèvent pas
        await page.evaluate(() => { window.pile.set([window.item(2), window.item(3), window.item(4)]); window.pile.set([window.item(2), window.item(4)]); });
        assert.deepStrictEqual([await card(), await pos()], ['Achat 3', '2 sur 3']);
        await page.evaluate(() => window.pile.set([window.item(2), window.item(3), window.item(4)]));
        assert.deepStrictEqual([await card(), await pos()], ['Achat 3', '2 sur 3'], 'relue avec elle : une seule fois');
        // « Annuler » lent, une autre carte demandée entre-temps : c'est elle qui vient, et la carte rendue reste à sa place
        await settled(); await page.focus('.c-card'); await page.keyboard.press('i');
        await until('Achat 4');
        await page.evaluate(() => { window.late = new Promise((r) => { window.free = r; }); });
        await page.click('[data-undo]');
        await page.evaluate(() => { window.pile.go(2); window.free(); window.late = null; });
        await page.waitForFunction(() => document.querySelector('[data-n]').textContent.endsWith('sur 3'));
        assert.deepStrictEqual([await log(), await card(), await pos()], [['skip 3', 'undo 3'], 'Achat 2', '1 sur 3']);
        await page.evaluate(() => { window.pile.go(3); });
        // « Ajouter » d'une ligne, la liste relue sans elle pendant que sa carte s'en va : elle est partie, press le dit
        assert.strictEqual(await page.evaluate(async () => {
          const p = window.pile.press(4);
          while (!document.querySelector('.c-go-ok') && window.pile.busy()) await new Promise((r) => setTimeout(r, 5));
          window.pile.set([2, 3].map((i) => window.item(i)));
          return p;
        }), true, 'partie');
        assert.deepStrictEqual(await log(), ['main 4']);
        await page.evaluate(() => { window.pile.set([]); window.pile.set([2, 3, 4].map((i) => window.item(i))); window.pile.go(3); });
        // the last ones: the empty state, the focus not lost
        for (const [n, next] of [[3, 'Achat 4'], [4, 'Achat 2']]) { await settled(); await page.click('[data-main]'); await until(next); assert.deepStrictEqual(await log(), ['main ' + n]); }
        await settled(); await page.focus('[data-main]'); await page.keyboard.press('Enter');
        await page.waitForSelector('.c-void');
        assert.deepStrictEqual([await page.isVisible('.c-pile'), await said(), await page.evaluate(() => document.activeElement.className), await page.evaluate(() => window.seen.at(-1))], [false, 'Achat 2 : ajoutée', 'c-pile-none', null]);
        // new ones arrive while the user is elsewhere: shown, the focus left where it is
        await page.focus('#out');
        await page.evaluate(() => window.pile.set([window.item(7)]));
        assert.deepStrictEqual([await card(), await pos(), await focused()], ['Achat 7', '1 sur 1', 'out']);
        assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector('.c-card')).backgroundColor !== getComputedStyle(document.body).backgroundColor));
        await log();
        // another button that makes the card leave (acts), and a card chosen in the list while it leaves: not lost
        await page.evaluate(() => {
          document.querySelector('#p').innerHTML = '';
          const box = document.querySelector('#p').appendChild(document.createElement('div'));
          window.pile = CortexPile.mount(box, { items: [1, 2, 3, 4].map((i) => window.item(i)), card: (x) => `<b>${x.name}</b><button type="button" data-pile-act="same" data-id="z">La même</button>`, main: null,
            acts: { same: async (x, { el, button }) => { window.log.push(`same ${x.id} ${button.dataset.id} ${el.className.includes('c-card')}`); return 'déjà là'; } } });
        });
        await page.click('[data-pile-act]');
        await page.evaluate(() => window.pile.go(4));
        await until('Achat 4');
        assert.deepStrictEqual([await log(), await said(), await pos()], [['same 1 z true'], 'déjà là', '3 sur 3']);
        await page.close();
      }
    }
    assert.deepStrictEqual(errors, []);
  } finally { await chrome.close(); }
  console.log('pile : OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
