// Tricount dans la page du PC : les liens collés dans Réglages (#accTricount) et ce que l'écran Dépenses
// montre (tricountBlock ; la liste et la pile sont dans public/app/spending.js). Rien ne part dans Mes Dépenses ni dans
// un tricount (« Ajouter au Tricount », public/tricount-add.js) sans un clic (lib/routes/tricount.js).
// Titres, noms et libellés viennent d'autres personnes : toujours échappés.
const triState = { data: null, all: false, seq: 0 };
const triPost = (what, body) => api('/api/tricount/' + what, { method: 'POST', body });
const triWhen = (t) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---------- Réglages : coller un lien, « Qui es-tu ? », retirer ----------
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
    <p>Cortex lit tes dépenses. Il n'écrit dans un tricount que si tu cliques sur « Ajouter au Tricount » : une ligne à la fois, jamais celle de quelqu'un d'autre. Ce n'est pas un accès officiel : Cortex se présente comme l'appli Android de Tricount, sous une installation anonyme (ni compte, ni e-mail). Tricount peut le bloquer un jour.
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

// ---------- ce que l'écran Dépenses montre ----------
async function tricountBlock({ fresh = false } = {}) {
  const seq = ++triState.seq;
  let d = null;
  const query = [fresh ? 'fresh=1' : '', triState.all ? 'all=1' : ''].filter(Boolean).join('&');
  try { d = await api('/api/tricount' + (query ? '?' + query : '')); } catch { d = triState.data; } // ce qui était lu reste
  if (seq !== triState.seq) return;
  triState.data = d;
  window.CortexTricountPart.set(d);
  drawSpend();
  if (d && prefsShown('money')) drawTricounts(d);
}

// ---------- « Ajouter au Tricount » (public/tricount-add.js) ----------
// une ligne écrite ou retirée : les cartes, « À noter », et la fiche ouverte (compte ou dépense)
function triChanged() { bankBlock(); moneyEvent(); return tricountBlock(); }
let triFrom = null; // le bouton cliqué : le focus y revient
window.CortexTricountAdd.mount($('#triAddBody'), {
  get: (p) => api(p), post: (p, body) => api(p, { method: 'POST', body }), say: (e) => CortexErrors.explain(e, { where: 'page' }).message, toast,
  show: () => { triFrom = document.activeElement; $('#triAddModal').classList.remove('hidden'); },
  close: () => { $('#triAddModal').classList.add('hidden'); if (triFrom?.isConnected) triFrom.focus({ preventScroll: true }); },
  changed: () => triChanged(), due: () => triState.data?.due,
});
