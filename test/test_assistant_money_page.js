// « L'assistant peut lire mon argent », à l'écran (Chromium, PC et iPhone 13, clair et sombre) : l'interrupteur allumé
// de base ; éteint, « Allumer et répondre » qui l'allume et repose la question d'un seul clic, une question posée à une fausse API, le lien qui ouvre l'écran Argent au bon
// endroit, et rien en clair de la conversation gardée sur le disque. Tout est inventé.
/* global document, goScreen, window -- dans page.evaluate, côté page */
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const asked = [];
let fold = ''; // une partie repliée à la fin de la réponse
let next = null; // ce que le faux modèle demande : l'entrée de read_my_money
const sse = (res, content, stop) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const w = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
  w('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  w('content_block_start', { index: 0, content_block: content.name ? { type: 'tool_use', id: 'toolu_1', name: content.name, input: {} } : { type: 'text', text: '' } });
  w('content_block_delta', { index: 0, delta: content.name ? { type: 'input_json_delta', partial_json: JSON.stringify(content.input) } : { type: 'text_delta', text: content.text } });
  w('content_block_stop', { index: 0 });
  w('message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: 5 } });
  w('message_stop', {});
  res.end();
};
const api = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    const body = JSON.parse(b || '{}');
    if (!body.messages) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{}'); }
    asked.push(body);
    if (next) { const input = next; next = null; return sse(res, { name: 'read_my_money', input }, 'tool_use'); }
    const last = body.messages.at(-1).content;
    const r = Array.isArray(last) && last[0].type === 'tool_result' ? JSON.parse(last[0].content) : null;
    const text = !r ? 'Bonjour.' : r.off ? r.say : r.last ? `**${r.total}** en tout, dernier paiement le ${r.last}.` : r.bank?.not_added_yet && !r.count ? 'Un paiement vu à la banque, pas encore dans tes dépenses.' : `Tu as dépensé **${r.total}** ce mois-là. Il te reste **${r.left_to_spend?.month}** de budget.`;
    sse(res, { text: text + (r ? fold : '') }, 'end_turn');
  });
});

