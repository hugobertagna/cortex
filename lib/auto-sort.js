// L'option « Trier tout seul ce qui est sûr » (éteinte d'office, gardée dans settings.json des données locales de ce dossier
// de notes, donc par le serveur quand c'est lui qui sert les pages) : les cartes du profil (lib/profile-sort.js) et les
// dépenses déjà dans Mes Dépenses (lib/spend-settle.js). Elle n'ajoute aucune tâche et n'envoie aucune dépense.
// Un passage à la fois, regroupé : à l'allumage, après une lecture qui a proposé quelque chose, après de nouveaux mails.
'use strict';
const { settle } = require('./spend-settle');

const WAIT_MS = 5000; // plusieurs lectures finies ensemble font un seul passage

class AutoSort {
  // settings / setSetting : lib/accounts.js ; onChange() : l'option ou ce qui a été rangé a changé
  constructor({ settings, setSetting, sorter, spending, tricountCards, onChange = () => {}, waitMs = WAIT_MS }) {
    Object.assign(this, { settings, setSetting, sorter, spending, tricountCards, waitMs });
    // rev grandit à chaque changement, même après un redémarrage : la page reçoit l'état par deux chemins (la réponse à son
    // geste, l'événement du serveur), et le plus vieux ne doit pas recouvrir le plus récent
    this.rev = Date.now();
    this.onChange = (what) => { this.rev = Math.max(this.rev + 1, Date.now()); onChange(what); };
    this.running = null;
    this.again = false;
    this.timer = null;
  }

  on() { return this.settings().autoSort === true; }
  set(on) {
    this.setSetting('autoSort', on);
    this.onChange();
    this.seen = null;
    if (on) this.run(); else clearTimeout(this.timer);
  }

  kick() {
    if (!this.on()) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), this.waitMs);
    this.timer.unref?.();
  }

  // une lecture a proposé quelque chose : tout trier si l'option est allumée, sinon comparer les cartes entre elles
  after() { if (this.on()) this.kick(); else this.sorter.auto(); }

  // demandé pendant un passage : un autre suit, un seul
  run() {
    if (this.running) { this.again = true; return this.running; }
    this.running = this._run().catch((e) => console.error('tri tout seul:', e.message)).finally(() => {
      this.running = null;
      this.onChange();
      if (this.again) { this.again = false; if (this.on()) this.run(); }
    });
    this.onChange();
    return this.running;
  }
  async _run() {
    if (!this.on()) return;
    await this._money(false);
    // une comparaison ordinaire était en route : la complète ensuite
    if (this.sorter.comparing) await this.sorter.comparing;
    if (this.on()) await this.sorter.auto({ full: true });
  }

  // Mes Dépenses n'est relu que s'il y a un achat de plus, ou une fois par heure ; again : au clic ou à l'allumage
  async _money(again) {
    if (!this.spending.client.status().connected) return;
    const open = [...this.spending.purchases(), ...(this.tricountCards.on() ? this.tricountCards.purchases() : [])].filter((x) => x.open).map((x) => `${x.key} ${x.amount}`).sort().join('|');
    if (!open || (!again && open === this.seen?.open && Date.now() - this.seen.at < 36e5)) return;
    this.seen = { open, at: Date.now() };
    if (await settle({ spending: this.spending, tricountCards: this.tricountCards })) this.onChange({ money: true });
  }

  // « Trier pour moi » : les mêmes règles, une fois, au clic
  async click() {
    const run = await this.sorter.sort();
    await this._money(true).catch((e) => console.error('dépenses, tri:', e.message));
    return run;
  }

  _runs() { return this.sorter.runs().filter((r) => r.full); }
  // ce qui a été fait tout seul, le plus récent d'abord
  status() {
    const lines = this._runs().flatMap((r) => r.items.filter((x) => x.did !== 'left').map((x) => ({ run: r.id, id: x.id, kind: x.kind, did: x.did, text: x.text, where: x.where, why: x.why, at: r.at })));
    const spend = [...this.spending.settled(), ...this.tricountCards.settled()].sort((a, b) => b.at - a.at);
    return { rev: this.rev, on: this.on(), running: Boolean(this.running), done: { lines, spend } };
  }

  // { run, id } : une ligne ou une carte ; { spend } : une dépense ; { all: true } : tout → { undone, gone }
  undo({ run = null, id = null, spend = null, all = false }) {
    const out = { undone: 0, gone: 0 };
    const money = (key) => { if (this.spending.unsettle(key) || this.tricountCards.unsettle(key)) out.undone++; };
    const lines = (runId, item) => { const r = this.sorter.undo(runId, item); out.undone += r.undone; out.gone += r.gone; };
    if (all) {
      for (const r of this._runs()) lines(r.id, null);
      this.spending.together(() => this.tricountCards.together(() => { for (const x of this.status().done.spend) money(x.key); }));
    } else if (spend) money(String(spend));
    else if (run && id && this._runs().some((r) => r.id === run)) lines(run, String(id));
    this.sorter.onChange();
    this.onChange({ money: all || Boolean(spend) });
    return out;
  }

  // « Vu » : le bilan se ferme, ce qui est fait reste fait
  close() {
    for (const r of this._runs()) this.sorter.close(r.id);
    this.spending.seenSettled();
    this.tricountCards.seenSettled();
    this.onChange();
  }
}

module.exports = { AutoSort };
