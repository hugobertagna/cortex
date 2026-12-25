#!/usr/bin/env node
// Cortex web server: local-only HTTP API + UI for the Markdown vault.
'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec } = require('child_process');
const { Vault } = require('./lib/vault');
const { prepareFolder, codeFolder } = require('./lib/start-folder');
const { watchTree } = require('./lib/watch-tree'); // changes on the disk, on Linux too
const { generateHubs } = require('./lib/hubs');
const aiClaude = require('./lib/ai-claude'); // engine 1 (preferred): the user's Claude sign-in via Claude Code
const { Semantic } = require('./lib/semantic'); // search by meaning (local embeddings)
const { GiveWay } = require('./lib/give-way'); // the voice and the assistant's answers before the background work
const { isDoc } = require('./lib/docs'); // Word, Excel, PowerPoint, LibreOffice, .txt/.csv
const { Profile } = require('./lib/profile'); // "Moi": the user's profile note
const { Accounts } = require('./lib/accounts'); // mail and calendar accounts
const { dataDir } = require('./lib/items');
const { Deducer, TRUSTED_SENDERS } = require('./lib/deduce');
const { DocLearner } = require('./lib/learn-docs');
const { ProfileSorter } = require('./lib/profile-sort'); // « Trier pour moi », and the duplicates among the proposals
const { SpendBatch } = require('./lib/spend-batch'); // « Envoyer plusieurs »
const { SpendLots } = require('./lib/spend-lots'); // the cards in lots
const { MoneyAnswer } = require('./lib/money-answer'); // « L'assistant peut lire mon argent »
const { AutoSort } = require('./lib/auto-sort'); // « Trier tout seul ce qui est sûr »
const { checkProfile } = require('./lib/profile-check'); // « Vérifier mon profil »: corrections proposed, one by one
const { Expenses } = require('./lib/expenses'); // « Mes dépenses récurrentes »: the bills found in the mails
const { Money } = require('./lib/money'); // every expense of Mes Dépenses, read and changed from Cortex (« Dépenses » of the Argent screen)
const { SpendUndo } = require('./lib/spend-undo'); // « Annuler » right after « Ajouter »
const { SpendSay } = require('./lib/spend-say'); // « ajoute 12 € de resto », typed or dictated to the assistant
const { Spending, typedRef } = require('./lib/spending'); // the expenses of the mails, sent to the user's Mes Dépenses at a click
const { Tricount } = require('./lib/tricount'); // the user's tricounts, by their sharing link
const { TricountCards } = require('./lib/tricount-cards');
const { TricountWrite } = require('./lib/tricount-write'); // « Ajouter au Tricount », on the user's click
const { TricountAuto, TICK_MS } = require('./lib/tricount-auto');
const { AutoAdd } = require('./lib/auto-add');
const { Bank } = require('./lib/bank'); // the bank, read by a separate service of the server (scripts/vm/banque/)
const { BankDoor } = require('./lib/bank-door');
const { BankBox, outings } = require('./lib/bank-box');
const { Groups } = require('./lib/groups');
const { Subscriptions } = require('./lib/subscriptions-box');
const { MesDepenses } = require('./lib/mes-depenses'); // the user's budget app (its API key, encrypted)
const { Interviews } = require('./lib/interview');
const { Chats } = require('./lib/chats');
const actionsLib = require('./lib/actions');
const staleLib = require('./lib/stale');
const { MailActions, route: mailRoute, dedupe: mailDedupe } = require('./lib/mail-actions');
const tasksLib = require('./lib/tasks');
const remindersLib = require('./lib/reminders');
const { Remote, sessionCookie, clientKey, SESSION_DAYS } = require('./lib/remote');
const calm = require('./lib/calm'); // la mise à jour du serveur attend que personne ne parle
const { tokenPath } = require('./lib/routes/relay');
const { ASK: SIRI_ASK } = require('./lib/routes/siri');
const { MasterKey } = require('./lib/master-key');
const passkeys = require('./lib/passkeys');
const { OneDriveSync } = require('./lib/onedrive-sync');
const { OneDriveMount } = require('./lib/onedrive-mount');
const { attachDesktop } = require('./lib/desktop-view');
const localAuth = require('./lib/local-auth'); // the secret of this launch, asked of every request of this PC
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
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const ASSET_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.pdf']);

// what the phone reads to put Cortex on its home screen, asked for without the cookie of the session: nothing of the user
const INSTALL = new Set(['/manifest.webmanifest', '/icon-180.png', '/icon.svg']);

// « PC seulement » : ce qui ne se fait que sur le PC où Cortex tourne, par l'utilisateur lui-même. La porte d'entrée
// le refuse à un autre appareil (mode serveur) et à l'assistant (X-Cortex-Chat), avant toute route. Testé entrée par
// entrée par test/test_gate.js. [méthode ('*' = toutes), chemin, true = ce chemin et tout ce qui est dessous]
const PC_ONLY = [
  ['*', '/api/term', true], // le terminal intégré : un shell
  ['*', '/api/remote/password'], // le mot de passe Cortex
  ['*', '/api/remote/enable'], // le mode serveur lui-même
  ['*', '/api/remote/user'], // l'identifiant de connexion
  ['*', '/api/remote/unlock'], // déverrouiller les secrets du serveur
  ['POST', '/api/onedrive-sync'], // le jeton OneDrive du serveur
  ['*', '/api/remote/totp'], // le code à 6 chiffres et les codes de récupération
  ['*', '/api/accounts/share'], // la phrase secrète des comptes partagés : c'est aussi le mot de passe Cortex
  ['*', '/api/places', true], // les disques et dossiers de ce PC
  ['POST', '/api/mounts'], // brancher un dossier de ce PC
  ['DELETE', '/api/mounts'],
  ['POST', '/api/hubs'],
  ['POST', '/api/ai/login'], // la connexion au compte Claude de ce PC (dans son terminal intégré)
  ['POST', '/api/ai/update'],
  ['POST', '/api/ai/logout'],
  ['*', '/api/self-update', true], // git pull du code de Cortex (lib/self-update.js) : une commande sur ce PC
];
const matches = (list) => (p, m) => list.some(([mm, pp, tree]) => (mm === '*' || mm === m) && (p === pp || (tree && p.startsWith(pp + '/'))));
const pcOnly = matches(PC_ONLY);
// « mode serveur » (CORTEX_SERVER=1 : Cortex sur la VM Linux, sans écran ni Office) : ce qui n'a de sens que sur un
// PC Windows répond 404 à tout le monde, même avec le secret local. Testé par test/test_server_mode.js.
const SERVER_OFF = [
  ['*', '/api/term', true], // pas de shell sur le serveur
  ['*', '/api/places', true], // ses disques ne sont pas les tiens
  ['POST', '/api/mounts'],
  ['DELETE', '/api/mounts'],
  ['*', '/api/onlyoffice', true], // l'éditeur Excel / PowerPoint reste sur les PC
  ['POST', '/api/ai/update'],
  ['*', '/api/self-update', true], // le serveur est mis à jour par scripts/vm/update.sh, pas par un bouton
];
const serverOff = matches(SERVER_OFF);

