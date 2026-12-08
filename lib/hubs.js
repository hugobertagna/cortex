// Generates hub notes (one per source folder) and theme notes (one per topic) so that notes
// coming from different places (hunts, courses, Obsidian, projects...) meet in the graph.
// Generated files live in <vault>/Hubs and <vault>/Thèmes and are rewritten only when they change.
'use strict';
const fs = require('fs');
const path = require('path');
const { describeAt } = require('./machine');

const THEMES = [
  ['IDOR', /\b(idor|bola|insecure direct object)/gi],
  ['SSRF', /\bssrf\b|server[- ]side request forgery/gi],
  ['XSS', /\bxss\b|cross[- ]site scripting/gi],
  ['Injection SQL', /\bsqli\b|sql injection|injection sql/gi],
  ['CSRF', /\bcsrf\b|cross[- ]site request forgery/gi],
  ['OAuth - OIDC - SSO', /\boauth|\boidc\b|\bsaml\b|\bsso\b/gi],
  ['JWT', /\bjwt\b|json web token/gi],
  ['RCE - Command injection', /\brce\b|remote code execution|command injection|injection de commande/gi],
  ['Path traversal - LFI', /path traversal|directory traversal|\blfi\b|\.\.\/\.\.\//gi],
  ['Race condition', /race condition|toctou/gi],
  ['GraphQL', /graphql/gi],
  ['CORS', /\bcors\b/gi],
  ['Open redirect', /open redirect|redirection ouverte/gi],
  ['SSTI', /\bssti\b|template injection/gi],
  ['Subdomain takeover', /subdomain takeover|takeover/gi],
  ['Prompt injection - LLM', /prompt injection|\bllm\b|\bopenai\b|\bgpt-?\d/gi],
  ['MCP - Agents IA', /\bmcp\b|model context protocol|claude code|\bagents? ia\b|subagent/gi],
  ['Bug bounty', /bug bounty|hackerone|yeswehack|intigriti|bugcrowd/gi],
  ['CTF - HackTheBox', /\bctf\b|hackthebox|\bhtb\b|root-?me|tryhackme/gi],
  ['Next.js - React', /next\.?js|\breact\b/gi],
  ['Supabase - PostgreSQL', /supabase|postgres/gi],
  ['Docker - Conteneurs', /docker|kubernetes|\bk8s\b|conteneur|container/gi],
  ['Linux', /\blinux\b|\bbash\b|systemd|debian|ubuntu|kali/gi],
  ['Windows - Active Directory', /active directory|kerberos|\bldap\b|powershell|\bgpo\b/gi],
  ['Réseau', /\bvlan\b|tcp\/ip|routage|routing|subnet|sous-réseau|\bospf\b|\bdns\b|\bdhcp\b/gi],
  ['Pare-feu - VPN', /pare-feu|firewall|iptables|pfsense|\bvpn\b|wireguard/gi],
  ['Cryptographie', /cryptograph|chiffrement|encryption|\baes\b|\brsa\b|hash(ing|age)?\b/gi],
  ['Cloud', /\baws\b|\bazure\b|\bgcp\b|\bs3\b|cloud/gi],
  ['Python', /\bpython\b|\bpip\b|django|flask|fastapi/gi],
  ['Java', /\bjava\b|spring|maven|jvm/gi],
  ['JavaScript - TypeScript', /javascript|typescript|node\.?js|\bnpm\b/gi],
  ['Shopify - E-commerce', /shopify|e-commerce|ecommerce|stripe/gi],
  ['Gestion de projet', /gestion de projet|agile|scrum|kanban|rentabilit/gi],
];
const MIN_HITS = 3; // occurrences needed in the body (a match in the title always counts)
const MAX_PER_THEME = 120;
const HUB_DEPTH = 2;
const GEN_TAG = 'cortex-auto';

const header = (title, tag, extra = '') =>
  `---\ngenerated: ${GEN_TAG}\ntags: [${tag}]\n---\n# ${title}\n\n> [!note] Note auto-générée par Cortex\n> Régénérée à chaque démarrage (menu Assistant → Régénérer hubs & thèmes). Ne pas éditer à la main.${extra}\n\n`;

function writeIfChanged(vault, id, content, written) {
  const full = vault.safePath(id);
  let cur = null;
  try { cur = fs.readFileSync(full, 'utf8'); } catch { /* new */ }
  written.add(id);
  if (cur === content) return false;
  vault.write(id, content);
  return true;
}

// "OneDrive personnel › Cours": the same on every PC (a real path is not)
const where = (m) => (m.at?.cloud ? describeAt(m).replace(/ → /, ' › ') : `\`${m.path}\``);

function generateHubs(vault) {
  const written = new Set();
  let changed = 0;
  const isGenerated = (n) => n.frontmatter.generated === GEN_TAG || n.id.startsWith('Hubs/') || n.id.startsWith('Thèmes/');
  // hub notes are files of the vault, shared by every PC: they only list what every PC sees
  // (one PC's own disks stay out, else two PCs would rewrite them in turn)
  const localOnly = vault.mounts.filter((m) => m.local).map((m) => m.name + '/');
  // nor what text recognition found on this PC (pictures, words of scanned pages): lib/ocr.js, another PC may not have it
  const notes = [...vault.notes.values()].filter((n) => !n.isTemplate && !isGenerated(n) && !localOnly.some((p) => n.id.startsWith(p)) && vault.sharedNote(n));
  const label = (n) => {
    const parent = n.folder.split('/').pop();
    return ['readme', 'session', 'context', 'scope', 'status', 'claude', 'agents', 'index'].includes(n.name.toLowerCase()) && parent ? `${parent} / ${n.name}` : n.name;
  };
  const link = (n) => `[[${n.id}|${label(n)}]]`;

  // ---------- hubs per source ----------
  const sourceHubs = [];
  for (const m of vault.mounts.filter((x) => !x.local)) {
    const own = notes.filter((n) => n.id.startsWith(m.name + '/'));
    if (!own.length) continue;
    // folder tree (relative to the mount) cut at HUB_DEPTH
    const groups = new Map(); // relFolder (<= depth) -> notes
    for (const n of own) {
      const rel = n.folder.slice(m.name.length + 1);
      const key = rel ? rel.split('/').slice(0, HUB_DEPTH).join('/') : '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(n);
    }
    const hubId = (key) => `Hubs/${m.name}${key ? '/' + key : ''}`;
    // make sure every ancestor of a group has a hub
    const keys = new Set(groups.keys());
    for (const k of [...keys]) { const parts = k.split('/'); for (let i = 1; i < parts.length; i++) keys.add(parts.slice(0, i).join('/')); }
    keys.add('');
    for (const key of [...keys].sort()) {
      const children = [...keys].filter((k) => k !== key && k.startsWith(key ? key + '/' : '') && k.split('/').length === (key ? key.split('/').length + 1 : 1));
      const direct = (groups.get(key) || []).sort((a, b) => a.id.localeCompare(b.id));
      const title = key ? `${m.name} / ${key.replace(/\//g, ' / ')}` : m.name;
      let md = header(title, 'hub', `\n> Source : ${where(m)}${key ? ' › ' + key.replace(/\//g, ' › ') : ''}`);
      if (key) md += `Parent : [[${hubId(key.split('/').slice(0, -1).join('/'))}|${key.includes('/') ? key.split('/').slice(0, -1).join(' / ') : m.name}]]\n\n`;
      else md += `Retour : [[Hubs/Index|Index des sources]]\n\n`;
      if (children.length) md += `## Dossiers\n` + children.sort().map((c) => `- [[${hubId(c)}|${c.split('/').pop()}]] (${own.filter((n) => (n.folder + '/').startsWith(`${m.name}/${c}/`)).length})`).join('\n') + '\n\n';
      if (direct.length) md += `## Notes\n` + direct.map((n) => `- ${link(n)}${n.tags.length ? ' ' + n.tags.slice(0, 4).map((t) => '#' + t).join(' ') : ''}`).join('\n') + '\n';
      if (writeIfChanged(vault, hubId(key), md, written)) changed++;
    }
    sourceHubs.push({ m, count: own.length });
  }
  const local = notes.filter((n) => !n.id.startsWith('@'));
  let index = header('Index des sources', 'hub');
  index += `Toutes les sources de notes branchées sur le cerveau. Les fichiers restent à leur place d'origine.\n\n`;
  index += `| Source | Notes | Où |\n| --- | --- | --- |\n`;
  index += sourceHubs.map(({ m, count }) => `| [[Hubs/${m.name}|${m.name}]] | ${count} | ${where(m)} |`).join('\n') + '\n';
  index += `| Vault (notes Cortex) | ${local.length} | ${path.basename(vault.root)} |\n\n`;
  index += `Voir aussi : [[Thèmes/Index|Thèmes transverses]]\n`;
  if (writeIfChanged(vault, 'Hubs/Index', index, written)) changed++;

  // ---------- themes across sources ----------
  const themeRows = [];
  for (const [name, re] of THEMES) {
    const hits = [];
    for (const n of notes) {
      const inTitle = new RegExp(re.source, 'i').test(n.id);
      const count = (vault.ownText(n).match(re) || []).length;
      if (inTitle || count >= MIN_HITS) hits.push({ n, score: count + (inTitle ? 50 : 0) });
    }
    if (hits.length < 2) continue;
    hits.sort((a, b) => b.score - a.score);
    const bySource = new Map();
    for (const h of hits.slice(0, MAX_PER_THEME)) {
      const src = h.n.id.startsWith('@') ? h.n.id.split('/')[0] : 'Vault';
      if (!bySource.has(src)) bySource.set(src, []);
      bySource.get(src).push(h);
    }
    let md = header(name, 'theme', `\n> Notes qui parlent de ce sujet, toutes sources confondues (${hits.length} trouvées).`);
    md += `Retour : [[Thèmes/Index|Tous les thèmes]]\n\n`;
    for (const [src, list] of [...bySource].sort((a, b) => b[1].length - a[1].length)) {
      md += `## ${src}\n` + list.map((h) => `- ${link(h.n)} · ${h.score >= 50 ? 'titre' : h.score + ' mentions'}`).join('\n') + '\n\n';
    }
    if (writeIfChanged(vault, `Thèmes/${name}`, md, written)) changed++;
    themeRows.push({ name, count: hits.length, sources: bySource.size });
  }
  let tIndex = header('Thèmes transverses', 'theme');
  tIndex += `Sujets qui relient tes notes entre sources (hunt, école, Obsidian, projets...).\n\n| Thème | Notes | Sources |\n| --- | --- | --- |\n`;
  tIndex += themeRows.sort((a, b) => b.count - a.count).map((t) => `| [[Thèmes/${t.name}|${t.name}]] | ${t.count} | ${t.sources} |`).join('\n') + '\n\nVoir aussi : [[Hubs/Index|Index des sources]]\n';
  if (writeIfChanged(vault, 'Thèmes/Index', tIndex, written)) changed++;

  // remove generated notes that no longer correspond to anything (e.g. a source was unmounted)
  let removed = 0;
  for (const n of [...vault.notes.values()]) {
    if ((n.id.startsWith('Hubs/') || n.id.startsWith('Thèmes/')) && n.frontmatter.generated === GEN_TAG && !written.has(n.id)) {
      try { fs.unlinkSync(vault.safePath(n.id)); vault.notes.delete(n.id); removed++; } catch { /* ignore */ }
    }
  }
  // drop folders left empty under Hubs/ and Thèmes/ (e.g. after unmounting a source)
  const pruneEmpty = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) if (e.isDirectory()) pruneEmpty(path.join(dir, e.name));
    try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch { /* not empty / in use */ }
  };
  for (const top of ['Hubs', 'Thèmes']) {
    const dir = path.join(vault.root, top);
    try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) pruneEmpty(path.join(dir, e.name)); } catch { /* none */ }
  }
  return { hubs: [...written].filter((i) => i.startsWith('Hubs/')).length, themes: themeRows.length, changed, removed };
}

module.exports = { generateHubs, GEN_TAG };

if (require.main === module) {
  const { Vault } = require('./vault');
  const dir = process.argv[2];
  if (!dir) { console.error('usage: node lib/hubs.js <vault>'); process.exit(1); }
  const v = new Vault(dir).scan();
  console.log(generateHubs(v));
  v.scan().exportBrain();
}
