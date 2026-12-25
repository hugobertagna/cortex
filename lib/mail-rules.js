// « Range les mails de GitHub à part » : a rule puts the mails of one sender in a folder of the user's own mailbox, those
// already there and those to come, as a filter of Gmail does. A rule is only ever made by the user (lib/routes/mails.js):
// neither a mail nor the assistant alone makes one, and it never sends anything to anyone.
//   - applied by the synchronization of the mailbox itself, at its end, while it is connected (lib/accounts.js sync);
//   - never twice to a mail: put back in the inbox by the user, it stays there (`moved`, `left`);
//   - what was done to each mail is written before it is done, so that « Tout remettre » always gives everything back;
//   - a mailbox that refuses says it and is not asked again until « Réessayer ».
// Kept in the local data, one file per mailbox beside its mails (mail/<id>.rules.json), never in the folder of notes.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { explain } = require('../public/errors.js');
const { writePrivate } = require('./secrets');
const { replaceFile } = require('./replace-file');
const { inInbox, INBOX } = require('./mail-list');
const { OUT, IN } = require('./mail-folders');
const S = require('./mail-senders');

const DAY = 864e5;
const LIMITS = {
  days: 30, many: 20, // that many mails in that time: worth a folder
  join: 5, // fewer when the folder is already there
  pause: DAY, // one card, then nothing for a day
  tries: 3, // passing failures in a row before it is said and left
  truth: DAY / 4, // the labels of the whole mailbox, at most
  rules: 100, domains: 10, name: 40,
};
const fail = (status, message, more = {}) => Object.assign(new Error(message), { status, ...more });
const SYSTEM = /^(inbox|bo[iî]te de r[ée]ception|sent|envoy[ée]s?|messages envoy[ée]s|sent items|[ée]l[ée]ments (envoy|supprim)[ée]s|drafts?|brouillons?|trash|corbeille|bin|deleted items|spam|junk( email)?|courrier ind[ée]sirable|ind[ée]sirables|important|suivis|starred|archives?|all mail|tous les messages|snoozed|en attente|muted|unread|chats?|outbox|bo[iî]te d'envoi|categor.*|cat[ée]gorie.*)$/i;
const OLD = "La boîte a été renumérotée par son service : Cortex ne sait plus quels mails il avait rangés. Ils restent dans leur dossier.";

class MailRules {
  // waiting: async () -> Set of the ids of the mails a card (or the reading of the mails) still needs in the inbox
  constructor({ vault, accounts, waiting = async () => new Set(), log = () => {}, onChange = () => {}, now = Date.now }) {
    Object.assign(this, { vault, accounts, waiting, log, onChange, now });
    accounts.rules = this;
  }

  // ---------- kept on the disk ----------
  _file(box, kind) { return path.join(this.accounts.dir, 'mail', `${box}.${kind}.json`); }
  _json(box, kind) { try { return JSON.parse(fs.readFileSync(this._file(box, kind), 'utf8')) || {}; } catch { return {}; } }
  _write(box, kind, data) {
    fs.mkdirSync(path.join(this.accounts.dir, 'mail'), { recursive: true });
    const f = this._file(box, kind);
    writePrivate(f + '.tmp', JSON.stringify(data));
    replaceFile(f + '.tmp', f);
  }
  _state(box) { return { rules: [], no: {}, ...this._json(box, 'rules') }; }
  // read again at each change: a sync and a click may be writing the same file in turn
  _edit(box, fn) { const s = this._state(box); const r = fn(s); this._write(box, 'rules', s); return r; }
  _rule(box, id) { return this._state(box).rules.find((r) => r.id === id); }
  _set(box, id, fn) { return this._edit(box, (s) => { const r = s.rules.find((x) => x.id === id); if (r) fn(r); return r; }); }

  // ---------- what the brain knows ----------
  /** Why no rule is possible in this mailbox, or null. */
  _closed(box) {
    if (!box) return 'Boîte introuvable : elle a peut-être été retirée.';
    if (box.type === 'gmail') return this.accounts.mailState(box.id).box === 'INBOX' ? 'Gmail ne montre à Cortex que la boîte de réception : dans Gmail, Paramètres, Libellés, coche « Afficher dans IMAP » pour « Tous les messages ».' : null;
    if (box.type === 'outlook') return box.tidy ? null : "Cortex n'a pas le droit de ranger dans cette boîte : reconnecte ce compte dans Réglages, « Mails et agendas ».";
    return 'Cortex ne peut pas ranger dans cette boîte : il ne fait qu\'en lire les mails.';
  }
  _boxes() { return this.accounts.list().filter((a) => a.hasMail); }
  _own() { return new Set(this.accounts.list().map((a) => String(a.user || '').toLowerCase()).filter((u) => u.includes('@'))); }
  // the user's own sites (a school, a job): never a rule
  _home(own) { return new Set([...own].map((u) => S.unitOf(u.split('@')[1])).filter((u) => u && !S.isPersonal(u))); }
  // the addresses the user writes to: read once for as long as the brain does not change
  _written() {
    if (this._w?.ver === this.vault._ver) return this._w;
    const own = this._own();
    const to = new Set(); const sites = new Set(); const mine = new Set();
    for (const it of this.vault.items.values()) {
      if (it.kind !== 'mail' || !it.mail || !S.isSent(it, own)) continue;
      if (it.mail.messageId) mine.add(it.mail.messageId.toLowerCase());
      for (const a of it.mail.addresses) if (!own.has(a) && S.human(a)) { to.add(a); sites.add(S.unitOf(a.split('@')[1])); }
    }
    this._w = { ver: this.vault._ver, to, sites, mine };
    return this._w;
  }
  /** Why this sender has no rule, or null. */
  _never(unit, own) {
    if (!unit) return 'Cortex ne reconnaît pas l\'expéditeur de ce mail.';
    if (S.isPersonal(unit)) return `« ${unit} » est une messagerie : elle sert à beaucoup de gens différents.`;
    if (S.isRelay(unit)) return `« ${unit} » envoie les mails de beaucoup d'entreprises différentes.`;
    if (this._home(own).has(unit)) return `« ${unit} » est le domaine d'une de tes boîtes : ses mails restent dans la boîte de réception.`;
    return null;
  }
  // the mails received from these senders in this mailbox
  _from(box, units, own) {
    const out = [];
    for (const it of this.vault.items.values()) {
      if (it.source !== box || it.kind !== 'mail' || !it.mail) continue;
      const at = it.mail.fromAddress;
      if (units.some((u) => at.endsWith(u)) && units.includes(S.senderOf(it)) && !S.isSent(it, own)) out.push(it);
    }
    return out;
  }
  folders(box) { return this._json(box, 'folders').list || []; }
  /** The folders of a mailbox, as the Mails screen offers them: those with mails, and those of a rule. */
  shown(box) {
    const ruled = new Set(this._state(box).rules.map((r) => r.folder));
    const outlook = this.accounts.list().find((a) => a.id === box)?.type === 'outlook'; // there Cortex only knows its own
    return this.folders(box).filter((f) => ruled.has(f.name) || (!outlook && f.total)).map(({ name, total, unseen }) => ({ name, total, unseen })).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }

  // the folder that is already the sender's: where its mails go today (a filter of the user's), else the one of its name
  _folderOf(unit, mails, names) {
    const by = new Map();
    for (const it of mails) for (const l of it.mail.labels) if (names.has(l)) by.set(l, (by.get(l) || 0) + 1);
    const used = [...by].sort((a, b) => b[1] - a[1])[0];
    if (used && used[1] >= 3) return used[0];
    return [...names].find((n) => S.sameName(n, unit)) || null;
  }

  _called(unit, mails) { return S.nameOf(unit, mails.slice(0, 100).flatMap((it) => [it.mail.from.replace(/<[^>]*>$/, ''), it.mail.subject])); }
  _offer(box, units, folder, { own, exists }) {
    const mails = this._from(box.id, units, own).sort((a, b) => b.mtime - a.mtime);
    const since = this.now() - LIMITS.days * DAY;
    const left = mails.filter((it) => !it.mail.labels.includes(folder));
    // a code or an alert stays in the inbox: never an example of what leaves it. The hundred last mails are plenty for three
    const subjects = [...new Set(left.slice(0, 100).filter((it) => !S.isSecurity(it)).map((it) => it.mail.subject.replace(/^(\s*(re|fwd?|tr)\s*:)+/i, '').trim().slice(0, 120)).filter(Boolean))];
    const rec = { type: box.type };
    return {
      box: box.id, boxLabel: box.label, who: exists ? folder.split('/').pop() : this._called(units[0], mails),
      domains: units, folder, exists: Boolean(exists),
      count: mails.filter((it) => it.mtime >= since).length, here: left.length, inbox: left.filter((it) => inInbox(it, rec, own)).length, examples: subjects.slice(0, 3),
    };
  }

  /** One card at most: the sender that fills an inbox the most, or a sender to join to the folder it already has. */
  card() {
    const boxes = this._boxes().filter((b) => !this._closed(b) && fs.existsSync(this._file(b.id, 'folders')));
    if (!boxes.length) return null;
    const states = new Map(boxes.map((b) => [b.id, this._state(b.id)]));
    if (Math.max(...[...states.values()].map((s) => s.askedAt || 0)) > this.now() - LIMITS.pause) return null;
    const own = this._own();
    const home = this._home(own);
    const written = this._written();
    const since = this.now() - LIMITS.days * DAY;
    const names = new Map(boxes.map((b) => [b.id, new Set(this.folders(b.id).map((f) => f.name))]));
    const seen = new Map(); // « box unit » -> [mails]
    for (const it of this.vault.items.values()) {
      if (it.kind !== 'mail' || it.mtime < since || !states.has(it.source) || S.isSent(it, own)) continue;
      const unit = S.senderOf(it);
      if (!unit || S.isPersonal(unit) || S.isRelay(unit) || home.has(unit) || written.sites.has(unit)) continue;
      const s = states.get(it.source);
      if (s.no[unit] || s.rules.some((r) => r.domains.includes(unit))) continue;
      const k = `${it.source} ${unit}`;
      if (!seen.has(k)) seen.set(k, []);
      seen.get(k).push(it);
    }
    const groups = new Map(); // the senders of one folder together: connect.sncf, sncf-connect.com, mail.sncf
    for (const [k, mails] of seen) {
      const [id, unit] = k.split(' ');
      const folder = this._folderOf(unit, mails, names.get(id));
      const loose = mails.filter((it) => !it.mail.labels.some((l) => names.get(id).has(l))).length;
      if (!loose) continue; // a filter of the user already does it
      const g = folder ? `${id} ${folder}` : k;
      if (!groups.has(g)) groups.set(g, { box: id, folder, units: [], n: 0 });
      const at = groups.get(g);
      at.units.push([unit, loose]);
      at.n += loose;
    }
    const best = [...groups.values()].filter((g) => g.n >= (g.folder ? LIMITS.join : LIMITS.many)).sort((a, b) => b.n - a.n)[0];
    if (!best) return null;
    const units = best.units.sort((a, b) => b[1] - a[1]).slice(0, LIMITS.domains).map(([u]) => u);
    return this._made(boxes.find((b) => b.id === best.box), units, best.folder, own);
  }
  _made(box, units, folder, own) {
    const o = this._offer(box, units, folder || '', { own, exists: folder });
    if (folder) return o;
    const taken = this.folders(box.id).find((f) => f.name.toLowerCase() === o.who.toLowerCase());
    return { ...o, folder: taken?.name || o.who, exists: Boolean(taken) };
  }

  /** « Ranger les mails de cet expéditeur », from an open mail. */
  forMail(it) {
    const box = this._boxes().find((b) => b.id === it.source);
    const no = this._closed(box);
    if (no) throw fail(409, no);
    const own = this._own();
    const unit = S.senderOf(it);
    const never = S.isSent(it, own) ? 'C\'est un mail que tu as écrit.' : this._never(unit, own)
      || (this._written().to.has(it.mail.fromAddress) ? 'Tu écris à cette adresse : ses mails restent dans la boîte de réception.' : null);
    if (never) throw fail(409, never);
    const rule = this._state(box.id).rules.find((r) => r.domains.includes(unit) && r.state !== 'undo');
    if (rule) throw fail(409, rule.state === 'on' ? `Les mails de « ${unit} » sont déjà rangés dans « ${rule.folder} ».` : `Une règle arrêtée range « ${unit} » dans « ${rule.folder} » : reprends-la dans Réglages, « Mails rangés à part ».`, { rule: rule.id });
    return this._made(box, [unit], this._folderOf(unit, this._from(box.id, [unit], own), new Set(this.folders(box.id).map((f) => f.name))), own);
  }

  /** « Range les mails de GitHub à part », in the user's own words (lib/rule-say.js): one offer per mailbox, or why not. */
  named(name) {
    const own = this._own();
    const written = this._written();
    const units = new Map(); // unit -> { how, n, by: mailbox -> its last mail }
    const near = new Map(); // « git » : GitHub ? unit -> its mails
    for (const it of this.vault.items.values()) {
      if (it.kind !== 'mail' || !it.mail) continue;
      const unit = S.senderOf(it);
      if (!unit || S.isSent(it, own)) continue;
      near.get(unit)?.push(it);
      if (units.get(unit) === null) continue;
      if (!units.has(unit)) {
        const how = S.isNamed(name, unit);
        if (!how && S.keyOf(name).length >= 3 && S.keyOf(unit).startsWith(S.keyOf(name)) && !this._never(unit, own)) near.set(unit, [it]);
        units.set(unit, how ? { how, n: 0, by: new Map() } : null);
        if (!how) continue;
      }
      const u = units.get(unit);
      u.n++;
      const last = u.by.get(it.source);
      const rank = (x) => (written.to.has(x.mail.fromAddress) ? 0 : 1); // someone he writes to there does not stop the robots of the same site
      if (!last || rank(it) > rank(last) || (rank(it) === rank(last) && it.mtime > last.mtime)) u.by.set(it.source, it);
    }
    // « github-promo.com » is not GitHub for one mail: a sender that only has the word in its name must write often
    const mine = [...units].filter(([, u]) => u && (u.how === 2 || u.n >= 3)).sort((a, b) => b[1].n - a[1].n).slice(0, LIMITS.domains);
    if (!mine.length) {
      const [unit, its] = [...near].sort((a, b) => b[1].length - a[1].length)[0] || []; // the one that writes the most
      const who = unit && this._called(unit, its);
      throw fail(404, `Je ne trouve aucun expéditeur « ${name} » dans tes mails.${who ? ` Tu veux dire ${who} ? Dis : « range les mails de ${who} à part ».` : ''}`);
    }
    let why = null;
    const by = new Map();
    for (const [unit, u] of mine) for (const [box, it] of u.by) {
      try { this.forMail(it); by.set(box, [...(by.get(box) || []), unit]); } catch (e) { why = why || e; }
    }
    if (!by.size) throw why;
    return [...by].map(([id, list]) => {
      const names = new Set(this.folders(id).map((f) => f.name));
      return this._made(this._boxes().find((b) => b.id === id), list, this._folderOf(list[0], this._from(id, list, own), names), own);
    });
  }

  // ---------- the user's gestures ----------
  _name(box, wanted) {
    const name = String(wanted || '').normalize('NFC').replace(/\s+/g, ' ').trim();
    const there = this.folders(box).find((f) => f.name.toLowerCase() === name.toLowerCase());
    if (there) return there.name;
    if (!name) throw fail(400, 'Donne un nom au dossier.');
    if (name.length > LIMITS.name) throw fail(400, `Nom de dossier trop long : ${LIMITS.name} caractères au plus.`);
    if (SYSTEM.test(name) || /^\[/.test(name)) throw fail(400, `« ${name} » est un dossier de la boîte elle-même : choisis un autre nom.`);
    // eslint-disable-next-line no-control-regex
    if (/[/\\"*%\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(name)) throw fail(400, 'Ce nom contient un caractère interdit (/ \\ " * %).');
    return name;
  }
  create({ box: id, domains, folder }) {
    const box = this._boxes().find((b) => b.id === String(id || ''));
    const no = this._closed(box);
    if (no) throw fail(409, no);
    const units = [...new Set((Array.isArray(domains) ? domains : []).map((d) => String(d).toLowerCase()))];
    if (!units.length || units.length > LIMITS.domains) throw fail(400, 'Demande incomplète : recharge la page, puis réessaie.');
    const own = this._own();
    for (const u of units) {
      const never = u === S.unitOf(u) ? this._never(u, own) : 'Expéditeur illisible : recharge la page, puis réessaie.';
      if (never) throw fail(400, never);
      if (!this._from(box.id, [u], own).length) throw fail(404, `Aucun mail de « ${u} » dans cette boîte.`);
    }
    const name = this._name(box.id, folder);
    const rule = this._edit(box.id, (s) => {
      const same = s.rules.find((r) => r.state !== 'undo' && r.domains.some((d) => units.includes(d)));
      if (same) {
        if (same.state === 'on' && same.folder === name && units.every((u) => same.domains.includes(u))) return { ...same, already: true }; // a second click
        throw fail(409, `Une règle existe déjà pour « ${same.domains.find((d) => units.includes(d))} » : elle est dans Réglages, « Mails rangés à part ».`, { rule: same.id });
      }
      if (s.rules.length >= LIMITS.rules) throw fail(400, 'Trop de règles dans cette boîte.');
      const r = { id: crypto.randomBytes(8).toString('hex'), domains: units, folder: name, at: this.now(), state: 'on', moved: {}, left: {}, doing: {} };
      s.rules.push(r);
      s.askedAt = this.now();
      return r;
    });
    if (!rule.already) this.log({ what: 'mails : règle', domains: units, folder: name });
    return this._go(box.id, rule);
  }
  ignore({ box, domains }) {
    if (!this._boxes().some((b) => b.id === box)) throw fail(404, 'Boîte introuvable : elle a peut-être été retirée.');
    const units = (Array.isArray(domains) ? domains : []).map(String).filter((d) => S.unitOf(d) === d).slice(0, LIMITS.domains);
    if (!units.length) throw fail(400, 'Demande incomplète : recharge la page, puis réessaie.');
    this._edit(box, (s) => { for (const u of units) s.no[u] = this.now(); s.askedAt = this.now(); });
    this.onChange();
  }
  /** op: stop | start (also « Réessayer ») | undo (« Tout remettre dans la boîte de réception ») */
  change(id, op) {
    const box = this._boxes().find((b) => this._rule(b.id, id));
    if (!box) throw fail(404, 'Cette règle n\'existe plus.', { gone: true });
    const rule = this._set(box.id, id, (r) => {
      if (op === 'undo') r.state = 'undo';
      else if (r.state !== 'undo') r.state = op === 'stop' ? 'off' : 'on'; // on its way back: only « Réessayer »
      delete r.error; delete r.stuck; delete r.tries;
      if (op === 'start') delete r.made; // its folder was deleted: made again
    });
    this.log({ what: `mails : règle ${op}`, domains: rule.domains, folder: rule.folder });
    if (op === 'stop') { this.onChange(); return this._view(box, rule); }
    return this._go(box.id, rule);
  }
  // the work itself is a synchronization's: one connection to the mailbox at a time, and one way to do it
  _go(box, rule) {
    this.onChange();
    const nothing = rule.state === 'undo' && !Object.keys(rule.moved).length && !Object.keys(rule.doing).length && !this.accounts.running.has(box);
    if (nothing) this._over(box, rule);
    else this.accounts._resync(box);
    return this._view(this._boxes().find((b) => b.id === box), rule);
  }
  _over(box, rule) {
    this._edit(box, (s) => { s.rules = s.rules.filter((r) => r.id !== rule.id); for (const d of rule.domains) s.no[d] = this.now(); });
    this.onChange();
  }
  /** The cards of the mails have changed (a reading is over): a mail that waited may go. */
  kick() { for (const b of this._boxes()) if (this._state(b.id).rules.some((r) => r.state === 'on' && r.wait && !r.stuck)) this.accounts._resync(b.id); }

  // ---------- for the screens ----------
  _view(box, r) {
    const left = {};
    for (const why of Object.values(r.left)) if (why !== 'gone') left[why] = (left[why] || 0) + 1;
    if (r.wait) left.wait = r.wait;
    return { id: r.id, box: box.id, boxLabel: box.label, folder: r.folder, domains: r.domains, state: r.state, at: r.at, moved: Object.keys(r.moved).length, left, busy: this.accounts.running.has(box.id) || undefined, done: Boolean(r.ran), error: r.error || null, stuck: Boolean(r.stuck) };
  }
  view() { return this._boxes().flatMap((b) => this._state(b.id).rules.map((r) => this._view(b, r))).sort((a, b) => b.at - a.at); }

  // ---------- applied by the synchronization ----------
  /** The mailbox is connected and read. Never throws: a rule that fails says why, the synchronization is a good one. */
  async apply(box, door) {
    try {
      const uidValidity = String(this.accounts.mailState(box).uidValidity || '');
      await this._look(box, door);
      const before = this._state(box).rules;
      if (!before.length) return;
      let touched = false;
      for (const { id } of before) {
        const rule = this._rule(box, id);
        if (!rule || rule.stuck || rule.state === 'off') continue;
        try {
          if (rule.state === 'on') touched = await this._file1(box, id, door, uidValidity) || touched;
          if (this._rule(box, id)?.state === 'undo') { await this._back(box, id, door, uidValidity); touched = true; }
        } catch (e) {
          // undone while it was being filed: the refusal is about the filing, and the way back is the next synchronization's
          if (rule.state === 'on' && this._rule(box, id)?.state === 'undo') { touched = true; continue; }
          const x = explain(e);
          this._set(box, id, (r) => { r.error = x.message; r.tries = (r.tries || 0) + 1; r.stuck = e.stuck || !x.retry || r.tries >= LIMITS.tries || undefined; });
          touched = true;
        }
      }
      if (touched) { this._write(box, 'folders', { ...this._json(box, 'folders'), list: await door.folders() }); this.onChange(); }
    } catch (e) { console.error('mail rules:', e.code || e.message); }
  }
  // the folders and their unread mails; the labels changed in Gmail since the mails were read
  async _look(box, door) {
    const was = this._json(box, 'folders');
    const list = await door.folders();
    const next = { at: this.now(), truthAt: was.truthAt, list };
    if (door.truth && !(was.truthAt > this.now() - LIMITS.truth)) {
      const cached = new Map();
      const mine = [...this.vault.items.values()].filter((it) => it.kind === 'mail' && it.source === box);
      for (const it of mine) for (const l of it.mail.labels) cached.set(l, (cached.get(l) || 0) + 1);
      if (!was.truthAt || list.some((f) => f.total !== null && f.total !== (cached.get(f.name) || 0))) {
        const real = await door.truth();
        const changed = new Map();
        for (const it of mine) {
          const l = real.get(it.mail.uid);
          if (l && [...l].sort().join('\n') !== [...it.mail.labels].sort().join('\n')) changed.set(it.mail.uid, { labels: l, archived: it.mail.archived && !l.includes(INBOX) });
        }
        this.accounts.relabel(box, changed);
        next.truthAt = this.now();
      }
    }
    this._write(box, 'folders', next);
    if (JSON.stringify(was.list) !== JSON.stringify(list)) this.onChange();
  }
  _relabel(box, uids, items, { add = [], remove = [], archived }) {
    const by = new Map(items.map((it) => [it.mail.uid, it]));
    this.accounts.relabel(box, new Map(uids.filter((u) => by.has(u)).map((u) => [u, { labels: [...new Set([...by.get(u).mail.labels.filter((l) => !remove.includes(l)), ...add])], archived }])));
  }
  async _folder(box, id, door) {
    const rule = this._rule(box, id);
    const list = await door.folders();
    const there = list.find((f) => f.name.toLowerCase() === rule.folder.toLowerCase());
    if (!there && rule.made) throw Object.assign(new Error(`Le dossier « ${rule.folder} » n'existe plus dans la boîte : il a été supprimé ou renommé.`), { stuck: true });
    if (!there) await door.make(rule.folder);
    return this._set(box, id, (r) => { r.made = true; if (there) r.folder = there.name; }).folder;
  }
  // -> true when a mail was touched
  async _file1(box, id, door, uidValidity) {
    let rule = this._set(box, id, (r) => { if (r.uidValidity !== uidValidity) Object.assign(r, { uidValidity, moved: {}, left: {}, doing: {} }); });
    const own = this._own();
    const type = { type: this._boxes().find((b) => b.id === box).type };
    const known = (u) => rule.moved[u] || rule.left[u];
    const items = this._from(box, rule.domains, own).filter((it) => !known(it.mail.uid) && (door.archived || rule.doing[it.mail.uid] || inInbox(it, type, own)));
    const done = () => this._set(box, id, (r) => { delete r.error; delete r.tries; r.ran = this.now(); r.wait = waits || undefined; });
    let waits = 0;
    if (!items.length) { if (!rule.ran || rule.wait || rule.error) { done(); this.onChange(); } return false; }
    const hold = await this.waiting();
    const written = this._written();
    const todo = [];
    const stay = {};
    for (const it of items) {
      const uid = it.mail.uid;
      if (rule.doing[uid] || !inInbox(it, type, own)) todo.push(it);
      else if (hold.has(it.id)) waits++;
      else if (written.to.has(it.mail.fromAddress)) stay[uid] = 'known';
      else todo.push(it);
    }
    if (Object.keys(stay).length) this._set(box, id, (r) => Object.assign(r.left, stay));
    const folder = await this._folder(box, id, door);
    let n = 0;
    for (let i = 0; i < Math.min(todo.length, door.perSync); i += door.batch) {
      rule = this._rule(box, id);
      if (rule?.state !== 'on') return true; // stopped, or undone, meanwhile
      const part = todo.slice(i, i + door.batch);
      const seen = await door.look(part.map((it) => ({ uid: it.mail.uid, messageId: it.mail.messageId, date: it.mail.date })), folder);
      const act = []; const left = {}; const over = {};
      for (const it of part) {
        const uid = it.mail.uid;
        const m = seen.get(uid);
        const asked = rule.doing[uid]; // the last time was cut short: finished, not judged again
        const why = !m ? 'gone' : asked ? null : !S.proven(it, m.headers, door.ours) ? (m.inbox ? 'auth' : 'gone') : !m.inbox ? null
          : S.isSecurity(it, { list: Boolean(m.headers['list-id']) }) ? 'code' : S.answers(m.headers, written.mine) ? 'reply' : null;
        if (why) { left[uid] = why; continue; }
        const bits = (m.inbox ? OUT : 0) | (m.here ? 0 : IN);
        if (!bits && !asked) { left[uid] = 'gone'; continue; } // already in its folder, by a filter of the user
        if (bits) act.push({ uid, bits });
        over[uid] = bits | (asked || 0);
      }
      this._set(box, id, (r) => { Object.assign(r.left, left); for (const u of Object.keys(left)) delete r.doing[u]; Object.assign(r.doing, over); });
      await door.file(act, folder);
      this._set(box, id, (r) => { for (const u of Object.keys(over)) { r.moved[u] = over[u]; delete r.doing[u]; } });
      this._relabel(box, Object.keys(over).map((u) => part.find((it) => String(it.mail.uid) === u).mail.uid), part, { add: [folder], remove: [INBOX], archived: true });
      n += act.length;
      this.onChange();
    }
    done();
    if (n) this.log({ what: 'mails : rangés par une règle', folder, count: n });
    if (todo.length > door.perSync) this.accounts._resync(box);
    return true;
  }
  // « Tout remettre » : exactly what Cortex did, undone; a mail put in the trash since stays there
  async _back(box, id, door, uidValidity) {
    const rule = this._rule(box, id);
    const all = Object.entries({ ...rule.moved, ...rule.doing });
    if (all.length && rule.uidValidity !== uidValidity) {
      this._set(box, id, (r) => Object.assign(r, { state: 'off', error: OLD, moved: {}, doing: {} }));
      return;
    }
    const by = new Map([...this.vault.items.values()].filter((it) => it.kind === 'mail' && it.source === box).map((it) => [String(it.mail.uid), it]));
    let n = 0;
    for (let i = 0; i < Math.min(all.length, door.perSync); i += door.batch) {
      const part = all.slice(i, i + door.batch).map(([u, bits]) => ({ it: by.get(u), bits, u }));
      const items = part.map((x) => x.it).filter(Boolean);
      const seen = await door.look(items.map((it) => ({ uid: it.mail.uid, messageId: it.mail.messageId, date: it.mail.date })), rule.folder, { headers: false });
      const act = part.filter((x) => x.it && seen.has(x.it.mail.uid)).map((x) => {
        const m = seen.get(x.it.mail.uid);
        return { uid: x.it.mail.uid, bits: (x.bits & OUT && !m.inbox ? OUT : 0) | (x.bits & IN && m.here ? IN : 0), was: x.bits };
      });
      await door.restore(act.filter((x) => x.bits), rule.folder);
      this._set(box, id, (r) => { for (const { u } of part) { delete r.moved[u]; delete r.doing[u]; } });
      for (const was of [OUT, IN, OUT | IN]) {
        const uids = act.filter((x) => x.was === was).map((x) => x.uid);
        if (uids.length) this._relabel(box, uids, items, { add: was & OUT && door.archived ? [INBOX] : [], remove: was & IN ? [rule.folder] : [], ...(was & OUT ? {} : { archived: true }) });
      }
      n += act.filter((x) => x.bits & OUT).length;
      this.onChange();
    }
    if (n) this.log({ what: 'mails : remis dans la boîte de réception', folder: rule.folder, count: n });
    if (all.length > door.perSync) this.accounts._resync(box); else this._over(box, rule);
  }
}

module.exports = { MailRules, LIMITS };