// the pages: no frame but Cortex's own, scripts of Cortex only (no inline script; WebAssembly for the Word editor),
// frames of Cortex and of this PC (the Excel / PowerPoint editor, on its own port), never sent to the internet
const PAGE_HEADERS = {
  'Content-Security-Policy': "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'; frame-src 'self' blob: data: http://127.0.0.1:*",
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
};
// a page's import map (three.js of the 3D map) is the only script written in a page: allowed by its own hash.
// The browser hashes the script as parsed, line ends turned into \n: a page checked out with CRLF (Git on Windows,
// core.autocrlf) must be hashed the same way, or the import map is refused and the 3D map does not load
const pageHeaders = (html) => {
  const maps = [...html.matchAll(/<script type="importmap">([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`);
  if (!maps.length) return PAGE_HEADERS;
  return { ...PAGE_HEADERS, 'Content-Security-Policy': PAGE_HEADERS['Content-Security-Policy'].replace("script-src 'self'", `script-src 'self' ${maps.join(' ')}`) };
};
// a browser of this PC that does not have the secret of this launch: how to open Cortex
const HOW_TO_OPEN = (port) => `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Cortex</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:36em;margin:12vh auto;padding:0 1.2em;color:#222}code{background:#eee;padding:.1em .3em;border-radius:4px}</style></head>
<body><h1>Ouvre Cortex par son application</h1>
<p>Cortex tourne sur ce PC, mais cette fenêtre n'a pas sa clé : il ne s'ouvre que depuis son application (menu Démarrer, ou l'icône près de l'horloge).</p>
<p>Lancé par <code>npm run serve</code> ? Ouvre l'adresse d'ouverture affichée dans la fenêtre de commande (elle commence par <code>http://localhost:${port}/?k=</code>). Elle ne sert qu'une fois : la suivante s'y affiche aussitôt.</p>
</body></html>`;

function startServer({ vaultDir, port = 4747, fallbackPort = true, log = console.log, remote = process.env.CORTEX_REMOTE === '1', server: serverMode = process.env.CORTEX_SERVER === '1', bank = new Bank() } = {}) {
  const VAULT_DIR = path.resolve(vaultDir || codeFolder(__dirname));
  require('./lib/net').patient(); // the services given time to answer, even while Cortex is busy
  // mode serveur : les secrets des comptes sous la clé maîtresse (lib/master-key.js), verrouillée jusqu'à la connexion
  const masterKey = serverMode ? new MasterKey({ dir: dataDir(VAULT_DIR) }) : null;
  if (masterKey?.unlockFromKeep()) log('Clé des secrets relue (« rester déverrouillé » choisi) : comptes et mails repartent sans connexion.');
  if (masterKey) require('./lib/secrets').useMasterKey(masterKey);
  // les sauvegardes du serveur (lib/backup.js) : chaque jour, chiffrées, dans le coffre (donc dans OneDrive)
  const backup = serverMode ? new (require('./lib/backup').Backup)({ dataDir: dataDir(VAULT_DIR), destDir: path.join(VAULT_DIR, '.cortex-serveur', 'sauvegardes'), masterKey }) : null;
  if (backup && process.env.CORTEX_BACKUP !== '0') backup.start();
  // les relais des PC (lib/relay.js) : la copie du OneDrive de l'école et les mails d'Outlook qu'un PC envoie par
  // l'appli ; seulement chez le propriétaire du serveur (relayRoot), dans son dossier et ses données locales
  const relayAt = require('./lib/relay').relayRoot();
  const relayDir = path.join(dataDir(VAULT_DIR), 'relay');
  require('./lib/pcmail').setRelayDirs(relayAt ? { inbox: path.join(relayDir, 'mail'), outbox: path.join(relayDir, 'outbox') } : {});
  const relay = relayAt ? new (require('./lib/relay').Relay)({ root: relayAt, dir: relayDir, inbox: require('./lib/pcmail').inboxDir(), outbox: require('./lib/pcmail').outboxDir() }) : null;
  // les notifications du téléphone (lib/push.js) : le serveur, toujours allumé, prévient
  const push = serverMode ? new (require('./lib/push').Push)({ dir: dataDir(VAULT_DIR), contact: () => { try { return JSON.parse(fs.readFileSync(path.join(VAULT_DIR, '.cortex.json'), 'utf8')).serverUrl || null; } catch { return null; } } }) : null;
  const notify = (m) => { if (push) push.notify(m).catch((e) => console.error('notification :', e.message)); };
  // redémarré et verrouillé : le téléphone le dit (son service worker n'a pas de session et affiche « déverrouille »)
  if (push && masterKey && !masterKey.unlocked) setTimeout(() => notify({ title: 'Cortex attend ton mot de passe', body: 'Il a redémarré : ouvre-le pour le déverrouiller.', tag: 'locked' }), 20000).unref?.();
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
  const spoke = { at: null }; // when the last event was said, for a page that was still opening (« hello » of /api/events)
  const broadcast = (event) => {
    spoke.at = performance.now();
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of clients) res.write(data);
  };

  // ---------- search by meaning (off until the user turns it on) ----------
  const giveWay = new GiveWay();
  const semantic = new Semantic(vault, { giveWay, onChange: () => broadcast({ type: 'semantic', status: semantic.status() }) });
  vault.semantic = semantic; // the assistant's search_by_meaning tool goes through the vault

  // ---------- text recognition (off until the user installs it; one file at a time, after startup) ----------
  const ocrQueue = new ocr.OcrQueue(vault, { giveWay, onChange: (st) => broadcast({ type: 'ocr', ...st }) });

  // ---------- "Moi": profile note + facts proposed by the assistant, accepted by the user ----------
  const profile = new Profile(vault);
  const profileChanged = () => broadcast({ type: 'profile', suggestions: profile.waiting(), sorts: sorter.clicked(), sorting: sorter.sorting });

  // ---------- connected accounts: Gmail, calendars (synced in the background) ----------
  const accounts = new Accounts(vault, {
    onChange: () => broadcast({ type: 'accounts', accounts: accounts.list() }),
    onItems: (ids) => semantic.notesChanged(ids),
  });
  // Google Drive for the assistant (mcp.js through the routes, lib/ai.js directly): search, and the text of one file. Read only.
  vault.assistantDrive = { search: (query, opts) => accounts.driveSearch(query, opts), read: (ref) => accounts.driveRead(ref), also: (query, opts) => accounts.driveAlso(query, opts) };
  // the text of a mail's attachment, for lib/ai.js (mcp.js goes through /api/mail/attachment/read). Read only.
  vault.assistantMail = { readAttachment: (ref) => accounts.attachmentRead(ref) };
  vault.profileSuggest = (args) => { const r = profile.suggest({ ...args, origin: 'assistant', source: null }); profileChanged(); return r; };

  // the cards, expenses and history of what the mails held besides facts (lib/mail-actions.js)
  const mailActions = new MailActions({ dir: dataDir(VAULT_DIR) });
  // the user's own addresses (their boxes): a mail they wrote never adds an appointment by itself
  const ownAddresses = () => new Set(accounts.list().flatMap((a) => [a.user, ...(String(a.label || '').match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || [])]).filter(Boolean).map((x) => String(x).toLowerCase()));
  const mailFromMe = (id) => {
    const m = vault.items.get(id)?.mail;
    return Boolean(m) && (ownAddresses().has(String(m.fromAddress || '').toLowerCase()) || (m.labels || []).some((l) => /^(envoyés|sent|sent items|éléments envoyés)$/i.test(l)));
  };
  const removeAdded = (undo) => accounts.eventWrite(undo.account, 'delete', { uid: undo.uid, ref: undo.ref || null });
  // Google Agenda shows Gmail's bookings late: a copy Cortex wrote meanwhile is removed (lib/mail-actions.js dedupe)
  const agendaEvents = () => [...vault.items.values()].filter((it) => it.kind === 'event' && it.event).map((it) => it.event);
  // every agenda read again now (Gmail may just have added a booking to Google Agenda itself), then all their
  // events: what is looked at before Cortex creates an appointment (lib/mail-actions.js findSame). Two calls at
  // once share the same reading
  let agendaRead = null;
  const freshAgenda = () => {
    if (!agendaRead) {
      agendaRead = (async () => {
        for (const a of accounts.list()) if (['gcal', 'ics', 'caldav', 'outlook'].includes(a.type)) await accounts.sync(a.id).catch(() => {});
        return agendaEvents();
      })().finally(() => { agendaRead = null; });
    }
    return agendaRead;
  };
  setInterval(async () => {
    try {
      const gone = await mailDedupe({ store: mailActions, events: agendaEvents(), remove: removeAdded });
      if (gone.length) broadcast({ type: 'mail-actions', pending: mailActions.list(), added: gone.map((t) => `doublon retiré : « ${t} »`) });
    } catch (e) { console.error('mail actions, doublons:', e.message); }
  }, 10 * 60e3).unref();
  // ---------- who reads the mails: the user's server when it does (always on), else each PC that has it on ----------
  // The server, its reading on, writes « mailReader: "server" » in the folder of notes' .cortex.json (synced): the
  // PCs then never read the mails themselves (nothing found, added or proposed twice). Its reading off, it removes it.
  const cfgPath = path.join(VAULT_DIR, '.cortex.json');
  const cfgRead = () => { try { return JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch { return {}; } };
  const mailOnServer = () => cfgRead().mailReader === 'server';
  const markMailReader = () => {
    if (!serverMode) return;
    const on = deducer.status().enabled;
    const cfg = cfgRead();
    if (on === (cfg.mailReader === 'server')) return;
    if (on) cfg.mailReader = 'server'; else delete cfg.mailReader;
    try { fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n'); } catch (e) { console.error('lecture des mails, réglage:', e.message); }
  };
  // The documents too: the server writes the folders it reads in « docReader » (their names, the same on every PC), and
  // the PCs leave them to it. Two readings of one document made two cards, worded otherwise
  const docsOnServer = () => { const l = cfgRead().docReader; return Array.isArray(l) ? l.map(String) : []; };
  const markDocReader = () => {
    if (!serverMode) return;
    const list = learner.reads();
    const cfg = cfgRead();
    if (JSON.stringify(list) === JSON.stringify(cfg.docReader || [])) return;
    if (list.length) cfg.docReader = list; else delete cfg.docReader;
    try { fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n'); } catch (e) { console.error('lecture des documents, réglage:', e.message); }
  };
  // ---------- facts from the mails (off by default, per PC): lib/deduce.js ----------
  const deducer = new Deducer(vault, profile, {
    dir: dataDir(VAULT_DIR), complete: (o) => aiClaude.complete(o),
    // the papers of the mails (rent notices, invoices…), fetched from the mailbox, never kept (lib/accounts.js)
    attachmentText: async (it, att) => (await accounts.attachmentRead({ id: it.id, name: att.name, max: 4000 })).text,
    // appointments, tasks, expenses of the mails: to their place, or a card (lib/mail-actions.js)
    onActions: async (acts) => {
      const calendar = actionsLib.pickCalendar(actionsLib.writableCalendars(accounts.agendas()), accounts.favoriteCalendar());
      const r = await mailRoute(acts, {
        store: mailActions, calendar, events: agendaEvents(), freshEvents: freshAgenda, now: Date.now(),
        subjectOf: (id) => vault.items.get(id)?.mail?.subject || '',
        fromMe: mailFromMe, remove: removeAdded,
        write: (cal, ev) => accounts.eventWrite(cal.account, 'create', { ev: actionsLib.cleanAction({ type: 'event', ...ev }), calendarId: cal.id || null }),
        addTask: async (t) => { const r = tasksLib.addTask(vault, t); return { ref: { note: r.note, line: r.line, raw: r.raw } }; },
      });
      broadcast({ type: 'mail-actions', pending: mailActions.list(), added: r.added });
      if (r.added?.length) notify({ title: r.added.length > 1 ? `Cortex a ajouté ${r.added.length} choses` : 'Ajouté par Cortex', body: r.added.join('\n'), url: '/m.html#jour', tag: null });
      if (r.proposed) notify({ title: r.proposed > 1 ? `${r.proposed} cartes à valider` : 'Une carte à valider', body: 'Cortex a lu un mail et attend ton avis.', url: '/m.html', tag: 'cards' });
      return r;
    },
  });
  if (!serverMode) deducer.readsElsewhere = mailOnServer;
  // l'adresse du serveur (vue dans la première visite connectée par Tailscale), notée dans le dossier de notes : l'appli
  // des PC (electron/main.js) s'en sert pour ouvrir la page du serveur, le seul cerveau
  let serverUrlNoted = false;
  const noteServerUrl = (req) => {
    if (!serverMode || serverUrlNoted) return;
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(host)) return;
    serverUrlNoted = true;
    const cfg = cfgRead();
    if (cfg.serverUrl === `https://${host}`) return;
    cfg.serverUrl = `https://${host}`;
    try { fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n'); } catch (e) { console.error('adresse du serveur:', e.message); }
  };
  // un PC qui ouvre la page du serveur (CORTEX_SENSOR=1, mis par electron/main.js) : ni relevé des comptes ni
  // lecture des mails, que le serveur fait déjà ; il garde ses notes, la capture rapide, ses éditeurs
  const sensor = !serverMode && process.env.CORTEX_SENSOR === '1';
  markMailReader();
  // ---------- facts from the documents of the volumes, each one only once the user said yes: lib/learn-docs.js ----------
  const learner = new DocLearner(vault, profile, { dir: dataDir(VAULT_DIR), complete: (o) => aiClaude.complete(o), ocr: { installed: () => ocr.isInstalled(), recognize: (id) => ocrQueue.recognize(id) }, driveText: async (it) => (await accounts.driveRead({ id: it.id, max: 8000 })).text, ...(process.env.CORTEX_LEARN_DELAY_MS ? { delayMs: Number(process.env.CORTEX_LEARN_DELAY_MS) } : {}) });
  if (!serverMode) learner.readsElsewhere = docsOnServer;
  markDocReader();
  // the proposals waiting, sorted by Claude: at the user's click, or for the duplicates alone after a reading
  const sorter = new ProfileSorter(vault, profile, {
    dir: dataDir(VAULT_DIR), complete: (o) => aiClaude.complete(o), tasks: mailActions,
    trusted: () => [...TRUSTED_SENDERS, ...deducer.status().trusted],
    driveText: async (it) => (await accounts.driveRead({ id: it.id, max: 8000 })).text,
    onChange: () => { profileChanged(); broadcast({ type: 'mail-actions', pending: mailActions.list(), added: [] }); },
  });
  // the interview "Compléter mon profil": the only chats allowed to write the profile (lib/interview.js)
  const expenses = new Expenses(vault, { dir: dataDir(VAULT_DIR), attachmentText: async (it, att) => (await accounts.attachmentRead({ id: it.id, name: att.name, max: 4000 })).text });
  // Mes Dépenses (the user's budget app): its key (Accounts window) and the expenses found in the mails, each one
  // sent at the user's click on its card (lib/spending.js, lib/routes/spending.js)
  const mesDepenses = new MesDepenses({ dir: dataDir(VAULT_DIR) });
  const spending = new Spending(vault, {
    dir: dataDir(VAULT_DIR), client: mesDepenses, found: () => mailActions.expenses(), own: ownAddresses,
    attachmentText: async (id, name) => (await accounts.attachmentRead({ id, name, max: 8000 })).text,
    attachmentBytes: (id, name) => accounts.attachmentBytes({ id, name }),
  });
  const money = new Money({ client: mesDepenses, spending, onChange: () => { broadcast({ type: 'spending' }); autoAdd.kick(); } }); // an expense just left: seen at once by lib/auto-add.js
  // Tricount, read by the sharing links the user pasted (CORTEX_TRICOUNT_API: a fake one on this PC, for the tests)
  const tricount = new Tricount({ dir: dataDir(VAULT_DIR), ...(process.env.CORTEX_TRICOUNT_API ? { base: process.env.CORTEX_TRICOUNT_API } : {}) });
  const tricountCards = new TricountCards({ dir: dataDir(VAULT_DIR), tricount, spending, client: mesDepenses, settings: () => accounts.settings(), setSetting: (k, v) => accounts._setSetting(k, v) });
  // the operations of the user's bank, crossed with the purchases of the mails and the agenda (lib/bank-box.js). `bank`
  // gives status() and operations(); without a bank connected, nothing shows and nothing changes
  const bankBox = new BankBox({ dir: dataDir(VAULT_DIR), bank, spending, client: mesDepenses, events: (from, to) => outings(vault, accounts.list(), from, to), onChange: () => broadcast({ type: 'bank-cards' }) });
  spending.bank = bankBox;
  const spendUndo = new SpendUndo({ money, boxes: { bank: bankBox, mail: spending, tricount: tricountCards, said: { unsend: (id, expense) => spending.unsendRef(typedRef(id), expense) } } }); // « Annuler » right after « Ajouter »
  const tricountWrite = new TricountWrite({ dir: dataDir(VAULT_DIR), tricount, cards: tricountCards, bankBox, spending });
  // a subscription the user switched on: its line is written when the bank shows the next debit (lib/tricount-auto.js)
  const tricountAuto = new TricountAuto({ write: tricountWrite, notify, onChange: () => broadcast({ type: 'tricount' }) });
  const autoTick = () => { if (!(masterKey && !masterKey.unlocked)) { tricountAuto.tick().catch((e) => console.error('tricount :', e.message)); autoAdd.kick(); } };
  // the shared projects of the « Argent » screen, across the Tricounts, the bank and what the user notes by hand
  const groups = new Groups({ dir: dataDir(VAULT_DIR), tricount, tricountCards, spending, client: mesDepenses, bank, bankBox });
  groups.written = () => tricountWrite.written();
  tricountWrite.relook = () => { groups.soon = null; }; // a line was just written or taken out: what the groups read a moment ago is old
  bankBox.hintFor = (op) => groups.hintFor(op); // the card of an operation: its group, and the part to count
  bankBox.joinGroup = async (id, op, how) => { const did = await groups.accept(id, op, how); if (did) broadcast({ type: 'groups' }); if (did && how) broadcast({ type: 'tricount' }); return did; };
  bankBox.leaveGroup = async (op, did) => { await groups.release(op, did); broadcast({ type: 'groups' }); broadcast({ type: 'tricount' }); };
  tricountCards.unseenBacks = () => groups.unseenBacks(); // his refunds whose money shows nowhere
  tricountCards.paidParts = () => groups.paidParts(); // his shares that a transfer already settled
  // « Ajouter tout seul les paiements sûrs » (off by default): a new card payment of which everything is already known
  const autoAdd = new AutoAdd({
    dir: dataDir(VAULT_DIR), settings: () => accounts.settings(), setSetting: (k, v) => accounts._setSetting(k, v), bankBox, spending, money, undoer: spendUndo, tricount, groups,
    onChange: ({ money: some = false } = {}) => { broadcast({ type: 'auto-add' }); if (some) { broadcast({ type: 'spending' }); broadcast({ type: 'bank-cards' }); } },
  });
  // what the assistant may read of all this, when the user switched it on: a question, an answer (lib/money-answer.js)
  const moneyAnswer = new MoneyAnswer({ money, bankBox, groups, settings: () => accounts.settings(), setSetting: (k, v) => accounts._setSetting(k, v), onRead: (chat) => aiClaude.hideSession(chat), stillDue: (ref) => spendLots.stillDue(ref), waiting: () => tricountCards.waiting() });
  vault.assistantMoney = (chat, a) => moneyAnswer.read(chat, a);
  aiClaude.sweepSessions(); // a stop of Cortex in the middle of such an answer
  // the subscriptions found in the debits, watched (lib/subscriptions.js); only reads the bank and Mes Dépenses
  const subscriptions = new Subscriptions({ dir: dataDir(VAULT_DIR), vault, bankBox, spending, client: mesDepenses, expenses });
  // several checked expenses, sent one by one after one click; goes on when the page is closed, never resumed by itself
  const spendBatch = new SpendBatch({
    dir: dataDir(VAULT_DIR), spending, tricountCards, bankBox, delayMs: 10e3, // nothing leaves before: « Annuler »
    onChange: ({ end = false } = {}) => { broadcast({ type: 'spend-batch', ...spendBatch.status() }); if (end) { broadcast({ type: 'spending' }); broadcast({ type: 'tricount' }); broadcast({ type: 'bank-cards' }); } },
  });
  // « Trier tout seul ce qui est sûr » (off by default): the profile's cards and the expenses already in Mes Dépenses
  const autoSort = new AutoSort({
    settings: () => accounts.settings(), setSetting: (k, v) => accounts._setSetting(k, v), sorter, spending, tricountCards,
    onChange: ({ money = false } = {}) => { broadcast({ type: 'auto-sort', ...autoSort.status() }); if (money) { broadcast({ type: 'spending' }); broadcast({ type: 'tricount' }); } },
  });
  // the cards of the « Argent » screen, put in lots answered in one click (lib/spend-lots.js)
  const spendLots = new SpendLots({ dir: dataDir(VAULT_DIR), spending, tricountCards, bankBox, autoSort, onChange: () => { for (const type of ['spending', 'tricount', 'bank-cards']) broadcast({ type }); broadcast({ type: 'auto-sort', ...autoSort.status() }); } });
  // the interview may look in the papers (mails and their attachments, documents): what it finds is only proposed
  const interviews = new Interviews(profile, { vault, attachmentText: async (it, att) => (await accounts.attachmentRead({ id: it.id, name: att.name, max: 4000 })).text });
  // the conversations with the assistant, kept in the local data to be reopened (lib/chats.js)
  const chats = new Chats(dataDir(VAULT_DIR));
  // the reminders already shown, for every page of this PC (lib/reminders.js Shown)
  const remShown = new remindersLib.Shown(dataDir(VAULT_DIR));
  const chatGen = new Map(); // chatId -> deletions: an answer that ends after its conversation was deleted is not kept
  const chatRuns = new Map(); // chatId -> answers being written (AbortController), stopped by a deletion
  const actions = new actionsLib.Actions();
  // a card whose date is over, or whose request was done another way, leaves « À valider » (lib/stale.js). The world is
  // read once for all the cards of a same list
  let world = null;
  const staleWorld = () => { if (!world || Date.now() - world.now > 500) world = staleLib.worldOf({ vault, accounts, listTasks: tasksLib.listTasks }); return world; };
  actions.stale = (a, more) => staleLib.stale(a, Object.assign(Object.create(staleWorld()), more));
  mailActions.stale = (c) => staleLib.stale({ ...c, chatId: '', turn: 0 }, staleWorld());
  const once = new (require('./lib/once').Once)(dataDir(VAULT_DIR)); // a line of the quick capture sent twice (its answer lost) is written once
  const eventBusy = new Set(); // cards being written: a double click never writes the same event (or note) twice
  const phoneNotes = new (require('./lib/phone-note').PhoneNotes)(vault); // a note written on the phone, and its « Annuler »
  const eventUndo = new Map(); // undo id -> the event just created from the home page, for « Annuler » (lib/routes/actions.js)
  // what the user asks the assistant for, done at once when their own words ask for it (lib/direct-run.js)
  const direct = new (require('./lib/direct-run').Direct)({ vault, accounts, actions, broadcast: (e) => broadcast(e), log: (e) => actionsLog(e), chatLog: chats });
  // a booking made on a site and its appointment, called off together (lib/bookings.js)
  const bookings = new (require('./lib/bookings').Bookings)({ vault, accounts, actions, direct, log: (e) => actionsLog(e) });
  // « ajoute 12 € de resto »: an expense by the user's own words, without the model (lib/spend-say.js). What it did and what it
  // asks show with the rest
  const spendSay = new SpendSay({ spending, undo: spendUndo, client: mesDepenses, tricount: tricountWrite, bankBox, bin: new (require('./lib/spend-bin').SpendBin)({ dir: dataDir(VAULT_DIR) }),
    changed: () => { broadcast({ type: 'spending' }); broadcast({ type: 'bank-cards' }); broadcast({ type: 'tricount' }); },
    tell: (chatId) => broadcast({ type: 'actions', chatId, actions: actions.list(chatId), ...direct.view(chatId) }) });
  const directView = direct.view.bind(direct);
  direct.view = (chatId) => spendSay.with(chatId, directView(chatId));
  const assents = new (require('./lib/assent-run').Assent)({ actions, direct }); // « je valide », said or typed
  // Siri on an iPhone (lib/siri.js): the voice of a locked phone says the user's money only if he allowed it for that iPhone
  const { Siri, MONEY_SHUT } = require('./lib/siri');
  const siri = new Siri({ dir: dataDir(VAULT_DIR), direct, actions, assents, unheard: (chat) => spendSay.unheard(chat),
    // read in it before a restart too: the kept exchange says it, encrypted or not (lib/chats.js)
    moneyTouched: (chat) => moneyAnswer.touched(chat) || Boolean(chats.get(chat)?.turns?.some((t) => t.money)),
    hold: (chat, text) => { const h = actions.hold(chat, text); if (h) broadcast({ type: 'actions', chatId: chat, actions: actions.list(chat), ...direct.view(chat) }); return h; } });
  const readMoney = moneyAnswer.read.bind(moneyAnswer);
  moneyAnswer.read = async (chat, a) => (siri.shutsMoney(chat) ? { off: true, say: MONEY_SHUT } : readMoney(chat, a));
  // a free sentence about an expense, put by the assistant in a form Cortex reads: checked, said again, done at his yes only
  const proposals = new (require('./lib/spend-proposal').SpendProposal)({ say: spendSay, turn: (chat) => direct.turnOf(chat), ask: (chat, text, still) => direct.asksLast(chat, text, still) });
  const proposeSpend = vault.assistantSpend = async (chat, a) => {
    if (interviews.has(chat)) throw new Error("Pas de dépense pendant l'entretien.");
    if (siri.shutsMoney(chat)) return { off: true, say: MONEY_SHUT };
    if (!await moneyAnswer.look()) return { off: true, say: 'L\'assistant ne peut pas lire ton argent : dis la dépense avec son nom et son montant, Cortex la changera lui-même.' };
    moneyAnswer.cites(chat);
    return proposals.propose(chat, a);
  };
  // tasks added by the assistant: a brake, so that a runaway (or tricked) one cannot flood the list
  const tasksAdded = [];
  const tasksBrake = (now = Date.now(), max = 40) => {
    while (tasksAdded.length && now - tasksAdded[0] > 36e5) tasksAdded.shift();
    return tasksAdded.length < max;
  };
  // what the assistant may do with tasks (mcp.js through the routes, lib/ai.js directly): add one, tick one. Never in the interview.
  // the cards not validated yet, for lib/ai.js (mcp.js goes through /api/actions/waiting)
  vault.assistantCards = (days) => require('./lib/assist').waiting({ actions, mails: mailActions, ...days });
  vault.assistantTasks = {
    add(t, chat) {
      if (chat && interviews.has(chat)) throw new Error("Pas de tâche pendant l'entretien.");
      if (!tasksBrake()) throw new Error("Beaucoup de tâches ajoutées en une heure : l'utilisateur ajoutera les suivantes lui-même.");
      if (chat) moneyAnswer.guard(chat, t);
      // in a conversation, only what the user's message asks for is written; else a card (a tool without a
      // conversation, an MCP client of the user, writes as before)
      const doubt = chat ? moneyAnswer.doubt(chat, t) : null;
      const { why, due, other } = !chat ? {} : doubt ? { why: doubt } : direct.taskGate(chat, { type: 'task', text: String(t.text || ''), due: t.due || null });
      if (why) {
        const once = direct.once(chat, { type: 'task', due: t.due || null });
        actions.propose(chat, { ...actionsLib.cleanAction({ type: 'task', ...t }), ...(once ? { once } : {}) });
        broadcast({ type: 'actions', chatId: chat, actions: actions.list(chat), ...direct.view(chat) });
        return { card: `${require('./lib/assist').cardNote(why)}${once ? ` ${once} La carte le dit : dis-le aussi.` : ''}` };
      }
      const there = chat ? direct.taskThere(chat, due ? { ...t, due } : t) : null;
      if (there) return { ...there.task, tell: there.tell };
      const task = tasksLib.addTask(vault, due ? { ...t, due } : t);
      tasksAdded.push(Date.now()); // only what was really written counts
      broadcast({ type: 'tasks' });
      return chat ? { ...task, tell: direct.taskDone(chat, 'task', task, other)?.tell } : task;
    },
    toggle(id, done, chat) {
      if (chat && interviews.has(chat)) throw new Error("Pas de tâche pendant l'entretien.");
      const ref = tasksLib.byId(vault, id);
      const { why } = chat ? direct.taskGate(chat, { type: 'task_done', text: ref.text }) : {};
      if (why) throw new Error("Rien n'est coché : l'utilisateur n'a pas dit dans son message que c'est fait. Demande-lui en une phrase, ou laisse-le cocher.");
      const out = tasksLib.toggleTask(vault, { ...ref, done });
      broadcast({ type: 'tasks' });
      return { ...out, text: ref.text, ...(chat ? { tell: direct.taskDone(chat, done ? 'task_done' : 'task_open', { ...ref, ...out, text: ref.text })?.tell } : {}) };
    },
  };
  // what the user let Cortex do (a mail sent, an event changed...): a plain journal, out of the vault
  const tidyLater = new (require('./lib/tidy-later').TidyLater)({ dir: dataDir(VAULT_DIR), accounts, vault, log: (e) => actionsLog(e) });
  // « Range les mails de GitHub à part » : the user's rules (lib/mail-rules.js). A mail a card still needs stays in the
  // inbox, and so does, for a day at most, one the reading of the mails has not seen yet: a card may come of it
  const mailRules = new (require('./lib/mail-rules').MailRules)({
    vault, accounts, log: (e) => actionsLog(e), onChange: () => broadcast({ type: 'mail-rules' }),
    waiting: async () => new Set([...mailActions.list().map((c) => c.mailId), ...deducer.toRead(Date.now() - 864e5), ...await spending.openMails()]),
  });
  // « range les mails de GitHub à part »: a rule for one sender, by his own words too (lib/rule-say.js)
  const ruleSay = new (require('./lib/rule-say').RuleSay)({ rules: mailRules, tell: (chatId) => broadcast({ type: 'actions', chatId, actions: actions.list(chatId), ...direct.view(chatId) }) });
  const viewed = direct.view;
  direct.view = (chatId) => ruleSay.with(chatId, viewed(chatId));
  const actionsLog = (entry) => {
    try {
      fs.mkdirSync(dataDir(VAULT_DIR), { recursive: true });
      fs.appendFileSync(path.join(dataDir(VAULT_DIR), 'actions.log.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
    } catch (e) { console.error('actions log:', e.message); }
  };
  // mode serveur: on with --remote / CORTEX_REMOTE=1, or switched on from the settings (after a restart)
  const remoteAuth = new Remote({ dir: dataDir(VAULT_DIR), requireSecond: serverMode });
  const invite = serverMode ? new (require('./lib/invite').Invite)({ dir: dataDir(VAULT_DIR) }) : null;
  // mode serveur : les notes synchronisées avec OneDrive (lib/onedrive-sync.js), jeton chiffré par la clé maîtresse
  const odFile = path.join(dataDir(VAULT_DIR), 'onedrive-sync.json');
  const odRead = () => { try { return JSON.parse(fs.readFileSync(odFile, 'utf8')); } catch { return null; } };
  const S = require('./lib/secrets');
  const onedrive = serverMode ? new OneDriveSync({
    notesDir: VAULT_DIR, remotePath: '', stateDir: path.join(dataDir(VAULT_DIR), 'onedrive'),
    getConfig: async () => { const j = odRead(); return j ? { ...JSON.parse(await S.unprotect(j.secret)), remotePath: j.remotePath } : null; },
    saveToken: async (token) => { const j = odRead(); if (!j) return; const c = JSON.parse(await S.unprotect(j.secret)); S.writePrivate(odFile, JSON.stringify({ ...j, secret: await S.protect(JSON.stringify({ ...c, token })) })); },
    onChange: () => broadcast({ type: 'onedrive', status: onedrive.status() }),
  }) : null;
  if (onedrive) onedrive.start();
  // mode serveur (Linux) : tout le OneDrive vu comme ~/OneDrive, en lecture seule (lib/onedrive-mount.js) ; les
  // dossiers « OneDrive personnel », « Documents », « Bureau » de .cortex.json y sont trouvés comme sur un PC
  const odMountPoint = path.join(os.homedir(), 'OneDrive');
  const odMount = serverMode && process.platform === 'linux' && process.env.CORTEX_ONEDRIVE_MOUNT !== '0' ? new OneDriveMount({
    mountPoint: odMountPoint, external: process.env.CORTEX_ONEDRIVE_MOUNT === 'unit',
    stateDir: process.env.CORTEX_ONEDRIVE_MOUNT === 'unit' ? path.join(os.homedir(), '.cortex', 'onedrive-mount') : path.join(dataDir(VAULT_DIR), 'onedrive-mount'),
    getConfig: async () => { const j = odRead(); return j ? { ...JSON.parse(await S.unprotect(j.secret)), remotePath: j.remotePath } : null; },
    saveToken: async (token) => { const j = odRead(); if (!j) return; const c = JSON.parse(await S.unprotect(j.secret)); S.writePrivate(odFile, JSON.stringify({ ...j, secret: await S.protect(JSON.stringify({ ...c, token })) })); },
    onReady: () => { machine.cloudRoots({ fresh: true }); reloadAll(); },
    onChange: () => broadcast({ type: 'onedrive', status: onedrive?.status(), mount: odMount?.status() }),
  }) : null;
  if (odMount) {
    odMount.start();
    // les changements faits ailleurs (un PC, le site OneDrive) : relus tous les quarts d'heure (pas de surveillance
    // fichier par fichier sur un dossier distant)
    setInterval(() => { if (odMount.status().mounted) reloadAll(); }, 15 * 60e3).unref();
    process.once('exit', () => odMount.stop());
  }
  const REMOTE_ON = Boolean(remote) || remoteAuth.status().enabled;
  // what a session of another device keeps open (live updates, an answer of the assistant): closed when the
  // session ends (sign-out, new Cortex password, expiry), never left running for a device signed out
  const sessionStreams = new Map(); // session id -> Set(res)
  const holdStream = (sid, res) => {
    if (!sessionStreams.has(sid)) sessionStreams.set(sid, new Set());
    sessionStreams.get(sid).add(res);
    res.on('close', () => { sessionStreams.get(sid)?.delete(res); if (!sessionStreams.get(sid)?.size) sessionStreams.delete(sid); });
  };
  const closeStreams = (sid) => setImmediate(() => { // after the answer of the request that ended it (sign-out)
    for (const [id, set] of sessionStreams) {
      if (sid && id !== sid) continue;
      for (const r of set) if (!r.writableEnded) r.destroy();
    }
  });
  remoteAuth.onRevoke = closeStreams;
  // la banque (service à part sur la VM : lib/bank.js) : ce Cortex n'en a ni la clé, ni l'accord
  const bankDoor = new BankDoor({ bank, remoteAuth, file: path.join(dataDir(VAULT_DIR), 'bank.json'), changed: () => { broadcast({ type: 'bank' }); autoTick(); } });
  const expiryTimer = setInterval(() => { for (const id of sessionStreams.keys()) if (!remoteAuth.alive(id)) closeStreams(id); }, 60000);
  expiryTimer.unref?.();
  // the secret of this launch (lib/local-auth.js): asked of every request of this PC to /api/ and /file/; the
  // application sets it as a cookie, `npm run serve` prints an address that sets it once (/?k=…), mcp.js reads it
  // in a file of the local data
  const LOCAL_TOKEN = localAuth.newSecret();
  let bootCode = localAuth.newSecret();
  const bootUrl = () => `http://localhost:${PORT}/?k=${bootCode}`;
  // the mails seen as they arrive (lib/mail-watch.js), only while « Apprendre de mes mails » is on (one PC): a new mail
  // syncs its box, then is read at once, without waiting for the hour of dueAfterSync
  let watching = null;
  // a mail during a pass is read right after it (lib/mail-watch.js coalesce), never an hour later
  const readNewMails = require('./lib/mail-watch').coalesce(() => runDeduce());
  const watchMails = () => {
    const on = deducer.status().enabled && !deducer.elsewhere();
    if (on) accounts.watchMail(readNewMails);
    else if (watching) accounts.stopWatch();
    watching = on;
  };
  const deduceChanged = () => { markMailReader(); broadcast({ type: 'deduce', ...deducer.status() }); if (watching !== null && watching !== (deducer.status().enabled && !deducer.elsewhere())) watchMails(); };
  const runDeduce = (opts) => { // opts.untilDone: the user's click reads every mail left (lib/deduce.js)
    const tick = setInterval(deduceChanged, 2000);
    deduceChanged();
    return deducer.run(opts)
      .catch((e) => console.error('deduce:', e.message))
      .then((r) => { if (r?.suggested || r?.written) autoSort.after(); }) // the duplicates among what was just proposed
      .finally(() => { clearInterval(tick); deduceChanged(); profileChanged(); mailRules.kick(); });
  };
  accounts.onSynced = () => {
    autoSort.kick(); // new mails: an expense already in Mes Dépenses
    if (deducer.dueAfterSync()) runDeduce();
    if (watching !== null) watchMails(); // a Gmail box added since is watched too
    // a file added or changed in a connected Google Drive the user chose to learn from
    learner.changed([...vault.items.values()].filter((it) => it.kind === 'drive').map((it) => it.id));
  };
  // the documents of the volumes the user chose to scan (lib/learn-docs.js): every change is a page update, the end
  // of a pass a profile update too
  let learnBusy = false;
  const learnSaid = () => broadcast({ type: 'learn', ...learner.status() });
  const learnChanged = () => { markDocReader(); learnSaid(); }; // a folder turned on or off
  learner.onChange = () => {
    if (learner.running) learnSaid(); else learnChanged();
    if (learnBusy && !learner.running) { profileChanged(); autoSort.after(); }
    learnBusy = learner.running;
  };
  // the cards already waiting at the start, never compared with one another (a Cortex from before this comparison):
  // once, and only where Cortex reads the mails or the documents by itself already
  const startMs = Number(process.env.CORTEX_LEARN_START_MS) || 120e3;
  const compareTimer = setTimeout(() => { if (autoSort.on()) autoSort.run(); else if (learner._on().size || (deducer.status().enabled && !deducer.elsewhere())) sorter.auto(); }, startMs * 1.5);
  compareTimer.unref?.();
  // what was added while Cortex was closed: a pass once the start is over (the PDF text read again meanwhile)
  if (learner.status().on) learner.schedule(startMs);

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
  const oldTraces = () => { try { require('./lib/voice-trace').prune(dataDir(VAULT_DIR)); } catch (e) { console.error('trace de la voix :', e.message); } }; // 7 jours
  oldTraces();
  const catTimer = setInterval(() => { publishCatalogue(); oldTraces(); }, 30 * 60 * 1000); // at most every 30 min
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
      learner.changed(ids); // a document added or changed in a volume being learnt from: read a moment later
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
    learner.changed([id]); // its text is there: it can be learnt from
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
    const remote = (dir) => typeof odMountPoint === 'string' && (dir === odMountPoint || String(dir).startsWith(odMountPoint + path.sep));
    watchers = [VAULT_DIR, ...vault.mounts.map((m) => m.path).filter((d) => !remote(d))].map((dir) => {
      try { return watchTree(dir, onFsEvent(dir)); } catch { return null; }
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
    semantic.sync(); // what just came (OneDrive mounted) is found by its meaning too, its index taken back
  }
  function addMount(dir, wantedName, wantedLabel) {
    const asked = String(dir || '');
    // a network share (\\serveur\partage, //serveur, \\?\...): never by its address (Windows would send this
    // account's identity there); a mapped drive letter (Z:) stays possible
    if (/^[\\/]{2}/.test(asked)) throw new Error("Un dossier réseau ne se branche pas par son adresse (\\\\serveur\\partage) : branche-le par sa lettre de lecteur.");
    const full = path.resolve(asked);
    const lc = (x) => path.resolve(x).toLowerCase();
    const within = (a, b) => lc(a) === lc(b) || lc(a).startsWith(lc(b).endsWith(path.sep) ? lc(b) : lc(b) + path.sep);
    // the disk of the system and of this account (C:\, /) whole: Windows, the programs and every profile; a folder in it, yes
    if (lc(full) === lc(path.parse(full).root) && (process.platform !== 'win32' || lc(full) === lc(path.parse(os.homedir()).root))) {
      throw new Error(`Le disque ${full} entier ne se branche pas : choisis un dossier dedans (Documents, Bureau…).`);
    }
    // Cortex's own: its local data (mails, secrets, conversations) and its code
    const data = process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex', 'data');
    const hiddenOnTheWay = (outer, inner) => path.relative(outer, inner).split(path.sep).some((s) => s.startsWith('.')); // skipped by the scan
    if (within(full, data) || within(full, path.join(os.homedir(), '.cortex')) || (within(data, full) && !hiddenOnTheWay(full, data))) throw new Error('Ce dossier contient les données locales de Cortex : il ne se branche pas.');
    if (within(full, __dirname)) throw new Error('Ce dossier est celui du programme Cortex : il ne se branche pas.');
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
    learnChanged(); // a new volume: the page proposes to learn from it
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
      ? { 'Content-Disposition': 'inline', 'Content-Security-Policy': "frame-ancestors 'self'", 'X-Frame-Options': 'SAMEORIGIN', 'Cache-Control': 'private, no-store' }
      : { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'Cache-Control': 'private, no-store' };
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
  // a file served as it is (/file/, /api/file): never one online only (the page offers « Lire ce fichier »)
  const fileCloudOnly = (full) => vault.cloudCheck().isCloudOnly(full);
  const CLOUD_FILE = 'Fichier « en ligne uniquement » : Cortex ne le télécharge que si tu le demandes (« Lire ce fichier »).';

  // ---------- API: the routes are in lib/routes/, by domain, asked in turn (lib/routes/index.js) ----------
  // what the routes share (their ctx): the state of this server and its helpers. PORT is read at each request.
  // « Mise à jour » d'un Cortex lancé depuis le code (CORTEX_CODE_DIR : un faux dépôt, pour les tests)
  const selfUpdate = serverMode ? null : new (require('./lib/self-update').SelfUpdate)({ root: process.env.CORTEX_CODE_DIR || __dirname });
  const shared = {
    get PORT() { return PORT; },
    VAULT_DIR, REMOTE_ON, vault, previews, clients, spoke, broadcast, semantic, giveWay, profile,
    profileChanged, sorter, autoSort, autoAdd, accounts, mailActions, deducer, deduceChanged, runDeduce, learner, learnChanged, interviews, chats, remShown, sensor,
    checkProfile: () => checkProfile(profile, (o) => aiClaude.complete(o)), expenses, spending, spendUndo, money, spendBatch, spendLots, mesDepenses, tricount, tricountCards, tricountWrite, tricountAuto, autoTick, proposeSpend, bank, bankBox, bankDoor, groups, subscriptions, moneyAnswer,
    chatGen, chatRuns, actions, direct, spendSay, ruleSay, assents, bookings, eventBusy, eventUndo, phoneNotes, once, tidyLater, mailRules, actionsLog, remoteAuth, masterKey, onedrive, odMount, backup, push, relay, siri, invite, odFile, odRead, listMounts, addMount, freshAgenda,
    removeMount, machineName, send, readBody, serveVaultFile, allowedFile, resolveFile, localDate,
    today, fillTemplate, dailyBody, noteSummary, ooStatus, cloudOnly, fileCloudOnly, CLOUD_FILE, ASSET_EXT, ocrQueue, selfUpdate,
  };
  // the same single door for the API-key engine, inside this process (lib/ai.js), as for mcp.js (/api/actions/propose)
  vault.assistantActions = { propose: (chat, input) => require('./lib/routes/actions').propose(shared, chat, input) };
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
    const p = url.pathname;
    const guarded = p.startsWith('/api/') || p.startsWith('/file/'); // the data: never without the secret or a session
    const isPage = p === '/' || /\.html$/i.test(p);
    // Anti cross-site: what another site (or another port of this PC: same-site) asks is refused; no header = an
    // older client or mcp.js
    const site = String(req.headers['sec-fetch-site'] || '');
    if (guarded && (site === 'cross-site' || site === 'same-site')) return send(res, 403, { error: "Demande venue d'un autre site : refusée." });
    // « quelqu'un parle à Cortex ? », demandé par la mise à jour automatique du serveur : un code, rien d'autre
    if (serverMode && calm.answer(req, res, { path: p, local, shared })) return;
    // la réponse de la banque après l'accord : sans session (lib/bank-door.js), jamais journalisée
    if ((local || REMOTE_ON) && await bankDoor.answer(req, res, url)) return;
    if (local) {
      // the address that `npm run serve` printed: sets the secret of this launch, once, and goes to the page
      if (p === '/' && url.searchParams.has('k')) {
        if (!localAuth.same(url.searchParams.get('k'), bootCode)) {
          res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...PAGE_HEADERS });
          return res.end(HOW_TO_OPEN(PORT));
        }
        bootCode = localAuth.newSecret(); // used: the next one is printed
        log(`Adresse d'ouverture suivante (une seule fois) → ${bootUrl()}`);
        res.writeHead(302, { Location: '/', 'Set-Cookie': localAuth.setCookie(PORT, LOCAL_TOKEN), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        return res.end();
      }
      if ((guarded || isPage) && !localAuth.verify(req, PORT, LOCAL_TOKEN)) {
        if (guarded) return send(res, 401, { error: "Cortex ne répond qu'à son application : ouvre-le depuis elle, ou par l'adresse d'ouverture de « npm run serve »." });
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...PAGE_HEADERS });
        return res.end(HOW_TO_OPEN(PORT));
      }
    } else {
      if (!REMOTE_ON) return send(res, 403, { error: 'Accès à distance désactivé sur ce PC.' });
      // une personne invitée sur ce serveur (lib/invite.js) : sa page de bienvenue et ses réglages, sans session,
      // tant que le lien est valable (chaque appel vérifie le jeton)
      const invitePath = Boolean(invite?.pending) && (p === '/bienvenue.html' || p === '/bienvenue.js' || p.startsWith('/api/invite/'));
      if (!remoteAuth.status().hasPassword && !invitePath) {
        if (!isPage) return send(res, 403, { error: "Mot de passe Cortex pas encore défini sur le PC serveur." });
        // une personne invitée qui arrive sans son lien : le dire en clair, pas en JSON
        res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...PAGE_HEADERS });
        return res.end(require('./lib/google').PAGE('Cortex pas encore prêt', invite?.pending ? "Ouvre le lien d'invitation que tu as reçu : il te fera choisir ton identifiant et ton mot de passe." : "Ce Cortex n'a pas encore de mot de passe. Demande un lien d'invitation à la personne qui gère le serveur."));
      }
      const signedIn = (token) => {
        const viaTs = String(req.headers.host || '').toLowerCase().split(':')[0].endsWith('.ts.net'); // tailscale serve : HTTPS
        const secure = String(req.headers['x-forwarded-proto'] || '').includes('https') || viaTs ? '; Secure' : '';
        res.setHeader('Set-Cookie', `cortex_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`);
        return send(res, 200, { ok: true });
      };
      if (p === '/api/auth/login' && req.method === 'POST') {
        if (req.headers['x-cortex'] !== '1') return send(res, 403, { error: 'Missing X-Cortex header' });
        try {
          const b = await readBody(req, 4096);
          const token = await remoteAuth.login(b.password, clientKey(req), req.headers['user-agent'] || '', { user: b.user });
          if (!token) return send(res, 401, { error: 'Identifiant ou mot de passe incorrect.' });
          if (masterKey && !masterKey.unlocked) {
            await masterKey.unlock(b.password); // le mot de passe vient d'être vérifié
            // le fichier des comptes partagés arrivé des PC depuis : ouvert avec ce même mot de passe
            try { const sh = await accounts.shareStatus(); if (sh.enabled && !sh.unlocked) await accounts.shareUnlock(b.password); } catch { /* autre mot de passe sur les PC */ }
            await accounts.removePending().catch((e) => console.error('comptes à retirer :', e.message));
            accounts.syncAll().catch(() => {}); // les relevés mis de côté pendant le verrouillage repartent
            onedrive?.runOnce().catch(() => {});
          }
          // un second facteur est réglé : pas encore de session, un ticket pour l'étape 2
          if (typeof token === 'object') return send(res, 200, { ...token, options: token.passkeys.length ? passkeys.authenticationOptions(token, req) : undefined });
          return signedIn(token);
        } catch (e) { return send(res, e.status || 500, { error: e.message }); }
      }
      if (p === '/api/auth/second' && req.method === 'POST') {
        if (req.headers['x-cortex'] !== '1') return send(res, 403, { error: 'Missing X-Cortex header' });
        try {
          const b = await readBody(req, 16384);
          let proof = { totp: b.totp, recovery: b.recovery };
          if (b.passkey) {
            const challenge = remoteAuth.ticketChallenge(b.ticket);
            const k = challenge && remoteAuth.passkey(b.passkey.id);
            proof = { passkey: k ? await passkeys.verifyAuthentication(b.passkey, k, challenge, req) : null };
            if (!proof.passkey) proof = {};
          }
          const token = await remoteAuth.secondFactor(b.ticket, proof, clientKey(req));
          if (!token) return send(res, 401, { error: 'Code incorrect ou expiré : recommence la connexion.' });
          return signedIn(token);
        } catch (e) { return send(res, e.status || 500, { error: e.message }); }
      }
      // mode serveur redémarré : la clé des secrets n'est qu'en mémoire, une session d'avant ne suffit plus (sinon
      // rien ne la rouvrirait et les synchros resteraient en pause sans le dire) : on se reconnecte
      const restarted = Boolean(masterKey && !masterKey.unlocked);
      // la page de connexion et son script : les seuls fichiers servis sans session
      // la réponse de Google à une connexion lancée du téléphone : sans session (le navigateur ne l'envoie pas au
      // retour de Google), acceptée seulement pour une connexion en cours (lib/google.js webCallback)
      if (p === '/oauth/google' && req.method === 'GET') {
        const r = await require('./lib/google').webCallback(url.searchParams);
        res.writeHead(r.status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        return res.end(require('./lib/google').PAGE(r.title, `${r.text}<br><br><a href="/m.html" style="color:#a99cff">Revenir à Cortex</a>`));
      }
      // le jeton de relais d'un PC (lib/relay.js) : il n'ouvre que ses routes de copie (tokenPath), jamais une page,
      // une note ni ce que « Mes PC » règle ; faux ou révoqué → 401, et trop d'essais d'une adresse → 429
      let relayPc = null;
      const bearer = relay && tokenPath(p) ? /^Bearer ([A-Za-z0-9_-]+)$/.exec(String(req.headers.authorization || '')) : null;
      if (bearer) {
        const from = clientKey(req);
        if (relay.braked(from)) return send(res, 429, { error: "Trop d'essais ratés : réessaie dans dix minutes." });
        relayPc = relay.verify(bearer[1]);
        if (!relayPc) { relay.wrong(from); return send(res, 401, { error: 'Jeton de relais refusé : réactive les copies sur ce PC.' }); }
        req.cortexRelay = relayPc;
      }
      // la clé d'un iPhone pour Siri (lib/siri.js) : elle n'ouvre que cette route, et cette route ne s'ouvre que par elle
      // (jamais par une session), à l'adresse Tailscale seulement, jamais depuis Internet (Funnel). « say » : le
      // raccourci dit aussi un refus
      let siriPhone = null;
      if (p === SIRI_ASK) {
        const no = (status, error, say) => send(res, status, { error, say, more: 'fin' });
        const from = clientKey(req);
        const host = String(req.headers.host || '').toLowerCase().split(':')[0];
        if (!host.endsWith('.ts.net') || req.headers['tailscale-funnel-request']) return no(403, "Siri ne passe que par l'adresse Tailscale de Cortex.", "Je ne réponds que par l'adresse Tailscale de Cortex.");
        if (siri.braked(from)) return no(429, "Trop d'essais ratés : réessaie dans dix minutes.", "Trop d'essais ratés. Réessaie dans dix minutes.");
        const key = /^Bearer ([A-Za-z0-9_-]+)$/.exec(String(req.headers.authorization || ''));
        siriPhone = key && siri.verify(key[1]);
        if (!siriPhone) { siri.wrong(from); return no(401, 'Clé de Siri refusée.', 'Cortex ne reconnaît pas ce raccourci. Refais une clé dans Cortex, Réglages, Siri.'); }
        if (restarted) return no(401, 'Cortex a redémarré : reconnecte-toi.', 'Cortex a redémarré. Ouvre-le et tape ton mot de passe.');
        req.cortexSiri = siriPhone;
      }
      const open = p === '/login.html' || p === '/login.js' || p === '/sw.js' || INSTALL.has(p) || invitePath || Boolean(relayPc) || Boolean(siriPhone);
      const known = open ? null : remoteAuth.session(sessionCookie(req));
      const sid = restarted ? null : known;
      if (!open && !sid) {
        if (p.startsWith('/api/')) return send(res, 401, { error: restarted ? 'Cortex a redémarré : reconnecte-toi.' : 'Connexion requise.' });
        res.writeHead(302, { Location: restarted ? '/login.html?verrou=1' : '/login.html', 'Cache-Control': 'no-store' });
        return res.end();
      }
      if (sid) { holdStream(sid, res); noteServerUrl(req); }
      // never a shell, the password, the disks of this PC... from another device (PC_ONLY)
      if (pcOnly(p, req.method)) return send(res, 403, { error: 'Pas depuis un autre appareil : seulement sur le PC où Cortex tourne.' });
    }
    if (serverMode && serverOff(p, req.method)) return send(res, 404, { error: 'Indisponible sur le serveur' });
    // pas d'aiguillage entre plusieurs personnes devant ce Cortex (lib/hub.js répond lui-même à /hub/me) : rien à dire
    if (p === '/hub/me') { res.writeHead(204, { 'Cache-Control': 'no-store' }); return res.end(); }
    // nor for the assistant: what is « PC seulement » is the user's, at this PC
    if (req.headers['x-cortex-chat'] && pcOnly(p, req.method)) return send(res, 403, { error: "Réservé à l'utilisateur, sur le PC où Cortex tourne." });
    try {
      if (url.pathname.startsWith('/api/')) {
        // Anti-CSRF: mutations need a custom header, which a cross-site page cannot send without a CORS preflight we never approve.
        // (a request that carries the key of an iPhone was not made by a page: a browser never adds it by itself)
        if (req.method !== 'GET' && req.headers['x-cortex'] !== '1' && !req.cortexSiri) return send(res, 403, { error: 'Missing X-Cortex header' });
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
      // noVNC (la vue du Chrome du serveur, /bureau) : ses modules seulement
      if (url.pathname.startsWith('/vendor/novnc/') && serverMode) {
        const root = path.join(__dirname, 'node_modules', '@novnc', 'novnc');
        const full = path.resolve(root, decodeURIComponent(url.pathname.slice('/vendor/novnc/'.length)));
        if (![path.join(root, 'core'), path.join(root, 'vendor')].some((d) => full.startsWith(d + path.sep)) || path.extname(full) !== '.js') return send(res, 404, { error: 'Not found' });
        return serveFile(res, full, { 'Cache-Control': 'max-age=86400' });
      }
      if (p === '/bureau' && serverMode) return serveFile(res, path.join(PUBLIC, 'bureau.html'), { ...PAGE_HEADERS, 'Cache-Control': 'no-store' });
      // the drawing editor (Excalidraw), built by scripts/build-editor.js: its chunks, its style, its fonts, its licence
      if (url.pathname.startsWith('/vendor/excalidraw/')) {
        const base = path.join(PUBLIC, 'vendor-built', 'excalidraw');
        const full = path.resolve(base, decodeURIComponent(url.pathname.slice('/vendor/excalidraw/'.length)));
        if (!full.startsWith(base + path.sep) || !['.js', '.css', '.woff2', '.txt'].includes(path.extname(full).toLowerCase())) return send(res, 404, { error: 'Not found' });
        return serveFile(res, full, { 'Cache-Control': 'no-cache' });
      }
      // KaTeX (the formulas of a note, public/note-view.js): its script, its style, its fonts
      if (url.pathname.startsWith('/vendor/katex/')) {
        const f = /^(?:katex\.min\.(?:js|css)|fonts\/KaTeX_[\w-]+\.woff2)$/.exec(url.pathname.slice('/vendor/katex/'.length));
        return f ? serveFile(res, path.join(__dirname, 'node_modules', 'katex', 'dist', f[0]), { 'Cache-Control': 'max-age=86400' }) : send(res, 404, { error: 'Not found' });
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
        if (!vault.containedReal(full)) return send(res, 404, { error: 'Not found' }); // a link or a junction leading out of the folder
        if (await fileCloudOnly(full)) return send(res, 409, { error: CLOUD_FILE });
        return serveVaultFile(res, full);
      }
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const full = path.resolve(PUBLIC, rel);
      if (!full.startsWith(PUBLIC + path.sep)) return send(res, 404, { error: 'Not found' });
      if (/\.html$/i.test(full)) {
        return fs.readFile(full, 'utf8', (err, html) => {
          if (err) return send(res, 404, { error: 'Not found' });
          res.writeHead(200, { 'Content-Type': MIME['.html'], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache', ...pageHeaders(html) });
          res.end(html);
        });
      }
      return serveFile(res, full, { 'Cache-Control': 'no-cache' });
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
        // the words read before the first question, half of one processor at most
        setTimeout(() => { require('./lib/ask-search').prepare(vault, { rest: 15 }).catch(() => {}); }, 8000).unref();
        bankDoor.watch();
        setInterval(autoTick, TICK_MS).unref();
        // le carnet de santé (lib/health.js) : un élément qui passe au rouge (compte, sauvegarde, relais du PC…),
        // le téléphone prévenu une fois par panne, même après un redémarrage ; pas pendant l'attente du verrouillage
        if (push) {
          const alerts = new (require('./lib/health').AlertMemory)(path.join(dataDir(VAULT_DIR), 'health-alerts.json'));
          const { needsOf, noticeOf } = require('./lib/needs');
          shared.alerts = alerts;
          setInterval(async () => {
            if (masterKey && !masterKey.unlocked) return;
            try {
              const items = await require('./lib/routes/health').collect(shared);
              const notice = noticeOf(alerts.check(items), needsOf(items, (i) => alerts.lasts(i)));
              if (notice) notify(notice);
            } catch (e) { console.error('santé :', e.message); }
          }, 10 * 60e3).unref();
        }
        if (!sensor) {
          if (!(masterKey && !masterKey.unlocked)) accounts.removePending().catch(() => {}); // déverrouillé (« rester ouvert ») : tout de suite
          accounts.start();
          setTimeout(watchMails, 30000).unref?.(); // after the first sync
        } else log('Ce PC ouvre la page du serveur : relevés des comptes et lecture des mails laissés au serveur.');
        const ocrTimer = setTimeout(() => { ocrStarted = true; ocrQueue.kick(); }, Number(process.env.CORTEX_OCR_DELAY_MS) || 30000);
        ocrTimer.unref?.();
        // the secret, for mcp.js (the assistant, or an MCP client of the user): a file only this user reads
        try { localAuth.writeToken(PORT, LOCAL_TOKEN); } catch (e) { console.error('local secret:', e.message); }
        const url = `http://localhost:${PORT}`;
        log(`Cortex prêt → ${url} | Vault: ${VAULT_DIR} | Notes: ${vault.notes.size}`);
        log(`Pour ouvrir Cortex dans un navigateur de ce PC (adresse à usage unique) → ${bootUrl()}`);
        resolve({
          server, url, port: PORT, vault, accounts, actions, profile, sorter, spending, spendUndo, money, spendBatch, spendLots, tricountCards, tricountWrite, tricountAuto, autoAdd, bankBox, groups, subscriptions, moneyAnswer, mailRules, mailActions,
          token: LOCAL_TOKEN, // the application sets it as its cookie (electron/main.js); the tests send it
          bootUrl, // the address that sets it once in a browser (npm run serve, --open)
          direct, spendSay, // what the assistant does at once (lib/direct-run.js, lib/spend-say.js), for the tests
          // resolves when the shells of the terminal are over: awaited before leaving the process (lib/term.js, kill).
          // exiting: called from the process 'exit' event, where nothing can be awaited.
          close: ({ exiting = false } = {}) => { const shells = exiting ? term.killAtExit() : term.killAll(); spendBatch.close(); autoAdd.close(); money.close(); bankBox.close(); watcher.close(); accounts.stopWatch(); bankDoor.stop(); onedrive?.stop(); server.close(); clearInterval(expiryTimer); localAuth.removeToken(PORT, LOCAL_TOKEN); ocrQueue.stop(); ocr.store.flush(); if (ooEditor) ooEditor.then((e) => e.close(), () => {}); return Promise.resolve(shells).then(() => {}); },
        });
      };
      // mode serveur : la vue du Chrome du serveur (lib/desktop-view.js), même porte d'entrée que le reste
      attachDesktop(server, {
        // fermée avec sa session (déconnexion, nouveau mot de passe, expiration), comme les flux ouverts
        onOpen: (ws, sid) => {
          if (!sid) return;
          holdStream(sid, { writableEnded: false, destroy: () => ws.terminate(), on: (ev, fn) => ws.on(ev, fn) });
        },
        authorize: (req) => {
          if (!serverMode) return 404;
          if (req.headers['x-cortex-chat']) return 403;
          const host = String(req.headers.host || '').toLowerCase();
          let from = null;
          try { from = new URL(String(req.headers.origin)).host.toLowerCase(); } catch { /* pas d'origine */ }
          if (from !== host) return 403; // une page d'un autre site ne l'ouvre pas
          const loop = /^(::1$|127\.|::ffff:127\.)/.test(String(req.socket.remoteAddress || ''));
          const proxied = Boolean(req.headers['x-forwarded-for'] || req.headers.forwarded || req.headers['tailscale-user-login']);
          if (loop && !proxied) {
            if (!ALLOWED_HOSTS.has(host)) return 403; // comme la porte HTTP : un autre hôte en local est refusé
            return localAuth.verify(req, PORT, LOCAL_TOKEN) ? 0 : 401;
          }
          if (!REMOTE_ON) return 403;
          if (masterKey && !masterKey.unlocked) return 401; // redémarré : reconnexion d'abord
          const sid = remoteAuth.session(sessionCookie(req));
          return sid ? { sid } : 401;
        },
      });
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && fallbackPort) { server.listen(0, '127.0.0.1', onListening); }
        else reject(err);
      });
      server.listen(PORT, '127.0.0.1', onListening);
    });
}

module.exports = { startServer, PC_ONLY, pcOnly, SERVER_OFF, serverOff, PAGE_HEADERS };

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name, def) => {
    const i = args.indexOf('--' + name);
    return i >= 0 && args[i + 1] ? args[i + 1] : def;
  };
  const given = arg('vault', process.env.CORTEX_VAULT);
  if (!given) prepareFolder(codeFolder(__dirname), { root: __dirname, full: true }); // run from the code, for the first time: the welcome note
  startServer({
    vaultDir: given,
    port: Number(arg('port', process.env.CORTEX_PORT || 4747)),
    fallbackPort: false,
  }).then(({ bootUrl }) => {
    // npm start: the browser opens on the address that sets the secret (used, the next one is printed)
    if (args.includes('--open')) { const u = bootUrl(); exec(process.platform === 'win32' ? `start "" "${u}"` : process.platform === 'darwin' ? `open "${u}"` : `xdg-open "${u}"`); }
  }).catch((e) => { console.error(e.message); process.exit(1); });
}
