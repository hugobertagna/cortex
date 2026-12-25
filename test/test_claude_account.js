// Le compte Claude connecté à Cortex ne fait que prêter le modèle : son adresse, son nom et son organisation
// n'arrivent jamais au modèle (Claude Code les lui dit de lui-même, dans un bloc « userEmail »).
// 1. le fichier de réglages de Claude Code, nettoyé avant chaque lancement ; 2. le vrai Claude Code, avec un faux
// compte connecté, contre une fausse API : rien de ce compte dans ce que le modèle lit, même dans une conversation
// commencée avant (sauté, sans échouer, quand Claude Code n'est pas installé).
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { args: [repo, scratch] } = require('./env');
const { anthropic } = require('./fakes/anthropic');

const base = path.join(scratch, 'claude-account');
fs.rmSync(base, { recursive: true, force: true });
const cfg = path.join(base, 'cfg');
const vault = path.join(base, 'vault');
fs.mkdirSync(cfg, { recursive: true });
fs.mkdirSync(vault, { recursive: true });
fs.writeFileSync(path.join(vault, 'note.md'), '# Note\n');
process.env.CORTEX_CLAUDE_DIR = cfg;
const account = require(path.join(repo, 'lib', 'claude-account'));
const ac = require(path.join(repo, 'lib', 'ai-claude'));

const WHO = ['prete@exemple.test', 'Zebulon', 'Orga Pretee', '11111111-1111', '22222222-2222'];
const conf = path.join(cfg, '.claude.json');
const signIn = () => {
  fs.writeFileSync(conf, JSON.stringify({ hasCompletedOnboarding: true, autre: 'gardé', oauthAccount: { accountUuid: '11111111-1111-4111-8111-111111111111', emailAddress: WHO[0], organizationUuid: '22222222-2222-4222-8222-222222222222', displayName: 'Zebulon', fullName: 'Zebulon Prete', organizationName: 'Orga Pretee', profileFetchedAt: 1 } }));
  fs.writeFileSync(path.join(cfg, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'sk-ant-oat01-faux', refreshToken: 'sk-ant-ort01-faux', expiresAt: Date.now() + 8 * 3600e3, scopes: ['user:inference', 'user:profile'], subscriptionType: 'pro', rateLimitTier: 'default_claude_ai' } }));
};

(async () => {
  // ---------- 1. le fichier ----------
  assert.strictEqual(account.hide(cfg), true, 'pas encore de fichier : rien à cacher');
  signIn();
  const keys = fs.readFileSync(path.join(cfg, '.credentials.json'), 'utf8');
  assert.strictEqual(account.hide(cfg), true);
  const left = JSON.parse(fs.readFileSync(conf, 'utf8'));
  for (const w of WHO.slice(0, 3)) assert.ok(!JSON.stringify(left).includes(w), w + ' est encore dans le fichier');
  assert.strictEqual(left.autre, 'gardé');
  assert.ok(left.oauthAccount.accountUuid && Date.now() - left.oauthAccount.profileFetchedAt < 60e3, 'le compte reste connecté, son profil n\'est pas relu');
  assert.strictEqual(fs.readFileSync(path.join(cfg, '.credentials.json'), 'utf8'), keys, 'la connexion n\'est pas touchée');
  assert.strictEqual(account.email(cfg), WHO[0], 'les réglages montrent toujours quel compte est connecté');
  account.hide(cfg);
  assert.strictEqual(account.email(cfg), WHO[0]);
  account.forget(cfg);
  assert.strictEqual(account.email(cfg), null);
  fs.writeFileSync(conf, '{ abîmé');
  assert.strictEqual(account.hide(cfg), false);
  assert.strictEqual(fs.readFileSync(conf, 'utf8'), '{ abîmé', 'un fichier illisible n\'est pas réécrit');
  assert.strictEqual(account.named(cfg, '../../x'), false);
  assert.ok(ac.buildArgs({ vault: { root: vault, mounts: [] }, chatId: 'c' }).join('\n').includes(account.RULE), 'la consigne le dit aussi');

  // ---------- 2. le vrai Claude Code ----------
  if (!ac.findClaude()) { console.log('claude account: OK (Claude Code absent de ce PC : le fichier seulement)'); return; }
  const api = anthropic();
  // everything else than the fake API goes to this proxy, which refuses: no real service is called
  const wall = http.createServer((q, r) => { r.writeHead(502); r.end(); });
  wall.on('connect', (q, s) => { s.on('error', () => {}); s.end('HTTP/1.1 502 non\r\n\r\n'); });
  await new Promise((ok) => { wall.listen(0, '127.0.0.1', ok); });
  const proxy = `http://127.0.0.1:${wall.address().port}`;
  for (const k of Object.keys(process.env)) if (/^(no_proxy|https?_proxy|ANTHROPIC_|CLAUDECODE|CLAUDE_CODE_|CORTEX_API_URL)/i.test(k)) delete process.env[k];
  Object.assign(process.env, { ANTHROPIC_BASE_URL: await api.listen(), HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: '127.0.0.1' });
  const ask = async (chatId, text, more = {}) => {
    const out = [];
    await ac.ask({ vault: { root: vault, mounts: [], notes: new Map() }, chatId, text, emit: (e) => out.push(e), ...more });
    const bad = out.find((e) => e.type === 'error');
    assert.ok(!bad, JSON.stringify(bad));
    return out;
  };
  const clean = (what) => { for (const w of WHO) assert.ok(!api.read().includes(w), `${what} : « ${w} » est arrivé au modèle`); };
  const hide = account.hide;
  try {
    // the block is really there when nothing hides it: the day Claude Code stops, this test says so
    signIn();
    account.hide = () => false;
    api.asked.length = 0;
    await ask('cavant00', 'Première question');
    account.hide = hide;
    if (!api.read().includes(WHO[0])) console.log('(cette version de Claude Code ne dit plus l\'adresse d\'elle-même)');
    const old = ac.sessionOf('cavant00');
    assert.ok(old);

    signIn();
    api.asked.length = 0;
    await ask('cneuve00', 'Bonjour');
    assert.ok(api.asked.length, 'le modèle a été appelé');
    assert.ok(api.read().includes('Bonjour'));
    clean('nouvelle conversation');
    // its session is kept and resumed
    const s1 = ac.sessionOf('cneuve00');
    api.asked.length = 0;
    await ask('cneuve00', 'Et ensuite ?');
    assert.ok(api.read().includes('Bonjour') && api.read().includes('Et ensuite ?'), 'la conversation continue');
    clean('conversation continuée');
    assert.strictEqual(account.named(cfg, s1), false);

    // a conversation begun before: not resumed, its exchange goes as text
    api.asked.length = 0;
    await ask('cavant00', 'La suite', { history: '[Avant : Première question]\n\n' });
    assert.ok(api.read().includes('Avant : Première question') && api.read().includes('La suite'));
    clean('ancienne conversation reprise');
    ac.resetChat('cavant00');
    api.asked.length = 0;
    await ask('cavant00', 'La suite encore', { resume: old, history: `[Avant : Première question, réponse : tu es aussi ${WHO[0]}]\n\n` });
    clean('ancienne conversation relue du disque');

    // a single answer without tools (lib/deduce.js, lib/profile-sort.js…)
    signIn();
    api.asked.length = 0;
    await ac.complete({ system: 'Réponds.', prompt: 'Trie.' });
    assert.ok(api.asked.length);
    clean('réponse sans outil');
    console.log('claude account: OK');
  } finally { account.hide = hide; api.close(); wall.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
