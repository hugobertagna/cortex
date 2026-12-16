// Mode serveur : tout le OneDrive personnel de l'utilisateur vu comme un dossier de la VM (~/OneDrive), par
// « rclone mount ». lib/machine.js le trouve comme sur un PC (cloudRoots : un dossier « OneDrive » dans le dossier
// personnel), donc les dossiers branchés « OneDrive personnel », « Documents », « Bureau » de .cortex.json
// existent aussi sur le serveur, sans réglage de plus.
// - Lecture seule : le serveur lit et apprend, il n'écrit jamais dans le OneDrive (les notes ont leur synchro à
//   part, lib/onedrive-sync.js, et leur dossier est exclu d'ici : pas deux fois les mêmes notes).
// - Rien n'est copié d'avance : un fichier est téléchargé quand Cortex le lit, gardé dans un cache plafonné (5 Go
//   par défaut), effacé au-delà.
// - Même jeton que la synchro des notes (chiffré par la clé maîtresse) : un renouvellement par rclone est gardé.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const RETRY_MS = 60e3;
const TOKEN_CHECK_MS = 10 * 60e3;

// jamais montés : le dossier de notes (copié à part, en lecture-écriture) et le Coffre-fort de OneDrive (verrouillé,
// sa liste échoue et ferait échouer celle de tout le OneDrive)
const excludes = (vaultRel) => [...(vaultRel ? [`/${vaultRel}/**`] : []), '/Coffre-fort/**', '/Personal Vault/**'];

class OneDriveMount {
  // getConfig() -> { token, driveId, driveType, remotePath } | null (verrouillé : lève code LOCKED)
  constructor({ rclone = 'rclone', mountPoint, stateDir, getConfig, saveToken = async () => {}, onReady = () => {}, onChange = () => {}, cacheMax = process.env.CORTEX_ONEDRIVE_CACHE || '5G', fusermount = 'fusermount3', isMounted = null, retryMs = RETRY_MS, external = false }) {
    Object.assign(this, { rclone: [].concat(rclone), mountPoint, stateDir, getConfig, saveToken, onReady, onChange, cacheMax, fusermount, retryMs, external: external === true });
    if (isMounted) this._looksMounted = isMounted; // tests
    this.child = null;
    this.state = { mounted: false, since: null, error: null };
    this.stopped = true;
  }

