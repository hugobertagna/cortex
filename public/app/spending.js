// Mes Dépenses (l'appli de budget de l'utilisateur) dans la page du PC : sa clé dans Réglages (#accSpend),
// l'écran Argent (#spendView : les cartes, une à la fois, public/spending-view.js, celles des mails, de Tricount et de la
// banque, public/app/bank-cards.js ; « Mon compte », public/app/account.js ; « Récurrentes », lib/expenses.js) et « Ajouter une
// dépense » (#dashSpendAdd, public/spend-add.js). Rien ne part sans le clic « Ajouter » de sa carte ou de sa ligne, ou « Envoyer N dépenses » de la liste cochée (lib/routes/spending.js, lib/routes/tricount.js).
const spendState = { data: null, again: null, all: false, seq: 0, tab: 'all', pile: null, at: null, done: new Map() }; // done : les lignes traitées restent à leur place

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
    toast, show, close: () => modal.classList.add('hidden'), changed: () => moneyAgain(),
  });
  show();
  spendAdd.open();
}
$('#dashSpendAdd').addEventListener('click', openSpendAdd);

// ---------- l'écran Argent ----------
function spendingBlock(how) { return (spendState.last = spendingRead(how)); } // comme bankBlock : dépassée, elle attend la suivante
async function spendingRead({ fresh = false } = {}) {
  const seq = ++spendState.seq;
  let d = null;
  const query = [fresh ? 'fresh=1' : '', spendState.all ? 'all=1' : ''].filter(Boolean).join('&');
  try { d = await api('/api/spending' + (query ? '?' + query : '')); } catch (e) { d = spendState.data && { ...spendState.data, error: CortexErrors.explain(e, { where: 'page' }).message }; }
  if (seq !== spendState.seq) return spendState.last;
  spendState.data = d;
  $('#dashSpendAdd').classList.toggle('hidden', !d?.account?.connected);
  const { url } = d?.account || {};
  $('#moneyOpen').classList.toggle('hidden', !url);
  if (url) $('#moneyOpen').href = url;
  drawSpend();
  moneyChanged();
}
const spendOn = () => Boolean(spendState.data?.account?.connected);
// « Argent » de la barre : là quand l'écran a quelque chose à montrer ; un point quand Mes Dépenses ne répond pas
function moneyChanged() {
  const b = $('#actSpend');
  b.classList.toggle('hidden', !spendOn() && !bankOn() && !spendState.again?.list?.length && screenState.name !== 'spend');
  const err = spendOn() && Boolean(spendState.data.error || spendState.data.account.error);
  b.classList.toggle('alert', err);
  if (err) b.setAttribute('aria-description', 'Mes Dépenses a un problème'); else b.removeAttribute('aria-description');
  if (screenState.name === 'prefs') drawRubrics(); // la rubrique de l'argent sort de « Plus de réglages »
}
registerScreen('spend', {
  title: () => (moneyState.tab === 'account' ? '#spendTitle' : '#moneyTabs [aria-selected="true"]'),
  /** tab : 'account', 'spend' ({ month }) ou 'groups' ({ id }) */
  async open({ tab = null, ...opts } = {}) {
    if (!await showFull('spend', 'Argent')) return false;
    if (!spendState.opened && !spendOn() && !bankOn() && spendState.again?.list?.length) spendState.tab = 'again';
    spendState.opened = true;
    spendTab(spendState.tab);
    moneyTab(tab || moneyState.tab, opts);
    spendReload();
    return true;
  },
});
function spendTab(name) {
  const same = spendState.tab === name;
  spendState.tab = name;
  for (const [sel, again] of [['#spSend', false], ['#spLow', false], ['#dashExpBlock', true], ['#spAgain', true]]) $(sel).classList.toggle('hidden', again !== (name === 'again'));
  if (!same) { moneyState.look = moneyState.from = null; $('#spSend').scrollTop = 0; spendPile().leave(); }
  if (moneyState.q && !same) { moneyState.q = ''; $('#acFind').value = ''; }
  drawSpend();
}
$('#spendTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-sp-tab]'); if (b) spendTab(b.dataset.spTab); });
$('#spendTabs').addEventListener('keydown', (e) => {
  const to = tabKey(e, $$('#spendTabs [role="tab"]'))?.dataset.spTab;
  if (to) { spendTab(to); $(`#spendTabs [data-sp-tab="${to}"]`).focus(); }
});

