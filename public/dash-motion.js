/* The motion of the home page tiles (public/dashboard.js draws them): under the mouse a tile tilts and a glare follows the pointer.
   The strength is clamp(170 / width, .12, 1) × 7deg: a big tile (the week) hardly moves, a small one tilts. Nothing under
   « prefers-reduced-motion: reduce » (read again when it changes), nothing on the week while a day is open, nor on a tile
   that holds an open window or a field being typed in, so a click never misses. No name is exported. */
(function () {
  const dash = document.getElementById('dash');
  if (!dash) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  // The hovered tile is read once when the pointer enters it (its box, and whether it is blocked); a move only stores the
  // pointer and asks for one write per frame. The box is read again after a scroll or a resize, « blocked » when a window
  // opens or closes, the focus moves or the day opens. Listeners are on #dash itself (never on a tile), so a tile drawn
  // again leaves nothing behind: a tile no longer in the page is dropped.
  let tile = null; let box = null; let held = false; let last = null; let frame = 0; let lastTarget = null;

  function rest(t) {
    if (!t) return;
    t.classList.remove('tilting');
    t.style.removeProperty('transform');
    t.style.removeProperty('--mx');
    t.style.removeProperty('--my');
  }
  function drop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0; last = null;
    rest(tile);
    tile = null; box = null; held = false; lastTarget = null;
  }

  function blocked(t, target) {
    const open = document.getElementById('dashDayOpen');
    if (t.classList.contains('t-week') && open && !open.hidden && open.getClientRects().length) return true;
    if ((target && target.closest('[popover]')) || t.querySelector(':popover-open')) return true;
    const a = document.activeElement;
    return Boolean(a && t.contains(a) && a.matches('input, textarea, select'));
  }
  function recheck() { // something that decides « blocked » changed
    if (!tile) return;
    if (!tile.isConnected) { drop(); return; }
    held = blocked(tile, lastTarget);
    if (held) { if (frame) cancelAnimationFrame(frame); frame = 0; rest(tile); } else if (last) schedule();
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(paint); }

  function paint() {
    frame = 0;
    if (!tile || !last || held || still.matches) return;
    if (!tile.isConnected) { drop(); return; }
    if (!box) box = tile.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (last.x - box.left) / box.width));
    const y = Math.min(1, Math.max(0, (last.y - box.top) / box.height));
    const force = Math.min(1, Math.max(.12, 170 / box.width)) * 7;
    tile.classList.add('tilting');
    tile.style.transform = `perspective(900px) rotateX(${((.5 - y) * 2 * force).toFixed(2)}deg) rotateY(${((x - .5) * 2 * force).toFixed(2)}deg)`;
    tile.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
    tile.style.setProperty('--my', (y * 100).toFixed(1) + '%');
  }

  dash.addEventListener('pointerover', (e) => { // the pointer entered a tile (or an element of it)
    if (still.matches || e.pointerType === 'touch') { drop(); return; }
    const t = e.target.closest('.tile');
    if (!t) { drop(); return; }
    lastTarget = e.target;
    if (t !== tile) {
      drop();
      tile = t; lastTarget = e.target;
      box = t.getBoundingClientRect();
    }
    held = blocked(t, e.target);
    if (held) rest(t);
  });
  dash.addEventListener('pointermove', (e) => {
    if (!tile || held || still.matches || e.pointerType === 'touch') return;
    last = { x: e.clientX, y: e.clientY };
    schedule();
  });
  dash.addEventListener('pointerleave', drop);
  dash.addEventListener('pointercancel', drop);
  addEventListener('scroll', () => { box = null; }, { capture: true, passive: true });
  addEventListener('resize', () => { box = null; });
  document.addEventListener('toggle', recheck, true); // a popover opens or closes (toggle does not bubble)
  dash.addEventListener('focusin', recheck);
  dash.addEventListener('focusout', () => setTimeout(recheck));
  const dayOpen = document.getElementById('dashDayOpen');
  if (dayOpen) new MutationObserver(recheck).observe(dayOpen, { attributes: true, attributeFilter: ['hidden', 'class'] });
  // the box just ticked: the check is drawn and the box bounces (a redraw of the rows adds nothing)
  dash.addEventListener('change', (e) => {
    const c = e.target;
    if (!c.classList || !c.classList.contains('tcheck') || still.matches) return;
    c.classList.add('ticked');
    setTimeout(() => c.classList.remove('ticked'), 600);
  });
  still.addEventListener('change', () => { if (still.matches) drop(); });
})();
