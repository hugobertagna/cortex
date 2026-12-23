// Cortex sur téléphone : les dépenses de la vue « Aujourd'hui » (Mes Dépenses, Tricount) et « Ajouter une dépense ».
'use strict';
// ---------- Mes Dépenses : les cartes des dépenses des mails (public/spending-view.js, lib/routes/spending.js) ----------
let daySpend = null;
let spendAll = false;
const SPEND_PHONE = 3;
function spendHtml(d) {
  daySpend = d && d.account?.connected ? d : null;
  if (!daySpend || (!d.cards.length && !d.likely.length && !d.error)) return '';
  const S = window.CortexSpending;
  const shown = spendAll ? d.cards : d.cards.slice(0, SPEND_PHONE);
  return `<h3>Dépenses à ajouter</h3>${d.error || d.account.error ? `<p class="dnote">${esc(d.error || d.account.error)}</p>` : ''}`
    + `<div class="sp-list">${shown.map((c) => S.cardHtml(c, d, { phone: true })).join('')}</div>`
    + (d.cards.length > shown.length ? `<button type="button" class="dmbtn" data-spall>Voir les ${d.cards.length - shown.length} autres</button>` : '')
    + (d.likely.length ? `<details class="sp-likely"><summary>Probablement déjà dans Mes Dépenses (${d.likely.length})</summary><div class="sp-list">${d.likely.map((c) => S.cardHtml(c, d, { phone: true })).join('')}</div></details>` : '');
}
// celles de Tricount : les mêmes cartes ; brancher un tricount se fait dans Comptes
let dayTri = null;
function tricountHtml(d) {
  dayTri = d && d.account?.connected && d.lists.length ? d : null;
  if (!dayTri) return '';
  const S = window.CortexSpending;
  const err = d.stopped?.message || d.error || d.lists.find((l) => l.error)?.error;
  const cards = (list) => `<div class="sp-list">${list.map((c) => S.cardHtml(c, d, { phone: true })).join('')}</div>`;
  const more = (title, list) => (list.length ? `<details class="sp-likely"><summary>${title} (${list.length})</summary>${cards(list)}</details>` : '');
  const body = (err ? `<p class="dnote">${esc(err)}</p>` : '') + d.changes.map(S.changeHtml).join('') + (d.cards.length ? cards(d.cards) : '')
    + more('Probablement déjà dans Mes Dépenses', d.likely) + more('Remboursements et montants à vérifier', d.apart);
  return body && `<h3>Dépenses de Tricount</h3>${body}`;
}
window.CortexSpending.wire(day, () => dayTri || daySpend || {}); // les deux listes portent les mêmes catégories et budgets
// « Ajouter une dépense » : tapée à la main, avec la photo du ticket (public/spend-add.js) ; une saisie pas partie reste
const spendBox = $('#spendBox');
let spendAdd = null;
function spendShow() { spendBox.hidden = false; openLayer('spend', spendClose); }
function spendClose() { if (spendBox.hidden) return; spendBox.hidden = true; dropLayer('spend'); }
function spendOpen() {
  spendAdd = spendAdd || window.CortexSpendAdd.mount($('#spendBody'), {
    phone: true, get: (p) => getJson(p, { headers: { 'X-Cortex': '1' } }), post, say: (e) => said(e).message,
    toast, shrink: shrinkPhoto, show: spendShow, close: spendClose, changed: () => { navigator.vibrate?.(18); loadDay(); },
  });
  spendShow();
  spendAdd.open();
}
$('#spendClose').addEventListener('click', spendClose);
day.addEventListener('submit', async (e) => {
  const form = e.target.closest('.sp-card');
  if (!form) return;
  e.preventDefault();
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  const f = window.CortexSpending.fields(form);
  try {
    await post(form.dataset.spFrom === 'tricount' ? '/api/tricount/send' : '/api/spending/send', f);
    toast(`« ${f.desc} » ajoutée à Mes Dépenses`, 3000);
    navigator.vibrate?.(18);
    document.activeElement?.blur();
    loadDay();
  } catch (err) {
    btn.disabled = false;
    toast(said(err).message, 5000);
    if (err.data?.maybe?.length && form.isConnected) window.CortexSpending.showMaybe(form, err.data.maybe);
  }
});
day.addEventListener('click', async (e) => {
  if (e.target.closest('[data-spend-add]')) { spendOpen(); return; }
  if (e.target.closest('[data-spall]')) { spendAll = true; loadDay(); return; }
  const seen = e.target.closest('[data-sp-seen]');
  const form = e.target.closest('.sp-card');
  if (!form && !seen) return;
  const key = seen ? seen.dataset.spSeen : form.dataset.sp;
  const from = form?.dataset.spFrom === 'tricount' ? '/api/tricount/' : '/api/spending/';
  const act = seen ? ['/api/tricount/seen', { key }, 'Vu'] : e.target.closest('[data-sp-ignore]') ? [from + 'ignore', { key }, 'Dépense ignorée']
    : e.target.closest('[data-sp-same]') ? [from + 'same', { key, remoteId: e.target.closest('[data-sp-same]').dataset.spSame }, 'Notée comme déjà dans Mes Dépenses']
      : e.target.closest('[data-sp-read]') ? ['/api/spending/read', { key }, null] : null;
  if (!act) return;
  e.target.closest('button').disabled = true;
  try {
    const r = await post(act[0], act[1]);
    toast(act[2] || (r.amount == null ? 'Pas de montant trouvé dans le PDF : tape-le' : 'Montant lu dans le PDF'), 3000);
  } catch (err) { toast(said(err).message, 5000); }
  document.activeElement?.blur();
  loadDay();
});
