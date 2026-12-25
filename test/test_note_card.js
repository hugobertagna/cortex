// The « Note » card (the assistant prepares a note, the user saves it with one click) and the sources
// listed under an answer (a note, a mail, a Drive file, an attachment, a web page), opened by a click.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { cleanAction, noteContent } = require(repo + '/lib/actions');
const { spawn } = require('child_process');
const { Sources, toolJson, webFetchOk } = require(repo + '/lib/ai-sources');

// ---------- validation: a name that works on every PC, in the folder of notes ----------
const n = cleanAction({ type: 'note', title: 'Affaires : Orcières / ski?', body: '- Gants\r\n- Bonnet', folder: 'Voyages\\Hiver' });
assert.deepStrictEqual([n.type, n.title, n.body, n.folder], ['note', 'Affaires Orcières ski', '- Gants\n- Bonnet', 'Voyages/Hiver']);
assert.strictEqual(cleanAction({ type: 'note', title: 'Liste.md', body: 'x' }).title, 'Liste', 'no .md.md');
assert.strictEqual(cleanAction({ type: 'note', title: '  ..cachée.  ', body: 'x' }).title, 'cachée', 'never hidden, never a trailing dot');
assert.strictEqual(cleanAction({ type: 'note', title: 'CON', body: 'x' }).title, 'CON (note)', 'a name Windows refuses');
assert.strictEqual(cleanAction({ type: 'note', title: 'Plan', body: 'x', folder: '../../Windows/./x' }).folder, 'Windows/x', 'never out of the folder of notes');
assert.strictEqual(cleanAction({ type: 'note', title: 'Plan', body: 'x', folder: '/' }).folder, '');
assert.strictEqual(cleanAction({ type: 'note', title: 'Plan', text: 'le texte' }).body, 'le texte', 'text is taken for body');
assert.throws(() => cleanAction({ type: 'note', title: ' / ', body: 'x' }), /titre/);
assert.throws(() => cleanAction({ type: 'note', title: 'Plan', body: '  \n ' }), /texte/);
assert.throws(() => cleanAction({ type: 'note', title: 'Plan', body: 'x'.repeat(100001) }), /trop longue/);
assert.throws(() => cleanAction({ type: 'note', title: 'Plan', body: 'x', folder: '_brain/history' }), /réservé/);
assert.throws(() => cleanAction({ type: 'note', title: 'Plan', body: 'x', folder: 'moi' }), /profil/);
assert.throws(() => cleanAction({ type: 'note', title: 'Plan', body: 'x', folder: 'a/b/c/d/e/f/g' }), /profond/);
assert.throws(() => cleanAction({ type: 'tableau', title: 'X' }), /« note »/);
assert.throws(() => cleanAction({ type: 'note', title: 'Plan', body: 'x', folder: '@Ecole/Maths' }), /dossier branché/, 'the name of a plugged folder, even one away from this PC');
assert.strictEqual(cleanAction({ type: 'note', title: 'Plan', body: 'x', folder: 'Sport/@ffbb' }).folder, 'Sport/@ffbb', 'an @ further down is a folder like another');

// the text written: a title line first, unless the text has one
assert.strictEqual(noteContent({ title: 'Plan', body: '- a\n- b' }), '# Plan\n\n- a\n- b\n');
assert.strictEqual(noteContent({ title: 'Plan', body: '\n# Mon plan\n\n- a' }), '# Mon plan\n\n- a\n');
assert.strictEqual(noteContent({ title: 'Plan', body: '#tag au début' }), '# Plan\n\n#tag au début\n', 'a #tag is not a title');
// a front matter stays first, or it is no longer one
assert.strictEqual(noteContent({ title: 'Site', body: '---\ntype: projet\nstatut: en cours\n---\n- [ ] Maquette' }), '---\ntype: projet\nstatut: en cours\n---\n# Site\n\n- [ ] Maquette\n');
assert.strictEqual(noteContent({ title: 'Site', body: '---\ntype: projet\n---\n\n# Mon site\n\n- a' }), '---\ntype: projet\n---\n# Mon site\n\n- a\n');
assert.strictEqual(noteContent({ title: 'Plan', body: '---\n\n- a' }), '# Plan\n\n---\n\n- a\n', 'a rule alone is not a front matter');

