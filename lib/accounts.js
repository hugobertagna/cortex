// Connected accounts (mail and calendars): add, test, sync in the background, remove.
// Config in <data>/accounts.json (secrets DPAPI-encrypted, lib/secrets.js), caches next to it
// (lib/items.js). Synced items go straight into vault.items, so search and the assistant see
// new mails while a big mailbox is still downloading.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataDir, readAccounts, mailItem, eventItem, hasMail } = require('./items');
const secrets = require('./secrets');
const mail = require('./mail');
const calendar = require('./calendar');
const microsoft = require('./microsoft');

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
    this.deps = { mail, calendar, secrets, microsoft, ...deps }; // injectable for tests
    this.running = new Map(); // id -> { done, total }
    this.flows = new Map(); // Microsoft sign-ins in progress: flowId -> { status, userCode, url, ... }
    this.timer = null;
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
      syncing: this.running.get(a.id) || null,
    }));
  }

  async add({ type, label, user, password, url, server }) {
    if (!TYPES[type]) throw new Error('Type de compte inconnu');
    const acct = { id: crypto.randomBytes(5).toString('hex'), type, label: String(label || TYPES[type].label).trim().slice(0, 40) || TYPES[type].label };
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
        const acct = { id: crypto.randomBytes(5).toString('hex'), type: 'outlook', label: String(label || 'Outlook').trim().slice(0, 40) || 'Outlook', user, clientId: cid };
        acct.secret = await S.protect(JSON.stringify({ refresh: tok.refresh_token }));
        this._save([...this._all(), acct]);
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

  remove(id) {
    const list = this._all();
    const a = list.find((x) => x.id === id);
    if (!a) return false;
    this._save(list.filter((x) => x.id !== id));
    for (const f of [`mail/${id}.jsonl`, `mail/${id}.state.json`, `calendar/${id}.json`]) { try { fs.unlinkSync(path.join(this.dir, f)); } catch { /* none */ } }
    const gone = [];
    for (const [iid, it] of this.vault.items) if (it.source === id) { this.vault.items.delete(iid); gone.push(iid); }
    this.vault._ver = (this.vault._ver || 0) + 1;
    this.onItems(gone);
    this.onChange();
    return true;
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
        const tok = await MS.refresh(a.clientId, JSON.parse(secret).refresh);
        // Microsoft hands out a new refresh token at every use: keep the newest one
        if (tok.refresh_token) this._update(id, { secret: await S.protect(JSON.stringify({ refresh: tok.refresh_token })) });
        putEvents(await MS.outlookEvents({ token: tok.access_token, range: calendar.windowRange() }));
        await MS.syncOutlookMail({ dir: this.dir, acct: a, token: tok.access_token, onBatch: putMail, onProgress: progress });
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
  }

  start() {
    if (this.timer) return;
    setTimeout(() => this.syncAll().catch(() => {}), 20000); // after the start-up work
    this.timer = setInterval(() => this.syncAll().catch(() => {}), EVERY_MS);
    this.timer.unref?.();
  }
}

module.exports = { Accounts, TYPES };
