// Un faux service cortex-banque : la même socket, le même protocole (une ligne JSON par demande, une par réponse) que
// scripts/vm/banque/service.js, avec des opérations inventées. Pour tout ce qui lit la banque par lib/bank.js.
//   const fake = await startFakeBank({ dir: scratch, operations: [...] });
//   new Bank({ socket: fake.socket })            ou CORTEX_BANK_SOCKET=fake.socket pour un serveur entier
//   fake.set({ state: 'locked' })                absent, new, locked, unlinked, ok, renew, expired
//   fake.asked                                   les ordres reçus, dans l'ordre ; await fake.close()
'use strict';
const net = require('net');
const path = require('path');

let count = 0;
// une socket Unix, ou un tube nommé sous Windows
const pipe = (dir, name) => (process.platform === 'win32' ? `\\\\.\\pipe\\cortex-essai-${process.pid}-${name}` : path.join(dir, name + '.sock'));

const OPERATIONS = [
  { ref: 'INV-0005', label: 'ACHAT CB LIBRAIRIE EXEMPLE 19.01.26', amount: -23.9, bookedOn: '2026-01-21', paidOn: '2026-01-19' },
  { ref: 'INV-0004', label: 'ACHAT CB BOULANGERIE TEST 18.01.26', amount: -4.35, bookedOn: '2026-01-20', paidOn: '2026-01-18' },
  { ref: 'INV-0003', label: 'PRELEVEMENT DE TELEPHONE FICTIF', amount: -9.99, bookedOn: '2026-01-15', paidOn: null },
  { ref: 'INV-0002', label: 'VIREMENT DE PERSONNE INVENTEE', amount: 50, bookedOn: '2026-01-10', paidOn: null },
  { ref: 'INV-0001', label: 'ACHAT CB CINEMA IMAGINAIRE 30.12.25', amount: -11, bookedOn: '2026-01-02', paidOn: '2025-12-30' },
];
const LOCKED = 'La banque est verrouillée : tape ton mot de passe Cortex.';

async function startFakeBank({ dir, operations = OPERATIONS, state = 'ok', until = Date.now() + 90 * 864e5, password = 'mot de passe inventé', name = 'banque' + ++count } = {}) {
  const st = { state, operations, until, lastRead: Date.now() - 3600e3, error: null, passwordNow: password, answers: {} };
  const asked = [];
  const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
  const view = () => ({ state: st.state, ...(['new', 'locked'].includes(st.state) ? {} : { application: st.state !== 'unlinked', redirect: 'https://vm.exemple.ts.net/banque/retour', certificateUntil: Date.now() + 300 * 864e5 }), ...(['ok', 'renew', 'expired'].includes(st.state) ? { until: st.until, lastRead: st.lastRead, error: st.error, readsLeft: 3, count: Array.isArray(st.operations) ? st.operations.length : 0 } : {}) });
  const ORDERS = {
    status: view,
    prepare: ({ password: given }) => { if (st.state === 'new') { st.state = 'unlinked'; if (given) st.passwordNow = given; } return { certificate: '-----BEGIN CERTIFICATE-----\nSU5WRU5URQ==\n-----END CERTIFICATE-----\n' }; },
    unlock: ({ password: given, old }) => { if ((old || given) !== st.passwordNow) fail('password', 'Ce mot de passe n\'ouvre pas la banque.'); st.passwordNow = given; if (st.state === 'locked') st.state = 'ok'; return view(); },
    link: ({ application, password: given }) => { if (application && given !== st.passwordNow) fail('password', given ? 'Ce mot de passe n\'ouvre pas la banque.' : 'Tape ton mot de passe Cortex pour utiliser cette application.'); return ({ url: 'https://tilisy.enablebanking.com/essai', state: 'e'.repeat(43), expiresAt: Date.now() + 600e3 }); },
    finish: () => { st.state = 'ok'; return view(); },
    read: ({ fresh }) => { if (st.state === 'locked') fail('locked', LOCKED); if (!['ok', 'renew', 'expired'].includes(st.state)) fail('unlinked', "La banque n'est pas reliée."); if (fresh) st.lastRead = Date.now(); return { operations: st.operations, ...(st.waiting === undefined ? {} : { waiting: st.waiting }), lastRead: st.lastRead }; },
    remove: () => { st.state = 'new'; return view(); },
  };
  const server = net.createServer((c) => {
    let text = '';
    c.on('error', () => {});
    c.on('data', (d) => {
      text += d;
      if (!text.includes('\n')) return;
      let out;
      try {
        const { order, ...args } = JSON.parse(text);
        asked.push(order);
        if (st.answers[order]) st.answers[order](args, fail);
        if (!Object.hasOwn(ORDERS, order)) fail('order', 'Ordre inconnu.');
        out = { ok: true, result: ORDERS[order](args) };
      } catch (e) { out = { ok: false, error: { code: e.code || 'failed', message: e.message } }; }
      c.end(JSON.stringify(out) + '\n');
    });
  });
  const socket = pipe(dir, name);
  await new Promise((ok, no) => { server.once('error', no); server.listen(socket, ok); });
  return { socket, asked, set: (o) => Object.assign(st, o), close: () => new Promise((r) => server.close(r)) };
}

module.exports = { startFakeBank, OPERATIONS, pipe };
