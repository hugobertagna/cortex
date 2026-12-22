// The reminders of this PC (lib/reminders.js): which are due, the one a page is about to show (once for every
// page of this PC), and their setting. None for another device, but the application of a PC whose window shows this
// server (?app=1&tz=<its zone>, lib/reminders-app.js): it shows them itself and keeps which ones on that PC.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const remindersLib = require('../reminders');

module.exports = async function remindersRoutes(ctx) {
  const { req, res, p, q, m, NEXT, sensor, vault, broadcast, accounts, remShown, send, readBody } = ctx;
  const pcApp = Boolean(req.cortexRemote) && q.get('app') === '1';
  const forApp = (settings) => remindersLib.inZone(q.get('tz'), () => remindersLib.forVault(vault, { accounts: accounts.list(), settings }));
  // ---------- reminders of this PC (lib/reminders.js): read only, shown by the page; none for another device ----------
  if (p === '/api/reminders' && m === 'GET') {
    const settings = remindersLib.settingsOf(accounts.settings().reminders);
    if (pcApp) return send(res, 200, { app: true, settings, reminders: forApp(settings), now: new Date().toISOString() });
    if (sensor) return send(res, 200, { elsewhere: true, settings, reminders: [] }); // the window shows the server's Cortex, which has the accounts
    if (req.cortexRemote) return send(res, 200, { remote: true, settings, reminders: [] }); // no notification without a push service
    return send(res, 200, { settings, reminders: remindersLib.unshown(remindersLib.forVault(vault, { accounts: accounts.list(), settings }), remShown), now: new Date().toISOString() });
  }
  // a page is about to show one: first: false when another page (the application, a browser, another port) did
  if (p === '/api/reminders/shown' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seule la page montre les rappels." });
    if (req.cortexRemote) return send(res, 403, { error: 'Les rappels ne s\'affichent que sur le PC.' });
    try { return send(res, 200, { first: remShown.claim((await readBody(req, 1024))?.id) }); } catch (e) { return send(res, 400, { error: e.status ? e.message : 'Rappel inconnu.' }); }
  }
  if (p === '/api/reminders/settings' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle ses rappels." });
    if (req.cortexRemote && !pcApp) return send(res, 403, { error: 'Les rappels se règlent sur le PC.' });
    if (sensor) return send(res, 409, { error: 'Les rappels viennent du Cortex de ton serveur : ils se règlent dans sa page.' });
    let settings;
    try { settings = remindersLib.validate(await readBody(req, 4 * 1024), accounts.settings().reminders); } catch (e) { return send(res, 400, { error: e.message }); }
    accounts._setSetting('reminders', settings);
    broadcast({ type: 'reminders' }); // the other pages of this PC read them again
    if (pcApp) return send(res, 200, { ok: true, settings, reminders: forApp(settings) });
    return send(res, 200, { ok: true, settings, reminders: remindersLib.unshown(remindersLib.forVault(vault, { accounts: accounts.list(), settings }), remShown) });
  }
  return NEXT;
};
