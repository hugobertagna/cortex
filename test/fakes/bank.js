// Une fausse banque reliée : la forme que lib/bank.js rend (status, operations). Opérations inventées, jamais une vraie.
'use strict';
function fakeBank(list = [], { connected = true } = {}) {
  const bank = {
    list, state: connected ? 'ok' : 'unlinked', error: null, fail: null, reads: 0, lastRead: null,
    status: async () => ({ installed: bank.state !== 'absent', state: bank.state, until: null, lastRead: bank.lastRead, error: bank.error }),
    async operations() { bank.reads++; if (bank.fail) throw Object.assign(new Error(bank.fail), { status: 423 }); return bank.list.map((o) => ({ ...o })); },
  };
  return bank;
}
let n = 0;
// une dépense par carte : payée tel jour, débitée deux jours après, sauf si c'est dit
const op = (shop, amount, paidOn, more = {}) => ({
  ref: `op-${++n}`, label: `ACHAT CB ${shop} ${String(paidOn || '').split('-').reverse().map((x) => x.slice(-2)).join('.')} CARTE NUMERO 000`,
  amount: -amount, bookedOn: paidOn ? new Date(Date.parse(paidOn) + 2 * 864e5).toISOString().slice(0, 10) : '2026-01-21', paidOn, ...more,
});
module.exports = { fakeBank, op };
