// Mes Dépenses (l'appli de budget de l'utilisateur) dans la page du PC : sa clé dans la fenêtre Comptes (#accSpend)
// et le bloc « Dépenses trouvées dans tes mails » de l'accueil (#dashSpendBlock), dont les cartes viennent de
// public/spending-view.js ; « Ajouter une dépense » (#dashSpendAdd, public/spend-add.js). Rien ne part sans le clic « Ajouter à Mes Dépenses » (lib/routes/spending.js).
const spendState = { data: null, more: false, all: false, seq: 0 };
const SPEND_FIRST = 6; // cartes montrées avant « Voir les autres »

// ---------- la clé, dans la fenêtre Comptes ----------
async function renderSpendAccount() {
  const box = $('#accSpend');
  let st;
  try { st = await api('/api/spending/account'); } catch { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  box.classList.toggle('warn', Boolean(st.error));
  if (st.connected) {
    box.innerHTML = `<b>Mes Dépenses</b> : branché sur <code>${esc(st.url)}</code> (clé <code>${esc(st.prefix)}…</code>${st.encrypted === false ? ', non chiffrée sur ce système' : ', chiffrée'}).
      ${st.error ? `<div class="acc-err">${esc(st.error)}</div>` : ''}
      <div class="row"><button type="button" class="link-btn small" data-spend="change">Changer la clé</button><button type="button" class="link-btn small" data-spend="remove">Retirer</button></div>
      <form id="accSpendForm" class="acc-form hidden">${spendKeyFields(st.url)}</form>`;
  } else {
    box.innerHTML = `<details${accState.openSpend ? ' open' : ''}><summary><b>Mes Dépenses</b> : ajouter tes dépenses à ton appli de budget</summary>
      <p>Cortex propose les dépenses trouvées dans tes mails (commandes, factures, reçus) ; chacune part dans Mes Dépenses au clic sur sa carte de l'accueil.
      Dans Mes Dépenses : <b>Compte et accès (bouton clé) → Clés API</b>, nom <code>cortex</code>, droit <b>écriture</b>, puis colle la clé ici (montrée une seule fois). Mets-la sur le Cortex qui lit tes mails (ton serveur, s'il en a un).</p>
      <form id="accSpendForm" class="acc-form">${spendKeyFields(st.defaultUrl)}</form></details>`;
  }
}
function spendKeyFields(url) {
  return `<label>Adresse de Mes Dépenses<input name="url" type="url" value="${esc(url || '')}" required placeholder="https://…"></label>
    <label>Clé API<input name="key" type="password" required placeholder="md_…" autocomplete="off"></label>
    <div class="row"><button class="btn-primary" type="submit">Vérifier et brancher</button><span class="msg" id="accSpendMsg"></span></div>`;
}
$('#accSpend').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-spend]');
  if (!b) return;
  if (b.dataset.spend === 'change') { $('#accSpendForm').classList.remove('hidden'); $('#accSpendForm [name=key]').focus(); return; }
  if (!confirm('Retirer Mes Dépenses de Cortex ?\nLa clé est effacée de Cortex ; rien n\'est touché dans Mes Dépenses (révoque aussi la clé dans l\'appli si tu ne t\'en sers plus).')) return;
  try { await api('/api/spending/account', { method: 'DELETE' }); renderSpendAccount(); spendingBlock(); } catch (err) { toastError(err); }
});
$('#accSpend').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const msg = $('#accSpendMsg');
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  msg.className = 'msg';
  msg.textContent = 'Vérification…';
  try {
    await api('/api/spending/account', { method: 'POST', body: { url: form.elements.url.value, key: form.elements.key.value } });
    form.elements.key.value = '';
    toast('Mes Dépenses est branché : les dépenses de tes mails arrivent sur l\'accueil', 4000);
    renderSpendAccount();
    spendingBlock();
  } catch (err) { msg.className = 'msg err'; msg.textContent = err.message; }
  btn.disabled = false;
});
$('#actAccounts').addEventListener('click', renderSpendAccount);

// ---------- « Ajouter une dépense » : tapée à la main ----------
let spendAdd = null; // la fenêtre, remplie à la première ouverture ; une saisie pas encore partie y reste
function openSpendAdd() {
  const modal = $('#spendAddModal');
  const show = () => modal.classList.remove('hidden');
  spendAdd = spendAdd || window.CortexSpendAdd.mount($('#spendAddBody'), {
    phone: false, get: (p) => api(p), post: (p, body) => api(p, { method: 'POST', body }), say: (e) => CortexErrors.explain(e, { where: 'page' }).message,
    toast, show, close: () => modal.classList.add('hidden'), changed: () => spendingBlock(),
  });
  show();
  spendAdd.open();
}
$('#dashSpendAdd').addEventListener('click', openSpendAdd);

