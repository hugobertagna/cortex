// POST /api/bank de Mes Dépenses (contrat : docs/banque/API.md de son dépôt) : le seul fichier qui connaît la forme de cette
// route. Il rend toujours la même chose au reste de Cortex, et vérifie chaque réponse : une réponse illisible est une erreur,
// jamais « rien de déjà là ».
// `add` se refait sans risque : une référence n'a jamais deux dépenses, un second appel rend la première.
'use strict';
const MAX = 200; // opérations par demande

const OLD = 'Ton appli Mes Dépenses est trop ancienne pour les opérations de ta banque : mets-la à jour. En attendant, rien ne change ici.';
const fail = (message, more) => Object.assign(new Error(message), { status: 502, ...more });
const text = (v, max) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null);
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const opOf = (op) => ({ ref: op.ref, label: op.label, amount: op.amount, bookedOn: op.bookedOn });
const expenseOf = (id, e) => (id && e && typeof e === 'object' ? { id: String(id), desc: text(e.desc, 80), amount: num(e.amount), date: day(e.date), category: text(e.category, 60), myShare: num(e.myShare) } : null);
const STATES = { new: 'new', known: 'there', maybe: 'maybe' };

class BankApp {
  constructor(client) { this.client = client; }
  async _post(body) {
    try { return await this.client.call('POST', '/api/bank', body); } catch (e) {
      // sans `code`, le 404 n'est pas de cette route : elle n'existe pas encore dans l'appli
      if ((e.http === 404 || e.http === 405) && !e.reply?.code) throw fail(OLD, { status: 409, code: 'old' });
      throw e;
    }
  }
  /**
   * Toutes les opérations d'une même lecture ensemble : deux achats identiques le même jour se départagent mieux.
   * → Map(ref → { status: 'new' | 'there' | 'maybe', linked, id, name, category, sure, why, myShare, sharedWith, like })
   * like : la dépense de l'appli dont on parle, ou null
   */
  async check(ops) {
    const out = new Map();
    for (let i = 0; i < ops.length; i += MAX) {
      const part = ops.slice(i, i + MAX);
      const r = await this._post({ action: 'check', operations: part.map((o) => ({ ...opOf(o), paidOn: o.paidOn })) });
      const by = new Map((Array.isArray(r?.operations) ? r.operations : []).filter((x) => x && typeof x === 'object').map((x) => [x.ref, x]));
      for (const op of part) {
        const x = by.get(op.ref);
        const status = x && Object.hasOwn(STATES, x.state) ? STATES[x.state] : null;
        if (!status) throw fail('Mes Dépenses n\'a pas répondu pour chaque opération : rien n\'est proposé tant que les doublons ne sont pas vérifiés.');
        const like = status === 'new' ? null : expenseOf(x.expenseId, x.existing);
        if (status !== 'new' && !like) throw fail('Mes Dépenses parle d\'une dépense déjà là sans dire laquelle : rien n\'est proposé.');
        const s = x.suggestion || {};
        out.set(op.ref, { status, linked: x.linked === true, id: like?.id || null, name: text(s.desc, 60), category: text(s.category, 60), sure: s.sure === true, why: text([].concat(s.why || []).join(', '), 160), myShare: num(s.myShare), sharedWith: text(s.sharedWith, 60), like });
      }
    }
    return out;
  }
  /** body : { date, desc, category, note, myShare, sharedWith } ; seen : ids des dépenses montrées et dites autres → { expense, already } */
  async add(op, body, { seen = [] } = {}) {
    const { date, desc, category, note, myShare, sharedWith } = body;
    let r;
    try { r = await this._post({ action: 'add', ...opOf(op), date, desc, category, note, myShare, sharedWith, notSameAs: seen }); } catch (e) {
      const like = e.reply?.code === 'looks_known' ? expenseOf(e.reply.expenseId, e.reply.existing) : null;
      throw like ? fail('Une dépense qui ressemble est déjà dans Mes Dépenses : dis si c\'est la même.', { status: 409, maybe: [like] }) : e;
    }
    return this._done(r);
  }
  /** « C'est la même » : la dépense garde tout ce que l'utilisateur a écrit et reçoit la date de la banque, rien n'est ajouté */
  async same(op, id) {
    try { return this._done(await this._post({ action: 'add', ...opOf(op), linkTo: String(id) })); } catch (e) {
      if (['not_found', 'already_linked', 'mismatch'].includes(e.reply?.code)) throw fail('Cette dépense a changé dans Mes Dépenses, ou va avec une autre opération : regarde de nouveau la carte.', { status: 409 });
      throw e;
    }
  }
  _done(r) {
    const expense = expenseOf(r?.expense?.id, r?.expense);
    if (!expense || !['created', 'linked', 'already'].includes(r.outcome)) throw fail('Réponse de Mes Dépenses illisible.', { code: 'unclear' });
    return { expense, already: r.outcome === 'already', ...(r.outcome === 'linked' ? { linked: true } : {}) }; // linked : une dépense d'avant, pas une nouvelle
  }
}

module.exports = { BankApp, MAX };
