/* Cortex page — les opérations de la banque dans Dépenses et « À valider » (lib/bank-box.js, GET /api/bank-cards) : leurs
   cartes sont dans la même pile que celles des mails et de Tricount (public/spending-view.js, public/bank-card-view.js). Rien
   ne se montre tant que la banque n'est pas reliée. La relier : Réglages. */
'use strict';
const bankState = { data: null, all: false, seq: 0 };
async function bankBlock({ fresh = false } = {}) {
  const seq = ++bankState.seq;
  let d = null;
  const query = [fresh ? 'fresh=1' : '', bankState.all ? 'all=1' : ''].filter(Boolean).join('&');
  try { d = await api('/api/bank-cards' + (query ? '?' + query : '')); } catch { d = bankState.data; } // ce qui était lu reste
  if (seq !== bankState.seq) return;
  bankState.data = d;
  drawSpend();
}
// « Proposer maintenant » : un achat d'un mail qui attend encore son débit
$('#spendView').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-bk-now]');
  if (!b) return;
  b.disabled = true;
  try { await spendPost('/api/bank-cards/propose', { key: b.dataset.bkNow }); await spendingBlock(); } catch (err) { b.disabled = false; toastError(err); }
});
