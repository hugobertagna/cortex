// POST /api/bank de Mes Dépenses : le seul fichier qui connaît la forme de cette route. Il rend toujours la même chose au
// reste de Cortex, et vérifie chaque réponse : une réponse illisible est une erreur, jamais « rien de déjà là ».
'use strict';
const MAX = 200; // opérations par demande

const OLD = 'Ton appli Mes Dépenses est trop ancienne pour les opérations de ta banque : mets-la à jour. En attendant, rien ne change ici.';
const fail = (message, more) => Object.assign(new Error(message), { status: 502, ...more });
const text = (v, max) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null);
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const sent = (op) => ({ ref: op.ref, label: op.label, amount: op.amount, bookedOn: op.bookedOn, paidOn: op.paidOn });
const expenseOf = (e) => (e && typeof e === 'object' && e.id ? { id: String(e.id), desc: text(e.desc, 80), amount: num(e.amount), date: day(e.date), category: text(e.category, 60), myShare: num(e.myShare) } : null);

class BankApp {
  constructor(client) { this.client = client; }
  async _post(body) {
    try { return await this.client.call('POST', '/api/bank', body); } catch (e) {
      if (e.http === 404 || e.http === 405) throw fail(OLD, { status: 409, code: 'old' });
      throw e;
    }
  }
  /** → Map(ref → { status: 'new' | 'there' | 'maybe', name, category, sure, why, myShare, sharedWith, id, maybe: [dépense] }) */
  async check(ops) {
    const out = new Map();
    for (let i = 0; i < ops.length; i += MAX) {
      const part = ops.slice(i, i + MAX);
      const r = await this._post({ action: 'check', operations: part.map(sent) });
      const list = Array.isArray(r?.operations) ? r.operations : null;
      const by = new Map((list || []).filter((x) => x && typeof x === 'object').map((x) => [x.ref, x]));
      for (const op of part) {
        const x = by.get(op.ref);
        if (!x || !['new', 'there', 'maybe'].includes(x.status)) throw fail('Mes Dépenses n\'a pas répondu pour chaque opération : rien n\'est proposé tant que les doublons ne sont pas vérifiés.');
        const like = [].concat(x.maybe || []).map(expenseOf).filter(Boolean);
        if (x.status === 'maybe' && !like.length) throw fail('Mes Dépenses parle d\'une dépense qui ressemble sans dire laquelle : rien n\'est proposé.');
        out.set(op.ref, { status: x.status, id: x.id ? String(x.id) : null, name: text(x.name, 60), category: text(x.category, 60), sure: x.sure === true, why: text(x.why, 160), myShare: num(x.myShare), sharedWith: text(x.sharedWith, 60), maybe: x.status === 'maybe' ? like : [] });
      }
    }
    return out;
  }
  /** body : { desc, category, note, myShare, sharedWith, eventId } ; seen : ids des dépenses montrées et dites autres → { expense, already } */
  async add(op, body, { seen = [] } = {}) {
    const r = await this._post({ action: 'add', operation: { ...sent(op), ...body }, notSame: seen }).catch((e) => { if (e.http === 409 && e.maybe) return { maybe: e.maybe }; throw e; });
    const maybe = [].concat(r?.maybe || []).map(expenseOf).filter(Boolean);
    if (maybe.length) throw fail('Une dépense qui ressemble est déjà dans Mes Dépenses : dis si c\'est la même.', { status: 409, maybe });
    const expense = expenseOf(r?.expense);
    if (!expense) throw fail('Réponse de Mes Dépenses illisible.', { code: 'unclear' });
    return { expense, already: r.already === true };
  }
  /** « C'est la même » : la dépense garde le libellé de la banque, rien n'est ajouté */
  async same(op, id) { await this._post({ action: 'same', operation: sent(op), id: String(id) }); }
}

module.exports = { BankApp, MAX };
