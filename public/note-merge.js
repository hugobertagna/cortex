// Deux versions d'une même note, changées chacune de son côté (deux PC, une tâche cochée pendant qu'on tape) : réunies
// quand elles ne touchent pas aux mêmes lignes, sinon à l'utilisateur de choisir. Partagé par la page (editor.js), le
// serveur (lib/conflicts.js) et les tests par require.
(function (root) {
  'use strict';
  // ce qu'une version change de la base : les lignes base[from, to[ remplacées par `lines`
  function change(base, mine) {
    let from = 0;
    while (from < base.length && from < mine.length && base[from] === mine[from]) from++;
    let end = 0;
    while (end < base.length - from && end < mine.length - from && base[base.length - 1 - end] === mine[mine.length - 1 - end]) end++;
    return { from, to: base.length - end, lines: mine.slice(from, mine.length - end) };
  }
  // les deux changements dans un même texte ; null s'ils se touchent (la même ligne, deux lignes voisines, le même endroit)
  function merge(base, mine, theirs) {
    if (mine === theirs || theirs === base) return mine;
    if (mine === base) return theirs;
    const lines = base.split('\n');
    const a = change(lines, mine.split('\n'));
    const b = change(lines, theirs.split('\n'));
    const [first, second] = a.from <= b.from ? [a, b] : [b, a];
    if (first.to >= second.from) return null;
    return [...lines.slice(0, first.from), ...first.lines, ...lines.slice(first.to, second.from), ...second.lines, ...lines.slice(second.to)].join('\n');
  }
  // la première version, puis les lignes que seule l'autre contient
  function both(a, b) {
    const have = new Set(a.split('\n').map((l) => l.trim()).filter(Boolean));
    const extra = b.split('\n').filter((l) => l.trim() && !have.has(l.trim()));
    return extra.length ? `${a.replace(/\s+$/, '')}\n\n${extra.join('\n')}\n` : a;
  }
  const api = { merge, both };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexMerge = api;
})(typeof window !== 'undefined' ? window : globalThis);
