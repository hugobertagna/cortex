// « Mise à jour » d'un Cortex lancé depuis le code (menu du dossier de notes → Mise à jour…) : dit la version, la
// branche et les commits à récupérer, et fait le `git pull` à la place de l'utilisateur. Seulement là où le code est
// un dépôt git (jamais l'application installée ni la portable, qui ont electron-updater : lib/updates.js ; jamais le
// serveur, que scripts/vm/update.sh met à jour tout seul, avec retour en arrière et redémarrage du service).
//   - git est lancé sans shell (execFile), par son chemin complet trouvé dans les dossiers absolus du PATH, avec
//     des arguments fixes : aucun texte de la page n'arrive dans une commande ;
//   - `git pull --ff-only` seulement : jamais de reset, de stash, de fusion ni de changement de branche. Refus, en
//     français, si ce n'est pas un dépôt, si la branche n'est pas develop ou main (BRANCHES), si elle ne suit aucune
//     branche distante, si un fichier suivi est modifié, si la branche a des commits à elle ;
//   - après le pull : ce qui a changé (commits, fichiers), et ce qu'il reste à faire. L'éditeur est reconstruit ici
//     (node scripts/build-editor.js, sans shell) s'il a changé ; `npm install` n'est jamais lancé d'ici (les modules
//     natifs chargés par Cortex sont verrouillés sous Windows, et npm ne se lance pas sans shell) : la fenêtre donne
//     la commande. Cortex ne se relance pas tout seul : la fenêtre dit de le relancer, ou de recharger la page.
// Testé par test/test_self_update.js sur un faux dépôt local (jamais le vrai GitHub).
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const BRANCHES = ['develop', 'main']; // git flow : la suite, les versions publiées
const MAX_COMMITS = 30; // affichés dans la fenêtre
const MAX_FILES = 400;
const GIT_MS = 20e3;
const NET_MS = 90e3; // fetch, pull
const BUILD_MS = 10 * 60e3;

class UpdateError extends Error {
  constructor(message, status = 409, code = '') { super(message); this.status = status; this.code = code; }
}

const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
// git par son chemin complet : les dossiers du PATH donnés en entier seulement (un relatif comme « . » trouverait
// un git du dossier courant), comme findClaude de lib/ai-claude.js
function findGit(env = process.env) {
  if (env.CORTEX_GIT_PATH && isFile(env.CORTEX_GIT_PATH)) return env.CORTEX_GIT_PATH;
  const exe = process.platform === 'win32' ? 'git.exe' : 'git';
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter((d) => d && path.isAbsolute(d));
  if (process.platform === 'win32') for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')]) if (base) dirs.push(path.join(base, 'Git', 'cmd'));
  return dirs.map((d) => path.join(d, exe)).find(isFile) || null;
}

// le code de Cortex est-il un dépôt git ? (.git : un dossier, ou un fichier dans un worktree) ; jamais l'application
// empaquetée (app.asar)
function isCheckout(root) {
  if (/[\\/]app\.asar(?:[\\/]|$)/.test(root)) return false;
  try { fs.statSync(path.join(root, '.git')); return true; } catch { return false; }
}

