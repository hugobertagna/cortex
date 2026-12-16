/* The motion of the home page tiles (public/dashboard.js draws them): under the mouse a tile tilts and a glare follows the pointer.
   The strength is clamp(170 / width, .12, 1) × 7deg: a big tile (the week) hardly moves, a small one tilts. Nothing under
   « prefers-reduced-motion: reduce » (read again when it changes), nothing on the week while a day is open, nor on a tile
   that holds an open window or a field being typed in, so a click never misses. No name is exported. */
(function () {
  const dash = document.getElementById('dash');
  if (!dash) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let tile = null;

  function rest(t) {
    if (!t) return;
    t.classList.remove('tilting');
    t.style.removeProperty('transform');
    t.style.removeProperty('--mx');
    t.style.removeProperty('--my');
  }

  function blocked(t, target) {
    const open = document.getElementById('dashDayOpen');
    if (t.classList.contains('t-week') && open && !open.hidden && open.getClientRects().length) return true;
    if (target.closest('[popover]') || t.querySelector(':popover-open')) return true;
    const a = document.activeElement;
    return Boolean(a && t.contains(a) && a.matches('input, textarea, select'));
  }

  dash.addEventListener('pointermove', (e) => {
    if (still.matches || e.pointerType === 'touch') { rest(tile); tile = null; return; }
    const t = e.target.closest('.tile');
    if (t !== tile) { rest(tile); tile = t; }
    if (!t) return;
    if (blocked(t, e.target)) { rest(t); return; }
    const r = t.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    const force = Math.min(1, Math.max(.12, 170 / r.width)) * 7;
    t.classList.add('tilting');
    t.style.transform = `perspective(900px) rotateX(${((.5 - y) * 2 * force).toFixed(2)}deg) rotateY(${((x - .5) * 2 * force).toFixed(2)}deg)`;
    t.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
    t.style.setProperty('--my', (y * 100).toFixed(1) + '%');
  });
  dash.addEventListener('pointerleave', () => { rest(tile); tile = null; });
  dash.addEventListener('pointercancel', () => { rest(tile); tile = null; });
  // the box just ticked: the check is drawn and the box bounces (a redraw of the rows adds nothing)
  dash.addEventListener('change', (e) => {
    const c = e.target;
    if (!c.classList || !c.classList.contains('tcheck') || still.matches) return;
    c.classList.add('ticked');
    setTimeout(() => c.classList.remove('ticked'), 600);
  });
  still.addEventListener('change', () => { if (still.matches) { rest(tile); tile = null; } });
})();
