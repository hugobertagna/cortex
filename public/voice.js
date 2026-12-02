// Cortex sur téléphone : outils de la page mobile (public/m.js), sans dépendance au navigateur pour être
// testés par require(). Le flux de l'assistant (événements « data: {…} »), le texte lu à voix haute
// (le Markdown devient des phrases simples) et le choix d'une voix française.
(function (root) {
  'use strict';
  const MAX_SPEECH = 1500;
  const PLACEHOLDERS = new Set(['(code)', '(tableau)']);

  // morceaux reçus -> événements complets + reste à compléter par le morceau suivant
  function parseEvents(buf) {
    const events = [];
    let rest = String(buf || '');
    let i;
    while ((i = rest.indexOf('\n\n')) >= 0) {
      const chunk = rest.slice(0, i);
      rest = rest.slice(i + 2);
      if (!chunk.startsWith('data: ')) continue;
      try { events.push(JSON.parse(chunk.slice(6))); } catch { /* ligne illisible */ }
    }
    return { events, rest };
  }

  // Markdown -> texte à lire : liens, emphases et titres deviennent du texte, le code et les tableaux un mot
  function speakable(md) {
    let s = String(md || '')
      .replace(/```[\s\S]*?(```|$)/g, '\n(code)\n')
      .replace(/(^|\n)(\|[^\n]*\|[ \t]*(\n|$))+/g, '\n(tableau)\n')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, '(lien)')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/(\*|_)(\S(?:.*?\S)?)\1/g, '$2');
    const lines = s.split('\n')
      .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/, '').trim())
      .filter(Boolean)
      .map((l) => (PLACEHOLDERS.has(l) || /[.!?…:;]$/.test(l) ? l : l + '.'));
    s = lines.join(' ');
    return s.length > MAX_SPEECH ? s.slice(0, MAX_SPEECH - 2).replace(/\s+\S*$/, '') + ' …' : s;
  }

  // une voix fr-FR, sinon une autre voix française, sinon aucune (la voix par défaut)
  function pickVoice(voices) {
    const list = Array.from(voices || []);
    return list.find((v) => /^fr[-_]FR/i.test(v.lang)) || list.find((v) => /^fr/i.test(v.lang)) || null;
  }

  const api = { parseEvents, speakable, pickVoice };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexVoice = api;
})(typeof self !== 'undefined' ? self : this);
