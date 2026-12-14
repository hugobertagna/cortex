// Réception immédiate : une connexion IMAP IDLE par boîte Gmail (lib/mail-watch.js)
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { getEventListeners } = require('events');
const { watchMailbox, coalesce } = require('../lib/mail-watch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function fakeServer({ failFirst = 0 } = {}) {
  const st = { connects: 0, opened: [], logouts: 0, clients: [], times: [] };
  const connect = async () => {
    st.connects++;
    st.times.push(Date.now());
    if (st.connects <= failFirst) throw new Error('réseau coupé');
    const c = new EventEmitter();
    c.mailboxOpen = async (box) => { st.opened.push(box); };
    c.logout = async () => { st.logouts++; c.emit('close'); };
    st.clients.push(c);
    return c;
  };
  return { st, connect };
}

(async () => {
  // a burst of 10 mails: one call
  let srv = fakeServer();
  let calls = 0;
  let ctrl = new AbortController();
  const w = watchMailbox({ acct: {}, password: 'x', box: '[Gmail]/Tous les messages', connect: srv.connect, onNew: () => { calls++; }, signal: ctrl.signal, debounceMs: 100, retry: { first: 30, max: 120 } });
  await sleep(20);
  assert.deepStrictEqual(srv.st.opened, ['[Gmail]/Tous les messages']);
  for (let i = 0; i < 10; i++) { srv.st.clients[0].emit('exists', { count: 100 + i, prevCount: 99 + i }); await sleep(5); }
  await sleep(200);
  assert.strictEqual(calls, 1, 'one pass for the burst');
  // the connection drops: back after `first`
  srv.st.clients[0].emit('close');
  await sleep(80);
  assert.strictEqual(srv.st.connects, 2, 'reconnected');
  // stopped: logout, no reconnection
  ctrl.abort();
  await w;
  assert.ok(srv.st.logouts >= 1);
  await sleep(100);
  assert.strictEqual(srv.st.connects, 2);

  // the network is down: waits doubled, capped
  srv = fakeServer({ failFirst: 4 });
  ctrl = new AbortController();
  const w2 = watchMailbox({ acct: {}, password: 'x', connect: srv.connect, onNew: () => {}, signal: ctrl.signal, debounceMs: 10, retry: { first: 20, max: 50 } });
  await sleep(300);
  const gaps = srv.st.times.slice(1, 5).map((t, i) => t - srv.st.times[i]);
  assert.ok(gaps[0] >= 15 && gaps[1] >= 35, 'doubled: ' + gaps);
  assert.ok(gaps[3] < 90, 'capped at max: ' + gaps);
  assert.strictEqual(srv.st.opened.length, 1, 'connected in the end');
  ctrl.abort();
  await w2;

  // review: a night of dropped connections leaves no listener behind on the signal
  srv = fakeServer({ failFirst: 3 });
  ctrl = new AbortController();
  const w3 = watchMailbox({ acct: {}, password: 'x', connect: srv.connect, onNew: () => {}, signal: ctrl.signal, debounceMs: 10, retry: { first: 5, max: 5 } });
  await sleep(60);
  for (let i = 0; i < 5; i++) { srv.st.clients.at(-1).emit('close'); await sleep(30); }
  assert.ok(getEventListeners(ctrl.signal, 'abort').length <= 1, 'listeners: ' + getEventListeners(ctrl.signal, 'abort').length);
  ctrl.abort();
  await w3;

  // a server that drops the connection right after opening it: the wait keeps growing, no reconnection every 5 s
  srv = fakeServer();
  const conn = srv.connect;
  srv.connect = async () => { const c = await conn(); const open = c.mailboxOpen; c.mailboxOpen = async (b) => { await open(b); setTimeout(() => c.emit('close'), 1); }; return c; };
  ctrl = new AbortController();
  const w4 = watchMailbox({ acct: {}, password: 'x', connect: srv.connect, onNew: () => {}, signal: ctrl.signal, debounceMs: 10, retry: { first: 40, max: 1000, healthy: 1000 } });
  await sleep(700);
  const g4 = srv.st.times.slice(1).map((t, i) => t - srv.st.times[i]);
  assert.ok(g4.length >= 3 && g4[2] >= 130, 'doubled although it connected: ' + g4);
  ctrl.abort();
  await w4;

  // review: a mail while a pass runs is read right after it, not an hour later; a burst of calls makes one more pass
  let runs = 0; let release;
  const pass = coalesce(async () => { runs++; await new Promise((r) => { release = r; }); });
  pass(); pass(); pass();
  assert.strictEqual(runs, 1);
  release(); await sleep(10);
  assert.strictEqual(runs, 2, 'one more pass for the calls made meanwhile');
  release(); await sleep(10);
  assert.strictEqual(runs, 2);
  console.log('mail-watch: OK');
})().catch((e) => { console.error(e); process.exit(1); });
