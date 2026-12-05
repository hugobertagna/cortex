// Temps 2: actions the assistant prepares (an agenda event, a mail draft). Nothing happens without the
// user's click; a mail is never sent, only saved in the mailbox's drafts.
const assert = require('assert');
const [repo] = require('./env').args;
const { cleanAction, icsFor, googleLink, draftMime, appendDraft, Actions, knownAddress } = require(repo + '/lib/actions');

// ---------- validation ----------
const ev = cleanAction({ type: 'event', title: 'Dentiste', start: '2026-12-10T14:30:00+01:00', end: '2026-12-10T15:00:00+01:00', place: 'Cabinet, Lyon', notes: 'Apporter la carte Vitale' });
assert.strictEqual(ev.type, 'event');
assert.strictEqual(ev.start, '2026-12-10T13:30:00.000Z');
assert.strictEqual(cleanAction({ type: 'event', title: 'X', start: '2026-12-10T14:30:00Z' }).end, '2026-12-10T15:30:00.000Z', 'one hour by default');
assert.throws(() => cleanAction({ type: 'event', title: '', start: '2026-12-10' }), /titre/);
assert.throws(() => cleanAction({ type: 'event', title: 'X', start: 'demain' }), /[Dd]ate/);
assert.throws(() => cleanAction({ type: 'event', title: 'X', start: '2026-12-10T10:00:00Z', end: '2026-12-10T09:00:00Z' }), /fin/);
assert.throws(() => cleanAction({ type: 'payer', title: 'X' }), /[Tt]ype/);
const m = cleanAction({ type: 'mail_draft', to: ' Cabinet <secretariat@cabinet.fr> ', subject: 'Rendez-vous', body: 'Bonjour,\nJe voudrais un rendez-vous.' });
assert.deepStrictEqual([m.to, m.subject], ['secretariat@cabinet.fr', 'Rendez-vous']);
assert.throws(() => cleanAction({ type: 'mail_draft', to: 'pas une adresse', subject: 'S', body: 'B' }), /destinataire/);
assert.ok(!/[\r\n]/.test(cleanAction({ type: 'mail_draft', to: 'a@b.fr', subject: 'S\r\nBcc: x@y.z', body: 'B' }).subject), 'no header injection');

// ---------- agenda ----------
const ics = icsFor({ ...ev, id: 'abc' });
assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
assert.match(ics, /DTSTART:20261210T133000Z\r\n/);
assert.match(ics, /DTEND:20261210T140000Z\r\n/);
assert.match(ics, /SUMMARY:Dentiste\r\n/);
assert.match(ics, /LOCATION:Cabinet\\, Lyon\r\n/);
assert.match(ics, /DESCRIPTION:Apporter la carte Vitale\r\n/);
assert.match(ics, /END:VCALENDAR\r\n$/);
assert.match(icsFor({ ...ev, title: 'a;b\nc' }), /SUMMARY:a\\;b\\nc/);
const g = new URL(googleLink(ev));
assert.strictEqual(g.origin + g.pathname, 'https://calendar.google.com/calendar/render');
assert.strictEqual(g.searchParams.get('dates'), '20261210T133000Z/20261210T140000Z');
assert.strictEqual(g.searchParams.get('text'), 'Dentiste');

// ---------- mail draft ----------
const mime = draftMime({ from: 'moi@exemple.fr', ...m });
assert.match(mime, /^From: moi@exemple\.fr\r\n/m);
assert.match(mime, /^To: secretariat@cabinet\.fr\r\n/m);
assert.match(mime, /^Subject: =\?UTF-8\?B\?/m);
assert.match(mime, /Content-Type: text\/plain; charset=UTF-8/);
assert.ok(Buffer.from(mime.split('\r\n\r\n')[1], 'base64').toString('utf8').includes('Je voudrais un rendez-vous.'));

(async () => {
  // the draft goes to the Drafts folder (whatever its name), flagged as a draft, never sent
  const calls = [];
  class FakeImap {
    constructor(o) { calls.push(['new', o.auth.user]); }
    on() {}
    async connect() { calls.push(['connect']); }
    async list() { return [{ path: 'INBOX', specialUse: '\\Inbox' }, { path: '[Gmail]/Brouillons', specialUse: '\\Drafts' }]; }
    async append(box, content, flags) { calls.push(['append', box, flags]); return { uid: 1 }; }
    async logout() { calls.push(['logout']); }
  }
  await appendDraft({ acct: { user: 'moi@exemple.fr' }, password: 'x', mime, ImapFlow: FakeImap });
  assert.deepStrictEqual(calls.find((c) => c[0] === 'append'), ['append', '[Gmail]/Brouillons', ['\\Draft', '\\Seen']]);
  assert.ok(calls.some((c) => c[0] === 'logout'));
  class NoDrafts extends FakeImap { async list() { return [{ path: 'INBOX' }, { path: 'Drafts' }]; } }
  calls.length = 0;
  await appendDraft({ acct: { user: 'u' }, password: 'x', mime, ImapFlow: NoDrafts });
  assert.strictEqual(calls.find((c) => c[0] === 'append')[1], 'Drafts', 'found by its name');
  class Nothing extends FakeImap { async list() { return [{ path: 'INBOX' }]; } }
  await assert.rejects(appendDraft({ acct: { user: 'u' }, password: 'x', mime, ImapFlow: Nothing }), /Brouillons introuvable/);

  // ---------- proposals, per conversation ----------
  const acts = new Actions();
  const p = acts.propose('c1', ev);
  assert.ok(p.id);
  assert.strictEqual(acts.list('c1').length, 1);
  assert.strictEqual(acts.list('c2').length, 0);
  assert.strictEqual(acts.get(p.id).title, 'Dentiste');
  acts.dismiss(p.id);
  assert.strictEqual(acts.list('c1').length, 0);
  for (let i = 0; i < 30; i++) acts.propose('c1', ev);
  assert.ok(acts.list('c1').length <= 10, 'bounded');

  // ---------- a recipient never seen in the mails is flagged ----------
  const vault = { items: new Map([['m1', { kind: 'mail', mail: { fromAddress: 'secretariat@cabinet.fr', to: [{ address: 'moi@exemple.fr' }] } }]]) };
  assert.strictEqual(knownAddress(vault, 'Secretariat@Cabinet.fr'), true);
  assert.strictEqual(knownAddress(vault, 'moi@exemple.fr'), true);
  assert.strictEqual(knownAddress(vault, 'inconnu@pirate.io'), false);

  // ---------- the Claude engine may prepare actions, except in the interview ----------
  const { buildArgs } = require(repo + '/lib/ai-claude');
  const arg = (args, flag) => args[args.indexOf(flag) + 1];
  const vv = { root: __dirname, mounts: [] };
  assert.ok(arg(buildArgs({ vault: vv, chatId: 'c' }), '--allowedTools').split(',').includes('mcp__cortex__prepare_action'));
  assert.ok(!arg(buildArgs({ vault: vv, chatId: 'c', mode: 'interview' }), '--allowedTools').split(',').includes('mcp__cortex__prepare_action'));
  assert.match(arg(buildArgs({ vault: vv, chatId: 'c' }), '--system-prompt'), /prepare_action/);

  console.log('actions: OK');
})().catch((e) => { console.error(e); process.exit(1); });
