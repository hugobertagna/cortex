/* Les propriétés d'une note (« --- … --- » tout en haut), lues d'une seule façon par le serveur (lib/vault.js) et la page
   (public/app/markdown.js), sinon un même mot serait compris ici et pas là. Une clé : lettres (accents compris), chiffres,
   « _ - . » et espaces ; elle est rendue en NFC, car un Mac ou un copier-coller peut écrire « é » en deux signes. Une ligne
   qui n'est pas une clé ferme la liste d'avant ; ni une ligne vide, ni un commentaire, ni la suite d'un élément (une ligne
   en retrait) ne la ferment. Le texte vient de n'importe où : lecture linéaire, le « : » se cherche par indexOf. */
(function (root) {
  'use strict';
  const KEY = /^[\p{L}\p{M}\p{N}_\-. ]+$/u;

  function keyOf(line) {
    const i = line.indexOf(':');
    const key = i > 0 ? line.slice(0, i) : '';
    return key.trim() && KEY.test(key) ? { key: key.trim().normalize('NFC'), value: line.slice(i + 1).trim() } : null;
  }

  /** → null sans propriétés, ou { entries: [{ key, value, items }], body } ; value et items tels qu'écrits, guillemets compris */
  function read(content) {
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
    if (!m) return null;
    const entries = [];
    let last = null; // la clé à qui va la liste qui suit
    for (const line of m[1].split(/\r?\n/)) {
      const text = line.trim();
      if (!text || text === '-' || text[0] === '#') continue;
      const dash = /^\s*-\s+/.exec(line);
      if (dash) { last?.items.push(line.slice(dash[0].length)); continue; }
      const kv = keyOf(line);
      if (kv) entries.push(last = { ...kv, items: [] });
      else if (!/^\s/.test(line) || text.endsWith(':')) last = null;
    }
    return { entries, body: content.slice(m[0].length) };
  }

  const api = { read };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexProps = api;
})(typeof self !== 'undefined' ? self : this);
