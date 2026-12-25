// What the user is waiting for goes before the background work. On a small server (2 processors), the index of the
// search by meaning took one of them for 50 minutes after an update, and the voice then needed longer to make a
// sentence than to say it (December 2026).
// A sentence to say or an answer being written holds (hold / during); the background work asks for its turn before each
// small batch (turn). Nothing can block it for good: a hold ends with its request, whatever happened to it, and after
// maxMs anyway; and while the user keeps talking, one batch still passes every turnMs.
'use strict';

const REST_MS = 8000; // calm for this long after the last one: the gap between two sentences is not a rest
const TURN_MS = 30e3;
const MAX_MS = 15 * 60e3;

class GiveWay {
  constructor({ restMs = REST_MS, turnMs = TURN_MS, maxMs = MAX_MS, tickMs = 250 } = {}) {
    Object.assign(this, { restMs, turnMs, maxMs, tickMs });
    this.holds = new Map(); // key -> since when
    this.last = -Infinity; // when the last hold ended
  }

  // -> the function that releases it (calling it twice changes nothing)
  hold() {
    const key = Symbol('hold');
    this.holds.set(key, performance.now());
    return () => { if (this.holds.delete(key)) this.last = performance.now(); };
  }

  // holds until the answer to a request is over: sent, failed, or its client gone ('close' says all three)
  during(res) {
    const release = this.hold();
    if (res.destroyed) release(); else res.once('close', release);
  }

  // something is being said or written right now
  get talking() {
    const now = performance.now();
    for (const [key, since] of this.holds) if (now - since > this.maxMs) this.holds.delete(key); // forgotten
    return this.holds.size > 0;
  }
  // how long since the last one ended (lib/calm.js: the automatic update waits for it too)
  get quietFor() { return performance.now() - this.last; }

  get busy() { return this.talking || this.quietFor < this.restMs; }

  // waits for a calm moment, or for its turn; wanted() false: nothing to do any more, no need to wait
  async turn(wanted = () => true) {
    const from = performance.now();
    while (wanted() && this.busy && performance.now() - from < this.turnMs) {
      await new Promise((r) => { setTimeout(r, this.tickMs).unref(); });
    }
  }
}

module.exports = { GiveWay };
