// Mail and calendar accounts (lib/accounts.js): added, renewed, shared between PCs, the Microsoft and Google
// sign-ins, Google Drive (read only), the attachments of a mail, a sync asked, and the agenda.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { eventsBetween } = require('../items');

module.exports = async function accountsRoutes(ctx) {
  const { req, res, p, q, m, NEXT, vault, accounts, remoteAuth, send, readBody, masterKey } = ctx;
  // ---------- accounts and agenda ----------
  if (p === '/api/accounts' && m === 'GET') return send(res, 200, accounts.list());
  if (p === '/api/accounts' && m === 'POST') {
    const b = await readBody(req, 64 * 1024);
    try { return send(res, 200, await accounts.add(b)); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/accounts' && m === 'DELETE') return send(res, 200, { ok: accounts.remove(q.get('id')) });
  // a new app password (Gmail, iCloud) or iCal link for an account that no longer syncs, typed by the user
  if (p === '/api/accounts/renew' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur change le mot de passe ou le lien d'un compte." });
    const { id, value } = await readBody(req, 64 * 1024);
    try { return send(res, 200, await accounts.renew(String(id || ''), value)); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/accounts/settings' && m === 'GET') return send(res, 200, accounts.settings());
  // the same accounts on every PC: encrypted in the vault with the user's passphrase
  if (p === '/api/accounts/share' && m === 'GET') return send(res, 200, await accounts.shareStatus());
  if (p === '/api/accounts/share' && m === 'POST') {
    const { action, passphrase } = await readBody(req, 16 * 1024);
    try {
      // the passphrase is the Cortex password: it also opens this PC to the user's other devices
      // (the gate of server.js refuses this route to another device and to the assistant: PC_ONLY); a failure is said
      // mode serveur : la clé des secrets (lib/master-key.js) est enveloppée par ce même mot de passe ; elle doit être
      // ouverte pour le suivre, sinon plus aucune connexion après un redémarrage
      if (masterKey && action !== 'forget' && !masterKey.unlocked) return send(res, 423, { error: 'Cortex est verrouillé : connecte-toi (ou scripts/remote-2fa.js) avant de changer le mot de passe.' });
      const sync = async (st) => {
        if (masterKey) await masterKey.rewrap(String(passphrase || ''));
        await remoteAuth.setPassword(String(passphrase || ''));
        return st;
      };
      if (action === 'enable' || action === 'reset') return send(res, 200, await sync(await accounts.shareEnable(String(passphrase || ''), { reset: action === 'reset' })));
      if (action === 'unlock') return send(res, 200, await sync(await accounts.shareUnlock(String(passphrase || ''))));
      if (action === 'forget') { accounts.shareForget(); return send(res, 200, await accounts.shareStatus()); }
      return send(res, 400, { error: 'Action inconnue' });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  // Outlook: device code sign-in; the page shows the code, the user signs in on Microsoft's site
  if (p === '/api/accounts/microsoft' && m === 'POST') {
    const { clientId, label } = await readBody(req);
    try { return send(res, 200, await accounts.startMicrosoft({ clientId, label })); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/accounts/microsoft' && m === 'GET') {
    const f = accounts.flowStatus(q.get('flow'));
    return f ? send(res, 200, f) : send(res, 404, { error: 'Connexion introuvable' });
  }
  if (p === '/api/accounts/microsoft/cancel' && m === 'POST') { const { flowId } = await readBody(req); accounts.cancelFlow(flowId); return send(res, 200, { ok: true }); }
  // Google Drive / Agenda: the user signs in on Google's page, which answers to this PC (127.0.0.1), or, from another
  // device (the phone, on the server), to the server itself: https://<its address>/oauth/google (lib/google.js)
  if (p === '/api/accounts/google' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche un compte." });
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    if (req.cortexRemote && !/^[a-z0-9.-]+(:\d+)?$/.test(host)) return send(res, 400, { error: 'Adresse du serveur inconnue.' });
    const redirectUri = req.cortexRemote ? `https://${host}/oauth/google` : null;
    const { client, label, mine, account, what } = await readBody(req, 64 * 1024);
    try { return send(res, 200, await accounts.startGoogle({ client, label, mine: mine === undefined ? undefined : Boolean(mine), account: account ? String(account) : undefined, what: [].concat(what || 'drive').join(',').split(/[\s,]+/).filter((x) => ['all', 'mail', 'calendar', 'drive'].includes(x)).join(',') || 'drive', redirectUri })); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/accounts/google' && m === 'GET') {
    const f = accounts.flowStatus(q.get('flow'));
    return f ? send(res, 200, f) : send(res, 404, { error: 'Connexion introuvable' });
  }
  if (p === '/api/accounts/google/cancel' && m === 'POST') { const { flowId } = await readBody(req); accounts.cancelFlow(flowId); return send(res, 200, { ok: true }); }
  // Google searches its own index; the text of a file is fetched only when someone asks for that file
  if (p === '/api/drive/search' && m === 'GET') {
    try { return send(res, 200, await accounts.driveSearch(q.get('q') || '', { limit: Number(q.get('limit')) || 20 })); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/drive/also' && m === 'GET') { // what the assistant's search adds from Google Drive: never an error
    return send(res, 200, { results: await accounts.driveAlso(q.get('q') || '', { folder: q.get('folder') || null, limit: Number(q.get('limit')) || 8 }) });
  }
  if (p === '/api/drive/read' && m === 'POST') {
    const { id, fileId, account, offset, max, query } = await readBody(req);
    try { return send(res, 200, await accounts.driveRead({ id, fileId, account, offset, max, query })); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  // a mail's attachment, fetched from the mailbox when someone asks for it: its text (the page, the assistant),
  // or the file put in the notes (the user's click only)
  if (p === '/api/mail/attachment/read' && m === 'POST') {
    const { id, n, name, offset, max, query } = await readBody(req);
    try { return send(res, 200, await accounts.attachmentRead({ id, n, name, offset, max, query })); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/mail/attachment/save' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne range pas de fichier dans les notes : il le propose à l'utilisateur." });
    const { id, n, name } = await readBody(req);
    try { return send(res, 200, await accounts.attachmentSave({ id, n, name })); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/accounts/sync' && m === 'POST') {
    const { id } = await readBody(req);
    accounts.sync(String(id || '')).catch(() => {});
    return send(res, 200, { ok: true });
  }
  if (p === '/api/agenda' && m === 'GET') {
    try { return send(res, 200, eventsBetween(vault, q.get('from'), q.get('to') || q.get('from'), q.get('q') || '')); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  return NEXT;
};
