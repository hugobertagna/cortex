// Mes Dépenses (l'appli de budget de l'utilisateur) dans la page du PC : sa clé dans Réglages (#accSpend),
// l'écran Dépenses (#spendView : la liste à gauche, une carte à la fois à droite, public/spending-view.js, avec celles de
// Tricount et de la banque, public/app/bank-cards.js ; « Récurrentes », lib/expenses.js) et « Ajouter une dépense » (#dashSpendAdd, public/spend-add.js). Rien ne
// part sans le clic « Oui, l'ajouter » de sa carte, ou « Envoyer N dépenses » de la liste cochée (lib/routes/spending.js, lib/routes/tricount.js).
const spendState = { data: null, again: null, all: false, seq: 0, tab: null, pile: null, at: null, done: new Map() }; // done : les lignes traitées restent à leur place

// ---------- la clé, dans Réglages ----------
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
      <p>Cortex propose les dépenses trouvées dans tes mails (commandes, factures, reçus) ; chacune part dans Mes Dépenses au clic sur sa carte, dans Dépenses.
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
    toast('Mes Dépenses est branché : les dépenses de tes mails arrivent dans Dépenses', 4000);
    renderSpendAccount();
    spendingBlock();
  } catch (err) { msg.className = 'msg err'; msg.textContent = err.message; }
  btn.disabled = false;
});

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

// ---------- l'écran Dépenses ----------
async function spendingBlock({ fresh = false } = {}) {
  const seq = ++spendState.seq;
  let d = null;
  const query = [fresh ? 'fresh=1' : '', spendState.all ? 'all=1' : ''].filter(Boolean).join('&');
  try { d = await api('/api/spending' + (query ? '?' + query : '')); } catch (e) { d = spendState.data && { ...spendState.data, error: CortexErrors.explain(e, { where: 'page' }).message }; }
  if (seq !== spendState.seq) return;
  spendState.data = d;
  $('#dashSpendAdd').classList.toggle('hidden', !d?.account?.connected);
  drawSpend();
  moneyChanged();
}
const spendOn = () => Boolean(spendState.data?.account?.connected);
// « Dépenses » de la barre : là quand l'écran a quelque chose à montrer ; un point quand Mes Dépenses ne répond pas
function moneyChanged() {
  const b = $('#actSpend');
  b.classList.toggle('hidden', !spendOn() && !spendState.again?.list?.length && screenState.name !== 'spend');
  const err = spendOn() && Boolean(spendState.data.error || spendState.data.account.error);
  b.classList.toggle('alert', err);
  if (err) b.setAttribute('aria-description', 'Mes Dépenses a un problème'); else b.removeAttribute('aria-description');
}
registerScreen('spend', {
  title: () => '#spendTitle',
  async open() {
    if (!await showFull('spend', 'Dépenses')) return false;
    spendTab(spendState.tab || (spendOn() || !spendState.again?.list?.length ? 'send' : 'again'));
    spendReload();
    return true;
  },
});
function spendTab(name) {
  spendState.tab = name;
  for (const b of $$('#spendTabs [role="tab"]')) { b.setAttribute('aria-selected', String(b.dataset.spTab === name)); b.tabIndex = b.dataset.spTab === name ? 0 : -1; }
  for (const [sel, of] of [['#spSend', 'send'], ['#spLow', 'send'], ['#spPile', 'send'], ['#dashExpBlock', 'again'], ['#spAgain', 'again']]) $(sel).classList.toggle('hidden', of !== name);
  drawSpend();
}
$('#spendTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-sp-tab]'); if (b) spendTab(b.dataset.spTab); });
$('#spendTabs').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  spendTab(e.key === 'Home' ? 'send' : e.key === 'End' ? 'again' : spendState.tab === 'send' ? 'again' : 'send');
  $(`#spendTabs [data-sp-tab="${spendState.tab}"]`).focus();
});

