// Les mises à jour en direct (GET /api/events), les mêmes pour le PC (public/app/boot.js) et le téléphone (public/m/review.js).
// Un EventSource qui reçoit autre chose que 200 (le relais https rend 502 pendant que le serveur redémarre) s'arrête pour
// toujours : c'est donc ici qu'il est refait, après 1 s, puis 2, 4… 30 au plus, et tout de suite quand la page revient à
// l'écran ou que le réseau revient. Avant chaque nouvel essai, une petite demande dit si la session est finie (401) : là, on
// s'arrête, signIn() fait le reste.
// Une page lit d'abord, puis se branche : ce qui est dit entre les deux n'arrive à personne. Le premier message du serveur
// (« hello ») dit donc depuis quand il a parlé : après le début de cette page, elle relit, comme après une coupure.
(function (root) {
  'use strict';
  const FIRST = 1000;
  const MAX = 30e3;
  const SAY = 1200; // une coupure plus courte ne se dit pas
  const STEADY = 10e3; // branché depuis ce temps : la prochaine attente repart de FIRST
  const LATE = 15e3; // ni oui ni non
  const AWAY = 2 * 60e3; // page cachée plus longtemps : un téléphone a pu couper le flux sans que la page le sache
  /**
   * h : message(événement) ; open(again) : branché, again : des événements ont pu être manqués, tout est à relire ;
   * lost(oui) : le flux est coupé, ou revenu ; signIn() : la session est finie.
   */
  function connect(h) {
    let es = null;
    let turn = 0; // un essai plus récent annule celui d'avant
    let wait = FIRST;
    let on = false;
    let missed = false;
    let fresh = true; // pas encore branchée une seule fois
    let hidden = 0;
    let next = 0; // le prochain essai, ou la fin de celui-ci
    let say = 0;
    let steady = 0;
    const again = () => {
      on = false;
      missed = true;
      turn++;
      es?.close();
      clearTimeout(steady);
      clearTimeout(next);
      next = setTimeout(go, wait);
      wait = Math.min(wait * 2, MAX);
      say = say || setTimeout(() => h.lost(true), SAY);
    };
    function hello({ ago }) {
      const late = fresh && ago != null && ago < root.performance.now();
      fresh = false;
      if (late) h.open(true);
    }
    async function go() {
      const me = ++turn;
      clearTimeout(next);
      es?.close();
      if (missed) {
        let r = null;
        const stop = new AbortController();
        const late = setTimeout(() => stop.abort(), LATE);
        try { r = await fetch('/api/info', { cache: 'no-store', signal: stop.signal }); } catch { /* injoignable */ }
        clearTimeout(late);
        if (me !== turn) return;
        if (r?.status === 401) { on = false; clearTimeout(say); say = 0; h.signIn(); return; }
        if (!r?.ok) { again(); return; }
      }
      es = new EventSource('/api/events');
      next = setTimeout(() => { if (me === turn) again(); }, LATE);
      es.onerror = () => { if (me === turn) again(); };
      es.onmessage = (m) => { let ev; try { ev = JSON.parse(m.data); } catch { return; } if (me !== turn) return; if (ev.type === 'hello') hello(ev); else h.message(ev); };
      es.onopen = () => {
        if (me !== turn) return;
        clearTimeout(next);
        clearTimeout(say);
        say = 0;
        on = true;
        steady = setTimeout(() => { wait = FIRST; }, STEADY);
        const all = missed;
        if (all) fresh = false; // tout est relu, de toute façon
        missed = false;
        h.lost(false);
        h.open(all);
      };
    }
    const now = () => { wait = FIRST; missed = true; clearTimeout(steady); go(); };
    root.document.addEventListener('visibilitychange', () => {
      if (root.document.hidden) hidden = Date.now(); else if (!on || (hidden && Date.now() - hidden > AWAY)) now();
    });
    root.addEventListener('online', now); // un autre réseau : l'ancien flux est mort
    go();
  }
  root.CortexLive = { connect };
})(window);
