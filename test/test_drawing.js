// Les schémas (.excalidraw, Excalidraw) : le format lu et écrit (aller-retour sans perte, rien d'un PC dans le
// fichier), le texte des schémas dans le cerveau (recherche, lecture), les routes (lecture, écriture avec versions,
// conflit, 403 à l'assistant, trop lourd, nouveau schéma au nom sûr), puis, dans Chromium : un schéma ouvert,
// un rectangle dessiné au clavier (R) et à la souris puis enregistré dans le fichier, « Nouveau schéma » par Ctrl+P,
// et l'image de ![[Cellule]] dans une note (SVG nettoyé). Aucune requête hors du serveur d'essai, aucune erreur de
// la page. Playwright n'est pas une dépendance : sans lui, la partie navigateur est sautée (sauf CORTEX_TEST_BROWSER=1).
/* global openNote, openSwitcher, state, drawState -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const drawing = require(path.join(repo, 'lib', 'drawing'));

const w = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const BASE = { angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 7, version: 3, versionNonce: 11, isDeleted: false, boundElements: null, updated: 1700000000000, link: null, locked: false };
const rect = (id, x, y) => ({ ...BASE, id, type: 'rectangle', x, y, width: 200, height: 100, backgroundColor: '#a5d8ff' });
const text = (id, x, y, t) => ({ ...BASE, id, type: 'text', x, y, width: 150, height: 25, text: t, originalText: t, fontSize: 20, fontFamily: 5, textAlign: 'left', verticalAlign: 'top', containerId: null, autoResize: true, lineHeight: 1.25 });
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// ---------- the format ----------
{
  // what excalidraw.com writes, with the state of a PC: all of it goes but the drawing itself
  const fromWeb = {
    type: 'excalidraw', version: 2, source: 'http://127.0.0.1:4747',
    elements: [rect('r1', 0, 0), text('t1', 20, 130, 'Noyau'), text('t2', 20, 30, 'Mitochondrie'), { ...rect('gone', 5, 5), isDeleted: true }, { ...BASE, id: 'im', type: 'image', x: 300, y: 0, width: 10, height: 10, fileId: 'f1', status: 'saved', scale: [1, 1] }],
    appState: { viewBackgroundColor: '#fdf6e3', gridSize: 20, gridStep: 5, gridModeEnabled: true, collaborators: [{ username: 'Hugo' }], scrollX: 812, scrollY: -40, zoom: { value: 1.7 }, selectedElementIds: { r1: true }, name: 'C:\\Users\\hugo\\Desktop\\x', currentItemFontFamily: 5, theme: 'dark' },
    files: { f1: { id: 'f1', mimeType: 'image/png', dataURL: PNG, created: 1700000000001, lastRetrieved: 1700000009999 }, unused: { id: 'unused', mimeType: 'image/png', dataURL: PNG, created: 1 } },
  };
  const out = JSON.parse(drawing.serialize(fromWeb));
  assert.deepStrictEqual(Object.keys(out), ['type', 'version', 'source', 'elements', 'appState', 'files']);
  assert.strictEqual(out.type, 'excalidraw');
  assert.strictEqual(out.version, 2);
  assert.strictEqual(out.source, 'cortex', 'no address of this PC');
  assert.deepStrictEqual(out.appState, { viewBackgroundColor: '#fdf6e3', gridSize: 20, gridStep: 5, gridModeEnabled: true }, 'background and grid only');
  assert.deepStrictEqual(out.elements, fromWeb.elements.filter((e) => !e.isDeleted), 'the elements, as they were (a deleted one goes)');
  assert.deepStrictEqual(Object.keys(out.files), ['f1'], 'only the pictures still used');
  assert.deepStrictEqual(out.files.f1, { mimeType: 'image/png', id: 'f1', dataURL: PNG, created: 1700000000001 });
  // round trip: what Cortex wrote, read and written again, is the same text
  assert.strictEqual(drawing.serialize(drawing.parse(drawing.serialize(fromWeb))), drawing.serialize(fromWeb));
  // a picture that is an address, or not a picture, never stays
  const odd = { elements: [{ ...BASE, id: 'a', type: 'image', fileId: 'web', x: 0, y: 0 }, { ...BASE, id: 'b', type: 'image', fileId: 'html', x: 0, y: 0 }, { ...BASE, id: 'c', type: 'image', fileId: 'liar', x: 0, y: 0 }],
    files: { web: { id: 'web', mimeType: 'image/png', dataURL: 'https://pirate.example/x.png' }, html: { id: 'html', mimeType: 'text/html', dataURL: 'data:text/html;base64,PGI+' }, liar: { id: 'liar', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA"><script>' } } };
  assert.deepStrictEqual(drawing.clean(odd).files, {});
  // not a drawing
  assert.throws(() => drawing.parse('{"type":"excalidrawlib","libraryItems":[]}'), /pas un schéma/);
  assert.throws(() => drawing.parse('pas du json'), /JSON abîmé/);
  assert.throws(() => drawing.clean({ type: 'excalidraw' }), /invalide/);
  // too heavy: 10 MB at most, pictures included
  const big = { elements: [{ ...BASE, id: 'i', type: 'image', fileId: 'f', x: 0, y: 0 }], files: { f: { id: 'f', mimeType: 'image/png', dataURL: 'data:image/png;base64,' + 'A'.repeat(11 * 1024 * 1024) } } };
  assert.throws(() => drawing.serialize(big), (e) => e.tooBig && /10 Mo/.test(e.message));
  // the text of a drawing: its texts, top to bottom, frame names and links
  assert.strictEqual(drawing.textOf(fromWeb), 'Mitochondrie\nNoyau');
  assert.strictEqual(drawing.textOf({ elements: [{ ...BASE, id: 'f', type: 'frame', name: 'Cellule animale', x: 0, y: 0 }, { ...rect('l', 0, 50), link: 'https://fr.wikipedia.org/wiki/Cellule' }] }), 'Cellule animale\nhttps://fr.wikipedia.org/wiki/Cellule');
}

// ---------- the folder of notes ----------
const vaultDir = path.join(scratch, 'draw-vault');
const scene = { type: 'excalidraw', version: 2, source: 'https://excalidraw.com', elements: [rect('r1', 0, 0), text('t1', 20, 30, 'Mitochondrie')], appState: { viewBackgroundColor: '#ffffff' }, files: {} };
w(path.join(vaultDir, 'SVT', 'Cellule.excalidraw'), JSON.stringify(scene));
// made elsewhere, by hand: a picture by address and a web embed, never loaded by the page
w(path.join(vaultDir, 'SVT', 'Piège.excalidraw'), JSON.stringify({
  type: 'excalidraw', version: 2, elements: [text('t', 0, 0, 'Piège'), { ...BASE, id: 'im', type: 'image', x: 0, y: 60, width: 50, height: 50, fileId: 'w', status: 'saved', scale: [1, 1] }, { ...BASE, id: 'em', type: 'embeddable', x: 100, y: 0, width: 300, height: 200, link: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }],
  files: { w: { id: 'w', mimeType: 'image/png', dataURL: 'https://pirate.example/x.png', created: 1 } },
}));
w(path.join(vaultDir, 'Cours.md'), '# Cours\n\nLe schéma :\n\n![[Cellule]]\n\nFin.\n');

const must = process.env.CORTEX_TEST_BROWSER === '1';
let step = 'démarrage';
const until = async (fn, what, ms = 10000) => {
  const end = Date.now() + ms;
  for (;;) {
    let v;
    try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() > end) throw new Error(`${what} : rien après ${ms} ms`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

(async () => {
  const { startServer } = require(repo + '/server');
  const srv = await startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const origin = `http://127.0.0.1:${srv.port}`;
  const call = async (method, p, body, headers = {}) => {
    const r = await fetch(origin + p, { method, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  const file = (rel) => path.join(vaultDir, ...rel.split('/'));
  let browserNote = '';
  try {
    // ---------- the brain knows the drawings ----------
    step = 'cerveau';
    const id = 'SVT/Cellule.excalidraw';
    const note = await until(async () => { const r = await call('GET', '/api/note?id=' + encodeURIComponent(id)); return r.status === 200 && r.data.textStatus === 'ok' && r.data; }, 'texte du schéma');
    assert.strictEqual(note.kind, 'doc');
    assert.strictEqual(note.docType, 'excalidraw');
    assert.strictEqual(note.typeLabel, 'Schéma');
    assert.match(note.content, /Mitochondrie/);
    const list = (await call('GET', '/api/notes')).data.notes.map((n) => n.id);
    assert.ok(list.includes(id), 'listed in the tree');
    const hits = (await call('GET', '/api/search?q=' + encodeURIComponent('mitochondrie'))).data;
    assert.ok((hits.results || hits).some((h) => h.id === id), 'found by its text');
    // ![[Cellule]]: the drawing, by its name without the extension
    // (the phone opens ![[Cellule]] by that name: its text, the PC shows its picture)
    assert.strictEqual((await call('GET', '/api/note?id=Cellule')).data.id, id, '![[Cellule]] leads to the drawing');
    const onPhone = (await call('GET', '/api/note?id=Cellule&text=1')).data;
    assert.match(onPhone.content, /Mitochondrie/);

    // ---------- reading ----------
    step = 'lecture';
    const got = await call('GET', '/api/drawing?id=' + encodeURIComponent(id));
    assert.strictEqual(got.status, 200);
    assert.deepStrictEqual(got.data.scene.elements, scene.elements);
    assert.ok(got.data.mtime > 0);
    const trap = await call('GET', '/api/drawing?id=' + encodeURIComponent('SVT/Piège.excalidraw'));
    assert.deepStrictEqual(trap.data.scene.files, {}, 'a picture by address never reaches the page');
    assert.strictEqual((await call('GET', '/api/drawing?id=Cours')).status, 404, 'a note is not a drawing');

    // ---------- writing ----------
    step = 'écriture';
    const next = { ...got.data.scene, elements: [...got.data.scene.elements, rect('r2', 300, 0)], appState: { ...got.data.scene.appState, collaborators: [{ username: 'x' }], scrollX: 99, zoom: { value: 2 } } };
    // the assistant: refused, nothing written
    const before = fs.readFileSync(file(id), 'utf8');
    const chat = await call('PUT', '/api/drawing', { id, scene: next, baseMtime: got.data.mtime }, { 'X-Cortex-Chat': 'c1' });
    assert.strictEqual(chat.status, 403);
    assert.strictEqual(fs.readFileSync(file(id), 'utf8'), before);
    assert.strictEqual((await call('POST', '/api/drawing/new', { name: 'Par le modèle' }, { 'X-Cortex-Chat': 'c1' })).status, 403);
    assert.ok(!fs.existsSync(file('Par le modèle.excalidraw')));
    // the user
    const put = await call('PUT', '/api/drawing', { id, scene: next, baseMtime: got.data.mtime });
    assert.strictEqual(put.status, 200, JSON.stringify(put.data));
    const written = JSON.parse(fs.readFileSync(file(id), 'utf8'));
    assert.strictEqual(written.elements.length, 3);
    assert.strictEqual(written.source, 'cortex');
    assert.deepStrictEqual(written.appState, { viewBackgroundColor: '#ffffff' }, 'no state of this PC in the file');
    assert.ok(!/127\.0\.0\.1|localhost|collaborators|scrollX|zoom/.test(fs.readFileSync(file(id), 'utf8')));
    // its versions: the state before, then this one
    const hist = (await call('GET', '/api/history?id=' + encodeURIComponent(id))).data;
    assert.ok(hist.versions.length >= 2, 'versions kept: ' + hist.versions.length);
    assert.ok(hist.versions.every((v) => v.ext === 'excalidraw'));
    // over an older state: a conflict, nothing written
    const stale = await call('PUT', '/api/drawing', { id, scene: got.data.scene, baseMtime: got.data.mtime });
    assert.strictEqual(stale.status, 409);
    assert.ok(stale.data.conflict);
    assert.strictEqual(JSON.parse(fs.readFileSync(file(id), 'utf8')).elements.length, 3);
    // too heavy: 413, nothing written
    const heavy = { elements: [{ ...BASE, id: 'i', type: 'image', fileId: 'f', x: 0, y: 0 }], files: { f: { id: 'f', mimeType: 'image/png', dataURL: 'data:image/png;base64,' + 'A'.repeat(11 * 1024 * 1024) } } };
    assert.strictEqual((await call('PUT', '/api/drawing', { id, scene: heavy, baseMtime: put.data.mtime })).status, 413);
    assert.strictEqual((await call('PUT', '/api/drawing', { id, scene: heavy, pad: 'x'.repeat(3 * 1024 * 1024) })).status, 413);
    assert.strictEqual(JSON.parse(fs.readFileSync(file(id), 'utf8')).elements.length, 3);
    // not a drawing
    assert.strictEqual((await call('PUT', '/api/drawing', { id, scene: { type: 'autre', elements: [] } })).status, 400);
    assert.strictEqual((await call('PUT', '/api/drawing', { id: 'Cours', scene: next })).status, 404);
    // restored from the versions
    const oldest = hist.versions[hist.versions.length - 1];
    const restored = await call('POST', '/api/history/restore', { id, ts: oldest.ts });
    assert.strictEqual(restored.status, 200, JSON.stringify(restored.data));
    assert.strictEqual(JSON.parse(fs.readFileSync(file(id), 'utf8')).elements.length, 2);

    // ---------- a new drawing ----------
    step = 'nouveau schéma';
    const made = await call('POST', '/api/drawing/new', { folder: 'SVT', name: 'Carte mentale' });
    assert.strictEqual(made.status, 200);
    assert.strictEqual(made.data.id, 'SVT/Carte mentale.excalidraw');
    const empty = JSON.parse(fs.readFileSync(file(made.data.id), 'utf8'));
    assert.deepStrictEqual(empty.elements, []);
    assert.strictEqual(empty.type, 'excalidraw');
    assert.strictEqual((await call('POST', '/api/drawing/new', { folder: 'SVT', name: 'Carte mentale' })).data.id, 'SVT/Carte mentale (2).excalidraw', 'never over a drawing');
    assert.strictEqual((await call('POST', '/api/drawing/new', { name: 'CON' })).data.id, '_CON.excalidraw', 'a name valid on Windows');
    assert.strictEqual((await call('POST', '/api/drawing/new', { name: 'a:b?*.excalidraw' })).data.id, 'a_b__.excalidraw');
    assert.strictEqual((await call('POST', '/api/drawing/new', { folder: '../dehors', name: 'x' })).status, 400);
    assert.strictEqual((await call('POST', '/api/drawing/new', { folder: '_brain', name: 'x' })).status, 400);
    assert.ok(!fs.existsSync(path.join(scratch, 'dehors')));

    // ---------- in Chromium ----------
    let pw;
    try { pw = require('playwright'); } catch { pw = null; }
    let chrome = null;
    if (pw) { try { chrome = await pw.chromium.launch(); } catch (e) { browserNote = e.message.split('\n')[0]; } } else browserNote = 'Playwright absent';
    if (!chrome) {
      if (must) throw new Error('navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + browserNote);
    } else {
      const errors = [];
      const away = [];
      try {
        const ctx = await chrome.newContext({ viewport: { width: 1300, height: 850 } });
        await env.browserTrust(ctx, srv);
        await ctx.addInitScript(() => { try { localStorage.setItem('cortex.graph3d', 'false'); } catch { /* */ } });
        await ctx.route('**/*', (r) => {
          const u = new URL(r.request().url());
          if (u.origin === origin || u.protocol === 'data:' || u.protocol === 'blob:') return r.continue();
          away.push(`${step} : ${r.request().method()} ${r.request().url()}`);
          return r.abort();
        });
        const page = await ctx.newPage();
        page.setDefaultTimeout(15000);
        page.on('pageerror', (e) => errors.push(`${step} : pageerror : ${e.message}`));
        page.on('console', (m) => { if (m.type() === 'error') errors.push(`${step} : console : ${m.text()}`); });
        page.on('dialog', (d) => { errors.push(`${step} : boîte ${d.type()} inattendue : ${d.message()}`); d.dismiss(); });
        await page.goto(origin + '/', { waitUntil: 'load' });
        await page.waitForFunction(() => typeof openNote === 'function' && state.notes.length > 0);

        // open a drawing: the editor in its tab, the fonts of Cortex
        step = 'ouvrir un schéma';
        await page.evaluate((i) => openNote(i), id);
        await page.waitForSelector('#drawHost .excalidraw canvas');
        await page.waitForFunction(() => drawState.handle && !drawState.loading);
        await page.waitForTimeout(500);
        // a rectangle: R, then a drag on the canvas
        step = 'dessiner un rectangle';
        const n0 = JSON.parse(fs.readFileSync(file(id), 'utf8')).elements.length;
        const box = await page.locator('#drawHost').boundingBox();
        await page.mouse.click(box.x + box.width - 150, box.y + box.height - 120);
        await page.keyboard.press('r');
        await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2 + 60);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 250, box.y + box.height / 2 + 200, { steps: 10 });
        await page.mouse.up();
        await until(() => JSON.parse(fs.readFileSync(file(id), 'utf8')).elements.length === n0 + 1, 'rectangle enregistré');
        const saved = JSON.parse(fs.readFileSync(file(id), 'utf8'));
        assert.strictEqual(saved.elements.filter((e) => e.type === 'rectangle').length, 2);
        assert.strictEqual(saved.source, 'cortex');
        assert.ok(Object.keys(saved.appState).every((k) => ['viewBackgroundColor', 'gridSize', 'gridStep', 'gridModeEnabled'].includes(k)), Object.keys(saved.appState).join());
        assert.ok(!/127\.0\.0\.1|collaborators|scrollX/.test(fs.readFileSync(file(id), 'utf8')));
        // Ctrl+S: written now, no download offered
        await page.keyboard.press('Control+s');
        await page.waitForTimeout(300);

        // a drawing made elsewhere: its picture by address and its web embed load nothing
        // (and opened without a stroke, it is not written: what came from elsewhere stays as it was)
        step = 'schéma piégé';
        const trapBefore = fs.readFileSync(file('SVT/Piège.excalidraw'), 'utf8');
        await page.evaluate(() => openNote('SVT/Piège.excalidraw'));
        await page.waitForFunction(() => drawState.id === 'SVT/Piège.excalidraw' && drawState.handle);
        await page.waitForTimeout(2500);
        assert.strictEqual(fs.readFileSync(file('SVT/Piège.excalidraw'), 'utf8'), trapBefore, 'opened, not written');
        assert.strictEqual(await page.evaluate(() => drawState.dirty), false);

        // « Nouveau schéma » from Ctrl+P: a name, the drawing opens in its tab
        step = 'nouveau schéma (Ctrl+P)';
        await page.keyboard.press('Escape');
        await page.evaluate(() => openSwitcher());
        await page.fill('#switcherInput', 'nouveau schéma');
        await page.waitForSelector('#switcherList .sw-item.cmd');
        await page.keyboard.press('Enter');
        await page.waitForSelector('#askModal:not(.hidden)');
        await page.fill('#askInput', 'Photosynthèse');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => drawState.id && drawState.id.endsWith('Photosynthèse.excalidraw') && drawState.handle);
        const madeId = await page.evaluate(() => drawState.id);
        assert.ok(fs.existsSync(file(madeId)), madeId);

        // ![[Cellule]] in a note: its picture, cleaned SVG; a click opens the drawing
        step = 'image dans une note';
        await page.evaluate(() => openNote('Cours'));
        await page.waitForSelector('#preview .draw-embed svg');
        const svg = await page.$eval('#preview .draw-embed svg', (s) => s.outerHTML);
        assert.match(svg, /Mitochondrie/);
        assert.ok(!/<style|<script|<foreignObject|\shref="https?:|on\w+=/i.test(svg), 'cleaned SVG');
        const cellBefore = fs.readFileSync(file(id), 'utf8');
        await page.click('#preview .draw-embed');
        await page.waitForFunction((i) => state.current?.id === i && drawState.handle, id);
        await page.waitForTimeout(2000); // its texts measured once the fonts are there: still not an edit
        assert.strictEqual(fs.readFileSync(file(id), 'utf8'), cellBefore, 'opened, not written');
        // its versions: a picture of the one chosen
        step = 'historique';
        await page.click('#btnNoteMore');
        await page.click('#frameMenu [role=menuitem]:has-text("Historique")');
        await page.waitForSelector('#histPreview .draw-version svg');
        await page.keyboard.press('Escape');

        // leaving: the editor goes, nothing left behind
        step = 'quitter';
        await page.evaluate(() => openNote('Cours'));
        await page.waitForFunction(() => !drawState.id);
        assert.ok(await page.$eval('#drawHost', (e) => e.classList.contains('hidden')));
        await ctx.close();
      } finally { await chrome.close(); }
      assert.deepStrictEqual(away, [], 'requêtes hors du serveur d\'essai');
      assert.deepStrictEqual(errors, [], 'erreurs de la page');
    }
  } catch (e) {
    console.error(`ÉCHEC (${step}) :`, e.stack || e.message);
    process.exitCode = 1;
  } finally { srv.close?.(); }
  if (!process.exitCode) console.log(`drawing OK${browserNote ? ` (navigateur sauté : ${browserNote})` : ''}`);
  process.exit(process.exitCode || 0);
})();