// ---------- sources: what the assistant read, and how each one opens ----------
{
  const notes = new Map([['Cours/Maths', { id: 'Cours/Maths' }], ['Plan.pdf', { id: 'Plan.pdf' }]]);
  const items = new Map([
    ['Mail/g/7', { kind: 'mail', title: 'Convocation' }], ['Agenda/c/u1', { kind: 'event', title: 'Match' }],
    ['Drive/Moi/Budget · ab12', { kind: 'drive', title: 'Budget' }], ['Agenda/remote', { kind: 'remote', title: 'x' }],
  ]);
  const vault = { notes, items, resolve: (t) => (t === 'Maths' ? 'Cours/Maths' : null) };
  const s = new Sources(vault);
  assert.strictEqual(s.event(), null, 'nothing read: no list');
  s.note('Cours/Maths'); s.note('Maths'); s.note('Plan.pdf'); s.note('Inconnue'); s.note('Mail/g/7'); s.note('Agenda/c/u1'); s.note('Agenda/remote');
  s.drive({ id: 'Drive/Moi/Budget · ab12', name: 'Budget', link: 'https://docs.google.com/x' });
  s.drive({ id: null, fileId: 'F9', name: 'Partagé par Léa', link: 'https://docs.google.com/document/d/F9/edit' });
  s.drive({ name: 'Piège', link: 'https://evil.example/drive.google.com' });
  s.drive({ name: 'Pas https', link: 'http://drive.google.com/x' });
  s.drive(null);
  s.attachment('Mail/g/7', 'convocation.pdf'); s.attachment('Mail/g/7', 'convocation.pdf'); s.attachment('Mail/absent', 'x.pdf');
  s.web('https://www.ffbb.com/competitions/match%20U18/'); s.web('javascript:alert(1)'); s.web('pas une adresse'); s.web('file:///C:/x');
  const ev = s.event();
  assert.strictEqual(ev.type, 'sources');
  assert.deepStrictEqual(ev.items.map((x) => [x.kind, x.id || x.url, x.label]), [
    ['note', 'Cours/Maths', 'Maths'],
    ['note', 'Plan.pdf', 'Plan.pdf'],
    ['mail', 'Mail/g/7', 'Convocation'],
    ['event', 'Agenda/c/u1', 'Match'],
    ['drive', 'Drive/Moi/Budget · ab12', 'Budget'],
    ['drive', 'https://docs.google.com/document/d/F9/edit', 'Partagé par Léa'],
    ['attachment', 'Mail/g/7', 'convocation.pdf'],
    ['web', 'https://www.ffbb.com/competitions/match%20U18/', 'ffbb.com/competitions/match U18'],
  ], 'once each, a Drive page only at Google in https, a web page only in http(s)');
  assert.strictEqual(ev.items.find((x) => x.kind === 'attachment').of, 'Convocation');
  assert.deepStrictEqual(ev.ids, ['Cours/Maths', 'Plan.pdf', 'Mail/g/7', 'Agenda/c/u1', 'Drive/Moi/Budget · ab12'], 'ids: what older pages open');
  const many = new Sources(vault);
  for (let i = 0; i < 40; i++) many.web(`https://site.fr/p${i}`);
  assert.strictEqual(many.size, 30, 'a list that stays short');
  assert.deepStrictEqual(toolJson([{ type: 'text', text: '{"name":"a.pdf"}' }]), { name: 'a.pdf' });
  assert.deepStrictEqual(toolJson('{"id":"Drive/x"}'), { id: 'Drive/x' });
  assert.strictEqual(toolJson([{ type: 'text', text: 'Error: introuvable' }]), null);
}

