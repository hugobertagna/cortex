// Ce qui se montre d'Argent quand rien n'y est relié (GET /api/spending/linked), partagé par la page du PC et le téléphone :
//   mount({ get, draw }) → { load(), linked(), sure() }
// linked() : Mes Dépenses, la banque, un tricount ou un groupe est là. Sinon le téléphone cache son onglet « Argent » (il reste dans
// Réglages), et les deux écrans cachent l'onglet « Groupes » (il reste dans « Plus »).
// sure() : le serveur l'a dit, ce n'est pas la valeur retenue. Pas encore su, ou réponse perdue : montré. Le dernier « rien » est retenu ici pour ne pas montrer puis retirer un onglet.
(function (root) {
  'use strict';
  const KEY = 'cortexMoneyNone';
  function mount({ get, draw }) {
    let seq = 0;
    let none = false;
    let sure = false;
    try { none = localStorage.getItem(KEY) === '1'; } catch { /* sans mémoire : montré */ }
    async function load() {
      const mine = ++seq;
      let r;
      try { r = await get('/api/spending/linked'); } catch { return; }
      if (mine !== seq || typeof r?.linked !== 'boolean' || (sure && none === !r.linked)) return;
      none = !r.linked;
      sure = true;
      try { localStorage.setItem(KEY, none ? '1' : ''); } catch { /* redemandé la prochaine fois */ }
      draw();
    }
    return { load, linked: () => !none, sure: () => sure };
  }
  root.CortexMoneyLinked = { mount };
})(typeof window === 'undefined' ? globalThis : window);
