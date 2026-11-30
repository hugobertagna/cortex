// Connected accounts (mail and calendars): add, test, sync in the background, remove.
// Config in <data>/accounts.json (secrets DPAPI-encrypted, lib/secrets.js), caches next to it
// (lib/items.js). Synced items go straight into vault.items, so search and the assistant see
// new mails while a big mailbox is still downloading.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataDir, readAccounts, mailItem, eventItem } = require('./items');
const secrets = require('./secrets');
const mail = require('./mail');
const calendar = require('./calendar');

const EVERY_MS = 15 * 60 * 1000;
const TYPES = {
  gmail: { label: 'Gmail', kind: 'mail' },
  ics: { label: 'Agenda (lien iCal)', kind: 'calendar' },
  caldav: { label: 'iCloud Calendrier', kind: 'calendar' },
};

class Accounts {
  constructor(vault, { onChange = () => {}, onItems = () => {}, deps = {} } = {}) {
    this.vault = vault;
    this.dir = dataDir(vault.root);
    this.onChange = onChange; // status changed (UI)
    this.onItems = onItems; // ids added / removed (search by meaning)
    this.deps = { mail, calendar, secrets, ...deps }; // injectable for tests
    this.running = new Map(); // id -> { done, total }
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
      lastSync: a.lastSync || null, error: a.error || null, count: a.count || 0,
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
      if (a.type === 'gmail') {
        let last = 0;
        await M.syncMail({
          dir: this.dir, acct: a, password: secret,
          onBatch: (records) => {
            const ids = [];
            for (const r of records) { const it = mailItem(r, a); this.vault.items.set(it.id, it); ids.push(it.id); }
            this.vault._ver = (this.vault._ver || 0) + 1;
            this.onItems(ids);
          },
          onProgress: (p) => {
            this.running.set(id, { done: p.done, total: p.total });
            if (Date.now() - last > 1000 || p.done === p.total) { last = Date.now(); this.onChange(); }
          },
        });
      } else {
        const events = a.type === 'ics' ? await C.syncIcs({ url: secret, label: a.label }) : (await C.syncCalDav({ server: a.server, user: a.user, password: secret })).events;
        fs.mkdirSync(path.join(this.dir, 'calendar'), { recursive: true });
        fs.writeFileSync(path.join(this.dir, 'calendar', a.id + '.json'), JSON.stringify({ synced: Date.now(), events }));
        const changed = [];
        for (const [iid, it] of this.vault.items) if (it.source === id) { this.vault.items.delete(iid); changed.push(iid); }
        for (const ev of events) { const it = eventItem(ev, a); this.vault.items.set(it.id, it); changed.push(it.id); }
        this.vault._ver = (this.vault._ver || 0) + 1;
        this.onItems(changed);
      }
      const count = [...this.vault.items.values()].filter((it) => it.source === id).length;
      this._update(id, { lastSync: Date.now(), error: null, count });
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
