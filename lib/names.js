// File names that Windows takes as they are, the same on every PC: shared by everything that names a file from
// outside (an import, a pasted picture, a mail's attachment, a file restored from the trash).
//   - no device name of Windows (CON, PRN, AUX, NUL, COM1-9, LPT1-9, also with an extension: « CON.pdf »);
//   - no dot or space at the end (Windows drops them: two names would become one);
//   - no control character, and none of the invisible ones that turn the text around (U+202E makes
//     « facture\u202efdp.exe » read « facture.exe.pdf »);
//   - none of the characters Windows refuses in a name (\ / : * ? " < > |).
'use strict';

// controls, and the marks that change the direction of the text (LRM, RLM, ALM, embeddings, overrides, isolates)
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const FORBIDDEN = /[\\/:*?"<>|]/g;
// « CON », « con.txt », « COM1.tar.gz », and the superscript digits Windows also takes as COM / LPT ports
const RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i; // « CON .pdf » too

/** Why this name is not safe on Windows, in French, or null when it is. */
function winNameProblem(name) {
  const n = String(name ?? '');
  if (!n || n === '.' || n === '..') return 'nom vide';
  if (new RegExp(HIDDEN.source).test(n)) return 'caractère invisible ou de contrôle';
  if (new RegExp(FORBIDDEN.source).test(n)) return 'caractère refusé par Windows';
  if (/[. ]$/.test(n)) return 'point ou espace à la fin';
  if (RESERVED.test(n.trimStart())) return 'nom réservé par Windows';
  if (n.length > 255) return 'nom trop long';
  return null;
}

/**
 * The same name made safe: hidden characters removed, refused ones replaced by « _ », dots and spaces taken off the
 * end, a device name prefixed by « _ » (« CON.pdf » -> « _CON.pdf »), cut at max characters (extension kept).
 * fallback when nothing is left.
 */
function winSafeName(name, { fallback = 'fichier', max = 200 } = {}) {
  let n = String(name ?? '').normalize('NFC').replace(/[\t\n\v\f\r]+/g, ' ').replace(HIDDEN, '').replace(FORBIDDEN, '_').replace(/\s+/g, ' ').trim();
  n = n.replace(/[. ]+$/, '');
  if (!n || /^\.+$/.test(n)) n = fallback;
  if (RESERVED.test(n)) n = '_' + n;
  if (n.length > max) {
    const e = (/\.[A-Za-z0-9]{1,8}$/.exec(n) || [''])[0];
    n = n.slice(0, max - e.length).replace(/[. ]+$/, '') + e;
  }
  return n;
}

module.exports = { winSafeName, winNameProblem };
