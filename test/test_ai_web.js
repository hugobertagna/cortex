// The assistant on the web (Claude account engine): free search, page reading limited to known sites.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const W = require(repo + '/lib/web-sites');
const { buildArgs } = require(repo + '/lib/ai-claude');

const dir = fs.mkdtempSync(path.join(scratch, 'web-'));

// defaults: web on, a list of known public sites
assert.deepStrictEqual(W.loadWeb(dir), { enabled: true, sites: W.DEFAULT_SITES });
for (const s of ['service-public.fr', 'caf.fr', 'doctolib.fr']) assert.ok(W.DEFAULT_SITES.includes(s), s);

// sites are bare domain names
assert.strictEqual(W.normalizeSite('https://www.Doctolib.fr/abc?x=1'), 'doctolib.fr');
assert.strictEqual(W.normalizeSite('pas un site'), null);
assert.strictEqual(W.normalizeSite('localhost'), null);
assert.strictEqual(W.normalizeSite(''), null);
// never an address nor a name of this PC or of a local network: Cortex's own server, a box, a NAS
for (const s of ['127.0.0.1', 'http://127.0.0.1:4747/api/notes', '192.168.1.1', '127.1', '0x7f.0x1', '[::1]', 'http://[::1]:4747/', '2001:db8::1', 'https://a@127.0.0.1/',
  'localhost', 'http://localhost:4747', 'cortex.localhost', 'nas.local', 'intranet.internal', 'box.lan', 'x.home.arpa', 'intranet', '127.0.0.1.nip.io', '10-0-0-1.sslip.io']) {
  assert.strictEqual(W.normalizeSite(s), null, s);
}
for (const s of ['caf.fr', 'fr.wikipedia.org', 'service-public.fr', 'sncf-connect.com', 'xn--caf-dma.fr']) assert.strictEqual(W.normalizeSite(s), s);
assert.deepStrictEqual(W.saveWeb(path.join(scratch, 'web-local'), { sites: ['caf.fr', '127.0.0.1', 'localhost:4747', 'nas.local'] }).sites, ['caf.fr'], 'the list keeps public sites only');
assert.ok(W.DEFAULT_SITES.every((s) => W.normalizeSite(s) === s), 'the default list is clean');

// saving normalizes, drops duplicates and invalid entries, keeps the order
const saved = W.saveWeb(dir, { enabled: true, sites: ['caf.fr', 'CAF.fr', 'https://exemple.org/x', 'n importe quoi'] });
assert.deepStrictEqual(saved, { enabled: true, sites: ['caf.fr', 'exemple.org'] });
assert.deepStrictEqual(W.loadWeb(dir), saved);
assert.deepStrictEqual(W.saveWeb(dir, { enabled: false, sites: ['caf.fr'] }).enabled, false);



// Claude Code arguments
const vault = { root: scratch, mounts: [] };
const arg = (args, flag) => args[args.indexOf(flag) + 1];

const on = buildArgs({ vault, chatId: 'c', web: { enabled: true, sites: ['caf.fr'] } });
assert.match(arg(on, '--tools'), /WebSearch/);
assert.match(arg(on, '--tools'), /WebFetch/);
const allowed = arg(on, '--allowedTools').split(',');
assert.ok(allowed.includes('WebSearch'), 'free search');
assert.ok(allowed.includes('WebFetch(domain:caf.fr)'), 'listed site readable');
assert.ok(!allowed.includes('WebFetch'), 'never WebFetch on every site');
assert.ok(!allowed.some((a) => a.startsWith('WebFetch(domain:doctolib')), 'a site removed from the list is not readable');
assert.match(arg(on, '--system-prompt'), /Jamais d'information personnelle/);

const off = buildArgs({ vault, chatId: 'c', web: { enabled: false, sites: ['caf.fr'] } });
assert.strictEqual(arg(off, '--tools'), 'Read');
assert.ok(!off.join(' ').includes('WebFetch'), 'web off: no page reading');
assert.ok(!/Jamais d'information personnelle/.test(arg(off, '--system-prompt')));

const none = buildArgs({ vault, chatId: 'c' });
assert.strictEqual(arg(none, '--tools'), 'Read', 'no web settings: no web');

// the profile still comes after the instructions
const withProfile = buildArgs({ vault, chatId: 'c', profile: '## Qui je suis\n- Moi', web: { enabled: true, sites: [] } });
assert.match(arg(withProfile, '--system-prompt'), /Jamais d'information personnelle[\s\S]*<profil_utilisateur/);

// what the user sees while the assistant works
const { describe } = require(repo + '/lib/ai-claude');
assert.deepStrictEqual(describe('WebSearch', { query: 'APL apprenti 2026' }), { icon: 'search', label: 'Cherche sur le web « APL apprenti 2026 »' });
assert.deepStrictEqual(describe('WebFetch', { url: 'https://www.caf.fr/allocataires/aides?x=1', prompt: 'p' }), { icon: 'read', label: 'Lit la page www.caf.fr' });
assert.deepStrictEqual(describe('WebFetch', { url: 'pas une url' }), { icon: 'read', label: 'Lit une page web' });

// the deduction's call: no tool at all, no MCP server, nothing from the user's settings
const { completeArgs } = require(repo + '/lib/ai-claude');
const ca = completeArgs({ system: 'consigne' });
assert.strictEqual(ca[ca.indexOf('--tools') + 1], '');
assert.ok(ca.includes('--strict-mcp-config'));
assert.ok(!ca.includes('--mcp-config'));
assert.ok(!ca.join(' ').includes('WebSearch') && !ca.join(' ').includes('WebFetch'));
assert.strictEqual(ca[ca.indexOf('--setting-sources') + 1], '');
assert.strictEqual(ca[ca.indexOf('--system-prompt') + 1], 'consigne');
assert.strictEqual(ca[ca.indexOf('--output-format') + 1], 'json');

// interview mode: the assistant may write the user's answers into the profile, and only then
const iv = buildArgs({ vault, chatId: 'c', mode: 'interview' });
assert.ok(arg(iv, '--allowedTools').split(',').includes('mcp__cortex__write_profile'));
assert.ok(!arg(iv, '--disallowedTools').split(',').includes('mcp__cortex__write_profile'));
assert.match(arg(iv, '--system-prompt'), /une seule question à la fois/);
const ch = buildArgs({ vault, chatId: 'c', mode: 'chat' });
assert.ok(!arg(ch, '--allowedTools').split(',').includes('mcp__cortex__write_profile'));
assert.ok(arg(ch, '--disallowedTools').split(',').includes('mcp__cortex__write_profile'));
assert.ok(arg(ch, '--disallowedTools').split(',').includes('mcp__cortex__write_note'));
assert.ok(!/une seule question à la fois/.test(arg(ch, '--system-prompt')));

// review I2: www. and other subdomains of a listed site are readable too (domain:x is an exact host)
assert.deepStrictEqual(W.fetchRules(['caf.fr']), ['WebFetch(domain:caf.fr)', 'WebFetch(domain:*.caf.fr)']);
// review I3: no web during the interview (a page must never be able to write the profile)
const ivw = buildArgs({ vault, chatId: 'c', mode: 'interview', web: { enabled: true, sites: ['caf.fr'] } });
assert.strictEqual(arg(ivw, '--tools'), '', 'not even the files: the interview reads the profile only');
assert.ok(!ivw.join(' ').includes('WebSearch'));

console.log('ai web: OK');
