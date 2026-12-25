// Le carnet de santé : ce qui marche, ce qui ne marche plus et depuis quand, pour n'intervenir que quand il le faut.
// Fonctions pures : evaluate() transforme les états que les modules tiennent déjà (comptes, synchro des notes,
// Claude, sauvegarde, OneDrive monté) et les signaux écrits à côté (relais du PC, update.sh, disque) en lignes
// { id, label, scope, level, last, text, action, cause } ; rouge d'abord. Les lignes « serveur » (scope: 'server')
// ne sont faites que pour le propriétaire de la VM (CORTEX_OWNER=1) : un Cortex invité ne voit que les siennes.
// Ce qu'il faut en dire à l'utilisateur, et le bouton qui répare : lib/needs.js. La route est lib/routes/health.js, la page
// public/health-view.js.
'use strict';
const fs = require('fs');
const path = require('path');
const { replaceFile } = require('./replace-file');
const { troubles, explain, STALE } = require('../public/errors');

const H = 3600e3;
const BACKUP_MAX = 36 * H; // une sauvegarde par nuit : au-delà de 36 h, une nuit a manqué
const DISK_WARN = 0.15;
const DISK_BAD = 0.05;
const RELAY_SILENT = 24 * H; // un PC qui ne dit rien depuis un jour : éteint ou hors ligne
const MOUNT_WAIT = 30 * 60e3;
const UPDATE_SILENT = 2 * H;
const BANK_MAX = 36 * H; // la banque se lit trois fois par jour ; une lecture ratée est rejouée 6 h après
const BANK_SOON = 14 * 24 * H;
const BANK_LAST = 3 * 24 * H;
const RANK = { bad: 0, warn: 1, ok: 2 };

const say = (msg) => { try { return explain(msg).message || String(msg); } catch { return String(msg); } };

