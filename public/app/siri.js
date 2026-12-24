/* « Dis Siri, Cortex » dans Réglages (#prefsSiri, rubrique « Assistant ») : l'écran de public/siri-view.js, le même que
   sur le téléphone. La clé montrée est oubliée dès qu'on y revient.
   A classic script of public/index.html (see public/app/core.js). */
'use strict';
const siriScreen = CortexSiri.mount($('#prefsSiri'), {
  get: (p) => api(p),
  post: (p, body) => api(p, { method: 'POST', body }),
  say: (e) => CortexErrors.explain(e, { where: 'page' }).message,
  toast: (t, ms) => toast(t, ms),
});
onPrefsOpen('#prefsSiri', () => { siriScreen.clear(); return siriScreen.refresh(); });
// un iPhone ajouté, réglé ou retiré ailleurs
function siriChanged() { if (prefsShown('ai')) siriScreen.refresh().catch(() => {}); }
