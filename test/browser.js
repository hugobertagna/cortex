// The only door to Chromium for the tests: `require('./browser')` instead of `require('playwright')` (it throws the same
// way when Playwright is absent). The PC of whoever runs the tests must stay silent: --mute-audio does not cut the
// speech of Windows, so every context gets a silent voice before the scripts of its pages. A test that brings its own
// fake voice keeps it. test_browser checks this file, and that no other test starts a browser by itself.
/* global window -- silentVoice runs in the page */
'use strict';
const { chromium, devices } = require('playwright');

// `speechSynthesis` as a phone would have it, without a sound: one sentence at a time, `start` then `end`.
// It must never call, nor keep, the real speak().
function silentVoice() {
  const P = window.SpeechSynthesis?.prototype;
  if (!P) return;
  const list = [];
  let now = null;
  let timer = 0;
  let paused = false;
  const tell = (u, type, error) => {
    const o = { utterance: u, charIndex: 0, elapsedTime: 0 };
    try { u.dispatchEvent(error ? new window.SpeechSynthesisErrorEvent(type, { ...o, error }) : new window.SpeechSynthesisEvent(type, o)); } catch { /* not a real utterance */ }
  };
  const next = () => {
    if (now || paused || !list.length) return;
    now = list.shift();
    timer = setTimeout(() => { tell(now, 'start'); timer = setTimeout(() => { const u = now; now = null; tell(u, 'end'); next(); }, 40); }, 0);
  };
  const own = (name, d) => Object.defineProperty(P, name, { configurable: true, enumerable: true, ...d });
  own('speak', { writable: true, value: function speak(u) { list.push(u); next(); } });
  own('cancel', { writable: true, value: function cancel() {
    clearTimeout(timer);
    const cut = [now, ...list.splice(0)].filter(Boolean);
    now = null;
    for (const u of cut) setTimeout(() => tell(u, 'error', 'canceled'), 0);
  } });
  own('pause', { writable: true, value: function pause() { paused = true; } });
  own('resume', { writable: true, value: function resume() { paused = false; next(); } });
  own('speaking', { get: () => Boolean(now) });
  own('pending', { get: () => list.length > 0 });
  own('paused', { get: () => paused });
}

// CORTEX_TEST_SLOW=250: every answer reaches the page 250 ms late, and what it puts off for a moment comes 250 ms late too,
// as on a busy machine. A test that reads the screen without waiting for what must show then fails every time, not one time
// in a hundred. For looking for such tests only (docs/CADENCE.md): the CI never sets it.
function slowPage(ms) {
  const { fetch, setTimeout: later } = window;
  window.fetch = async (...a) => {
    try { return await fetch.apply(window, a); } finally { await new Promise((r) => { later(r, ms); }); }
  };
  window.setTimeout = (fn, d, ...a) => later(fn, d > 50 ? d : ms, ...a);
}
const SLOW = Number(process.env.CORTEX_TEST_SLOW) || 0;

async function launch(o = {}) {
  await require('./turn').keep(); // one browser suite at a time on this PC, whatever the conversation
  const browser = await chromium.launch({ ...o, args: [...new Set([...(o.args || []), '--mute-audio'])] });
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...a) => {
    const ctx = await newContext(...a);
    await ctx.addInitScript(silentVoice);
    if (SLOW) await ctx.addInitScript(slowPage, SLOW);
    return ctx;
  };
  // a page of its own: its context closes with it
  browser.newPage = async (...a) => {
    const ctx = await browser.newContext(...a);
    const page = await ctx.newPage();
    page.close = () => ctx.close();
    return page;
  };
  return browser;
}

module.exports = { chromium: { launch }, devices };