function spendEmpty() {
  const d = spendState.data;
  const box = (title, text, act) => `<div class="c-void">${icon('coin')}<b>${title}</b><p>${text}</p>${act}</div>`;
  if (!d) return box('Dépenses', 'Lecture de tes dépenses…', '');
  if (!spendOn()) return box('Mes Dépenses n\'est pas branché', 'Branche ton appli de budget : les achats de tes mails et de Tricount s\'y ajoutent d\'un clic.', '<button type="button" class="c-b main" data-sp-do="accounts">Brancher Mes Dépenses</button>');
  if (bankState.data?.shut) return box('Rien à montrer pour l\'instant', 'Tes opérations reviennent dès que ta banque est déverrouillée.', '');
  if (d.error || triState.data?.error || bankState.data?.error) return box('Rien à montrer pour l\'instant', 'La liste ne se lit pas : la raison est à gauche.', '<button type="button" class="c-b" data-sp-do="retry">Réessayer</button>');
  if (!spendKnown()) return box('Dépenses', 'Lecture de tes dépenses…', '');
  if (spendLots().count() && !spendAsks().length) return box('Plus de question', 'Le reste est rangé en lots, à gauche : un clic par lot.', '');
  if (triState.data?.later?.asks) return box('Plus de carte', 'Il reste ta part, à gauche.', '');
  const left = spendAsks().length;
  if (left) return box('Rien de plus ici', `Il reste ${left > 1 ? `${left} réponses` : 'une réponse'} à donner ailleurs.`, '<button type="button" class="c-b main" data-sp-tab-go="all">Tout voir</button>');
  return box('C\'est fini', bankState.data?.connected ? 'Plus rien à ranger. Les prochaines opérations de ta banque arrivent ici.' : 'Plus rien à ranger. Cortex relit tes mails tout seul.', `<button type="button" class="c-b main" data-sp-do="add">${icon('plus')}Ajouter une dépense</button>`);
}
let spendSoon = 0;
const spendPost = (path, body) => api(path, { method: 'POST', body });
const sayFr = (e) => CortexErrors.explain(e, { where: 'page' }).message;
function spendPile() {
  spendState.pile = spendState.pile || window.CortexSpending.pile($('#spPile'), {
    get: (p) => api(p), post: spendPost, say: sayFr, empty: spendEmpty,
    onShow: (it) => { spendState.at = it?.key ?? null; if (moneyState.look) return; listStops($('#spList'), spendState.at); acStops(); if ($('#spPile').contains(document.activeElement)) $('#spList [aria-current]')?.scrollIntoView({ block: 'nearest' }); }, // la pile répond seule (arrivée, relecture) : les lots, en haut, restent en vue
    onDone: (it, line, did, more) => {
      // une opération de la banque garde sa ligne dans « Mon compte » ; les autres restent à leur place, cochées
      if (it.key[0] === 'b') { if (did) moneyState.done.set(it.key, { ...did, at: bankState.seq }); else moneyState.done.delete(it.key); } else if (line) spendState.done.set(it.key, { ...it, line }); else spendState.done.delete(it.key);
      drawSpendList();
      acSaid(it, line, did, more);
    },
    reload: () => { clearTimeout(spendSoon); spendSoon = setTimeout(moneyAgain, 500); },
  });
  return spendState.pile;
}
const spendItems = () => window.CortexSpending.items(spendSrc());
const spendWaits = () => spendItems().filter((it) => !spendState.done.has(it.key) && !moneyState.done.has(it.key)); // sans ce qui vient de partir
// celles qui posent une question : sans ce qui est dans un lot (public/spend-lots.js), sauf la carte choisie sur sa ligne ou commencée
const spendHeld = (key) => key !== spendState.pick && key !== spendState.pile?.begun() && Boolean(spendLots().holds(key));
const spendAsks = () => spendWaits().filter((it) => !spendHeld(it.key));
function spendPick(key) { if (spendState.pick !== key) { spendState.pick = key; drawSpend(); } }
// touchée avant que la pile sache quoi montrer : c'est sur elle qu'elle s'ouvre (drawSpend)
function spendGo(key) { spendState.want = spendKnown() ? null : key; spendPick(key); spendPile().go(key); }
const spendSrc = () => ({ mails: spendOn() ? spendState.data : null, tri: triState.data?.account?.connected ? triState.data : null, bank: bankState.data?.connected && spendOn() ? bankState.data : null });
// après un geste d'ici : les listes et le mois, sans attendre l'événement du serveur (le flux peut être coupé)
function moneyAgain() { moneyEvent(); return spendReload(); }
function spendReload(how) {
  const all = Promise.all([spendLots().load(), spendingBlock(how), tricountBlock(how), bankBlock(how)]);
  // la première fois : la pile attend que tout soit lu, sinon elle s'ouvre sur la première arrivée, pas sur la première
  if (!spendState.read) Promise.race([all, new Promise((r) => { setTimeout(r, 4000); })]).finally(() => { if (!spendState.read) { spendState.read = true; drawSpend(); } });
  return all;
}
const spendKnown = () => Boolean(spendState.read) && spendLots().known();
function spendOlder() { spendState.all = triState.all = bankState.all = true; spendReload(); }
// ---------- « À ranger d'un coup » (public/spend-lots.js) : les lots au-dessus des lignes, un lot ouvert à la place de tout ----------
function spendLots() {
  spendState.lots = spendState.lots || window.CortexSpendLots.mount({ lists: [{ el: $('#spLots') }], page: $('#spLotIn') }, {
    get: (p) => api(p), post: spendPost, say: sayFr, onState: () => drawSpend(), batch: () => showBatch(true),
    reload: () => { clearTimeout(spendSoon); spendSoon = setTimeout(moneyAgain, 300); },
    cards: () => { moneyState.look = moneyState.from = null; spendTab('all'); drawSpend(); const it = spendAsks()[0]; if (it) spendGo(it.key); $('#spPile .c-card')?.focus(); },
    show(on, title) {
      $('#moAccount').classList.toggle('lotting', on);
      CortexPile.hold($('#moAccount'));
      if (on) { $('#spLotT').textContent = title; $('#spLot .sb-scroll').scrollTop = 0; }
      $(on ? '#spLotT' : '#spendTitle').focus({ preventScroll: true });
    },
  });
  return spendState.lots;
}
function lotClose() { const was = spendLots().opened(); spendLots().close(); $('#moAccount').classList.remove('lotting'); ($(`#spLots [data-sl="${was}"]`) || $('#spendTitle')).focus({ preventScroll: true }); }
$('#spLotBack').addEventListener('click', lotClose);
$('#spLot').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); lotClose(); } });
// ---------- « Envoyer plusieurs » (public/spend-batch.js) : à la place de la liste et de la carte ----------
function spendBatch() {
  spendState.batch = spendState.batch || window.CortexSpendBatch.mount($('#spBatchIn'), {
    get: (p) => api(p), post: spendPost, say: sayFr, older: spendOlder, onState: drawMany,
    reload: () => { clearTimeout(spendSoon); spendSoon = setTimeout(moneyAgain, 300); },
  });
  return spendState.batch;
}
function spendBatchEvent(msg) { spendState.batch?.event(msg); }
function drawMany() {
  const text = spendOn() && !lotAdds(spendState.batch) ? spendState.batch?.entry() || '' : '';
  $('#spMany').textContent = text;
  $('#spMany').classList.toggle('hidden', !text);
}
// le lot « À ajouter » ouvre déjà « Envoyer plusieurs » : pas deux boutons pour la même liste
const lotAdds = (batch) => Boolean(spendState.lots?.has('add')) && ['all', 'else'].includes(spendState.tab) && !moneyState.q && !batch?.busy();
function showBatch(on) {
  $('#moAccount').classList.toggle('batching', on);
  CortexPile.hold($('#moAccount')); // le même appui ne fait rien de ce qui prend sa place
  (on ? $('#spBatchT') : $('#spMany').classList.contains('hidden') ? $('#spLots [data-sl="add"]') || $('#spendTitle') : $('#spMany')).focus({ preventScroll: true });
}
$('#spMany').addEventListener('click', () => showBatch(true));
$('#spBatchBack').addEventListener('click', () => showBatch(false));
// ce que la pile montre : sur un filtre de la banque, toutes ses cartes ; ailleurs, seulement celles qui posent une question ; null : tout
function spendOnly() {
  const { tab } = spendState;
  const asks = (it) => spendKnown() && !spendHeld(it.key);
  if (!bankOn()) return asks;
  if (moneyState.q) return null;
  const group = { add: 'ready', compare: 'likely', income: 'income' }[tab];
  if (group) return (it) => it.key[0] === 'b' && it.group === group;
  return tab === 'else' ? (it) => asks(it) && it.key[0] !== 'b' : asks;
}
function drawSpend() {
  if ($('#spendView').classList.contains('hidden')) return;
  const { tab } = spendState;
  spendPile().set(spendSrc(), bankOn() ? { rows: acRows(), only: spendOnly(), help: false } : { only: spendOnly() });
  if (spendState.want && spendKnown()) { const key = spendState.want; spendState.want = null; spendPile().go(key); }
  $('#spLots').classList.toggle('hidden', !spendOn() || Boolean(moneyState.q) || Boolean(bankState.data?.shut) || !['all', 'else'].includes(tab));
  if (spendOn()) spendBatch().set(spendSrc());
  drawMany();
  drawSpendList();
  drawAgain();
}
const spDay = (ymd) => new Date(ymd + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
function drawSpendList() {
  const { GROUPS, byLine, euro } = window.CortexSpending;
  const all = spendAsks();
  const rows = [...all, ...spendState.done.values()].filter((it) => !bankOn() || it.key[0] !== 'b').filter(moneyState.q ? (it) => window.CortexAccount.finder(moneyState.q)({ name: it.name, memo: '', category: it.card?.category || '', amount: it.amount ?? 0 }) : () => true).sort(byLine);
  drawTabs(bankOn() ? acOthers(all) : all);
  $('#acBar').classList.toggle('hidden', !bankOn() || !acBarOn());
  acTools.draw(bankOn() ? bankState.data : null, acRows());
  let group = null;
  let html = '';
  for (const it of rows) {
    if (it.group !== group) { // nommé, avec ce qui y attend encore
      group = it.group;
      const n = rows.filter((x) => x.group === group && !x.line).length; // les lignes d'ici
      html += `<span class="c-sec sp-sec" role="heading" aria-level="3">${GROUPS[group]}${n ? ` <span class="c-num">${n}</span>` : ''}</span>`;
    }
    html += `<button type="button" class="c-ln${it.line ? ' done' : ''}" data-k="${esc(it.key)}"${it.line ? ' aria-disabled="true"' : ''}><span class="w">${it.line ? icon('check') : esc(spDay(it.date))}</span><span class="t">${esc(it.name)}${it.line ? `<small>${esc(it.line)}</small>` : it.key[0] === 't' ? `<small>Tricount${it.card?.title ? ` « ${esc(it.card.title)} »` : ''}</small>` : ''}</span><span class="sp-amt">${it.amount == null ? '' : `${it.group === 'income' ? '+' : ''}${esc(euro(it.amount))}`}</span></button>`;
  }
  const older = (spendState.data?.older || 0) + (triState.data?.older || 0);
  const ignored = [...(spendOn() ? spendState.data.ignored || [] : []), ...(triState.data?.ignored || [])].sort((a, b) => b.at - a.at); // celles de la banque sont sur leur ligne
  const open = $('#spList .sp-igns')?.open;
  const list = $('#spList');
  const page = (html ? `<div class="c-page">${html}</div>` : '') + (older ? `<button type="button" class="c-b sorts-more" data-sp-do="older">Plus anciennes (${older})</button>` : '');
  const out = (ignored.length ? `<details class="sorts-ign sp-igns"${open ? ' open' : ''}><summary>Ignorées récemment (${ignored.length})</summary>${ignored.map((x) => `<div class="sp-ign"><span class="c-grow c-cut">${esc(x.merchant)}${x.amount == null ? '' : `, ${esc(euro(x.amount))}`}</span><button type="button" class="c-b text" data-sp-back="${esc(x.key)}" data-from="${esc(x.from || '')}" aria-label="Remettre : ${esc(x.merchant)}">Remettre</button></div>`).join('')}</details>` : '');
  const listHtml = bankOn() ? acList(acRows(), all, { othersHtml: page, folds: window.CortexBankCards.foldsHtml(spendSrc(), list), ignored: out })
    : (page || `<p class="sorts-none">${moneyState.q ? 'Rien pour ces mots.' : spendState.data ? 'Les achats de tes mails et de Tricount arrivent ici.' : '<span class="c-sk"></span>'}</p>`) + out;
  if (!acTools.held(listHtml)) paintList(list, listHtml, moneyState.look || spendState.at);
  acStops();
  drawSeen();
  drawMonth();
  // ce qui empêche la liste d'être juste, en haut
  const d = spendState.data;
  const t = triState.data;
  const who = (t?.lists || []).filter((l) => !l.me).map((l) => `« ${l.title} »`);
  const says = [
    spendOn() && ['auth', 'readonly'].includes(d.account.errorCode) ? ['<b>Mes Dépenses refuse la clé de Cortex.</b>', 'money', 'Changer la clé', ' bad']
      : spendOn() && (d.error || d.account.error) && [`<b>Mes Dépenses.</b> ${esc(d.error || d.account.error)}`, 'retry', 'Réessayer', ' bad'],
    spendOn() && t && (t.stopped?.message || t.lists.find((l) => l.error)?.error || (!d.error && t.error)) && [`<b>Tricount.</b> ${esc(t.stopped?.message || t.lists.find((l) => l.error)?.error || t.error)}`, 'accounts', 'Voir', ' bad'],
    spendOn() && who.length && [`${esc(who.join(', '))} : dis qui tu es dans les Réglages.`, 'accounts', 'Choisir', ''],
    ...(bankState.data?.shut ? [] : window.CortexBankCards.says(spendSrc().bank, d?.error)) // verrouillée : dit à la place des lignes
      .map((x) => [`<b>Ta banque.</b> ${esc(x.text)}`, x.act, x.act === 'retry' ? 'Réessayer' : 'Voir', ' bad']),
  ].filter(Boolean).map(([text, act, label, cls]) => `<div class="c-say${cls}">${icon('warn')}<div class="c-grow">${text}</div><button type="button" class="c-b" data-sp-do="${act}">${label}</button></div>`).join('');
  if ($('#spSay').innerHTML !== says) $('#spSay').innerHTML = says;
  $('#spScan').classList.toggle('hidden', !spendOn());
}
listKeys($('#spList'));
$('#spendView').addEventListener('click', async (e) => {
  const row = e.target.closest('[data-k]');
  if (row) { if (!row.matches('[aria-disabled]')) acLook(row.dataset.k); return; }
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
  else if (act === 'bank' || act === 'money') cortexNeeds.repair(act, act); // droit au champ (public/app/health.js)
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
  const n = spendAsks().length;
  toast(n ? `${n} dépense${n > 1 ? 's' : ''} à voir` : 'Rien de nouveau', 2500);
});

// ---------- « Récurrentes » (lib/expenses.js) : les factures qui reviennent, une hausse en rouge ----------
const PACE = { mensuel: 'par mois', trimestriel: 'par trimestre', annuel: 'par an' };
async function expensesBlock() {
  try { spendState.again = await api('/api/expenses'); } catch { spendState.again = null; }
  loadSubs();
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
  if (subsDraw(line)) return; // la banque est lue : ses abonnements d'abord
  paintList($('#dashExp'), list.length ? `<div class="c-page">${list.map(line).join('')}</div>` : '<p class="sorts-none">Les factures qui reviennent chaque mois, trimestre ou année se rangent ici.</p>', null);
  const missing = list.reduce((s, x) => s + x.missing, 0);
  const html = list.length ? `<div class="c-card"><div><b class="sp-name">Ce qui revient</b><div class="sp-from">Factures et reçus trouvés dans tes mails</div></div><div class="sp-sum"><span class="c-amount">≈ ${esc(euro(r.total))}</span><span class="sp-part">par mois</span></div>
      ${missing && r.canRead ? '<p class="sp-when">Des montants sont dans les PDF joints. Cortex les lit dans ta boîte mail, rien d\'autre n\'est gardé.</p><div class="sp-acts"><button type="button" class="c-b main" id="dashExpRead">Lire les montants des PDF</button></div>' : ''}</div>`
    : `<div class="c-void">${icon('coin')}<b>Rien qui revient</b><p>Cortex cherche dans tes mails les abonnements et les loyers.</p></div>`;
  if ($('#spAgain').dataset.was !== html) { $('#spAgain').dataset.was = html; $('#spAgain').innerHTML = html; }
}
listKeys($('#dashExp'));
$('#moAccount').addEventListener('click', async (e) => {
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
  loadSubs();
  drawAgain();
  moneyChanged();
});
