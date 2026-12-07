#!/usr/bin/env node
// Cortex web server: local-only HTTP API + UI for the Markdown vault.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { exec } = require('child_process');
const { Vault } = require('./lib/vault');
const { generateHubs, GEN_TAG } = require('./lib/hubs');
const ai = require('./lib/ai'); // engine 2: Anthropic API key
const aiClaude = require('./lib/ai-claude'); // engine 1 (preferred): the user's Claude sign-in via Claude Code
const models = require('./lib/models'); // model + effort picker of the assistant
const { Semantic } = require('./lib/semantic'); // search by meaning (local embeddings)
const { isDoc, TYPE_LABEL } = require('./lib/docs'); // Word, Excel, PowerPoint, LibreOffice, .txt/.csv
const { Profile, PROFILE_ID, SECTIONS } = require('./lib/profile'); // "Moi": the user's profile note
const { Accounts } = require('./lib/accounts'); // mail and calendar accounts
const { eventsBetween, dataDir, hasCalendar } = require('./lib/items');
const webSites = require('./lib/web-sites');
const { Deducer } = require('./lib/deduce');
const { Interviews } = require('./lib/interview');
const { Chats, historyText } = require('./lib/chats');
const actionsLib = require('./lib/actions');
const tasksLib = require('./lib/tasks');
const captureLib = require('./lib/capture'); // « Note rapide » of the phone: a line in today's journal
const schoolLib = require('./lib/school');
const remindersLib = require('./lib/reminders');
const flashLib = require('./lib/flashcards');
const School = require('./public/school');
const { Remote, sessionCookie, SESSION_DAYS } = require('./lib/remote');
const places = require('./lib/places'); // "Mes volumes": OneDrive, Google Drive, disks, folders
const machine = require('./lib/machine'); // several PCs: this PC's identity, portable sources
const conflicts = require('./lib/conflicts'); // OneDrive conflict copies ("Note-NOMDUPC.md")
const catalogue = require('./lib/catalogue'); // what each PC has on its own disks, seen from the others
const term = require('./lib/term'); // integrated terminal
const office = require('./lib/office'); // the assistant's right to edit the open Word, Excel or PowerPoint file
const officePdf = require('./lib/office-pdf'); // Word, Excel, PowerPoint -> PDF with the Office program or LibreOffice
const officePreview = require('./lib/office-preview'); // faithful preview of Excel and PowerPoint files (PDF cache of this PC)
const onlyoffice = require('./lib/onlyoffice'); // the Excel / PowerPoint editor: downloaded on demand, served on its own origin
const { explain: explainError } = require('./public/errors.js'); // « fetch failed » -> a sentence in French

// Which engine answers: the Claude account when signed in, else an API key if one is set.
async function aiEngines() {
  const account = await aiClaude.status();
  const api = { configured: ai.isConfigured() };
  const engine = account.loggedIn ? 'account' : api.configured ? 'api' : null;
  return { engine, account, api, model: engine === 'api' ? ai.MODEL : null, models: models.MODELS, efforts: models.EFFORTS, defaults: { model: models.DEFAULT_MODEL, effort: models.DEFAULT_EFFORT } };
}