(async () => {
  await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${api.address().port}`;
  process.env.ANTHROPIC_API_KEY = 'test-not-a-real-key';
  const [, scratch] = require('./env').args;
  // comme sur le serveur : les secrets chiffrés par la clé maîtresse, aussi là où rien d'autre ne les chiffre
  const secrets = require('../lib/secrets');
  const mk = new (require('../lib/master-key').MasterKey)({ dir: fs.mkdtempSync(path.join(scratch, 'mk-')) });
  await mk.unlock('mot de passe inventé');
  secrets.useMasterKey(mk);
  process.env.CORTEX_CLAUDE_PATH = path.join(scratch, 'aucun');
  process.env.CORTEX_CLAUDE_DIR = path.join(scratch, 'claude');
  const { fakeBank, op } = require('./fakes/bank');
  const T = await require('./fakes/money-page').start('assistant money page', { bank: fakeBank([op('LUNOR', 62.4, '2026-03-20')]) });
  if (!T) { api.close(); process.exit(0); }
  T.db.expenses = require('./fakes/money-page').world();
  assert.deepStrictEqual([T.srv.moneyAnswer.on(), T.srv.accounts.settings().assistantMoney], [true, undefined], 'allumé de base : Mes Dépenses est branchée');
  const setting = async (on) => { T.srv.moneyAnswer.set(on); };
  const files = () => { const out = []; const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else out.push(p); } }; walk(path.join(T.base, 'data')); return out; };

  for (const phone of [false, true]) {
    for (const theme of ['dark', 'light']) {
      const what = `${phone ? 'iphone' : 'pc'}-${theme === 'dark' ? 'sombre' : 'clair'}`;
      await setting(false);
      fold = theme === 'light' ? '\n\n### Plus de détails\n\nLe reste de la réponse.' : '';
      const page = await T.open({ phone, theme });
      const ask = async (text, input) => {
        next = input;
        const chips = page.locator(`${phone ? '#log' : '#aiLog'} [data-money-go]`);
        const had = await chips.count(); // la réponse d'avant a le sien
        await page.fill(phone ? '#q' : '#aiInput', text);
        await page.press(phone ? '#q' : '#aiInput', 'Enter');
        if (phone && next) await page.click('#send');
        await chips.nth(had).waitFor();
        return chips.nth(had);
      };
      const toChat = async () => { await openChat(); await page.waitForSelector(`${phone ? '#q' : '#aiInput'}:visible`); };
      const openChat = () => page.evaluate((p) => { if (p) goScreen('chat'); else if (!document.querySelector('#aiInput').offsetParent) document.querySelector('#actAI').click(); }, phone);
      await toChat();

      // éteint : une phrase, et un seul bouton, qui allume et repose la question à la place
      const log = page.locator(phone ? '#log' : '#aiLog');
      const mine = log.locator(phone ? '.me' : '.ai-msg.user');
      next = { about: 'spent', month: '2026-03' };
      await page.fill(phone ? '#q' : '#aiInput', 'Combien j\'ai dépensé en mars ?');
      if (phone) await page.click('#send'); else await page.press('#aiInput', 'Enter');
      const yes = page.locator('[data-money-yes]:visible');
      const sent = Date.now();
      try { await yes.waitFor({ timeout: 25000 }); if (process.env.CORTEX_TIMES) console.log(what, Date.now() - sent, 'ms'); } catch (e) { throw new Error(`${what} : pas de bouton (${(await log.innerText()).replace(/\s+/g, ' ').slice(0, 300)} | case : ${await page.inputValue(phone ? '#q' : '#aiInput')} | demandes : ${asked.length})`, { cause: e }); }
      await page.waitForFunction(() => !document.querySelector('[aria-busy]'));
      assert.match(await log.innerText(), /Je ne peux pas encore lire ton argent.*compte Claude branché\s: son propriétaire peut les voir/s);
      assert.deepStrictEqual([await yes.count(), await log.locator('[data-money-go]').count(), T.srv.moneyAnswer.on()], [1, 0, false], 'éteint par lui');
      const [a, b] = await page.evaluate(() => [...document.querySelector('.am-offer').children].map((x) => x.getBoundingClientRect().toJSON()));
      assert(a.bottom <= b.top && Math.abs(a.left - b.left) < 1, 'le bouton, puis la phrase');
      await T.shot(page, `allumer-${what}`);
      const outside = async (sel) => assert.deepStrictEqual(await page.evaluate((s) => { const b = [...document.querySelectorAll(s)].find((x) => x.closest('.bot')); const d = [...b.closest('.bot').querySelectorAll('details')].find((x) => /Plus de détails/.test(x.innerText)); return [Boolean(d), Boolean(d?.open), Boolean(b.closest('details'))]; }, sel), [Boolean(fold), false, false], `${what} : ${sel} hors du pli`);
      await outside('[data-money-yes]');
      const before = asked.length;
      next = { about: 'spent', month: '2026-03' };
      await yes.click();
      let chip = log.locator('[data-money-go]');
      await chip.waitFor();
      await page.waitForFunction(() => !document.querySelector('[aria-busy]'));
      assert(T.srv.moneyAnswer.on(), what);
      await outside('[data-money-go]');
      assert.deepStrictEqual([await mine.count(), await mine.innerText(), await yes.count()], [1, 'Combien j\'ai dépensé en mars ?', 0], 'la même question, une fois');
      assert.match(await log.innerText(), /Tu as dépensé/);
      const first = JSON.stringify(asked[before].messages);
      assert(first.includes('Combien j\'ai dépensé en mars') && !first.includes('Je ne peux pas encore'), 'il repart sans son refus');

      // le même interrupteur, dans Réglages : allumé, et il s'éteint là
      await page.evaluate((p) => { if (p) window.moreOpen(); else { window.closePanel(); window.openPrefs('ai', { to: '#prefsAssistantMoney' }); } }, phone);
      const sw = page.locator('[data-money-on]:visible');
      await sw.waitFor();
      assert.match(await page.locator('.as-row:visible', { hasText: 'lire mon argent' }).innerText(), /compte Claude branché.*quelqu'un d'autre/s);
      await page.waitForFunction(() => { const x = [...document.querySelectorAll('[data-money-on]')].find((e) => e.offsetParent); return x && !x.disabled; });
      assert.strictEqual(await sw.isChecked(), true, 'allumé par le bouton');
      const until = async (on) => { for (let i = 0; i < 40 && T.srv.moneyAnswer.on() !== on; i++) await new Promise((r) => setTimeout(r, 50)); assert.strictEqual(T.srv.moneyAnswer.on(), on, what); };
      await sw.click();
      await until(false);
      await sw.click();
      await until(true);
      await T.shot(page, `reglage-${what}`);
      assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('.as-row')].filter((x) => x.offsetParent && x.scrollWidth > x.clientWidth + 1).length), 0);

      // allumé : la réponse, puis Dépenses du bon mois
      if (phone) await page.goBack();
      await toChat();
      chip = await ask('Et maintenant, combien en mars ?', { about: 'spent', month: '2026-03' });
      assert.match(await chip.innerText(), /Dépenses, mars/);
      const shown = await page.locator(phone ? '#log' : '#aiLog').innerText();
      const month = await T.srv.money.month('2026-03');
      const eur = (v) => v.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }).replace(/[\u00a0\u202f]/g, ' ');
      assert(shown.replace(/[\u00a0\u202f]/g, ' ').includes(eur(month.spent)), what + ' : le même total que l\'écran');
      await T.shot(page, `reponse-${what}`);
      await chip.click();
      await page.waitForSelector('.mo-total:visible');
      assert((await page.locator('.mo-total:visible').first().innerText()).replace(/[\u00a0\u202f]/g, ' ').includes(eur(month.spent)));

      // une recherche : l'écran s'ouvre déjà filtré
      if (phone) await page.goBack();
      await toChat();
      chip = await ask('Combien j\'ai payé le cinéma ?', { about: 'find', query: 'cinéma' });
      await chip.click();
      await page.waitForFunction(() => { const i = document.querySelector('.mo-q'); return i?.offsetParent && i.value === 'cinéma' && document.querySelectorAll('.mo-row').length === 1; });
      await T.shot(page, `argent-${what}`);
      // vue à la banque seulement : « Mon compte », avec la recherche
      if (phone) await page.goBack();
      await toChat();
      chip = await ask('Combien chez Lunor ?', { about: 'find', query: 'Lunor' });
      await chip.click();
      await page.waitForFunction(() => { const i = document.querySelector('#acFind'); return i?.offsetParent && i.value === 'Lunor'; });
      await page.waitForFunction((p) => /Lunor/.test(document.querySelector(p ? '#acList' : '#spList')?.innerText || ''), phone);
      await page.context().close();
    }
  }
  // le modèle a reçu l'outil, la consigne, et rien de privé
  const sent = JSON.stringify(asked);
  assert(asked[0].tools.some((t) => t.name === 'read_my_money'));
  assert.match(JSON.stringify(asked[0].system), /Jamais le site d'une banque/);
  for (const no of ['aller simple', 'réf. cortex', 'CARTE NUMERO']) assert(!sent.includes(no), 'sorti : ' + no);
  // les échanges d'argent sont chiffrés sur le disque ; la page, elle, les relit
  const kept = files().filter((f) => /[\\/]chats[\\/]/.test(f));
  assert.strictEqual(kept.length, 4);
  const total = String((await T.srv.money.month('2026-03')).spent);
  assert.strictEqual(total, '180.67');
  for (const f of files()) if (/\.(json|jsonl|txt|log)$/.test(f)) assert(!/180[.,]67|9,50|62,40/.test(fs.readFileSync(f, 'utf8')), 'un montant sur le disque : ' + f);
  for (const f of kept) assert(!/dépens|argent|mars|cinéma|Lunor/i.test(fs.readFileSync(f, 'utf8').replace(/"sealed":"[^"]*"/g, '')), f);
  const id = path.basename(kept[0], '.json');
  const again = await (await fetch(`${T.at}/api/ai/chat?id=${id}`, { headers: { 'X-Cortex': '1' } })).json();
  assert.match(JSON.stringify(again), /Tu as dépensé/);
  assert.strictEqual(again.title, 'Combien j\'ai dépensé en mars ?');
  // rouverte à l'écran : Cortex déverrouillé, elle se relit ; verrouillé, une phrase le dit
  for (const phone of [false, true]) {
    const page = await T.open({ phone, theme: 'dark' });
    const show = (at) => at.evaluate(([p, c]) => { if (p) goScreen('chat'); else if (!document.querySelector('#aiInput').offsetParent) document.querySelector('#actAI').click(); return window.openChat(c); }, [phone, id]);
    const log = page.locator(phone ? '#log' : '#aiLog');
    await show(page);
    await log.getByText('Tu as dépensé').first().waitFor();
    await page.context().close();
    const locked = await T.open({ phone, theme: 'light' });
    mk.lock();
    await show(locked);
    await locked.locator(phone ? '#log' : '#aiLog').getByText('Cortex est verrouillé : déverrouille-le pour la relire').first().waitFor();
    await T.shot(locked, `verrouille-${phone ? 'iphone' : 'pc'}`);
    await mk.unlock('mot de passe inventé');
    await locked.context().close();
  }
  assert.deepStrictEqual(T.errors, []);
  assert.strictEqual(T.db.seen.filter((x) => x.method !== 'GET' && x.url !== '/api/bank' && !/expenses$/.test(x.url)).length, 0);
  await T.close();
  api.close();
  api.closeAllConnections();
  console.log('assistant money page OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
