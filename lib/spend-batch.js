// « Envoyer plusieurs » : les dépenses cochées d'une liste relue par l'utilisateur, envoyées dans Mes Dépenses par un seul
// clic. Chacune passe par l'envoi de sa carte (send de lib/spending.js, lib/tricount-cards.js et lib/bank-box.js) : Mes Dépenses relu
// juste avant, même référence, ressemblance → laissée de côté.
// - Une par une, dans l'ordre de la liste. Rythme : deux demandes par dépense (la liste relue, l'ajout), puis GAP_MS.
// - `spend-batch.json` des données locales est écrit avant et après chacune : page fermée ou session finie, l'envoi
//   continue ici ; Cortex arrêté, rien ne repart seul, celle qui partait est « incertaine » et les autres attendent.
// - sent : partie ; unsure : peut-être partie, jamais renvoyée avant d'avoir cherché sa référence ; left : pas partie, avec
//   la raison (tried : essayée ; sinon elle reste cochée, avec ce que l'utilisateur avait corrigé).
// - Clé refusée, Mes Dépenses muet, réponse perdue : on s'arrête là, sans essayer les suivantes.
// - Un envoi à la fois pour tous les écrans ; le même numéro (id, tiré par la page) n'en fait jamais deux.
// Une opération de la banque n'est écrite sur le disque que par sa référence : ni nom, ni montant, ni raison qui les dirait
// (Cortex arrêté au milieu, ce qui y était corrigé est à refaire). La raison d'une autre dépense qui en citerait une, par
// son nom et son montant, ne va qu'à l'écran : `plain` la remplace sur le disque.
// - delayMs : rien ne part avant (« Part dans 10 s ») ; « Annuler » pendant ce temps, ou Cortex arrêté : rien n'est parti.
// Cortex ne retire pas d'ici une dépense de Mes Dépenses : la page le dit avant l'envoi.
'use strict';
const fs = require('fs');
const path = require('path');
const secrets = require('./secrets');
const { cents, twins, euro } = require('../public/spend-batch.js');
const { INSIDE } = require('./spend-sense');

const GAP_MS = 1000;
const MAX = 300;
const fail = (message, status, more = {}) => Object.assign(new Error(message), { status, ...more });
const PART_ASK = 'un partage est proposé : sa carte te demande';
const OUT_ASK = 'un remboursement noté dans Tricount : sa carte te demande';
const BACK_ASK = 'c\'est peut-être de l\'argent rendu : sa carte te demande';
const INSIDE_ASK = 'c\'est peut-être un virement entre tes comptes : sa carte te demande';
const CHANGED = 'elle a changé depuis : regarde-la de nouveau';

class SpendBatch {
  constructor({ dir, spending, tricountCards, bankBox = null, onChange = () => {}, gapMs = GAP_MS, delayMs = 0 }) {
    Object.assign(this, { spending, gapMs, delayMs, dir, from: { mail: spending, tricount: tricountCards, bank: bankBox } });
    this.file = path.join(dir, 'spend-batch.json');
    this.rev = Date.now(); // comme lib/auto-sort.js : la page reçoit l'état par deux chemins, le plus vieux ne gagne pas
    this.onChange = (what) => { this.rev = Math.max(this.rev + 1, Date.now()); onChange(what); };
    this.now = null;
    this.done = Promise.resolve();
    this.running = false;
    try { this.now = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* aucun envoi */ }
    if (!Array.isArray(this.now?.items)) this.now = null;
    if (this.now?.running) this._cut();
  }
  // Cortex arrêté pendant un envoi : l'utilisateur relit et renvoie, rien ne repart sans lui
  _cut() {
    for (const i of this.now.items) if (i.status === 'sending') Object.assign(i, { status: 'unsure', why: 'Cortex s\'est arrêté pendant son envoi' });
    this._leave('Cortex s\'est arrêté pendant l\'envoi.');
    this._save();
  }
  _leave(stopped) {
    for (const i of this.now.items) if (i.status === 'wait') Object.assign(i, { status: 'left', why: 'pas essayée', tried: false });
    Object.assign(this.now, { running: false, stopped });
  }
  _save() {
    secrets.privateDir(this.dir);
    const items = this.now.items.map(({ plain, ...i }) => (plain ? { ...i, why: plain } : i));
    const bank = items.some((i) => i.from === 'bank');
    secrets.writePrivate(this.file, JSON.stringify(!bank ? { ...this.now, items } : {
      ...this.now, cents: 0,
      items: items.map((i) => (i.from !== 'bank' ? i : { key: i.key, from: 'bank', status: i.status, tried: i.tried, why: i.why ? 'regarde sa carte' : null, twins: [], cents: 0, bare: true })),
    }));
  }

