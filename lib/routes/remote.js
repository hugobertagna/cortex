// Mode serveur (lib/remote.js): the Cortex password, on/off, sign-out. The gate of server.js refuses the
// password and on/off to another device before any route is asked.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { sessionCookie, clientKey } = require('../remote');

const passkeys = require('../passkeys');
const pendingKeys = new Map(); // session -> { challenge, expires } : un enregistrement de clé d'accès en cours

module.exports = async function remoteRoutes(ctx) {
  const { req, res, p, m, NEXT, REMOTE_ON, accounts, remoteAuth, masterKey, onedrive, odMount, odFile, odRead, send, readBody, vault, listMounts, deducer, backup, push, invite } = ctx;
  // la bienvenue d'une personne invitée (lib/invite.js, public/bienvenue.js) : sans session, avec le jeton du lien
  if (p.startsWith('/api/invite/') && m === 'POST') {
    if (req.headers['x-cortex'] !== '1') return send(res, 403, { error: 'Missing X-Cortex header' });
    const b = await readBody(req, 8192);
    if (!invite || !invite.check(b.token)) return send(res, 403, { error: "Ce lien d'invitation n'est plus valable : demande-en un nouveau." });
    try {
      if (p === '/api/invite/check') return send(res, 200, { ok: true, user: remoteAuth.status().user || null });
      // identifiant et mot de passe : la clé des secrets naît avec ce mot de passe ; puis un code à 6 chiffres à régler
      if (p === '/api/invite/setup') {
        const pw = String(b.password || '');
        if (pw.length < 12) throw new Error('Le mot de passe doit faire au moins 12 caractères.');
        if (masterKey && !masterKey.unlocked) {
          try { await masterKey.unlock(pw); } catch { throw new Error('Recommence avec le même mot de passe que la première fois.'); }
        }
        remoteAuth.setUser(b.user);
        await remoteAuth.setPassword(pw);
        const secret = await remoteAuth.totpStart();
        return send(res, 200, { secret, uri: require('../totp').uri(secret, remoteAuth.status().user || 'cortex') });
      }
      if (p === '/api/invite/totp') {
        const recovery = await remoteAuth.totpConfirm(b.code);
        invite.done(); // le lien ne sert plus : la connexion normale prend le relais
        return send(res, 200, { recovery });
      }
    } catch (e) { return send(res, 400, { error: e.message }); }
    return send(res, 404, { error: 'Inconnu' });
  }
  // les notifications du téléphone (lib/push.js) : abonnement, et ce que le service worker affiche
  if (p === '/api/push' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle les notifications." });
    if (!push) return send(res, 404, { error: 'Les notifications viennent du serveur.' });
    return send(res, 200, { key: push.publicKey, devices: push.count });
  }
  if (p === '/api/push/subscribe' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle les notifications." });
    if (!push) return send(res, 404, { error: 'Les notifications viennent du serveur.' });
    const b = await readBody(req, 16 * 1024);
    try { push.subscribe(b.subscription, b.label); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    return send(res, 200, { ok: true, devices: push.count });
  }
  if (p === '/api/push/unsubscribe' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle les notifications." });
    if (!push) return send(res, 404, { error: 'Les notifications viennent du serveur.' });
    push.unsubscribe(String((await readBody(req, 16 * 1024)).endpoint || ''));
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push/state' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle les notifications." });
    if (!push) return send(res, 404, { error: 'Les notifications viennent du serveur.' });
    return send(res, 200, { on: push.has(String((await readBody(req, 16 * 1024)).endpoint || '')) });
  }
  if (p === '/api/push/pending' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle les notifications." });
    if (!push) return send(res, 404, { error: 'Les notifications viennent du serveur.' });
    return send(res, 200, { items: push.pending(String((await readBody(req, 16 * 1024)).endpoint || '')) });
  }
  if (p === '/api/push/test' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle les notifications." });
    if (!push) return send(res, 404, { error: 'Les notifications viennent du serveur.' });
    return send(res, 200, await push.notify({ title: 'Cortex', body: 'Les notifications marchent : le serveur te préviendra ici.', tag: 'test' }));
  }
  // ce que voit ce Cortex (le téléphone, menu ⋯ → Ce que voit Cortex) : verrouillé ou non, les notes, chaque compte
  // et sa dernière synchronisation, la copie des notes par OneDrive, les dossiers branchés (ceux d'un autre PC compris)
  if (p === '/api/sources' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde l'état de Cortex." });
    const d = deducer?.status?.() || null;
    return send(res, 200, {
      server: process.env.CORTEX_SERVER === '1', locked: masterKey ? !masterKey.unlocked : false, keep: masterKey ? masterKey.kept : undefined,
      notes: vault?.notes?.size || 0,
      accounts: accounts.list().map((a) => ({ label: a.label, kind: a.typeLabel, lastSync: a.lastSync, mails: a.mails, events: a.events, files: a.files, count: a.count, error: a.error || null })),
      onedrive: onedrive ? onedrive.status() : null,
      onedriveMount: odMount ? odMount.status() : null,
      mounts: (listMounts ? listMounts() : []).map((x) => ({ label: x.label || x.name, here: x.exists !== false, machine: x.machine || null, files: x.notes || 0 })),
      backup: backup ? backup.status() : null,
      mailReading: d ? { enabled: Boolean(d.enabled), elsewhere: Boolean(d.elsewhere), lastRun: d.lastRun || null, seen: d.seen || 0, error: d.error || null } : null,
    });
  }
  // ---------- mode serveur (lib/remote.js): réglé depuis ce PC seulement (la porte d'entrée refuse ailleurs) ----------
  if (p === '/api/remote' && m === 'GET') return send(res, 200, { ...remoteAuth.status(), active: REMOTE_ON, remote: req.cortexRemote, account: await accounts.shareStatus(), locked: masterKey ? !masterKey.unlocked : undefined, keep: masterKey ? masterKey.kept : undefined });
  // compte Cortex : UN mot de passe, qui chiffre les comptes partagés entre PC et ouvre l'accès à distance
  if (p === '/api/remote/password' && m === 'POST') {
    const { password, reset } = await readBody(req, 4096);
    const pw = String(password || '');
    try {
      if (pw.length < 12) throw new Error('Le mot de passe Cortex doit faire au moins 12 caractères.');
      // mode serveur : la clé des secrets s'ouvre d'abord (les comptes partagés en ont besoin pour leur propre clé)
      if (masterKey && !masterKey.unlocked) {
        if (reset) masterKey.forget(); // repartir de zéro : les secrets d'avant deviennent illisibles
        // comptes déjà partagés depuis les PC : le mot de passe est vérifié AVANT de créer la clé (jamais enveloppée
        // par un mot de passe refusé) ; une clé qui existe déjà le vérifie elle-même
        else if (!masterKey.exists && require('../share').read(accounts.vault.root)) {
          try { accounts.shareVerify(pw); } catch { throw new Error("Ce n'est pas ton mot de passe Cortex (celui de tes comptes partagés sur tes PC)."); }
        }
        await masterKey.unlock(pw);
      }
      const st = await accounts.shareStatus();
      // mode serveur : le fichier des comptes partagés vient des PC (par OneDrive) ; le serveur l'ouvre, ne le crée
      // jamais (réglé avant la synchro, il en ferait un vide qui remplacerait le leur)
      if (masterKey && !st.enabled) { /* pas encore arrivé : ouvert à la prochaine connexion */ }
      else if (reset || !st.enabled) await accounts.shareEnable(pw, { reset: Boolean(reset) });
      else if (!st.unlocked) await accounts.shareUnlock(pw);
      else {
        try { accounts.shareVerify(pw); } catch { throw new Error("Ce n'est pas ton mot de passe Cortex (celui de tes comptes partagés). Oublié ? Repars de zéro depuis ce PC."); }
      }
      if (masterKey?.unlocked) await masterKey.rewrap(pw); // le mot de passe vérifié : la clé des secrets le suit
      await remoteAuth.setPassword(pw);
      return send(res, 200, { ...remoteAuth.status(), account: await accounts.shareStatus() });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  // « Rester déverrouillé après un redémarrage » (mode serveur) : choisi depuis le téléphone, Cortex déverrouillé
  if (p === '/api/remote/keep' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit si son serveur reste déverrouillé." });
    if (!masterKey) return send(res, 404, { error: 'Seulement sur le serveur.' });
    const { on } = await readBody(req, 1024);
    if (on === true && !masterKey.unlocked) return send(res, 423, { error: "Cortex est verrouillé : connecte-toi d'abord." });
    masterKey.keep(on === true);
    return send(res, 200, { keep: masterKey.kept });
  }
  // mode serveur, après un redémarrage : déverrouiller la clé des secrets depuis le serveur lui-même (tunnel SSH)
  if (p === '/api/remote/unlock' && m === 'POST') {
    const { password } = await readBody(req, 4096);
    if (!(await remoteAuth.checkPassword(password))) return send(res, 401, { error: 'Mot de passe incorrect.' });
    if (masterKey && !masterKey.unlocked) { await masterKey.unlock(password); accounts.syncAll().catch(() => {}); }
    return send(res, 200, { locked: masterKey ? !masterKey.unlocked : undefined });
  }
  // clé d'accès : ajoutée depuis l'appareil connecté (l'adresse ts.net), mot de passe redemandé, jamais par l'assistant
  if (p === '/api/remote/passkey/options' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute une clé d'accès." });
  }
  if (p === '/api/remote/passkey' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute une clé d'accès." });
  }
  if ((p === '/api/remote/passkey/options' || p === '/api/remote/passkey') && m === 'POST') {
    const sid = remoteAuth.session(sessionCookie(req));
    if (!sid) return send(res, 401, { error: 'Connecte-toi depuis l\'appareil qui gardera la clé.' });
    const b = await readBody(req, 65536);
    if (p === '/api/remote/passkey/options') {
      let good = false;
      try { good = await remoteAuth.checkPassword(b.password, clientKey(req)); } catch (e) { return send(res, e.status || 429, { error: e.message }); }
      if (!good) return send(res, 401, { error: 'Mot de passe incorrect.' });
      const st = remoteAuth.status();
      const opts = await passkeys.registrationOptions(st.user || 'cortex', remoteAuth.state.passkeys, req);
      pendingKeys.set(sid, { challenge: opts.challenge, expires: Date.now() + 5 * 60_000 });
      return send(res, 200, opts);
    }
    const pend = pendingKeys.get(sid);
    pendingKeys.delete(sid);
    const key = pend && pend.expires > Date.now() ? await passkeys.verifyRegistration(b.response, pend.challenge, req) : null;
    if (!key) return send(res, 400, { error: "Clé d'accès refusée : recommence." });
    remoteAuth.addPasskey({ ...key, name: b.name });
    return send(res, 200, remoteAuth.status());
  }
  // la vue du Chrome du serveur (/bureau) : le mot de passe de x11vnc, pour une session (la porte d'entrée l'a
  // vérifiée), jamais pour l'assistant
  if (p === '/api/desktop' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ouvre le navigateur du serveur." });
    if (!masterKey) return NEXT; // mode serveur seulement
    const file = process.env.CORTEX_VNC_PASSFILE || require('path').join(require('os').homedir(), '.cortex', 'vncpass');
    try { return send(res, 200, { password: require('fs').readFileSync(file, 'utf8').trim() }); } catch { return send(res, 404, { error: 'Vue du navigateur pas installée sur ce serveur.' }); }
  }
  // synchro OneDrive du serveur : l'état, et le réglage (depuis le serveur lui-même : PC_ONLY)
  if (p === '/api/onedrive-sync' && onedrive) {
    if (m === 'GET') { const j = odRead(); return send(res, 200, { configured: Boolean(j), remotePath: j?.remotePath || null, ...onedrive.status() }); }
    if (m === 'POST') {
      const b = await readBody(req, 65536);
      let tok;
      try { tok = JSON.parse(b.token); } catch { /* */ }
      if (!tok?.refresh_token) return send(res, 400, { error: "Jeton OneDrive invalide : colle tout ce qu'affiche « rclone authorize onedrive » entre les accolades." });
      const remotePath = String(b.remotePath || '').replace(/^\/+|\/+$/g, '');
      if (!remotePath || remotePath.includes('..') || !b.driveId) return send(res, 400, { error: 'Dossier OneDrive ou identifiant du Drive manquant.' });
      const S = require('../secrets');
      try {
        S.writePrivate(odFile, JSON.stringify({ remotePath, secret: await S.protect(JSON.stringify({ token: JSON.stringify(tok), driveId: String(b.driveId), driveType: String(b.driveType || 'personal') })) }));
      } catch (e) { return send(res, e.code === 'LOCKED' ? 423 : 400, { error: e.message }); }
      onedrive.reset();
      onedrive.runOnce().catch(() => {});
      return send(res, 200, { configured: true, remotePath });
    }
  }
  if (p === '/api/remote/user' && m === 'POST') {
    try { remoteAuth.setUser((await readBody(req, 4096)).user); return send(res, 200, remoteAuth.status()); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  // code à 6 chiffres : {} → un secret neuf à mettre dans l'appli d'authentification ; { code } → confirmé, avec les
  // 10 codes de récupération (montrés une seule fois)
  if (p === '/api/remote/totp' && m === 'POST') {
    const { code } = await readBody(req, 4096);
    try {
      if (code == null) { const secret = await remoteAuth.totpStart(); return send(res, 200, { secret, uri: require('../totp').uri(secret, remoteAuth.status().user || 'cortex') }); }
      return send(res, 200, { recovery: await remoteAuth.totpConfirm(code) });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/remote/enable' && m === 'POST') { remoteAuth.setEnabled((await readBody(req)).enabled === true); return send(res, 200, { ...remoteAuth.status(), active: REMOTE_ON, restart: remoteAuth.status().enabled !== REMOTE_ON }); }
  if (p === '/api/remote/logout' && m === 'POST') {
    remoteAuth.logout(sessionCookie(req));
    res.setHeader('Set-Cookie', 'cortex_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return send(res, 200, { ok: true });
  }
  return NEXT;
};
