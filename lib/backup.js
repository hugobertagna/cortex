// Les sauvegardes du serveur : chaque jour, ce que Cortex sait de l'utilisateur et qui ne se retrouve nulle part
// ailleurs (conversations, cartes, historique, ce qui a été lu des mails et des documents, comptes branchés, réglages)
// est rangé dans un seul fichier, chiffré avec la clé des secrets (AES-256-GCM), dans le dossier de notes :
// <coffre>/.cortex-serveur/sauvegardes/AAAA-MM-JJ.cortexbak. Le coffre est copié dans OneDrive : la sauvegarde
// quitte la VM. À côté, master-key.json (la clé des secrets, enveloppée par le mot de passe Cortex : inutile sans lui),
// pour restaurer sur une VM neuve avec le seul mot de passe (scripts/restore-backup.js).
// Ce qui se retélécharge (copies des mails, des agendas, des Drive) n'y est pas : la sauvegarde reste petite.
'use strict';
const fs = require('fs');
const path = require('path');
const { replaceFile } = require('./replace-file');
const zlib = require('zlib');
const crypto = require('crypto');

const SKIP = new Set(['mail', 'drive', 'calendar', 'onedrive', 'onedrive-mount', 'cache', 'master-key.keep']);
const KEEP = 14; // les 14 dernières
const DAY = 24 * 3600 * 1000;
const MAGIC = Buffer.from('CORTEXBAK1');

function collect(dir, rel = '', out = {}) {
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (!rel && SKIP.has(e.name)) continue;
    if (e.isDirectory()) collect(dir, r, out);
    else if (e.isFile()) out[r] = fs.readFileSync(path.join(dir, r)).toString('base64');
  }
  return out;
}
function seal(key, buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), data]);
}
function unseal(key, box) {
  if (!box.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("Ce fichier n'est pas une sauvegarde Cortex.");
  const b = box.subarray(MAGIC.length);
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

class Backup {
  // dataDir: les données de Cortex ; destDir: <coffre>/.cortex-serveur/sauvegardes ; masterKey: lib/master-key.js
  constructor({ dataDir, destDir, masterKey, now = () => Date.now() }) {
    Object.assign(this, { dataDir, destDir, masterKey, now });
    this.state = { last: null, error: null, size: null };
  }
  list() {
    try { return fs.readdirSync(this.destDir).filter((n) => /^\d{4}-\d{2}-\d{2}\.cortexbak$/.test(n)).sort(); } catch { return []; }
  }
  status() {
    const l = this.list();
    let latestAt = null; // la date du dernier fichier : après un redémarrage, celle de la sauvegarde du jour
    if (l.length) try { latestAt = fs.statSync(path.join(this.destDir, l[l.length - 1])).mtimeMs; } catch { /* effacé entre-temps */ }
    return { ...this.state, count: l.length, latest: l.length ? l[l.length - 1].slice(0, 10) : null, latestAt };
  }
  // une sauvegarde du jour (remplace celle du même jour) ; Cortex verrouillé : rien (pas de clé)
  run() {
    if (!this.masterKey || !this.masterKey.unlocked) return { skipped: 'locked' };
    try {
      const files = collect(this.dataDir);
      const box = seal(this.masterKey.key, zlib.gzipSync(Buffer.from(JSON.stringify({ v: 1, at: this.now(), files }))));
      fs.mkdirSync(this.destDir, { recursive: true });
      const day = new Date(this.now()).toISOString().slice(0, 10);
      const file = path.join(this.destDir, `${day}.cortexbak`);
      fs.writeFileSync(file + '.tmp', box);
      replaceFile(file + '.tmp', file);
      const mk = path.join(this.dataDir, 'master-key.json');
      if (fs.existsSync(mk)) fs.copyFileSync(mk, path.join(this.destDir, 'master-key.json'));
      for (const old of this.list().slice(0, -KEEP)) fs.rmSync(path.join(this.destDir, old), { force: true });
      this.state = { last: this.now(), error: null, size: box.length };
      return { file, size: box.length, files: Object.keys(files).length };
    } catch (e) {
      this.state = { ...this.state, error: e.message };
      return { error: e.message };
    }
  }
  // chaque heure : une sauvegarde si celle du jour manque (et dès le déverrouillage)
  start() {
    if (this.timer) return;
    const tick = () => {
      const day = new Date(this.now()).toISOString().slice(0, 10);
      if (!this.list().includes(`${day}.cortexbak`)) this.run();
    };
    this.first = setTimeout(tick, 5 * 60 * 1000);
    this.first.unref?.();
    this.timer = setInterval(tick, 3600 * 1000);
    this.timer.unref?.();
  }
  stop() { clearTimeout(this.first); clearInterval(this.timer); this.timer = null; }
}

// restaurer : la clé (déjà ouverte) et le fichier -> les fichiers remis dans dataDir (ceux qui y sont sont remplacés)
function restore(key, file, dataDir) {
  const j = JSON.parse(zlib.gunzipSync(unseal(key, fs.readFileSync(file))).toString('utf8'));
  let n = 0;
  for (const [rel, b64] of Object.entries(j.files)) {
    const dest = path.resolve(dataDir, rel);
    if (!dest.startsWith(path.resolve(dataDir) + path.sep)) continue; // jamais en dehors
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
    fs.writeFileSync(dest, Buffer.from(b64, 'base64'), { mode: 0o600 });
    n++;
  }
  return { files: n, at: j.at };
}

module.exports = { Backup, restore, DAY, SKIP };
