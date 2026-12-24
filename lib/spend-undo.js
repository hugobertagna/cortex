// « Annuler » juste après « Ajouter » (écran Argent) : la dépense que Cortex vient d'écrire dans Mes Dépenses en repart, et sa carte
// revient. Une seule suppression existe, celle de l'onglet « Dépenses » (lib/money.js) : elle relit la dépense juste avant.
// Seulement une dépense écrite par ce clic (jamais une déjà là, ni une d'avant que l'appli a reliée), une fois, pendant KEEP_MS, et si
// rien n'y a changé depuis : son empreinte, note, événement et photo compris, est relue juste après l'ajout. Sans elle, rien n'est retiré.
// En mémoire : Cortex redémarré, il reste l'onglet « Dépenses ». Jamais l'assistant (lib/routes/spending.js).
'use strict';
const crypto = require('crypto');
const { shown } = require('./money');

const KEEP_MS = 10 * 60e3;
const MAX = 200;
const fail = (text, status) => Object.assign(new Error(text), { status });
const LATE = 'Trop tard pour annuler d\'ici : supprime-la dans l\'onglet « Dépenses ».';
// ce qui est comparé avant de retirer ; un champ que l'ajout n'a pas dit ne compte pas
const SAME = { desc: String, amount: (v) => Math.round(Number(v) * 100), date: (v) => String(v).slice(0, 10), category: String, myShare: (v) => (v == null || v === '' ? null : Math.round(Number(v) * 100)) };
const mark = (e) => { const x = shown(e); return `${x.rev} ${x.hasPhoto}`; };
const sameAs = (was, now) => Object.entries(SAME).every(([k, of]) => was[k] === undefined || of(was[k]) === of(now[k]));

class SpendUndo {
  /** boxes : { bank, mail, tricount } → { unsend(clé, id) } : la carte redevient à répondre */
  constructor({ money, boxes, now = Date.now, keepMs = KEEP_MS }) {
    Object.assign(this, { money, boxes, now, keepMs });
    this.added = new Map(); // jeton → { from, key, expense, at, print }
  }
  /** La réponse d'un ajout, avec son jeton `undo` s'il peut s'annuler */
  keep(from, key, r) {
    for (const [k, x] of this.added) if (this.now() - x.at > this.keepMs || this.added.size > MAX) this.added.delete(k);
    if (!r?.ok || r.already || r.linked || !r.expense?.id) return r;
    const undo = crypto.randomUUID();
    this.added.set(undo, { from, key, expense: r.expense, at: this.now(), print: this.money._current(r.expense.id).then(({ cur }) => cur && mark(cur), () => null) });
    return { ...r, undo };
  }
  async undo(token) {
    const x = this.added.get(String(token || ''));
    if (!x || this.now() - x.at > this.keepMs) throw fail(LATE, 404);
    if (x.busy) throw fail('L\'annulation est déjà en cours.', 409);
    x.busy = true;
    try {
      const id = String(x.expense.id);
      const print = await x.print;
      const { cur } = await this.money._current(id); // plus là : un essai d'avant l'a retirée, il reste la carte à rendre
      if (cur) {
        const now = shown(cur);
        if (!print) throw fail('Cortex n\'a pas pu relire cette dépense juste après l\'ajout : supprime-la dans l\'onglet « Dépenses ».', 409);
        if (print !== mark(cur) || !sameAs(x.expense, now)) throw fail('Cette dépense a changé depuis dans Mes Dépenses : regarde-la dans l\'onglet « Dépenses ».', 409);
        await this.money.remove(id, { base: now.rev });
        await this._leave(id);
      }
      await this.boxes[x.from].unsend(x.key, id);
      this.boxes.tricount?.uncount(id); // la ligne de Tricount que cet ajout avait comptée
      this.added.delete(String(token));
      return { ok: true };
    } finally { x.busy = false; }
  }
  // la suppression part tout de suite : les dix secondes d'attente de l'onglet servent à changer d'avis, et c'est déjà fait
  async _leave(id) {
    const { money } = this;
    clearTimeout(money.leaving.get(id)?.timer);
    const before = money.trouble; // d'une autre suppression : reste dans l'onglet
    money.trouble = null;
    await money._flush(id);
    const why = money.trouble;
    money.trouble = before;
    if (why) throw fail(why, 502);
  }
}

module.exports = { SpendUndo, KEEP_MS };
