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

// le retour vers la conversation depuis la vue : /m.html, avec la carte à valider et la conversation si elles sont
// connues (des identifiants courts, lettres, chiffres, - et _ ; autre chose est ignoré, jamais une autre adresse)
const ID = /^[\w-]{1,80}$/;
export function backTo(search) {
  const p = new URLSearchParams(String(search || ''));
  const a = p.get('a');
  const c = p.get('c');
  const out = new URLSearchParams();
  if (a && ID.test(a)) out.set('web', a);
  if (c && ID.test(c)) out.set('c', c);
  if (out.has('web') && p.get('v') === '1') out.set('vocal', '1'); // parti du mode vocal : il reprend
  const s = out.toString();
  return (p.get('pc') === '1' ? '/' : '/m.html') + (s ? '?' + s : '');
}

// un doigt qui glisse fait défiler la page (comme deux doigts dans noVNC) : le geste « drag » devient « twodrag »,
// avec le déplacement depuis le début du geste comme ampleur, à l'endroit où il a commencé
export function asScroll(type, detail, start) {
  const s = start || { x: detail.clientX, y: detail.clientY };
  return {
    type,
    detail: { type: 'twodrag', clientX: s.x, clientY: s.y, magnitudeX: (detail.clientX - s.x) * 1.5, magnitudeY: (detail.clientY - s.y) * 1.5 },
  };
}
