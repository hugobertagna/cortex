// Un faux rclone pour test_onedrive_sync : note ses arguments, son environnement et le fichier de config reçu ;
// FAKE_RCLONE_REFRESH=1 réécrit le jeton (comme rclone quand il le renouvelle) ; FAKE_RCLONE_SLOW=ms attend ;
// FAKE_RCLONE_FAIL=1 échoue.
'use strict';
const fs = require('fs');
const args = process.argv.slice(2);
const log = process.env.FAKE_RCLONE_LOG;
const cfgFile = args[args.indexOf('--config') + 1];
const config = fs.readFileSync(cfgFile, 'utf8');
let mode = null;
try { mode = (fs.statSync(cfgFile).mode & 0o777).toString(8); } catch { /* */ }
const runs = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : [];
runs.push({ args, config, mode, envToken: Object.keys(process.env).some((k) => /TOKEN/i.test(k) && /secret-refresh/.test(process.env[k])) });
fs.writeFileSync(log, JSON.stringify(runs));
if (process.env.FAKE_RCLONE_REFRESH) fs.writeFileSync(cfgFile, config.replace(/^token = .*$/m, 'token = {"access_token":"neuf","refresh_token":"secret-refresh-2"}'));
setTimeout(() => {
  if (process.env.FAKE_RCLONE_FAIL) { console.error('ERROR : Bisync critical error: boom'); process.exit(7); }
  process.exit(0);
}, Number(process.env.FAKE_RCLONE_SLOW) || 0);
