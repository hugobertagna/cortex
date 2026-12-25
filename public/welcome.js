// « Tu veux commencer par quoi ? » : trois choix à la toute première ouverture, partagé par l'accueil du PC
// (public/dashboard.js) et du téléphone (public/m/day.js). Montré seulement tant que Cortex est vide (fresh de
// /api/dashboard : aucune note à lui, aucune tâche, aucun compte) et que personne n'a choisi ou passé sur cet appareil.
'use strict';
window.CortexWelcome = (() => {
  const KEY = 'cortex.welcome';
  let seen = false; // aussi quand le navigateur ne garde rien
  const done = () => { try { return seen || localStorage.getItem(KEY) !== null; } catch { return seen; } };
  const shown = (d) => Boolean(d?.fresh) && !done();
  const close = () => { seen = true; try { localStorage.setItem(KEY, '1'); } catch { /* navigation privée */ } };
  /** choices : [[nom, libellé, ce que ça fait]] ; un clic se lit par data-w (« skip » = passer). */
  const html = (choices) => `<h2>Tu veux commencer par quoi ?</h2>
    <div class="w-ways">${choices.map(([k, name, what]) => `<button type="button" data-w="${k}"><b>${name}</b><span>${what}</span></button>`).join('')}</div>
    <button type="button" class="c-b text" data-w="skip">Passer</button>`;
  return { shown, close, html };
})();
