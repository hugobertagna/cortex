// Connected accounts (mail and calendars): add, test, sync in the background, remove.
// Config in <data>/accounts.json (secrets DPAPI-encrypted, lib/secrets.js), caches next to it
// (lib/items.js). Synced items go straight into vault.items, so search and the assistant see
// new mails while a big mailbox is still downloading.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataDir, readAccounts, mailItem, eventItem, hasMail, rewriteMailCache } = require('./items');
const secrets = require('./secrets');
const mail = require('./mail');
const calendar = require('./calendar');
const microsoft = require('./microsoft');
const outbox = require('./outbox');
const share = require('./share');

const SHARED_FIELDS = ['id', 'type', 'label', 'user', 'server', 'clientId', 'write'];
const RECONNECT = "Reconnecte ton compte Outlook (fenêtre Comptes → Outlook) pour autoriser l'envoi des mails et la modification de l'agenda.";

const EVERY_MS = 15 * 60 * 1000;
const TYPES = {
  gmail: { label: 'Gmail', kind: 'mail' },
  ics: { label: 'Agenda (lien iCal)', kind: 'calendar' },
  caldav: { label: 'iCloud Calendrier', kind: 'calendar' },
  outlook: { label: 'Outlook / Hotmail', kind: 'both' },
};

class Accounts {
  constructor(vault, { onChange = () => {}, onItems = () => {}, deps = {} } = {}) {
    this.vault = vault;
    this.dir = dataDir(vault.root);
    this.onChange = onChange; // status changed (UI)
    this.onItems = onItems; // ids added / removed (search by meaning)
    this.deps = { mail, calendar, secrets, microsoft, outbox, ...deps }; // injectable for tests
    this.running = new Map(); // id -> { done, total }
    this.flows = new Map(); // Microsoft sign-ins in progress: flowId -> { status, userCode, url, ... }
    this.timer = null;
    this.key = undefined; // key of the shared accounts file (undefined: not loaded yet, null: none)
  }

