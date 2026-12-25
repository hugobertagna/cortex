// Connected accounts (mail and calendars): add, test, sync in the background, remove.
// Config in <data>/accounts.json (secrets DPAPI-encrypted, lib/secrets.js), caches next to it
// (lib/items.js). Synced items go straight into vault.items, so search and the assistant see
// new mails while a big mailbox is still downloading.
'use strict';
const fs = require('fs');
const path = require('path');
const { replaceFile } = require('./replace-file');
const crypto = require('crypto');
const { causeOf, loopHeld } = require('./net');
const { dataDir, readAccounts, mailItem, eventItem, driveItem, hasMail, rewriteMailCache, patchMailCache, olderAttachments, withOlderAtt, googleIcsCalendar, icsShownByGoogle, eventShown } = require('./items');
const secrets = require('./secrets');
const mail = require('./mail');
const calendar = require('./calendar');
const ownCalendar = require('./own-calendar');
const microsoft = require('./microsoft');
const google = require('./google');
const outbox = require('./outbox');
const { canWriteMail } = require('./actions');
const share = require('./share');
const { gmailDoor, outlookDoor } = require('./mail-folders');
const { driveWords, passages } = require('./search');
const { explain } = require('../public/errors.js');
const school = require('../public/school.js');

const SHARED_FIELDS = ['id', 'type', 'label', 'user', 'server', 'clientId', 'clientKind', 'oauth', 'write', 'mine', 'timetable', 'zone'];
const GOOGLE_TYPES = ['google', 'gcal']; // signed in on Google's page: the Drive (read only), the calendars (read, written at the user's click)
const SIGNED_IN = [...GOOGLE_TYPES, 'outlook']; // only a new sign-in on Google's or Microsoft's page repairs an ended access
// a Gmail box connected on Google's page (oauth: 'google') reads and sends with that sign-in's token, not an app password
const isGoogle = (a) => GOOGLE_TYPES.includes(a.type) || (a.type === 'gmail' && a.oauth === 'google');
const signedIn = (a) => SIGNED_IN.includes(a.type) || isGoogle(a);
// one Google sign-in brings any of these parts: each is an account of its own, sharing the sign-in
const PART_TYPE = { mail: 'gmail', calendar: 'gcal', drive: 'google' };
const partOf = (a) => Object.keys(PART_TYPE).find((p) => PART_TYPE[p] === a.type);
const partsOf = (what) => {
  const list = (Array.isArray(what) ? what : String(what || 'drive').split(/[\s,]+/)).flatMap((p) => (p === 'all' ? Object.keys(PART_TYPE) : [p])).filter((p) => PART_TYPE[p]);
  return list.length ? [...new Set(list)] : ['drive'];
};
const RENEWABLE = { gmail: 'password', caldav: 'password', ics: 'url' }; // what renew() takes: a new app password, a new link
const RENEW_CODES = ['auth', 'gone']; // the errors such a new password or link repairs
// the school holidays of a zone are read at a link Cortex chose (public/school.js): nothing to renew by hand
const renewableOf = (a) => (a.type === 'ics' && a.zone ? undefined : isGoogle(a) ? undefined : RENEWABLE[a.type]);
// where the school holidays of a zone are read: today's official link (a new version of Cortex that follows a moved
// file repairs the accounts already added), a fake server in the tests
const zoneLink = (z) => (process.env.CORTEX_HOLIDAYS_BASE ? `${process.env.CORTEX_HOLIDAYS_BASE}/${z}.ics` : school.zoneUrl(z));
const MAX_DRIVE_TEXT = 120000; // characters of one Drive file handed to the page in one go
const DRIVE_KEEP_MS = 10 * 60 * 1000; // a file just read stays in memory (never on the disk) for its next parts
const DRIVE_KEEP = 4;
const SAVE_FOLDER = 'Pièces jointes'; // where « Ranger dans mes notes » puts a mail's attachment, in the folder of notes
const ATTACHMENT_TYPES = ['gmail', 'outlook']; // the mailboxes whose attachments Cortex lists and fetches
// what an account has in the local data: renamed together when it takes a shared id, deleted together when removed
const accountFiles = (id) => [`mail/${id}.jsonl`, `mail/${id}.state.json`, `mail/${id}.att.json`, `mail/${id}.rules.json`, `mail/${id}.folders.json`, `calendar/${id}.json`, `drive/${id}.json`];
const RECONNECT = "Reconnecte ton compte Outlook (Réglages → Mails et agendas → Outlook) pour autoriser l'envoi des mails et la modification de l'agenda.";

const EVERY_MS = 15 * 60 * 1000;
const PC_EVERY_MS = 2 * 60 * 1000;
const TYPES = {
  gmail: { label: 'Gmail', kind: 'mail' },
  ics: { label: 'Agenda (lien iCal)', kind: 'calendar' },
  caldav: { label: 'iCloud Calendrier', kind: 'calendar' },
  outlook: { label: 'Outlook / Hotmail', kind: 'both' },
  google: { label: 'Google Drive', kind: 'files' },
  gcal: { label: 'Google Agenda', kind: 'calendar' },
  outlookpc: { label: 'Outlook du PC', kind: 'mail' }, // copied by a PC from its Outlook (lib/pcmail.js)
};

class Accounts {
  constructor(vault, { onChange = () => {}, onItems = () => {}, deps = {} } = {}) {
    this.vault = vault;
    this.dir = dataDir(vault.root);
    this.onChange = onChange; // status changed (UI)
    this.onItems = onItems; // ids added / removed (search by meaning)
    this.deps = { mail, calendar, secrets, microsoft, google, outbox, pcmail: require('./pcmail'), ...deps }; // injectable for tests
    this.running = new Map(); // id -> { done, total }
    this.flows = new Map(); // Microsoft and Google sign-ins in progress: flowId -> { status, userCode, url, ... }
    this.gtok = new Map(); // Google access tokens still valid: account id -> { token, until }
    this.dtext = new Map(); // Drive files just read, in memory only: « account:fileId » -> { at, f, text, note }
    this.atext = new Map(); // mail attachments just read, in memory only: « account:uid:part » -> { at, text, note }
    this.timer = null;
    this.key = undefined; // key of the shared accounts file (undefined: not loaded yet, null: none)
    secrets.privateDir(this.dir, { create: false }); // a folder made before (0755): this user only from now on
  }

  // ---------- accounts shared between the user's PCs (lib/share.js) ----------
  async _key() {
    if (this.key !== undefined) return this.key;
    let key = null;
    try { key = Buffer.from(await this.deps.secrets.unprotect(fs.readFileSync(path.join(this.dir, 'share-key'), 'utf8').trim()), 'hex'); } catch (e) {
      if (e.code === 'LOCKED') return null; // mode serveur pas encore déverrouillé : relue après la connexion, pas oubliée
    }
    this.key = key && share.check(this.vault.root, key) ? key : null;
    return this.key;
  }
  async _saveKey(key) {
    secrets.privateDir(this.dir);
    secrets.writePrivate(path.join(this.dir, 'share-key'), await this.deps.secrets.protect(key.toString('hex')));
    this.key = key;
  }
  async shareStatus() {
    const enabled = Boolean(share.read(this.vault.root));
    return { enabled, unlocked: enabled && Boolean(await this._key()), encrypted: secrets.encrypted };
  }
  // first PC: choose the passphrase (reset: start again from this PC after a forgotten passphrase)
  async shareEnable(passphrase, { reset = false } = {}) {
    if (share.read(this.vault.root) && !reset && !(await this._key())) throw new Error('Tes comptes sont déjà partagés depuis un autre PC : entre ta phrase secrète');
    await this._saveKey(share.create(this.vault.root, passphrase));
    await this.push();
    return this.shareStatus();
  }
  // another PC: the passphrase brings the accounts here
  async shareUnlock(passphrase) {
    await this._saveKey(share.unlock(this.vault.root, passphrase, { upgrade: true })); // an old file: today's scrypt
    await this.pull();
    await this.push(); // accounts that were only on this PC join the shared list
    return this.shareStatus();
  }
  // throws when this passphrase does not open the shared accounts file
  shareVerify(passphrase) { share.unlock(this.vault.root, passphrase); }
  shareForget() {
    try { fs.unlinkSync(path.join(this.dir, 'share-key')); } catch { /* none */ }
    this.key = null;
  }
  // this PC's accounts -> shared file (the newest version of each account wins)
  async push({ removed = [] } = {}) {
    const key = await this._key();
    if (!key) return false;
    const cur = share.load(this.vault.root, key) || { accounts: [], removed: [] };
    const byId = new Map(cur.accounts.map((a) => [a.id, a]));
    const tomb = [...cur.removed];
    for (const r of removed) { byId.delete(r); tomb.push({ id: r, at: Date.now() }); }
    const gone = new Set(tomb.map((r) => r.id));
    for (const a of this._all()) {
      if (gone.has(a.id)) continue;
      const other = byId.get(a.id);
      if (other && (other.updatedAt || 0) >= (a.updatedAt || 0) && other.secret !== undefined) continue;
      const entry = { updatedAt: a.updatedAt || 1, secret: await this.deps.secrets.unprotect(a.secret) };
      for (const k of SHARED_FIELDS) if (a[k] !== undefined) entry[k] = a[k];
      byId.set(a.id, entry);
    }
    const next = { accounts: [...byId.values()], removed: tomb };
    if (JSON.stringify(next) !== JSON.stringify(cur)) share.save(this.vault.root, key, next);
    this._sharedAt = share.mtime(this.vault.root);
    return true;
  }
  // shared file -> this PC: new accounts are added (and synced), newer versions replace, removed ones go
  async pull() {
    const key = await this._key();
    if (!key) return [];
    const cur = share.load(this.vault.root, key);
    this._sharedAt = share.mtime(this.vault.root);
    if (!cur) return [];
    const list = this._all();
    const added = [];
    let changed = false;
    const gone = new Set(cur.removed.map((r) => r.id));
    for (const s of cur.accounts) {
      if (gone.has(s.id)) continue;
      let local = list.find((a) => a.id === s.id);
      // the same account already added on this PC before sharing: one account, not two
      if (!local) {
        local = await this._twin(list, s);
        if (local) { this._adopt(local, s.id); changed = true; }
      }
      if (local && (local.updatedAt || 0) >= (s.updatedAt || 0)) continue;
      const fields = { updatedAt: s.updatedAt, secret: await this.deps.secrets.protect(s.secret) };
      for (const k of SHARED_FIELDS) if (s[k] !== undefined) fields[k] = s[k];
      if (local) Object.assign(local, fields); else { list.push(fields); added.push(s.id); }
      changed = true;
    }
    if (changed) { this._save(list); if (this.vault._itemsSig === null) this.vault.reloadItems?.(); }
    for (const id of gone) if (list.some((a) => a.id === id)) { this.remove(id, { fromShare: true }); changed = true; }
    if (changed) this.onChange();
    for (const id of added) this.sync(id).catch(() => {});
    return added;
  }
  // a local account that is the same as a shared one: same type and same login (or same calendar link)
  async _twin(list, s) {
    for (const a of list) {
      if (a.type !== s.type) continue;
      if (a.type === 'ics') { try { if ((await this.deps.secrets.unprotect(a.secret)) === s.secret) return a; } catch { /* unreadable */ } continue; }
      if (a.user && s.user && a.user.toLowerCase() === s.user.toLowerCase()) return a;
    }
    return null;
  }
  // give a local account the shared id; its downloaded mails and events are kept
  _adopt(a, id) {
    const to = accountFiles(id);
    accountFiles(a.id).forEach((from, i) => {
      try { fs.renameSync(path.join(this.dir, from), path.join(this.dir, to[i])); } catch { /* not synced yet */ }
    });
    a.id = id;
    this.vault._itemsSig = null; // mails / events reload under the shared id
  }
  // another PC changed the shared file (OneDrive brought the new version)
  async pullIfChanged() {
    if (share.mtime(this.vault.root) !== this._sharedAt) await this.pull().catch((e) => console.error('accounts share:', e.message));
  }