  _wasSent(i) { return Boolean(this.from[i.from]?.wasSent(i.key)); }
  // fields, was : seulement une fois fini, pour ce qui n'est pas parti
  // stopped : pourquoi l'envoi s'est arrêté avant la fin ; cents : le total demandé
  status() {
    if (!this.now) return { rev: this.rev, id: null, running: false, stopped: null, cents: 0, items: [] };
    const { id, running, stopped, cents: total, items } = this.now;
    return {
      rev: this.rev, id, running, waits: running && this.startsAt ? Math.max(0, this.startsAt - Date.now()) : 0, stopping: Boolean(running && this.stopping), stopped: stopped || null, cents: total,
      items: items.map((i) => {
        const s = i.status === 'unsure' && this._wasSent(i) ? { status: 'sent', why: null } : { status: i.status, why: i.why || null };
        return { key: i.key, from: i.from, name: i.name || this.from.bank?.nameFor(i.key) || 'Opération de la banque', cents: i.cents, date: i.fields?.date || null, tried: Boolean(i.tried), ...s,
          ...(!running && !i.changed && !i.bare && ['left', 'unsure'].includes(s.status) ? { fields: i.fields, was: i.was } : {}) }; // pour la remontrer comme il l'avait corrigée
      }),
    };
  }

  // le clic sur « Envoyer 32 dépenses, 412,80 € » ; count et cents : ce que le bouton disait, au centime
  // items : [{ key, from, name, fields (comme la carte), was: { amount, date } (la carte à l'écran), twins: [clés vues] }]
  start({ id, items, count, cents: total }) {
    if (!/^[\w-]{16,64}$/.test(String(id || ''))) throw fail('Envoi illisible : recharge la page.', 400);
    if (this.now?.id === id) return this.status(); // double clic, réponse perdue : c'est le même
    if (this.running) throw fail('Un envoi est déjà en cours, peut-être depuis un autre écran.', 409);
    if (!Array.isArray(items) || !items.length || items.length > MAX) throw fail(`Coche entre 1 et ${MAX} dépenses.`, 400);
    const list = items.map((x) => {
      const fields = x && typeof x.fields === 'object' && x.fields ? x.fields : {};
      const from = ['tricount', 'bank'].includes(x?.from) ? x.from : 'mail';
      return {
        key: String(x?.key || '').slice(0, 300), from, name: String(x?.name || '').slice(0, 80), cents: cents(fields.amount), fields: { ...fields, anyway: [] },
        was: { amount: x?.was?.amount ?? null, date: String(x?.was?.date || '') }, twins: (Array.isArray(x?.twins) ? x.twins : []).slice(0, MAX).map(String), status: 'wait',
      };
    });
    const names = new Set(list.map((i) => i.from + ':' + i.key));
    if (list.some((i) => !i.key || !(i.cents > 0)) || names.size !== list.length) throw fail('Une des dépenses cochées est illisible : recharge la page.', 400);
    if (count !== list.length || total !== list.reduce((s, i) => s + i.cents, 0)) throw fail('Le total ne tombe pas juste : recharge la page. Rien n\'est parti.', 400);
    this.now = { id, at: Date.now(), running: true, stopped: null, cents: total, items: list };
    this._save(); // sur le disque avant la première
    this.running = true;
    this.stopping = false;
    this.startsAt = this.delayMs ? Date.now() + this.delayMs : 0;
    this.onChange({});
    this.done = this._run().catch((e) => { console.error('envoyer plusieurs:', e.message); }).finally(() => { this.running = false; if (!this.closed) this.onChange({ end: true }); });
    return this.status();
  }

