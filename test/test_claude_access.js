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
  assert.strictEqual(arg(args, '--tools'), 'Read', mode + ' : un seul outil intégré, la lecture');
  const allowed = arg(args, '--allowedTools').split(',');
  assert.deepStrictEqual(allowed.filter((t) => !own(t)), [], mode + ' : rien d\'autre que les outils de Cortex et la lecture du dossier de notes');
  const servers = Object.keys(JSON.parse(fs.readFileSync(arg(args, '--mcp-config'), 'utf8')).mcpServers);
  assert.deepStrictEqual(servers, ['cortex'], mode + ' : un seul serveur MCP');
}
// le web, seulement quand l'utilisateur l'a activé, et sur ses sites
const web = claude.buildArgs({ vault, chatId: 'c', web: { enabled: true, sites: ['caf.fr'] } });
assert.strictEqual(arg(web, '--tools'), 'Read,WebSearch,WebFetch');
assert.deepStrictEqual(arg(web, '--allowedTools').split(',').filter((t) => !own(t) && t !== 'WebSearch' && !/^WebFetch\(domain:[a-z0-9.*-]+\)$/.test(t)), [], 'avec le web : la recherche et les sites choisis, rien de plus');

// les résumés sans outil (faits tirés des mails) : aucun outil, aucun serveur
const plain = claude.completeArgs({ system: 's' });
assert.strictEqual(arg(plain, '--tools'), '');
assert.ok(plain.includes('--strict-mcp-config') && !plain.includes('--mcp-config') && !plain.includes('--allowedTools'));

// le serveur donne bien cet environnement au terminal intégré (server.js et ses routes, lib/routes/)
const server = require('./env').serverText();
assert.match(server, /term\.start\(\{ cwd, cols, rows, env: aiClaude\.termEnv\(\) \}\)/);

console.log('claude access OK');
