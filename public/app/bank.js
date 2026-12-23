/* La banque dans Réglages (#accBank, rubrique « Mes Dépenses, Tricount ») : l'écran de public/bank-view.js, le même
   que sur le téléphone. Caché tant que le service n'est pas installé sur le serveur (scripts/vm/banque.sh).
   A classic script of public/index.html (see public/app/core.js). */
'use strict';
const bankScreen = CortexBank.mount($('#accBank'), {
  get: (p) => api(p),
  post: (p, body) => api(p, { method: 'POST', body }),
  say: (e) => CortexErrors.explain(e, { where: 'page' }).message,
  toast: (t, ms) => toast(t, ms),
});
// un état changé ailleurs (lecture du jour, retour de la banque, téléphone)
function bankChanged() { if (prefsShown('money')) bankScreen.refresh(); }