  async _run() {
    const { now } = this;
    const same = twins(now.items.map((i) => ({ key: i.from + ':' + i.key, name: i.name, amount: i.cents / 100, date: i.fields.date })));
    let stopped = null;
    if (this.startsAt) {
      await this._gap(this.delayMs);
      this.startsAt = 0;
      if (this.closed) return;
      if (this.stopping) stopped = 'Annulé : rien n\'est parti.'; else this.onChange({});
    }
    for (const i of now.items) {
      if (this.closed) return; // relu au démarrage suivant (_cut)
      if (this.stopping && !stopped) stopped = 'Tu as arrêté l\'envoi.';
      if (stopped) break;
      try {
        await this._look(i);
        const near = now.items.filter((x) => x.status === 'sent' && (same.get(i.from + ':' + i.key) || []).includes(x.from + ':' + x.key));
        const unseen = near.find((x) => !i.twins.includes(x.from + ':' + x.key));
        if (unseen) throw fail(`elle ressemble à « ${unseen.name} », ${euro(unseen.cents / 100)}, qui vient de partir`, 409, { plain: 'elle ressemble à une autre, qui vient de partir' });
        i.status = 'sending';
        this._save();
        this.onChange({});
        // les jumelles qu'il a vues et cochées toutes les deux ne se bloquent pas l'une l'autre
        const fields = { ...i.fields, anyway: near.map((x) => x.remoteId).filter(Boolean) };
        const r = await this.from[i.from].send(i.key, fields);
        Object.assign(i, { status: 'sent', tried: true, remoteId: String(r.expense?.id || ''), why: r.already ? 'elle y était déjà, rien n\'est parti deux fois' : r.photo && r.photo !== 'ok' ? `sans la photo du reçu (${r.photo})` : null });
      } catch (e) { stopped = this._missed(i, e); }
      this._save();
      this.onChange({});
      if (!stopped && !this.stopping && !this.closed && now.items.some((x) => x.status === 'wait')) await this._gap();
    }
    this._leave(stopped);
    this._save();
  }
  _gap(ms = this.gapMs) { return new Promise((r) => { this.wake = r; this.timer = setTimeout(r, ms); }); }
  // ce qui était à l'écran est-il encore vrai ?
  async _look(i) {
    const card = await this.from[i.from].shown(i.key);
    const eq = (a, b) => (a == null || b == null ? a == null && b == null : cents(a) === cents(b));
    if (!eq(card.amount, i.was.amount) || card.date !== i.was.date) throw fail(CHANGED, 409, { changed: true });
    // cochée à la main, ou avant que la part soit connue
    if (i.from !== 'bank') return;
    const ask = (why) => fail(why, 409, { plain: why });
    const asks = await this.from.bank.asksPart?.(i.key);
    if (asks === 'out') throw ask(OUT_ASK);
    if (!i.fields.shared && asks) throw ask((await this._bankCard(i.key))?.income ? BACK_ASK : PART_ASK);
    // un virement entre ses comptes ? Sans sa réponse, ce serait une dépense qui n'existe pas
    if (!INSIDE.test(i.fields.category || '') && (await this._bankCard(i.key))?.decide === 'inside') throw ask(INSIDE_ASK);
  }
  async _bankCard(key) {
    const l = await this.from.bank.list({ all: true });
    if (l.error) throw new Error(l.error); // on ne sait pas : l'envoi s'arrête, rien n'est parti
    return [...l.cards, ...l.likely, ...l.income].find((c) => c.key === key);
  }
  // une dépense pas partie, ou peut-être ; → pourquoi l'envoi s'arrête là, ou null : la suivante peut partir
  _missed(i, e) {
    if (e.unsure) {
      Object.assign(i, { status: 'unsure', tried: true, why: 'Mes Dépenses n\'a pas confirmé : elle est peut-être partie' });
      return e.status === 409 ? null : 'Mes Dépenses n\'a pas confirmé la dernière.'; // 409 : l'essai d'avant, rien n'a été envoyé
    }
    const like = e.maybe?.[0];
    const own = [400, 404, 409, 413, 415].includes(e.status) && e.code !== 'old' && this.from.mail.client.status().connected;
    if (!own) { // la suivante échouerait pareil
      Object.assign(i, { status: 'left', tried: false, why: 'pas essayée' });
      return e.message;
    }
    Object.assign(i, {
      status: 'left', tried: true, changed: Boolean(e.changed), plain: like ? 'elle ressemble à une dépense déjà dans Mes Dépenses : sa carte te demande' : e.plain,
      why: like ? `elle ressemble à « ${like.desc} », ${euro(like.amount)}, déjà dans Mes Dépenses : sa carte te demande` : e.status === 404 ? 'elle n\'est plus à envoyer' : e.message.replace(/[.\s]+$/, ''),
    });
    return null;
  }

  // « Arrêter » : celle qui part finit, les autres attendent
  stop() {
    if (this.running) { this.stopping = true; clearTimeout(this.timer); this.wake?.(); this.onChange({}); }
    return this.status();
  }
  // « Vu » : le bilan s'en va
  seen() {
    if (this.running) throw fail('L\'envoi est en cours.', 409);
    this.now = null;
    try { fs.unlinkSync(this.file); } catch { /* déjà parti */ }
    this.onChange({});
    return this.status();
  }
  close() { this.closed = true; clearTimeout(this.timer); this.wake?.(); }
}

module.exports = { SpendBatch, GAP_MS };