// a web page is a source only when it was read: Claude Code answers a 404, a redirect or a site that does
// not answer as a normal result
{
  const t = (text) => [{ type: 'text', text }];
  assert.strictEqual(webFetchOk({ code: 200, result: 'La page' }, t('La page')), true);
  assert.strictEqual(webFetchOk({ code: 404 }, t('The server returned HTTP 404 Not Found.')), false);
  assert.strictEqual(webFetchOk({ code: 301 }, t('REDIRECT DETECTED: The URL redirects to a different host.')), false);
  assert.strictEqual(webFetchOk({ code: 0 }, t('Not fetched: nothing of the page was retrieved')), false);
  assert.strictEqual(webFetchOk({ code: 404 }, t('Une page qui parle de 404')), false, 'the code says it');
  // without tool_use_result, the text
  assert.strictEqual(webFetchOk(null, t('The server returned HTTP 404 Not Found.')), false);
  assert.strictEqual(webFetchOk(undefined, '  REDIRECT DETECTED: …'), false);
  assert.strictEqual(webFetchOk(null, [{ type: 'search_result', content: t('Not fetched: timeout') }]), false, 'nested blocks too');
  assert.strictEqual(webFetchOk(null, t('Le calendrier des matchs U18…')), true);
  assert.strictEqual(webFetchOk('texte', t('Horaires')), true, 'a tool_use_result that is not an object: the text');
}

// both engines list them (the Claude Code one reads the tools' answers in its stream)
{
  const claude = fs.readFileSync(path.join(repo, 'lib', 'ai-claude.js'), 'utf8');
  assert.match(claude, /read\.drive\(toolJson\(b\.content\)/);
  assert.match(claude, /read\.attachment\(u\.input\.id/);
  assert.match(claude, /u\?\.tool === 'WebFetch' && webFetchOk\(results\.length === 1 \? ev\.tool_use_result : null, b\.content\)\) read\.web\(u\.input\.url\)/);
  assert.match(claude, /emit\(read\.event\(\)\)/);
  const api = fs.readFileSync(path.join(repo, 'lib', 'ai.js'), 'utf8');
  assert.match(api, /read\.drive\(out\)/);
  assert.match(api, /emit\(read\.event\(\)\)/);
  assert.match(claude, /type "note"/, 'the assistant knows the card');
  assert.strictEqual(require(repo + '/lib/ai-claude').describe('mcp__cortex__prepare_action', { type: 'note', title: 'Plan' }).label, 'Prépare la note « Plan »');
  // a card the user changed and left is not redrawn when another card changes (its text would be lost)
  const pile = fs.readFileSync(path.join(repo, 'public', 'pile.js'), 'utf8');
  assert.match(pile, /shown\?\.key === String\(key\(it\)\) && \(touched \|\| el\.querySelector\('\[data-pile-hold\]'\) \|\| shown\.json === JSON\.stringify\(it\)\)/);
}

// what the real mcp.js answers to tools/list
const mcpTools = () => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [path.join(repo, 'mcp.js'), '--vault', fs.mkdtempSync(path.join(scratch, 'note-card-mcp-'))], { env: { ...process.env, CORTEX_API_URL: '', CORTEX_CHAT_ID: '' }, stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '';
  child.stdout.on('data', (d) => { buf += d; if (buf.includes('\n')) { child.kill(); resolve(JSON.parse(buf.slice(0, buf.indexOf('\n'))).result.tools); } });
  child.on('exit', () => reject(new Error('mcp.js: no answer to tools/list')));
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) + '\n');
});