  _all() { return readAccounts(this.dir); }

  // the calendar where Cortex adds the appointments found in the mails: this PC's choice ({ account, id, calendar }),
  // kept with its local data like the reading of the mails (lib/deduce.js), never shared
  favoriteCalendar() {
    try { const f = JSON.parse(fs.readFileSync(path.join(this.dir, 'calendar-favorite.json'), 'utf8')); return f && f.account ? f : null; } catch { return null; }
  }

  setFavoriteCalendar(fav) {
    const file = path.join(this.dir, 'calendar-favorite.json');
    if (!fav) { try { fs.unlinkSync(file); } catch { /* none */ } return; }
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ account: String(fav.account), id: String(fav.id || ''), calendar: String(fav.calendar || '') }));
  }
  _save(list) {
    secrets.privateDir(this.dir);
    const tmp = path.join(this.dir, 'accounts.json.tmp');
    secrets.writePrivate(tmp, JSON.stringify(list, null, 1));
    replaceFile(tmp, path.join(this.dir, 'accounts.json'));
  }
  _update(id, patch) {
    const list = this._all();
    const a = list.find((x) => x.id === id);
    if (a) { Object.assign(a, patch); this._save(list); }
    return a;
  }

  // the last sync error, said in French: retry (a passing failure: the next sync may work; code 'busy' for a
  // busy server, said by Cortex itself), renew (a new password or link repairs it, see renew())
  _problem(a) {
    if (!a.error) return { error: null };
    // the school holidays of a zone: a link Cortex chose, the user has none to give
    if (a.zone && RENEW_CODES.includes(a.errorCode)) return { error: 'Le calendrier officiel des vacances scolaires ne répond plus : réessaie plus tard, ou retire-le puis ajoute-le de nouveau.', retry: true };
    const x = a.errorCode === 'busy' ? { message: a.error, retry: true } : explain(a.error);
    return { error: x.message, retry: x.retry || undefined, renew: (renewableOf(a) && RENEW_CODES.includes(a.errorCode)) || undefined };
  }

  // what the page gets: never a secret
  list() {
    const twice = icsShownByGoogle(this._all());
    return this._all().map((a) => ({
      id: a.id, type: a.type, label: a.label, user: a.user || null,
      typeLabel: a.type === 'ics' && a.zone ? 'Vacances scolaires (calendrier officiel)'
        : a.type === 'ics' && a.timetable ? 'Emploi du temps (lien iCal)' : isGoogle(a) && a.type === 'gmail' ? 'Gmail (connexion Google)' : TYPES[a.type]?.label || a.type,
      lastSync: a.lastSync || null, count: a.count || 0, mails: a.mails ?? null, events: a.events ?? null, hasMail: hasMail(a),
      ...this._problem(a),
      files: a.files ?? null, mine: a.type === 'google' ? Boolean(a.mine) : undefined, truncated: a.truncated || undefined,
      clientKind: isGoogle(a) ? a.clientKind || 'desktop' : undefined, // « web » : branché depuis le téléphone
      // a school timetable (Pronote): its lessons are grouped in the week; zone: the school holidays of a zone
      timetable: a.type === 'ics' ? Boolean(a.timetable) : undefined, zone: a.type === 'ics' ? a.zone || undefined : undefined,
      // the access ended (7 days for a Google project left in « Test », a Microsoft password changed): the page offers « Reconnecter »
      relogin: signedIn(a) ? Boolean(a.relogin) : undefined,
      renewable: renewableOf(a), // what « Changer le mot de passe » / « Changer le lien » asks for
      write: a.type === 'outlook' ? Boolean(a.write) : a.type === 'gmail' || a.type === 'caldav' || a.type === 'gcal', // may Cortex send or change things there?
      // the Mails screen: may Cortex answer from there, and archive or trash there (the Outlook of a PC only sends)
      reply: Boolean(canWriteMail(a) || (a.type === 'outlookpc' && this.deps.pcmail.outboxDir())), tidy: Boolean(canWriteMail(a)),
      calendars: a.type === 'gcal' || a.type === 'caldav' ? (a.calendars || []).map((c) => ({ id: c.id, name: c.name, primary: c.primary, write: c.write })) : undefined,
      syncing: this.running.get(a.id) || null,
      shownBy: twice.get(a.id)?.label, // an iCal link of a calendar the Google Agenda connection also reads: shown once, by it
    }));
  }

  /** Where an event may be, and be written: the connected accounts, and Cortex's own agenda (lib/own-calendar.js), which « Mails et agendas » does not list. */
  agendas() { return [...this.list(), ownCalendar.ACCOUNT]; }

  async add({ type, label, user, password, url, server, zone, timetable }) {
    if (!TYPES[type]) throw new Error('Type de compte inconnu');
    if (type === 'outlookpc') throw new Error("Ce compte arrive tout seul quand ton PC copie les mails de son Outlook (scripts/outlook-pc-sync.ps1).");
    if (type === 'outlook' || GOOGLE_TYPES.includes(type)) throw new Error('Ce compte se connecte sur la page de ' + (type === 'outlook' ? 'Microsoft' : 'Google') + ' (bouton « Se connecter »).');
    const acct = { id: crypto.randomBytes(5).toString('hex'), type, label: String(label || TYPES[type].label).trim().slice(0, 40) || TYPES[type].label, updatedAt: Date.now() };
    const { mail: M, calendar: C, secrets: S } = this.deps;
    if (type === 'gmail') {
      acct.user = String(user || '').trim();
      const pass = String(password || '').replace(/\s+/g, ''); // Google shows it as "abcd efgh ijkl mnop"
      if (!/^[^@\s]+@[^@\s]+$/.test(acct.user)) throw new Error('Adresse e-mail invalide');
      if (pass.length < 8) throw new Error("Colle le mot de passe d'application (16 lettres)");
      await M.testMail({ acct, password: pass });
      acct.secret = await S.protect(pass);
    } else if (type === 'ics') {
      // the school holidays of a zone: the official calendar of the Éducation nationale (public, the same for all)
      if (zone !== undefined && zone !== null && zone !== '') {
        const z = String(zone);
        if (!school.zoneUrl(z)) throw new Error('Zone inconnue : choisis A, B, C ou Corse.');
        if (this._all().some((a) => a.type === 'ics' && a.zone === z)) throw new Error(`Les vacances de la ${z === 'Corse' ? 'Corse' : 'zone ' + z} sont déjà branchées.`);
        url = zoneLink(z);
        if (!String(label || '').trim() || label === TYPES.ics.label) acct.label = school.zoneLabel(z);
        acct.zone = z;
      }
      const u = String(url || '').trim();
      await C.syncIcs({ url: u, label: acct.label }); // fails early on a wrong link
      acct.secret = await S.protect(u); // a private calendar link is a secret too
      acct.googleCalendar = googleIcsCalendar(u) || undefined; // which Google calendar it reads (its id, not the private key)
      // a timetable (Pronote): said by the form, or seen in the link
      if (!acct.zone && (timetable === true || timetable === '1' || timetable === 'on' || school.isTimetable(u))) acct.timetable = true;
    } else {
      acct.user = String(user || '').trim();
      const pass = String(password || '').trim();
      if (!acct.user || !pass) throw new Error('Identifiant Apple et mot de passe pour app requis');
      if (server) acct.server = String(server);
      await C.syncCalDav({ server: acct.server, user: acct.user, password: pass });
      acct.secret = await S.protect(pass);
    }
    this._save([...this._all(), acct]);
    this.onChange();
    await this.push().catch((e) => console.error('accounts share:', e.message)); // to the other PCs, when shared
    this.sync(acct.id).catch(() => {}); // first sync in the background
    return this.list().find((a) => a.id === acct.id);
  }

  // a new app password (Gmail, iCloud) or a new link (iCal) for an account that no longer syncs: checked like a new
  // account, kept encrypted, then the account syncs again. Its mails and events stay; the other PCs get it when shared.
  async renew(id, value) {
    const a = this._all().find((x) => x.id === id);
    if (!a) throw new Error('Compte introuvable');
    if (a.type === 'ics' && a.zone) throw new Error('Le calendrier officiel des vacances est choisi par Cortex : clique « Synchroniser » pour réessayer, ou retire-le puis ajoute-le de nouveau.');
    if (!renewableOf(a)) throw new Error(`Ce compte se reconnecte sur la page de ${a.type === 'outlook' ? 'Microsoft' : 'Google'} (bouton « Reconnecter »).`);
    const { mail: M, calendar: C, secrets: S } = this.deps;
    const patch = {};
    let secret = String(value || '').trim();
    if (a.type === 'gmail') {
      secret = secret.replace(/\s+/g, ''); // Google shows it as "abcd efgh ijkl mnop"
      if (secret.length < 8) throw new Error("Colle le mot de passe d'application (16 lettres)");
      await M.testMail({ acct: a, password: secret });
    } else if (a.type === 'caldav') {
      if (!secret) throw new Error('Colle le mot de passe pour app');
      await C.syncCalDav({ server: a.server, user: a.user, password: secret });
    } else {
      await C.syncIcs({ url: secret, label: a.label }); // fails early on a wrong link
      patch.googleCalendar = googleIcsCalendar(secret) || undefined;
    }
    this._update(id, { ...patch, secret: await S.protect(secret), error: null, errorCode: undefined, updatedAt: Date.now() });
    this.onChange();
    await this.push().catch((e) => console.error('accounts share:', e.message));
    this._resync(id); // a sync still running with the old password is followed by one with the new
    return this.list().find((x) => x.id === id);
  }

  // non-secret preferences of the Accounts window (the Microsoft app registration id)
  settings() { try { return JSON.parse(fs.readFileSync(path.join(this.dir, 'settings.json'), 'utf8')); } catch { return {}; } }
  _setSetting(k, v) { const s = this.settings(); s[k] = v; fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(path.join(this.dir, 'settings.json'), JSON.stringify(s)); }

  // ---------- Outlook: device code sign-in (the user signs in on Microsoft's page) ----------
  async startMicrosoft({ clientId, label }) {
    const { microsoft: MS, secrets: S } = this.deps;
    const cid = String(clientId || '').trim();
    const flow = await MS.startDeviceLogin(cid);
    this._setSetting('msClientId', cid);
    const flowId = crypto.randomBytes(6).toString('hex');
    const info = { status: 'waiting', userCode: flow.userCode, url: flow.url, expiresAt: flow.expiresAt, error: null, accountId: null };
    const ctrl = new AbortController();
    this.flows.set(flowId, { ...info, ctrl });
    for (const [k, f] of this.flows) if (f.status !== 'waiting' && Date.now() - f.expiresAt > 3600e3) this.flows.delete(k);
    (async () => {
      try {
        const tok = await MS.waitDeviceLogin(cid, flow, ctrl.signal);
        const who = await MS.me(tok.access_token);
        const user = who.mail || who.userPrincipalName || '';
        const list = this._all();
        // signing in again to an account already here renews it (an older one gains the right to write)
        const same = list.find((a) => a.type === 'outlook' && a.user && a.user.toLowerCase() === user.toLowerCase());
        const acct = same || { id: crypto.randomBytes(5).toString('hex'), type: 'outlook', label: String(label || 'Outlook').trim().slice(0, 40) || 'Outlook', user };
        Object.assign(acct, { clientId: cid, write: true, error: null, errorCode: undefined, relogin: undefined, updatedAt: Date.now(), secret: await S.protect(JSON.stringify({ refresh: tok.refresh_token })) });
        this._save(same ? list : [...list, acct]);
        await this.push().catch(() => {});
        Object.assign(this.flows.get(flowId), { status: 'done', accountId: acct.id, user });
        this.onChange();
        this.sync(acct.id).catch(() => {});
      } catch (e) {
        Object.assign(this.flows.get(flowId), { status: ctrl.signal.aborted ? 'cancelled' : 'error', error: e.message });
      }
      this.onChange();
    })();
    return { flowId, ...info };
  }

  flowStatus(flowId) {
    const f = this.flows.get(String(flowId));
    if (!f) return null;
    const { ctrl, ...pub } = f;
    return pub;
  }

  cancelFlow(flowId) { this.flows.get(String(flowId))?.ctrl.abort(); }

  // ---------- Google Drive: sign-in on Google's page, read only ----------
  // client: the text of the JSON file downloaded from the user's Google Cloud project. Left out when a Google
  // account is already here: signing in again (an access that expired) reuses the client kept with it.
  // account: the id of the account to sign in again (« Reconnecter ») : its own client, its own choices.
  // what: 'drive' (the files, read only) or 'calendar' (the calendars, changed only at the user's click): two sign-ins, each with its own rights
  // redirectUri: depuis le téléphone (mode serveur), Google renvoie au serveur : il faut un identifiant « Application Web »
  async startGoogle({ client, label, mine, account, what, redirectUri = null } = {}) {
    const { google: G, secrets: S } = this.deps;
    // account: « Reconnecter » or « Mettre à jour » of an address (a Gmail box by its app password too)
    const again = account ? this._all().find((a) => a.id === account && (isGoogle(a) || a.type === 'gmail')) : null;
    if (account && !again) throw new Error('Compte Google introuvable.');
    // signing in again: every part already connected for that address comes back with the one sign-in
    const same = (a, user) => a.user && user && a.user.toLowerCase() === user.toLowerCase();
    const siblings = again ? this._all().filter((a) => a.id === again.id || (isGoogle(a) && same(a, again.user))) : [];
    // « Mettre à jour » adds parts (what) to those already connected for that address; « Reconnecter » keeps them
    const parts = again ? [...new Set([...siblings.map(partOf), ...(what ? partsOf(what) : [])])] : partsOf(what);
    const oldDrive = siblings.find((a) => a.type === 'google');
    if (oldDrive && mine === undefined) mine = oldDrive.mine;
    const wantKind = redirectUri ? 'web' : 'desktop';
    const needWeb = () => new Error(`Depuis le téléphone, Google renvoie sa réponse à ton serveur : il faut un identifiant de type « Application Web » dont l'URI de redirection autorisée est ${redirectUri} (Google Cloud → Clients → Créer un client → Application Web). Choisis ensuite son fichier JSON ici.`);
    let cl = null;
    if (String(client || '').trim()) {
      cl = G.parseClient(client);
      if (cl.kind !== wantKind) throw redirectUri ? needWeb() : new Error('Cet identifiant est de type « Application Web » : sur le PC, choisis celui de type « Application de bureau ».');
      if (redirectUri && cl.redirectUris?.length && !cl.redirectUris.includes(redirectUri)) throw needWeb();
    } else {
      const kindOf = (a) => a.clientKind || 'desktop';
      // registered once with Google, reused (the same kind: a web client answers to the server, a desktop one to this PC)
      const known = again && again.clientId && kindOf(again) === wantKind ? again : this._all().find((a) => isGoogle(a) && a.clientId && kindOf(a) === wantKind);
      if (known) { try { cl = { clientId: known.clientId, clientSecret: JSON.parse(await S.unprotect(known.secret)).clientSecret, kind: wantKind }; } catch { /* unreadable: ask for the file */ } }
      if (!cl || !cl.clientSecret) throw redirectUri ? needWeb() : new Error('Choisis le fichier téléchargé depuis ton projet Google (identifiant de type « Application de bureau »).');
    }
    const ctrl = new AbortController();
    const flow = await G.startLogin(cl, { signal: ctrl.signal, scope: G.scopeFor(parts), redirectUri });
    const flowId = crypto.randomBytes(6).toString('hex');
    const info = { status: 'waiting', userCode: null, url: flow.url, expiresAt: flow.expiresAt, error: null, accountId: null };
    this.flows.set(flowId, { ...info, ctrl });
    for (const [k, f] of this.flows) if (f.status !== 'waiting' && Date.now() - f.expiresAt > 3600e3) this.flows.delete(k);
    (async () => {
      try {
        const tok = await flow.done;
        // what the user left ticked on Google's page (Google says it in « scope »): only those parts are connected
        const granted = tok.scope ? String(tok.scope).split(/\s+/) : null;
        const has = (s) => !granted || s.split(' ').every((x) => granted.includes(x));
        const got = parts.filter((p) => has({ mail: G.SCOPE_MAIL, calendar: G.SCOPE_CALENDAR, drive: G.SCOPE }[p]));
        if (!got.length) throw new Error("Google n'a donné aucun droit à Cortex : recommence et laisse les cases cochées sur la page Google.");
        // who signed in: the address the mail rights come with, else the Drive's, else the main calendar's
        const cals = got.includes('calendar') ? await G.calendars(tok.access_token) : null;
        const user = got.includes('mail') && has(G.SCOPE_EMAIL) ? await G.email(tok.access_token)
          : got.includes('drive') ? (await G.me(tok.access_token)).email || ''
            : cals ? (cals.find((c) => c.primary) || {}).id || '' : await G.email(tok.access_token);
        if (again && again.user && user.toLowerCase() !== again.user.toLowerCase()) throw new Error(`Tu t'es connecté avec ${user || 'un autre compte'}, pas avec ${again.user} : recommence en choisissant le bon compte Google.`);
        const list = this._all();
        const secret = await S.protect(JSON.stringify({ refresh: tok.refresh_token, clientSecret: cl.clientSecret }));
        const until = Date.now() + (Number(tok.expires_in) || 3600) * 1000 - 60000;
        const done = [];
        for (const p of got) {
          const type = PART_TYPE[p];
          // the box, the calendars or the Drive of that address already here (by an app password too): the same account, its mails kept
          const old = list.find((a) => a.type === type && same(a, user));
          const name = String((parts.length === 1 && label) || TYPES[type].label).trim().slice(0, 40) || TYPES[type].label;
          const acct = old || { id: crypto.randomBytes(5).toString('hex'), type, label: type === 'gmail' ? `Gmail ${user}`.slice(0, 40) : name, user };
          if (!old) list.push(acct);
          Object.assign(acct, { clientId: cl.clientId, clientKind: cl.kind || 'desktop', error: null, errorCode: undefined, relogin: undefined, updatedAt: Date.now(), secret });
          if (type === 'gmail') acct.oauth = 'google';
          if (type === 'gcal') acct.calendars = cals;
          if (type === 'google') acct.mine = Boolean(mine);
          this.gtok.set(acct.id, { token: tok.access_token, until });
          done.push(acct.id);
        }
        this._save(list);
        await this.push().catch(() => {});
        Object.assign(this.flows.get(flowId), { status: 'done', accountId: again && done.includes(again.id) ? again.id : done[0], accountIds: done, user });
        this.onChange();
        for (const id of done) this.sync(id).catch(() => {});
      } catch (e) {
        Object.assign(this.flows.get(flowId), { status: ctrl.signal.aborted ? 'cancelled' : 'error', error: e.message });
      }
      this.onChange();
    })();
    return { flowId, ...info };
  }

  // a Google access token: the one in memory while it lasts, else a new one from the refresh token
  async _googleToken(a) {
    const have = this.gtok.get(a.id);
    if (have && have.until > Date.now()) return have.token;
    const { google: G, secrets: S } = this.deps;
    const sec = JSON.parse(await S.unprotect(a.secret));
    let tok;
    try { tok = await G.refresh({ clientId: a.clientId, clientSecret: sec.clientSecret }, sec.refresh); } catch (e) {
      // the access ended: said on the account at once, wherever it was noticed (a file read, a search, the synchronisation)
      if (e.code === G.RELOGIN && !this._all().find((x) => x.id === a.id)?.relogin) { this._update(a.id, { error: e.message, relogin: true }); this._showOnce(); this.onChange(); }
      throw e;
    }
    this.gtok.set(a.id, { token: tok.access_token, until: Date.now() + (Number(tok.expires_in) || 3600) * 1000 - 60000 });
    return tok.access_token;
  }

  // what a Gmail box connects with: its app password, or a token of the Google sign-in ({ accessToken })
  async _mailPass(a) {
    if (isGoogle(a)) return { accessToken: await this._googleToken(a) };
    return this.deps.secrets.unprotect(a.secret);
  }

  // Google no longer lets Cortex in (access ended, or a right left unticked): said on the account, with « Reconnecter »
  _googleEnded(a, e) {
    if (e.code === this.deps.google.RELOGIN) { this._update(a.id, { error: e.message, relogin: true }); this._showOnce(); this.onChange(); }
    throw e;
  }

  _googleAccounts() { return this._all().filter((a) => a.type === 'google'); }

  // Google searches the names and the contents itself: nothing is downloaded. -> { results, errors }
  async driveSearch(query, { limit = 20, signal } = {}) {
    const accts = this._googleAccounts();
    if (!accts.length) throw new Error("Aucun compte Google Drive n'est connecté dans Cortex (Réglages → Mails et agendas → Google Drive).");
    const known = new Map();
    for (const it of this.vault.items.values()) if (it.kind === 'drive') known.set(`${it.source}:${it.drive.fileId}`, it.id);
    const results = [];
    const errors = [];
    for (const a of accts) {
      try {
        for (const f of await this.deps.google.search(await this._googleToken(a), query, { limit, signal })) {
          results.push({ id: known.get(`${a.id}:${f.id}`) || null, fileId: f.id, account: a.id, accountLabel: a.label, name: f.name, type: f.type, owner: f.owner, sharedBy: f.sharedBy, shared: f.shared, modified: f.modified, link: f.link, partial: f.partial || undefined });
        }
      } catch (e) { errors.push(`${a.label} : ${e.message}`); }
    }
    if (!results.length && errors.length) throw new Error(errors.join(' ; '));
    results.sort((x, y) => (x.partial ? 1 : 0) - (y.partial ? 1 : 0)); // the files holding every word first, whatever the account
    return { results: results.slice(0, Math.min(Math.max(Number(limit) || 20, 1), 50)), errors };
  }

  // What the assistant's own search (search_notes) adds from Google Drive, where Google looks inside the files:
  // the notes search only knows the names. Never throws, never waits long; [] when no Drive is connected or when
  // the query is restricted to something else (a tag, a folder, type:mail…). Entries shaped like search results.
  async driveAlso(query, { folder = null, limit = 8, timeoutMs = 8000 } = {}) {
    if (!this._googleAccounts().length) return [];
    const ask = driveWords(query, { folder });
    if (!ask) return [];
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const skipped = (why) => ({ id: null, kind: 'drive', title: 'Google Drive non consulté', snippets: [why] });
    try {
      // a short list: the second question to Google (any of the words) is only asked when few files hold them all
      const { results, errors } = await this.driveSearch(ask.words, { limit: 10, signal: ctl.signal });
      const inRange = (r) => { const t = Date.parse(r.modified || ''); return (ask.after == null || t >= ask.after) && (ask.before == null || t <= ask.before); };
      const out = results.filter(inRange).slice(0, Math.min(Math.max(Number(limit) || 8, 1), 20)).map((r) => ({
        id: r.id, kind: 'drive', title: r.name, fileId: r.fileId, account: r.account, type: r.type,
        from: r.shared ? `partagé par ${r.sharedBy || r.owner || 'quelqu’un'}` : 'mon Google Drive', modified: r.modified, partial: r.partial,
        snippets: [(r.partial ? 'Google Drive : ce fichier ne contient qu’une partie des mots cherchés.' : 'Google Drive : ce fichier contient les mots cherchés (dans son nom ou son contenu).')
          + ' Lis-le avec read_drive_file, en donnant ces mots dans « query » pour n’avoir que les passages utiles.'],
      }));
      if (errors.length) out.push(skipped(`Un compte Google Drive n'a pas pu être interrogé : ${errors.join(' ; ')}`));
      return out;
    } catch (e) {
      return [skipped(ctl.signal.aborted ? "Google Drive n'a pas répondu à temps : relance avec search_drive si la réponse peut s'y trouver." : `Google Drive n'a pas pu être interrogé : ${e.message}`)];
    } finally { clearTimeout(timer); }
  }

  // the text of one Drive file, fetched now. id: a « Drive/… » item, or fileId (+ account when several are connected)
  // offset, max: one part of a long text (next_offset says where the next one starts).
  // query: only the passages around these words, for a long document read by the assistant.
  async driveRead({ id, fileId, account, offset = 0, max = MAX_DRIVE_TEXT, query = '' } = {}) {
    const it = id ? this.vault.items.get(String(id)) : null;
    if (id && (!it || it.kind !== 'drive')) throw new Error('Fichier Google Drive inconnu : ' + id);
    const fid = String(it ? it.drive.fileId : fileId || '').trim();
    if (!/^[\w-]{5,200}$/.test(fid)) throw new Error('Identifiant de fichier Google Drive invalide.');
    const accts = this._googleAccounts();
    const a = accts.find((x) => x.id === (it ? it.source : account)) || (accts.length === 1 || !account ? accts[0] : null);
    if (!a) throw new Error("Aucun compte Google Drive n'est connecté dans Cortex (Réglages → Mails et agendas → Google Drive).");
    const { google: G } = this.deps;
    const key = `${a.id}:${fid}`;
    let got = this.dtext.get(key);
    if (!got || Date.now() - got.at > DRIVE_KEEP_MS) {
      const token = await this._googleToken(a);
      const f = await G.fileMeta(token, fid);
      const { text, note } = await G.fileText(token, f, { tmpDir: path.join(this.dir, 'drive', 'tmp') });
      got = { at: Date.now(), f, text: String(text || ''), note };
      this.dtext.delete(key);
      if (got.text.length <= 2000000) this.dtext.set(key, got);
      for (const k of this.dtext.keys()) { if (this.dtext.size <= DRIVE_KEEP) break; this.dtext.delete(k); }
    }
    const { f, text: body, note } = got;
    const head = { id: it ? it.id : null, fileId: fid, name: f.name, type: G.typeName(f.mimeType || ''), link: f.webViewLink || '', modified: f.modifiedTime || null, total: body.length };
    if (String(query || '').trim() && body) {
      const p = passages(body, query);
      if (p.passages.length) return { ...head, passages: p.passages, missing: p.missing.length ? p.missing : undefined, note: note || undefined };
      // none of the words is in the text: the beginning, and how to go on
      const part = body.slice(0, 3000);
      return { ...head, passages: [], text: part, next_offset: part.length < body.length ? part.length : undefined, truncated: part.length < body.length || undefined, note: [note, 'Aucun de ces mots n’est dans le texte du fichier : voici son début.'].filter(Boolean).join(' ') };
    }
    const from = Math.min(Math.max(Math.floor(Number(offset)) || 0, 0), body.length);
    const size = Math.min(Math.max(Math.floor(Number(max)) || MAX_DRIVE_TEXT, 1000), MAX_DRIVE_TEXT);
    const more = from + size < body.length;
    return { ...head, text: body.slice(from, from + size), offset: from || undefined, next_offset: more ? from + size : undefined, truncated: more || undefined, note: note || undefined };
  }

  // ---------- the attachments of a mail ----------
  // one attachment of a « Mail/… » item: by its place in the list (n, from 0) or its name
  _attachmentOf({ id, n, name } = {}) {
    const it = this.vault.items.get(String(id || ''));
    if (!it || it.kind !== 'mail') throw new Error('Mail inconnu : ' + id);
    const list = it.mail.att || [];
    if (!list.length) throw new Error("Ce mail n'a pas de pièce jointe que Cortex connaisse.");
    const wanted = String(name || '').trim().toLowerCase();
    const att = wanted ? list.find((x) => x.name.toLowerCase() === wanted) || list.find((x) => x.name.toLowerCase().includes(wanted)) : list[Math.floor(Number(n))];
    if (!att) throw new Error(`Pièce jointe introuvable dans ce mail. Il a : ${list.map((x) => x.name).join(', ')}.`);
    const a = this._all().find((x) => x.id === it.source);
    if (!a || !ATTACHMENT_TYPES.includes(a.type)) throw new Error('Les pièces jointes ne se lisent que depuis un compte Gmail ou Outlook.');
    return { it, att, a };
  }

  // its bytes, fetched from the mailbox now (never kept: not in the cache, not on the disk). Outlook: through Graph,
  // with the rights the account already has (Mail.Read is enough)
  async _attachmentBytes({ it, att, a }) {
    if (a.type === 'outlook') return this.deps.microsoft.fetchOutlookAttachment({ token: await this._msToken(a), uid: it.mail.uid, messageId: it.mail.messageId, date: it.mail.date, att });
    return this.deps.mail.fetchAttachment({ dir: this.dir, acct: a, password: await this._mailPass(a), uid: it.mail.uid, att });
  }

  // the bytes of an attachment, for a receipt photo sent to Mes Dépenses at the user's click (lib/spending.js): an
  // image only, never kept
  async attachmentBytes({ id, n, name } = {}) {
    const ref = this._attachmentOf({ id, n, name });
    if (!/^image\/(png|jpe?g|webp)$/i.test(ref.att.type || '')) throw new Error("Cette pièce jointe n'est pas une photo.");
    return this._attachmentBytes(ref);
  }

  /**
   * The attachments a forwarded mail takes along, fetched at the user's click on « Envoyer » and kept in memory only:
   * [{ name, type, size, content }]. files: [{ n, name }]; max: bytes in all. One that cannot be read stops everything
   * (error `piece`: its n), so that no mail leaves without it.
   */
  async forwardFiles(id, files, { max }) {
    const out = [];
    let total = 0;
    for (const { n, name } of files) {
      const stop = (why, more = {}) => Object.assign(new Error(`« ${name} » ${why.replace(/[.\s]+$/, '')}. Réessaie, ou décoche cette pièce.`), { piece: n, ...more });
      let content;
      let att;
      try {
        const ref = this._attachmentOf({ id, n });
        att = ref.att;
        if (att.name !== name) throw new Error("cette pièce n'est plus dans le mail");
        content = await this._attachmentBytes(ref);
      } catch (e) { throw stop(`n'a pas été lue : ${explain(e).message}`); }
      if (!content.length && att.size) throw stop('n\'a pas été lue : la boîte a rendu un fichier vide');
      total += content.length;
      if (total > max) throw stop('fait dépasser 20 Mo aux pièces jointes');
      out.push({ name, type: att.type, size: content.length, content });
    }
    return out;
  }

  // what a forward of this mail leaves behind, as far as Cortex knows: said before it is sent
  forwardNote(it) {
    const a = this._all().find((x) => x.id === it.source);
    const { MAX_ATT } = this.deps.mail;
    return [
      it.mail.attUnlisted && !this.mailState(it.source).attDone ? 'Cortex n\'a pas encore cherché les pièces jointes de ce mail. S\'il en a, elles ne partiront pas : attends la fin de la synchronisation, puis rouvre le transfert.' : '',
      it.mail.att.length >= MAX_ATT ? `Cortex ne liste que les ${MAX_ATT} premières pièces jointes : les suivantes ne partent pas.` : '',
      a?.type === 'outlook' ? 'Un mail joint, un lien OneDrive ou une image dans le texte ne part pas.' : 'Une image dans le texte ne part pas.',
    ].filter(Boolean).join(' ');
  }

  // the text of an attachment, for the page (« Lire ») and the assistant (read_mail_attachment): like a Drive file,
  // in parts (offset, max) or by passages (query); kept a few minutes in memory for the next parts
  async attachmentRead({ id, n, name, offset = 0, max = MAX_DRIVE_TEXT, query = '' } = {}) {
    const ref = this._attachmentOf({ id, n, name });
    const { it, att, a } = ref;
    const docs = require('./docs');
    const e = docs.attachmentExt(att.name, att.type);
    const head = { id: it.id, n: it.mail.att.indexOf(att), name: att.name, type: att.type, size: att.size, subject: it.mail.subject, from: it.mail.from };
    if (!docs.READABLE_EXT.has(e) && !/^text\//.test(att.type)) {
      return { ...head, text: '', total: 0, note: /^image\//.test(att.type) ? "C'est une image : Cortex n'en lit pas le texte. Ouvre le mail dans ta boîte pour la voir." : "Ce type de fichier n'a pas de texte lisible par Cortex (archive, vidéo, mail joint…) : ouvre le mail dans ta boîte." };
    }
    const key = `${a.id}:${it.mail.uid}:${att.part}`;
    let got = this.atext.get(key);
    if (!got || Date.now() - got.at > DRIVE_KEEP_MS) {
      const buf = await this._attachmentBytes(ref);
      let r;
      try { r = await docs.bufferText(buf, docs.READABLE_EXT.has(e) ? e : '.txt', { tmpDir: path.join(this.dir, 'mail', 'tmp') }); }
      catch (err) { throw new Error(`Pièce jointe illisible (${explain(err).message})`); }
      got = { at: Date.now(), text: String(r.text || ''), note: r.note };
      this.atext.delete(key);
      if (got.text.length <= 2000000) this.atext.set(key, got);
      for (const k of this.atext.keys()) { if (this.atext.size <= DRIVE_KEEP) break; this.atext.delete(k); }
    }
    const { text: body, note } = got;
    head.total = body.length;
    if (String(query || '').trim() && body) {
      const p = passages(body, query);
      if (p.passages.length) return { ...head, passages: p.passages, missing: p.missing.length ? p.missing : undefined, note: note || undefined };
      const part = body.slice(0, 3000);
      return { ...head, passages: [], text: part, next_offset: part.length < body.length ? part.length : undefined, truncated: part.length < body.length || undefined, note: [note, 'Aucun de ces mots n’est dans la pièce jointe : voici son début.'].filter(Boolean).join(' ') };
    }
    const from = Math.min(Math.max(Math.floor(Number(offset)) || 0, 0), body.length);
    const size = Math.min(Math.max(Math.floor(Number(max)) || MAX_DRIVE_TEXT, 1000), MAX_DRIVE_TEXT);
    const more = from + size < body.length;
    return { ...head, text: body.slice(from, from + size), offset: from || undefined, next_offset: more ? from + size : undefined, truncated: more || undefined, note: note || (body ? undefined : '(aucun texte dans ce fichier)') };
  }

  // « Ranger dans mes notes » (the user's click only): the file goes into the folder « Pièces jointes » of the notes,
  // under its own name (« (2) » when taken), and joins the brain. Only what Cortex shows: PDF, Word, Excel, PowerPoint,
  // LibreOffice, text.
  async attachmentSave({ id, n, name } = {}) {
    const ref = this._attachmentOf({ id, n, name });
    const docs = require('./docs');
    const keeps = (x) => x === '.pdf' || x === '.md' || docs.DOC_EXT.has(x);
    // the same kind as the page shows: « Convocation M. Dupont » sent as a PDF is saved as « Convocation M. Dupont.pdf »
    let file = ref.att.name;
    const kind = docs.attachmentExt(file, ref.att.type);
    if (!keeps(docs.ext(file)) && keeps(kind)) file += kind;
    const e = docs.ext(file);
    if (!keeps(e)) throw new Error('Seuls les PDF, les documents Word, Excel, PowerPoint, LibreOffice et les textes se rangent dans tes notes.');
    const buf = await this._attachmentBytes(ref);
    if (!docs.looksLike(buf, e)) throw new Error(`Ce fichier n'est pas un vrai ${e.slice(1).toUpperCase()} : Cortex ne le range pas dans tes notes. Ouvre-le depuis ta boîte mail seulement si tu connais l'expéditeur.`);
    const dir = path.join(this.vault.root, SAVE_FOLDER);
    fs.mkdirSync(dir, { recursive: true });
    const stem = file.slice(0, file.length - e.length);
    let target = path.join(dir, file);
    for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${stem} (${i})${e}`);
    fs.writeFileSync(target, buf, { flag: 'wx' });
    // marked as come from the Internet, as a browser does: Word, Excel… open it in protected view
    const host = ref.a.type === 'outlook' ? 'https://outlook.live.com/' : 'https://mail.google.com/';
    if (process.platform === 'win32') try { fs.writeFileSync(target + ':Zone.Identifier', `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${host}\r\n`); } catch { /* not an NTFS disk */ }
    const note = this.vault._loadFile(target);
    this.vault._ver = (this.vault._ver || 0) + 1;
    return { id: note ? note.id : this.vault.toId(target), folder: SAVE_FOLDER, renamed: path.basename(target) !== file };
  }

  // fromShare: it was removed on another PC (no need to tell the others again)
  // accounts to remove, written by hand on the server (remove-pending.json: [ids]) while its secrets are locked:
  // removed once they are open, so that the other PCs get the removal too (the shared file needs the key)
  async removePending() {
    const file = path.join(this.dir, 'remove-pending.json');
    let ids;
    try { ids = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
    const gone = (Array.isArray(ids) ? ids : []).filter((id) => this.remove(String(id), { fromShare: true }));
    if (gone.length) await this.push({ removed: gone }).catch((e) => console.error('accounts share:', e.message));
    try { fs.unlinkSync(file); } catch { /* gone */ }
    return gone;
  }

  remove(id, { fromShare = false } = {}) {
    const list = this._all();
    const a = list.find((x) => x.id === id);
    if (!a) return false;
    this._save(list.filter((x) => x.id !== id));
    if (!fromShare) this.push({ removed: [id] }).catch(() => {});
    if (a.type === 'outlookpc' && !fromShare) { // removed by the user: not made again from the PC's copies
      const f = path.join(this.dir, 'pcmail-ignored.json');
      let ignored = [];
      try { ignored = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* none */ }
      fs.writeFileSync(f, JSON.stringify([...new Set([...ignored, String(a.user).toLowerCase()])]));
    }
    for (const f of accountFiles(id)) { try { fs.unlinkSync(path.join(this.dir, f)); } catch { /* none */ } }
    this.gtok.delete(id);
    for (const k of this.dtext.keys()) if (k.startsWith(id + ':')) this.dtext.delete(k);
    for (const k of this.atext.keys()) if (k.startsWith(id + ':')) this.atext.delete(k);
    const gone = [];
    for (const [iid, it] of this.vault.items) if (it.source === id) { this.vault.items.delete(iid); gone.push(iid); }
    this.vault._ver = (this.vault._ver || 0) + 1;
    this.onItems(gone);
    this._showOnce(); // a Google Agenda connection removed: the iCal link of the same calendar shows again
    this.onChange();
    return true;
  }

  // An iCal link whose calendar the Google Agenda connection also reads: its events are shown once, through
  // the connection, and come back when the connection goes. Only the items change: the link's cache is kept.
  _showOnce() {
    const all = this._all();
    const shown = eventShown(all);
    const changed = [];
    for (const a of all) {
      if (a.type !== 'ics' && a.type !== 'gcal') continue;
      let evs = [];
      try { evs = JSON.parse(fs.readFileSync(path.join(this.dir, 'calendar', a.id + '.json'), 'utf8')).events || []; } catch { /* not synced yet */ }
      const want = new Map();
      for (const ev of evs) if (shown(a, ev)) { const it = eventItem(ev, a); want.set(it.id, it); }
      for (const [iid, it] of this.vault.items) if (it.source === a.id && it.kind === 'event' && !want.has(iid)) { this.vault.items.delete(iid); changed.push(iid); }
      for (const [iid, it] of want) if (!this.vault.items.has(iid)) { this.vault.items.set(iid, it); changed.push(iid); }
    }
    if (!changed.length) return;
    this.vault._ver = (this.vault._ver || 0) + 1;
    this.onItems(changed);
  }

  // ---------- writing: only ever called after the user's click on a card (lib/actions.js) ----------
  _acct(id) {
    const a = this._all().find((x) => x.id === id);
    if (!a) throw new Error('Compte introuvable');
    return a;
  }
  // a fresh Microsoft access token; Microsoft hands out a new refresh token at every use: keep the newest one
  async _msToken(a) {
    const { microsoft: MS, secrets: S } = this.deps;
    const tok = await MS.refresh(a.clientId, JSON.parse(await S.unprotect(a.secret)).refresh, { write: Boolean(a.write) });
    if (tok.refresh_token) {
      this._update(a.id, { secret: await S.protect(JSON.stringify({ refresh: tok.refresh_token })), updatedAt: Date.now() });
      this.push().catch(() => {}); // the other PCs get the newest one too (older ones stay valid)
    }
    return tok.access_token;
  }

  // msg: lib/actions.js outgoing(). send: true sends it, false leaves it in the mailbox's drafts
  async mail(id, msg, { send = false } = {}) {
    const a = this._acct(id);
    const { outbox: O, microsoft: MS } = this.deps;
    if (a.type === 'gmail') {
      const password = await this._mailPass(a);
      if (send) { await O.sendSmtp({ acct: a, password, msg }); return { sent: true }; }
      return O.appendDraft({ acct: a, password, mime: await O.buildMime({ from: a.user, ...msg }) });
    }
    if (a.type === 'outlookpc') { // through the PC's Outlook: queued, sent when the PC is on
      const r = this.deps.pcmail.queue({ acct: a, msg, send });
      return send ? { sent: true, queued: true, ...r } : { draft: true, ...r };
    }
    if (a.type !== 'outlook') throw new Error("Ce compte ne permet pas d'écrire de mail.");
    if (!a.write) throw new Error(RECONNECT);
    const r = await MS.writeOutlookMail({ token: await this._msToken(a), msg, send });
    return send ? { sent: true } : r;
  }

  // what the last sync of a mailbox noted (lib/mail.js): the folder read, its numbering
  mailState(id) {
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, 'mail', id + '.state.json'), 'utf8')); } catch { return {}; } // never synced
  }

  // op: read | archive | trash, on mails of this account (vault items). The cache follows what was done.
  // synced: asked by the sync of this mailbox itself, which has just ended (lib/tidy-later.js)
  async tidy(id, op, items, { synced = false } = {}) {
    const a = this._acct(id);
    const { outbox: O, microsoft: MS } = this.deps;
    if (!synced && this.running.has(id)) throw Object.assign(new Error('Ce compte est en cours de synchronisation : redemande dans un instant.'), { status: 409, busy: true });
    let doneUids;
    if (a.type === 'gmail') {
      const state = this.mailState(a.id);
      if (!state.box) throw new Error("Cette boîte n'a pas encore été synchronisée.");
      const uids = items.map((it) => it.mail.uid);
      await O.tidyImap({ acct: a, password: await this._mailPass(a), op, uids, box: state.box, uidValidity: state.uidValidity });
      doneUids = new Set(uids);
    } else if (a.type === 'outlook') {
      if (!a.write) throw new Error(RECONNECT);
      const r = await MS.tidyOutlook({ token: await this._msToken(a), op, messageIds: items.map((it) => it.mail.messageId).filter(Boolean) });
      const done = new Set(r.messageIds);
      doneUids = new Set(items.filter((it) => done.has(it.mail.messageId)).map((it) => it.mail.uid));
    } else throw new Error('Ce compte ne permet pas de ranger des mails.');
    // a trashed mail leaves Cortex; an archived Gmail mail loses its inbox label
    if (op !== 'read' && doneUids.size) {
      const inbox = 'Boîte de réception';
      const changed = [];
      // an archived mail cached before Cortex listed attachments keeps them: written in its record from now on
      const older = olderAttachments(this.dir, a.id);
      const kept = rewriteMailCache(path.join(this.dir, 'mail', a.id + '.jsonl'), (r) => {
        if (!doneUids.has(r.uid)) return r;
        return op === 'trash' ? null : { ...withOlderAtt(r, older), labels: (r.labels || []).filter((l) => l !== inbox), archived: true };
      });
      for (const [iid, it] of this.vault.items) if (it.source === id && it.kind === 'mail' && doneUids.has(it.mail.uid)) { this.vault.items.delete(iid); changed.push(iid); }
      if (op === 'archive') for (const r of kept) if (doneUids.has(r.uid)) { const it = mailItem(r, a); this.vault.items.set(it.id, it); }
      this.vault._ver = (this.vault._ver || 0) + 1;
      this.onItems(changed);
      this.onChange();
    }
    return { done: doneUids.size };
  }

  // what the mailbox says of some mails now: the cache and the brain follow. labels: Map uid -> { labels, archived }
  relabel(id, labels) {
    if (!labels.size) return;
    const a = this._acct(id);
    const older = olderAttachments(this.dir, a.id);
    const changed = patchMailCache(path.join(this.dir, 'mail', a.id + '.jsonl'), labels, (r) => {
      const { archived: _, ...rec } = withOlderAtt(r, older);
      const now = labels.get(r.uid);
      return { ...rec, labels: now.labels, ...(now.archived ? { archived: true } : {}) };
    }).map((r) => { const it = mailItem(r, a); this.vault.items.set(it.id, it); return it.id; });
    this.vault._ver = (this.vault._ver || 0) + 1;
    this.onItems(changed);
    this.onChange();
  }

  // kind: create | update | delete, in a calendar Cortex may write (Outlook, iCloud, Google); the agenda is synced again after.
  // One time of a series: ref (Outlook: the occurrence's id) or recurrenceId (iCloud); Google's uid already names the time.
  // expect (update): the print eventPeek gave: nothing is written if the event changed since.
  async eventWrite(id, kind, { ev, uid, ref = null, recurrenceId = null, changes, calendarId = null, expect = null } = {}) {
    if (id === ownCalendar.ID) { const r = ownCalendar.write(this.dir, kind, { ev, uid, changes, expect }); this._showOwn(); return { ok: true, ...(kind === 'create' ? r : {}) }; }
    const a = this._acct(id);
    const { calendar: C, microsoft: MS, secrets: S } = this.deps;
    let created = null; // the uid of a new event when it is known (iCloud, Google): what undoes it
    let createdRef = null;
    if (a.type === 'outlook') {
      if (!a.write) throw new Error(RECONNECT);
      const token = await this._msToken(a);
      if (kind === 'create') { const r = await MS.createOutlookEvent({ token, ev }); if (r && r.id) createdRef = r.id; } // Outlook: its id undoes it
      else if (kind === 'update') await MS.updateOutlookEvent({ token, uid, ref, changes });
      else await MS.deleteOutlookEvent({ token, uid, ref });
    } else if (a.type === 'caldav') {
      const who = { server: a.server, user: a.user, password: await S.unprotect(a.secret) };
      if (kind === 'create') {
        const newUid = crypto.randomBytes(12).toString('hex') + '@cortex';
        await C.calDavCreate({ ...who, calendar: ev.calendar, uid: newUid, ics: require('./actions').icsFor(ev, newUid) });
        created = newUid;
      } else if (kind === 'update') await C.calDavUpdate({ ...who, uid, recurrenceId, changes, ...(expect ? { expect } : {}) });
      else await C.calDavDelete({ ...who, uid, recurrenceId });
    } else if (a.type === 'gcal') {
      const { google: G } = this.deps;
      const token = await this._googleToken(a);
      if (kind === 'create') {
        // the calendar chosen on the home page (its id: two may share a name), else the one named on the card
        // when it is one of the user's own, else their main calendar
        const mine = (a.calendars || []).filter((c) => c.write);
        const want = String(ev.calendar || '').trim().toLowerCase();
        const cal = (calendarId && mine.find((c) => c.id === calendarId)) || mine.find((c) => c.name === ev.calendar) || mine.find((c) => c.name.toLowerCase() === want) || mine.find((c) => c.primary) || mine[0];
        const r = await G.createEvent({ token, calendarId: cal ? cal.id : 'primary', ev }).catch((e) => this._googleEnded(a, e));
        if (r && r.id) created = `${r.id}@${cal ? cal.id : 'primary'}`; // as the sync names it (google.js: calUid)
      } else if (kind === 'update') await G.updateEvent({ token, uid, changes, ...(expect ? { expect } : {}) }).catch((e) => this._googleEnded(a, e));
      else await G.deleteEvent({ token, uid }).catch((e) => this._googleEnded(a, e));
    } else throw new Error('Cet agenda est en lecture seule (lien iCal) : modifie-le dans ton agenda.');
    this._resync(id);
    return { ok: true, ...(created ? { uid: created } : {}), ...(createdRef ? { ref: createdRef } : {}) };
  }

  // the service of an agenda's events, asked now: { peek(which), restore(which, { print, before }) }
  async _eventDoor(id) {
    if (id === ownCalendar.ID) return { peek: async (w) => ownCalendar.peek(this.dir, w.uid), restore: async (w) => ownCalendar.restore(this.dir, w.uid, w) };
    const a = this._acct(id);
    const { calendar: C, microsoft: MS, google: G, secrets: S } = this.deps;
    if (a.type === 'outlook') { const token = await this._msToken(a); return { peek: (w) => MS.peekOutlookEvent({ token, ...w }), restore: (w) => MS.restoreOutlookEvent({ token, ...w }) }; }
    if (a.type === 'gcal') { const token = await this._googleToken(a); return { peek: (w) => G.peekEvent({ token, ...w }).catch((e) => this._googleEnded(a, e)), restore: (w) => G.restoreEvent({ token, ...w }).catch((e) => this._googleEnded(a, e)) }; }
    if (a.type !== 'caldav') throw new Error('Cet agenda est en lecture seule (lien iCal) : modifie-le dans ton agenda.');
    const who = { server: a.server, user: a.user, password: await S.unprotect(a.secret) };
    return { peek: (w) => C.calDavPeek({ ...who, ...w }), restore: (w) => C.calDavRestore({ ...who, ...w }) };
  }
  /** One event as its service has it now: { title, start, end, allDay, place, guests, recurring, print, raw }. */
  async eventPeek(id, { uid, ref = null }) { return (await this._eventDoor(id)).peek({ uid, ref }); }
  /** « Annuler »: the event as it was (before: raw of eventPeek), or gone (before: null: Cortex had just created it), only while its print is still `print`; else an error, code « changed », and nothing is written. */
  async eventRestore(id, { uid, ref = null }, { print, before }) {
    await (await this._eventDoor(id)).restore({ uid, ref, print, before });
    if (id === ownCalendar.ID) this._showOwn(); else this._resync(id);
  }
  // Cortex's own agenda has changed: its events are read again
  _showOwn() {
    const changed = [];
    for (const [iid, it] of this.vault.items) if (it.source === ownCalendar.ID) { this.vault.items.delete(iid); changed.push(iid); }
    for (const ev of ownCalendar.events(this.dir)) { const it = eventItem(ev, ownCalendar.ACCOUNT); this.vault.items.set(it.id, it); changed.push(it.id); }
    this.vault._ver = (this.vault._ver || 0) + 1;
    this.onItems(changed);
    this.onChange();
  }

  // a mail Cortex moved in Outlook has a new id: at the newest edge, the next sync would take it for a new mail
  _sameMail(id, uid, at) {
    const state = this.mailState(id);
    if (state.newest !== at) return;
    fs.writeFileSync(path.join(this.dir, 'mail', id + '.state.json'), JSON.stringify({ ...state, recent: [...(state.recent || []), uid] }));
  }

  // after a write the agenda is read again; a sync already under way may have read it before the write: one more follows it
  _resync(id) {
    if (this.running.has(id)) { (this._again ||= new Set()).add(id); return; }
    this.sync(id).catch(() => {});
  }

  async sync(id) {
    if (this.running.has(id)) return;
    const a = this._all().find((x) => x.id === id);
    if (!a) return;
    if (this.deps.secrets.locked?.()) return { skipped: 'locked' }; // mode serveur, avant la connexion : on attend
    this.running.set(id, { done: 0, total: 0 });
    this.onChange();
    loopHeld();
    const { mail: M, calendar: C, secrets: S } = this.deps;
    const extra = {};
    try {
      const secret = await S.unprotect(a.secret);
      const putMail = (records) => {
        const ids = [];
        for (const r of records) { const it = mailItem(r, a); this.vault.items.set(it.id, it); ids.push(it.id); }
        this.vault._ver = (this.vault._ver || 0) + 1;
        this.onItems(ids);
      };
      let put = null; // how many events the agenda has (an iCal link shown through Google keeps its count)
      const putEvents = (events) => {
        fs.mkdirSync(path.join(this.dir, 'calendar'), { recursive: true });
        fs.writeFileSync(path.join(this.dir, 'calendar', a.id + '.json'), JSON.stringify({ synced: Date.now(), events }));
        put = events.length;
        const changed = [];
        for (const [iid, it] of this.vault.items) if (it.source === id && it.kind === 'event') { this.vault.items.delete(iid); changed.push(iid); }
        const shown = eventShown(this._all().map((x) => (x.id === id && extra.googleCalendar !== undefined ? { ...x, googleCalendar: extra.googleCalendar } : x)));
        for (const ev of events) if (shown(a, ev)) { const it = eventItem(ev, a); this.vault.items.set(it.id, it); changed.push(it.id); }
        this.vault._ver = (this.vault._ver || 0) + 1;
        this.onItems(changed);
      };
      let lastTick = 0;
      const progress = (p) => {
        this.running.set(id, { done: p.done, total: p.total });
        if (Date.now() - lastTick > 1000 || p.done === p.total) { lastTick = Date.now(); this.onChange(); }
      };
      if (a.type === 'outlook') {
        const { microsoft: MS } = this.deps;
        const token = await this._msToken(a);
        putEvents(await MS.outlookEvents({ token, range: calendar.windowRange() }));
        await MS.syncOutlookMail({ dir: this.dir, acct: a, token, onBatch: putMail, onProgress: progress });
        if (this.rules && a.write) await this.rules.apply(id, outlookDoor(token, { known: (uid, at) => this._sameMail(id, uid, at) }));
      } else if (a.type === 'outlookpc') {
        await this.deps.pcmail.syncPcMail({ dir: this.dir, acct: a, onBatch: putMail, onProgress: progress });
      } else if (a.type === 'gmail') {
        await M.syncMail({ dir: this.dir, acct: a, password: isGoogle(a) ? await this._mailPass(a) : secret, onBatch: putMail, onProgress: progress, after: this.rules ? (client) => this.rules.apply(id, gmailDoor(client)) : null });
      } else if (a.type === 'google') {
        // names, owners, dates and links of the files: no content is read here
        const { files, truncated } = await this.deps.google.syncDrive({ token: await this._googleToken(a), mine: Boolean(a.mine), onProgress: progress });
        fs.mkdirSync(path.join(this.dir, 'drive'), { recursive: true });
        fs.writeFileSync(path.join(this.dir, 'drive', a.id + '.json'), JSON.stringify({ synced: Date.now(), files }));
        const changed = [];
        for (const [iid, it] of this.vault.items) if (it.source === id && it.kind === 'drive') { this.vault.items.delete(iid); changed.push(iid); }
        for (const f of files) { const it = driveItem(f, a); this.vault.items.set(it.id, it); changed.push(it.id); }
        this.vault._ver = (this.vault._ver || 0) + 1;
        this.onItems(changed);
        extra.truncated = truncated || undefined;
      } else if (a.type === 'gcal') {
        const got = await this.deps.google.syncCalendar({ token: await this._googleToken(a), range: calendar.windowRange() });
        putEvents(got.events);
        extra.calendars = got.calendars;
      } else {
        if (a.type === 'ics') extra.googleCalendar = googleIcsCalendar(secret) || null; // links added before Cortex knew
        // the school holidays of a zone: today's official link, the pupils' days only (not the teachers' prérentrée)
        if (a.type === 'ics' && a.zone && zoneLink(a.zone)) putEvents(school.pupilsOnly(await C.syncIcs({ url: zoneLink(a.zone), label: a.label })));
        else if (a.type === 'ics') putEvents(await C.syncIcs({ url: secret, label: a.label }));
        else {
          const got = await C.syncCalDav({ server: a.server, user: a.user, password: secret });
          putEvents(got.events);
          // its calendars, for the choice of where the appointments of the mails go (Réglages → Mails et agendas)
          if (Array.isArray(got.list) && got.list.length) extra.calendars = got.list.map((c) => ({ id: c.id, name: c.name, write: true }));
        }
      }
      const mine = [...this.vault.items.values()].filter((it) => it.source === id);
      const events = put ?? mine.filter((it) => it.kind === 'event').length;
      this._update(id, { lastSync: Date.now(), error: null, errorCode: undefined, count: mine.filter((it) => it.kind !== 'event').length + events, mails: mine.filter((it) => it.kind === 'mail').length, events, files: mine.filter((it) => it.kind === 'drive').length, relogin: undefined, ...extra });
      if (a.type === 'gcal' || a.type === 'ics') this._showOnce();
    } catch (e) {
      // an access that ended stays ended through a network failure: only a new sign-in (which clears it) or a good sync repairs it
      // a box connected on Google's page whose token Gmail refuses: a right left unticked, only a new sign-in repairs it
      const ended = e.code === this.deps.google.RELOGIN || (isGoogle(a) && e.code === 'auth') || Boolean(this._all().find((x) => x.id === id)?.relogin);
      // the network's own reason, kept with the error (the sentence shown depends on it) and in the log: codes only
      const cause = causeOf(e);
      if (cause) console.error(`synchro ${a.type} ${a.id} : réseau, ${cause} ; boucle retenue ${loopHeld()} ms au plus`);
      this._update(id, { error: cause && !e.message.includes(cause) ? `${e.message} (${cause})` : e.message, errorCode: typeof e.code === 'string' ? e.code : undefined, lastTry: Date.now(), relogin: (signedIn(a) && ended) || undefined });
      // a connection that no longer reads: the iCal link of the same calendar shows again (and the other way round)
      if (a.type === 'gcal' || a.type === 'ics') this._showOnce();
    } finally {
      // what the user tidied during the sync (lib/tidy-later.js), before anything else may read this mailbox
      for (let it; (it = this.later?.next(id));) await this.later.run(it);
      this.running.delete(id);
      this.onChange();
      if (this._again?.delete(id)) this.sync(id).catch(() => {});
    }
  }

  // the addresses a PC copies from its Outlook (lib/pcmail.js): an account each, made on its own; one the user
  // removed is not made again (pcmail-ignored.json)
  _discoverPc() {
    const ignoredFile = path.join(this.dir, 'pcmail-ignored.json');
    let ignored = [];
    try { ignored = JSON.parse(fs.readFileSync(ignoredFile, 'utf8')); } catch { /* none */ }
    const have = new Set(this._all().filter((a) => a.type === 'outlookpc').map((a) => String(a.user).toLowerCase()));
    const made = [];
    for (const user of this.deps.pcmail.addresses()) {
      if (have.has(user) || ignored.includes(user)) continue;
      const domain = user.split('@')[1].split('.');
      const sld = domain.length > 1 ? domain[domain.length - 2] : domain[0];
      const label = sld.length <= 4 ? sld.toUpperCase() : sld[0].toUpperCase() + sld.slice(1);
      made.push({ id: crypto.randomBytes(5).toString('hex'), type: 'outlookpc', user, label: `${label} (Outlook du PC)`.slice(0, 40), updatedAt: Date.now() });
    }
    if (made.length) { this._save([...this._all(), ...made]); this.onChange(); this.push().catch(() => {}); }
    return made;
  }

  async syncAll() {
    try { this._discoverPc(); } catch (e) { console.error('outlook du PC:', e.message); }
    for (const a of this._all()) await this.sync(a.id); // one at a time: gentle on the PC and the servers
    try { this.onSynced?.(); } catch (e) { console.error('after sync:', e.message); } // e.g. the deduction from mails
  }

  start() {
    if (this.timer) return;
    const cycle = async () => { await this.pullIfChanged(); await this.syncAll(); };
    setTimeout(() => cycle().catch(() => {}), 20000).unref?.(); // after the start-up work
    this.timer = setInterval(() => cycle().catch(() => {}), EVERY_MS);
    this.timer.unref?.();
    // accounts added or removed on another PC show up within a minute
    this.shareTimer = setInterval(() => this.pullIfChanged(), 60000);
    this.shareTimer.unref?.();
    // the mails a PC copies from its Outlook: read every 2 minutes (only files on this disk), and what comes
    // in goes through the deduction from mails at once, like a Gmail box seen as it arrives
    this.pcTimer = setInterval(() => this.syncPc().catch(() => {}), PC_EVERY_MS);
    this.pcTimer.unref?.();
  }

  async syncPc() {
    try { this._discoverPc(); } catch (e) { console.error('outlook du PC:', e.message); return; }
    let changed = false;
    for (const a of this._all().filter((x) => x.type === 'outlookpc')) {
      const before = this._all().find((x) => x.id === a.id)?.mails || 0;
      await this.sync(a.id);
      if ((this._all().find((x) => x.id === a.id)?.mails || 0) !== before) changed = true;
    }
    if (changed) try { this.onSynced?.(); } catch (e) { console.error('after sync:', e.message); }
  }

  // the mails seen as they arrive (lib/mail-watch.js), on the PC that reads them (server.js: « Apprendre de mes
  // mails » on): one IMAP IDLE connection per Gmail box; a new mail syncs that box, then onNew(id). Called again
  // when the accounts change: a box added is watched, a box removed is let go. Idempotent.
  watchMail(onNew) {
    this.watchers ||= new Map();
    const gmail = this._all().filter((a) => a.type === 'gmail' && a.secret);
    for (const [id, ctrl] of this.watchers) if (!gmail.some((a) => a.id === id)) { ctrl.abort(); this.watchers.delete(id); }
    for (const a of gmail) {
      if (this.watchers.has(a.id)) continue;
      const ctrl = new AbortController();
      this.watchers.set(a.id, ctrl);
      (async () => {
        const password = () => this._mailPass(a); // asked at each connection: a Google token lasts one hour
        let box = 'INBOX';
        try { box = JSON.parse(fs.readFileSync(path.join(this.dir, 'mail', a.id + '.state.json'), 'utf8')).box || box; } catch { /* not synced yet */ }
        await require('./mail-watch').watchMailbox({ acct: a, password, box, signal: ctrl.signal,
          // a sync of this box already under way may have read it before the mail: wait for it, then one more
          onNew: async () => { while (this.running.has(a.id)) await new Promise((r) => setTimeout(r, 1000)); await this.sync(a.id); await onNew(a.id); } });
      })().catch((e) => console.error('mail watch:', e.message)).finally(() => { if (this.watchers.get(a.id) === ctrl) this.watchers.delete(a.id); });
    }
  }

  stopWatch() {
    for (const ctrl of (this.watchers || new Map()).values()) ctrl.abort();
    this.watchers?.clear();
  }
}

module.exports = { Accounts, TYPES };
