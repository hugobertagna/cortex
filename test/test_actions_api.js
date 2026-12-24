// The routes behind the assistant's cards (/api/actions/*). The assistant only proposes; a mail is
// sent, a mailbox tidied, an agenda changed by the page, on the user's click. Fake mailbox and agenda:
// never a real service.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { dataDir } = require(repo + '/lib/items');

(async () => {
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'actions-api-'));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
  fs.writeFileSync(path.join(vaultDir, 'Liste.txt'), 'pain, lait');
  fs.writeFileSync(path.join(vaultDir, 'Nuage.txt'), 'x');
  // two accounts already branched: a Gmail mailbox and an iCloud agenda, with their caches
  const dir = dataDir(vaultDir);
  const plain = (s) => 'plain:' + Buffer.from(s).toString('base64'); // no DPAPI here: test_accounts covers it
  fs.mkdirSync(path.join(dir, 'mail'), { recursive: true }); fs.mkdirSync(path.join(dir, 'calendar'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([
    { id: 'g1', type: 'gmail', label: 'Gmail', user: 'moi@gmail.com', secret: plain('app-pass') },
    { id: 'c1', type: 'caldav', label: 'iCloud', user: 'moi@icloud.com', server: 'http://127.0.0.1:9/', secret: plain('abcd') },
  ]));
  const recs = [
    { uid: 6, date: '2026-11-30T09:00:00Z', from: { address: 'moi@gmail.com' }, to: [{ address: 'secretariat@cabinet.fr' }], subject: 'Prise de rendez-vous', labels: ['Envoyés'], text: 'Bonjour' },
    { uid: 7, date: '2026-12-01T09:00:00Z', from: { name: 'Cabinet', address: 'secretariat@cabinet.fr' }, to: [{ address: 'moi@gmail.com' }], subject: 'Votre rendez-vous', labels: ['Boîte de réception'], text: 'Pouvez-vous confirmer ?', messageId: '<abc@cabinet.fr>' },
    { uid: 8, date: '2026-12-02T09:00:00Z', from: { address: 'pub@shop.fr' }, to: [{ address: 'moi@gmail.com' }], subject: 'Promo', labels: ['Boîte de réception'], text: 'Soldes' },
    { uid: 9, date: '2026-12-03T09:00:00Z', from: { address: 'pub@shop.fr' }, to: [{ address: 'moi@gmail.com' }], subject: 'Promo 2', labels: ['Boîte de réception'], text: 'Encore' },
  ];
  fs.writeFileSync(path.join(dir, 'mail', 'g1.jsonl'), recs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'mail', 'g1.state.json'), JSON.stringify({ box: '[Gmail]/Tous les messages', uidValidity: '42', complete: 1 }));
  let agenda = [
    { uid: 'u1@icloud', start: '2026-12-10T13:30:00.000Z', end: '2026-12-10T14:15:00.000Z', summary: 'Dentiste', location: 'Lyon', calendar: 'Maison' },
    { uid: 'u3', start: '2026-12-08T17:00:00.000Z', end: '2026-12-08T18:00:00.000Z', summary: 'Sport', calendar: 'Maison', recurring: true, recurrenceId: '2026-12-08T17:00:00.000Z' },
  ];
  fs.writeFileSync(path.join(dir, 'calendar', 'c1.json'), JSON.stringify({ synced: 1, events: agenda }));

  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  // what leaves Cortex is caught here
  const out = { smtp: [], drafts: [], tidy: [], cal: [] };
  const deps = srv.accounts.deps;
  deps.outbox = { ...deps.outbox,
    sendSmtp: async (o) => { out.smtp.push(o); return { messageId: '<n@gmail.com>' }; },
    appendDraft: async (o) => { out.drafts.push(o); return { box: '[Gmail]/Brouillons' }; },
    tidyImap: async (o) => { out.tidy.push(o); return { done: o.uids.length }; } };
  deps.mail = { ...deps.mail, syncMail: async () => {} };
  deps.calendar = { ...deps.calendar,
    syncCalDav: async () => ({ events: agenda, calendars: ['Maison'] }),
    calDavCreate: async (o) => { out.cal.push(['create', o]); agenda = [...agenda, { uid: o.uid, start: '2026-12-15T17:00:00.000Z', end: '2026-12-15T18:00:00.000Z', summary: 'Conseil de classe', calendar: 'Maison' }]; },
    calDavUpdate: async (o) => { out.cal.push(['update', o]); },
    calDavDelete: async (o) => { out.cal.push(['delete', o]); agenda = agenda.filter((e) => e.uid !== o.uid); } };
  // a OneDrive file that is online only: marked once the reading of the files at startup is over,
  // which would otherwise mark it back as read (at once where no attribute is checked, as on Linux)
  await new Promise((r) => { const t = setInterval(() => { if (!srv.vault.pdfWorking) { clearInterval(t); r(); } }, 20); });
  srv.vault.notes.get('Nuage.txt').textStatus = 'cloud';

  const api = async (p, method = 'GET', body, headers = {}) => {
    const r = await fetch(srv.url + p, { method, headers: method === 'GET' ? {} : { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json()) };
  };
  const propose = (a, chat = 'c1') => api('/api/actions/propose', 'POST', a, { 'X-Cortex-Chat': chat });
  const cards = async (chat = 'c1') => (await api('/api/actions?chat=' + chat)).actions;
  const items = (kind) => [...srv.vault.items.values()].filter((i) => i.kind === kind);
  const mailId = (subject) => items('mail').find((i) => i.title === subject).id;
  const log = () => { try { return fs.readFileSync(path.join(dir, 'actions.log.jsonl'), 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } };
  const until = async (fn) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('délai dépassé'); };
  try {
    assert.strictEqual(items('mail').length, 4); assert.strictEqual(items('event').length, 2);

    // ---------- proposing: only from a conversation, and nothing happens ----------
    assert.strictEqual((await api('/api/actions/propose', 'POST', { type: 'mail', to: 'a@b.fr', subject: 'S', body: 'B' })).status, 403, 'no conversation: no card');
    assert.match((await propose({ type: 'mail', to: 'pas une adresse', subject: 'S', body: 'B' })).error, /destinataire/);
    assert.match((await propose({ type: 'mail', to: 'a@b.fr', subject: 'S', body: 'B', attachments: ['Nuage.txt'] })).error, /en ligne uniquement/);
    const p1 = await propose({ type: 'mail', reply_to: mailId('Votre rendez-vous'), body: 'Je confirme.', attachments: ['Liste.txt'] });
    assert.deepStrictEqual([p1.status, p1.warning], [200, null]);
    const card = (await cards())[0];
    assert.deepStrictEqual([card.id, card.to, card.subject, card.from, card.canSend, card.unknown], [p1.id, 'secretariat@cabinet.fr', 'Re: Votre rendez-vous', 'moi@gmail.com', true, []]);
    assert.deepStrictEqual(card.files, [{ id: 'Liste.txt', name: 'Liste.txt', size: 10 }]);
    assert.deepStrictEqual(await cards('c2'), [], 'a card belongs to its conversation');
    assert.deepStrictEqual([out.smtp.length, out.drafts.length, log().length], [0, 0, 0], 'proposing sends nothing');

    // ---------- the user's click: a draft, or the mail really sent ----------
    const d = await api('/api/actions/draft', 'POST', { id: p1.id });
    assert.deepStrictEqual([d.status, d.sent, d.box], [200, false, '[Gmail]/Brouillons']);
    assert.strictEqual(out.smtp.length, 0);
    assert.match(out.drafts[0].mime.toString(), /^In-Reply-To: <abc@cabinet\.fr>\r\n/m);
    assert.match(out.drafts[0].mime.toString(), /filename="?Liste\.txt"?/);
    assert.deepStrictEqual(await cards(), [], 'the card is done');
    assert.strictEqual((await api('/api/actions/send', 'POST', { id: p1.id })).status, 404, 'a card serves once');

    const p2 = await propose({ type: 'mail', reply_to: mailId('Votre rendez-vous'), body: 'Je confirme.' });
    const s = await api('/api/actions/send', 'POST', { id: p2.id, body: 'Je confirme, à jeudi.' }); // the user edited the text on the card
    assert.deepStrictEqual([s.status, s.sent, s.to], [200, true, 'secretariat@cabinet.fr']);
    assert.deepStrictEqual([out.smtp[0].acct.user, out.smtp[0].password, out.smtp[0].msg.to, out.smtp[0].msg.body], ['moi@gmail.com', 'app-pass', ['secretariat@cabinet.fr'], 'Je confirme, à jeudi.']);
    assert.deepStrictEqual(out.smtp[0].msg.reply.messageId, '<abc@cabinet.fr>');
    assert.deepStrictEqual(log().map((l) => [l.what, l.to, l.subject]), [['brouillon', 'secretariat@cabinet.fr', 'Re: Votre rendez-vous'], ['mail envoyé', 'secretariat@cabinet.fr', 'Re: Votre rendez-vous']]);
    assert.ok(log().every((l) => !('body' in l) && /^2\d{3}-/.test(l.at)), 'the journal keeps who and when, not the text');
    assert.ok(!fs.readdirSync(vaultDir).some((f) => /actions/.test(f)), 'the journal is not in the vault');

    // a recipient never seen in the mails: one more click, with the address under the user's eyes
    const p3 = await propose({ type: 'mail', to: 'inconnu@pirate.io', subject: 'Bonjour', body: 'B' });
    assert.match(p3.warning, /jamais écrit.*inconnu@pirate\.io/i);
    const refused = await api('/api/actions/send', 'POST', { id: p3.id });
    assert.deepStrictEqual([refused.status, refused.unknown], [409, ['inconnu@pirate.io']]);
    assert.strictEqual(out.smtp.length, 1, 'not sent');
    assert.strictEqual((await cards()).length, 1, 'the card waits');
    assert.strictEqual((await api('/api/actions/send', 'POST', { id: p3.id, confirmUnknown: true })).status, 200);
    assert.deepStrictEqual(out.smtp[1].msg.to, ['inconnu@pirate.io']);
    // a file to an address the user never wrote to, even in answer to its mail: one more click (a mail may ask for it)
    const pj = await propose({ type: 'mail', reply_to: mailId('Promo'), body: 'Ci-joint', attachments: ['Liste.txt'] });
    assert.match(pj.warning, /jamais écrit.*pub@shop\.fr/i);
    assert.strictEqual((await api('/api/actions/send', 'POST', { id: pj.id })).status, 409);
    assert.strictEqual(out.smtp.length, 2, 'not sent');
    await api('/api/actions/dismiss', 'POST', { id: pj.id });
    // what the user types on the card is checked like the assistant's version
    const p4 = await propose({ type: 'mail', to: 'secretariat@cabinet.fr', subject: 'S', body: 'B' });
    assert.match((await api('/api/actions/send', 'POST', { id: p4.id, to: 'n\'importe quoi' })).error, /destinataire/);
    assert.strictEqual((await api('/api/actions/send', 'POST', { id: p4.id, to: 'autre@pirate.io' })).status, 409, 'a new address typed by hand is flagged too');
    // the file moved online after the card was drawn: refused at the click
    const p5 = await propose({ type: 'mail', to: 'secretariat@cabinet.fr', subject: 'S', body: 'B', attachments: ['Liste.txt'] });
    srv.vault.notes.get('Liste.txt').textStatus = 'cloud';
    assert.match((await api('/api/actions/send', 'POST', { id: p5.id })).error, /en ligne uniquement/);
    srv.vault.notes.get('Liste.txt').textStatus = undefined;
    // a brake: 30 mails an hour
    srv.actions.sent = Array.from({ length: 30 }, () => Date.now());
    assert.match((await api('/api/actions/send', 'POST', { id: p4.id })).error, /Beaucoup de mails envoyés/);
    assert.strictEqual((await api('/api/actions/draft', 'POST', { id: p4.id })).status, 200, 'a draft is not a sent mail');
    srv.actions.sent = [];
    assert.strictEqual(out.smtp.length, 2);
    await api('/api/actions/dismiss', 'POST', { id: p5.id });
    assert.deepStrictEqual(await cards(), []);

    // ---------- tidying: only the mails left ticked ----------
    const t = await propose({ type: 'mail_tidy', op: 'trash', mails: [mailId('Promo'), mailId('Promo 2'), 'Mail/inconnu'] });
    assert.match(t.warning, /1 mail\(s\) introuvable/);
    assert.strictEqual((await api('/api/actions/tidy', 'POST', { id: t.id, only: [] })).status, 400);
    const done = await api('/api/actions/tidy', 'POST', { id: t.id, only: [mailId('Promo 2')] });
    assert.deepStrictEqual([done.status, done.done], [200, 1]);
    assert.deepStrictEqual([out.tidy[0].op, out.tidy[0].uids, out.tidy[0].box, out.tidy[0].uidValidity], ['trash', [9], '[Gmail]/Tous les messages', '42']);
    assert.deepStrictEqual(items('mail').map((i) => i.title).sort(), ['Prise de rendez-vous', 'Promo', 'Votre rendez-vous']);
    const a = await propose({ type: 'mail_tidy', op: 'archive', mails: [mailId('Promo')] });
    assert.strictEqual((await api('/api/actions/tidy', 'POST', { id: a.id })).done, 1);
    assert.deepStrictEqual(items('mail').find((i) => i.title === 'Promo').mail.labels, [], 'archived: out of the inbox, still in Cortex');
    assert.strictEqual((await api('/api/actions/tidy', 'POST', { id: a.id })).status, 404);
    assert.deepStrictEqual(log().slice(-2).map((l) => [l.what, l.count]), [['mails : trash', 1], ['mails : archive', 1]]);

    // ---------- the agenda ----------
    const e = await propose({ type: 'event', title: 'Conseil de classe', start: '2026-12-15T18:00:00+01:00', place: 'Salle 12', calendar: 'Maison' });
    const evCard = (await cards())[0];
    assert.deepStrictEqual(evCard.targets, [{ id: 'c1', calendarId: '', calendar: '', label: 'iCloud' }]);
    assert.match((await api('/api/actions/ics?id=' + e.id)).ics, /SUMMARY:Conseil de classe/);
    assert.match((await api('/api/actions/event', 'POST', { id: e.id, accountId: 'g1' })).error, /Agenda inconnu/);
    assert.strictEqual((await api('/api/actions/event', 'POST', { id: e.id, accountId: 'c1' })).status, 200);
    const [, made] = out.cal[0];
    assert.deepStrictEqual([out.cal[0][0], made.user, made.password, made.calendar], ['create', 'moi@icloud.com', 'abcd', 'Maison']);
    assert.match(made.uid, /^[0-9a-f]{24}@cortex$/);
    assert.match(made.ics, new RegExp(`UID:${made.uid}\\r\\nDTSTAMP:\\d{8}T\\d{6}Z\\r\\nDTSTART:20261215T170000Z\\r\\nDTEND:20261215T180000Z\\r\\nSUMMARY:Conseil de classe\\r\\nLOCATION:Salle 12`));
    await until(() => items('event').some((i) => i.title === 'Conseil de classe')); // the agenda is read again after a change

    const dentiste = items('event').find((i) => i.title === 'Dentiste').id;
    const u = await propose({ type: 'event_update', event: dentiste, start: '2026-12-11T10:00:00+01:00' });
    assert.deepStrictEqual((await cards())[0].current.title, 'Dentiste');
    assert.strictEqual((await api('/api/actions/event', 'POST', { id: u.id })).status, 200);
    assert.deepStrictEqual([out.cal[1][0], out.cal[1][1].uid, out.cal[1][1].changes], ['update', 'u1@icloud', { start: '2026-12-11T09:00:00.000Z', end: '2026-12-11T09:45:00.000Z' }], 'only what changes, the length kept');
    // a time of a series: only this time goes (the agenda is told which one)
    const serie = await propose({ type: 'event_delete', event: items('event').find((i) => i.title === 'Sport').id });
    assert.strictEqual(serie.warning, null);
    assert.strictEqual((await cards()).find((c) => c.id === serie.id).current.recurring, true);
    assert.strictEqual((await api('/api/actions/event', 'POST', { id: serie.id })).status, 200);
    assert.deepStrictEqual([out.cal[2][0], out.cal[2][1].uid, out.cal[2][1].recurrenceId], ['delete', 'u3', '2026-12-08T17:00:00.000Z']);
    const del = await propose({ type: 'event_delete', event: dentiste });
    assert.strictEqual((await api('/api/actions/event', 'POST', { id: del.id })).status, 200);
    assert.deepStrictEqual([out.cal[3][0], out.cal[3][1].uid, out.cal.length], ['delete', 'u1@icloud', 4]);
    await until(() => !items('event').some((i) => i.title === 'Dentiste'));
    assert.deepStrictEqual(log().slice(-4).map((l) => l.what), ['événement créé', 'événement modifié', 'événement supprimé', 'événement supprimé']);

    // ---------- the home page: an appointment created, moved, deleted by the user himself (no card) ----------
    const dash = await api('/api/dashboard?from=2026-12-14&days=7');
    assert.deepStrictEqual(dash.writable.map((c) => [c.account, c.label]), [['c1', 'iCloud']], 'where a new appointment may go');
    const cdc = dash.events.find((e) => e.title === 'Conseil de classe');
    assert.deepStrictEqual([cdc.blocked, cdc.recurring], [null, false], 'each event says whether the page may change it');
    const home = (b, headers) => api('/api/calendar/event', 'POST', b, headers);
    assert.strictEqual((await home({ op: 'create', accountId: 'c1', title: 'Match à Voiron', start: '2026-12-19T14:30:00.000Z', end: '2026-12-19T16:00:00.000Z' })).status, 200);
    assert.strictEqual(out.cal[4][0], 'create');
    assert.match(out.cal[4][1].ics, /DTSTART:20261219T143000Z\r\nDTEND:20261219T160000Z\r\nSUMMARY:Match à Voiron/);
    assert.strictEqual((await home({ op: 'update', event: cdc.id, start: '2026-12-15T18:00:00.000Z' })).status, 200);
    assert.deepStrictEqual([out.cal[5][0], out.cal[5][1].changes], ['update', { start: '2026-12-15T18:00:00.000Z', end: '2026-12-15T19:00:00.000Z' }], 'moved, its length kept');
    assert.match((await home({ op: 'create', accountId: 'g1', title: 'x', start: '2026-12-19T14:30:00.000Z' })).error, /agenda que Cortex peut modifier/);
    assert.match((await home({ op: 'update', event: cdc.id, start: '2026-12-15T18:00:00.000Z', end: '2026-12-15T17:00:00.000Z' })).error, /fin/);
    assert.strictEqual((await home({ op: 'delete', event: cdc.id }, { 'X-Cortex-Chat': 'c1' })).status, 403, 'the assistant goes through a card');
    assert.strictEqual(out.cal.length, 6, 'nothing written for the refused ones');
    assert.strictEqual((await home({ op: 'delete', event: cdc.id })).status, 200);
    assert.deepStrictEqual(log().slice(-3).map((l) => l.what), ['événement créé (accueil)', 'événement modifié (accueil)', 'événement supprimé (accueil)']);
    assert.strictEqual((await api('/api/actions/tidy', 'POST', { id: serie.id })).status, 404, 'each card to its own route');

    // ---------- the interview never prepares an action ----------
    assert.strictEqual((await api('/api/actions/send', 'POST', { id: 'jamais' })).status, 404);
    console.log('actions api: OK');
  } catch (err) { console.error(err); process.exitCode = 1; }
  srv.close(); srv.server.closeAllConnections?.();
  process.exit(process.exitCode || 0); // close() leaves the server's background timers (mail cycle, catalogue) running
})();