(async () => {
  // the kinds of action the assistant may ask for: a closed list (one more is a decision, written here too), and lib/actions.js
  // knows each of them ("other_days" is answered before it, by lib/routes/actions.js)
  const { type, folder } = (await mcpTools()).find((t) => t.name === 'prepare_action').inputSchema.properties;
  assert.deepStrictEqual([...type.enum].sort(), ['event', 'event_delete', 'event_update', 'mail', 'mail_tidy', 'note', 'note_add', 'other_days', 'site_login', 'web_booking', 'web_cancel', 'web_done']);
  for (const t of type.enum) if (t !== 'other_days') assert.throws(() => cleanAction({ type: t }), (e) => !/Type d'action inconnu/.test(e.message), t);
  assert.throws(() => cleanAction({ type: 'other' }), /Type d'action inconnu/);
  assert.strictEqual(folder.type, 'string');

  const root = fs.mkdtempSync(path.join(scratch, 'note-card-'));
  const plugged = fs.mkdtempSync(path.join(scratch, 'note-card-plug-'));
  fs.writeFileSync(path.join(root, 'Liste.md'), '# Liste\n\nà moi\n');
  fs.mkdirSync(path.join(root, 'Sport'));
  // « Ecole » is plugged on another PC: not here today
  fs.writeFileSync(path.join(root, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Cours', path: plugged }, { name: 'Ecole', path: path.join(scratch, 'pas-sur-ce-pc') }] })); require('./env').trustMounts(root);
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  const api = async (p, method = 'GET', body, headers = {}) => {
    const r = await fetch(srv.url + p, { method, headers: method === 'GET' ? {} : { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json()) };
  };
  const propose = (a, chat = 'c1') => api('/api/actions/propose', 'POST', a, { 'X-Cortex-Chat': chat });
  const cards = async (chat = 'c1') => (await api('/api/actions?chat=' + chat)).actions;
  const read = (rel) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
  try {
    // ---------- proposing writes nothing ----------
    assert.strictEqual((await api('/api/actions/propose', 'POST', { type: 'note', title: 'X', body: 'y' })).status, 403, 'no conversation: no card');
    assert.match((await propose({ type: 'note', title: 'X', body: 'y', folder: '@Cours/Maths' })).error, /dossier branché/);
    const p1 = await propose({ type: 'note', title: 'Liste', body: '- Gants\n- Bonnet' });
    assert.strictEqual(p1.status, 200);
    assert.match(p1.warning, /« Liste \(2\) »/, 'the assistant is told: another note has this name');
    const p2 = await propose({ type: 'note', title: 'Orcières', body: '- [ ] Forfait', folder: 'Voyages/Hiver' });
    assert.strictEqual(p2.warning, null);
    const [c2, c1] = await cards();
    assert.deepStrictEqual([c1.target, c1.renamed, c2.target, c2.renamed, c2.newFolder], ['Liste (2)', true, 'Voyages/Hiver/Orcières', false, true]);
    assert.deepStrictEqual(await cards('c2'), [], 'a card belongs to its conversation');
    assert.strictEqual(fs.existsSync(path.join(root, 'Voyages')), false, 'proposing writes nothing');
    assert.strictEqual(read('Liste.md'), '# Liste\n\nà moi\n');

    // ---------- only the page saves it ----------
    assert.strictEqual((await api('/api/actions/note', 'POST', { id: p2.id }, { 'X-Cortex-Chat': 'c1' })).status, 403, 'never the assistant itself');
    assert.strictEqual((await api('/api/actions/note', 'POST', { id: 'inconnue' })).status, 404);
    // the user changed the name and the text on the card
    const s2 = await api('/api/actions/note', 'POST', { id: p2.id, title: 'Orcières 2027', body: '- [ ] Forfait\n- [ ] Chaînes' });
    assert.deepStrictEqual([s2.status, s2.id, s2.renamed], [200, 'Voyages/Hiver/Orcières 2027', false]);
    assert.strictEqual(read('Voyages/Hiver/Orcières 2027.md'), '# Orcières 2027\n\n- [ ] Forfait\n- [ ] Chaînes\n');
    assert.ok(srv.vault.notes.has('Voyages/Hiver/Orcières 2027'), 'in the brain at once');
    assert.strictEqual((await api('/api/actions/note', 'POST', { id: p2.id })).status, 404, 'a second click writes nothing more');
    assert.deepStrictEqual((await cards()).map((c) => c.id), [p1.id], 'the card is gone');
    // never over another note: « Liste » stays as it was
    const s1 = await api('/api/actions/note', 'POST', { id: p1.id });
    assert.deepStrictEqual([s1.id, s1.renamed], ['Liste (2)', true]);
    assert.strictEqual(read('Liste.md'), '# Liste\n\nà moi\n');
    assert.strictEqual(read('Liste (2).md'), '# Liste\n\n- Gants\n- Bonnet\n');
    assert.ok(!read('Liste (2).md').includes(root), 'no path of this PC in the note');
    // a name the user typed that Windows refuses is cleaned the same way
    const p3 = await propose({ type: 'note', title: 'Plan', body: 'x' });
    assert.strictEqual((await api('/api/actions/note', 'POST', { id: p3.id, title: 'a<b>|c' })).id, 'a b c');
    assert.match((await api('/api/actions/note', 'POST', { id: (await propose({ type: 'note', title: 'Plan', body: 'x' })).id, title: '' })).error, /titre/);
    // the journal says what was written
    const log = fs.readFileSync(path.join(require(repo + '/lib/items').dataDir(root), 'actions.log.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepStrictEqual(log.filter((x) => x.what === 'note créée').map((x) => x.id), ['Voyages/Hiver/Orcières 2027', 'Liste (2)', 'a b c']);

    // ---------- a plugged folder away from this PC, a folder written in another case ----------
    assert.ok(srv.vault.away.some((m) => m.name === 'Ecole'));
    assert.match((await propose({ type: 'note', title: 'Devoirs', body: 'x', folder: 'ecole/Maths' })).error, /dossier branché/, 'on the other PC, it would be in the plugged folder');
    assert.strictEqual(fs.existsSync(path.join(root, 'ecole')), false);
    const p4 = await propose({ type: 'note', title: 'Matchs', body: '- [ ] Licence', folder: 'sport' });
    const c4 = (await cards()).find((c) => c.id === p4.id);
    assert.deepStrictEqual([c4.folder, c4.target, c4.newFolder], ['Sport', 'Sport/Matchs', false], 'the folder as it is on the disk');
    const s4 = await api('/api/actions/note', 'POST', { id: p4.id });
    assert.strictEqual(s4.id, 'Sport/Matchs');
    assert.deepStrictEqual([...srv.vault.notes.keys()].filter((k) => /matchs$/i.test(k)), ['Sport/Matchs'], 'one note, not two ids');
    const p5 = await propose({ type: 'note', title: 'Calendrier', body: 'x', folder: 'SPORT/Saison 2027' });
    assert.strictEqual((await cards()).find((c) => c.id === p5.id).target, 'Sport/Saison 2027/Calendrier', 'a new folder under one that exists');
    // a file of that name, a link leading out of the folder of notes: not a folder of notes
    fs.writeFileSync(path.join(root, 'Budget'), 'un fichier sans extension');
    assert.match((await propose({ type: 'note', title: 'T', body: 'x', folder: 'budget/2027' })).error, /« Budget » est un fichier ou un raccourci/);
    const outside = fs.mkdtempSync(path.join(scratch, 'note-card-out-'));
    let linked = true;
    try { fs.symlinkSync(outside, path.join(root, 'Lien'), 'junction'); } catch { linked = false; } // not allowed on some systems
    if (linked) {
      assert.match((await propose({ type: 'note', title: 'T', body: 'x', folder: 'Lien' })).error, /raccourci/);
      assert.deepStrictEqual(fs.readdirSync(outside), [], 'nothing written out of the folder of notes');
    }

    // ---------- a long note: up to 100 000 characters, accents included; beyond, a message ----------
    const long = await propose({ type: 'note', title: 'Long', body: 'é'.repeat(99000) });
    assert.strictEqual(long.status, 200);
    assert.match((await propose({ type: 'note', title: 'Trop', body: 'é'.repeat(100001) })).error, /trop longue/);
    const huge = await propose({ type: 'note', title: 'Énorme', body: 'é'.repeat(300000) });
    assert.deepStrictEqual([huge.status, /trop gros/.test(huge.error)], [400, true], 'a body too large is answered, not cut');
    // a route with no catch of its own: 413 in French, the connection is not cut
    const big = await api('/api/deduce/trusted', 'POST', { domains: ['x'.repeat(100 * 1024)] });
    assert.deepStrictEqual([big.status, /trop gros/.test(big.error)], [413, true]);
    assert.strictEqual((await api('/api/actions?chat=c1')).status, 200, 'the server answers after it');
    console.log('note card: OK');
  } catch (err) { console.error(err); process.exitCode = 1; }
  srv.close(); srv.server.closeAllConnections?.();
  process.exit(process.exitCode || 0); // close() leaves the server's background timers running
})();