const PUBLIC = path.join(__dirname, 'public');
const VENDOR = {
  'marked.js': 'node_modules/marked/lib/marked.umd.js',
  'purify.js': 'node_modules/dompurify/dist/purify.min.js',
  'force-graph.js': 'node_modules/force-graph/dist/force-graph.min.js',
  'xterm.js': 'node_modules/@xterm/xterm/lib/xterm.js',
  'xterm.css': 'node_modules/@xterm/xterm/css/xterm.css',
  'addon-fit.js': 'node_modules/@xterm/addon-fit/lib/addon-fit.js',
  '3d-force-graph.js': 'node_modules/3d-force-graph/dist/3d-force-graph.min.js',
  // built by scripts/build-editor.js (npm run build:editor), not shipped in git
  'docx-editor.js': 'public/vendor-built/docx-editor.js',
  'docx-editor.css': 'public/vendor-built/docx-editor.css',
};
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf', '.webmanifest': 'application/manifest+json',
};
const ASSET_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.pdf']);
// content type of an old version of an Office file (/api/history/file)
const OFFICE_TYPES = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
function startServer({ vaultDir, port = 4747, fallbackPort = true, log = console.log, remote = process.env.CORTEX_REMOTE === '1' } = {}) {
  const VAULT_DIR = path.resolve(vaultDir || path.join(__dirname, 'vault'));
  let PORT = Number(port);
  // sources saved as absolute paths (older Cortex) become portable: "OneDrive personnel → X" or "this PC: D:/X"
  try {
    const cfgFile = path.join(VAULT_DIR, '.cortex.json');
    const cfg0 = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    if (machine.upgradeConfig(cfg0)) fs.writeFileSync(cfgFile, JSON.stringify(cfg0, null, 2) + '\n');
  } catch { /* no config yet */ }
  try { machine.publishMachine(VAULT_DIR); } catch (e) { console.error('machine:', e.message); }
  const vault = new Vault(VAULT_DIR).scan();
  const previews = new officePreview.PreviewCache(); // out of the vault: <data dir>/previews
  try { generateHubs(vault); } catch (e) { console.error('hubs:', e.message); }
  vault.exportBrain();
  setTimeout(() => { try { vault.search('cortex-warmup-index'); } catch { /* best effort */ } }, 1500); // build the search index before the first search
  let ALLOWED_HOSTS = new Set();

  // ---------- live updates (SSE) ----------
  const clients = new Set();
  const broadcast = (event) => {
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of clients) res.write(data);
  };

  // ---------- search by meaning (off until the user turns it on) ----------
  const semantic = new Semantic(vault, { onChange: () => broadcast({ type: 'semantic', status: semantic.status() }) });
  vault.semantic = semantic; // the assistant's search_by_meaning tool goes through the vault

  // ---------- "Moi": profile note + facts proposed by the assistant, accepted by the user ----------
  const profile = new Profile(vault);
  const profileChanged = () => broadcast({ type: 'profile', suggestions: profile.suggestions });

  // ---------- connected accounts: Gmail, calendars (synced in the background) ----------
  const accounts = new Accounts(vault, {
    onChange: () => broadcast({ type: 'accounts', accounts: accounts.list() }),
    onItems: (ids) => semantic.notesChanged(ids),
  });
  // Google Drive for the assistant (mcp.js through the routes, lib/ai.js directly): search, and the text of one file. Read only.
  vault.assistantDrive = { search: (query, opts) => accounts.driveSearch(query, opts), read: (ref) => accounts.driveRead(ref), also: (query, opts) => accounts.driveAlso(query, opts) };
  // the text of a mail's attachment, for lib/ai.js (mcp.js goes through /api/mail/attachment/read). Read only.
  vault.assistantMail = { readAttachment: (ref) => accounts.attachmentRead(ref) };
  vault.profileSuggest = (args) => { const r = profile.suggest(args); profileChanged(); return r; };

  // ---------- facts from the mails (off by default, per PC): lib/deduce.js ----------
  const deducer = new Deducer(vault, profile, { dir: dataDir(VAULT_DIR), complete: (o) => aiClaude.complete(o) });
  // the interview "Compléter mon profil": the only chats allowed to write the profile (lib/interview.js)
  const interviews = new Interviews(profile);
  // the conversations with the assistant, kept in the local data to be reopened (lib/chats.js)
  const chats = new Chats(dataDir(VAULT_DIR));
  // the reminders already shown, for every page of this PC (lib/reminders.js Shown)
  const remShown = new remindersLib.Shown(dataDir(VAULT_DIR));
  const chatGen = new Map(); // chatId -> deletions: an answer that ends after its conversation was deleted is not kept
  const chatRuns = new Map(); // chatId -> answers being written (AbortController), stopped by a deletion
  const actions = new actionsLib.Actions();
  const eventBusy = new Set(); // cards being written: a double click never writes the same event (or note) twice
  // tasks added by the assistant: a brake, so that a runaway (or tricked) one cannot flood the list
  const tasksAdded = [];
  const tasksBrake = (now = Date.now(), max = 40) => {
    while (tasksAdded.length && now - tasksAdded[0] > 36e5) tasksAdded.shift();
    return tasksAdded.length < max;
  };
  // what the assistant may do with tasks (mcp.js through the routes, lib/ai.js directly): add one, tick one. Never in the interview.
  vault.assistantTasks = {
    add(t, chat) {
      if (chat && interviews.has(chat)) throw new Error("Pas de tâche pendant l'entretien.");
      if (!tasksBrake()) throw new Error("Beaucoup de tâches ajoutées en une heure : l'utilisateur ajoutera les suivantes lui-même.");
      const task = tasksLib.addTask(vault, t);
      tasksAdded.push(Date.now()); // only what was really written counts
      broadcast({ type: 'tasks' });
      return task;
    },
    toggle(id, done, chat) {
      if (chat && interviews.has(chat)) throw new Error("Pas de tâche pendant l'entretien.");
      const ref = tasksLib.byId(vault, id);
      const out = tasksLib.toggleTask(vault, { ...ref, done });
      broadcast({ type: 'tasks' });
      return { ...out, text: ref.text };
    },
  };
  // what the user let Cortex do (a mail sent, an event changed...): a plain journal, out of the vault
  const actionsLog = (entry) => {
    try {
      fs.mkdirSync(dataDir(VAULT_DIR), { recursive: true });
      fs.appendFileSync(path.join(dataDir(VAULT_DIR), 'actions.log.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
    } catch (e) { console.error('actions log:', e.message); }
  };
  // mode serveur: on with --remote / CORTEX_REMOTE=1, or switched on from the settings (after a restart)
  const remoteAuth = new Remote({ dir: dataDir(VAULT_DIR) });
  const REMOTE_ON = Boolean(remote) || remoteAuth.status().enabled;
  const deduceChanged = () => broadcast({ type: 'deduce', ...deducer.status() });
  const runDeduce = () => {
    const tick = setInterval(deduceChanged, 2000);
    deduceChanged();
    return deducer.run()
      .catch((e) => console.error('deduce:', e.message))
      .finally(() => { clearInterval(tick); deduceChanged(); profileChanged(); });
  };
  accounts.onSynced = () => { if (deducer.dueAfterSync()) runDeduce(); };

  // ---------- shared catalogue: publish this PC's list, read the other PCs' ----------
  const publishCatalogue = () => {
    try { machine.publishMachine(VAULT_DIR, { catalogue: catalogue.buildCatalogue(vault) }); } catch (e) { console.error('catalogue:', e.message); }
  };
  let cardsSig = '';
  const loadRemote = () => {
    try {
      const dir = path.join(VAULT_DIR, '_brain', 'machines');
      let sig = '';
      try { sig = fs.readdirSync(dir).map((f) => { try { return f + ':' + fs.statSync(path.join(dir, f)).mtimeMs; } catch { return f; } }).join('|'); } catch { /* none */ }
      if (sig === cardsSig) return false;
      cardsSig = sig;
      const before = vault.remote.size;
      vault.remote = catalogue.remoteItems(machine.readMachines(VAULT_DIR), machine.thisMachine().id);
      vault._ver = (vault._ver || 0) + 1;
      if (before || vault.remote.size) broadcast({ type: 'change', ids: [] });
      return true;
    } catch (e) { console.error('remote catalogue:', e.message); return false; }
  };
  loadRemote();
  setTimeout(publishCatalogue, Number(process.env.CORTEX_CATALOGUE_DELAY_MS) || 30000).unref?.(); // after PDFs and documents had time to be read (env: tests)
  const catTimer = setInterval(() => { publishCatalogue(); }, 30 * 60 * 1000); // at most every 30 min
  catTimer.unref?.();
  const remoteTimer = setInterval(loadRemote, 60000); // another PC published (OneDrive brought it)
  remoteTimer.unref?.();

  let pending = new Set();
  let flushTimer = null;
  let brainTimer = null;
  const onFsEvent = (base) => (_type, file) => {
    if (!file || !(/\.(md|pdf)$/i.test(file) || isDoc(file))) return;
    const full = path.join(base, file);
    if (base === VAULT_DIR) {
      const rel = file.split(path.sep).join('/');
      if (rel.startsWith('_brain') || rel.startsWith('.') || rel.includes('/.')) return;
    } else if (full === VAULT_DIR || full.startsWith(VAULT_DIR + path.sep) || vault.isIgnored(full)) return;
    pending.add(full);
    clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      const ids = [];
      for (const f of pending) {
        const id = vault.toId(f);
        const isPdf = /\.pdf$/i.test(f);
        const mnt = vault._mountFor(f);
        if (isPdf && mnt && !mnt.pdf) continue; // PDFs turned off for that source
        if (isDoc(f) && mnt && !mnt.docs) continue; // documents turned off for that source
        const before = /\.md$/i.test(f) ? vault.notes.get(id) : null;
        if (before && fs.existsSync(f)) {
          try { if (fs.readFileSync(f, 'utf8') !== before.content) vault.history.snapshot(id, before.content, before.mtime, { force: true, reason: 'external' }); } catch { /* unreadable */ }
        }
        if (/\.(docx|xlsx|pptx|pdf)$/i.test(f) && fs.existsSync(f)) { vault.snapshotExternal(id).catch(() => { /* unreadable */ }); }
        if (fs.existsSync(f)) vault._loadFile(f);
        else vault.notes.delete(id);
        ids.push(id);
      }
      pending = new Set();
      broadcast({ type: 'change', ids });
      semantic.notesChanged(ids);
      clearTimeout(brainTimer);
      brainTimer = setTimeout(() => { try { vault.exportBrain(); } catch (e) { console.error(e); } }, 1500);
    }, 150);
  };
  // PDF text arrives in the background: refresh the UI (debounced) and, after a batch, themes + brain index
  let pdfTimer = null;
  const pdfDone = new Set();
  vault.onPdfText = (id) => {
    pdfDone.add(id);
    semantic.notesChanged([id]);
    clearTimeout(pdfTimer);
    pdfTimer = setTimeout(() => { broadcast({ type: 'change', ids: [...pdfDone] }); pdfDone.clear(); }, 800);
  };
  vault.onPdfBatchDone = () => {
    try { generateHubs(vault); vault.exportBrain(); } catch (e) { console.error('pdf batch:', e.message); }
    broadcast({ type: 'change', ids: [] });
  };

  // Watch the vault and every mounted folder (files stay in place, edits show up live).
  let watchers = [];
  const rewatch = () => {
    watchers.forEach((w) => { try { w.close(); } catch { /* ignore */ } });
    watchers = [VAULT_DIR, ...vault.mounts.map((m) => m.path)].map((dir) => {
      try { return fs.watch(dir, { recursive: true }, onFsEvent(dir)); } catch { return null; }
    }).filter(Boolean);
  };
  rewatch();
  const watcher = { close: () => watchers.forEach((w) => w.close()) };

  // ---------- mounted folders (.cortex.json) ----------
  const CONFIG_PATH = path.join(VAULT_DIR, '.cortex.json');
  const readCfg = () => { try { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch { return {}; } };
  const writeCfg = (cfg) => fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n');
  const countMd = (name) => [...vault.notes.keys()].filter((id) => id.startsWith(name + '/')).length;
  const machineName = (id) => machine.readMachines(VAULT_DIR)[id]?.name || 'un autre PC';
  // sources of this PC (resolved paths) + the ones that are not here (another PC's disk, a OneDrive not signed in)
  const listMounts = () => [
    ...vault.mounts.map((m) => ({ name: m.name, label: m.label, path: m.path, where: machine.describeAt(m), local: m.local, notes: countMd(m.name), exists: true, truncated: Boolean(vault.mountStats?.[m.name]?.truncated) })),
    ...(vault.away || []).map((m) => ({ name: m.name, label: m.label, path: m.where, where: m.at ? machine.describeAt(m) : m.where, exists: false, status: m.status, machine: m.machine ? machineName(m.machine) : null, notes: 0 })),
  ];
  function reloadAll() {
    vault.loadConfig();
    vault.scan();
    try { generateHubs(vault); } catch (e) { console.error('hubs:', e.message); }
    vault.exportBrain();
    rewatch();
    broadcast({ type: 'change', ids: [] });
  }
  function addMount(dir, wantedName, wantedLabel) {
    const full = path.resolve(String(dir || ''));
    let st;
    try { st = fs.statSync(full); } catch { throw new Error('Dossier introuvable : ' + full); }
    if (!st.isDirectory()) throw new Error("Ce n'est pas un dossier");
    const inside = (a, b) => a.toLowerCase() === b.toLowerCase() || a.toLowerCase().startsWith((b.endsWith(path.sep) ? b : b + path.sep).toLowerCase());
    // a source may contain the vault (a whole OneDrive, C:): the vault's own notes are simply left out of it
    if (inside(full, VAULT_DIR) && full.toLowerCase() !== VAULT_DIR.toLowerCase()) throw new Error('Ce dossier est dans le vault : ses notes y sont déjà');
    if (full.toLowerCase() === VAULT_DIR.toLowerCase()) throw new Error("C'est le dossier du vault lui-même");
    const cfg = readCfg();
    cfg.mounts = cfg.mounts || [];
    // compared with the sources as they are on THIS PC (the config also lists other PCs' folders)
    const here = vault.mounts;
    if (here.some((m) => m.path.toLowerCase() === full.toLowerCase())) throw new Error('Ce dossier est déjà branché');
    // sources may be nested (C:\ and the OneDrive inside it, like VS Code roots): each file belongs to the
    // deepest source, so no note is counted twice
    const replaced = [];
    let base = '@' + String(wantedName || path.basename(full)).replace(/[\\/:*?"<>|#^[\]]+/g, '-').replace(/^@/, '').trim();
    if (base === '@') base = '@Dossier';
    let name = base;
    for (let i = 2; cfg.mounts.some((m) => m.name.toLowerCase() === name.toLowerCase()); i++) name = `${base}-${i}`;
    const label = wantedLabel || null;
    // saved by what it is (OneDrive personnel → X, or this PC's D:/X): the other PCs find it too
    cfg.mounts.push({ name, at: machine.toPortable(full), exclude: [], ...(label ? { label } : {}) });
    writeCfg(cfg);
    reloadAll();
    setTimeout(publishCatalogue, 5000);
    return { name, notes: countMd(name), replaced, truncated: Boolean(vault.mountStats?.[name]?.truncated) };
  }
  function removeMount(name) {
    const cfg = readCfg();
    const before = (cfg.mounts || []).length;
    cfg.mounts = (cfg.mounts || []).filter((m) => m.name !== name);
    if (cfg.mounts.length === before) throw new Error('Source inconnue');
    writeCfg(cfg);
    reloadAll();
  }

  // ---------- helpers ----------
  const send = (res, code, body, type = 'application/json') => {
    // an error from a service or the disk (« fetch failed », « EBUSY… ») reaches the page in French
    if (type === 'application/json' && code >= 400 && body && typeof body.error === 'string') {
      const x = explainError(body.error);
      if (x.kind) body = { ...body, error: x.message, ...(x.retry ? { retry: true } : {}) };
    }
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  // too long: the rest is read and dropped, then a 413 the page and the assistant can read (a socket cut
  // before answering is only « fetch failed »); far too long, the connection is cut
  const readBody = (req, limit = 25 * 1024 * 1024) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= limit) chunks.push(c);
      else if (size > limit + 16 * 1024 * 1024) { reject(Object.assign(new Error('Body too large'), { tooBig: true })); req.destroy(); }
    });
    req.on('end', () => {
      if (size > limit) return reject(Object.assign(new Error('Body too large'), { tooBig: true }));
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
  const serveFile = (res, file, extraHeaders = {}) => {
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', ...extraHeaders });
      res.end(buf);
    });
  };
  const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = () => localDate();
  const fillTemplate = (tpl, title, date = today()) => tpl
    .replace(/\{\{\s*title\s*\}\}/g, title)
    .replace(/\{\{\s*date\s*\}\}/g, date)
    .replace(/\{\{\s*time\s*\}\}/g, new Date().toTimeString().slice(0, 5));

  // a new daily note Journal/AAAA-MM-JJ: the template _templates/Journal when there is one (« Note du jour », « Note rapide »)
  const dailyBody = (date) => {
    const t = vault.read('_templates/Journal');
    return t && !t.textStatus ? fillTemplate(t.content, date, date) : `# ${date}\n\n`;
  };

  const noteSummary = (n) => ({ id: n.id, title: n.title, folder: n.folder, tags: n.tags, mtime: n.mtime, isTemplate: n.isTemplate, words: n.words, kind: n.kind || 'md', ...(n.docType ? { docType: n.docType } : {}) });

  // ---------- files next to notes (images, PDFs) ----------
  // Notes from other places (Obsidian, courses...) reference images relative to THEIR folder,
  // or by bare name (Obsidian ![[image.png]]). Resolve them against the note's real folder,
  // then its source root, then by file name anywhere in that source.
  const FILE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.avif', '.pdf']);
  const allowedFile = (full) => vault.allowedFile(full);
  const resolveFile = (fromId, src) => vault.resolveFile(fromId, src);
  function serveVaultFile(res, full) {
    const isPdf = /\.pdf$/i.test(full);
    // PDFs open in the browser's PDF viewer (it cannot run sandboxed); images stay locked down
    const headers = isPdf
      ? { 'Content-Disposition': 'inline', 'Content-Security-Policy': "frame-ancestors 'self'", 'X-Frame-Options': 'SAMEORIGIN', 'Cache-Control': 'no-cache' }
      : { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'Cache-Control': 'max-age=300' };
    return serveFile(res, full, headers);
  }

  // ---------- the Excel / PowerPoint editor (ONLYOFFICE): its own origin on this PC, never in mode serveur ----------
  let ooEditor = null; // the promise of its server, started the first time the page asks for the editor
  const ooStart = () => {
    if (!ooEditor) {
      ooEditor = onlyoffice.startEditorServer({ allowedParents: [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`] })
        .catch((e) => { ooEditor = null; throw e; });
    }
    return ooEditor;
  };
  const ooStatus = async (fromAfar = false) => {
    const st = onlyoffice.status();
    if (fromAfar) return { ...st, available: false, reason: "L'éditeur Excel et PowerPoint ne s'ouvre que sur le PC où Cortex tourne, pas à distance." };
    if (!st.installed) return { ...st, available: true, editorUrl: null };
    try { return { ...st, available: true, editorUrl: (await ooStart()).url }; }
    catch (e) { return { ...st, available: false, reason: "L'éditeur n'a pas pu démarrer : " + e.message }; }
  };
  const OFFICE_MIME = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  const OFFICE_APP = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint' };
  const officeExt = (id) => (/\.(docx|xlsx|pptx)$/i.exec(String(id)) || [])[1]?.toLowerCase() || null;

  // ---------- API ----------
  async function api(req, res, url) {
    const p = url.pathname;
    const q = url.searchParams;
    const m = req.method;

    if (p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('data: {"type":"hello"}\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    // ---------- AI chat ("Demander au cerveau") ----------
    if (p === '/api/ai/status') return send(res, 200, await aiEngines());
    if (p === '/api/ai/login' && m === 'POST') {
      // the page runs this in its integrated terminal (CLAUDE_CONFIG_DIR there = Cortex's own sign-in)
      const cli = aiClaude.findClaude();
      if (!cli) return send(res, 400, { error: 'Claude Code introuvable sur ce PC' });
      const cmd = process.platform === 'win32' ? `& "${cli}" auth login` : `"${cli}" auth login`;
      return send(res, 200, { ok: true, cmd });
    }
    if (p === '/api/ai/update' && m === 'POST') {
      // run in the page's integrated terminal, like the sign-in, so the user sees the update happen
      const cli = aiClaude.findClaude();
      if (!cli) return send(res, 400, { error: 'Claude Code introuvable sur ce PC' });
      return send(res, 200, { ok: true, cmd: process.platform === 'win32' ? `& "${cli}" update` : `"${cli}" update` });
    }
    if (p === '/api/ai/logout' && m === 'POST') {
      await aiClaude.logout();
      return send(res, 200, { ok: true });
    }
    // the assistant on the web: on/off and the sites it may read (this PC's local data)
    if (p === '/api/web' && m === 'GET') return send(res, 200, webSites.loadWeb(dataDir(VAULT_DIR)));
    if (p === '/api/web' && m === 'POST') {
      const b = await readBody(req, 64 * 1024);
      return send(res, 200, webSites.saveWeb(dataDir(VAULT_DIR), { enabled: b.enabled, sites: b.sites }));
    }
    if (p === '/api/ai/reset' && m === 'POST') {
      const { chatId } = await readBody(req);
      ai.resetChat(String(chatId || ''));
      aiClaude.resetChat(String(chatId || ''));
      office.revoke(String(chatId || ''));
      interviews.stop(String(chatId || ''));
      return send(res, 200, { ok: true });
    }
    if (p === '/api/ai/chat' && m === 'POST') {
      const { chatId, text, context, model, effort, useProfile, mode, retry } = await readBody(req, 200 * 1024);
      if (!chatId || typeof text !== 'string' || !text.trim()) return send(res, 400, { error: 'chatId and text required' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' });
      const ctrl = new AbortController();
      res.on('close', () => { if (!res.writableEnded) ctrl.abort(); });
      const id = String(chatId);
      // deleted while this answer is written (DELETE below): it is stopped and never brings the conversation back
      const gen = chatGen.get(id) || 0;
      if (!chatRuns.has(id)) chatRuns.set(id, new Set());
      chatRuns.get(id).add(ctrl);
      try {
        // the turn as the page shows it, kept with the conversation (lib/chats.js): the text (a new paragraph after a
        // step, like public/app/assistant.js), the steps, what was read, the error said in French
        const turn = { q: text.slice(0, 20000), a: '', steps: [], sources: [], error: null, stopped: false, wrote: false };
        let brk = false;
        const emit = (ev) => {
          if (ev.type === 'text' && ev.delta) {
            if (brk && turn.a.trim()) turn.a = turn.a.replace(/\s*$/, '\n\n');
            brk = false;
            turn.a += ev.delta;
          } else if (ev.type === 'tool') {
            brk = true;
            if (ev.write) turn.wrote = true;
            turn.steps.push({ label: ev.label, ...(ev.id ? { id: ev.id } : {}) });
          } else if (ev.type === 'tool_error') turn.steps.push({ label: ev.label, err: ev.message });
          else if (ev.type === 'sources') turn.sources = ev.items || (ev.ids || []).map((x) => ({ kind: 'note', id: x, label: String(x).split('/').pop() }));
          else if (ev.type === 'error') turn.error = ev.message;
          else if (ev.type === 'done' && ev.aborted) turn.stopped = true;
          if (!res.writableEnded) res.write(`data: ${JSON.stringify(ev)}\n\n`);
        };
        const ctxNote = typeof context?.note === 'string' ? vault.notes.get(context.note) : null;
        // the right to edit follows the file open in Cortex: the .docx, .xlsx or .pptx sent with this message, otherwise none
        if (ctxNote && ctxNote.kind === 'doc' && /\.(docx|xlsx|pptx)$/i.test(ctxNote.file)) office.grant(id, ctxNote.id);
        else office.revoke(id);
        const { engine } = await aiEngines();
        // an interview lasts as long as the page asks in its mode: a question sent as a plain chat (a kept conversation
        // reopened, the phone) only ever drops its rights, never gets them
        if (mode === 'interview') interviews.start(id);
        else interviews.stop(id);
        const chatMode = interviews.has(id) ? 'interview' : 'chat';
        // a conversation reopened (or Cortex restarted since): each engine gets it back from the disk; never the interview
        const kept = chatMode === 'chat' ? chats.history(id) : [];
        const args = { vault, chatId: id, text: text.slice(0, 20000), context, emit, signal: ctrl.signal, model: models.getModel(model).id, effort: models.getEffort(effort), profile: useProfile === false ? null : profile.promptText() };
        if (engine === 'account') await aiClaude.ask({ ...args, web: webSites.loadWeb(dataDir(VAULT_DIR)), mode: chatMode, resume: chatMode === 'chat' ? chats.session(id) : null, history: historyText(kept) });
        else if (engine === 'api') await ai.ask({ ...args, history: kept });
        else emit({ type: 'error', code: 'login', message: 'Connecte-toi avec ton compte Claude pour utiliser l\'assistant.' });
        if ((chatGen.get(id) || 0) !== gen) { ai.resetChat(id); aiClaude.resetChat(id); } // deleted meanwhile: nothing comes back
        else if (engine && chatMode === 'chat') {
          // « Réessayer » (retry): the failed answer to the same question is replaced, as on the page
          try { chats.record(id, turn, { session: engine === 'account' ? aiClaude.sessionOf(id) : null, retry: retry === true }); } catch (e) { console.error('[chats]', e.message); }
        }
      } finally {
        chatRuns.get(id)?.delete(ctrl);
        if (!chatRuns.get(id)?.size) chatRuns.delete(id);
      }
      res.end();
      return;
    }
    // the conversations kept (lib/chats.js): listed, reopened, deleted by the user only
    if (p === '/api/ai/chats' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne relit pas les conversations." });
      return send(res, 200, { chats: chats.list({ q: String(q.get('q') || '').slice(0, 200), limit: Number(q.get('limit')) || 60 }) });
    }
    if (p === '/api/ai/chat' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne relit pas les conversations." });
      const c = chats.get(String(q.get('id') || ''));
      if (!c) return send(res, 404, { error: 'Conversation introuvable : elle a peut-être été supprimée.' });
      const { session, ...shown } = c; // the Claude session id stays on the server
      return send(res, 200, shown);
    }
    if (p === '/api/ai/chat' && m === 'DELETE') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur supprime une conversation." });
      const id = String(q.get('id') || '');
      // an answer still being written for it stops, and is not kept when it ends (POST above)
      chatGen.set(id, (chatGen.get(id) || 0) + 1);
      for (const c of chatRuns.get(id) || []) c.abort();
      ai.resetChat(id); aiClaude.resetChat(id); office.revoke(id); interviews.stop(id);
      return send(res, 200, { ok: true, removed: chats.remove(id) });
    }
    if (p === '/api/mounts' && m === 'GET') return send(res, 200, listMounts());
    // this PC and the others sharing the vault
    if (p === '/api/machines' && m === 'GET') {
      const me = machine.thisMachine();
      const all = machine.readMachines(VAULT_DIR);
      return send(res, 200, { me: { id: me.id, name: me.name, hostname: me.hostname }, machines: Object.values(all).map((x) => ({ id: x.id, name: x.name, hostname: x.hostname, lastSeen: x.lastSeen, me: x.id === me.id, files: x.catalogue?.count ?? null })) });
    }
    // OneDrive conflict copies of the vault's notes
    const hostnames = () => Object.values(machine.readMachines(VAULT_DIR)).map((x) => x.hostname);
    if (p === '/api/conflicts' && m === 'GET') return send(res, 200, conflicts.findConflicts(vault, hostnames()));
    if (p === '/api/conflicts/one' && m === 'GET') {
      const c = conflicts.findConflicts(vault, hostnames()).find((x) => x.id === q.get('id'));
      if (!c) return send(res, 404, { error: 'Conflit introuvable' });
      const a = vault.notes.get(c.original).content;
      const b = vault.notes.get(c.id).content;
      return send(res, 200, { ...c, originalContent: a, copyContent: b, draft: conflicts.mergeDraft(a, b) });
    }
    if (p === '/api/conflicts/resolve' && m === 'POST') {
      const body = await readBody(req);
      try {
        const r = conflicts.resolveConflict(vault, conflicts.findConflicts(vault, hostnames()), body);
        broadcast({ type: 'change', ids: [r.original, body.id] });
        semantic.notesChanged([r.original, body.id]);
        return send(res, 200, { ok: true, ...r });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/machines' && m === 'POST') {
      try { machine.renameMachine((await readBody(req)).name); machine.publishMachine(VAULT_DIR); return send(res, 200, { ok: true, me: machine.thisMachine() }); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    // "Mes volumes": what can be plugged in, and how it relates to the current sources
    const relate = (dir) => {
      const lc = (x) => path.resolve(x).toLowerCase();
      const d = lc(dir);
      const ms = vault.mounts.map((x) => ({ name: x.name, label: x.label, p: lc(x.path) }));
      const within = (a, b) => a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
      const self = ms.find((x) => x.p === d);
      const parent = ms.find((x) => x.p !== d && within(d, x.p));
      const inner = ms.filter((x) => x.p !== d && within(x.p, d)).map((x) => x.label || x.name.replace(/^@/, ''));
      return { mounted: self ? self.name : null, includedIn: parent ? (parent.label || parent.name.replace(/^@/, '')) : null, contains: inner, hasVault: within(lc(VAULT_DIR), d) };
    };
    if (p === '/api/places' && m === 'GET') {
      const list = await places.detectPlaces({ fresh: q.get('fresh') === '1' });
      const known = new Set(list.map((x) => path.resolve(x.path).toLowerCase()));
      // sources picked in sub-folders also show, under "Dossiers choisis"
      const picked = vault.mounts.filter((x) => !known.has(x.path.toLowerCase())).map((x) => ({ kind: 'picked', path: x.path, label: x.label || x.name.replace(/^@/, ''), detail: machine.describeAt(x) }));
      // sources saved by another PC, or in a cloud drive this PC does not have
      const away = (vault.away || []).map((x) => ({ kind: 'away', name: x.name, path: null, label: x.label || x.name.replace(/^@/, ''), status: x.status, machine: x.machine ? machineName(x.machine) : null, detail: x.at ? machine.describeAt(x) : x.where }));
      return send(res, 200, [...[...list, ...picked].map((x) => ({ ...x, ...relate(x.path), stats: vault.mountStats?.[relate(x.path).mounted] || null })), ...away]);
    }
    if (p === '/api/places/children' && m === 'GET') {
      try { return send(res, 200, places.children(q.get('path')).map((c) => ({ ...c, ...relate(c.path) }))); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/mounts' && m === 'POST') {
      const { path: dir, name, label } = await readBody(req);
      try { return send(res, 200, { ok: true, ...addMount(dir, name, label) }); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/mounts' && m === 'DELETE') {
      try { removeMount(q.get('name')); return send(res, 200, { ok: true }); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/hubs' && m === 'POST') {
      vault.loadConfig();
      vault.scan();
      const r = generateHubs(vault);
      vault.exportBrain();
      broadcast({ type: 'change', ids: [] });
      return send(res, 200, { ok: true, ...r });
    }
    if (p === '/api/info') return send(res, 200, { vault: VAULT_DIR, port: PORT, termToken: term.TOKEN, terminal: term.available() });

    // ---------- integrated terminal ----------
    if (p === '/api/term/start' && m === 'POST') {
      const { folder, cols, rows } = await readBody(req);
      // map a vault folder id ("@Cours/Reseau", "Journal", "~") to its real folder on disk
      let cwd = VAULT_DIR;
      if (folder && folder !== '~') {
        const head = String(folder).split('/')[0];
        const mnt = vault.mounts.find((x) => x.name === head);
        const base = mnt ? mnt.path : VAULT_DIR;
        const rest = mnt ? String(folder).slice(head.length + 1) : String(folder);
        const full = path.resolve(base, rest);
        if ((full === base || full.startsWith(base + path.sep)) && fs.existsSync(full) && fs.statSync(full).isDirectory()) cwd = full;
      }
      try {
        const r = term.start({ cwd, cols, rows, env: aiClaude.termEnv() });
        return send(res, 200, { ...r, cwd });
      } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (p === '/api/term/stream') return term.attach(q.get('id'), q.get('token'), req, res);
    if (p === '/api/term/input' && m === 'POST') {
      const { id, data } = await readBody(req, 1024 * 1024);
      try { term.input(id, data); return send(res, 200, { ok: true }); } catch (e) { return send(res, 410, { error: e.message }); }
    }
    if (p === '/api/term/resize' && m === 'POST') { const { id, cols, rows } = await readBody(req); term.resize(id, cols, rows); return send(res, 200, { ok: true }); }
    if (p === '/api/term/kill' && m === 'POST') { const { id } = await readBody(req); term.kill(id); return send(res, 200, { ok: true }); }
    if (p === '/api/notes' && m === 'GET' && q.get('recent')) { // the phone's « Notes » before a search: the notes changed last
      const max = Math.min(Math.max(Number(q.get('recent')) || 30, 1), 100);
      // Markdown notes the user writes: no template, no hub or theme rewritten by Cortex (lib/hubs.js)
      const recent = [...vault.notes.values()].filter((n) => (n.kind || 'md') === 'md' && !n.isTemplate && n.frontmatter?.generated !== GEN_TAG)
        .sort((a, b) => b.mtime - a.mtime).slice(0, max);
      return send(res, 200, { notes: recent.map(noteSummary) });
    }
    if (p === '/api/notes' && m === 'GET') {
      const list = [...vault.notes.values()].map(noteSummary).sort((a, b) => a.id.localeCompare(b.id));
      const folders = new Set();
      const walk = (dir, rel) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!e.isDirectory() || e.name.startsWith('.') || e.name === '_brain' || e.name === 'node_modules') continue;
          const r = rel ? rel + '/' + e.name : e.name;
          folders.add(r);
          walk(path.join(dir, e.name), r);
        }
      };
      walk(VAULT_DIR, '');
      // folders of mounted sources: derived from their notes (no deep walk of big trees)
      for (const n of list) {
        const parts = n.folder ? n.folder.split('/') : [];
        for (let i = 1; i <= parts.length; i++) folders.add(parts.slice(0, i).join('/'));
      }
      // explorer roots: disks first, then cloud drives, then folders; a source inside another one
      // (OneDrive inside C:\) also shows as a shortcut at its place in the bigger one
      const spaces = vault.mounts.map((x) => {
        const parent = vault.mounts.filter((o) => o !== x && o.path.length < x.path.length && machine.within(x.path, o.path)).sort((a, b) => b.path.length - a.path.length)[0];
        return {
          name: x.name, label: x.label, hidden: x.hidden,
          kind: /^[A-Za-z]:[\\/]?$/.test(x.path) ? 'disk' : x.at?.cloud ? 'cloud' : 'folder',
          inside: parent ? { name: parent.name, rel: path.relative(parent.path, x.path).split(path.sep).join('/') } : null,
        };
      });
      return send(res, 200, { notes: list, folders: [...folders].sort(), spaces });
    }
    if (p === '/api/note' && m === 'GET') {
      const n = vault.read(q.get('id'));
      if (!n) return send(res, 404, { error: 'Note not found' });
      // text=1 (the phone): only the text Cortex has already read, a PDF's too; never the file itself (online only or not)
      const textOnly = q.get('text') === '1';
      if (n.kind === 'pdf' && !textOnly) vault.trackFile(n.id); // opened in Cortex: its versions survive a regeneration outside (nothing for online-only files)
      const extra = n.kind === 'pdf' ? { numPages: n.numPages, textStatus: n.textStatus, textError: n.textError || null, size: n.size, fileUrl: '/api/file?id=' + encodeURIComponent(n.id), filePath: n.file }
        : n.kind === 'mail' ? { mail: n.mail } : n.kind === 'event' ? { event: n.event } : n.kind === 'remote' ? { remote: n.remote } : n.kind === 'drive' ? { drive: n.drive }
        : n.kind === 'doc' ? { docType: n.docType, typeLabel: TYPE_LABEL['.' + n.docType], textStatus: n.textStatus, textError: n.textError || null, size: n.size, filePath: n.file }
          : n.textStatus ? { textStatus: n.textStatus } : {}; // a note of a cloud folder, online only or being checked
      let content = n.kind === 'pdf' && !textOnly ? '' : n.content;
      const cut = textOnly && typeof content === 'string' && content.length > 300000;
      if (cut) content = content.slice(0, 300000);
      // tasks: its checkboxes are the user's to tick (lib/tasks.js: a note of the folder of notes, not of a plugged folder)
      return send(res, 200, { ...noteSummary(n), ...extra, frontmatter: n.frontmatter, content, ...(cut ? { truncated: true } : {}), tasks: tasksLib.isOwnNote(n), outgoing: vault.outgoing(n.id), backlinks: vault.backlinks(n.id) });
    }
    // a file of the vault: by note id (PDF) or relative to a note (images/PDFs referenced in Markdown)
    if (p === '/api/file') {
      let full = null;
      if (q.get('id')) { const n = vault.read(q.get('id')); full = n?.file && allowedFile(n.file) ? n.file : null; }
      else full = resolveFile(q.get('from'), q.get('src'));
      if (!full) return send(res, 404, { error: 'File not found' });
      if (q.get('as') === 'id') return send(res, 200, { id: vault.toId(full), indexed: vault.notes.has(vault.toId(full)) });
      return serveVaultFile(res, full);
    }
    // drop a PDF (or image) into the current folder
    if (p === '/api/import' && m === 'POST') {
      const { folder, name, data } = await readBody(req, 90 * 1024 * 1024);
      const clean = String(name || '').replace(/[\\/:*?"<>|]+/g, '_').trim();
      if (!FILE_EXT.has(path.extname(clean).toLowerCase())) return send(res, 400, { error: 'Type de fichier non pris en charge' });
      let dir = VAULT_DIR;
      if (folder && folder !== '~') {
        const head = String(folder).split('/')[0];
        const mnt = vault.mounts.find((x) => x.name === head);
        const b = mnt ? mnt.path : VAULT_DIR;
        const d = path.resolve(b, mnt ? String(folder).slice(head.length + 1) : String(folder));
        if (d === b || d.startsWith(b + path.sep)) dir = d;
      } else if (/\.pdf$/i.test(clean)) dir = path.join(VAULT_DIR, 'PDF');
      fs.mkdirSync(dir, { recursive: true });
      let target = path.join(dir, clean);
      for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, clean.replace(/(\.\w+)$/, ` (${i})$1`));
      fs.writeFileSync(target, Buffer.from(String(data).replace(/^data:[^,]+,/, ''), 'base64'));
      const note = /\.pdf$/i.test(target) ? vault._loadPdf(target) : null;
      return send(res, 200, { ok: true, id: note ? note.id : vault.toId(target), path: target });
    }
    if (p === '/api/pdf-progress') return send(res, 200, vault.pdfProgress());
    if (p === '/api/note' && m === 'PUT') {
      const { id, content } = await readBody(req);
      if (!id || typeof content !== 'string') return send(res, 400, { error: 'id and content required' });
      const n = vault.write(id, content);
      return send(res, 200, { ok: true, id: n.id, mtime: n.mtime });
    }
    // ---------- Word, Excel and PowerPoint files ----------
    // A file that is online only is never read (that would download it): its attributes, or its text never read, say so.
    const cloudOnly = async (n) => {
      if (n.textStatus === 'cloud') return true;
      return vault.cloudCheck().isCloudOnly(n.file);
    };
    // the Excel / PowerPoint editor: its state, and its download when the user asks for it (never on its own)
    if (p === '/api/onlyoffice' && m === 'GET') return send(res, 200, await ooStatus(req.cortexRemote));
    if (p === '/api/onlyoffice/install' && m === 'POST') {
      if (req.cortexRemote) return send(res, 400, { error: (await ooStatus(true)).reason });
      if (!onlyoffice.isInstalled() && !onlyoffice.status().installing) {
        let last = 0;
        const tell = async (extra = {}) => broadcast({ type: 'onlyoffice', ...(await ooStatus()), ...extra });
        onlyoffice.install({ onProgress: (pr) => { const now = Date.now(); if (now - last > 300) { last = now; broadcast({ type: 'onlyoffice', installing: true, installed: false, step: pr.step, percent: pr.percent }); } } })
          .then(() => tell(), (e) => tell(e.message === 'Annulé' ? { cancelled: true } : { error: e.message }));
      }
      return send(res, 200, await ooStatus());
    }
    if (p.startsWith('/api/onlyoffice/') && req.cortexRemote) return send(res, 400, { error: (await ooStatus(true)).reason });
    if (p === '/api/onlyoffice/cancel' && m === 'POST') { onlyoffice.cancel(); return send(res, 200, { ok: true }); }
    if (p === '/api/onlyoffice/remove' && m === 'POST') {
      try { await onlyoffice.remove(); } catch (e) { return send(res, 400, { error: e.message }); }
      return send(res, 200, await ooStatus());
    }
    const officeFail = (e) => send(res, e.status || (e.code === 'locked' ? 423 : 500), { error: e.message, ...(e.cloud ? { cloud: true } : {}), ...(e.code === 'locked' ? { code: 'locked' } : {}) });
    if (p === '/api/office' && m === 'GET') {
      const id = String(q.get('id') || '');
      const n = vault.notes.get(id);
      const ext = n && n.kind === 'doc' ? officeExt(n.file) : null;
      if (!ext) return send(res, 404, { error: 'Document introuvable' });
      if (n.textStatus === 'pending') return send(res, 409, { error: 'Lecture du document en cours : réessaie dans quelques secondes', pending: true }); // the page waits for its 'change' event
      if (n.textStatus === 'cloud' || (ext !== 'docx' && await cloudOnly(n))) return send(res, 409, { error: "Ce document n'est pas encore lu (fichier en ligne) : ouvre-le d'abord", cloud: true });
      vault.trackFile(id);
      let buf, st;
      try { const full = vault.safePath(id); buf = fs.readFileSync(full); st = fs.statSync(full); } catch { return send(res, 404, { error: 'Document introuvable' }); }
      // X-Mtime: the page tells its own saves (same mtime as the PUT answer) from changes made elsewhere
      res.writeHead(200, { 'Content-Type': OFFICE_MIME[ext], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Mtime': String(st.mtimeMs) });
      return res.end(buf);
    }
    if (p === '/api/office' && m === 'PUT') {
      // baseMtime: the mtime of the file the editor's bytes come from; changed since -> 409 conflict, nothing written
      // fromDisk: the page puts back the disk's version it had set aside (« Prendre celle du disque »)
      const { id, data, typing, baseMtime, fromDisk } = await readBody(req, 60 * 1024 * 1024); // base64 of up to 40 MB
      const ext = officeExt(id);
      if (!id || typeof data !== 'string' || !ext) return send(res, 400, { error: 'id (.docx, .xlsx, .pptx) and data required' });
      const buf = Buffer.from(data, 'base64');
      // what the Excel / PowerPoint editor gives back is checked before it replaces the file: a zip with its main part
      if (ext !== 'docx') {
        const main = { xlsx: 'xl/workbook.xml', pptx: 'ppt/presentation.xml' }[ext];
        let ok = false;
        try { ok = require('./lib/ooxml').readZip(buf).names.includes(main); } catch { /* not a zip */ }
        if (!ok) return send(res, 400, { error: "Le fichier rendu par l'éditeur n'est pas un " + OFFICE_APP[ext] + ' valide : rien n\'a été écrit' });
      }
      if (baseMtime != null) {
        let now = null;
        try { now = fs.statSync(vault.safePath(String(id))).mtimeMs; } catch { /* gone: writeOffice says so */ }
        if (now != null && now !== Number(baseMtime)) return send(res, 409, { error: 'Le document a changé sur le disque', conflict: true, mtime: now });
      }
      try {
        const n = vault.writeOffice(String(id), buf, { reason: fromDisk ? 'external' : 'edit', typing: !!typing && !fromDisk });
        return send(res, 200, { ok: true, mtime: n.mtime });
      } catch (e) {
        if (e.code === 'locked') return send(res, 423, { error: 'Le document est ouvert dans ' + OFFICE_APP[ext] + ' : ferme-le pour enregistrer depuis Cortex', code: 'locked' });
        return send(res, 400, { error: e.message });
      }
    }
    if (p === '/api/office/outline' && m === 'GET') {
      const id = String(q.get('id') || '');
      if (!office.allowed(String(q.get('chatId') || ''), id)) return send(res, 403, { error: 'Claude ne peut lire que le fichier ouvert dans cette conversation' });
      // a workbook: the cells of one sheet (sheet), within a range (range)
      const opts = { sheet: q.get('sheet') || undefined, range: q.get('range') || undefined };
      try { return send(res, 200, office.outline(vault, id, opts)); } catch (e) { return officeFail(e); }
    }
    // the grid of a workbook (public/sheet-grid.js): one sheet's cells, and the cells the user types in it
    if (p === '/api/office/grid' && (m === 'GET' || m === 'POST')) {
      const body = m === 'POST' ? await readBody(req, 8 * 1024 * 1024) : null;
      const id = String((body ? body.id : q.get('id')) || '');
      const sheet = body ? body.sheet : q.get('sheet') || undefined;
      const n = vault.notes.get(id);
      if (!n || n.kind !== 'doc' || officeExt(n.file) !== 'xlsx') return send(res, 404, { error: 'Classeur introuvable' });
      if (n.textStatus === 'pending') return send(res, 409, { error: 'Lecture du classeur en cours : réessaie dans quelques secondes', pending: true });
      if (n.textStatus === 'cloud' || await cloudOnly(n)) return send(res, 409, { error: "Ce classeur n'est pas encore lu (fichier en ligne) : ouvre-le d'abord", cloud: true });
      try {
        if (!body) { vault.trackFile(id); return send(res, 200, office.grid(vault, id, sheet)); }
        return send(res, 200, office.gridEdit(vault, id, sheet, body.edits));
      } catch (e) { return officeFail(e); }
    }
    if (p === '/api/office/release' && m === 'POST') { // the page closed the file: Claude may no longer edit it
      const { id } = await readBody(req);
      office.release(String(id || ''));
      return send(res, 200, { ok: true });
    }
    if (p === '/api/office/edit' && m === 'POST') {
      const { chatId, id, ops } = await readBody(req);
      try { return send(res, 200, office.edit(vault, String(chatId || ''), String(id || ''), ops)); } catch (e) { return officeFail(e); }
    }
    // the faithful preview of a workbook or a deck (the current file, or a version of its history with ts): PDF bytes
    if (p === '/api/office/preview' && m === 'GET') {
      const id = String(q.get('id') || '');
      const ts = q.get('ts');
      const n = vault.notes.get(id);
      if (!n || n.kind !== 'doc' || !/\.(xlsx|pptx)$/i.test(n.file)) return send(res, 404, { error: 'Document introuvable' });
      try {
        let got;
        if (ts) {
          const file = vault.history.getFilePath(id, ts);
          const v = file && /\.(xlsx|pptx)$/i.test(file) ? vault.history.list(id).find((x) => x.ts === String(ts)) : null;
          if (!v || !v.hash) return send(res, 404, { error: 'Version introuvable' });
          if (await cloudOnly({ file })) return send(res, 409, { error: "Cette version n'est pas encore sur ce PC (fichier en ligne)", cloud: true }); // the history may be synced too
          got = await previews.get(file, v.hash);
        } else {
          if (await cloudOnly(n)) return send(res, 409, { error: "Ce fichier n'est pas encore lu (fichier en ligne) : ouvre-le d'abord", cloud: true });
          vault.trackFile(id, { local: true }); // a previewed file keeps its versions, even while its text is being read: local by its attributes (just above)
          got = await officePreview.previewFile(previews, n.file);
        }
        const buf = fs.readFileSync(got.pdf);
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Preview-Method': got.method });
        return res.end(buf);
      } catch (e) {
        if (e.code === 'noconverter') return send(res, 501, { error: 'Aperçu fidèle : nécessite Microsoft Office ou LibreOffice sur ce PC', fallback: 'text' });
        if (e.code === 'ENOENT') return send(res, 404, { error: 'Document introuvable' });
        return send(res, 500, { error: e.message });
      }
    }
    // « Exporter en PDF »: CV.docx -> CV.pdf next to it (same folder, same source); also Ventes.xlsx, Deck.pptx.
    // The user's click allows replacing an online-only PDF.
    const pdfIdOf = (id) => String(id).replace(/\.(docx|xlsx|pptx)$/i, '.pdf');
    const exportable = async (id, exts = /\.docx$/i) => {
      const n = vault.notes.get(id);
      if (!exts.test(id) || !n || n.kind !== 'doc') throw Object.assign(new Error('Document introuvable'), { status: 404 });
      if (await cloudOnly(n)) throw Object.assign(new Error("Ce document n'est pas encore lu (fichier en ligne) : ouvre-le d'abord"), { status: 409, cloud: true });
      return n;
    };
    const putPdf = (pdfId, buf) => vault.replaceFile(pdfId, buf, { reason: 'export', allowCloud: true, create: true });
    if (p === '/api/office/export-pdf' && m === 'POST') {
      const { id } = await readBody(req);
      let dir;
      try {
        const n = await exportable(String(id || ''), /\.(docx|xlsx|pptx)$/i);
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-pdf-'));
        const src = path.join(dir, path.basename(n.file));
        const dest = path.join(dir, 'export.pdf'); // a folder of Cortex: the converter deletes its destination first
        fs.copyFileSync(n.file, src); // a stable copy: the editor, Claude or Office may write the original meanwhile
        let method;
        try { method = await officePdf.toPdf(src, dest); } catch (e) {
          if (e.code !== 'noconverter') throw e;
          // Word: Electron prints the editor instead; Excel and PowerPoint have no such fallback
          if (/\.docx$/i.test(n.file)) return send(res, 501, { error: 'Ni Word ni LibreOffice ne sont installés : le PDF sera créé depuis l’aperçu de Cortex', fallback: 'print' });
          return send(res, 501, { error: 'Nécessite Microsoft Office ou LibreOffice sur ce PC' });
        }
        const buf = fs.readFileSync(dest);
        if (buf.slice(0, 5).toString('latin1') !== '%PDF-') throw new Error("Le PDF produit n'est pas valide");
        const pdfId = pdfIdOf(n.id);
        await putPdf(pdfId, buf);
        return send(res, 200, { ok: true, pdfId, method });
      } catch (e) {
        return officeFail(e.code === 'locked' ? Object.assign(e, { message: 'Le PDF est ouvert dans une autre application : ferme-le pour le remplacer' }) : e.status ? e : Object.assign(e, { status: 500 }));
      } finally { if (dir) officePdf.rmQuiet(dir); }
    }
    if (p === '/api/office/pdf' && m === 'PUT') { // the PDF made by Electron's printToPDF (no Word, no LibreOffice)
      const { id, data } = await readBody(req, 60 * 1024 * 1024);
      try {
        const n = await exportable(String(id || ''));
        const buf = Buffer.from(String(data || ''), 'base64');
        if (buf.slice(0, 5).toString('latin1') !== '%PDF-') return send(res, 400, { error: "Le PDF produit n'est pas valide" });
        const pdfId = pdfIdOf(n.id);
        await putPdf(pdfId, buf);
        return send(res, 200, { ok: true, pdfId });
      } catch (e) { return officeFail(e.code === 'locked' ? Object.assign(e, { message: 'Le PDF est ouvert dans une autre application : ferme-le pour le remplacer' }) : e.status ? e : Object.assign(e, { status: 400 })); }
    }
    // ---------- version history ----------
    if (p === '/api/history' && m === 'GET') {
      const id = vault.read(q.get('id'))?.id || q.get('id');
      const versions = vault.history.list(id);
      // Word / PDF: hash of the file as it is now, to mark « version actuelle » (never read when online only)
      let currentHash = null;
      if (versions.some((v) => v.ext !== 'md')) {
        const n = vault._versionable(id);
        if (n) { try { currentHash = crypto.createHash('sha1').update(fs.readFileSync(n.file)).digest('hex'); } catch { /* unreadable */ } }
      }
      return send(res, 200, { id, versions, currentHash });
    }
    if (p === '/api/history/version' && m === 'GET') {
      const content = vault.history.get(q.get('id'), q.get('ts'));
      return content == null ? send(res, 404, { error: 'Version introuvable' }) : send(res, 200, { content });
    }
    if (p === '/api/history/file' && m === 'GET') {
      const f = vault.history.getFilePath(String(q.get('id') || ''), q.get('ts'));
      if (!f) return send(res, 404, { error: 'Version introuvable' });
      const type = /\.pdf$/i.test(f) ? 'application/pdf' : OFFICE_TYPES[(/\.(docx|xlsx|pptx)$/i.exec(f) || [])[1]?.toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); // a PDF shows in the history's viewer
      return res.end(fs.readFileSync(f));
    }
    if (p === '/api/history/restore' && m === 'POST') {
      const { id, ts } = await readBody(req);
      const bin = vault.history.getFilePath(id, ts);
      if (bin) { // Word / Excel / PowerPoint / PDF: the current state is kept first (writeOffice / replaceFile snapshot it), then the version comes back
        try {
          const buf = fs.readFileSync(bin);
          const n = /\.(docx|xlsx|pptx)$/i.test(String(id)) ? vault.writeOffice(id, buf, { reason: 'restore' }) : await vault.replaceFile(id, buf, { reason: 'restore' });
          return send(res, 200, { ok: true, id: n.id, mtime: n.mtime });
        } catch (e) {
          if (e.code === 'locked') return send(res, 423, { error: `Le fichier est ouvert dans ${office.appOf(id) || 'une autre application'} : ferme-le pour restaurer`, code: 'locked' });
          return send(res, 400, { error: e.message });
        }
      }
      const content = vault.history.get(id, ts);
      if (content == null) return send(res, 404, { error: 'Version introuvable' });
      const n = vault.write(id, content, { force: true, reason: 'restore' }); // the replaced version stays in the history
      return send(res, 200, { ok: true, id: n.id, mtime: n.mtime });
    }
    if (p === '/api/note' && m === 'POST') {
      const { id, template, content } = await readBody(req);
      if (!id) return send(res, 400, { error: 'id required' });
      if (vault.exists(id)) return send(res, 409, { error: 'Une note avec ce nom existe déjà' });
      const title = id.split('/').pop();
      let body = content ?? `# ${title}\n\n`;
      if (template) {
        const t = vault.read(template);
        if (t) body = fillTemplate(t.content, title);
      }
      const n = vault.write(id, body);
      return send(res, 200, { ok: true, id: n.id });
    }
    if (p === '/api/note' && m === 'DELETE') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne supprime pas de note." });
      try { return send(res, 200, { ok: true, ...vault.remove(q.get('id')) }); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    // the trash: what was deleted, put back in its place, or deleted for good (the user's click only)
    if (p === '/api/trash' && m === 'GET') return send(res, 200, { items: vault.trashList() });
    if (p === '/api/trash/restore' && m === 'POST') {
      const { key } = await readBody(req, 16 * 1024);
      try { return send(res, 200, { ok: true, ...vault.restore(String(key || '')) }); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/trash/delete' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur supprime définitivement." });
      const { key, all } = await readBody(req, 16 * 1024);
      try { return send(res, 200, { ok: true, ...vault.deleteForever(all === true ? '*' : String(key || '')) }); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/folder' && m === 'POST') {
      const { path: folder } = await readBody(req);
      const full = path.resolve(VAULT_DIR, String(folder || ''));
      if (!full.startsWith(VAULT_DIR + path.sep)) return send(res, 400, { error: 'Invalid folder' });
      fs.mkdirSync(full, { recursive: true });
      return send(res, 200, { ok: true });
    }
    if (p === '/api/rename' && m === 'POST') {
      const { from, to } = await readBody(req);
      const r = vault.rename(from, to);
      return send(res, 200, { ok: true, ...r });
    }
    if (p === '/api/graph') {
      return send(res, 200, vault.graph({ includeTags: q.get('tags') === '1', includeGhosts: q.get('ghosts') !== '0' }));
    }
    if (p === '/api/neighbors') return send(res, 200, vault.neighbors(q.get('id'), Number(q.get('depth') || 1)));
    if (p === '/api/search') return send(res, 200, vault.search(q.get('q'), { limit: Number(q.get('limit') || 40), folder: q.get('folder') || null, withHits: q.get('hits') === '1' }));
    if (p === '/api/semantic/status') return send(res, 200, semantic.status());
    if (p === '/api/semantic/enable' && m === 'POST') { semantic.enable(); return send(res, 200, semantic.status()); }
    if (p === '/api/semantic/disable' && m === 'POST') { semantic.disable(); return send(res, 200, semantic.status()); }
    if (p === '/api/semantic/search') {
      try { return send(res, 200, await semantic.search(q.get('q') || '', { limit: Math.min(Number(q.get('limit') || 20), 50), folder: q.get('folder') || null })); }
      catch (e) { return send(res, 409, { error: e.message, status: semantic.status() }); }
    }
    // read an online-only PDF / document anyway (Windows downloads it from OneDrive, Google Drive...)
    if (p === '/api/cloud-read' && m === 'POST') {
      const { id } = await readBody(req);
      try { vault.readCloudFile(String(id || '')); return send(res, 200, { ok: true }); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/profile' && m === 'GET') return send(res, 200, { id: PROFILE_ID, exists: Boolean(profile.note()), filled: Boolean(profile.promptText()), sections: SECTIONS, suggestions: profile.suggestions, fiches: profile.fiches() });
    if (p === '/api/profile/create' && m === 'POST') { profile.create(); return send(res, 200, { ok: true, id: PROFILE_ID }); }
    if (p === '/api/profile/suggest' && m === 'POST') { // from the MCP server (Claude account engine)
      const b = await readBody(req, 64 * 1024);
      try { return send(res, 200, vault.profileSuggest({ section: b.section, fact: b.fact, reason: b.reason, fiche: b.fiche, replaces: b.replaces })); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/profile/accept' && m === 'POST') {
      const { id, fact, section } = await readBody(req);
      try { const r = profile.accept(String(id || ''), { fact, section }); profileChanged(); return send(res, 200, r); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    // facts written without a click (sure facts from mails, interview answers): list and undo
    if (p === '/api/profile/journal' && m === 'GET') return send(res, 200, { journal: profile.journal });
    if (p === '/api/deduce' && m === 'GET') return send(res, 200, { ...deducer.status(), journal: profile.journal });
    if (p === '/api/profile/write' && m === 'POST') { // from the MCP server, during an interview only
      const b = await readBody(req, 64 * 1024);
      const r = interviews.write(String(req.headers['x-cortex-chat'] || ''), { fiche: b.fiche, section: b.section, fact: b.fact });
      if (r.status === 200) profileChanged();
      return send(res, r.status, r.body);
    }
    if (p === '/api/profile/edit' && m === 'POST') { // from the MCP server, during an interview only
      const b = await readBody(req, 64 * 1024);
      const r = interviews.edit(String(req.headers['x-cortex-chat'] || ''), { fiche: b.fiche, old: b.old, fact: b.fact });
      if (r.status === 200) profileChanged();
      return send(res, r.status, r.body);
    }
    // ---------- mode serveur (lib/remote.js): réglé depuis ce PC seulement (la porte d'entrée refuse ailleurs) ----------
    if (p === '/api/remote' && m === 'GET') return send(res, 200, { ...remoteAuth.status(), active: REMOTE_ON, remote: req.cortexRemote, account: await accounts.shareStatus() });
    // compte Cortex : UN mot de passe, qui chiffre les comptes partagés entre PC et ouvre l'accès à distance
    if (p === '/api/remote/password' && m === 'POST') {
      const { password, reset } = await readBody(req, 4096);
      const pw = String(password || '');
      try {
        if (pw.length < 8) throw new Error('Le mot de passe Cortex doit faire au moins 8 caractères.');
        const st = await accounts.shareStatus();
        if (reset || !st.enabled) await accounts.shareEnable(pw, { reset: Boolean(reset) });
        else if (!st.unlocked) await accounts.shareUnlock(pw);
        else {
          try { accounts.shareVerify(pw); } catch { throw new Error("Ce n'est pas ton mot de passe Cortex (celui de tes comptes partagés). Oublié ? Repars de zéro depuis ce PC."); }
        }
        await remoteAuth.setPassword(pw);
        return send(res, 200, { ...remoteAuth.status(), account: await accounts.shareStatus() });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/remote/enable' && m === 'POST') { remoteAuth.setEnabled((await readBody(req)).enabled === true); return send(res, 200, { ...remoteAuth.status(), active: REMOTE_ON, restart: remoteAuth.status().enabled !== REMOTE_ON }); }
    if (p === '/api/remote/logout' && m === 'POST') {
      remoteAuth.logout(sessionCookie(req));
      res.setHeader('Set-Cookie', 'cortex_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
      return send(res, 200, { ok: true });
    }
    // ---------- actions prepared by the assistant (lib/actions.js) ----------
    // The assistant only proposes (first route, called by the MCP server). Everything that sends,
    // changes or removes something is one of the other routes, called by the page on the user's click.
    const actionCtx = () => ({ vault, accounts: accounts.list(), cloudOnly });
    const actionDone = (a, what) => {
      actions.dismiss(a.id);
      broadcast({ type: 'actions', chatId: a.chatId, actions: actions.list(a.chatId) });
      actionsLog(what);
    };
    if (p === '/api/actions/propose' && m === 'POST') { // from the MCP server
      const chat = String(req.headers['x-cortex-chat'] || '');
      if (!chat || interviews.has(chat)) return send(res, 403, { error: "Pas d'action pendant l'entretien." });
      try {
        // room for a note of MAX_NOTE characters, accents and escaped line breaks included
        const a = await actionsLib.resolveAction(actionsLib.cleanAction(await readBody(req, 512 * 1024)), actionCtx());
        const warning = a.blocked ? `La carte est affichée, mais l'utilisateur ne pourra pas valider tel quel : ${a.blocked}`
          : a.unknown?.length ? `Destinataire jamais vu dans ses mails (${a.unknown.join(', ')}) : la carte le signale à l'utilisateur.`
            : a.missing ? `${a.missing} mail(s) introuvable(s), laissé(s) de côté.`
              : a.renamed ? `Une note porte déjà ce nom : celle-ci sera enregistrée sous « ${a.target} », sans toucher à l'autre.` : null;
        const saved = actions.propose(chat, a);
        broadcast({ type: 'actions', chatId: chat, actions: actions.list(chat) });
        return send(res, 200, { ok: true, id: saved.id, warning });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/actions' && m === 'GET') return send(res, 200, { actions: actions.list(url.searchParams.get('chat')) });
    if (p === '/api/actions/ics' && m === 'GET') {
      const a = actions.get(url.searchParams.get('id'));
      return a && a.type === 'event' ? send(res, 200, { ics: actionsLib.icsFor(a), name: a.title }) : send(res, 404, { error: 'Événement introuvable' });
    }
    // a mail: sent (/send) or left in the mailbox's drafts (/draft)
    if ((p === '/api/actions/send' || p === '/api/actions/draft') && m === 'POST') {
      const b = await readBody(req, 256 * 1024);
      const a = actions.get(b.id);
      if (!a || a.type !== 'mail') return send(res, 404, { error: 'Mail introuvable : redemande-le à l\'assistant.' });
      const sending = p.endsWith('/send');
      try {
        // the user may have edited the card, a file may have moved: checked again like the model's version
        const c = await actionsLib.resolveAction(actionsLib.cleanAction({
          type: 'mail', to: b.to ?? a.to, cc: b.cc ?? a.cc, subject: b.subject ?? a.subject, body: b.body ?? a.body,
          account: a.from, reply_to: a.replyTo, reply_all: a.replyAll, attachments: a.attachments,
        }), actionCtx());
        if (c.blocked) throw new Error(c.blocked);
        // a recipient never seen in the mails: one more click, with the address under the user's eyes
        if (sending && c.unknown.length && b.confirmUnknown !== true) return send(res, 409, { error: `Jamais vu dans tes mails : ${c.unknown.join(', ')}. Vérifie l'adresse, puis confirme l'envoi.`, unknown: c.unknown });
        if (sending && !actions.allowSend()) throw new Error('Beaucoup de mails envoyés en une heure : par prudence, envoie les suivants depuis ta boîte mail ou réessaie plus tard.');
        const r = await accounts.mail(c.accountId, actionsLib.outgoing(c, vault), { send: sending });
        actionDone(a, { what: sending ? 'mail envoyé' : 'brouillon', from: c.from, to: c.to, cc: c.cc, subject: c.subject, files: c.files.map((f) => f.name) });
        return send(res, 200, { ok: true, sent: sending, box: r.box || null, to: c.to });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    // mails marked as read, archived or moved to the trash (never deleted for good)
    if (p === '/api/actions/tidy' && m === 'POST') {
      const b = await readBody(req, 256 * 1024);
      const a = actions.get(b.id);
      if (!a || a.type !== 'mail_tidy') return send(res, 404, { error: 'Liste introuvable : redemande-la à l\'assistant.' });
      try {
        if (a.blocked) throw new Error(a.blocked);
        const only = Array.isArray(b.only) ? new Set(b.only.map(String)) : null; // the mails the user left ticked
        const items = a.items.filter((x) => !only || only.has(x.id)).map((x) => vault.items.get(x.id)).filter((it) => it && it.kind === 'mail');
        if (!items.length) throw new Error('Aucun mail à traiter.');
        let done = 0;
        for (const id of new Set(items.map((it) => it.source))) done += (await accounts.tidy(id, a.op, items.filter((it) => it.source === id))).done;
        actionDone(a, { what: `mails : ${a.op}`, count: done });
        return send(res, 200, { ok: true, done });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    // an agenda event created (in the calendar the user picked), changed or deleted
    if (p === '/api/actions/event' && m === 'POST') {
      const b = await readBody(req);
      const a = actions.get(b.id);
      if (!a || !['event', 'event_update', 'event_delete'].includes(a.type)) return send(res, 404, { error: 'Événement introuvable : redemande-le à l\'assistant.' });
      if (eventBusy.has(a.id)) return send(res, 409, { error: 'Cette carte est déjà en cours.' });
      eventBusy.add(a.id);
      try {
        if (a.blocked) throw new Error(a.blocked);
        if (a.type === 'event') {
          if (!a.targets.some((t) => t.id === b.accountId)) throw new Error('Agenda inconnu.');
          await accounts.eventWrite(String(b.accountId), 'create', { ev: a });
          actionDone(a, { what: 'événement créé', title: a.title, start: a.start });
        } else if (a.type === 'event_update') {
          const changes = {};
          for (const k of ['title', 'start', 'end', 'place', 'notes']) if (a[k] !== undefined) changes[k] = a[k];
          await accounts.eventWrite(a.accountId, 'update', { uid: a.uid, ref: a.ref, recurrenceId: a.recurrenceId, changes });
          actionDone(a, { what: 'événement modifié', title: a.current.title, start: a.start || a.current.start });
        } else {
          await accounts.eventWrite(a.accountId, 'delete', { uid: a.uid, ref: a.ref, recurrenceId: a.recurrenceId });
          actionDone(a, { what: 'événement supprimé', title: a.current.title, start: a.current.start });
        }
        return send(res, 200, { ok: true });
      } catch (e) { return send(res, 400, { error: e.message, retry: e.code === 'busy' || undefined }); } finally { eventBusy.delete(a.id); } // busy: nothing written
    }
    // an event the user creates, moves or deletes himself, from the home page: no assistant, no card.
    // Checked like the assistant's (lib/actions.js): a read-only agenda or a recurring event stays as it is.
    if (p === '/api/calendar/event' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose une carte (prepare_action) : c'est l'utilisateur qui valide." });
      const b = await readBody(req, 16 * 1024);
      try {
        if (b.op === 'create') {
          const ev = actionsLib.cleanAction({ type: 'event', title: b.title, start: b.start, end: b.end, place: b.place, calendar: b.calendar });
          const acct = accounts.list().find((x) => x.id === String(b.accountId || ''));
          if (!acct || !actionsLib.canWriteCalendar(acct)) throw new Error('Choisis un agenda que Cortex peut modifier.');
          const calendarId = acct.type === 'gcal' && b.calendarId ? String(b.calendarId) : null; // two Google calendars may share a name
          if (acct.type === 'gcal' && (calendarId || ev.calendar) && !(acct.calendars || []).some((c) => c.write && (calendarId ? c.id === calendarId : c.name === ev.calendar))) throw new Error('Cet agenda Google est en lecture seule pour toi.');
          await accounts.eventWrite(acct.id, 'create', { ev, calendarId });
          actionsLog({ what: 'événement créé (accueil)', title: ev.title, start: ev.start });
          return send(res, 200, { ok: true });
        }
        const del = b.op === 'delete';
        const a = await actionsLib.resolveAction(actionsLib.cleanAction(del ? { type: 'event_delete', event: b.event }
          : { type: 'event_update', event: b.event, title: b.title, start: b.start, end: b.end }), actionCtx());
        if (a.blocked) throw new Error(a.blocked);
        const which = { uid: a.uid, ref: a.ref, recurrenceId: a.recurrenceId };
        if (del) await accounts.eventWrite(a.accountId, 'delete', which);
        else {
          const changes = {};
          for (const k of ['title', 'start', 'end']) if (a[k] !== undefined) changes[k] = a[k];
          await accounts.eventWrite(a.accountId, 'update', { ...which, changes });
        }
        actionsLog({ what: del ? 'événement supprimé (accueil)' : 'événement modifié (accueil)', title: a.current.title, start: a.start || a.current.start });
        return send(res, 200, { ok: true });
      } catch (e) { return send(res, 400, { error: e.message, retry: e.code === 'busy' || undefined }); } // busy: nothing written, try again
    }
    // a note the assistant prepared, as the user left it on the card: written in the folder of notes, never over
    // another note (« Titre (2) »). Only the page saves it: the assistant proposes.
    if (p === '/api/actions/note' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose la note sur une carte : c'est l'utilisateur qui l'enregistre." });
      const b = await readBody(req, 512 * 1024);
      const a = actions.get(b.id);
      if (!a || a.type !== 'note') return send(res, 404, { error: 'Note introuvable : redemande-la à l\'assistant.' });
      if (eventBusy.has(a.id)) return send(res, 409, { error: 'Cette carte est déjà en cours.' });
      eventBusy.add(a.id);
      try {
        const c = await actionsLib.resolveAction(actionsLib.cleanAction({ type: 'note', title: b.title ?? a.title, body: b.body ?? a.body, folder: a.folder }), actionCtx());
        const n = vault.write(c.target, actionsLib.noteContent(c));
        actionDone(a, { what: 'note créée', id: n.id });
        return send(res, 200, { ok: true, id: n.id, renamed: c.renamed });
      } catch (e) { return send(res, 400, { error: e.message }); } finally { eventBusy.delete(a.id); }
    }
    if (p === '/api/actions/dismiss' && m === 'POST') {
      const a = actions.get((await readBody(req)).id);
      if (a) { actions.dismiss(a.id); broadcast({ type: 'actions', chatId: a.chatId, actions: actions.list(a.chatId) }); }
      return send(res, 200, { ok: true });
    }
    if (p === '/api/deduce/enable' && m === 'POST') { const b = await readBody(req); deducer.setEnabled(b.enabled === true); deduceChanged(); return send(res, 200, deducer.status()); }
    if (p === '/api/deduce/run' && m === 'POST') { if (!deducer.status().enabled) return send(res, 400, { error: "Active d'abord « Apprendre de mes mails »." }); runDeduce(); return send(res, 200, { ok: true }); }
    if (p === '/api/deduce/stop' && m === 'POST') { deducer.stop(); return send(res, 200, { ok: true }); }
    if (p === '/api/deduce/trusted' && m === 'POST') { const b = await readBody(req, 64 * 1024); deducer.setTrusted(b.domains); deduceChanged(); return send(res, 200, deducer.status()); }
    if (p === '/api/profile/undo' && m === 'POST') {
      const { id } = await readBody(req);
      try { const r = profile.undo(String(id || '')); profileChanged(); return send(res, 200, r); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/profile/dismiss' && m === 'POST') {
      const { id } = await readBody(req);
      profile.dismiss(String(id || '')); profileChanged();
      return send(res, 200, { ok: true });
    }
    // ---------- accounts and agenda ----------
    if (p === '/api/accounts' && m === 'GET') return send(res, 200, accounts.list());
    if (p === '/api/accounts' && m === 'POST') {
      const b = await readBody(req, 64 * 1024);
      try { return send(res, 200, await accounts.add(b)); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/accounts' && m === 'DELETE') return send(res, 200, { ok: accounts.remove(q.get('id')) });
    // a new app password (Gmail, iCloud) or iCal link for an account that no longer syncs, typed by the user
    if (p === '/api/accounts/renew' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur change le mot de passe ou le lien d'un compte." });
      const { id, value } = await readBody(req, 64 * 1024);
      try { return send(res, 200, await accounts.renew(String(id || ''), value)); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/accounts/settings' && m === 'GET') return send(res, 200, accounts.settings());
    // the same accounts on every PC: encrypted in the vault with the user's passphrase
    if (p === '/api/accounts/share' && m === 'GET') return send(res, 200, await accounts.shareStatus());
    if (p === '/api/accounts/share' && m === 'POST') {
      const { action, passphrase } = await readBody(req, 16 * 1024);
      try {
        // the passphrase is the Cortex password: it also opens this PC to the user's other devices
        const sync = async (st) => { await remoteAuth.setPassword(String(passphrase || '')).catch(() => {}); return st; };
        if (action === 'enable' || action === 'reset') return send(res, 200, await sync(await accounts.shareEnable(String(passphrase || ''), { reset: action === 'reset' })));
        if (action === 'unlock') return send(res, 200, await sync(await accounts.shareUnlock(String(passphrase || ''))));
        if (action === 'forget') { accounts.shareForget(); return send(res, 200, await accounts.shareStatus()); }
        return send(res, 400, { error: 'Action inconnue' });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    // Outlook: device code sign-in; the page shows the code, the user signs in on Microsoft's site
    if (p === '/api/accounts/microsoft' && m === 'POST') {
      const { clientId, label } = await readBody(req);
      try { return send(res, 200, await accounts.startMicrosoft({ clientId, label })); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/accounts/microsoft' && m === 'GET') {
      const f = accounts.flowStatus(q.get('flow'));
      return f ? send(res, 200, f) : send(res, 404, { error: 'Connexion introuvable' });
    }
    if (p === '/api/accounts/microsoft/cancel' && m === 'POST') { const { flowId } = await readBody(req); accounts.cancelFlow(flowId); return send(res, 200, { ok: true }); }
    // Google Drive: the user signs in on Google's page, which answers to this PC (127.0.0.1): only from the PC itself
    if (p === '/api/accounts/google' && m === 'POST') {
      if (req.cortexRemote) return send(res, 400, { error: 'Un compte Google se connecte depuis le PC où Cortex tourne : Google y renvoie sa réponse.' });
      const { client, label, mine, account, what } = await readBody(req, 64 * 1024);
      try { return send(res, 200, await accounts.startGoogle({ client, label, mine: mine === undefined ? undefined : Boolean(mine), account: account ? String(account) : undefined, what: what === 'calendar' ? 'calendar' : 'drive' })); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/accounts/google' && m === 'GET') {
      const f = accounts.flowStatus(q.get('flow'));
      return f ? send(res, 200, f) : send(res, 404, { error: 'Connexion introuvable' });
    }
    if (p === '/api/accounts/google/cancel' && m === 'POST') { const { flowId } = await readBody(req); accounts.cancelFlow(flowId); return send(res, 200, { ok: true }); }
    // Google searches its own index; the text of a file is fetched only when someone asks for that file
    if (p === '/api/drive/search' && m === 'GET') {
      try { return send(res, 200, await accounts.driveSearch(q.get('q') || '', { limit: Number(q.get('limit')) || 20 })); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/drive/also' && m === 'GET') { // what the assistant's search adds from Google Drive: never an error
      return send(res, 200, { results: await accounts.driveAlso(q.get('q') || '', { folder: q.get('folder') || null, limit: Number(q.get('limit')) || 8 }) });
    }
    if (p === '/api/drive/read' && m === 'POST') {
      const { id, fileId, account, offset, max, query } = await readBody(req);
      try { return send(res, 200, await accounts.driveRead({ id, fileId, account, offset, max, query })); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    // a mail's attachment, fetched from the mailbox when someone asks for it: its text (the page, the assistant),
    // or the file put in the notes (the user's click only)
    if (p === '/api/mail/attachment/read' && m === 'POST') {
      const { id, n, name, offset, max, query } = await readBody(req);
      try { return send(res, 200, await accounts.attachmentRead({ id, n, name, offset, max, query })); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/mail/attachment/save' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne range pas de fichier dans les notes : il le propose à l'utilisateur." });
      const { id, n, name } = await readBody(req);
      try { return send(res, 200, await accounts.attachmentSave({ id, n, name })); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/accounts/sync' && m === 'POST') {
      const { id } = await readBody(req);
      accounts.sync(String(id || '')).catch(() => {});
      return send(res, 200, { ok: true });
    }
    if (p === '/api/agenda' && m === 'GET') {
      try { return send(res, 200, eventsBetween(vault, q.get('from'), q.get('to') || q.get('from'), q.get('q') || '')); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/tags') return send(res, 200, vault.tags());
    if (p === '/api/stats') return send(res, 200, vault.stats());
    if (p === '/api/templates') {
      return send(res, 200, [...vault.notes.values()].filter((n) => n.isTemplate).map((n) => ({ id: n.id, name: n.name })));
    }
    if (p === '/api/asset' && m === 'POST') {
      const { name, data } = await readBody(req);
      const ext = path.extname(name || '').toLowerCase();
      if (!ASSET_EXT.has(ext)) return send(res, 400, { error: 'Unsupported file type' });
      const rel = vault.saveAsset(name, Buffer.from(String(data).replace(/^data:[^,]+,/, ''), 'base64'));
      return send(res, 200, { ok: true, path: rel });
    }
    // ---------- dashboard: tasks, homework and projects are the checkboxes of the notes (lib/tasks.js) ----------
    if (p === '/api/dashboard' && m === 'GET') {
      const from = /^\d{4}-\d{2}-\d{2}$/.test(q.get('from') || '') ? q.get('from') : today();
      const days = Math.min(Math.max(Number(q.get('days')) || 7, 1), 42);
      const start = new Date(from + 'T12:00:00');
      const to = localDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + days - 1));
      let events = [];
      try { events = eventsBetween(vault, from, to); } catch { /* no agenda */ }
      const list = accounts.list();
      const lessons = schoolLib.timetableIds(list);
      // each event says whether the page may move or delete it (else why not), and where a new one may go
      for (const e of events) {
        const it = vault.items.get(e.id);
        e.blocked = it ? actionsLib.eventBlocked(it, list.find((x) => x.id === it.source)) : 'Événement introuvable.';
        e.recurring = Boolean(it?.event.recurring);
        if (it && lessons.has(it.source)) e.lesson = true; // a lesson of a timetable (Pronote): grouped in the day
      }
      // school: the public holidays of these days (computed here), the tests of the next three weeks
      const school = { holidays: schoolLib.holidays(vault, from, to), exams: schoolLib.examsAhead(vault, { today: today(), accounts: list }) };
      return send(res, 200, { ...tasksLib.dashboard(vault), from, days, events, ...school, flashcards: flashLib.due(vault, today()), calendars: list.filter(hasCalendar).length, writable: actionsLib.writableCalendars(list) });
    }
    // ---------- school: which public holidays, and the revisions of a test (the user's click) ----------
    if (p === '/api/school' && m === 'GET') {
      return send(res, 200, { holidays: schoolLib.regionOf(vault), regions: School.REGIONS, zones: School.ZONES });
    }
    if (p === '/api/school' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit ses jours fériés." });
      const b = await readBody(req, 4 * 1024);
      if (!Object.prototype.hasOwnProperty.call(School.REGIONS, String(b.holidays))) return send(res, 400, { error: 'Choix des jours fériés inconnu.' });
      accounts._setSetting('holidays', String(b.holidays));
      broadcast({ type: 'tasks' }); // the home pages read the week again
      return send(res, 200, { ok: true, holidays: String(b.holidays) });
    }
    if (p === '/api/school/revisions' && m === 'POST') {
      // the assistant adds its own tasks (add_task); this button belongs to the home page
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: 'Les révisions se prévoient depuis l\'accueil.' });
      const b = await readBody(req, 8 * 1024);
      if (eventBusy.has('rev:' + b.key)) return send(res, 409, { error: 'Révisions déjà en cours d\'ajout.' });
      eventBusy.add('rev:' + b.key);
      try {
        const out = schoolLib.planRevisions(vault, b.key, { today: today(), accounts: accounts.list() });
        broadcast({ type: 'tasks' });
        return send(res, 200, { ok: true, ...out });
      } catch (e) { return send(res, e.status || 400, { error: e.message }); } finally { eventBusy.delete('rev:' + b.key); }
    }
    // ---------- reminders of this PC (lib/reminders.js): read only, shown by the page; none for another device ----------
    if (p === '/api/reminders' && m === 'GET') {
      const settings = remindersLib.settingsOf(accounts.settings().reminders);
      if (req.cortexRemote) return send(res, 200, { remote: true, settings, reminders: [] }); // no notification without a push service
      return send(res, 200, { settings, reminders: remindersLib.unshown(remindersLib.forVault(vault, { accounts: accounts.list(), settings }), remShown), now: new Date().toISOString() });
    }
    // a page is about to show one: first: false when another page (the application, a browser, another port) did
    if (p === '/api/reminders/shown' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seule la page montre les rappels." });
      if (req.cortexRemote) return send(res, 403, { error: 'Les rappels ne s\'affichent que sur le PC.' });
      try { return send(res, 200, { first: remShown.claim((await readBody(req, 1024))?.id) }); } catch (e) { return send(res, 400, { error: e.status ? e.message : 'Rappel inconnu.' }); }
    }
    if (p === '/api/reminders/settings' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle ses rappels." });
      if (req.cortexRemote) return send(res, 403, { error: 'Les rappels se règlent sur le PC.' });
      let settings;
      try { settings = remindersLib.validate(await readBody(req, 4 * 1024), accounts.settings().reminders); } catch (e) { return send(res, 400, { error: e.message }); }
      accounts._setSetting('reminders', settings);
      broadcast({ type: 'reminders' }); // the other pages of this PC read them again
      return send(res, 200, { ok: true, settings, reminders: remindersLib.unshown(remindersLib.forVault(vault, { accounts: accounts.list(), settings }), remShown) });
    }
    // ---------- flashcards (lib/flashcards.js): the decks, the cards of the day, the user's answer to one ----------
    if (p === '/api/flashcards' && m === 'GET') return send(res, 200, flashLib.due(vault, today()));
    if (p === '/api/flashcards/session' && m === 'GET') { // no deck: all of them; deck= (empty): the cards of #flashcards alone
      return send(res, 200, flashLib.session(vault, today(), q.has('deck') ? String(q.get('deck')).toLowerCase() : null));
    }
    if (p === '/api/flashcards/review' && m === 'POST') {
      // the planning is written by the user's review only; the assistant prepares cards on a « Note » card
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur révise ses fiches : l'assistant en prépare sur une carte « Note »." });
      const b = await readBody(req, 8 * 1024);
      const n = vault.notes.get(String(b.note || ''));
      // a note with a textStatus waits for the user (online only, checked in the background); the others were read by
      // the vault itself (on a Google Drive disk too): only a placeholder attribute set since then keeps them away
      let online = Boolean(n?.textStatus);
      if (n && !online) {
        const cc = vault.cloudCheck();
        try { online = await (cc.isPlaceholder ? cc.isPlaceholder(vault.safePath(n.id)) : cc.isCloudOnly(vault.safePath(n.id))); } catch { online = true; }
      }
      if (online) return send(res, 409, { error: "Cette note est « en ligne uniquement » : ouvre-la d'abord pour qu'elle soit sur ce PC.", cloud: true });
      try { // a second click on the same card finds its planning changed: 409, never written twice
        const out = flashLib.review(vault, { note: b.note, key: b.key, grade: b.grade }, today());
        broadcast({ type: 'tasks' }); // the home pages count again
        return send(res, 200, { ok: true, ...out });
      } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    }
    if (p.startsWith('/api/tasks') || p === '/api/projects') {
      if (p === '/api/tasks' && m === 'GET') { // what the assistant lists (mcp.js list_tasks)
        return send(res, 200, tasksLib.forAssistant(vault, { scope: q.get('scope') || 'open', kind: q.get('kind') || '', subject: q.get('subject') || '', project: q.get('project') || '', query: q.get('q') || '' }));
      }
      if (m !== 'POST') return send(res, 405, { error: 'POST attendu' });
      const b = await readBody(req, 16 * 1024);
      const chat = String(req.headers['x-cortex-chat'] || ''); // set when the assistant asks (mcp.js), never by the page
      try {
        let out;
        if (p === '/api/tasks') {
          const t = { quick: b.quick, text: b.text, due: b.due, kind: b.kind, subject: b.subject, project: b.project, important: b.important };
          if (chat) return send(res, 200, { ok: true, task: vault.assistantTasks.add(t, chat) });
          out = { task: tasksLib.addTask(vault, t) };
        } else if (p === '/api/tasks/toggle') {
          if (b.id) return send(res, 200, { ok: true, ...vault.assistantTasks.toggle(b.id, b.done !== false, chat) }); // from the assistant (complete_task)
          out = tasksLib.toggleTask(vault, { note: b.note, line: b.line, raw: b.raw, done: b.done !== false });
        }
        else if (p === '/api/tasks/due') out = tasksLib.setTaskDue(vault, { note: b.note, line: b.line, raw: b.raw, due: b.due || null });
        else if (p === '/api/tasks/remove') out = tasksLib.removeTask(vault, { note: b.note, line: b.line, raw: b.raw });
        else if (p === '/api/projects') out = { project: tasksLib.addProject(vault, b.name) };
        else return send(res, 404, { error: 'Unknown endpoint' });
        broadcast({ type: 'tasks' });
        return send(res, 200, { ok: true, ...out });
      } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    }
    if (p === '/api/daily' && m === 'POST') {
      // optional { date: "YYYY-MM-DD" } from the calendar; default = today (local time)
      const body = await readBody(req).catch(() => ({}));
      let date = today();
      if (body.date !== undefined) {
        const d = String(body.date);
        const ok = /^\d{4}-\d{2}-\d{2}$/.test(d) && localDate(new Date(d + 'T12:00:00')) === d;
        if (!ok) return send(res, 400, { error: 'Date invalide' });
        date = d;
      }
      const id = 'Journal/' + date;
      if (!vault.exists(id)) vault.write(id, dailyBody(date));
      return send(res, 200, { ok: true, id });
    }
    // « Note rapide » (the phone, typed or dictated): a line « - HH:MM texte » under « ## Notes rapides » of today's
    // note (this PC's clock), nothing else touched; the user's own words only, never the assistant
    // where it goes: today's note of this PC (« Journal du jour » of the phone), nothing created
    if (p === '/api/capture' && m === 'GET') { const id = captureLib.todayId(); return send(res, 200, { id, exists: vault.exists(id) }); }
    if (p === '/api/capture' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant n'écrit pas de note rapide : il propose une note sur une carte." });
      const b = await readBody(req, 64 * 1024);
      try {
        const r = await captureLib.capture(vault, b.text, { newNote: dailyBody });
        return send(res, 200, { ok: true, ...r });
      } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    }
    return send(res, 404, { error: 'Unknown endpoint' });
  }

  const server = http.createServer(async (req, res) => {
    // Local = this PC itself: loopback socket, addressed to localhost, not relayed by a proxy.
    // Anything else is remote (Tailscale serve, a reverse proxy): mode serveur + Cortex password only.
    const sock = String(req.socket.remoteAddress || '');
    const loop = /^(::1$|127\.|::ffff:127\.)/.test(sock);
    const proxied = Boolean(req.headers['x-forwarded-for'] || req.headers.forwarded || req.headers['tailscale-user-login']);
    const local = loop && !proxied && ALLOWED_HOSTS.has(String(req.headers.host).toLowerCase());
    req.cortexRemote = !local;
    // Anti DNS-rebinding: on this PC, only requests addressed to localhost.
    if (!local && loop && !proxied) return send(res, 403, { error: 'Forbidden host' });
    const url = new URL(req.url, 'http://cortex.local');
    if (!local) {
      if (!REMOTE_ON) return send(res, 403, { error: 'Accès à distance désactivé sur ce PC.' });
      if (!remoteAuth.status().hasPassword) return send(res, 403, { error: "Mot de passe Cortex pas encore défini sur le PC serveur." });
      const ip = String(req.headers['x-forwarded-for'] || sock).split(',')[0].trim();
      if (url.pathname === '/api/auth/login' && req.method === 'POST') {
        if (req.headers['x-cortex'] !== '1') return send(res, 403, { error: 'Missing X-Cortex header' });
        try {
          const b = await readBody(req, 4096);
          const token = await remoteAuth.login(b.password, ip, req.headers['user-agent'] || '');
          if (!token) return send(res, 401, { error: 'Mot de passe incorrect.' });
          const secure = String(req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
          res.setHeader('Set-Cookie', `cortex_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`);
          return send(res, 200, { ok: true });
        } catch (e) { return send(res, 429, { error: e.message }); }
      }
      const open = url.pathname === '/login.html';
      if (!open && !remoteAuth.verify(sessionCookie(req))) {
        if (url.pathname.startsWith('/api/')) return send(res, 401, { error: 'Connexion requise.' });
        res.writeHead(302, { Location: '/login.html', 'Cache-Control': 'no-store' });
        return res.end();
      }
      // never a shell, nor the password setting, from another device
      if (url.pathname.startsWith('/api/term/') || url.pathname === '/api/remote/password' || url.pathname === '/api/remote/enable') return send(res, 403, { error: 'Pas depuis un autre appareil.' });
    }
    try {
      if (url.pathname.startsWith('/api/')) {
        // Anti-CSRF: mutations need a custom header, which a cross-site page cannot send without a CORS preflight we never approve.
        if (req.method !== 'GET' && req.headers['x-cortex'] !== '1') return send(res, 403, { error: 'Missing X-Cortex header' });
        return await api(req, res, url);
      }
      // three.js ES modules for the 3D brain (only its build/ and examples/jsm/ folders)
      if (url.pathname.startsWith('/vendor/three/')) {
        const threeRoot = path.join(__dirname, 'node_modules', 'three');
        const full = path.resolve(threeRoot, decodeURIComponent(url.pathname.slice('/vendor/three/'.length)));
        const jsmDir = path.join(threeRoot, 'examples', 'jsm');
        const okDir = [path.join(threeRoot, 'build'), jsmDir].some((d) => full.startsWith(d + path.sep));
        if (!okDir || path.extname(full) !== '.js') return send(res, 404, { error: 'Not found' });
        // packaged app: electron-builder drops "examples" folders, the addons ship in resources/three-jsm
        if (full.startsWith(jsmDir + path.sep) && !fs.existsSync(full) && process.resourcesPath) {
          const alt = path.join(process.resourcesPath, 'three-jsm', path.relative(jsmDir, full));
          if (alt.startsWith(path.join(process.resourcesPath, 'three-jsm') + path.sep)) return serveFile(res, alt, { 'Cache-Control': 'max-age=86400' });
        }
        return serveFile(res, full, { 'Cache-Control': 'max-age=86400' });
      }
      if (url.pathname.startsWith('/vendor/')) {
        const f = VENDOR[url.pathname.slice(8)];
        // the Word editor is built from editor/ with Cortex: never an old bundle after an update
        const cache = f && f.startsWith('public/vendor-built/') ? 'no-cache' : 'max-age=86400';
        return f ? serveFile(res, path.join(__dirname, f), { 'Cache-Control': cache }) : send(res, 404, { error: 'Not found' });
      }
      if (url.pathname.startsWith('/file/')) {
        const rel = decodeURIComponent(url.pathname.slice(6));
        const full = path.resolve(VAULT_DIR, rel);
        if (!full.startsWith(VAULT_DIR + path.sep) || !ASSET_EXT.has(path.extname(full).toLowerCase())) return send(res, 404, { error: 'Not found' });
        return serveVaultFile(res, full);
      }
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const full = path.resolve(PUBLIC, rel);
      if (!full.startsWith(PUBLIC + path.sep)) return send(res, 404, { error: 'Not found' });
      // frames: Cortex's own (PDF, previews) and this PC's (the Excel / PowerPoint editor, on its own port); a frame can never be sent to the internet
      const frames = /\.html$/i.test(full) ? { 'Content-Security-Policy': "frame-src 'self' blob: data: http://127.0.0.1:*" } : {};
      return serveFile(res, full, { 'Cache-Control': 'no-cache', ...frames });
    } catch (e) {
      return send(res, e.tooBig ? 413 : 500, { error: e.message });
    }
  });

  return new Promise((resolve, reject) => {
      const onListening = () => {
        PORT = server.address().port;
        ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
        process.env.CORTEX_API_URL = `http://127.0.0.1:${PORT}`; // the MCP server (Claude account engine) asks us for search by meaning
        if (semantic.enabled) semantic.start();
        accounts.start();
        const url = `http://localhost:${PORT}`;
        log(`Cortex prêt → ${url} | Vault: ${VAULT_DIR} | Notes: ${vault.notes.size}`);
        resolve({ server, url, port: PORT, vault, accounts, actions, close: () => { term.killAll(); watcher.close(); server.close(); if (ooEditor) ooEditor.then((e) => e.close(), () => {}); } });
      };
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && fallbackPort) { server.listen(0, '127.0.0.1', onListening); }
        else reject(err);
      });
      server.listen(PORT, '127.0.0.1', onListening);
    });
}

module.exports = { startServer };

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name, def) => {
    const i = args.indexOf('--' + name);
    return i >= 0 && args[i + 1] ? args[i + 1] : def;
  };
  startServer({
    vaultDir: arg('vault', process.env.CORTEX_VAULT),
    port: Number(arg('port', process.env.CORTEX_PORT || 4747)),
    fallbackPort: false,
  }).then(({ url }) => {
    if (args.includes('--open')) exec(process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open ${url}` : `xdg-open ${url}`);
  }).catch((e) => { console.error(e.message); process.exit(1); });
}