  // ---------- accounts shared between the user's PCs (lib/share.js) ----------
  async _key() {
    if (this.key !== undefined) return this.key;
    let key = null;
    try { key = Buffer.from(await this.deps.secrets.unprotect(fs.readFileSync(path.join(this.dir, 'share-key'), 'utf8').trim()), 'hex'); } catch { /* not unlocked here */ }
    this.key = key && share.check(this.vault.root, key) ? key : null;
    return this.key;
  }
  async _saveKey(key) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(path.join(this.dir, 'share-key'), await this.deps.secrets.protect(key.toString('hex')));
    this.key = key;
  }
  async shareStatus() {
    const enabled = Boolean(share.read(this.vault.root));
    return { enabled, unlocked: enabled && Boolean(await this._key()) };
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
    await this._saveKey(share.unlock(this.vault.root, passphrase));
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
    for (const [from, to] of [[`mail/${a.id}.jsonl`, `mail/${id}.jsonl`], [`mail/${a.id}.state.json`, `mail/${id}.state.json`], [`calendar/${a.id}.json`, `calendar/${id}.json`]]) {
      try { fs.renameSync(path.join(this.dir, from), path.join(this.dir, to)); } catch { /* not synced yet */ }
    }
    a.id = id;
    this.vault._itemsSig = null; // mails / events reload under the shared id
  }
  // another PC changed the shared file (OneDrive brought the new version)
  async pullIfChanged() {
    if (share.mtime(this.vault.root) !== this._sharedAt) await this.pull().catch((e) => console.error('accounts share:', e.message));
  }

  _all() { return readAccounts(this.dir); }
  _save(list) {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = path.join(this.dir, 'accounts.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify(list, null, 1));
    fs.renameSync(tmp, path.join(this.dir, 'accounts.json'));
  }
  _update(id, patch) {
    const list = this._all();
    const a = list.find((x) => x.id === id);
    if (a) { Object.assign(a, patch); this._save(list); }
    return a;
  }

  // what the page gets: never a secret
  list() {
    return this._all().map((a) => ({
      id: a.id, type: a.type, typeLabel: TYPES[a.type]?.label || a.type, label: a.label, user: a.user || null,
      lastSync: a.lastSync || null, error: a.error || null, count: a.count || 0, mails: a.mails ?? null, events: a.events ?? null, hasMail: hasMail(a),
      write: a.type === 'outlook' ? Boolean(a.write) : a.type === 'gmail' || a.type === 'caldav', // may Cortex send or change things there?
      syncing: this.running.get(a.id) || null,
    }));
  }

  async add({ type, label, user, password, url, server }) {
    if (!TYPES[type]) throw new Error('Type de compte inconnu');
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
      const u = String(url || '').trim();
      await C.syncIcs({ url: u, label: acct.label }); // fails early on a wrong link
      acct.secret = await S.protect(u); // a private calendar link is a secret too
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
        Object.assign(acct, { clientId: cid, write: true, error: null, updatedAt: Date.now(), secret: await S.protect(JSON.stringify({ refresh: tok.refresh_token })) });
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

  // fromShare: it was removed on another PC (no need to tell the others again)
  remove(id, { fromShare = false } = {}) {
    const list = this._all();
    const a = list.find((x) => x.id === id);
    if (!a) return false;
    this._save(list.filter((x) => x.id !== id));
    if (!fromShare) this.push({ removed: [id] }).catch(() => {});
    for (const f of [`mail/${id}.jsonl`, `mail/${id}.state.json`, `calendar/${id}.json`]) { try { fs.unlinkSync(path.join(this.dir, f)); } catch { /* none */ } }
    const gone = [];
    for (const [iid, it] of this.vault.items) if (it.source === id) { this.vault.items.delete(iid); gone.push(iid); }
    this.vault._ver = (this.vault._ver || 0) + 1;
    this.onItems(gone);
    this.onChange();
    return true;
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
    const { outbox: O, microsoft: MS, secrets: S } = this.deps;
    if (a.type === 'gmail') {
      const password = await S.unprotect(a.secret);
      if (send) { await O.sendSmtp({ acct: a, password, msg }); return { sent: true }; }
      return O.appendDraft({ acct: a, password, mime: await O.buildMime({ from: a.user, ...msg }) });
    }
    if (a.type !== 'outlook') throw new Error("Ce compte ne permet pas d'écrire de mail.");
    if (!a.write) throw new Error(RECONNECT);
    const r = await MS.writeOutlookMail({ token: await this._msToken(a), msg, send });
    return send ? { sent: true } : r;
  }

  // op: read | archive | trash, on mails of this account (vault items). The cache follows what was done.
  async tidy(id, op, items) {
    const a = this._acct(id);
    const { outbox: O, microsoft: MS, secrets: S } = this.deps;
    if (this.running.has(id)) throw new Error('Ce compte est en cours de synchronisation : redemande dans un instant.');
    let doneUids;
    if (a.type === 'gmail') {
      let state = {};
      try { state = JSON.parse(fs.readFileSync(path.join(this.dir, 'mail', a.id + '.state.json'), 'utf8')); } catch { /* never synced */ }
      if (!state.box) throw new Error("Cette boîte n'a pas encore été synchronisée.");
      const uids = items.map((it) => it.mail.uid);
      await O.tidyImap({ acct: a, password: await S.unprotect(a.secret), op, uids, box: state.box, uidValidity: state.uidValidity });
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
      const kept = rewriteMailCache(path.join(this.dir, 'mail', a.id + '.jsonl'), (r) => {
        if (!doneUids.has(r.uid)) return r;
        return op === 'trash' ? null : { ...r, labels: (r.labels || []).filter((l) => l !== inbox) };
      });
      for (const [iid, it] of this.vault.items) if (it.source === id && it.kind === 'mail' && doneUids.has(it.mail.uid)) { this.vault.items.delete(iid); changed.push(iid); }
      if (op === 'archive') for (const r of kept) if (doneUids.has(r.uid)) { const it = mailItem(r, a); this.vault.items.set(it.id, it); }
      this.vault._ver = (this.vault._ver || 0) + 1;
      this.onItems(changed);
      this.onChange();
    }
    return { done: doneUids.size };
  }

  // kind: create | update | delete, in a calendar Cortex may write (Outlook, iCloud); the agenda is synced again after
  async eventWrite(id, kind, { ev, uid, changes } = {}) {
    const a = this._acct(id);
    const { calendar: C, microsoft: MS, secrets: S } = this.deps;
    if (a.type === 'outlook') {
      if (!a.write) throw new Error(RECONNECT);
      const token = await this._msToken(a);
      if (kind === 'create') await MS.createOutlookEvent({ token, ev });
      else if (kind === 'update') await MS.updateOutlookEvent({ token, uid, changes });
      else await MS.deleteOutlookEvent({ token, uid });
    } else if (a.type === 'caldav') {
      const who = { server: a.server, user: a.user, password: await S.unprotect(a.secret) };
      if (kind === 'create') {
        const newUid = crypto.randomBytes(12).toString('hex') + '@cortex';
        await C.calDavCreate({ ...who, calendar: ev.calendar, uid: newUid, ics: require('./actions').icsFor(ev, newUid) });
      } else if (kind === 'update') await C.calDavUpdate({ ...who, uid, changes });
      else await C.calDavDelete({ ...who, uid });
    } else throw new Error('Cet agenda est en lecture seule (lien iCal) : modifie-le dans ton agenda.');
    this.sync(id).catch(() => {});
    return { ok: true };
  }

  async sync(id) {
    if (this.running.has(id)) return;
    const a = this._all().find((x) => x.id === id);
    if (!a) return;
    this.running.set(id, { done: 0, total: 0 });
    this.onChange();
    const { mail: M, calendar: C, secrets: S } = this.deps;
    try {
      const secret = await S.unprotect(a.secret);
      const putMail = (records) => {
        const ids = [];
        for (const r of records) { const it = mailItem(r, a); this.vault.items.set(it.id, it); ids.push(it.id); }
        this.vault._ver = (this.vault._ver || 0) + 1;
        this.onItems(ids);
      };
      const putEvents = (events) => {
        fs.mkdirSync(path.join(this.dir, 'calendar'), { recursive: true });
        fs.writeFileSync(path.join(this.dir, 'calendar', a.id + '.json'), JSON.stringify({ synced: Date.now(), events }));
        const changed = [];
        for (const [iid, it] of this.vault.items) if (it.source === id && it.kind === 'event') { this.vault.items.delete(iid); changed.push(iid); }
        for (const ev of events) { const it = eventItem(ev, a); this.vault.items.set(it.id, it); changed.push(it.id); }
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
      } else if (a.type === 'gmail') {
        await M.syncMail({ dir: this.dir, acct: a, password: secret, onBatch: putMail, onProgress: progress });
      } else {
        putEvents(a.type === 'ics' ? await C.syncIcs({ url: secret, label: a.label }) : (await C.syncCalDav({ server: a.server, user: a.user, password: secret })).events);
      }
      const mine = [...this.vault.items.values()].filter((it) => it.source === id);
      this._update(id, { lastSync: Date.now(), error: null, count: mine.length, mails: mine.filter((it) => it.kind === 'mail').length, events: mine.filter((it) => it.kind === 'event').length });
    } catch (e) {
      this._update(id, { error: e.message, lastTry: Date.now() });
    } finally {
      this.running.delete(id);
      this.onChange();
    }
  }

  async syncAll() {
    for (const a of this._all()) await this.sync(a.id); // one at a time: gentle on the PC and the servers
    try { this.onSynced?.(); } catch (e) { console.error('after sync:', e.message); } // e.g. the deduction from mails
  }

  start() {
    if (this.timer) return;
    const cycle = async () => { await this.pullIfChanged(); await this.syncAll(); };
    setTimeout(() => cycle().catch(() => {}), 20000); // after the start-up work
    this.timer = setInterval(() => cycle().catch(() => {}), EVERY_MS);
    this.timer.unref?.();
    // accounts added or removed on another PC show up within a minute
    this.shareTimer = setInterval(() => this.pullIfChanged(), 60000);
    this.shareTimer.unref?.();
  }
}

module.exports = { Accounts, TYPES };
