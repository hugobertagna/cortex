// Une erreur que l'utilisateur peut lire : un message en français écrit ici, jamais un texte de la banque, et un code.
// Tout ce qui n'est pas un Refus sort du service comme « problème inattendu », sans détail (service.js).
'use strict';
class Refus extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
module.exports = { Refus };
