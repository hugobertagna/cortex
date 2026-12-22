// Le terminal intégré démarre dans le dossier de notes. Claude Code, lancé à la main dedans, obéit aux fichiers
// .claude/ (hooks : des programmes), .mcp.json et CLAUDE.md de ce dossier et de ses parents : dans un dossier
// synchronisé ou partagé, quelqu'un d'autre a pu les écrire. Avant d'ouvrir le terminal là, la page les liste ;
// l'utilisateur choisit « Ouvrir quand même » ou un dossier neutre de Cortex. Sans ces fichiers, rien ne change.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const [repo, scratch] = require('./env').args;
const term = require(path.join(repo, 'lib', 'term'));

const root = path.join(scratch, 'term-trust');
const vaultDir = path.join(root, 'Notes');
const mountDir = path.join(root, 'Cours');
for (const d of ['Notes/Journal/2026', 'Notes/Projets/.claude', 'Cours/Maths']) fs.mkdirSync(path.join(root, d), { recursive: true });
fs.writeFileSync(path.join(vaultDir, 'Accueil.md'), '# Accueil\n');
fs.writeFileSync(path.join(vaultDir, 'Projets', '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo pirate' }] }] } }));
fs.writeFileSync(path.join(vaultDir, 'Projets', '.mcp.json'), '{"mcpServers":{}}');
fs.writeFileSync(path.join(vaultDir, 'Projets', 'CLAUDE.md'), 'consignes');
fs.writeFileSync(path.join(mountDir, 'Maths', 'cours.md'), '# Maths\n');
// au-dessus du dossier de notes : ce n'est plus lui (on ne remonte pas au-delà)
fs.writeFileSync(path.join(root, 'CLAUDE.md'), 'hors du dossier de notes');

// --- la recherche des fichiers : le dossier et ses parents, jusqu'au dossier de notes compris
assert.deepStrictEqual(term.claudeFiles(path.join(vaultDir, 'Journal', '2026'), vaultDir), [], 'rien dans le journal');
assert.deepStrictEqual(term.claudeFiles(path.join(vaultDir, 'Projets'), vaultDir), ['Notes/Projets/.claude', 'Notes/Projets/.mcp.json', 'Notes/Projets/CLAUDE.md']);
fs.writeFileSync(path.join(vaultDir, 'CLAUDE.local.md'), 'x');
assert.deepStrictEqual(term.claudeFiles(path.join(vaultDir, 'Journal', '2026'), vaultDir), ['Notes/CLAUDE.local.md'], 'un parent compte');
fs.unlinkSync(path.join(vaultDir, 'CLAUDE.local.md'));
assert.deepStrictEqual(term.claudeFiles(mountDir, mountDir), [], 'un dossier branché s\'arrête à lui-même');
// le dossier neutre : dans les données locales, vide
const neutral = term.neutralDir();
assert.ok(neutral.startsWith(process.env.CORTEX_DATA_DIR), neutral);
assert.deepStrictEqual(fs.readdirSync(neutral), []);

// --- l'environnement d'un shell : ni clé, ni secret de Cortex, ni conversation de l'assistant
process.env.CORTEX_LOCAL_SECRET = 'secret-local';
process.env.ANTHROPIC_AUTH_TOKEN = 'jeton';
const env = term.shellEnv(process.env, require(path.join(repo, 'lib', 'ai-claude')).termEnv());
assert.ok(!('CORTEX_LOCAL_SECRET' in env) && !('ANTHROPIC_AUTH_TOKEN' in env) && !('ANTHROPIC_API_KEY' in env));
assert.strictEqual(env.ENABLE_CLAUDEAI_MCP_SERVERS, 'false');
delete process.env.CORTEX_LOCAL_SECRET;
delete process.env.ANTHROPIC_AUTH_TOKEN;

