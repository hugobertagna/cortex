// Mode serveur (lib/remote.js): the Cortex password, on/off, sign-out. The gate of server.js refuses the
// password and on/off to another device before any route is asked.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { sessionCookie } = require('../remote');
const phoneSetup = require('../phone-setup');

module.exports = async function remoteRoutes(ctx) {
  const { req, res, p, m, NEXT, REMOTE_ON, remoteOn, PORT, accounts, remoteAuth, send, readBody } = ctx;
  // ---------- mode serveur (lib/remote.js): réglé depuis ce PC seulement (la porte d'entrée refuse ailleurs) ----------
  if (p === '/api/remote' && m === 'GET') {
    // the list of the devices: for this PC only, never for another device nor for the assistant
    const mine = !req.cortexRemote && !req.headers['x-cortex-chat'];
    return send(res, 200, { ...remoteAuth.status(), active: REMOTE_ON, remote: req.cortexRemote, account: await accounts.shareStatus(), ...(mine ? { devices: remoteAuth.devices() } : {}) });
  }
  // compte Cortex : UN mot de passe, qui chiffre les comptes partagés entre PC et ouvre l'accès à distance
  if (p === '/api/remote/password' && m === 'POST') {
    const { password, reset } = await readBody(req, 4096);
    const pw = String(password || '');
    try {
      if (pw.length < 12) throw new Error('Le mot de passe Cortex doit faire au moins 12 caractères.');
      const st = await accounts.shareStatus();
      if (reset || !st.enabled) await accounts.shareEnable(pw, { reset: Boolean(reset) });
      else if (!st.unlocked) await accounts.shareUnlock(pw);
      else {
        try { accounts.shareVerify(pw); } catch { throw new Error("Ce n'est pas ton mot de passe Cortex (celui de tes comptes partagés). Oublié ? Repars de zéro depuis ce PC."); }
      }
      await remoteAuth.setPassword(pw);
      return send(res, 200, { ...remoteAuth.status(), account: await accounts.shareStatus() });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  // applied at once (the gate of server.js reads it at each request): no restart
  if (p === '/api/remote/enable' && m === 'POST') {
    remoteAuth.setEnabled((await readBody(req)).enabled === true);
    return send(res, 200, { ...remoteAuth.status(), active: remoteOn(), remote: false, account: await accounts.shareStatus(), devices: remoteAuth.devices() });
  }
  // the steps to put Cortex on a phone (lib/phone-setup.js): PC_ONLY, it asks Tailscale its state on this PC
  if (p === '/api/remote/setup' && m === 'GET') return send(res, 200, await phoneSetup.setup({ port: PORT, status: { ...remoteAuth.status(), enabled: remoteOn() } }));
  // déconnecter un appareil, ou tous (PC_ONLY : ce PC seulement)
  if (p === '/api/remote/revoke' && m === 'POST') {
    const b = await readBody(req, 4096);
    const n = b.all === true ? remoteAuth.revokeAll() : remoteAuth.revoke(b.key);
    if (!n && b.all !== true) return send(res, 404, { error: "Cet appareil n'est plus connecté." });
    return send(res, 200, { ...remoteAuth.status(), active: REMOTE_ON, remote: false, account: await accounts.shareStatus(), devices: remoteAuth.devices(), closed: n });
  }
  if (p === '/api/remote/logout' && m === 'POST') {
    remoteAuth.logout(sessionCookie(req));
    res.setHeader('Set-Cookie', 'cortex_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return send(res, 200, { ok: true });
  }
  return NEXT;
};
