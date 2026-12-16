// Le carnet de santé (lib/health.js) : chaque élément (comptes, synchro des notes, Claude, sauvegarde, OneDrive
// monté, relais du PC, mise à jour, disque) en vert / orange / rouge, rouge d'abord ; lignes « serveur » pour le
// propriétaire seulement ; push une fois par panne.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const health = require(repo + '/lib/health');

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

    assert.strictEqual(by(ev({ sync: { lastSync: now - 1 * H, error: 'réseau' } }), 'sync').level, 'ok', 'panne passagère');
    assert.strictEqual(by(ev({ sync: { lastSync: now - 3 * H, error: 'réseau' } }), 'sync').level, 'bad');

    const mix = ev({ backup: { last: now - 1 * H, error: null }, disk: { free: 10, total: 100 }, claude: { installed: true, loggedIn: false } });
    assert.deepStrictEqual(mix.map((i) => i.level), ['bad', 'warn', 'ok'], 'rouge, puis orange, puis vert');
    for (const i of mix) for (const k of ['id', 'label', 'scope', 'level', 'text', 'cause']) assert.ok(k in i, `champ ${k}`);
  }

  console.log('test_health OK');
})().catch((e) => { console.error(e); process.exit(1); });
