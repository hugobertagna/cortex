// Tricount dans la page du PC : les liens collés dans la fenêtre Comptes (#accTricount) et le bloc de l'accueil
// (#dashTriBlock, fenêtre « Dépenses »), dont les cartes viennent de public/spending-view.js. Lecture seule : Cortex
// n'écrit jamais dans un tricount, et rien ne part dans Mes Dépenses sans un clic (lib/routes/tricount.js).
// Titres, noms et libellés viennent d'autres personnes : toujours échappés.
const triState = { data: null, all: false, seq: 0 };
const triPost = (what, body) => api('/api/tricount/' + what, { method: 'POST', body });
const triWhen = (t) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---------- Comptes : coller un lien, « Qui es-tu ? », retirer ----------
async function renderTricounts() {
  const box = $('#accTricount');
  let d;
  try { d = await api('/api/tricount'); } catch { box.classList.add('hidden'); return; }
  drawTricounts(d);
}
function drawTricounts(d) {
  const box = $('#accTricount');
  const typed = $('#accTriForm [name=link]')?.value || ''; // un lien collé, pas encore envoyé
  if (box.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
  const open = box.querySelector('details')?.open;
  box.classList.remove('hidden');
  box.classList.toggle('warn', Boolean(d.stopped) || d.lists.some((l) => l.error));
  const rows = d.lists.map((l) => `<div class="tri-row" data-tri="${esc(l.id)}">
      <div><b>${esc(l.title || 'Tricount')}</b> <span class="sp-when">${l.count} dépense${l.count > 1 ? 's' : ''} · lu le ${esc(triWhen(l.readAt))}</span></div>
      <label>Qui es-tu ? <select data-tri-me>${l.me ? '' : '<option value="">Choisis ton nom</option>'}${l.members.map((m) => `<option value="${esc(m.uuid)}"${m.uuid === l.me ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      ${l.error && !d.stopped ? `<div class="acc-err">${esc(l.error)}</div>` : ''}
      <div class="row"><button type="button" class="link-btn small" data-tri-do="refresh">Relire</button><button type="button" class="link-btn small" data-tri-do="remove">Retirer</button></div>
    </div>`).join('');
  box.innerHTML = `<details${open || d.lists.length || d.stopped ? ' open' : ''}><summary><b>Tricount</b> : ${d.lists.length ? 'tes dépenses partagées' : 'proposer aussi tes dépenses partagées'}</summary>
    ${d.stopped ? `<div class="acc-err">${esc(d.stopped.message)}</div><div class="row"><button type="button" class="link-btn small" data-tri-do="forget">Tout débrancher</button></div>` : ''}
    ${rows}
    <p>Cortex lit tes dépenses, sans rien écrire dans le tricount. Ce n'est pas un accès officiel : Cortex se présente comme l'appli Android de Tricount, sous une installation anonyme (ni compte, ni e-mail). Tricount peut le bloquer un jour.
    Dans Tricount : <b>Partager</b>, copie le lien, colle-le ici.</p>
    <form id="accTriForm" class="acc-form"><label>Lien de partage<input name="link" type="text" required placeholder="https://tricount.com/t…" autocomplete="off" value="${esc(typed)}"></label>
    <div class="row"><button class="btn-primary" type="submit">Lire ce tricount</button><span class="msg" id="accTriMsg"></span></div></form></details>`;
}
$('#accTricount').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  $('#accTriMsg').className = 'msg';
  $('#accTriMsg').textContent = 'Lecture…';
  try {
    const l = await triPost('add', { link: form.elements.link.value });
    form.elements.link.value = '';
    toast(l.me ? `« ${l.title} » est lu` : `« ${l.title} » est lu : dis qui tu es`, 3500);
    await renderTricounts();
  } catch (err) { await renderTricounts(); const msg = $('#accTriMsg'); msg.className = 'msg err'; msg.textContent = err.message; }
  btn.disabled = false;
});
$('#accTricount').addEventListener('change', async (e) => {
  if (!e.target.matches('[data-tri-me]') || !e.target.value) return;
  const id = e.target.closest('[data-tri]').dataset.tri;
  const member = e.target.value;
  e.target.blur();
  try { await triPost('me', { id, member }); } catch (err) { toastError(err); }
  renderTricounts();
});
$('#accTricount').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-tri-do]');
  if (!b) return;
  const id = b.closest('[data-tri]')?.dataset.tri;
  const what = b.dataset.triDo;
  if (what === 'remove' && !confirm('Retirer ce tricount de Cortex ?\nRien ne change dans Tricount ni dans Mes Dépenses.')) return;
  if (what === 'forget' && !confirm('Débrancher tous tes tricounts de Cortex ?\nLes liens sont effacés d\'ici. Rien ne change dans Tricount ni dans Mes Dépenses.')) return;
  b.disabled = true;
  try { await triPost(what === 'forget' ? 'remove' : what, what === 'forget' ? { all: true } : { id }); } catch (err) { toastError(err); }
  renderTricounts();
});
$('#actAccounts').addEventListener('click', renderTricounts);

// ---------- les cartes de l'accueil ----------
async function tricountBlock({ fresh = false } = {}) {
  const block = $('#dashTriBlock');
  const seq = ++triState.seq;
  let d = null;
  const query = [fresh ? 'fresh=1' : '', triState.all ? 'all=1' : ''].filter(Boolean).join('&');
  try { d = await api('/api/tricount' + (query ? '?' + query : '')); } catch { /* le bloc reste caché */ }
  if (seq !== triState.seq) return;
  triState.data = d;
  block.classList.toggle('hidden', !d?.lists.length || !d.account?.connected);
  if (!block.classList.contains('hidden')) drawTricountCards(d);
  if (d && !$('#accModal').classList.contains('hidden')) drawTricounts(d);
  window.Dashboard?.moneyChanged();
}
function drawTricountCards(d) {
  // une carte en cours de saisie n'est pas redessinée sous les doigts de l'utilisateur
  const open = document.activeElement?.closest?.('#dashTriBlock .sp-card');
  if (open && [...d.cards, ...d.likely, ...d.apart].some((c) => c.key === open.dataset.sp)) return;
  const S = window.CortexSpending;
  const err = d.stopped?.message || d.error || d.lists.find((l) => l.error)?.error || '';
  $('#dashTriErr').classList.toggle('hidden', !err);
  $('#dashTriErr').textContent = err;
  $('#dashTriCount').textContent = d.cards.length ? `${d.cards.length} à voir` : '';
  $('#dashTriChanges').innerHTML = d.changes.map(S.changeHtml).join('');
  const who = d.lists.filter((l) => !l.me).map((l) => `« ${l.title} »`);
  const notes = [
    who.length ? `${who.join(', ')} : dis qui tu es dans Comptes.` : '',
    d.friends ? `${d.friends} dépense${d.friends > 1 ? 's' : ''} payée${d.friends > 1 ? 's' : ''} par un autre : pas proposée${d.friends > 1 ? 's' : ''}, rien n'a été débité de ton compte.` : '',
  ].filter(Boolean);
  $('#dashTriNotes').textContent = notes.join(' ');
  $('#dashTri').innerHTML = d.cards.length ? d.cards.map((c) => S.cardHtml(c, d)).join('') : (err || who.length === d.lists.length ? '' : '<div class="acc-empty">Rien de nouveau dans tes tricounts.</div>');
  $('#dashTriOld').classList.toggle('hidden', !d.older);
  $('#dashTriOld').textContent = `Voir aussi les plus anciennes (${d.older})`;
  for (const [id, list, title] of [['#dashTriLikely', d.likely, 'Probablement déjà dans Mes Dépenses'], ['#dashTriApart', d.apart, 'Remboursements et montants à vérifier']]) {
    $(id).classList.toggle('hidden', !list.length);
    $(id).querySelector('summary').textContent = `${title} (${list.length})`;
    $(id).querySelector('.sp-list').innerHTML = list.map((c) => S.cardHtml(c, d)).join('');
  }
}
window.CortexSpending?.wire($('#dashTriBlock'), () => triState.data || {});
$('#dashTriOld').addEventListener('click', () => { triState.all = true; tricountBlock(); });
$('#dashTriScan').addEventListener('click', async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  b.textContent = 'Lecture…';
  for (const l of triState.data?.lists || []) {
    try { await triPost('refresh', { id: l.id }); } catch (err) { toastError(err); if (['version', 'refused'].includes(err.data?.code)) break; }
  }
  await tricountBlock({ fresh: true });
  b.disabled = false;
  b.textContent = 'Relire';
});
$('#dashTriBlock').addEventListener('submit', async (e) => {
  const form = e.target.closest('.sp-card');
  if (!form) return;
  e.preventDefault();
  const btn = form.querySelector('[type=submit]');
  if (!btn) return;
  btn.disabled = true;
  const f = window.CortexSpending.fields(form);
  try {
    const r = await triPost('send', f);
    toast(r.already ? `« ${r.expense.desc} » était déjà dans Mes Dépenses` : `« ${f.desc} » ajoutée à Mes Dépenses`, 3500);
    form.remove();
  } catch (err) {
    toastError(err);
    if (err.data?.maybe?.length && form.isConnected) { window.CortexSpending.showMaybe(form, err.data.maybe); return; }
  }
  btn.disabled = false;
  tricountBlock();
});
$('#dashTriBlock').addEventListener('click', async (e) => {
  const seen = e.target.closest('[data-sp-seen]');
  const same = e.target.closest('[data-sp-same]');
  const key = seen?.dataset.spSeen || e.target.closest('.sp-card')?.dataset.sp;
  const act = seen ? ['seen', null] : same ? ['same', 'Notée comme déjà dans Mes Dépenses'] : e.target.closest('[data-sp-ignore]') ? ['ignore', 'Dépense ignorée'] : null;
  if (!key || !act) return;
  e.target.closest('button').disabled = true;
  try { await triPost(act[0], { key, remoteId: same?.dataset.spSame }); if (act[1]) toast(act[1], 2500); } catch (err) { toastError(err); }
  document.activeElement?.blur();
  tricountBlock();
});
