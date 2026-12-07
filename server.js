#!/usr/bin/env node
// Cortex web server: local-only HTTP API + UI for the Markdown vault.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { Vault } = require('./lib/vault');
const { generateHubs } = require('./lib/hubs');
const aiClaude = require('./lib/ai-claude'); // engine 1 (preferred): the user's Claude sign-in via Claude Code
const { Semantic } = require('./lib/semantic'); // search by meaning (local embeddings)
const { isDoc } = require('./lib/docs'); // Word, Excel, PowerPoint, LibreOffice, .txt/.csv
const { Profile } = require('./lib/profile'); // "Moi": the user's profile note
const { Accounts } = require('./lib/accounts'); // mail and calendar accounts
const { dataDir } = require('./lib/items');
const { Deducer } = require('./lib/deduce');
const { Interviews } = require('./lib/interview');
const { Chats } = require('./lib/chats');
const actionsLib = require('./lib/actions');
const tasksLib = require('./lib/tasks');
const remindersLib = require('./lib/reminders');
const { Remote, sessionCookie, SESSION_DAYS } = require('./lib/remote');
const machine = require('./lib/machine'); // several PCs: this PC's identity, portable sources
const catalogue = require('./lib/catalogue'); // what each PC has on its own disks, seen from the others
const term = require('./lib/term'); // integrated terminal
const officePreview = require('./lib/office-preview'); // faithful preview of Excel and PowerPoint files (PDF cache of this PC)
const onlyoffice = require('./lib/onlyoffice'); // the Excel / PowerPoint editor: downloaded on demand, served on its own origin
const ocr = require('./lib/ocr'); // text recognition of scans and pictures: languages downloaded on demand, text kept on this PC
const { explain: explainError } = require('./public/errors.js'); // « fetch failed » -> a sentence in French
const { ROUTES, NEXT } = require('./lib/routes'); // the API, by domain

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

  // ---------- text recognition (off until the user installs it; one file at a time, after startup) ----------
  const ocrQueue = new ocr.OcrQueue(vault, { onChange: (st) => broadcast({ type: 'ocr', ...st }) });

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
    if (!file || !(/\.(md|pdf)$/i.test(file) || isDoc(file) || ocr.isImage(file))) return;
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
        if (ocr.isImage(f) && mnt && !mnt.images) continue; // pictures turned off for that source
        const before = /\.md$/i.test(f) ? vault.notes.get(id) : null;
        if (before && fs.existsSync(f)) {
          try { if (fs.readFileSync(f, 'utf8') !== before.content) vault.history.snapshot(id, before.content, before.mtime, { force: true, reason: 'external' }); } catch { /* unreadable */ }
        }
        if (/\.(docx|xlsx|pptx|pdf)$/i.test(f) && fs.existsSync(f)) { vault.snapshotExternal(id).catch(() => { /* unreadable */ }); }
        if (fs.existsSync(f)) vault._loadFile(f);
        else { vault.notes.delete(id); vault.ocrImages?.delete(f); }
        ids.push(id);
      }
      if (ocrStarted) ocrQueue.kick(); // a new scan or picture: read when the pass gets to it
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
    if (ocrStarted) ocrQueue.kick(); // scanned PDFs found: their turn comes
  };
  let ocrStarted = false; // the pass never runs at startup: it waits for the PDFs' text and a quiet moment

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
    if (ocrStarted) ocrQueue.kick();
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

  // A file that is online only is never read (that would download it): its attributes, or its text never read, say so.
  const cloudOnly = async (n) => {
    if (n.textStatus === 'cloud') return true;
    return vault.cloudCheck().isCloudOnly(n.file);
  };

  // ---------- API: the routes are in lib/routes/, by domain, asked in turn (lib/routes/index.js) ----------
  // what the routes share (their ctx): the state of this server and its helpers. PORT is read at each request.
  const shared = {
    get PORT() { return PORT; },
    VAULT_DIR, REMOTE_ON, vault, previews, clients, broadcast, semantic, profile,
    profileChanged, accounts, deducer, deduceChanged, runDeduce, interviews, chats, remShown,
    chatGen, chatRuns, actions, eventBusy, actionsLog, remoteAuth, listMounts, addMount,
    removeMount, machineName, send, readBody, serveVaultFile, allowedFile, resolveFile, localDate,
    today, fillTemplate, dailyBody, noteSummary, ooStatus, cloudOnly, ASSET_EXT, ocrQueue,
  };
  async function api(req, res, url) {
    const ctx = { ...shared, req, res, url, p: url.pathname, q: url.searchParams, m: req.method, NEXT };
    for (const route of ROUTES) if (await route(ctx) !== NEXT) return;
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
        const ocrTimer = setTimeout(() => { ocrStarted = true; ocrQueue.kick(); }, Number(process.env.CORTEX_OCR_DELAY_MS) || 30000);
        ocrTimer.unref?.();
        const url = `http://localhost:${PORT}`;
        log(`Cortex prêt → ${url} | Vault: ${VAULT_DIR} | Notes: ${vault.notes.size}`);
        resolve({ server, url, port: PORT, vault, accounts, actions, close: () => { term.killAll(); watcher.close(); server.close(); ocrQueue.stop(); ocr.store.flush(); if (ooEditor) ooEditor.then((e) => e.close(), () => {}); } });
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
