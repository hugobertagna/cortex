// Téléphone : la page mobile de l'assistant (sauf si la version complète a été choisie). Chargé en tête de
// public/index.html, avant tout affichage (un fichier et non un script dans la page : la page n'exécute que les
// scripts de Cortex, Content-Security-Policy de server.js).
'use strict';
// Le choix de la version complète ne vaut que pour cette visite (sessionStorage) : rouvrir Cortex (l'icône de l'écran
// d'accueil, un raccourci) ramène la page mobile. L'ancien choix gardé pour toujours (localStorage) est oublié.
try {
  localStorage.removeItem('cortexFull');
  if (matchMedia('(pointer: coarse) and (max-width: 760px)').matches && sessionStorage.getItem('cortexFull') !== '1') location.replace('/m.html');
} catch { /* sans matchMedia ni stockage : la page complète */ }
