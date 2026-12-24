/* Cortex page — les opérations de la banque dans Argent (lib/bank-box.js, GET /api/bank-cards) : leurs lignes sont dans
   « Mon compte » (public/app/account.js), leurs cartes sont dans la même pile que celles des mails et de Tricount (public/spending-view.js, public/bank-card-view.js). Rien
   ne se montre tant que la banque n'est pas reliée. La relier : Réglages. */
'use strict';
const bankState = { data: null, all: false, seq: 0 };
// dépassée par une autre lecture (un événement du serveur), elle attend celle-là : après `await`, la liste est à jour
function bankBlock(how) { return (bankState.last = bankRead(how)); }
async function bankRead({ fresh = false } = {}) {
  const seq = ++bankState.seq;
  let d = null;
  let ok = true;
  const query = [fresh ? 'fresh=1' : '', bankState.all ? 'all=1' : ''].filter(Boolean).join('&');
  try { d = await api('/api/bank-cards' + (query ? '?' + query : '')); } catch { d = bankState.data; ok = false; } // ce qui était lu reste
  if (seq !== bankState.seq) return bankState.last;
  bankState.data = d;
  if (ok) for (const [k, v] of moneyState.done) if (v.at < seq) moneyState.done.delete(k); // redit par le serveur
  drawSpend();
  moneyChanged();
  loadSubs(); // un débit de plus, ou un nom donné dans Mes Dépenses
}
// « Relier à ma banque » (les dépenses déjà là) ; « Ajouter… » : un achat vu dans un mail et pas sur le compte devient la carte à l'écran
$('#spendView').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-bk-now], [data-bk-link]');
  if (!b) return;
  b.disabled = true;
  if (b.dataset.bkLink) { try { await spendPost('/api/bank-cards/link', { count: Number(b.dataset.bkLink) }); } catch (err) { toastError(err); } await bankBlock(); return; }
  try { await spendPost('/api/bank-cards/propose', { key: b.dataset.bkNow }); await spendingBlock(); spendState.pile?.go(window.CortexSpending.keyOf('mail', b.dataset.bkNow)); $('#spPile .c-card')?.focus(); } catch (err) { b.disabled = false; toastError(err); }
});
