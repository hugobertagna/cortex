// « Retirer plusieurs » (lib/profile-sort.js, public/profile-many.js) : les lignes du profil en double, ligne retirée et
// ligne gardée côte à côte, tout coché sauf ce qui changerait un fait, un seul clic, un bilan qui s'annule. Rien ne part
// sans ce clic, jamais les deux lignes d'une paire, jamais une ligne changée depuis ; l'assistant n'y a pas droit.
// PC et iPhone 13, clair et sombre, session finie. Profil inventé ; écrans sautés sans Playwright. CORTEX_SHOTS : captures.
/* global document, getComputedStyle, innerWidth, goScreen -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'many-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_LEARN_START_MS = '3600000';
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');
const { ProfileSorter } = require(repo + '/lib/profile-sort');
const PW = 'mot de passe du serveur';

const VIE = `# Vie

## À retenir
- Je répare des radios
- Je répare de vieilles radios à lampes
- Mon forfait coûte 12 €
- Mon forfait coûte 15 € chez Zed
- J'ai un vélo
- J'ai un vélo gris
- J'ai un vélo gris et un casque
- Je fabrique des étagères solides pour la cave
- Au garage, je fabrique du mobilier <b>simple</b>
`;
const PAIRS = [['Je répare des radios', 'Je répare de vieilles radios à lampes'], ['Mon forfait coûte 12 €', 'Mon forfait coûte 15 € chez Zed'],
  ["J'ai un vélo", "J'ai un vélo gris"], ["J'ai un vélo gris", "J'ai un vélo gris et un casque"],
  ['Je fabrique des étagères solides pour la cave', 'Au garage, je fabrique du mobilier <b>simple</b>']];
const dup = (p, fact, keeps) => p.suggest({ section: 'Doublon', fact, fiche: 'Vie', replaces: fact, remove: true, keeps, reason: `en double avec « ${keeps} »`, origin: 'tri' });
const without = (...lines) => lines.reduce((t, l) => t.replace(`- ${l}\n`, ''), VIE);
let n = 0;
function world(notes = { Vie: VIE }, pairs = PAIRS) {
  const root = path.join(base, 'v' + ++n);
  fs.mkdirSync(path.join(root, 'Moi'), { recursive: true });
  for (const [k, t] of Object.entries(notes)) fs.writeFileSync(path.join(root, 'Moi', k + '.md'), t);
  const p = new Profile(new Vault(root).scan());
  const dir = path.join(base, 's' + n);
  const S = new ProfileSorter(p.vault, p, { dir, complete: async () => { throw new Error('jamais Claude ici'); } });
  for (const [a, b] of pairs) dup(p, a, b);
  const file = path.join(root, 'Moi', 'Vie.md');
  return { S, p, dir, file, read: () => fs.readFileSync(file, 'utf8') };
}
const pick = (rows, ...gone) => gone.map((g) => { const r = rows.find((x) => x.gone === g); return { id: r.id, gone: r.gone, kept: r.kept }; });

async function core() {
  let w = world();
  const { rows, aside, runs } = w.S.removals();
  assert.deepStrictEqual(rows.map((r) => [r.gone, r.kept]), PAIRS);
  assert.deepStrictEqual([aside, runs], [0, []]);
  const by = (g) => rows.find((r) => r.gone === g);
  assert.match(by('Mon forfait coûte 12 €').look, /« 12 » n'est pas dans l'autre/);
  assert.strictEqual(by('Je répare des radios').look, null);
  assert.deepStrictEqual(by('Je fabrique des étagères solides pour la cave').lost, ['étagères', 'solides', 'cave'], 'ce que l\'autre ne dit pas');
  assert.strictEqual(by("J'ai un vélo").k, by("J'ai un vélo gris").g, 'une ligne qui reste pour une autre se reconnaît');
  assert.strictEqual(w.read(), VIE, 'regarder ne change rien');

  // seulement ce qui est donné ; la chaîne : la ligne qui sert de raison reste
  let run = await w.S.removeMany('lot-aaaaaaaa', pick(rows, 'Je répare des radios', "J'ai un vélo", "J'ai un vélo gris"));
  assert.strictEqual(w.read(), without('Je répare des radios', "J'ai un vélo"));
  assert.deepStrictEqual(run.items.map((x) => x.did), ['removed', 'removed', 'left']);
  assert.match(run.items[2].why, /reste pour une autre/);
  assert.strictEqual(w.p.suggestions.length, 3);
  // le même numéro (double appui, réponse perdue) : le même bilan, rien de plus
  assert.strictEqual(await w.S.removeMany('lot-aaaaaaaa', pick(rows, 'Mon forfait coûte 12 €')), run);
  assert.strictEqual(w.read(), without('Je répare des radios', "J'ai un vélo"));
  // une ligne qui en a déjà fait partir une autre : dite, plus cochée d'avance
  assert.match(w.S.removals().rows.find((r) => r.gone === "J'ai un vélo gris").look, /déjà fait retirer/);
  // le bilan survit à un redémarrage ; tout revient à sa place, et n'est plus proposé
  const S2 = new ProfileSorter(w.p.vault, w.p, { dir: w.dir });
  assert.strictEqual(S2.removals().runs[0].items.length, 3);
  assert.strictEqual(S2.clicked().length, 0, 'pas un bilan de « Trier pour moi »');
  assert.strictEqual(S2.undo(run.id).undone, 2);
  assert.strictEqual(w.read(), VIE);
  assert.ok(w.p.isKept('Je répare des radios') && !S2.removals().rows.some((r) => r.gone === 'Je répare des radios'));

  // deux cartes en sens contraire : il en reste une
  w = world({ Vie: '# Vie\n\n- Mon vélo est gris\n- Mon vélo gris\n' }, [['Mon vélo est gris', 'Mon vélo gris'], ['Mon vélo gris', 'Mon vélo est gris']]);
  run = await w.S.removeMany('lot-bbbbbbbb', w.S.removals().rows);
  assert.strictEqual(w.read(), '# Vie\n\n- Mon vélo gris\n');

  // changée sur le disque depuis, carte déjà répondue, paire inventée : laissées, avec la raison
  w = world();
  const old = w.S.removals().rows;
  w.p.dismiss(old[0].id);
  fs.writeFileSync(w.file, VIE.replace('gris et un casque', 'gris, volé').replace('- Je fabrique', '- Je ne fabrique plus'));
  run = await w.S.removeMany('lot-cccccccc', [...pick(old, 'Je répare des radios', "J'ai un vélo gris", 'Je fabrique des étagères solides pour la cave'), { ...old[1], kept: 'autre chose' }, { id: 'x' }, null]);
  assert.ok(run.items.every((x) => x.did === 'left' && x.why), JSON.stringify(run.items));
  assert.match(w.read(), /Je répare des radios\n[\s\S]*12 €[\s\S]*vélo gris\n/);
  // le résumé Moi contre une fiche : dit, pas coché d'avance
  w = world({ Vie: '# Vie\n\n- Je nage en club\n' }, []);
  fs.writeFileSync(path.join(path.dirname(w.file), '..', 'Moi.md'), '# Moi\n\n## Loisirs\n- Je nage\n');
  w.p.vault.scan();
  w.p.suggest({ section: 'x', fact: 'Je nage', replaces: 'Je nage', remove: true, keeps: 'Je nage en club', origin: 'tri' });
  assert.match(w.S.removals().rows[0].look, /résumé Moi/);
  // un disque qui refuse : rien au bilan comme retiré, la carte reste
  w = world();
  const { write } = w.p.vault;
  w.p.vault.write = () => { throw new Error('EBUSY'); };
  const err = console.error; console.error = () => {};
  run = await w.S.removeMany('lot-dddddddd', w.S.removals().rows.slice(0, 1));
  console.error = err; w.p.vault.write = write;
  assert.deepStrictEqual([run.items.map((x) => x.did), w.p.suggestions.length, w.read()], [['left'], 5, VIE]);
}

async function pages() {
  const root = path.join(base, 'page');
  fs.mkdirSync(path.join(root, 'Moi'), { recursive: true });
  const file = path.join(root, 'Moi', 'Vie.md');
  fs.writeFileSync(file, VIE);
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {}, remote: true });
  const at = `http://localhost:${srv.port}`;
  const call = async (p, body, more = {}) => { const r = await fetch(at + p, { method: body ? 'POST' : 'GET', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...more }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, j: await r.json() }; };
  const note = () => fs.readFileSync(file, 'utf8');
  const reset = async () => {
    for (const r of [...srv.sorter.runs()]) srv.sorter.close(r.id);
    srv.sorter.state.stays = [];
    srv.profile._load();
    for (const s of [...srv.profile.suggestions]) srv.profile.take(s.id);
    srv.profile.sorted.kept = []; srv.profile.saveSorted();
    srv.vault.write('Moi/Vie', VIE, { force: true });
    for (const [a, b] of PAIRS) dup(srv.profile, a, b);
  };
  const { chromium, devices } = (() => { try { return require('playwright'); } catch { return {}; } })();
  let browser = null;
  try {
    await reset();
    for (const [p, b] of [['/api/profile/removals'], ['/api/profile/remove', { id: 'lot-eeeeeeee', rows: [] }]]) assert.strictEqual((await call(p, b, { 'X-Cortex-Chat': 'c1' })).status, 403, p);
    for (const rows of [undefined, 'x', []]) assert.strictEqual((await call('/api/profile/remove', { id: 'lot-eeeeeeee', rows })).status, 400);
    assert.strictEqual(note(), VIE);
    try { browser = chromium && await chromium.launch(); } catch (e) { if (process.env.CORTEX_TEST_BROWSER === '1') throw e; }
    if (!browser) { if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error('Chromium absent'); return ' (écrans sautés : pas de Chromium)'; }
    const errors = [];
    const snap = async (m, name) => { if (process.env.CORTEX_SHOTS) { await m.waitForTimeout(150); await m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `retirer-${name}.png`) }); } };
    const open = async ({ phone, scheme = 'light', ...o }) => {
      const ctx = await browser.newContext({ ...(phone ? devices['iPhone 13'] : { viewport: { width: 1366, height: 768 } }), colorScheme: scheme, reducedMotion: 'reduce', ...o });
      if (!o.extraHTTPHeaders) await env.browserTrust(ctx, srv);
      await ctx.addInitScript((s) => { localStorage.setItem('cortexTheme', s); }, scheme);
      const m = await ctx.newPage();
      m.setDefaultTimeout(15000);
      m.on('pageerror', (e) => errors.push(e.message));
      m.posts = [];
      m.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/profile/remove')) m.posts.push(1); });
      m.phone = phone;
      if (!o.extraHTTPHeaders) await m.goto(at + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
      return m;
    };
    const enter = async (m) => {
      if (m.phone) await m.click('[data-pend]');
      else await m.waitForFunction(async () => { if (document.querySelector('#pendView').classList.contains('hidden')) await goScreen('pending'); return !document.querySelector('#pendView').classList.contains('hidden') && !document.querySelector('#pvMany').classList.contains('hidden'); }, null, { polling: 150 });
      const b = m.phone ? '#profMany' : '#pvMany';
      await m.locator(b).waitFor();
      assert.strictEqual(await m.innerText(b), 'Retirer plusieurs (5)');
      await m.click(b);
      await m.waitForSelector('.pm-row');
    };
    const row = (m, gone) => m.locator('.pm-row').filter({ has: m.locator('.pm-gone', { hasText: new RegExp(`${gone}$`) }) });
    const main = (m) => m.innerText('[data-pm-go]');
    for (const phone of [false, true]) for (const scheme of ['light', 'dark']) {
      const who = `${phone ? 'telephone' : 'pc'}-${scheme === 'light' ? 'clair' : 'sombre'}`;
      await reset();
      const m = await open({ phone, scheme });
      await enter(m);
      // tout est coché, sauf un montant différent et la ligne qui reste pour une autre
      assert.deepStrictEqual(await m.locator('.pm-row .c-ck').evaluateAll((l) => l.map((x) => x.checked)), [true, true, true, false, false]);
      assert.strictEqual(await main(m), 'Retirer 3 lignes');
      const colour = () => m.locator('[data-pm-go]').evaluate((b) => getComputedStyle(b).backgroundColor);
      const live = await colour();
      assert.match(await row(m, "J'ai un vélo gris").innerText(), /Elle reste pour une autre/);
      assert.strictEqual(await row(m, "J'ai un vélo gris").locator('.c-ck').isDisabled(), true);
      assert.match(await row(m, '12 €').innerText(), /« 12 » n'est pas dans l'autre/);
      assert.match(await row(m, 'cave').innerText(), /<b>simple<\/b>[\s\S]*Pas dans l'autre : étagères, solides, cave/, 'échappé, et ce qui manque est dit');
      assert.strictEqual(await m.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, who + ' : rien ne déborde');
      await snap(m, who + '-liste');
      // la paire décochée libère la suivante ; le bouton suit
      await row(m, "J'ai un vélo").locator('.c-ck').uncheck();
      assert.strictEqual(await row(m, "J'ai un vélo gris").locator('.c-ck').isDisabled(), false);
      await row(m, 'cave').locator('.c-ck').uncheck();
      assert.strictEqual(await main(m), 'Retirer 1 ligne');
      await row(m, "J'ai un vélo").locator('.c-ck').check();
      // une carte de plus pendant ce temps : les coches restent
      srv.sorter.onChange();
      await m.waitForTimeout(700);
      assert.strictEqual(await main(m), 'Retirer 2 lignes');
      if (phone) assert.deepStrictEqual(await m.evaluate(() => [...document.querySelectorAll('#manyBox :is(button, label)')].filter((x) => x.getClientRects().length && x.offsetHeight < 44).map((x) => x.textContent)), [], 'au doigt');
      assert.strictEqual(note(), VIE, 'rien avant le clic');
      await m.locator('[data-pm-go]').dblclick();
      await m.waitForSelector('.pm-report');
      assert.strictEqual(m.posts.length, 1, 'un double clic : un seul envoi');
      assert.strictEqual(note(), without('Je répare des radios', "J'ai un vélo"));
      assert.match(await m.innerText('.pm-report'), /2 lignes retirées/);
      assert.strictEqual(await main(m), 'Rien de coché');
      assert.notStrictEqual(await colour(), live, 'éteint, même sous la souris ou le doigt');
      await snap(m, who + '-bilan');
      await m.click('.pm-report [data-pm-undo]:not([data-item])');
      await m.waitForSelector('.pm-report', { state: 'detached' });
      assert.strictEqual(note(), VIE);
      await m.waitForFunction(() => document.querySelectorAll('.pm-row').length === 3);
      // retour aux cartes
      await m.click(phone ? '#manyBack' : '#pvManyBack');
      await m.waitForSelector(phone ? '#manyBox' : '#pvBatch', { state: 'hidden' });
      await m.context().close();
    }
    // la réponse perdue : le même numéro, rien deux fois, et le bilan est là
    await reset();
    const pc = await open({ phone: false });
    await enter(pc);
    let lost = true;
    await pc.route('**/api/profile/remove', async (r) => { if (!lost) return r.continue(); lost = false; await r.fetch(); return r.abort(); });
    await pc.click('[data-pm-go]');
    await pc.waitForSelector('.pm-report');
    assert.strictEqual(srv.sorter.runs().filter((r) => r.many).length, 1);
    await pc.click('.pm-report [data-pm-seen]');
    await pc.waitForSelector('.pm-report', { state: 'detached' });
    assert.notStrictEqual(note(), VIE, '« Vu » ne remet rien');
    await pc.context().close();
    // la session finie pendant qu'il décoche : ses coches reviennent, rien ne part
    await reset();
    assert.strictEqual((await call('/api/remote/password', { password: PW })).status, 200);
    const far = await open({ phone: true, extraHTTPHeaders: { 'X-Forwarded-For': '100.64.7.7' } });
    const login = async () => { await far.fill('#pw', PW); await far.click('#go'); await far.waitForURL(/\/m\.html/); await far.waitForSelector('#tabs', { state: 'attached' }); };
    await far.goto(at + '/', { waitUntil: 'load' });
    await login();
    await enter(far);
    await row(far, 'cave').locator('.c-ck').uncheck();
    await far.context().clearCookies();
    await far.click('[data-pm-go]');
    await far.waitForURL(/login\.html/);
    await login();
    await far.waitForSelector('#manyBox:not([hidden]) .pm-row');
    assert.strictEqual(await main(far), 'Retirer 2 lignes');
    assert.strictEqual(note(), VIE);
    await far.click('[data-pm-go]');
    await far.waitForSelector('.pm-report');
    assert.strictEqual(note(), without('Je répare des radios', "J'ai un vélo"));
    assert.deepStrictEqual(errors, []);
    return '';
  } finally { await browser?.close(); await srv.close(); srv.server.closeAllConnections?.(); }
}

(async () => {
  await core();
  const more = await pages();
  console.log('retirer plusieurs: OK' + more);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
