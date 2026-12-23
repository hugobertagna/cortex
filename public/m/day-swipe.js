// Cortex sur téléphone : glisser une tâche d'Aujourd'hui vers la droite la supprime. Un raccourci : c'est la suppression de
// sa feuille (removeTask, day-sheet.js), avec son « Annuler ». La ligne suit le doigt et découvre « Supprimer » ; lâchée
// avant FAR_X, elle revient. Un geste parti du bord gauche est le Retour de Safari ; parti vers le haut ou le bas, c'est le
// défilement ou « tirer pour relire » (day.js), même s'il tourne ensuite.
'use strict';
const EDGE_X = 30;
const START_X = 10;
const FAR_X = 140;
let sw = null; // { row, t, x, y, on, far } : le doigt posé ; on : la ligne le suit

// Une ligne redessinée sous le doigt perdrait son geste : l'écran attend (dv.held) tant qu'un doigt ou une ligne bouge. Ce
// qu'il n'a pas dessiné l'est juste après le toucher, qui doit d'abord trouver sa ligne
const release = () => { dv.held--; if (dv.skipped) setTimeout(drawDay, 300); };
const swipeTo = (s, dx) => s.row.style.setProperty('--dx', dx + 'px');
function swipeBack(s) { // la ligne a repris sa place
  s.row.classList.remove('swipe', 'settle');
  s.row.style.removeProperty('--dx');
  s.row.querySelector('.swdel').remove();
  release();
}
function swipeOut(s) { // la ligne est sortie : elle le reste jusqu'au prochain dessin, même si un autre doigt le retient
  dv.html = '';
  release();
  removeTask(sameTask(s.t) || s.t);
}
// la ligne finit seule son chemin (--t2), sauf « réduire les animations »
function swipeSettle(s, dx, done) {
  if (calm.matches) { done(s); return; }
  s.row.classList.add('settle');
  swipeTo(s, dx);
  setTimeout(done, 220, s);
}
function swipeStop() { // annulé par le téléphone, un second doigt, ou un geste qui n'était pas le nôtre
  const s = sw;
  sw = null;
  if (s) { if (s.on) swipeBack(s); else release(); }
}
day.addEventListener('touchstart', (e) => {
  swipeStop();
  const row = e.target.closest('.trow');
  const p = e.touches[0];
  if (!row || row.matches('.swipe') || e.touches.length > 1 || dv.error || p.clientX < EDGE_X || e.target.closest('.ckz')) return;
  sw = { row, t: dv.rows[row.dataset.i], x: p.clientX, y: p.clientY, on: false, far: false };
  dv.held++;
}, { passive: true });
day.addEventListener('touchmove', (e) => {
  const s = sw;
  if (!s) return;
  const dx = e.touches[0].clientX - s.x;
  const dy = Math.abs(e.touches[0].clientY - s.y);
  if (!s.on) {
    if (Math.max(Math.abs(dx), dy) < START_X) return;
    if (dx < dy * 1.5) { swipeStop(); return; }
    s.on = true;
    pullStop();
    s.row.classList.add('swipe');
    s.row.insertAdjacentHTML('beforeend', `<span class="swdel" aria-hidden="true">${DI('trash')}<b>Supprimer</b></span>`);
  }
  if (e.cancelable) e.preventDefault(); // la page ne défile plus sous la ligne
  swipeTo(s, Math.max(0, Math.round(dx)));
  const far = dx >= FAR_X;
  if (far && !s.far) navigator.vibrate?.(12);
  s.far = far;
  s.row.querySelector('.swdel').classList.toggle('far', far);
}, { passive: false });
day.addEventListener('touchend', () => {
  const s = sw;
  if (!s?.on) { swipeStop(); return; }
  sw = null;
  if (s.far && !dv.error) swipeSettle(s, s.row.clientWidth, swipeOut); else swipeSettle(s, 0, swipeBack);
}, { passive: true });
day.addEventListener('touchcancel', swipeStop, { passive: true });