// ---------- les cartes de l'accueil ----------
async function spendingBlock({ fresh = false } = {}) {
  const block = $('#dashSpendBlock');
  const seq = ++spendState.seq;
  let d;
  const query = [fresh ? 'fresh=1' : '', spendState.all ? 'all=1' : ''].filter(Boolean).join('&');
  try { d = await api('/api/spending' + (query ? '?' + query : '')); } catch { if (seq === spendState.seq) { block.classList.add('hidden'); window.Dashboard?.moneyChanged(); } return; }
  if (seq !== spendState.seq) return;
  spendState.data = d;
  $('#dashSpendAdd').classList.toggle('hidden', !d.account?.connected);
  if (!d.account?.connected) { block.classList.add('hidden'); window.Dashboard?.moneyChanged(); return; }
  block.classList.remove('hidden');
  const err = d.error || d.account.error;
  $('#dashSpendErr').classList.toggle('hidden', !err);
  $('#dashSpendErr').textContent = err ? `${err}` : '';
  drawSpending();
  window.Dashboard?.moneyChanged(); // the tab « Dépenses » of the home page and its summary (public/dashboard.js)
}
function drawSpending() {
  const d = spendState.data;
  const S = window.CortexSpending;
  const shown = spendState.more ? d.cards : d.cards.slice(0, SPEND_FIRST);
  // une carte en cours de saisie n'est pas redessinée sous les doigts de l'utilisateur
  const open = document.activeElement?.closest?.('#dashSpendBlock .sp-card');
  if (open && d.cards.some((c) => c.key === open.dataset.sp)) return;
  $('#dashSpendCount').textContent = d.cards.length ? `${d.cards.length} à voir` : '';
  $('#dashSpend').innerHTML = shown.length ? shown.map((c) => S.cardHtml(c, d)).join('') : (d.error ? '' : '<div class="acc-empty">Rien de nouveau : toutes les dépenses de tes mails sont dans Mes Dépenses ou ignorées.</div>');
  const rest = d.cards.length - shown.length;
  $('#dashSpendMore').classList.toggle('hidden', rest <= 0);
  $('#dashSpendMore').textContent = `Voir les ${rest} autres`;
  // toute la boîte est relue ; les cartes de plus de deux mois ne viennent qu'au clic
  $('#dashSpendOld').classList.toggle('hidden', !d.older);
  $('#dashSpendOld').textContent = d.older > 1 ? `Voir aussi les ${d.older} dépenses de plus de deux mois` : 'Voir aussi la dépense de plus de deux mois';
  const likely = $('#dashSpendLikely');
  likely.classList.toggle('hidden', !d.likely.length);
  likely.querySelector('summary').textContent = `Probablement déjà dans Mes Dépenses (${d.likely.length})`;
  $('#dashSpendLikelyList').innerHTML = d.likely.map((c) => S.cardHtml(c, d)).join('');
}
window.CortexSpending?.wire($('#dashSpendBlock'), () => spendState.data || {});
$('#dashSpendMore').addEventListener('click', () => { spendState.more = true; drawSpending(); });
$('#dashSpendOld').addEventListener('click', () => { spendState.all = true; spendState.more = true; spendingBlock(); });
$('#dashSpendScan').addEventListener('click', async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  b.textContent = 'Lecture…';
  try { await api('/api/spending/rescan', { method: 'POST' }); await spendingBlock({ fresh: true }); } catch (err) { toastError(err); }
  b.disabled = false;
  b.textContent = 'Relire mes mails';
});
async function spendPost(path, body, done) {
  try { const r = await api(path, { method: 'POST', body }); if (done) toast(done, 3000); await spendingBlock(); return r; } catch (err) { toastError(err); spendingBlock(); return null; }
}
$('#dashSpendBlock').addEventListener('submit', async (e) => {
  const form = e.target.closest('.sp-card');
  if (!form) return;
  e.preventDefault();
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  const f = window.CortexSpending.fields(form);
  try {
    const r = await api('/api/spending/send', { method: 'POST', body: f });
    toast(r.photo && r.photo !== 'ok' ? `Ajoutée à Mes Dépenses (photo non jointe : ${r.photo})` : `« ${f.desc} » ajoutée à Mes Dépenses`, 3500);
    form.remove();
  } catch (err) {
    toastError(err);
    if (err.data?.maybe?.length && form.isConnected) { window.CortexSpending.showMaybe(form, err.data.maybe); return; } // la carte demande, sans être redessinée
  }
  btn.disabled = false;
  spendingBlock();
});
$('#dashSpendBlock').addEventListener('click', async (e) => {
  const form = e.target.closest('.sp-card');
  if (!form) return;
  const key = form.dataset.sp;
  if (e.target.closest('[data-sp-ignore]')) {
    form.remove();
    const r = await spendPost('/api/spending/ignore', { key });
    if (r) toast('Dépense ignorée', 2500);
    return;
  }
  const same = e.target.closest('[data-sp-same]');
  if (same) { same.disabled = true; await spendPost('/api/spending/same', { key, remoteId: same.dataset.spSame }, 'Notée comme déjà dans Mes Dépenses'); return; }
  const read = e.target.closest('[data-sp-read]');
  if (read) {
    read.disabled = true;
    read.textContent = 'Lecture du PDF…';
    const r = await spendPost('/api/spending/read', { key });
    if (r && r.amount == null) toast('Pas de montant trouvé dans le PDF : tape-le', 3500);
  }
});
