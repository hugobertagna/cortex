// La saisie de la vue du navigateur du serveur (public/bureau.js), sans dépendance pour être testée seule : le champ du
// bas reçoit le clavier du téléphone et le remplissage de Bitwarden, et ce qui change est retapé à distance.

// ce qui a changé entre deux états du champ : combien de retours arrière, puis quels caractères ajouter
// (compté en caractères, pas en unités UTF-16 : un emoji est un seul caractère)
export function typed(prev, next) {
  const a = [...String(prev)];
  const b = [...String(next)];
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  return { back: a.length - i, add: b.slice(i).join('') };
}

const RETURN = 0xff0d;
// les keysyms X11 d'un texte (lookup : keysymdef de noVNC) ; un retour à la ligne est la touche Entrée
export function keysFor(text, keysymdef) {
  return [...String(text)].map((ch) => (ch === '\n' ? RETURN : keysymdef.lookup(ch.codePointAt(0))));
}
