// public/bureau.html : la vue du Chrome du serveur (noVNC, servi par Cortex). Tu t'y connectes toi-même à un site ;
// ensuite « C'est fait » sur la carte de l'assistant le fait reprendre.
import RFB from '/vendor/novnc/core/rfb.js';

const $ = (id) => document.getElementById(id);
const state = (t) => { $('state').textContent = t; };
const info = await fetch('/api/desktop').then((r) => (r.ok ? r.json() : Promise.reject(new Error('Connexion Cortex requise'))));
const rfb = new RFB($('screen'), `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/desktop/ws`, { credentials: { password: info.password } });
rfb.scaleViewport = true;
rfb.resizeSession = false;
rfb.addEventListener('connect', () => state('Connecté'));
rfb.addEventListener('disconnect', () => state('Déconnecté'));
rfb.addEventListener('credentialsrequired', () => rfb.sendCredentials({ password: info.password }));
// sur le téléphone, le clavier ne s'ouvre qu'à la demande
$('kbd').addEventListener('click', () => rfb.focus());
$('done').addEventListener('click', () => { rfb.disconnect(); window.close(); history.back(); });