function spendEmpty() {
  const d = spendState.data;
  const box = (title, text, act) => `<div class="c-void">${icon('coin')}<b>${title}</b><p>${text}</p>${act}</div>`;
  if (!d) return box('Dépenses', 'Lecture de tes dépenses…', '');
  if (!spendOn()) return box('Mes Dépenses n\'est pas branché', 'Branche ton appli de budget : les achats de tes mails et de Tricount s\'y ajoutent d\'un clic.', '<button type="button" class="c-b main" data-sp-do="accounts">Brancher Mes Dépenses</button>');
  if (d.error || triState.data?.error || bankState.data?.error) return box('Rien à montrer pour l\'instant', 'La liste ne se lit pas : la raison est à gauche.', '<button type="button" class="c-b" data-sp-do="retry">Réessayer</button>');
  return box('C\'est fini', bankState.data?.connected ? 'Plus rien à ranger. Les prochaines opérations de ta banque arrivent ici.' : 'Plus rien à ranger. Cortex relit tes mails tout seul.', `<button type="button" class="c-b main" data-sp-do="add">${icon('plus')}Ajouter une dépense</button>`);
}
let spendSoon = 0;
const spendPost = (path, body) => api(path, { method: 'POST', body });
const sayFr = (e) => CortexErrors.explain(e, { where: 'page' }).message;
function spendPile() {
  spendState.pile = spendState.pile || window.CortexSpending.pile($('#spPile'), {
    get: (p) => api(p), post: spendPost, say: sayFr, empty: spendEmpty,
    onShow: (it) => { spendState.at = it?.key ?? null; listStops($('#spList'), spendState.at); $('#spList [aria-current]')?.scrollIntoView({ block: 'nearest' }); },
    onDone: (it, line) => { if (line) spendState.done.set(it.key, { ...it, line }); else spendState.done.delete(it.key); drawSpendList(); },
    reload: () => { clearTimeout(spendSoon); spendSoon = setTimeout(spendReload, 500); },
  });
  return spendState.pile;
}
const spendItems = () => window.CortexSpending.items(spendSrc());
const spendSrc = () => ({ mails: spendOn() ? spendState.data : null, tri: triState.data?.account?.connected ? triState.data : null, bank: bankState.data?.connected && spendOn() ? bankState.data : null });
function spendReload(how) { return Promise.all([spendingBlock(how), tricountBlock(how), bankBlock(how)]); }
function spendOlder() { spendState.all = triState.all = bankState.all = true; spendReload(); }
// ---------- « Envoyer plusieurs » (public/spend-batch.js) : à la place de la liste et de la carte ----------
function spendBatch() {
  spendState.batch = spendState.batch || window.CortexSpendBatch.mount($('#spBatchIn'), {
    get: (p) => api(p), post: spendPost, say: sayFr, older: spendOlder, onState: drawMany,
    reload: () => { clearTimeout(spendSoon); spendSoon = setTimeout(spendReload, 300); },
  });
  return spendState.batch;
}
function spendBatchEvent(msg) { spendState.batch?.event(msg); }
function drawMany() {
  const text = spendOn() ? spendState.batch?.entry() || '' : '';
  $('#spMany').textContent = text;
  $('#spMany').classList.toggle('hidden', !text);
}
function showBatch(on) {
  $('#spendView').classList.toggle('batching', on);
  (on ? $('#spBatchT') : $('#spMany').classList.contains('hidden') ? $('#spendTitle') : $('#spMany')).focus({ preventScroll: true });
}
$('#spMany').addEventListener('click', () => showBatch(true));
$('#spBatchBack').addEventListener('click', () => showBatch(false));
function drawSpend() {
  if ($('#spendView').classList.contains('hidden')) return;
  spendPile().set(spendSrc());
  if (spendOn()) spendBatch().set(spendSrc());
  drawMany();
  drawSpendList();
  drawAgain();
}
const spDay = (ymd) => new Date(ymd + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
function drawSpendList() {
  const { GROUPS, byLine, euro } = window.CortexSpending;
  const all = spendItems().filter((it) => !spendState.done.has(it.key));
  $('#spN').textContent = all.length || '';
  const rows = [...all, ...spendState.done.values()].sort(byLine);
  let group = null;
  let html = '';
  for (const it of rows) {
    if (it.group !== group) { // nommé, avec ce qui y attend encore
      group = it.group;
      const n = all.filter((x) => x.group === group).length;
      html += `<span class="c-sec sp-sec" role="heading" aria-level="3">${GROUPS[group]}${n ? ` <span class="c-num">${n}</span>` : ''}</span>`;
    }
    html += `<button type="button" class="c-ln${it.line ? ' done' : ''}" data-k="${esc(it.key)}"${it.line ? ' aria-disabled="true"' : ''}><span class="w">${it.line ? icon('check') : esc(spDay(it.date))}</span><span class="t">${esc(it.name)}${it.line ? `<small>${esc(it.line)}</small>` : it.key[0] === 't' ? '<small>Tricount</small>' : ''}</span><span class="sp-amt">${it.amount == null ? '' : `${it.group === 'income' ? '+' : ''}${esc(euro(it.amount))}`}</span></button>`;
  }
  const older = (spendState.data?.older || 0) + (triState.data?.older || 0) + (spendSrc().bank?.older || 0);
  const ignored = [...(spendOn() ? spendState.data.ignored || [] : []), ...(triState.data?.ignored || []), ...(spendSrc().bank?.ignored || [])].sort((a, b) => b.at - a.at);
  const open = $('#spList .sp-igns')?.open;
  const list = $('#spList');
  paintList(list, (html ? `<div class="c-page">${html}</div>` : `<p class="sorts-none">${spendState.data ? `${spendSrc().bank ? 'Les opérations de ta banque' : 'Les achats de tes mails et de Tricount'} arrivent ici.` : '<span class="c-sk"></span>'}</p>`)
    + (older ? `<button type="button" class="c-b sorts-more" data-sp-do="older">Plus anciennes (${older})</button>` : '')
    + window.CortexBankCards.lowHtml(spendSrc(), list)
    + (ignored.length ? `<details class="sorts-ign sp-igns"${open ? ' open' : ''}><summary>Ignorées récemment (${ignored.length})</summary>${ignored.map((x) => `<div class="sp-ign"><span class="c-grow c-cut">${esc(x.merchant)}${x.amount == null ? '' : `, ${esc(euro(x.amount))}`}</span><button type="button" class="c-b text" data-sp-back="${esc(x.key)}" data-from="${esc(x.from || '')}" aria-label="Remettre : ${esc(x.merchant)}">Remettre</button></div>`).join('')}</details>` : ''), spendState.at);
  // ce qui empêche la liste d'être juste, en haut
  const d = spendState.data;
  const t = triState.data;
  const who = (t?.lists || []).filter((l) => !l.me).map((l) => `« ${l.title} »`);
  const says = [
    spendOn() && (d.error || d.account.error) && [`<b>Mes Dépenses.</b> ${esc(d.error || d.account.error)}`, 'retry', 'Réessayer', ' bad'],
    spendOn() && t && (t.stopped?.message || t.lists.find((l) => l.error)?.error || (!d.error && t.error)) && [`<b>Tricount.</b> ${esc(t.stopped?.message || t.lists.find((l) => l.error)?.error || t.error)}`, 'accounts', 'Voir', ' bad'],
    spendOn() && who.length && [`${esc(who.join(', '))} : dis qui tu es dans les Réglages.`, 'accounts', 'Choisir', ''],
    ...window.CortexBankCards.says(spendSrc().bank, d?.error).map((x) => [`<b>Ta banque.</b> ${esc(x.text)}`, x.act, x.act === 'retry' ? 'Réessayer' : 'Voir', ' bad']),
  ].filter(Boolean).map(([text, act, label, cls]) => `<div class="c-say${cls}">${icon('warn')}<div class="c-grow">${text}</div><button type="button" class="c-b" data-sp-do="${act}">${label}</button></div>`).join('');
  if ($('#spSay').innerHTML !== says) $('#spSay').innerHTML = says;
  $('#spScan').classList.toggle('hidden', !spendOn());
}
listKeys($('#spList'));
$('#spendView').addEventListener('click', async (e) => {
  const row = e.target.closest('[data-k]');
  if (row) { if (!row.matches('[aria-disabled]')) spendState.pile?.go(row.dataset.k); return; }
  const note = e.target.closest('[data-note]');
  if (note) { openNote(note.dataset.note); return; }
  const back = e.target.closest('[data-sp-back]');
  if (back) {
    back.disabled = true;
    const { FROM, keyOf } = window.CortexSpending;
    const from = back.dataset.from || 'mail';
    try {
      await spendPost(FROM[from][1] + 'unignore', { key: back.dataset.spBack });
      spendState.done.delete(keyOf(from, back.dataset.spBack));
      await { mail: spendingBlock, tricount: tricountBlock, bank: bankBlock }[from]();
    } catch (err) { back.disabled = false; toastError(err); }
    return;
  }
  const act = e.target.closest('[data-sp-do]')?.dataset.spDo;
  if (act === 'accounts') openPrefs('money');
  else if (act === 'add') openSpendAdd();
  else if (act === 'retry') spendReload({ fresh: true }); else if (act === 'older') { e.target.closest('button').disabled = true; spendOlder(); }
});
// tout relire : la boîte, Mes Dépenses, chaque tricount ; Tricount qui refuse n'est pas redemandé
$('#spScan').addEventListener('click', async (e) => {
  const b = e.currentTarget;
  if (b.getAttribute('aria-busy')) return;
  b.setAttribute('aria-busy', 'true');
  b.innerHTML = '<span class="c-spin"></span>';
  try { await api('/api/spending/rescan', { method: 'POST' }); } catch (err) { toastError(err); }
  for (const l of triState.data?.lists || []) {
    try { await triPost('refresh', { id: l.id }); } catch (err) { toastError(err); if (['version', 'refused'].includes(err.data?.code)) break; }
  }
  await spendReload({ fresh: true });
  b.removeAttribute('aria-busy');
  b.innerHTML = icon('undo');
  const n = spendItems().length;
  toast(n ? `${n} dépense${n > 1 ? 's' : ''} à voir` : 'Rien de nouveau', 2500);
});

// ---------- « Récurrentes » (lib/expenses.js) : les factures qui reviennent, une hausse en rouge ----------
const PACE = { mensuel: 'par mois', trimestriel: 'par trimestre', annuel: 'par an' };
async function expensesBlock() {
  try { spendState.again = await api('/api/expenses'); } catch { spendState.again = null; }
  drawAgain();
  moneyChanged();
}
function drawAgain() {
  if ($('#spendView').classList.contains('hidden')) return;
  const { euro } = window.CortexSpending;
  const r = spendState.again;
  const list = r?.list || [];
  const line = (x) => {
    const up = x.increase ? `<span class="exp-up">+${esc(euro(Math.round((x.last - x.previous) * 100) / 100))} depuis ${esc(new Date(x.since).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }))}, avant ${esc(euro(x.previous))}</span>` : '';
    return `<button type="button" class="c-ln" data-k="${esc(x.mail)}" data-note="${esc(x.mail)}" title="Ouvrir la dernière : ${esc(x.label)}"><span class="w">${esc(spDay(x.lastDate))}</span><span class="t">${esc(x.name)}<small>${esc(PACE[x.pace] || x.pace)}</small>${up}</span><span class="sp-amt">${x.last != null ? esc(euro(x.last)) : x.missing ? 'dans le PDF' : ''}</span></button>`;
  };
  paintList($('#dashExp'), list.length ? `<div class="c-page">${list.map(line).join('')}</div>` : '<p class="sorts-none">Les factures qui reviennent chaque mois, trimestre ou année se rangent ici.</p>', null);
  const missing = list.reduce((s, x) => s + x.missing, 0);
  const html = list.length ? `<div class="c-card"><div><b class="sp-name">Ce qui revient</b><div class="sp-from">Factures et reçus trouvés dans tes mails</div></div><div class="sp-sum"><span class="c-amount">≈ ${esc(euro(r.total))}</span><span class="sp-part">par mois</span></div>
      ${missing && r.canRead ? '<p class="sp-when">Des montants sont dans les PDF joints. Cortex les lit dans ta boîte mail, rien d\'autre n\'est gardé.</p><div class="sp-acts"><button type="button" class="c-b main" id="dashExpRead">Lire les montants des PDF</button></div>' : ''}</div>`
    : `<div class="c-void">${icon('coin')}<b>Rien qui revient</b><p>Cortex cherche dans tes mails les abonnements et les loyers.</p></div>`;
  if ($('#spAgain').dataset.was !== html) { $('#spAgain').dataset.was = html; $('#spAgain').innerHTML = html; }
}
listKeys($('#dashExp'));
$('#spAgain').addEventListener('click', async (e) => {
  const b = e.target.closest('#dashExpRead');
  if (!b) return;
  b.disabled = true;
  b.textContent = 'Lecture…';
  try {
    const r = await api('/api/expenses/read', { method: 'POST' });
    spendState.again = r;
    toast(r.failed ? `${r.read} PDF lus, ${r.failed} injoignables (boîte mail hors ligne ?)` : `${r.read} PDF lus`, 3500);
  } catch (err) { toastError(err); }
  delete $('#spAgain').dataset.was;
  drawAgain();
  moneyChanged();
});
