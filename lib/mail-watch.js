// Mails seen as they arrive: one IMAP IDLE connection per Gmail box (imapflow idles by itself once the mailbox is
// open and nothing else is asked). A new mail (« exists ») calls onNew once the burst is over (debounceMs); a dropped
// connection (sleep of the PC, network) comes back after a wait doubled at each failure, capped, reset once connected.
// The 15 min sync stays the safety net (lib/accounts.js).
'use strict';

// a wait the signal cuts short; its listener is removed either way (a night of retries leaves none behind)
const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) return resolve();
  const done = () => { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); };
  const t = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
});

// fn run at once; called again while it runs: one more run right after (never two at the same time, never lost)
function coalesce(fn) {
  let running = false;
  let again = false;
  const go = async () => {
    if (running) { again = true; return; }
    running = true;
    try { do { again = false; try { await fn(); } catch { /* the next call tries again */ } } while (again); } finally { running = false; }
  };
  return go;
}

// connect: () -> an ImapFlow client, connected (lib/mail.js connect, injectable for tests)
async function watchMailbox({ acct, password, ImapFlow, connect, onNew, signal, box = 'INBOX', debounceMs = 10000, retry = {} }) {
  const { first = 5000, max = 300000, healthy = 60000 } = retry; // healthy: a connection that lasted this long resets the wait
  const open = connect || ((o) => require('./mail').connect({ acct: o.acct, password: o.password, ImapFlow: o.ImapFlow || require('imapflow').ImapFlow }));
  let wait = first;
  while (!signal?.aborted) {
    let client = null;
    try {
      // password: may be a function, asked again at each connection (a Google token lasts one hour)
      client = await open({ acct, password: typeof password === 'function' ? await password() : password, ImapFlow });
      await client.mailboxOpen(box);
      const since = Date.now();
      await new Promise((resolve) => {
        let timer = null;
        const stop = () => { clearTimeout(timer); Promise.resolve(client.logout()).catch(() => {}).finally(end); };
        const end = () => { clearTimeout(timer); signal?.removeEventListener('abort', stop); resolve(); };
        client.on('exists', () => { clearTimeout(timer); timer = setTimeout(() => { Promise.resolve().then(onNew).catch(() => {}); }, debounceMs); });
        client.on('close', end);
        signal?.addEventListener('abort', stop, { once: true });
      });
      if (Date.now() - since >= healthy) wait = first; // dropped right after opening: the wait keeps growing
    } catch (e) {
      if (e && (e.code === 'auth' || e.code === 'relogin')) return; // the password (or the Google sign-in) was refused: the sync tells the user, no loop of refusals
      try { client?.close?.(); } catch { /* gone */ }
    }
    if (signal?.aborted) break;
    await sleep(wait, signal);
    wait = Math.min(wait * 2, max);
  }
}

module.exports = { watchMailbox, coalesce };
