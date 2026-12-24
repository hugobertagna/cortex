// The exact state of an event before Cortex writes it, and giving it back (« Annuler » of a direct write,
// lib/direct-run.js): eventPeek, eventRestore and the whole-day events of lib/accounts.js, for iCloud, Google and
// Outlook. Refused when the event changed meanwhile, elsewhere. Fake agendas only (test/fakes/agendas.js).
process.env.TZ = 'Europe/Paris';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { agendas } = require('./fakes/agendas');

(async () => {
  const F = await agendas();
  F.env();
  const { Vault } = require(repo + '/lib/vault');
  const { Accounts } = require(repo + '/lib/accounts');
  const { dataDir } = require(repo + '/lib/items');
  const root = fs.mkdtempSync(path.join(scratch, 'state-vault-'));
  fs.writeFileSync(path.join(root, 'Note.md'), '# Note\n');
  const dir = dataDir(root); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify(F.accounts()));
  const acc = new Accounts(new Vault(root).scan());
  acc._resync = () => {}; // the reading back is test_accounts' business
  const ev = { title: 'Repas de Noël', start: '2026-12-25T11:00:00.000Z', end: '2026-12-25T12:00:00.000Z', place: '', notes: '', calendar: '' };
  const day = { ...ev, title: 'Congé', start: '2026-12-27T23:00:00.000Z', end: '2026-12-29T23:00:00.000Z', allDay: true };
  const CHANGED = /a changé depuis/;
  try {
    for (const id of ['ic', 'go', 'ou']) {
      // ---------- created, then undone: gone, unless someone touched it ----------
      let made = await acc.eventWrite(id, 'create', { ev });
      let s = await acc.eventPeek(id, made);
      assert.deepStrictEqual([s.title, s.start, s.end, s.allDay, s.guests, s.recurring], [ev.title, ev.start, ev.end, false, false, false], id);
      await acc.eventRestore(id, made, { print: s.print, before: null });
      await assert.rejects(() => acc.eventPeek(id, made), /introuvable/, id + ' : supprimé');

      made = await acc.eventWrite(id, 'create', { ev });
      s = await acc.eventPeek(id, made);
      if (id === 'ic') F.touch(/Repas/, 'SUMMARY:Repas de Noël', 'SUMMARY:Repas chez Léa');
      if (id === 'go') { const m = F.google.get(F.USER); const e = [...m.values()][0]; e.location = 'Chez Léa'; e.etag = '"autre"'; }
      if (id === 'ou') [...F.outlook.values()][0].subject = 'Repas chez Léa';
      await assert.rejects(() => acc.eventRestore(id, made, { print: s.print, before: null }), CHANGED, id + ' : changé ailleurs');
      assert.ok(await acc.eventPeek(id, made), 'et toujours là');

      // ---------- a whole day: dates, never midnight in UTC ----------
      made = await acc.eventWrite(id, 'create', { ev: day });
      s = await acc.eventPeek(id, made);
      assert.deepStrictEqual([s.title, s.start, s.end, s.allDay], ['Congé', day.start, day.end, true], id + ' : journées entières');
    }
    assert.match(F.find(/Congé/), /DTSTART;VALUE=DATE:20261228\r\nDTEND;VALUE=DATE:20261230\r\n/);
    assert.deepStrictEqual([...F.google.get(F.USER).values()].find((e) => e.summary === 'Congé').start, { date: '2026-12-28' });
    assert.deepStrictEqual([...F.outlook.values()].find((e) => e.subject === 'Congé').start, { dateTime: '2026-12-28T00:00:00', timeZone: 'UTC' });

    // ---------- changed, then given back exactly as it was ----------
    F.putIcs('d1', ['DTSTART;TZID=Europe/Paris:20261228T140000', 'DTEND;TZID=Europe/Paris:20261228T150000', 'SUMMARY:Dentiste', 'LOCATION:Lyon', 'X-APPLE-TRAVEL:12', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT30M', 'END:VALARM']);
    const was = F.find(/UID:d1\b/);
    F.google.get(F.USER).set('g1', { id: 'g1', etag: '"g1"', sequence: 3, summary: 'Dentiste', location: 'Lyon', start: { dateTime: '2026-12-28T14:00:00+01:00', timeZone: 'Europe/Paris' }, end: { dateTime: '2026-12-28T15:00:00+01:00', timeZone: 'Europe/Paris' }, reminders: { useDefault: false }, colorId: '4' });
    F.outlook.set('o1', { id: 'o1', iCalUId: 'u1', type: 'singleInstance', subject: 'Dentiste', isAllDay: false, start: { dateTime: '2026-12-28T13:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-12-28T14:00:00.0000000', timeZone: 'UTC' }, location: { displayName: 'Lyon', address: { city: 'Lyon' } }, attendees: [], body: { contentType: 'html', content: '<b>Carte</b>' } });
    const seen = { go: JSON.stringify({ ...F.google.get(F.USER).get('g1') }), ou: JSON.stringify(F.outlook.get('o1')) };
    const changes = { title: 'Orthodontiste', start: '2026-12-28T14:00:00.000Z', end: '2026-12-28T15:00:00.000Z', place: 'Annecy' };
    for (const [id, which] of [['ic', { uid: 'd1' }], ['go', { uid: `g1@${F.USER}` }], ['ou', { uid: 'u1' }]]) {
      const before = await acc.eventPeek(id, which);
      assert.deepStrictEqual([before.title, before.start, before.place], ['Dentiste', '2026-12-28T13:00:00.000Z', 'Lyon'], id);
      await acc.eventWrite(id, 'update', { ...which, changes, expect: before.print });
      const after = await acc.eventPeek(id, which);
      assert.deepStrictEqual([after.title, after.start, after.place], ['Orthodontiste', changes.start, 'Annecy'], id);
      await acc.eventRestore(id, which, { print: after.print, before: before.raw });
      const back = await acc.eventPeek(id, which);
      assert.strictEqual(back.print, before.print, id + ' : comme avant');
      await assert.rejects(() => acc.eventRestore(id, which, { print: after.print, before: before.raw }), CHANGED, id + ' : une seule fois');
    }
    assert.strictEqual(F.find(/UID:d1\b/), was, 'iCloud : le fichier entier, au caractère près');
    const g = { ...F.google.get(F.USER).get('g1') };
    for (const k of ['etag', 'updated', 'sequence', 'status']) delete g[k];
    const { etag, sequence, ...g0 } = JSON.parse(seen.go);
    assert.deepStrictEqual(g, g0, 'Google : couleur, rappels et fuseau compris');
    const o = { ...F.outlook.get('o1') }; delete o.changeKey;
    assert.deepStrictEqual(o, JSON.parse(seen.ou), 'Outlook : le texte mis en forme et le lieu entiers');
    // changed on another device between the look and the write: nothing is written
    const now = await acc.eventPeek('ic', { uid: 'd1' });
    F.touch(/UID:d1\b/, 'LOCATION:Lyon', 'LOCATION:Grenoble');
    await assert.rejects(() => acc.eventWrite('ic', 'update', { uid: 'd1', changes, expect: now.print }), CHANGED);

    // ---------- guests, a series: said, so that Cortex never writes them alone ----------
    F.putIcs('inv', ['DTSTART:20261229T100000Z', 'DTEND:20261229T110000Z', 'SUMMARY:Réunion', 'ORGANIZER:mailto:chef@exemple.fr', 'ATTENDEE:mailto:moi@exemple.fr']);
    assert.strictEqual((await acc.eventPeek('ic', { uid: 'inv' })).guests, true);
    F.putIcs('ser', ['DTSTART:20261229T100000Z', 'DTEND:20261229T110000Z', 'SUMMARY:Sport', 'RRULE:FREQ=WEEKLY']);
    assert.strictEqual((await acc.eventPeek('ic', { uid: 'ser' })).recurring, true);
    F.google.get(F.USER).set('g2', { id: 'g2', etag: '"1"', summary: 'Réunion', start: { dateTime: '2026-12-29T10:00:00Z' }, end: { dateTime: '2026-12-29T11:00:00Z' }, attendees: [{ email: 'a@exemple.fr' }] });
    assert.strictEqual((await acc.eventPeek('go', { uid: `g2@${F.USER}` })).guests, true);
    F.outlook.get('o1').attendees = [{ emailAddress: { address: 'a@exemple.fr' } }];
    assert.strictEqual((await acc.eventPeek('ou', { uid: 'u1' })).guests, true);

    // from a whole day to an hour, and back
    const wd = [...F.google.get(F.USER).values()].find((e) => e.summary === 'Congé');
    await acc.eventWrite('go', 'update', { uid: `${wd.id}@${F.USER}`, changes: { start: ev.start, end: ev.end, allDay: false } });
    assert.strictEqual((await acc.eventPeek('go', { uid: `${wd.id}@${F.USER}` })).allDay, false);
    await acc.eventWrite('ic', 'update', { uid: 'd1', changes: { start: day.start, end: day.end, allDay: true } });
    assert.match(F.find(/UID:d1\b/), /DTSTART;VALUE=DATE:20261228\r\n/);
    console.log('event state OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await F.close();
})();