// ce qu'il reste à faire après un pull, d'après les fichiers changés (chemins du dépôt, avec des /)
function needsOf(files) {
  const has = (re) => files.some((f) => re.test(f));
  const install = has(/^package(?:-lock)?\.json$/);
  const build = has(/^editor\/|^scripts\/build-editor\.js$/);
  // ce que le processus de Cortex a déjà chargé : serveur, routes, outils, application ; et ce que la page partage
  // avec le serveur par require (public/*.js)
  const restart = install || has(/^(?:server\.js|mcp\.js|lib\/|electron\/|public\/[^/]+\.js$)/);
  const reload = !restart && (build || has(/^public\//));
  return { install, build, restart, reload };
}

class SelfUpdate {
  // root : le dossier du code ; git : chemin de git (tests) ; build : reconstruit l'éditeur (tests : un faux)
  constructor({ root = path.resolve(__dirname, '..'), git, build, env = process.env } = {}) {
    this.root = root;
    this._git = git;
    this._build = build;
    this._env = env;
    this.busy = false;
  }

  get available() { return isCheckout(this.root); }

  _run(args, { timeout = GIT_MS } = {}) {
    const git = this._git || findGit(this._env);
    if (!git) return Promise.reject(new UpdateError("Git n'est pas installé sur ce PC (ou pas dans le PATH) : installe « Git for Windows », puis relance Cortex.", 400, 'no-git'));
    // jamais de fenêtre ni de question (mot de passe, identifiants) : git échoue plutôt que d'attendre
    const env = { ...this._env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '', LC_ALL: 'C', LANG: 'C', GIT_OPTIONAL_LOCKS: '0' };
    return new Promise((resolve, reject) => {
      execFile(git, ['-C', this.root, '-c', 'core.quotepath=false', ...args], { env, timeout, windowsHide: true, maxBuffer: 4 << 20, encoding: 'utf8' }, (err, stdout, stderr) => {
        if (err) { err.stderr = String(stderr || ''); err.stdout = String(stdout || ''); return reject(err); }
        resolve(String(stdout).replace(/\r\n/g, '\n').replace(/\s+$/, '')); // pas le début : « status --porcelain » commence par une espace
      });
    });
  }

  _version() { try { return String(JSON.parse(fs.readFileSync(path.join(this.root, 'package.json'), 'utf8')).version || ''); } catch { return ''; } }

  // ce que git sait sans réseau : branche, commit, branche suivie, fichiers modifiés, retard et avance
  async _local() {
    if (!this.available) throw new UpdateError("Ce Cortex n'est pas lancé depuis le code (pas de dépôt git) : il se met à jour par Réglages → Mises à jour.", 400, 'no-repo');
    const s = { available: true, version: this._version(), branch: '', commit: '', upstream: '', dirty: [], behind: 0, ahead: 0, commits: [], blocked: null };
    try { s.commit = await this._run(['rev-parse', '--short', 'HEAD']); } catch (e) {
      if (e instanceof UpdateError) throw e;
      throw new UpdateError('Le dossier du code de Cortex n’est pas un dépôt git utilisable.', 400, 'no-repo');
    }
    s.branch = await this._run(['rev-parse', '--abbrev-ref', 'HEAD']);
    try { s.upstream = await this._run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']); } catch { s.upstream = ''; }
    const st = await this._run(['status', '--porcelain', '--untracked-files=no']);
    s.dirty = st ? st.split('\n').map((l) => l.slice(3).trim()).filter(Boolean) : [];
    if (s.upstream) {
      const [ahead, behind] = (await this._run(['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'])).split(/\s+/).map(Number);
      s.ahead = ahead || 0;
      s.behind = behind || 0;
      if (s.behind) {
        const log = await this._run(['log', `--max-count=${MAX_COMMITS}`, '--format=%h%x09%s', 'HEAD..@{upstream}']);
        s.commits = log ? log.split('\n').map((l) => { const i = l.indexOf('\t'); return { id: l.slice(0, i), title: l.slice(i + 1).slice(0, 200) }; }) : [];
      }
    }
    s.blocked = this._blocked(s);
    return s;
  }

  // pourquoi le pull ne se fera pas : { code, message } ; null = rien ne l'empêche
  _blocked(s) {
    if (s.branch === 'HEAD') return { code: 'detached', message: "Le code n'est sur aucune branche (HEAD détaché) : reviens sur develop ou main dans un terminal, puis réessaie." };
    if (!BRANCHES.includes(s.branch)) return { code: 'branch', message: `Le code est sur la branche « ${s.branch} » : la mise à jour ne se fait que sur develop ou main. Cortex ne change jamais de branche à ta place.` };
    if (!s.upstream) return { code: 'upstream', message: `La branche « ${s.branch} » ne suit aucune branche de GitHub : rien à récupérer.` };
    if (s.dirty.length) {
      const some = s.dirty.slice(0, 5).join(', ') + (s.dirty.length > 5 ? `… (${s.dirty.length} fichiers)` : '');
      return { code: 'dirty', message: `Des fichiers du code ont été modifiés sur ce PC (${some}) : Cortex n'y touche pas. Enregistre-les (commit) ou annule-les dans un terminal, puis réessaie.` };
    }
    if (s.ahead) return { code: 'ahead', message: `La branche a ${s.ahead} commit${s.ahead > 1 ? 's' : ''} qui ne ${s.ahead > 1 ? 'sont' : 'est'} pas sur GitHub : la mise à jour ne se fait qu'en avance rapide. Pousse-${s.ahead > 1 ? 'les' : 'le'} ou règle cela dans un terminal.` };
    return null;
  }

  _netError(e) {
    if (e instanceof UpdateError) return e;
    if (e.killed) return new UpdateError('Le dépôt de Cortex ne répond pas (délai dépassé) : vérifie ta connexion, puis réessaie.', 504, 'network');
    const t = e.stderr || e.message || '';
    if (/could not resolve host|unable to access|could not read from remote|connection (?:timed out|refused|reset)|network is unreachable|failed to connect/i.test(t)) return new UpdateError('Impossible de joindre le dépôt de Cortex : vérifie ta connexion, puis réessaie.', 502, 'network');
    if (/authentication failed|could not read username|terminal prompts disabled|permission denied \(publickey\)/i.test(t)) return new UpdateError("Le dépôt de Cortex demande une connexion que Cortex ne fait pas à ta place : lance « git pull » une fois dans un terminal.", 502, 'auth');
    return null;
  }

  // l'état, sans réseau ; fetch: true = demande d'abord au dépôt distant ce qui est nouveau (« Chercher »)
  async status({ fetch = false } = {}) {
    if (!this.available) return { available: false };
    const s = await this._local();
    if (fetch && s.upstream && s.branch !== 'HEAD') {
      if (this.busy) throw new UpdateError('Une mise à jour est déjà en cours.', 409, 'busy');
      this.busy = true;
      try { await this._run(['fetch', '--quiet', '--no-tags'], { timeout: NET_MS }); } catch (e) {
        throw this._netError(e) || new UpdateError('La recherche de mises à jour a échoué : ' + lastLine(e), 502, 'fetch');
      } finally { this.busy = false; }
      return { ...(await this._local()), checked: true };
    }
    return s;
  }

  // le pull : { from, to, commits, files, needs, built, buildError, status }
  async pull() {
    if (this.busy) throw new UpdateError('Une mise à jour est déjà en cours.', 409, 'busy');
    this.busy = true;
    try {
      const before = await this._local();
      if (before.blocked) throw new UpdateError(before.blocked.message, 409, before.blocked.code);
      const from = await this._run(['rev-parse', 'HEAD']);
      try {
        await this._run(['pull', '--ff-only', '--no-rebase', '--no-tags', '--quiet'], { timeout: NET_MS });
      } catch (e) {
        const net = this._netError(e);
        if (net) throw net;
        if (/not possible to fast-forward|diverging|divergent/i.test(e.stderr || '')) throw new UpdateError("La branche de ce PC et celle de GitHub ont divergé : la mise à jour ne se fait qu'en avance rapide. Règle cela dans un terminal.", 409, 'diverged');
        if (/would be overwritten|untracked working tree files/i.test(e.stderr || '')) throw new UpdateError("Un fichier de ce PC serait écrasé par la mise à jour : Cortex n'y touche pas. Déplace-le ou supprime-le, puis réessaie. " + lastLine(e), 409, 'dirty');
        throw new UpdateError('La mise à jour a échoué, rien n’a été changé : ' + lastLine(e), 500, 'pull');
      }
      const to = await this._run(['rev-parse', 'HEAD']);
      const out = { from: from.slice(0, 7), to: to.slice(0, 7), updated: from !== to, commits: [], files: [], needs: needsOf([]), built: false, buildError: '' };
      if (out.updated) {
        const log = await this._run(['log', `--max-count=${MAX_COMMITS}`, '--format=%h%x09%s', `${from}..${to}`]);
        out.commits = log ? log.split('\n').map((l) => { const i = l.indexOf('\t'); return { id: l.slice(0, i), title: l.slice(i + 1).slice(0, 200) }; }) : [];
        out.total = Number(await this._run(['rev-list', '--count', `${from}..${to}`])) || out.commits.length;
        const names = await this._run(['diff', '--name-only', from, to]);
        const files = names ? names.split('\n').filter(Boolean) : [];
        out.needs = needsOf(files);
        out.fileCount = files.length;
        out.files = files.slice(0, MAX_FILES);
        // l'éditeur a changé et les modules non : reconstruit ici (npm install le reconstruirait de toute façon)
        if (out.needs.build && !out.needs.install) {
          try { await (this._build || buildEditor)(this.root); out.built = true; } catch (e) { out.buildError = lastLine(e); }
        }
      }
      out.version = this._version();
      out.status = await this._local();
      return out;
    } finally { this.busy = false; }
  }
}

const lastLine = (e) => String((e && (e.stderr || e.message)) || '').trim().split(/\r?\n/).filter(Boolean).pop()?.slice(0, 300) || 'erreur inconnue';

// node scripts/build-editor.js, sans shell, par le Node qui fait tourner Cortex (Electron : ELECTRON_RUN_AS_NODE)
function buildEditor(root) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [path.join(root, 'scripts', 'build-editor.js')], { cwd: root, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: BUILD_MS, windowsHide: true, maxBuffer: 8 << 20 }, (err, stdout, stderr) => {
      if (err) { err.stderr = String(stderr || ''); return reject(err); }
      resolve();
    });
  });
}

module.exports = { SelfUpdate, UpdateError, findGit, isCheckout, needsOf, BRANCHES };