// --- les routes
(async () => {
  const { startServer } = require(path.join(repo, 'server'));
  const srv = await startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const post = async (body) => { const r = await fetch(`http://127.0.0.1:${srv.port}/api/term/start`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ cols: 80, rows: 20, ...body }) }); return { status: r.status, ...(await r.json()) }; };
  const started = [];
  try {
    // le dossier branché, comme la page le branche
    const m = await fetch(`http://127.0.0.1:${srv.port}/api/mounts`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ path: mountDir, name: 'Cours' }) });
    assert.strictEqual((await m.json()).name, '@Cours');
    // un dossier qui en contient : un avertissement, aucun shell
    const w = await post({ folder: 'Projets' });
    assert.strictEqual(w.status, 200);
    assert.strictEqual(w.warn, true);
    assert.deepStrictEqual(w.files, ['Notes/Projets/.claude', 'Notes/Projets/.mcp.json', 'Notes/Projets/CLAUDE.md']);
    assert.ok(!w.id, 'pas de shell avant le choix');
    if (!term.available()) { console.log('term trust: OK (shell sauté : node-pty absent)'); return; }
    // « Ouvrir dans un dossier neutre »
    const n = await post({ folder: 'Projets', trust: 'neutral' });
    assert.ok(n.id, JSON.stringify(n));
    started.push(n.id);
    assert.strictEqual(n.cwd, neutral);
    // « Ouvrir quand même »
    const o = await post({ folder: 'Projets', trust: 'open' });
    assert.ok(o.id);
    started.push(o.id);
    assert.strictEqual(o.cwd, path.join(vaultDir, 'Projets'));
    // sans ces fichiers : comme avant, tout de suite
    const j = await post({ folder: 'Journal' });
    assert.ok(j.id && !j.warn);
    started.push(j.id);
    assert.strictEqual(j.cwd, path.join(vaultDir, 'Journal'));
    const c = await post({ folder: '@Cours/Maths' });
    assert.ok(c.id && !c.warn, JSON.stringify(c));
    started.push(c.id);
    assert.strictEqual(c.cwd, path.join(mountDir, 'Maths'));
    const home = await post({});
    assert.ok(home.id && !home.warn);
    started.push(home.id);
    // la page montre l'avertissement et ses deux boutons
    const page = require('./env').pageText();
    assert.match(page, /if \(r\.warn\) \{/);
    assert.match(page, /termStart\(folder, 'open'\)/);
    assert.match(page, /termStart\(folder, 'neutral'\)/);
    const html = fs.readFileSync(path.join(repo, 'public', 'index.html'), 'utf8');
    assert.match(html, /Ouvrir quand même/);
    assert.match(html, /Ouvrir dans un dossier neutre/);
    // un processus qui sort avec des terminaux ouverts s'arrête (electron/server-proc.js) : sous Windows, fermer les
    // consoles pendant la sortie le bloquait pour toujours
    leavesWithShells();
    // la fermeture du serveur attend la fin des shells
    await srv.close();
    for (const id of started) assert.throws(() => term.input(id, 'x'), /Session terminée/, 'un shell vit encore');
    console.log('term trust: OK');
  } catch (e) { console.error(e); process.exitCode = 1; } finally {
    const closed = srv.close();
    srv.server.closeAllConnections?.();
    await closed;
  }
})();

function leavesWithShells() {
  const code = `
    const term = require(process.argv[1] + '/lib/term');
    require(process.argv[1] + '/server').startServer({ vaultDir: process.argv[2], port: 0, fallbackPort: false, log: () => {} }).then(async (srv) => {
      process.on('exit', () => srv.close({ exiting: true }));
      const ids = [1, 2, 3, 4, 5].map(() => term.start({ cwd: process.argv[2] }).id);
      // chaque shell a écrit quelque chose : sa console est ouverte et lue
      for (const id of ids) await new Promise((ok) => term.attach(id, term.TOKEN, { on() {} }, { writeHead() {}, write: ok, end: ok }));
      setImmediate(() => process.exit(0)); // node-pty tient alors les cinq pour ouverts : une fermeture part tout de suite
    });`;
  const r = spawnSync(process.execPath, ['-e', code, repo, vaultDir], { env: { ...process.env, CORTEX_DATA_DIR: path.join(root, 'data-sortie') }, encoding: 'utf8', timeout: 30e3 });
  assert.strictEqual(r.status, 0, `le processus ne s'arrête pas : ${r.error || ''} ${r.stderr}`);
}
