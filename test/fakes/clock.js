// The clock of a process moved by CORTEX_TEST_CLOCK milliseconds (read at each call): « il est 0 h 40 » without
// waiting for the night. Loaded by require, or by NODE_OPTIONS=--require in the processes a test starts.
'use strict';
const Real = globalThis.Date;
const shift = () => Number(process.env.CORTEX_TEST_CLOCK) || 0;
if (!Real.moved) {
  class Moved extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift()); }
    static now() { return Real.now() + shift(); }
  }
  Moved.moved = true;
  Moved.real = Real;
  globalThis.Date = Moved;
}
module.exports = { real: Real.real || Real };
