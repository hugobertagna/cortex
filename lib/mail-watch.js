// Mails seen as they arrive: one IMAP IDLE connection per Gmail box (imapflow idles by itself once the mailbox is
// open and nothing else is asked). A new mail (« exists ») calls onNew once the burst is over (debounceMs); a dropped
// connection (sleep of the PC, network) comes back after a wait doubled at each failure, capped, reset once connected.
// The 15 min sync stays the safety net (lib/accounts.js).
'use strict';

const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) return resolve();
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

// connect: () -> an ImapFlow client, connected (lib/mail.js connect, injectable for tests)
async function watchMailbox({ acct, password, ImapFlow, connect, onNew, signal, box = 'INBOX', debounceMs = 10000, retry = { first: 5000, max: 300000 } }) {
  const open = connect || ((o) => require('./mail').connect({ acct: o.acct, password: o.password, ImapFlow: o.ImapFlow || require('imapflow').ImapFlow }));
  let wait = retry.first;
  while (!signal?.aborted) {
    let client = null;
    try {
      client = await open({ acct, password, ImapFlow });
      await client.mailboxOpen(box);
      wait = retry.first;
      await new Promise((resolve) => {
        let timer = null;
        client.on('exists', () => { clearTimeout(timer); timer = setTimeout(() => { Promise.resolve().then(onNew).catch(() => {}); }, debounceMs); });
        client.on('close', () => { clearTimeout(timer); resolve(); });
        signal?.addEventListener('abort', () => { clearTimeout(timer); Promise.resolve(client.logout()).catch(() => {}).finally(resolve); }, { once: true });
      });
    } catch (e) {
      if (e && e.code === 'auth') return; // the password was refused: the sync tells the user, no loop of refusals
      try { client?.close?.(); } catch { /* gone */ }
    }
    if (signal?.aborted) break;
    await sleep(wait, signal);
    wait = Math.min(wait * 2, retry.max);
  }
}

module.exports = { watchMailbox };
