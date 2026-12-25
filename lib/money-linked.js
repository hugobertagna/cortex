// Quelque chose est-il relié à Argent ? Mes Dépenses, un tricount, la banque ou un groupe : un seul suffit. Le seul calcul de Cortex :
// l'écran (GET /api/spending/linked, public/money-linked.js) et la première ouverture (`fresh` de GET /api/dashboard) s'en servent.
// Ce qui ne se lit pas, muet ou verrouillé, compte comme relié : rien ne se cache sur un doute.
'use strict';
/** → { linked, only : rien d'autre qu'un groupe, bank : la lecture du compte est installée ici } */
async function moneyLinks({ mesDepenses, tricount, bankBox, groups }) {
  try {
    const sure = Boolean(mesDepenses.status().connected || tricount.status().lists.length);
    const [bank, is, group] = await Promise.all([bankBox.link(), bankBox.bank.status(), sure || groups.any()]);
    const wired = Boolean(sure || bank.connected || bank.shut);
    return { linked: Boolean(wired || group), only: !wired && Boolean(group), bank: Boolean(is.installed) };
  } catch { return { linked: true, only: false, bank: false }; }
}
const moneyLinked = async (ctx) => (await moneyLinks(ctx)).linked;

module.exports = { moneyLinked, moneyLinks };
