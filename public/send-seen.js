// Un mail que tu as demandé d'envoyer ne part seul que si tu as pu l'arrêter : la page dit à Cortex quand sa carte est
// sous tes yeux, « Annuler l'envoi » compris, puis quand elle y est restée KEEP ms (lib/send-seen.js décide du reste).
// Partagé par le PC, le téléphone et les essais.
//   watch({ cards() → [{ a: la carte, stop: son bouton « Annuler l'envoi » }], post, changed }) → { look() }
//   leavesHtml(a), LATE : ce que dit la carte qui part seule, et celle qui ne part plus.
(function (root) {
  'use strict';
  const KEEP = 3000;
  const EACH = 250;
  const AGAIN = 1000; // Cortex n'a pas répondu, ou il est en train de le dire à voix haute : redit
  const LATE = '<b>Pas encore envoyé :</b> tu n\'as pas pu le voir.';
  const secs = (at) => Math.max(0, Math.ceil((at - Date.now()) / 1000));
  const leavesHtml = (a) => `<b>Envoi demandé.</b> ${a.autoWait ? 'Il part seulement si tu vois cette carte.' : `Il part dans <b class="c-num" data-left="${Number(a.autoAt)}">${secs(a.autoAt)}</b> s.`}`;

  // sur l'écran, et rien par-dessus (une fenêtre, l'écran de la voix) : un doigt posé là tomberait dessus
  function seen(el) {
    const doc = root.document;
    if (doc.visibilityState !== 'visible' || !el?.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    return [0.5, 0.15, 0.85].some((x) => { const top = doc.elementFromPoint(r.left + r.width * x, r.top + r.height / 2); return top && el.contains(top); });
  }

  function watch({ cards, post, changed }) {
    const of = new Map(); // id → { since : vue sans arrêt depuis, last : dernier envoi, kept, wait }
    let timer = null;
    let last = 0;
    async function tell(a, st, kept) {
      st.last = Date.now();
      try {
        const r = await post('/api/actions/shown', { id: a.id, ...(kept ? { kept } : {}) });
        if (kept) st.kept = true;
        // le direct peut manquer : l'heure du départ vient aussi d'ici
        if (r && a.autoAt && (r.autoAt !== a.autoAt || r.autoWait !== Boolean(a.autoWait))) { a.autoAt = r.autoAt; a.autoWait = r.autoWait; changed(); }
      } catch { /* redit au prochain regard */ }
    }
    function look() {
      const now = Date.now();
      const list = cards();
      if (list.length && !timer) timer = setInterval(look, EACH);
      if (!list.length) { clearInterval(timer); timer = null; of.clear(); return; }
      const slept = now - last > 4 * EACH; // la page dormait (téléphone verrouillé) : rien n'a été vu pendant ce temps
      last = now;
      for (const { a, stop } of list) {
        const st = of.get(a.id) || of.set(a.id, { since: 0, last: 0, kept: false, wait: true }).get(a.id);
        if (a.autoWait && !st.wait) Object.assign(st, { since: 0, kept: false }); // son délai a fini sans qu'on l'ait vue assez
        st.wait = Boolean(a.autoWait);
        if (!seen(stop)) {
          st.since = 0;
          // l'écran revient, son bouton est coupé en bas : amené sous les yeux, une fois
          const here = root.document.visibilityState === 'visible' && Boolean(stop?.getClientRects().length);
          if (here && a.autoWait && !st.brought) stop.scrollIntoView({ block: 'nearest' });
          st.brought = here;
          continue;
        }
        if (!st.since || slept) st.since = now;
        if (now - st.last < AGAIN) continue;
        if (a.autoWait) tell(a, st, false);
        else if (!st.kept && now - st.since >= KEEP) tell(a, st, true);
      }
    }
    root.document.addEventListener('visibilitychange', () => { if (root.document.visibilityState !== 'visible') for (const st of of.values()) st.since = 0; });
    return { look };
  }

  const api = { watch, leavesHtml, LATE, KEEP };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexSendSeen = api;
})(typeof window !== 'undefined' ? window : globalThis);
