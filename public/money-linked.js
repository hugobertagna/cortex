// Ce qui se montre d'Argent quand rien n'y est relié (GET /api/spending/linked), partagé par la page du PC et le téléphone :
//   mount({ get, draw }) → { load(), linked(), sure(), only(), bank() }
// linked() : Mes Dépenses, la banque, un tricount ou un groupe est là. Sinon le téléphone cache son onglet « Argent » (⋯ dit
// quoi brancher), et les deux écrans cachent l'onglet « Groupes » (il reste dans « Plus »).
// only() : rien d'autre qu'un groupe ; l'écran Argent s'ouvre sur lui. bank() : la lecture du compte est installée.
// sure() : le serveur l'a dit, ce n'est pas la valeur retenue. Pas encore su, ou réponse perdue : montré. Le dernier « rien » est retenu ici pour ne pas montrer puis retirer un onglet.
(function (root) {
  'use strict';
  const KEY = 'cortexNoMoney';
  function mount({ get, draw }) {
    let seq = 0;
    let none = false;
    let sure = false;
    let last = {};
    try { none = localStorage.getItem(KEY) === '1'; } catch { /* sans mémoire : montré */ }
    async function load() {
      const mine = ++seq;
      let r;
      try { r = await get('/api/spending/linked'); } catch { return; }
      if (mine !== seq || typeof r?.linked !== 'boolean') return;
      const same = sure && none === !r.linked && last.bank === r.bank && last.only === r.only;
      last = r;
      if (same) return;
      none = !r.linked;
      sure = true;
      try { localStorage.setItem(KEY, none ? '1' : ''); } catch { /* redemandé la prochaine fois */ }
      draw();
    }
    return { load, linked: () => !none, sure: () => sure, only: () => Boolean(last.only), bank: () => Boolean(last.bank) };
  }
  root.CortexMoneyLinked = { mount };
})(typeof window === 'undefined' ? globalThis : window);
