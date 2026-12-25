// Quelque chose est-il relié à Argent ? Mes Dépenses, un tricount, la banque ou un groupe : un seul suffit. Le seul calcul de Cortex :
// l'écran (GET /api/spending/linked, public/money-linked.js) et la première ouverture (`fresh` de GET /api/dashboard) s'en servent.
// Ce qui ne se lit pas, muet ou verrouillé, compte comme relié : rien ne se cache sur un doute.
'use strict';
async function moneyLinked({ mesDepenses, tricount, bankBox, groups }) {
  try {
    if (mesDepenses.status().connected || tricount.status().lists.length) return true;
    const [bank, group] = await Promise.all([bankBox.link(), groups.any()]);
    return Boolean(bank.connected || bank.shut || group);
  } catch { return true; }
}

module.exports = { moneyLinked };