  status() { return { ...this.state, path: this.mountPoint }; }
  // external : le montage est fait par le service systemd cortex-onedrive (scripts/vm/cortex-onedrive.service) ;
  // Cortex n'écrit que sa config (jeton, dossier exclu) et regarde quand le dossier est branché
  get conf() { return path.join(this.stateDir, 'mount.conf'); }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this._try();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearInterval(this.tokenTimer);
    clearInterval(this.lookTimer);
    if (this.external) return; // le service garde son montage (et sa config) : Cortex peut redémarrer sans le couper
    if (this.child) { try { this.child.kill('SIGTERM'); } catch { /* parti */ } }
    this._unmount();
    try { fs.rmSync(this.conf); } catch { /* absent */ }
  }

  _later(ms = this.retryMs) { clearTimeout(this.retry); if (!this.stopped) { this.retry = setTimeout(() => this._try(), ms); this.retry.unref?.(); } }

  // un montage laissé par un Cortex arrêté brutalement (« Transport endpoint is not connected ») : défait
  _unmount() { try { spawnSync(this.fusermount, ['-uz', this.mountPoint], { stdio: 'ignore' }); } catch { /* pas de fusermount */ } }

  async _try() {
    if (this.stopped || this.child) return;
    let cfg;
    try { cfg = await this.getConfig(); } catch (e) {
      if (e.code !== 'LOCKED') this._set({ error: e.message });
      return this._later();
    }
    if (!cfg) return this._later(5 * this.retryMs); // pas de OneDrive réglé
    if (!/^[\w!.-]{1,200}$/.test(String(cfg.driveId || ''))) { this._set({ error: 'Identifiant du OneDrive invalide.' }); return; }
    const token = String(cfg.token).replace(/\s*\n\s*/g, '');
    this.lastToken = null;
    fs.mkdirSync(this.stateDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.conf, `[onedrive]\ntype = onedrive\ntoken = ${token}\ndrive_id = ${cfg.driveId}\ndrive_type = ${cfg.driveType || 'personal'}\n`, { mode: 0o600 });
    const vaultRel = String(cfg.remotePath || '').replace(/^\/+|\/+$/g, '');
    if (this.external) return this._watchExternal(token, vaultRel);
    this._unmount();
    fs.mkdirSync(this.mountPoint, { recursive: true });
    const args = ['mount', 'onedrive:', this.mountPoint, '--config', this.conf, '--read-only',
      '--vfs-cache-mode', 'full', '--vfs-cache-max-size', this.cacheMax, '--vfs-cache-max-age', '168h',
      '--cache-dir', path.join(this.stateDir, 'cache'), '--dir-cache-time', '1000h', '--poll-interval', '1m',
      '--attr-timeout', '10s', '--log-level', 'NOTICE',
      ...excludes(vaultRel).flatMap((x) => ['--exclude', x])];
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^RCLONE_/.test(k)));
    const [cmd, ...pre] = this.rclone;
    let errText = '';
    const child = spawn(cmd, [...pre, ...args], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    this.child = child;
    child.stderr.on('data', (d) => { errText = (errText + d).slice(-4000); });
    child.on('error', (e) => { errText += e.message; });
    child.on('close', (code) => {
      this.child = null;
      clearInterval(this.tokenTimer);
      this._keepToken(token).catch(() => {});
      const line = errText.split('\n').map((l) => l.trim()).filter(Boolean).reverse().find((l) => /error|fatal/i.test(l));
      this._set({ mounted: false, since: null, error: this.stopped ? null : (line || `rclone s'est arrêté (code ${code})`).slice(0, 300) });
      this._later();
    });
    // prêt quand le dossier montre le contenu du OneDrive (30 s au plus)
    for (let i = 0; i < 60 && this.child === child; i++) {
      if (this._looksMounted()) {
        this._set({ mounted: true, since: Date.now(), error: null });
        this.tokenTimer = setInterval(() => this._keepToken(token).catch(() => {}), TOKEN_CHECK_MS);
        this.tokenTimer.unref?.();
        try { this.onReady(); } catch (e) { console.error('OneDrive monté :', e.message); }
        return;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  _watchExternal(token, vaultRel) {
    fs.writeFileSync(path.join(this.stateDir, 'exclude.txt'), excludes(vaultRel).join('\n') + '\n', { mode: 0o600 });
    clearInterval(this.tokenTimer);
    this.tokenTimer = setInterval(() => this._keepToken(token).catch(() => {}), TOKEN_CHECK_MS);
    this.tokenTimer.unref?.();
    // prêt seulement quand le service a chargé la liste de tout le OneDrive en mémoire (scripts/vm/onedrive-warm.sh
    // écrit <stateDir>/ready) : avant, chaque dossier lu par Cortex demanderait Microsoft, un par un, et le bloquerait
    const look = () => {
      const now = this._looksMounted() && fs.existsSync(path.join(this.stateDir, 'ready'));
      if (now && !this.state.mounted) {
        this._set({ mounted: true, since: Date.now(), error: null });
        try { this.onReady(); } catch (e) { console.error('OneDrive monté :', e.message); }
      } else if (!now && this.state.mounted) this._set({ mounted: false, since: null });
    };
    clearInterval(this.lookTimer);
    this.lookTimer = setInterval(look, 5000);
    this.lookTimer.unref?.();
    look();
  }

  _looksMounted() {
    try {
      const mine = fs.statSync(this.mountPoint).dev;
      const parent = fs.statSync(path.dirname(this.mountPoint)).dev;
      return mine !== parent; // un autre système de fichiers : le montage est là
    } catch { return false; }
  }

  // rclone a renouvelé le jeton dans sa config : gardé (chiffré par l'appelant), pour la synchro des notes aussi
  async _keepToken(old) {
    let now = null;
    try { now = (fs.readFileSync(this.conf, 'utf8').match(/^token = (.*)$/m) || [])[1]; } catch { return; }
    if (now && now !== (this.lastToken || old)) { await this.saveToken(now); this.lastToken = now; }
  }

  _set(patch) { Object.assign(this.state, patch); this.onChange(this.status()); }
}

module.exports = { OneDriveMount };
