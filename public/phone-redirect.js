// Téléphone : la page mobile de l'assistant (sauf si la version complète a été choisie). Chargé en tête de
// public/index.html, avant tout affichage (un fichier et non un script dans la page : la page n'exécute que les
// scripts de Cortex, Content-Security-Policy de server.js).
'use strict';
try { if (matchMedia('(pointer: coarse) and (max-width: 760px)').matches && localStorage.getItem('cortexFull') !== '1') location.replace('/m.html'); } catch { /* sans matchMedia ni stockage : la page complète */ }
