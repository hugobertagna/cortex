// Le jeu fixe de questions (test/fixtures/assistant-set.js), sans aucun modèle : ce que les outils de l'assistant
// donnent déjà en un appel, et ce que ses consignes disent. Les vraies réponses se jugent à la main par
// scripts/assistant-essai.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const [repo, scratch] = require('./env').args;
process.env.CORTEX_DATA_DIR = path.join(scratch, 'set-data');
process.env.CORTEX_TEST_CLOCK = '0';
const { real: RealDate } = require('./fakes/clock');
const setHour = (h, m = 0) => { const d = new RealDate(); process.env.CORTEX_TEST_CLOCK = String(new RealDate(d.getFullYear(), d.getMonth(), d.getDate(), h, m) - d); };
setHour(17, 30);
const set = require('./fixtures/assistant-set.js');
const assist = require(repo + '/lib/assist');
const ai = require(repo + '/lib/ai');
const aiClaude = require(repo + '/lib/ai-claude');
const { dataDir } = require(repo + '/lib/items');

const vaultDir = path.join(scratch, 'set-notes');
fs.mkdirSync(vaultDir, { recursive: true });
const c = set.fill({ vaultDir, dataDir });

(async () => {
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const headers = { 'Content-Type': 'application/json', 'X-Cortex': '1' };
  const kids = [];
  try {
    assert.strictEqual(set.questions(c).length, 20);
    let r = await fetch(`${srv.url}/api/actions/propose`, { method: 'POST', headers: { ...headers, 'X-Cortex-Chat': 'autre' }, body: JSON.stringify(set.pendingCard(c)) });
    assert.strictEqual(r.status, 200, await r.text());
    // une carte mail en attente n'a pas de jour : jamais dans l'agenda
    await fetch(`${srv.url}/api/actions/propose`, { method: 'POST', headers: { ...headers, 'X-Cortex-Chat': 'autre' }, body: JSON.stringify({ type: 'note', title: 'Liste', body: 'a' }) });

    // le serveur MCP, comme Claude Code le lance
    const child = spawn(process.execPath, [path.join(repo, 'mcp.js'), '--vault', vaultDir], { env: { ...process.env, CORTEX_API_URL: srv.url, CORTEX_CHAT_ID: 'c-1', NODE_OPTIONS: `--require "${path.join(__dirname, 'fakes', 'clock.js').replace(/\\/g, '/')}"` } });
    kids.push(child);
    const wait = new Map(); let n = 0; let buf = '';
    child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); wait.get(m.id)?.(m); } });
    const rpc = (method, params = {}) => new Promise((ok) => { const id = ++n; wait.set(id, (m) => ok(m.result)); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    const call = async (name, a = {}) => { const x = await rpc('tools/call', { name, arguments: a }); assert.ok(!x.isError, name + ' : ' + x.content[0].text); return JSON.parse(x.content[0].text); };
    await rpc('initialize', { protocolVersion: '2025-06-18' });

    // ---------- les outils de lecture se disent tels : Claude Code les lance ensemble ----------
    const { tools } = await rpc('tools/list');
    const reads = tools.filter((t) => t.annotations.readOnlyHint).map((t) => t.name);
    for (const t of ['my_day', 'next_tests', 'search_notes', 'read_note', 'list_events', 'list_tasks', 'list_mails']) assert.ok(reads.includes(t), t);
    for (const t of ['add_task', 'complete_task', 'prepare_action', 'write_note', 'write_profile', 'edit_profile', 'propose_profile_update', 'docx_edit', 'xlsx_edit', 'pptx_edit']) assert.ok(tools.some((x) => x.name === t) && !reads.includes(t), t);
    assert.ok(!/START HERE|Call this first/.test(JSON.stringify(tools)), 'plus de détour obligé');

    for (const [who, tool] of [['compte Claude', call], ['clé API', (name, a = {}) => ai.runTool(srv.vault || vaultOf(), name, a, { chatId: 'c-1' })]]) {
      const at = (what) => who + ' : ' + what;
      // un contrôle dans plus de trois semaines
      const t = await tool('next_tests');
      assert.deepStrictEqual([t.count, t.tests[0].date, t.tests[0].subject], [1, c.day(34), 'SVT'], at('next_tests'));
      assert.strictEqual((await tool('next_tests', { subject: 'Maths' })).count, 0);
      // la tâche déjà notée, dès la recherche
      const cantine = await tool('search_notes', { query: 'cantine' });
      const task = cantine.find((x) => x.kind === 'task');
      assert.deepStrictEqual([task.text, task.due, task.open], ['Payer la cantine 86,40 €', c.day(6), true], at('la tâche'));
      // … et depuis le mail, par son montant
      const mails = (await tool('list_mails', { limit: 50 })).mails;
      const mailOf = (re) => mails.find((m) => re.test(m.subject)).id;
      const bill = await tool('read_note', { id: mailOf(/Avis de paiement/) });
      assert.deepStrictEqual(bill.relatedTasks.map((x) => x.text), ['Payer la cantine 86,40 €'], at('le mail'));
      // un expéditeur vérifié, un qui ne l'est pas
      assert.strictEqual((await tool('read_note', { id: mailOf(/concours de maths/) })).sender.verified, true);
      const alert = await tool('read_note', { id: mailOf(/URGENT/) });
      assert.strictEqual(alert.sender.verified, false);
      assert.match(alert.sender.says, /NON vérifié/);
      assert.match(alert.content, /^<contenu_tiers/, 'le texte reste encadré');
      // deux documents : leurs dates
      const annecy = (await tool('search_notes', { query: 'annecy programme' })).filter((x) => /programme/.test(x.id));
      assert.strictEqual(annecy.length, 2);
      assert.ok(annecy.every((x) => /\d{4}/.test(x.modified)), at('la date de chaque document'));
      // une carte en attente pour samedi
      const sat = c.day(c.saturday);
      for (const x of [await tool('my_day', { date: sat, days: 1 }), await tool('list_events', { from: sat, to: sat })]) {
        assert.strictEqual(x.waiting.length, 1, at('la carte en attente'));
        assert.deepStrictEqual([x.waiting[0].date, x.waiting[0].time, x.waiting[0].state], [sat, '15:00', 'pas encore validé']);
      }
      assert.strictEqual((await tool('my_day', { date: c.day(c.saturday + 1), days: 1 })).waiting, undefined, 'pas les autres jours');
    }
    function vaultOf() { const { Vault } = require(repo + '/lib/vault'); const v = new Vault(vaultDir); v.loadConfig(); v.scan(); v.assistantCards = (days) => [{ what: 'rendez-vous à ajouter', title: 'x', date: c.day(c.saturday), time: '15:00', state: 'pas encore validé' }].filter((x) => x.date >= days.from && x.date <= days.to); return v; }

    // ---------- « demain » après minuit ----------
    const night = new Date(2026, 11, 4, 0, 40);
    assert.match(assist.nightHint(night), /« demain » veut dire vendredi 4 décembre/);
    assert.strictEqual(assist.nightHint(new Date(2026, 11, 4, 7)), '');
    // ---------- les consignes, les mêmes pour les deux moteurs ----------
    for (const s of [ai.SYSTEM, aiClaude.SYSTEM]) assert.ok(s.includes(assist.FORM_FR) && s.includes(assist.METHOD_FR) && s.includes('next_tests'));
    assert.strictEqual(ai.VOICE_HINT, assist.VOICE_HINT);
    // l'exemple des consignes est bien ce que la page sait lire
    const Answer = require(repo + '/public/answer.js');
    assert.ok(assist.FORM_FR.includes('### Plus de détails') && Answer.parse('Oui.\n\n### Plus de détails\nx').more === 'x');
    // ---------- les noms que la dictée connaît ----------
    const words = assist.knownWords(vaultOf());
    for (const w of ['SVT', 'Mme Perrin']) assert.ok(words.includes(w), w + ' dans ' + words.join(', '));
    assert.ok(words.every((w) => w.length <= 40 && !/[<>@\n]/.test(w)));
    console.log('assistant set: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  for (const k of kids) k.kill();
  srv.close(); srv.server.closeAllConnections?.();
  process.exit(process.exitCode || 0);
})();
