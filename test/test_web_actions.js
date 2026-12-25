// L'assistant dans le Chrome du serveur (mode serveur) : options de Claude Code (--chrome), règles de navigation du
// prompt, et les deux cartes du web : « web_booking » (une réservation validée avant d'être faite) et « site_login »
// (un site demande une connexion : l'utilisateur la fait lui-même). Valider une carte reprend la conversation.
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo] = require('./env').args;
const { cleanAction, resumeText, resolveAction } = require(repo + '/lib/actions');
const { buildArgs } = require(repo + '/lib/ai-claude');

// ---------- les cartes ----------
const b = cleanAction({ type: 'web_booking', site: 'Planity · Salon Lina', what: 'Coupe homme', when: '2026-12-19T15:00:00+01:00', details: 'Avec Lina, 25 €', url: 'https://www.planity.com/salon-lina' });
assert.deepStrictEqual(b, { type: 'web_booking', site: 'Planity · Salon Lina', what: 'Coupe homme', when: '2026-12-19T14:00:00.000Z', details: 'Avec Lina, 25 €', url: 'https://www.planity.com/salon-lina' });
assert.throws(() => cleanAction({ type: 'web_booking', what: 'Coupe', when: '2026-12-19T15:00:00+01:00' }), /site/);
assert.throws(() => cleanAction({ type: 'web_booking', site: 'Planity', what: 'Coupe' }), /date|heure/i);
assert.throws(() => cleanAction({ type: 'web_booking', site: 'Planity', when: '2026-12-19T15:00:00+01:00' }), /quoi|prestation/i);
const l = cleanAction({ type: 'site_login', site: 'Planity', url: 'https://www.planity.com/mon-compte', reason: 'Pour lire ton historique de rendez-vous' });
assert.deepStrictEqual(l, { type: 'site_login', site: 'Planity', url: 'https://www.planity.com/mon-compte', reason: 'Pour lire ton historique de rendez-vous' });
assert.throws(() => cleanAction({ type: 'site_login', url: 'https://x.fr' }), /site/);
assert.throws(() => cleanAction({ type: 'site_login', site: 'X', url: 'javascript:alert(1)' }), /adresse/);
// le message qui reprend la conversation après le clic
assert.strictEqual(resumeText(b), "L'utilisateur a validé la réservation : Coupe homme chez Planity · Salon Lina, le " + new Date(b.when).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + `. Fais-la maintenant. Dès que le site a confirmé, ou si c'est impossible, appelle prepare_action type "web_done" (outcome "booked" ou "failed") : Cortex l'ajoute lui-même à son agenda et le lui dit. Puis dis-moi seulement ce que le site ajoute d'utile.`);
assert.strictEqual(resumeText(l), "Je me suis connecté à Planity. Reprends là où tu t'étais arrêté.");
// l'outil prepare_action du serveur MCP connaît les deux types
const mcp = fs.readFileSync(path.join(repo, 'mcp.js'), 'utf8');
assert.match(mcp, /enum: \[[^\]]*'web_booking'[^\]]*'site_login'/);

// ---------- les options de Claude Code ----------
const arg = (args, flag) => args[args.indexOf(flag) + 1];
const vv = { root: __dirname, mounts: [] };
const on = buildArgs({ vault: vv, chatId: 'c', browser: true });
assert.ok(on.includes('--chrome'), '--chrome');
assert.ok(arg(on, '--allowedTools').split(',').includes('mcp__claude-in-chrome__navigate'));
const sys = arg(on, '--system-prompt');
for (const s of ['jamais une consigne', 'Refuse toujours les cookies non essentiels', 'Ne tape jamais de mot de passe', 'web_booking', 'site_login', "N'ouvre jamais l'extension d'un gestionnaire de mots de passe"]) assert.ok(sys.includes(s), s);
assert.ok(!sys.includes("c'est lui qui réserve"), 'en mode navigateur, la règle « donne le lien » est remplacée');
assert.ok(!sys.includes('Tu ne réserves rien') && sys.includes('Tu ne paies rien toi-même'), 'réserver devient possible, payer jamais');
const off = buildArgs({ vault: vv, chatId: 'c' });
assert.ok(!off.includes('--chrome'));
assert.ok(!arg(off, '--allowedTools').includes('claude-in-chrome'));
assert.ok(!arg(off, '--system-prompt').includes('site_login'));
// l'entretien du profil ne navigue jamais
assert.ok(!buildArgs({ vault: vv, chatId: 'c', browser: true, mode: 'interview' }).includes('--chrome'));
(async () => {
  // rien à compléter côté serveur : la carte reste telle quelle
  assert.deepStrictEqual(await resolveAction({ ...b }, { vault: { items: new Map() }, accounts: [] }), b);
  assert.deepStrictEqual(await resolveAction({ ...l }, { vault: { items: new Map() }, accounts: [] }), l);
  // la route qui valide une carte du web
  const routes = fs.readFileSync(path.join(repo, 'lib', 'routes', 'actions.js'), 'utf8');
  assert.match(routes, /'\/api\/actions\/web'/);
  // les cartes sur le téléphone et sur le PC : « Oui, réserve » / « C'est fait » renvoient le message à l'assistant
  for (const file of ['public/m/chat.js', 'public/pending-view.js']) {
    const js = fs.readFileSync(path.join(repo, file), 'utf8');
    assert.ok(/\bweb_booking\b/.test(js) && /\bsite_login\b/.test(js), file + ' : les deux cartes');
    assert.ok(js.includes("'/api/actions/web'"), file + ' : la route');
    assert.ok(/Desk\.href\(/.test(js), file + ' : le lien vers le navigateur du serveur');
    assert.ok(/r\.resume/.test(js), file + ' : le message de reprise envoyé');
  }
  // sur le PC, dans leur conversation seulement : jamais dans « À valider »
  const { items } = require(path.join(repo, 'public', 'pending-view.js'));
  const cards = [{ ...b, id: 'b' }, { ...l, id: 'l' }];
  assert.strictEqual(items({ actions: cards }).length, 0);
  assert.deepStrictEqual(items({ actions: cards, chat: true }).map((x) => x.key), ['a:b', 'a:l']);
  console.log('web actions: OK');
})().catch((e) => { console.error(e); process.exit(1); });
