// La banque sur le téléphone (page ⋯, #bankBtn) : l'écran de public/bank-view.js, le même que dans Réglages du PC. La ligne
// n'est là que si le service est installé sur le serveur (scripts/vm/banque.sh).
'use strict';
const bankBox = $('#bankBox');
const bankScreen = window.CortexBank.mount($('#bankBody'), { get: getJson, post, say: (e) => said(e).message, toast });
async function bankLine() {
  const st = await bankScreen.refresh().catch(() => null);
  $('#bankBtn').hidden = !st?.installed;
  const say = { new: 'Lire ton compte courant', locked: 'Verrouillée : ton mot de passe est attendu', unlinked: 'Pas encore reliée', ok: 'Reliée', renew: 'Accord à renouveler', expired: 'Accord fini', down: 'Ne répond pas' };
  $('#bankLine').textContent = say[st?.state] || '';
  acBankIs(st);
}
function bankOpen() { openPanel('bank', bankBox, bankClose); bankLine(); }
function bankClose() { bankScreen.clear(); closePanel('bank', bankBox); }
$('#bankBtn').addEventListener('click', bankOpen);
$('#bankBack').addEventListener('click', bankClose);
$('#more').addEventListener('click', bankLine);
// un état changé ailleurs (lecture du jour, retour de la banque, PC)
function bankChanged() { if (!bankBox.hidden || !$('#moreBox').hidden || acShown()) bankLine(); }
