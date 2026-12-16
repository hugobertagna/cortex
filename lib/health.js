// Le carnet de santé : ce qui marche, ce qui ne marche plus et depuis quand, pour n'intervenir que quand il le faut.
// Fonctions pures : evaluate() transforme les états que les modules tiennent déjà (comptes, synchro des notes,
// Claude, sauvegarde, OneDrive monté) et les signaux écrits à côté (relais du PC, update.sh, disque) en lignes
// { id, label, scope, level, last, text, action, cause } ; rouge d'abord. Les lignes « serveur » (scope: 'server')
// ne sont faites que pour le propriétaire de la VM (CORTEX_OWNER=1) : un Cortex invité ne voit que les siennes.
// La route est lib/routes/health.js, la page public/health-view.js.
'use strict';
const fs = require('fs');
const path = require('path');
const { troubles, explain, STALE } = require('../public/errors');

const H = 3600e3;
const BACKUP_MAX = 36 * H; // une sauvegarde par nuit : au-delà de 36 h, une nuit a manqué
const DISK_WARN = 0.15;
const DISK_BAD = 0.05;
const RELAY_SILENT = 24 * H; // un PC qui ne dit rien depuis un jour : éteint ou hors ligne
const RANK = { bad: 0, warn: 1, ok: 2 };

const say = (msg) => { try { return explain(msg).message || String(msg); } catch { return String(msg); } };

function evaluate(inputs, now = Date.now()) {
  const owner = Boolean(inputs.owner);
  const out = [];
  const add = (scope, id, label, level, last, text, cause, action = null) => out.push({ id, label, scope, level, last: last || null, text, action, cause });

  // ---------- les comptes : les mêmes règles que la pastille de « Comptes » (public/errors.js troubles) ----------
  if (Array.isArray(inputs.accounts)) {
    const bad = new Map(troubles(inputs.accounts, now).map((t) => [t.id, t]));
    for (const a of inputs.accounts) {
      if (!a || a.shownBy) continue;
      const t = bad.get(a.id);
      if (t) add('own', 'account:' + a.id, a.label, 'bad', a.lastSync, t.text, t.action + ':' + t.key, t.action);
      else add('own', 'account:' + a.id, a.label, 'ok', a.lastSync, a.syncing ? 'se met à jour' : 'à jour', 'ok');
    }
  }

  // ---------- la synchro des notes (lib/onedrive-sync.js) ----------
  if (inputs.sync) {
    const { lastSync, error } = inputs.sync;
    const stale = !lastSync || now - lastSync >= STALE;
    if (error && stale) add('own', 'sync', 'Synchro des notes', 'bad', lastSync, `ne se fait plus : ${say(error)}`, 'error:' + error, 'sync');
    else if (!lastSync) add('own', 'sync', 'Synchro des notes', 'warn', null, 'pas encore faite', 'never');
    else add('own', 'sync', 'Synchro des notes', 'ok', lastSync, 'à jour', 'ok');
  }

  // ---------- la session Claude (lib/ai-claude.js status) : pas de ligne si Claude n'est pas installé ----------
  if (inputs.claude && inputs.claude.installed) {
    if (inputs.claude.loggedIn) add('own', 'claude', 'Assistant (compte Claude)', 'ok', null, 'connecté', 'ok');
    else add('own', 'claude', 'Assistant (compte Claude)', 'bad', null, "n'est plus connecté : l'assistant ne répond plus. Reconnecte Claude.", 'logged-out', 'claude');
  }

  // ---------- la sauvegarde de la nuit (lib/backup.js) ----------
  if (inputs.backup) {
    const { last, error } = inputs.backup;
    if (error) add('own', 'backup', 'Sauvegarde de la nuit', 'bad', last, `a échoué : ${say(error)}`, 'error:' + error);
    else if (!last) add('own', 'backup', 'Sauvegarde de la nuit', 'warn', null, 'pas encore faite depuis le démarrage', 'never');
    else if (now - last > BACKUP_MAX) add('own', 'backup', 'Sauvegarde de la nuit', 'bad', last, "n'a pas été faite la nuit dernière", 'old:' + last);
    else add('own', 'backup', 'Sauvegarde de la nuit', 'ok', last, 'faite', 'ok');
  }

  if (owner) {
    // ---------- le OneDrive monté (lib/onedrive-mount.js) ----------
    if (inputs.mount) {
      const { mounted, since, error } = inputs.mount;
      if (mounted) add('server', 'mount', 'OneDrive monté', 'ok', since, 'branché', 'ok');
      else if (error) add('server', 'mount', 'OneDrive monté', 'bad', since, `n'est plus branché : ${say(error)}`, 'error:' + error);
      else add('server', 'mount', 'OneDrive monté', 'warn', since, 'pas encore branché (Cortex verrouillé ?)', 'waiting');
    }
    // ---------- les relais du PC (scripts/*.ps1 → /srv/cortex-ecole/status) ----------
    for (const [key, label] of [['ecole', 'Copie du OneDrive de l\'école'], ['outlook', 'Outlook du PC']]) {
      const r = inputs.relays && inputs.relays[key];
      if (r) out.push(relayItem(key, label, r, now));
    }
    // ---------- la mise à jour automatique (scripts/vm/update.sh) ----------
    if (inputs.update) {
      const { at, result, from, to } = inputs.update;
      const v = (s) => String(s || '').slice(0, 7);
      if (result === 'ok') add('server', 'update', 'Mises à jour', 'ok', at, `à jour (version ${v(to)})`, 'ok');
      else if (result === 'rollback') add('server', 'update', 'Mises à jour', 'warn', at, `la version ${v(to)} ne démarrait pas : Cortex est revenu à ${v(from)}`, 'rollback:' + to);
      else if (result === 'waiting') add('server', 'update', 'Mises à jour', 'warn', at, `version ${v(to)} en attente : Cortex se verrouillerait au redémarrage (choisis « Rester déverrouillé »)`, 'waiting:' + to);
      else add('server', 'update', 'Mises à jour', 'warn', at, 'le serveur ne joint plus GitHub pour chercher les nouvelles versions', 'fetch');
    }
    // ---------- la place sur le disque du dossier de notes ----------
    if (inputs.disk && inputs.disk.total > 0) {
      const ratio = inputs.disk.free / inputs.disk.total;
      const pct = Math.round(ratio * 100);
      const level = ratio < DISK_BAD ? 'bad' : ratio < DISK_WARN ? 'warn' : 'ok';
      add('server', 'disk', 'Place sur le disque', level, null, `${pct} % libres`, level);
    }
  }

  return out.sort((a, b) => RANK[a.level] - RANK[b.level]);
}

