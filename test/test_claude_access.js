// L'assistant « compte Claude » n'emprunte au compte que le modèle. Il ne travaille qu'avec ce qui a
// été connecté dans Cortex : ses outils (serveur MCP « cortex »), la lecture des fichiers du dossier
// de notes et des dossiers branchés, le web si l'utilisateur l'a activé. Les connecteurs du compte
// Claude (un Drive, une boîte mail, un agenda, peut-être ceux de quelqu'un d'autre) ne sont jamais chargés.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;

process.env.CORTEX_CLAUDE_DIR = path.join(scratch, 'claude-access');
const claude = require(path.join(repo, 'lib', 'ai-claude'));
const arg = (args, flag) => args[args.indexOf(flag) + 1];

// --- l'environnement de Claude Code : les connecteurs du compte sont coupés, partout
process.env.ENABLE_CLAUDEAI_MCP_SERVERS = 'true'; // même si le PC les réclame
const env = claude.cliEnv();
assert.strictEqual(env.ENABLE_CLAUDEAI_MCP_SERVERS, 'false', 'les connecteurs du compte Claude sont coupés');
assert.strictEqual(env.CLAUDE_CONFIG_DIR, process.env.CORTEX_CLAUDE_DIR, 'la connexion Claude de Cortex, pas celle du PC');
assert.ok(!('ANTHROPIC_API_KEY' in env) && !('ANTHROPIC_AUTH_TOKEN' in env), 'aucune clé de l\'environnement');
const term = claude.termEnv();
assert.strictEqual(term.ENABLE_CLAUDEAI_MCP_SERVERS, 'false', 'le terminal intégré suit la même règle');
assert.strictEqual(term.CLAUDE_CONFIG_DIR, process.env.CORTEX_CLAUDE_DIR);
delete process.env.ENABLE_CLAUDEAI_MCP_SERVERS;

// --- ce que le programme a le droit d'appeler : une liste fermée
const vault = { root: path.join(scratch, 'vault'), mounts: [] };
fs.mkdirSync(vault.root, { recursive: true });
const own = (t) => /^mcp__cortex__[a-z_]+$/.test(t) || /^Read\(\/\/.+\/\*\*\)$/.test(t);
for (const mode of ['chat', 'interview']) {
  const args = claude.buildArgs({ vault, chatId: 'c', mode });
  assert.ok(args.includes('--strict-mcp-config'), mode + ' : seul le serveur MCP de Cortex');
  assert.strictEqual(arg(args, '--permission-mode'), 'dontAsk', mode + ' : ce qui n\'est pas listé est refusé');
  assert.strictEqual(arg(args, '--setting-sources'), '', mode + ' : aucun réglage du PC');
  assert.strictEqual(arg(args, '--tools'), mode === 'chat' ? 'Read' : '', mode + ' : un seul outil intégré, la lecture (aucun pendant l\'entretien)');
  const allowed = arg(args, '--allowedTools').split(',');
  assert.deepStrictEqual(allowed.filter((t) => !own(t)), [], mode + ' : rien d\'autre que les outils de Cortex et la lecture du dossier de notes');
  const servers = Object.keys(JSON.parse(fs.readFileSync(arg(args, '--mcp-config'), 'utf8')).mcpServers);
  assert.deepStrictEqual(servers, ['cortex'], mode + ' : un seul serveur MCP');
}
// le web, seulement quand l'utilisateur l'a activé, et sur ses sites
const web = claude.buildArgs({ vault, chatId: 'c', web: { enabled: true, sites: ['caf.fr'] } });
assert.strictEqual(arg(web, '--tools'), 'Read,WebSearch,WebFetch');
assert.deepStrictEqual(arg(web, '--allowedTools').split(',').filter((t) => !own(t) && t !== 'WebSearch' && !/^WebFetch\(domain:[a-z0-9.*-]+\)$/.test(t)), [], 'avec le web : la recherche et les sites choisis, rien de plus');

