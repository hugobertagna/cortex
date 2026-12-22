// Mode serveur : le dossier de notes de la VM synchronisé avec OneDrive par « rclone bisync », toutes les 90 s.
// Les PC gardent OneDrive comme avant ; la VM en a une copie. Le jeton OneDrive est chiffré par la clé maîtresse
// (lib/master-key.js) : il n'existe en clair que le temps d'un passage, dans un fichier 0600 du dossier temporaire
// privé du service, effacé ensuite (rclone y réécrit le jeton quand il le renouvelle : il est alors regardé et gardé).
// Une note modifiée des deux côtés : la plus récente garde le nom, l'autre devient « Note.conflict1.md », que la
// comparaison des conflits de Cortex (lib/conflicts.js) sait montrer. Rien n'est perdu.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

// ce que chaque Cortex recalcule pour lui (exportBrain de lib/vault.js) : le serveur garde les siens et les PC les leurs.
// Échangés, ils se croisaient à chaque note modifiée (le serveur ne voit pas toujours les mêmes notes qu'un PC) et
// laissaient une copie de conflit de chaque côté
const LOCAL_FILES = ['/_brain/graph.json', '/_brain/INDEX.md'];

const EVERY_MS = 90_000;
const TIMEOUT_MS = 10 * 60_000;

class OneDriveSync {
  // rclone : chemin, ou [commande, ...arguments] (tests) ; getConfig : async () => { token, driveId, driveType }, lève
  // LOCKED tant que Cortex est verrouillé ; saveToken : async (token) quand rclone l'a renouvelé
  constructor({ rclone = 'rclone', notesDir, remotePath, stateDir, getConfig, saveToken = async () => {}, every = EVERY_MS, onChange = () => {} }) {
    Object.assign(this, { rclone: [].concat(rclone), notesDir, remotePath, stateDir, getConfig, saveToken, every, onChange });
    this.running = false;
    this.state = { lastSync: null, error: null };
    this.timer = null;
  }

  status() { return { ...this.state, running: this.running }; }

  start() {
    if (this.timer) return;
    const tick = () => this.runOnce().catch(() => {});
    tick();
    this.timer = setInterval(tick, this.every);
    this.timer.unref?.();
  }
  stop() { clearInterval(this.timer); this.timer = null; }
  // nouveau réglage (autre dossier, autre compte) : le prochain passage repart d'un --resync
  // un réglage changé : la prochaine fois, resynchro ; un passage en cours n'écrira pas « resync-done » (génération)
  reset() { this.gen = (this.gen || 0) + 1; try { fs.rmSync(path.join(this.stateDir, 'resync-done')); } catch { /* jamais fait */ } this.state = { lastSync: null, error: null }; }

  async runOnce() {
    if (this.running) return { skipped: 'busy' };
    this.running = true;
    const gen = this.gen || 0;
    let file = null;
    try {
      let cfg;
      try { cfg = await this.getConfig(); } catch (e) { if (e.code === 'LOCKED') return { skipped: 'locked' }; throw e; }
      if (!cfg) return { skipped: 'off' };
      // écrit tel quel dans la config de rclone : jamais une ligne de plus
      if (!/^[\w!.-]{1,200}$/.test(String(cfg.driveId || ''))) throw new Error('Identifiant du OneDrive invalide : refais le réglage (scripts/onedrive-setup.js).');
      fs.mkdirSync(this.notesDir, { recursive: true });
      const work = path.join(this.stateDir, 'bisync');
      fs.mkdirSync(work, { recursive: true, mode: 0o700 });
      const done = path.join(this.stateDir, 'resync-done');
      file = path.join(os.tmpdir(), `cortex-rclone-${crypto.randomBytes(8).toString('hex')}.conf`);
      const token = String(cfg.token).replace(/\s*\n\s*/g, '');
      fs.writeFileSync(file, `[onedrive]\ntype = onedrive\ntoken = ${token}\ndrive_id = ${cfg.driveId}\ndrive_type = ${cfg.driveType || 'personal'}\n`, { mode: 0o600 });
      const args = ['bisync', `onedrive:${cfg.remotePath || this.remotePath}`, this.notesDir, '--config', file, '--workdir', work,
        '--conflict-resolve', 'newer', '--conflict-loser', 'num', '--suffix-keep-extension',
        '--resilient', '--recover', '--max-lock', '2m', '--exclude', '.trash/**', ...LOCAL_FILES.flatMap((f) => ['--exclude', f]),
        // ce que rclone remplace ou efface côté serveur reste dans un dossier à part (OneDrive garde ses versions)
        '--backup-dir2', path.join(this.stateDir, 'remplacés'),
        // resynchro (premier passage, réglage changé) : la version la plus récente gagne, jamais le côté OneDrive d'office
        ...(fs.existsSync(done) ? [] : ['--resync', '--resync-mode', 'newer'])];
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^RCLONE_/.test(k)));
      const err = await this._run(args, env);
      // rclone a renouvelé le jeton : le garder (chiffré par l'appelant)
      const now = (fs.readFileSync(file, 'utf8').match(/^token = (.*)$/m) || [])[1];
      if (now && now !== token && gen === (this.gen || 0)) await this.saveToken(now); // pas dans un réglage plus neuf
      if (err) { this.state.error = err; return { ok: false, error: err }; }
      if (gen === (this.gen || 0)) fs.writeFileSync(done, new Date().toISOString());
      this.state = { lastSync: Date.now(), error: null };
      return { ok: true };
    } catch (e) {
      this.state.error = e.message;
      return { ok: false, error: e.message };
    } finally {
      if (file) try { fs.rmSync(file); } catch { /* déjà parti */ }
      this.running = false;
      this.onChange(this.status());
    }
  }

  // null si rclone a réussi, sinon la fin de son message d'erreur
  _run(args, env) {
    return new Promise((resolve) => {
      const [cmd, ...pre] = this.rclone;
      const child = spawn(cmd, [...pre, ...args], { env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      let errText = '';
      child.stderr.on('data', (d) => { errText = (errText + d).slice(-4000); });
      const kill = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
      child.on('error', (e) => { clearTimeout(kill); resolve(e.message); });
      child.on('close', (code) => {
        clearTimeout(kill);
        if (code === 0) return resolve(null);
        const line = errText.split('\n').map((l) => l.trim()).filter(Boolean).reverse().find((l) => /error/i.test(l)) || `rclone a échoué (code ${code})`;
        resolve(line.slice(0, 300));
      });
    });
  }
}

module.exports = { OneDriveSync, EVERY_MS, LOCAL_FILES };
