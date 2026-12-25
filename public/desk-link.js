// Le lien vers l'écran du serveur (la vue /bureau), quand un site attend l'utilisateur : se connecter, taper un code, regarder.
// Une carte « site_login » (lib/actions.js), et partout les mêmes mots : le bouton du PC, du téléphone et du mode vocal,
// et la phrase que Cortex dit lui-même (lib/routes/ai.js). Partagé avec les essais par require. Rien d'ici ne se connecte,
// et l'adresse du site n'est jamais dans le lien : la vue la relit chez Cortex, avec la carte.
(function (root) {
  'use strict';
  const site = (a) => { const s = String(a.site || '').replace(/\s+/g, ' ').trim(); return s.length > 40 ? s.slice(0, 39).trim() + '…' : s; };
  /** Le bouton : « Se connecter à Planity ». */
  const label = (a) => (a.need === 'code' ? `Taper le code pour ${site(a)}` : a.need === 'look' ? `Voir l'écran de ${site(a)}` : `Se connecter à ${site(a)}`);
  /** Le vrai site, à montrer à côté : le nom vient de l'assistant, l'adresse ne ment pas. */
  const host = (a) => { try { return new URL(a.url).hostname.replace(/^www\./, ''); } catch { return ''; } };
  /** Ce que Cortex dit. screen: false = personne ne regarde (Siri) : quoi ouvrir. */
  const line = (a, { screen = true } = {}) => `${a.need === 'code' ? `${site(a)} te demande un code.` : a.need === 'look' ? `${site(a)} a besoin de toi à l'écran.` : `${site(a)} te demande de te connecter.`} ${
    screen ? 'Touche le bouton à l\'écran.' : 'Ouvre Cortex, puis Assistant, puis tes conversations : le bouton est dans la première.'}`;
  /** voice : ouvert depuis le mode vocal, qui reprend au retour ; pc : la page du PC. */
  const href = (a, chat, { voice = false, pc = false } = {}) => `/bureau?a=${encodeURIComponent(a.id)}&c=${encodeURIComponent(chat || a.chatId || '')}${voice ? '&v=1' : ''}${pc ? '&pc=1' : ''}`;

  const api = { label, host, line, href };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexDesk = api;
})(typeof window !== 'undefined' ? window : globalThis);
