// Clés d'accès (WebAuthn) de la connexion à distance : rempli par la tâche des passkeys.
'use strict';
function authenticationOptions() { throw new Error('Clés d\'accès pas encore disponibles'); }
async function verifyAuthentication() { return null; }
module.exports = { authenticationOptions, verifyAuthentication };