// ---------- relais du PC ----------
function relayItem(key, label, r, now) {
  const id = 'relay:' + key;
  const at = Math.min(Number(r.at) || 0, now); // un PC à l'horloge en avance : pas d'« il y a -3 h »
  const item = (level, text, cause) => ({ id, label, scope: 'server', level, last: at || null, text, action: null, cause });
  if (!at || now - at > RELAY_SILENT) return item('warn', `PC éteint ou hors ligne : aucune nouvelle${r.pc ? ` de ${r.pc}` : ''} depuis plus d'un jour`, 'silent');
  if (r.detail === 'Outlook fermé') return item('warn', "Outlook est fermé sur le PC : les mails de l'école n'arrivent plus", 'outlook-closed');
  if (r.ok === false) return item('bad', `le PC passe mais échoue : ${r.detail || 'erreur inconnue'}`, 'fail:' + (r.detail || ''));
  return item('ok', 'à jour', 'ok');
}

function relayDir() {
  if (process.env.CORTEX_RELAY_DIR) return process.env.CORTEX_RELAY_DIR;
  return process.env.CORTEX_SERVER === '1' ? '/srv/cortex-ecole/status' : null;
}

// le signal d'un relais : null si absent ; un fichier à moitié écrit est jugé sur sa date, jamais une exception
function readRelay(file) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!j || typeof j !== 'object') throw new Error('forme');
    return { at: Number(j.at) || st.mtimeMs, pc: typeof j.pc === 'string' ? j.pc.slice(0, 60) : null, ok: j.ok === false ? false : j.ok === true ? true : null, detail: typeof j.detail === 'string' ? j.detail.slice(0, 200) : '' };
  } catch {
    return { at: st.mtimeMs, pc: null, ok: null, detail: 'signal illisible' };
  }
}

function readRelays(dir = relayDir()) {
  if (!dir) return {};
  return { ecole: readRelay(path.join(dir, 'ecole.json')), outlook: readRelay(path.join(dir, 'outlook.json')) };
}

// ---------- la mise à jour automatique : scripts/vm/update.sh écrit son résultat à chaque passage ----------
function updateFile() { return process.env.CORTEX_UPDATE_STATE || '/var/lib/cortex/update.json'; }
function readUpdate(file = updateFile()) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!j || typeof j !== 'object' || typeof j.result !== 'string') return null;
    return { at: Number(j.at) || null, result: j.result, from: String(j.from || ''), to: String(j.to || '') };
  } catch { return null; }
}

// ---------- la place sur le disque d'un dossier ----------
async function diskOf(dir) {
  try {
    const s = await fs.promises.statfs(dir);
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch { return null; }
}

// ---------- les alertes : un push quand un élément passe au rouge, une fois par panne ----------
// clé d'une panne = élément + cause + dernière réussite : la même panne qui revient après une réparation est nouvelle
const alertKey = (i) => `${i.id}|${i.cause}|${i.last || 0}`;
function alertsFor(items, sent) {
  const reds = items.filter((i) => i.level === 'bad');
  const send = reds.filter((i) => !sent.has(alertKey(i)));
  return { send, sent: new Set(reds.map(alertKey)) };
}

// les pannes déjà dites, gardées dans les données locales : un redémarrage du serveur ne les redit pas
class AlertMemory {
  constructor(file) {
    this.file = file;
    try { this.sent = new Set(JSON.parse(fs.readFileSync(file, 'utf8')).sent || []); } catch { this.sent = new Set(); }
  }
  check(items) {
    const r = alertsFor(items, this.sent);
    const changed = r.sent.size !== this.sent.size || [...r.sent].some((k) => !this.sent.has(k));
    this.sent = r.sent;
    if (changed) {
      try {
        const tmp = this.file + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify({ sent: [...this.sent] }), { mode: 0o600 });
        fs.renameSync(tmp, this.file);
      } catch { /* redit au prochain redémarrage plutôt que jamais */ }
    }
    return r.send;
  }
}

module.exports = { evaluate, relayItem, readRelay, readRelays, relayDir, readUpdate, updateFile, diskOf, alertsFor, AlertMemory, BACKUP_MAX, RELAY_SILENT };
