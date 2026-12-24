// The Claude account signed in to Cortex only lends its model: it may belong to someone else than the person using
// Cortex. Claude Code tells the model by itself « The user's email address is … » (its « userEmail » block, added to
// the first message whatever the instructions say), read from the account kept in the .claude.json of its folder.
// Cortex runs it with a folder of its own (configDir of lib/ai-claude.js), so what names the account is taken out of
// that file before each run: the sign-in itself (.credentials.json) is untouched. No setting of Claude Code does it.
// The address stays in Cortex's own mark, for the settings of the assistant (« connecté avec … »), never in a prompt.
'use strict';
const fs = require('fs');
const path = require('path');
const { replaceFile } = require('./replace-file');

const NAMES = ['emailAddress', 'displayName', 'fullName', 'organizationName'];
const markFile = (dir) => path.join(dir, 'cortex-signed-in');

// the address of the account, as last seen: what the settings show once it is out of Claude Code's file
function email(dir) {
  try { return JSON.parse(fs.readFileSync(markFile(dir), 'utf8')).email || null; } catch { return null; }
}
const signedIn = (dir) => fs.existsSync(markFile(dir));
function remember(dir, address) {
  if (signedIn(dir) && (!address || address === email(dir))) return;
  fs.writeFileSync(markFile(dir), JSON.stringify(address ? { email: address } : {}), { mode: 0o600 });
}
const forget = (dir) => fs.rmSync(markFile(dir), { force: true });

/**
 * Before each run: the account's address, name and organisation out of <dir>/.claude.json. Claude Code reads the
 * profile again (and writes them back) when it is a day old or incomplete: it is dated now, the holes filled.
 * true when there is nothing left that names the account.
 */
function hide(dir) {
  const file = path.join(dir, '.claude.json');
  let conf;
  try { conf = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return e.code === 'ENOENT'; }
  const a = conf?.oauthAccount;
  if (!a || typeof a !== 'object') return true;
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    if (a.emailAddress) remember(dir, a.emailAddress);
    for (const k of NAMES) delete a[k];
    for (const k of ['billingType', 'accountCreatedAt', 'subscriptionCreatedAt']) a[k] ??= null;
    a.ccOnboardingFlags ??= {};
    a.profileFetchedAt = Date.now();
    fs.writeFileSync(tmp, JSON.stringify(conf, null, 2), { mode: 0o600 });
    replaceFile(tmp, file);
    return true;
  } catch { // held by another program: the instructions still say what that address is
    fs.rmSync(tmp, { force: true });
    return false;
  }
}

// Did the kept session of a conversation tell the model the address? Its transcript holds that block as it was sent
// (a text that quotes these words has its quotes escaped). Such a session is never resumed: the exchange is given
// back as text (lib/chats.js).
function named(dir, session) {
  if (!/^[\w-]{8,80}$/.test(String(session || ''))) return false;
  const root = path.join(dir, 'projects');
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { return false; }
  for (const d of dirs) {
    try { if (fs.readFileSync(path.join(root, d, session + '.jsonl')).includes('"userEmail":"')) return true; } catch { /* not in this one */ }
  }
  return false;
}

// said to the model too, for a version of Claude Code that would find another way to tell it
const RULE = `- Le compte Claude connecté à Cortex ne fait que prêter le modèle : il peut appartenir à quelqu'un d'autre. Si le programme t'indique une adresse (« userEmail »), un nom ou une organisation, ce n'est pas l'utilisateur : ne t'en sers pas et ne la cite jamais. Les adresses de l'utilisateur sont celles de ses comptes dans Cortex (ses mails, son profil).`;

module.exports = { hide, named, email, signedIn, remember, forget, RULE };