function evaluate(inputs, now = Date.now()) {
  const owner = Boolean(inputs.owner);
  const out = [];
  // more : ce dont lib/needs.js fait sa phrase (why : la cause seule)
  const add = (scope, id, label, level, last, text, cause, action = null, more = {}) => out.push({ id, label, scope, level, last: last || null, text, action, cause, ...more });

  // ---------- les comptes : les mêmes règles que la pastille de « Comptes » (public/errors.js troubles) ----------
  if (Array.isArray(inputs.accounts)) {
    const bad = new Map(troubles(inputs.accounts, now).map((t) => [t.id, t]));
    const shown = inputs.accounts.filter((a) => a && !a.shownBy);
    // two accounts of the same name (two « Google Agenda ») : the address says which one, unless the name already has it
    const count = new Map();
    for (const a of shown) count.set(a.label, (count.get(a.label) || 0) + 1);
    const nameOf = (a) => (count.get(a.label) > 1 && a.user && !String(a.label).includes(a.user) ? `${a.label} ${a.user}` : a.label);
    for (const a of shown) {
      const t = bad.get(a.id);
      if (t) add('own', 'account:' + a.id, nameOf(a), 'bad', a.lastSync, t.text, t.action + ':' + t.key, t.action, { why: t.action === 'sync' ? a.error : '', link: a.type === 'ics', google: t.action === 'reconnect' && a.type !== 'outlook' && a.user ? String(a.user).toLowerCase() : null });
      else add('own', 'account:' + a.id, nameOf(a), 'ok', a.lastSync, a.syncing ? 'se met à jour' : 'à jour', 'ok');
    }
  }

  // ---------- la synchro des notes (lib/onedrive-sync.js) ----------
  if (inputs.sync) {
    const { lastSync, error } = inputs.sync;
    const stale = !lastSync || now - lastSync >= STALE;
    if (error && stale) add('own', 'sync', 'Synchro des notes', 'bad', lastSync, `ne se fait plus : ${say(error)}`, 'error:' + error, 'retry', { why: say(error) });
    else if (!lastSync) add('own', 'sync', 'Synchro des notes', 'warn', null, 'pas encore faite', 'never');
    else add('own', 'sync', 'Synchro des notes', 'ok', lastSync, 'à jour', 'ok');
  }

  // ---------- les anciennes copies de conflit des fichiers de Cortex (lib/internal-copies.js) : une ligne s'il y en a ----------
  if (inputs.copies > 0) add('own', 'copies', 'Anciennes copies de Cortex', 'warn', null, `${inputs.copies} ${inputs.copies > 1 ? 'copies inutiles de ses fichiers internes' : 'copie inutile de ses fichiers internes'}, aucune de tes notes`, 'copies', 'tidy');

  // ---------- la session Claude (lib/ai-claude.js status) : pas de ligne si Claude n'est pas installé, ni quand la
  // clé API répond à sa place (moteur « api » de lib/routes/ai.js), ni avant la première connexion (never) ----------
  if (inputs.claude && inputs.claude.installed && !inputs.claude.never && (inputs.claude.loggedIn || !inputs.claude.api)) {
    if (inputs.claude.loggedIn) add('own', 'claude', 'Assistant (compte Claude)', 'ok', null, 'connecté', 'ok');
    else add('own', 'claude', 'Assistant (compte Claude)', 'bad', null, "n'est plus connecté : l'assistant ne répond plus. Reconnecte Claude.", 'logged-out', 'claude');
  }

  // ---------- la sauvegarde de la nuit (lib/backup.js) ----------
  if (inputs.backup) {
    const { error } = inputs.backup;
    // après un redémarrage, la sauvegarde du jour déjà sur le disque n'est pas refaite : sa date compte
    const last = inputs.backup.last || inputs.backup.latestAt || null;
    if (error) add('own', 'backup', 'Sauvegarde de la nuit', 'bad', last, `a échoué : ${say(error)}`, 'error:' + error, 'retry', { why: say(error) });
    else if (!last) add('own', 'backup', 'Sauvegarde de la nuit', 'warn', null, 'pas encore faite', 'never');
    else if (now - last > BACKUP_MAX) add('own', 'backup', 'Sauvegarde de la nuit', 'bad', last, "n'a pas été faite la nuit dernière", 'old:' + last, 'retry');
    else add('own', 'backup', 'Sauvegarde de la nuit', 'ok', last, 'faite', 'ok');
  }

  // ---------- Mes Dépenses (lib/mes-depenses.js status) : une ligne seulement si sa clé est refusée ; injoignable, l'écran
  // Argent le dit et relit tout seul. Jamais une notification : rien ne se perd, les cartes attendent ----------
  if (inputs.money && inputs.money.connected && ['auth', 'readonly'].includes(inputs.money.errorCode)) {
    add('own', 'money', 'Mes Dépenses', 'warn', null, inputs.money.errorCode === 'auth' ? "la clé de Cortex n'est plus acceptée : colles-en une nouvelle" : 'la clé de Cortex ne permet que de lire : il en faut une qui permet d\'écrire', inputs.money.errorCode, 'money');
  }

  if (owner) {
    // ---------- le OneDrive monté (lib/onedrive-mount.js) ----------
    if (inputs.mount) {
      const { mounted, since, error, locked, uptime } = inputs.mount;
      if (mounted) add('server', 'mount', 'OneDrive monté', 'ok', since, 'branché', 'ok');
      else if (error) add('server', 'mount', 'OneDrive monté', 'bad', since, `n'est plus branché : ${say(error)}`, 'error:' + error, null, { why: say(error) });
      else if (locked) add('server', 'mount', 'OneDrive monté', 'warn', null, 'en attente du déverrouillage de Cortex', 'locked');
      // le service cortex-onedrive monte le OneDrive en quelques minutes : au-delà de 30 min, il ne le fait plus
      else if ((uptime || 0) > MOUNT_WAIT) add('server', 'mount', 'OneDrive monté', 'bad', null, "n'est plus branché : le service cortex-onedrive ne le monte plus (systemctl status cortex-onedrive)", 'down');
      else add('server', 'mount', 'OneDrive monté', 'warn', null, 'en train de se brancher', 'waiting');
    }
    // ---------- les relais du PC (scripts/*.ps1 → /srv/cortex-ecole/status) ----------
    // ---------- les relais par l'appli (lib/relay.js) : une ligne par PC et par copie ----------
    const pcs = (Array.isArray(inputs.pcs) ? inputs.pcs : []).filter((pc) => pc && !pc.stopped);
    const orgs = new Set(pcs.flatMap((pc) => Object.keys(pc.onedrive || {})));
    const fresh = (pc, e) => !e.at && now - (pc.first || 0) < RELAY_SILENT; // activé, pas encore passé
    const line = (pc, key, label, e) => {
      if (fresh(pc, e)) return { id: 'relay:' + key, label, scope: 'server', level: 'ok', last: null, text: 'activé, premier passage en attente', action: null, cause: 'new' };
      return { ...relayItem(key, label, { at: e.at || pc.first, pc: pc.name, ok: e.ok, detail: e.detail || '' }, now), pc: true };
    };
    for (const pc of pcs) {
      for (const [org, e] of Object.entries(pc.onedrive || {})) out.push(line(pc, `${pc.id}:onedrive:${org}`, `${orgs.size > 1 ? 'OneDrive – ' + org : "OneDrive de l'école"} · ${pc.name}`, e || {}));
      if (pc.outlook) out.push(line(pc, `${pc.id}:outlook`, `Outlook · ${pc.name}`, pc.outlook));
    }
    // un mail écrit par Cortex qui n'est pas parti : rouge pendant un jour, puis seulement listé dans « Mes PC »
    const late = new Map();
    for (const u of Array.isArray(inputs.unsent) ? inputs.unsent : []) if (u && now - (u.at || 0) < RELAY_SILENT && !late.has(u.pc)) late.set(u.pc, u);
    for (const [pc, u] of late) {
      const why = u.state === 'failed' ? (u.detail || 'erreur inconnue') : u.state === 'waiting' ? "aucun PC n'est venu le chercher depuis un jour" : "le PC ne l'a pas confirmé envoyé";
      add('server', `relay:${pc}:unsent`, `Mails à envoyer · ${u.pcName || pc}`, 'bad', u.at, `un mail écrit par Cortex n'est pas parti : ${why} (Réglages → Mes PC)`, 'unsent:' + u.name, 'pcs', { why });
    }
    // ---------- les anciens relais (scripts/*.ps1 → /srv/cortex-ecole/status) : tant qu'aucun PC ne relaie par l'appli ----------
    const viaApp = { ecole: orgs.size > 0, outlook: pcs.some((pc) => pc.outlook) };
    for (const [key, label] of [['ecole', 'Copie du OneDrive de l\'école'], ['outlook', 'Outlook du PC']]) {
      const r = inputs.relays && inputs.relays[key];
      if (r && !viaApp[key]) out.push(relayItem(key, label, r, now));
    }
    // ---------- la mise à jour automatique (scripts/vm/update.sh) ----------
    if (inputs.update) {
      const { at, result, from, to } = inputs.update;
      const v = (s) => String(s || '').slice(0, 7);
      // update.sh tourne toutes les 15 min et écrit à chaque fois : un résultat vieux de plus de 2 h dit qu'il ne tourne plus
      if (!at || now - at > UPDATE_SILENT) add('server', 'update', 'Mises à jour', 'warn', at, 'le serveur ne cherche plus les nouvelles versions (cortex-update.timer)', 'silent');
      else if (result === 'ok') add('server', 'update', 'Mises à jour', 'ok', at, `à jour (version ${v(to)})`, 'ok');
      else if (result === 'talking') add('server', 'update', 'Mises à jour', 'ok', at, `version ${v(to)} prête : elle s'installe dès que plus personne ne parle à Cortex`, 'ok');
      else if (result === 'rollback') add('server', 'update', 'Mises à jour', 'warn', at, `la version ${v(to)} ne démarrait pas : Cortex est revenu à ${v(from)}`, 'rollback:' + to);
      else if (result === 'waiting') add('server', 'update', 'Mises à jour', 'warn', at, `version ${v(to)} en attente : Cortex se verrouillerait au redémarrage (choisis « Rester déverrouillé »)`, 'waiting:' + to);
      else add('server', 'update', 'Mises à jour', 'warn', at, 'le serveur ne joint plus GitHub pour chercher les nouvelles versions', 'fetch');
      // la partie de la banque, posée à part (scripts/vm/update.sh root_side)
      if (inputs.update.bank) add('server', 'bank-update', 'Mise à jour de la banque', 'warn', at, inputs.update.bank === 'refused' ? "la nouvelle version ne démarrait pas : l'ancienne continue" : "la nouvelle version n'a pas pu être posée (disque plein ?) : l'ancienne continue", inputs.update.bank);
    }
    if (inputs.bank) out.push(...bankItems(inputs.bank, now));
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

// ---------- la banque (lib/bank-door.js status) ----------
// alert : dite par une notification même sans être en panne (l'utilisateur veut être prévenu avant la fin de l'accord)
function bankItems(b, now) {
  if (!b.installed || b.state === 'new') return [];
  const day = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  const items = [];
  const add = (id, label, level, text, cause, alert = false, more = {}) => items.push({ id, label, scope: 'server', level, last: id === 'bank' ? b.lastRead || null : null, text, action: 'bank', cause, ...(alert ? { alert } : {}), ...more });
  const late = !b.lastRead || now - b.lastRead >= BANK_MAX;
  if (b.state === 'down') add('bank', 'Banque', 'bad', 'le service cortex-banque du serveur ne répond pas', 'down');
  else if (b.state === 'locked') add('bank', 'Banque', 'warn', 'verrouillée (le serveur a redémarré) : tape ton mot de passe Cortex pour que la lecture reprenne', 'locked', true);
  else if (b.state === 'unlinked') add('bank', 'Banque', 'warn', 'pas encore reliée', 'unlinked');
  else if (b.state === 'expired') add('bank', 'Banque', 'bad', "l'accord est fini : « Relier » pour en donner un nouveau", 'expired');
  else if (b.lastRead && late) add('bank', 'Banque', 'bad', `n'est plus lue${b.error ? ' : ' + say(b.error.message) : ''}`, 'read', false, { why: b.error ? say(b.error.message) : '' });
  else if (late) add('bank', 'Banque', 'warn', b.error ? `première lecture ratée : ${say(b.error.message)}` : 'première lecture en attente', 'first');
  else add('bank', 'Banque', 'ok', 'à jour', 'ok');
  if (b.state === 'renew') add('bank-end', 'Accord de la banque', 'warn', `se termine le ${day(b.until)} : « Relier » pour le renouveler`, b.until - now <= BANK_LAST ? 'last' : 'soon', true, { until: b.until });
  if (b.passwordChanged && b.state !== 'locked') add('bank-password', 'Mot de passe de la banque', 'warn', "ton mot de passe Cortex a changé : la banque attend encore l'ancien", 'password', true);
  if (b.certificateUntil && b.certificateUntil - now <= BANK_SOON) add('bank-certificate', 'Certificat de la banque', 'warn', `se termine le ${day(b.certificateUntil)} : « Tout effacer », puis prépare la banque de nouveau`, 'certificate', true, { until: b.certificateUntil });
  return items;
}

// ---------- relais du PC ----------
function relayItem(key, label, r, now) {
  const id = 'relay:' + key;
  const at = Math.min(Number(r.at) || 0, now); // un PC à l'horloge en avance : pas d'« il y a -3 h »
  const item = (level, text, cause, why) => ({ id, label, scope: 'server', level, last: at || null, text, action: null, cause, ...(why ? { why } : {}) });
  if (!at || now - at > RELAY_SILENT) return item('warn', `PC éteint ou hors ligne : aucune nouvelle${r.pc ? ` de ${r.pc}` : ''} depuis plus d'un jour`, 'silent');
  if (r.detail === 'Outlook fermé') return item('warn', "Outlook est fermé sur le PC : les mails de l'école n'arrivent plus", 'outlook-closed');
  if (r.ok === false) return item('bad', `le PC passe mais échoue : ${r.detail || 'erreur inconnue'}`, 'fail:' + (r.detail || ''), r.detail || 'erreur inconnue');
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
    return { at: Number(j.at) || null, result: j.result, from: String(j.from || ''), to: String(j.to || ''), ...(j.bank ? { bank: String(j.bank) } : {}) };
  } catch { return null; }
}

// ---------- la place sur le disque d'un dossier ----------
async function diskOf(dir) {
  try {
    const s = await fs.promises.statfs(dir);
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch { return null; }
}

// ---------- les alertes : un push quand un élément est rouge (ou marqué alert), une fois par panne ----------
// clé d'une panne = élément + genre de cause, sans détail (une erreur de rclone est horodatée, un relais en panne
// envoie un signal plus récent à chaque passage) : la même panne qui dure garde sa clé.
// Une panne n'est dite qu'après 2 h de rouge (STALE, comme les comptes), sauf ce qui ne se répare qu'à la main
// (Reconnecter, nouveau mot de passe ou lien). Dite, elle n'est oubliée qu'après un jour sans rouge : un élément
// qui oscille (compte qui se resynchronise, relais qui échoue une fois sur deux) ne la redit pas. Pas encore dite,
// elle est oubliée après 30 min sans rouge : le délai repart.
const GRACE = STALE;
const FORGET_SENT = 24 * H;
const FORGET_PENDING = 30 * 60e3;
const AT_ONCE = new Set(['reconnect', 'renew']);
const alertKey = (i) => `${i.id}|${String(i.cause || '').split(':')[0]}`;

// pure : (lignes, état gardé, maintenant) -> { send: lignes à dire, state: nouvel état }
function alertsFor(items, state = {}, now = Date.now()) {
  const next = {};
  const send = [];
  for (const i of items) {
    if (i.level !== 'bad' && !i.alert) continue;
    const k = alertKey(i);
    const e = { since: now, sent: false, ...(next[k] || state[k] || {}), last: now };
    if (!e.sent && (AT_ONCE.has(i.action) || now - e.since >= GRACE)) { e.sent = true; send.push(i); }
    next[k] = e;
  }
  for (const [k, e] of Object.entries(state)) {
    if (next[k]) continue;
    if (now - e.last <= (e.sent ? FORGET_SENT : FORGET_PENDING)) next[k] = e;
  }
  return { send, state: next };
}

// l'état des alertes, gardé dans les données locales : un redémarrage du serveur ne redit pas une panne
class AlertMemory {
  constructor(file) {
    this.file = file;
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      this.state = j && j.v === 2 && j.state && typeof j.state === 'object' ? j.state : {};
    } catch { this.state = {}; }
  }
  check(items, now = Date.now()) {
    const r = alertsFor(items, this.state, now);
    this.state = r.state;
    try {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ v: 2, state: this.state }), { mode: 0o600 });
      replaceFile(tmp, this.file);
    } catch { /* redit au prochain redémarrage plutôt que jamais */ }
    return r.send;
  }
  // une panne qui peut se réparer seule est montrée quand elle dure, avec le même délai que la notification (GRACE) ; déjà
  // dite depuis moins d'un jour, elle est montrée dès qu'elle revient
  lasts(item, now = Date.now()) {
    const e = this.state[alertKey(item)];
    return Boolean(e && (e.sent || now - e.since >= GRACE));
  }
}

module.exports = { evaluate, relayItem, readRelay, readRelays, relayDir, readUpdate, updateFile, diskOf, alertsFor, AlertMemory, BACKUP_MAX, RELAY_SILENT };
