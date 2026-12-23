// Le carnet de santé (lib/health.js) : chaque élément (comptes, synchro des notes, Claude, sauvegarde, OneDrive
// monté, relais du PC, mise à jour, disque) en vert / orange / rouge, rouge d'abord ; lignes « serveur » pour le
// propriétaire seulement ; push une fois par panne.
/* global $, CortexHealth, loadHealth, healthShow -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const health = require(repo + '/lib/health');

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('Chromium sauté : ' + why);
};
const H = 3600e3;
const now = Date.parse('2026-12-16T10:00:00Z');
const by = (items, id) => items.find((i) => i.id === id);

(async () => {
  // ---------- évaluation ----------
  {
    const ev = (inputs) => health.evaluate({ owner: true, ...inputs }, now);
    assert.strictEqual(by(ev({ backup: { last: now - 37 * H, error: null } }), 'backup').level, 'bad', 'sauvegarde de plus de 36 h');
    assert.strictEqual(by(ev({ backup: { last: now - 20 * H, error: null } }), 'backup').level, 'ok');
    assert.strictEqual(by(ev({ backup: { last: now - 1 * H, error: 'disque plein' } }), 'backup').level, 'bad');
    assert.strictEqual(by(ev({ backup: { last: null, error: null } }), 'backup').level, 'warn', 'pas encore de sauvegarde');

    assert.strictEqual(by(ev({ disk: { free: 10, total: 100 } }), 'disk').level, 'warn');
    assert.strictEqual(by(ev({ disk: { free: 4, total: 100 } }), 'disk').level, 'bad');
    assert.strictEqual(by(ev({ disk: { free: 50, total: 100 } }), 'disk').level, 'ok');

    const guest = health.evaluate({ owner: false, disk: { free: 1, total: 100 }, mount: { mounted: true, since: now, error: null }, update: { at: now, result: 'ok' } }, now);
    assert.ok(!guest.some((i) => i.scope === 'server'), 'un invité ne voit aucune ligne du serveur');
    assert.ok(ev({ disk: { free: 1, total: 100 } }).every((i) => i.scope === 'server'), 'disque = serveur');

    assert.ok(!by(ev({ claude: { installed: false, loggedIn: false } }), 'claude'), 'Claude absent : pas de ligne');
    const cl = by(ev({ claude: { installed: true, loggedIn: false } }), 'claude');
    assert.strictEqual(cl.level, 'bad'); assert.strictEqual(cl.action, 'claude');
    assert.ok(!by(ev({ claude: { installed: true, loggedIn: false, never: true } }), 'claude'), 'jamais connecté dans Cortex : pas une panne');
    assert.strictEqual(by(ev({ claude: { installed: true, loggedIn: true } }), 'claude').level, 'ok');

    assert.strictEqual(by(ev({ update: { at: now, result: 'rollback', from: 'a', to: 'b' } }), 'update').level, 'warn');
    assert.strictEqual(by(ev({ update: { at: now, result: 'ok', from: 'a', to: 'b' } }), 'update').level, 'ok');
    assert.strictEqual(by(ev({ update: { at: now, result: 'waiting', from: 'a', to: 'b' } }), 'update').level, 'warn');

    const accs = [
      { id: 'g1', type: 'gmail', label: 'Gmail', lastSync: now - 30 * H, relogin: true },
      { id: 'c1', type: 'caldav', label: 'iCloud', lastSync: now - 600e3 },
      { id: 'i1', type: 'ics', label: 'Lien', shownBy: 'Google' },
    ];
    const a = ev({ accounts: accs });
    assert.strictEqual(by(a, 'account:g1').level, 'bad'); assert.strictEqual(by(a, 'account:g1').action, 'reconnect');
    assert.strictEqual(by(a, 'account:c1').level, 'ok');
    assert.ok(!by(a, 'account:i1'), 'un lien iCal caché derrière Google : pas de ligne');
    assert.ok(a.every((i) => i.scope === 'own'));

    // deux comptes du même nom (deux Google Agenda, deux Google Drive) : l'adresse dit lequel ; un nom seul, ou qui la porte déjà, reste tel quel
    const twins = ev({ accounts: [
      { id: 'a1', type: 'gcal', label: 'Google Agenda', user: 'un@gmail.com', lastSync: now },
      { id: 'a2', type: 'gcal', label: 'Google Agenda', user: 'deux@gmail.com', lastSync: now },
      { id: 'd1', type: 'google', label: 'Google Drive', user: 'un@gmail.com', lastSync: now },
      { id: 'm1', type: 'gmail', label: 'Gmail un@gmail.com', user: 'un@gmail.com', lastSync: now },
      { id: 'm2', type: 'gmail', label: 'Gmail un@gmail.com', user: 'un@gmail.com', lastSync: now },
      { id: 'x1', type: 'ics', label: 'Lien', lastSync: now }, { id: 'x2', type: 'ics', label: 'Lien', lastSync: now },
    ] });
    assert.strictEqual(by(twins, 'account:a1').label, 'Google Agenda un@gmail.com');
    assert.strictEqual(by(twins, 'account:a2').label, 'Google Agenda deux@gmail.com');
    assert.strictEqual(by(twins, 'account:d1').label, 'Google Drive', 'un seul compte de ce nom : rien à ajouter');
    assert.strictEqual(by(twins, 'account:m1').label, 'Gmail un@gmail.com', "l'adresse déjà dans le nom n'est pas redite");
    assert.strictEqual(by(twins, 'account:x1').label, 'Lien', 'sans adresse connue, le nom reste');

    assert.strictEqual(by(ev({ sync: { lastSync: now - 1 * H, error: 'réseau' } }), 'sync').level, 'ok', 'panne passagère');
    assert.strictEqual(by(ev({ sync: { lastSync: now - 3 * H, error: 'réseau' } }), 'sync').level, 'bad');

    // ---------- les relais par l'appli (lib/relay.js) : une ligne par PC et par copie ----------
    {
      const DAY = 24 * H;
      const pcs = [
        { id: 'p1', name: 'PC-MAISON', first: now - 9 * DAY, last: now, stopped: false, onedrive: { ECOLE: { at: now - 60e3, ok: true, detail: '' } }, outlook: { at: now - 2 * DAY, ok: true, detail: '', addresses: ['a@e.fr'] } },
        { id: 'p2', name: 'PC-ECOLE', first: now - 9 * DAY, last: now, stopped: false, onedrive: { ECOLE: { at: now - 60e3, ok: false, detail: 'disque plein' } }, outlook: { at: now - 60e3, ok: true, detail: 'Outlook fermé', addresses: [] } },
        { id: 'p3', name: 'PC-TELE', first: now - 9 * DAY, last: now - 5 * DAY, stopped: true, onedrive: { ECOLE: { at: now - 5 * DAY, ok: true } }, outlook: null },
        { id: 'p4', name: 'PC-NEUF', first: now - 60e3, last: now, stopped: false, onedrive: { ECOLE: { at: null, ok: null, detail: '' } }, outlook: null },
      ];
      const old = { ecole: { at: now - 3 * DAY, pc: 'VIEUX', ok: true, detail: '' }, outlook: { at: now - 3 * DAY, pc: 'VIEUX', ok: true, detail: '' } };
      const h = ev({ owner: true, pcs, relays: old });
      assert.strictEqual(by(h, 'relay:p1:onedrive:ECOLE').level, 'ok'); assert.strictEqual(by(h, 'relay:p1:onedrive:ECOLE').label, "OneDrive de l'école · PC-MAISON");
      assert.strictEqual(by(h, 'relay:p1:onedrive:ECOLE').scope, 'server');
      assert.strictEqual(by(h, 'relay:p1:outlook').level, 'warn', "silencieux depuis plus d'un jour"); assert.match(by(h, 'relay:p1:outlook').text, /PC-MAISON/); assert.strictEqual(by(h, 'relay:p1:outlook').label, 'Outlook · PC-MAISON');
      assert.strictEqual(by(h, 'relay:p2:onedrive:ECOLE').level, 'bad'); assert.match(by(h, 'relay:p2:onedrive:ECOLE').text, /disque plein/);
      assert.strictEqual(by(h, 'relay:p2:outlook').level, 'warn'); assert.match(by(h, 'relay:p2:outlook').text, /Outlook est fermé/);
      assert.ok(!h.some((i) => i.id.startsWith('relay:p3')), 'un PC arrêté : aucune ligne');
      assert.strictEqual(by(h, 'relay:p4:onedrive:ECOLE').level, 'ok', "activé à l'instant, pas encore passé : pas une alerte"); assert.match(by(h, 'relay:p4:onedrive:ECOLE').text, /premier passage/);
      assert.ok(!by(h, 'relay:ecole') && !by(h, 'relay:outlook'), "l'ancien signal disparaît dès qu'un PC relaie par l'appli");
      // un seul PC relaie les fichiers : l'ancien signal d'Outlook reste
      const h2 = ev({ owner: true, pcs: [pcs[3]], relays: old });
      assert.ok(!by(h2, 'relay:ecole')); assert.ok(by(h2, 'relay:outlook'));
      assert.ok(by(ev({ owner: true, pcs: [pcs[2]], relays: old }), 'relay:ecole'), 'un PC arrêté ne cache rien');
      assert.ok(by(ev({ owner: true, relays: old }), 'relay:ecole'), 'sans PC : comme avant');
      assert.ok(!ev({ owner: false, pcs }).some((i) => i.id.startsWith('relay:')), 'propriétaire seulement');
      // deux organismes : le nom de chacun
      const two = ev({ owner: true, pcs: [{ ...pcs[0], onedrive: { ECOLE: { at: now, ok: true }, TRAVAIL: { at: now, ok: true } } }] });
      assert.strictEqual(by(two, 'relay:p1:onedrive:TRAVAIL').label, 'OneDrive – TRAVAIL · PC-MAISON');
      // un mail écrit par Cortex qui n'est pas parti : rouge 24 h, puis seulement dans « Mes PC »
      const un = (at, state = 'failed') => [{ name: '1-a.json', pc: 'p1', pcName: 'PC-MAISON', at, subject: 'Objet', from: 'a@e.fr', detail: 'compte absent', state }];
      const u1 = by(ev({ owner: true, pcs, unsent: un(now - 2 * H) }), 'relay:p1:unsent');
      assert.strictEqual(u1.level, 'bad'); assert.match(u1.text, /compte absent/); assert.ok(!u1.text.includes('Objet'), "jamais l'objet du mail dans une notification");
      assert.ok(!by(ev({ owner: true, pcs, unsent: un(now - 25 * H) }), 'relay:p1:unsent'));
      assert.match(by(ev({ owner: true, pcs, unsent: un(now - 2 * H, 'unconfirmed') }), 'relay:p1:unsent').text, /pas confirmé/);
      const k = (items) => health.alertsFor(items, {}, now).state;
      assert.deepStrictEqual(Object.keys(k([by(ev({ owner: true, pcs, unsent: un(now - 2 * H) }), 'relay:p1:unsent')])), ['relay:p1:unsent|unsent'], "clé d'alerte stable d'un mail à l'autre");
    }

    // ---------- la banque (lib/bank.js status) : au propriétaire, rien tant qu'elle n'est pas installée ni préparée ----------
    {
      const DAY = 24 * H;
      const bank = (b, more = {}) => ev({ owner: true, bank: { installed: true, passwordChanged: false, ...b }, ...more }).filter((i) => i.id.startsWith('bank'));
      const pushed = (items, state = {}) => health.alertsFor(items, state, now + 3 * H).send.map((i) => i.id);
      const later = (items) => pushed(items, health.alertsFor(items, {}, now).state);
      const linked = { state: 'ok', until: now + 90 * DAY, lastRead: now - 2 * H, error: null, count: 5, certificateUntil: now + 300 * DAY };
      for (const b of [{ installed: false, state: 'absent' }, { state: 'new' }]) assert.deepStrictEqual(bank(b), []);
      assert.ok(!ev({ owner: false, bank: { installed: true, state: 'locked' } }).length, 'propriétaire seulement');
      let l = bank(linked);
      assert.deepStrictEqual(l.map((i) => [i.id, i.level, i.scope, i.last]), [['bank', 'ok', 'server', now - 2 * H]]);
      assert.deepStrictEqual(later(l), []);
      // verrouillée : pas une panne, mais dite (le mot de passe est attendu)
      l = bank({ state: 'locked' });
      assert.deepStrictEqual([l[0].level, l[0].action], ['warn', 'bank']); assert.match(l[0].text, /mot de passe Cortex/);
      assert.deepStrictEqual(later(l), ['bank']);
      // à renouveler : prévenu à 14 jours, puis encore à 3 jours, avant la fin
      l = bank({ ...linked, state: 'renew', until: now + 13 * DAY });
      assert.deepStrictEqual(l.map((i) => [i.id, i.level]), [['bank-end', 'warn'], ['bank', 'ok']]);
      assert.deepStrictEqual(later(l), ['bank-end']);
      const said = health.alertsFor(l, health.alertsFor(l, {}, now).state, now + 3 * H).state;
      const l2 = bank({ ...linked, state: 'renew', until: now + 2 * DAY });
      const again = health.alertsFor(l2, said, now + 3 * H).state;
      assert.deepStrictEqual(health.alertsFor(l2, again, now + 6 * H).send.map((i) => i.id), ['bank-end'], 'redit à 3 jours de la fin');
      l = bank({ ...linked, state: 'expired', until: now - DAY });
      assert.deepStrictEqual(l.map((i) => [i.id, i.level]), [['bank', 'bad']]); assert.match(l[0].text, /Relier/);
      // une lecture ratée est rejouée : rouge seulement quand un jour a vraiment manqué
      const error = { message: 'La banque ne répond pas.', code: 'network', at: now };
      assert.strictEqual(by(bank({ ...linked, error, lastRead: now - 20 * H }), 'bank').level, 'ok');
      l = bank({ ...linked, error, lastRead: now - 40 * H });
      assert.strictEqual(l[0].level, 'bad'); assert.match(l[0].text, /ne répond pas/);
      assert.strictEqual(by(bank({ ...linked, lastRead: null }), 'bank').level, 'warn');
      assert.strictEqual(by(bank({ state: 'down', error: { message: 'x', code: 'down' } }), 'bank').level, 'bad');
      assert.strictEqual(by(bank({ state: 'unlinked' }), 'bank').level, 'warn');
      assert.deepStrictEqual(later(bank({ state: 'unlinked' })), [], 'en cours de réglage : pas de notification');
      // le mot de passe Cortex a changé, le certificat se termine
      assert.deepStrictEqual(later(bank({ ...linked, passwordChanged: true })), ['bank-password']);
      assert.deepStrictEqual(later(bank({ ...linked, certificateUntil: now + 10 * DAY })), ['bank-certificate']);
    }

    // corrections de la revue : Claude avec la clé API, sauvegarde après un redémarrage, OneDrive du service, mises à jour arrêtées
    assert.ok(!by(ev({ claude: { installed: true, loggedIn: false, api: true } }), 'claude'), "clé API : l'assistant répond, pas de ligne Claude");
    assert.strictEqual(by(ev({ backup: { last: null, error: null, latestAt: now - 20 * H } }), 'backup').level, 'ok', 'redémarré : la sauvegarde du disque compte');
    assert.strictEqual(by(ev({ backup: { last: null, error: null, latestAt: now - 40 * H } }), 'backup').level, 'bad');
    const down = { mounted: false, since: null, error: null };
    assert.strictEqual(by(ev({ mount: { ...down, locked: false, uptime: 2 * H } }), 'mount').level, 'bad', 'service du OneDrive tombé');
    assert.strictEqual(by(ev({ mount: { ...down, locked: false, uptime: 5 * 60e3 } }), 'mount').level, 'warn', 'juste démarré');
    assert.strictEqual(by(ev({ mount: { ...down, locked: true, uptime: 2 * H } }), 'mount').level, 'warn', 'verrouillé');
    const stale = by(ev({ update: { at: now - 3 * H, result: 'ok', from: 'a', to: 'b' } }), 'update');
    assert.strictEqual(stale.level, 'warn', 'plus de vérification depuis 3 h'); assert.match(stale.text, /ne cherche plus/);

    const mix = ev({ backup: { last: now - 1 * H, error: null }, disk: { free: 10, total: 100 }, claude: { installed: true, loggedIn: false } });
    assert.deepStrictEqual(mix.map((i) => i.level), ['bad', 'warn', 'ok'], 'rouge, puis orange, puis vert');
    for (const i of mix) for (const k of ['id', 'label', 'scope', 'level', 'text', 'cause']) assert.ok(k in i, `champ ${k}`);
  }

  // ---------- relais du PC ----------
  {
    const dir = fs.mkdtempSync(path.join(scratch, 'relays-'));
    const f = path.join(dir, 'ecole.json');
    assert.strictEqual(health.readRelay(f), null, 'fichier absent : null');
    assert.ok(!by(health.evaluate({ owner: true, relays: health.readRelays(dir) }, now), 'relay:ecole'), 'pas de signal : pas de ligne');

    fs.writeFileSync(f, '{"at":');
    const half = health.readRelay(f);
    assert.strictEqual(half.ok, null); assert.strictEqual(half.detail, 'signal illisible');
    const t = fs.statSync(f).mtimeMs;
    assert.strictEqual(health.relayItem('ecole', 'x', half, t + 1 * H).level, 'ok', 'illisible mais récent');
    assert.match(health.relayItem('ecole', 'x', half, t + 25 * H).text, /éteint ou hors ligne/);

    const it = (r) => health.relayItem('outlook', 'Outlook du PC', r, now);
    const ahead = it({ at: now + 3 * H, ok: true, detail: '' });
    assert.strictEqual(ahead.last, now, 'horloge du PC en avance : ramenée à maintenant'); assert.strictEqual(ahead.level, 'ok');
    const old = it({ at: now - 25 * H, ok: true, detail: '' });
    assert.strictEqual(old.level, 'warn'); assert.match(old.text, /éteint ou hors ligne/);
    const closed = it({ at: now - 600e3, ok: true, detail: 'Outlook fermé' });
    assert.strictEqual(closed.level, 'warn'); assert.match(closed.text, /Outlook est fermé/);
    assert.strictEqual(it({ at: now - 600e3, ok: false, detail: 'code 3' }).level, 'bad');

    fs.writeFileSync(path.join(dir, 'outlook.json'), JSON.stringify({ at: now - 60e3, pc: 'PC-MATHEO', ok: true, detail: '' }));
    const items = health.evaluate({ owner: true, relays: health.readRelays(dir) }, now);
    assert.strictEqual(by(items, 'relay:outlook').level, 'ok');
    assert.ok(!health.evaluate({ owner: false, relays: health.readRelays(dir) }, now).length, 'invité : aucun relais');
  }

  // ---------- alertes : une fois par panne, après 2 h, gardées après un redémarrage ----------
  {
    const M = 60e3;
    const red = (extra = {}) => ({ id: 'relay:outlook', label: 'Outlook du PC', scope: 'server', level: 'bad', last: now, text: 'x', action: null, cause: 'fail:code 1', ...extra });
    const file = path.join(fs.mkdtempSync(path.join(scratch, 'alerts-')), 'health-alerts.json');
    const mem = new health.AlertMemory(file);
    // une panne qui dure : un relais qui échoue à chaque passage (signal plus récent), une erreur rclone horodatée
    assert.strictEqual(mem.check([red()], now).length, 0, 'rouge depuis moins de 2 h : rien encore');
    assert.strictEqual(mem.check([red({ last: now + 10 * M, cause: 'fail:code 3' })], now + 10 * M).length, 0);
    const first = mem.check([red({ last: now + 2 * H })], now + 2 * H);
    assert.strictEqual(first.length, 1, 'rouge depuis 2 h : une notification');
    for (let t = 2 * H + 10 * M; t < 6 * H; t += 10 * M) {
      assert.strictEqual(mem.check([red({ last: now + t, cause: `fail:2026/12/16 ${t} ERROR` })], now + t).length, 0, 'même panne, signal plus récent, autre message : pas de second push');
    }
    assert.strictEqual(new health.AlertMemory(file).check([red({ last: now + 6 * H })], now + 6 * H).length, 0, 'après un redémarrage : pas de second push');
    // une panne qui oscille (un compte qui se resynchronise passe un instant au vert) : pas redite
    assert.strictEqual(mem.check([], now + 6 * H + 10 * M).length, 0);
    assert.strictEqual(mem.check([red()], now + 6 * H + 20 * M).length, 0, 'revenue au rouge peu après : pas redite');
    // réparée depuis plus d'un jour, puis à nouveau en panne : une nouvelle panne
    mem.check([], now + 8 * H);
    mem.check([], now + 33 * H);
    assert.strictEqual(mem.check([red()], now + 33 * H + 10 * M).length, 0, 'nouvelle panne : attend ses 2 h');
    assert.strictEqual(mem.check([red()], now + 36 * H).length, 1, 'nouvelle panne : dite');
    // une panne passagère (moins de 2 h, puis réparée) : jamais dite
    const mem2 = new health.AlertMemory(path.join(path.dirname(file), 'b.json'));
    mem2.check([red()], now); mem2.check([], now + 30 * M); mem2.check([], now + 70 * M);
    assert.strictEqual(mem2.check([red()], now + 80 * M).length, 0);
    assert.strictEqual(mem2.check([red()], now + 2 * H + 30 * M).length, 0, 'le délai repart après une réparation');
    // ce qui ne se répare qu'à la main (Reconnecter, nouveau mot de passe) : tout de suite ; un orange : jamais
    const mem3 = new health.AlertMemory(path.join(path.dirname(file), 'c.json'));
    assert.strictEqual(mem3.check([red({ id: 'account:g', action: 'reconnect', cause: 'reconnect:reconnect|1' })], now).length, 1);
    assert.strictEqual(mem3.check([red({ id: 'disk', level: 'warn', cause: 'warn' })], now + 3 * H).length, 0);
    fs.writeFileSync(file, 'pas du json');
    assert.strictEqual(new health.AlertMemory(file).check([red({ action: 'renew' })], now).length, 1, 'fichier abîmé : on repart de zéro');
  }

  // ---------- mise à jour et disque ----------
  {
    const dir = fs.mkdtempSync(path.join(scratch, 'update-'));
    const f = path.join(dir, 'update.json');
    assert.strictEqual(health.readUpdate(f), null);
    fs.writeFileSync(f, JSON.stringify({ at: now, result: 'rollback', from: 'aaaaaaa', to: 'bbbbbbb' }));
    assert.deepStrictEqual(health.readUpdate(f), { at: now, result: 'rollback', from: 'aaaaaaa', to: 'bbbbbbb' });
    // la partie de la banque n'a pas pu être posée : dite à part, même quand Cortex est à jour
    for (const why of ['refused', 'failed']) {
      fs.writeFileSync(f, JSON.stringify({ at: now, result: 'ok', from: 'a', to: 'b', bank: why }));
      const items = health.evaluate({ owner: true, update: health.readUpdate(f) }, now);
      assert.strictEqual(items.find((i) => i.id === 'update').level, 'ok');
      const b = items.find((i) => i.id === 'bank-update');
      assert.strictEqual(b.level, 'warn');
      assert.match(b.text, why === 'refused' ? /ne démarrait pas/ : /pas pu être posée/);
    }
    assert(!health.evaluate({ owner: true, update: { at: now, result: 'ok' } }, now).some((i) => i.id === 'bank-update'));
    fs.writeFileSync(f, '{');
    assert.strictEqual(health.readUpdate(f), null, 'illisible : pas de ligne');
    const d = await health.diskOf(scratch);
    assert.ok(d.total > 0 && d.free >= 0 && d.free <= d.total, 'place sur le disque lue');
  }

  // ---------- update.sh : Cortex qui répond 401 (porte d'entrée sans le secret local) est bien reparti ----------
  {
    const sh = fs.readFileSync(path.join(repo, 'scripts', 'vm', 'update.sh'), 'utf8');
    assert.ok(!/login\.html"\)" = 200 \]/.test(sh), "update.sh n'exige plus un 200 de /login.html (la porte d'entrée répond 401 sans le secret local)");
    assert.match(sh, /"\$CODE" != 000/, 'tout code HTTP dit que Cortex répond');
  }

  // ---------- l'affichage partagé (public/health-view.js) ----------
  {
    const V = require(repo + '/public/health-view.js');
    const out = V.html([
      { id: 'disk', label: 'Disque', level: 'ok', last: null, text: '50 % libres', action: null },
      { id: 'account:x', label: '<img src=x onerror=alert(1)>', level: 'bad', last: now - 3 * H, text: '"<b>"', action: 'reconnect' },
    ], now);
    assert.ok(!out.includes('<img') && !out.includes('<b>"'), 'tout est échappé');
    assert.ok(out.indexOf('health-bad') < out.indexOf('health-ok'), 'rouge avant vert');
    assert.match(out, /il y a 3 h/);
    assert.match(out, /data-health-act="reconnect" data-id="account:x">Reconnecter</);
    assert.match(V.html([], now), /Rien à surveiller/);
    assert.strictEqual(V.summary([{ level: 'bad' }, { level: 'bad' }, { level: 'warn' }]), '2 choses à réparer');
    assert.strictEqual(V.summary([{ level: 'ok' }]), 'Tout marche');
  }

  // ---------- la route ----------
  {
    const root = fs.mkdtempSync(path.join(scratch, 'health-vault-'));
    fs.writeFileSync(path.join(root, 'Idées.md'), '# Idées\n');
    const relays = fs.mkdtempSync(path.join(scratch, 'health-relays-'));
    fs.writeFileSync(path.join(relays, 'ecole.json'), JSON.stringify({ at: Date.now(), pc: 'PC', ok: true, detail: '' }));
    process.env.CORTEX_RELAY_DIR = relays;
    process.env.CORTEX_UPDATE_STATE = path.join(relays, 'absent.json');
    delete process.env.CORTEX_OWNER;
    require(repo + '/lib/ai-claude').status = async () => ({ installed: true, loggedIn: false });
    const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, fallbackPort: false, log: () => {} });
    const url = `http://127.0.0.1:${srv.port}/api/health`;
    try {
      let r = await fetch(url);
      assert.strictEqual(r.status, 200);
      let j = await r.json();
      assert.strictEqual(j.owner, false);
      assert.ok(!j.items.some((i) => i.scope === 'server'), 'sans CORTEX_OWNER : aucune ligne du serveur, même avec des signaux');
      process.env.CORTEX_OWNER = '1';
      j = await (await fetch(url)).json();
      assert.strictEqual(j.owner, true);
      assert.strictEqual(by(j.items, 'relay:ecole').level, 'ok', 'propriétaire : le relais');
      assert.ok(by(j.items, 'disk'), 'propriétaire : le disque');
      r = await fetch(url, { headers: { 'X-Cortex-Chat': 'c1' } });
      assert.strictEqual(r.status, 403, "refusé à l'assistant");

      // ---------- la page, dans Chromium : PC (sombre et clair) et téléphone ----------
      let pw = null;
      try { pw = require('playwright'); } catch { skip('Playwright absent'); }
      let chrome = null;
      if (pw) try { chrome = await pw.chromium.launch(); } catch (e) { skip(e.message.split('\n')[0]); }
      if (chrome) {
        try {
          const watch = (page, errors) => {
            page.on('pageerror', (e) => errors.push('pageerror : ' + e.message));
            page.on('console', (m) => { if (m.type() === 'error') errors.push('console : ' + m.text()); });
            page.on('request', (q) => { if (!q.url().startsWith(srv.url) && !q.url().startsWith('data:')) errors.push('requête : ' + q.url()); });
          };
          const tidyOn = async (page, reload) => {
            const copy = path.join(root, '_brain', 'graph.conflict1.json');
            fs.mkdirSync(path.dirname(copy), { recursive: true });
            fs.writeFileSync(copy, '{}');
            page.once('dialog', (d) => d.accept());
            await reload();
            await page.click('#healthList [data-hid="copies"] [data-health-act="tidy"]');
            await page.waitForSelector('#healthList [data-hid="copies"]', { state: 'detached' });
            assert.ok(!fs.existsSync(copy) && fs.readdirSync(path.join(root, '.trash')).some((f) => /^Copies internes de Cortex /.test(f)), 'rangée, pas supprimée');
          };
          for (const theme of ['dark', 'light']) {
            const ctx = await chrome.newContext({ viewport: { width: 1300, height: 850 }, deviceScaleFactor: 1 });
            await env.browserTrust(ctx, srv);
            await ctx.addInitScript((t) => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', t); } catch { /* */ } }, theme);
            const page = await ctx.newPage();
            const errors = [];
            watch(page, errors);
            await page.goto(srv.url + '/', { waitUntil: 'load' });
            await page.waitForFunction(() => typeof openHealth === 'function');
            await page.click('#actPrefs');
            await page.click('#prefsNav button:has-text("Santé")');
            await page.waitForSelector('#healthList .health-row');
            const rows = await page.$$eval('#healthList .health-row', (els) => els.map((e) => e.dataset.hid));
            const want = (await (await fetch(url)).json()).items.map((i) => i.id);
            assert.deepStrictEqual(rows.slice().sort(), want.slice().sort(), `${theme} : une ligne par élément de la route`);
            assert.ok(rows.includes('relay:ecole'), `${theme} : le relais du PC`);
            assert.ok((await page.textContent('#healthSummary')).length > 0, 'la phrase du haut');
            assert.ok(await page.isVisible('#actPrefs .act-label'), 'le bouton porte un libellé');
            // un bouton qui répare un compte mène à la rubrique « Mails et agendas »
            if (theme === 'dark') {
              await page.evaluate(() => { $('#healthList').innerHTML = CortexHealth.html([{ id: 'account:zz', label: 'Gmail', level: 'bad', text: 'x', action: 'reconnect' }]); });
              await page.click('#healthList [data-health-act="reconnect"]');
              await page.waitForSelector('#accShare', { state: 'visible' });
              assert.strictEqual(await page.isVisible('#healthList'), false);
              errors.length = 0; // compte inventé : rien à reconnecter
              await page.click('#actPrefs');
            await page.click('#prefsNav button:has-text("Santé")');
              await page.waitForSelector('#healthList .health-row');
            }
            // « Ranger » : les anciennes copies des fichiers de Cortex vont dans la corbeille, la ligne disparaît
            await tidyOn(page, () => page.evaluate(() => loadHealth()));
            await page.click('#prefsClose');
            await page.waitForSelector('#prefsView', { state: 'hidden' });
            assert.deepStrictEqual(errors, [], `${theme} : aucune erreur de la page`);
            await ctx.close();
          }
          const phone = await chrome.newContext({ ...pw.devices['iPhone 13'], deviceScaleFactor: 1 });
          await env.browserTrust(phone, srv);
          const m = await phone.newPage();
          const errors = [];
          watch(m, errors);
          await m.goto(srv.url + '/m.html', { waitUntil: 'load' });
          await m.click('#more');
          await m.click('#healthBtn');
          await m.waitForSelector('#healthBox:not([hidden]) .health-row');
          assert.ok(await m.isVisible('#healthList [data-hid="relay:ecole"]'), 'téléphone : le relais');
          await tidyOn(m, () => m.evaluate(() => healthShow()));
          await m.goBack();
          await m.waitForSelector('#healthBox[hidden]', { state: 'attached' });
          await m.goto(srv.url + '/m.html#sante', { waitUntil: 'load' });
          await m.waitForSelector('#healthBox:not([hidden]) .health-row');
          assert.deepStrictEqual(errors, [], 'téléphone : aucune erreur de la page');
          await phone.close();
        } finally { await chrome.close(); }
      }
    } finally {
      delete process.env.CORTEX_OWNER; delete process.env.CORTEX_RELAY_DIR; delete process.env.CORTEX_UPDATE_STATE;
      srv.close(); srv.server.closeAllConnections?.();
    }
  }

  console.log('test_health OK');
  process.exit(process.exitCode || 0); // le serveur d'essai garde des minuteries (synchro, OCR) : inutile de les attendre
})().catch((e) => { console.error(e); process.exit(1); });