// --- la lecture des fichiers : le dossier de notes et les dossiers branchés, jamais les données de Cortex ni les
// secrets du PC, même quand tout le dossier personnel est branché (les refus l'emportent sur les lectures permises)
assert.strictEqual(claude.rulePath('/home/moi/Notes'), '//home/moi/Notes', 'hors Windows : « //chemin », jamais « ///chemin »');
assert.strictEqual(claude.rulePath('C:\\Users\\Moi\\Notes'), '//c/Users/Moi/Notes', 'Windows : « //c/… »');
{
  const os = require('os');
  const guard = require(path.join(repo, 'lib', 'mount-guard'));
  const home0 = process.env.HOME;
  const profile0 = process.env.USERPROFILE;
  const home = path.join(scratch, 'maison');
  process.env.HOME = home; // os.homedir() hors Windows
  if (process.platform === 'win32') process.env.USERPROFILE = home; // et sous Windows
  try {
    for (const d of ['.cortex/data', '.ssh', 'Documents', 'Library/Keychains', 'Library/CloudStorage/GoogleDrive', 'Library/Mail']) fs.mkdirSync(path.join(home, d), { recursive: true });
    fs.writeFileSync(path.join(home, 'Library', 'cookies.db'), 'x');
    assert.strictEqual(os.homedir(), home);
    const deny = (mounts) => arg(claude.buildArgs({ vault: { ...vault, mounts }, chatId: 'c' }), '--disallowedTools').split(',');
    const all = deny([{ name: '@Maison', path: home }]);
    const r = (p) => `Read(${claude.rulePath(path.join(home, p))}/**)`;
    for (const p of ['.cortex', '.claude', '.ssh', '.aws', '.config', '.gnupg', 'AppData', 'Library']) assert.ok(all.includes(r(p)), p + ' refusé');
    assert.ok(all.includes(`Read(${claude.rulePath(path.join(home, '.claude.json'))})`), 'la connexion de Claude Code');
    for (const p of [process.env.CORTEX_DATA_DIR, process.env.CORTEX_CLAUDE_DIR]) assert.ok(all.includes(`Read(${claude.rulePath(p)}/**)`), p);
    assert.ok(arg(claude.buildArgs({ vault: { ...vault, mounts: [{ name: '@Maison', path: home }] }, chatId: 'c' }), '--allowedTools').split(',').includes(`Read(${claude.rulePath(home)}/**)`), 'le dossier branché reste lisible');
    // sans dossier branché aussi
    assert.ok(deny([]).includes(r('.ssh')));
    // un cloud rangé dans ~/Library (iCloud, Google Drive sur macOS) reste lisible, le reste de Library non
    const lib = deny([{ name: '@Drive', path: path.join(home, 'Library', 'CloudStorage', 'GoogleDrive') }]);
    assert.ok(!lib.includes(r('Library')) && !lib.includes(r('Library/CloudStorage')), 'le dossier du cloud reste ouvert');
    assert.ok(lib.includes(r('Library/Keychains')) && lib.includes(r('Library/Mail')) && lib.includes(`Read(${claude.rulePath(path.join(home, 'Library', 'cookies.db'))})`), 'tout le reste de Library est fermé');
    // brancher les données de Cortex ou un dossier de secrets : refusé ; le dossier personnel : permis (les refus ci-dessus le gardent)
    assert.match(guard.mountRefusal(path.join(home, '.cortex', 'data')), /ne se branche pas/);
    assert.match(guard.mountRefusal(path.join(home, '.ssh')), /ne se branche pas/);
    assert.match(guard.mountRefusal(process.env.CORTEX_DATA_DIR), /ne se branche pas/);
    assert.strictEqual(guard.mountRefusal(home), null);
    assert.strictEqual(guard.mountRefusal(path.join(home, 'Documents')), null);
  } finally { process.env.HOME = home0; if (process.platform === 'win32') process.env.USERPROFILE = profile0; }
  assert.match(require('./env').serverText(), /const refused = mountRefusal\(dir\);\s*if \(refused\) return send\(res, 400/, 'la route de branchement refuse');
}

// les résumés sans outil (faits tirés des mails) : aucun outil, aucun serveur
const plain = claude.completeArgs({ system: 's' });
assert.strictEqual(arg(plain, '--tools'), '');
assert.ok(plain.includes('--strict-mcp-config') && !plain.includes('--mcp-config') && !plain.includes('--allowedTools'));

// le serveur donne bien cet environnement au terminal intégré (server.js et ses routes, lib/routes/)
const server = require('./env').serverText();
assert.match(server, /term\.start\(\{ cwd, cols, rows, env: aiClaude\.termEnv\(\) \}\)/);

console.log('claude access OK');
