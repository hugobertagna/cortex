// Mes Dépenses (l'appli de budget de l'utilisateur) dans la page du PC : sa clé dans Réglages (#accSpend),
// l'écran Argent (#spendView : les cartes, une à la fois, public/spending-view.js, celles des mails, de Tricount et de la
// banque, public/app/bank-cards.js ; « Mon compte », public/app/account.js ; « Récurrentes », lib/expenses.js) et « Ajouter une
// dépense » (public/spend-add.js). Rien ne part sans le clic « Ajouter » de sa carte ou de sa ligne, ou « Envoyer N dépenses » de la liste cochée (lib/routes/spending.js, lib/routes/tricount.js).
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

// ---------- l'écran Argent ----------
function spendingBlock(how) { const mine = spendingRead(how).then((late) => (late && spendState.last !== mine ? spendState.last : undefined)); return (spendState.last = mine); } // comme bankBlock : dépassée, elle attend la suivante
async function spendingRead({ fresh = false } = {}) {
  const seq = ++spendState.seq;
  let d = null;
  const query = [fresh ? 'fresh=1' : '', spendState.all ? 'all=1' : ''].filter(Boolean).join('&');
  try { d = await api('/api/spending' + (query ? '?' + query : '')); } catch (e) { d = spendState.data && { ...spendState.data, error: CortexErrors.explain(e, { where: 'page' }).message }; }
  if (seq !== spendState.seq) return true; // dépassée
  spendState.data = d;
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
  b.classList.toggle('hidden', !spendOn() && !bankOn() && !(moneyLinked.sure() && moneyLinked.linked()) && !spendState.again?.list?.length && screenState.name !== 'spend');
  const err = spendOn() && Boolean(spendState.data.error || spendState.data.account.error);
  b.classList.toggle('alert', err);
  if (err) b.setAttribute('aria-description', 'Mes Dépenses a un problème'); else b.removeAttribute('aria-description');
  if (screenState.name === 'prefs') drawRubrics(); // la rubrique de l'argent sort de « Plus de réglages »
}
registerScreen('spend', {
  title: () => (moneyState.tab === 'account' ? '#spendTitle' : '#moneyTabs [aria-selected="true"]'),
  /** tab : 'account', 'spend' ({ month }) ou 'groups' ({ id }) */
  async open({ tab = null, ask = false, ...opts } = {}) { // ask : la première question, rien d'autre d'ouvert
    if (!await showFull('spend', 'Argent')) return false;
    if (!spendState.opened && !spendOn() && !bankOn() && spendState.again?.list?.length) spendState.tab = 'again';
    spendState.opened = true;
    if (ask) { Object.assign(moneyState, { look: null, from: null, tools: false }); spendState.pick = null; acTools.clear(); }
    spendTab(ask ? 'all' : spendState.tab);
    moneyTab(tab || (moneyLinked.only() && !ask ? 'groups' : moneyState.tab), opts); // rien qu'un groupe : lui d'abord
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
  const { calmHtml } = window.CortexAccount;
  if (d && !spendOn() && !bankOn()) return window.CortexAccount.noneHtml(moneyLinked.bank(), 'data-sp-do="accounts"');
  if (d && !spendOn()) return box('Mes Dépenses n\'est pas branché', 'Branche ton appli de budget : les achats de tes mails et de Tricount s\'y ajoutent d\'un clic.', '<button type="button" class="c-b main" data-sp-do="accounts">Brancher Mes Dépenses</button>');
  if (!d || !spendKnown()) return '<p class="ac-calm">Lecture de tes dépenses…</p>';
  if (bankState.data?.shut) return calmHtml('Rien à te demander tant que ta banque est verrouillée.');
  if (d.error || triState.data?.error || bankState.data?.error) return '<p class="ac-calm">Rien à montrer tant que la liste ne se lit pas.</p>'; // la raison et « Réessayer » sont juste au-dessus
  return calmHtml();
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
// ce qui ne pose pas de question : dans un lot (public/spend-lots.js), ou trop vieux ; la carte choisie sur sa ligne, ou commencée, se montre quand même
const spendMute = (it) => Boolean(spendLots().holds(it.key) || it.card?.old);
const spendShown = (it) => spendKnown() && (!spendMute(it) || it.key === spendState.pick || it.key === spendState.pile?.begun());
// avant les cartes : un lot, une part comptée nulle part, chacun une question
const spendFirst = () => (spendOn() && spendKnown() ? [...spendLots().asks(), ...window.CortexTricountPart.questions(partHost)] : []);
/** Combien de questions attendent : le même nombre dans la pile et sur « À valider » (lib/spend-lots.js, `count`) */
const spendCount = () => spendFirst().length + spendWaits().filter((it) => !spendMute(it)).length;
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
// ---------- « À ranger d'un coup » (public/spend-lots.js) : chaque lot est une question de la pile ; ouvert, il prend la place de tout ----------
function spendLots() {
  spendState.lots = spendState.lots || window.CortexSpendLots.mount({ lists: [{ el: $('#spLots') }], asks: $('#spPile'), page: $('#spLotIn') }, {
    get: (p) => api(p), post: spendPost, say: sayFr, onState: () => drawSpend(), batch: () => showBatch(true),
    reload: () => { clearTimeout(spendSoon); spendSoon = setTimeout(moneyAgain, 300); },
    show(on, title) {
      $('#moAccount').classList.toggle('lotting', on);
      CortexPile.hold($('#moAccount'));
      if (on) { $('#spLotT').textContent = title; $('#spLot .sb-scroll').scrollTop = 0; }
      $(on ? '#spLotT' : '#spendTitle').focus({ preventScroll: true });
    },
  });
  return spendState.lots;
}
function lotClose() { const was = spendLots().opened(); spendLots().close(); $('#moAccount').classList.remove('lotting'); ($(`#spPile [data-sl="${was}"]`) || $('#acPlus')).focus({ preventScroll: true }); }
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
// un envoi en route, ou son bilan : sous la liste ; sinon « Envoyer plusieurs » est dans « Plus »
function drawMany() {
  const text = spendOn() && spendState.batch?.busy() ? spendState.batch.entry() : '';
  $('#spMany').textContent = text;
  $('#spMany').classList.toggle('hidden', !text);
}
// la question « Prêtes à partir » ouvre déjà cette liste
const lotAdds = (batch) => Boolean(spendState.lots?.has('add') || batch?.busy());
function showBatch(on) {
  $('#moAccount').classList.toggle('batching', on);
  CortexPile.hold($('#moAccount')); // le même appui ne fait rien de ce qui prend sa place
  (on ? $('#spBatchT') : $('#spPile [data-sl="add"]') || ($('#spMany').classList.contains('hidden') ? $('#spendTitle') : $('#spMany'))).focus({ preventScroll: true });
}
$('#spMany').addEventListener('click', () => showBatch(true));
$('#spBatchBack').addEventListener('click', () => showBatch(false));
function drawSpend() {
  if ($('#spendView').classList.contains('hidden')) return;
  // la même file de questions, quel que soit le filtre de la liste
  spendPile().set(spendSrc(), { rows: bankOn() ? acRows() : null, only: spendShown, first: spendFirst(), extra: (it) => !it.draw && spendMute(it) });
  if (spendState.want && spendKnown()) { const key = spendState.want; spendState.want = null; spendPile().go(key); }
  $('#spLots').classList.toggle('hidden', !spendOn());
  // une panne vue ici et pas encore dite par le serveur, ou l'inverse : son nombre fait foi, et il est relu
  const mute = spendOn() && Boolean(spendState.data.error || spendState.data.account.error);
  const bad = mute || Boolean(spendOn() && bankState.data?.connected && (bankState.data.shut || (bankState.data.error && !bankState.data.old)));
  if (bad !== pendState.bad) { pendState.bad = bad; pendingChanged(300); }
  pendState.here = spendOn() && spendKnown() && !mute && bad === Boolean(pendState.data?.down) ? spendCount() : null;
  drawPendingCount();
  if (spendOn()) spendBatch().set(spendSrc());
  drawMany();
  drawSpendList();
  drawAgain();
}
const spDay = (ymd) => new Date(ymd + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
function drawSpendList() {
  const { GROUPS, byLine, euro } = window.CortexSpending;
  const all = spendWaits();
  const rows = [...all, ...spendState.done.values()].filter((it) => !bankOn() || it.key[0] !== 'b').filter(moneyState.q ? (it) => window.CortexAccount.finder(moneyState.q)({ name: it.name, memo: '', category: it.card?.category || '', amount: it.amount ?? 0 }) : () => true).sort(byLine);
  drawTabs(bankOn() ? acOthers(all) : all);
  $('#acTools').classList.toggle('hidden', !acToolsOn());
  $('#acFilters').classList.toggle('hidden', !bankOn() || ['else', 'again'].includes(spendState.tab));
  acTools.draw(bankOn() ? bankState.data : null, acRows());
  let group = null;
  let html = '';
  for (const it of rows) {
    if (it.group !== group) {
      group = it.group;
      html += `<span class="c-sec sp-sec" role="heading" aria-level="3">${GROUPS[group]}</span>`;
    }
    html += `<button type="button" class="c-ln${it.line ? ' done' : ''}" data-k="${esc(it.key)}"${it.line ? ' aria-disabled="true"' : ''}><span class="w">${it.line ? icon('check') : esc(spDay(it.date))}</span><span class="t">${esc(it.name)}${it.line ? `<small>${esc(it.line)}</small>` : it.key[0] === 't' ? `<small>Tricount${it.card?.title ? ` « ${esc(it.card.title)} »` : ''}</small>` : ''}</span><span class="sp-amt">${it.amount == null ? '' : `${it.group === 'income' ? '+' : ''}${esc(euro(it.amount))}`}</span></button>`;
  }
  const older = (spendState.data?.older || 0) + (triState.data?.older || 0);
  const ignored = [...(spendOn() ? spendState.data.ignored || [] : []), ...(triState.data?.ignored || [])].sort((a, b) => b.at - a.at); // celles de la banque sont sur leur ligne
  const open = $('#spList .sp-igns')?.open;
  const list = $('#spList');
  const page = (html ? `<div class="c-page">${html}</div>` : '') + (older ? `<button type="button" class="c-b sorts-more" data-sp-do="older">Plus anciennes (${older})</button>` : '');
  const out = (ignored.length ? `<details class="sorts-ign sp-igns"${open ? ' open' : ''}><summary>Ignorées récemment (${ignored.length})</summary>${ignored.map((x) => `<div class="sp-ign"><span class="c-grow c-cut">${esc(x.merchant)}${x.amount == null ? '' : `, ${esc(euro(x.amount))}`}</span><button type="button" class="c-b text" data-sp-back="${esc(x.key)}" data-from="${esc(x.from || '')}" aria-label="Remettre : ${esc(x.merchant)}">Remettre</button></div>`).join('')}</details>` : '');
  const listHtml = bankOn() ? acList(acRows(), { othersHtml: page, folds: window.CortexBankCards.foldsHtml(spendSrc(), list), ignored: out })
    : (page || `<p class="sorts-none">${moneyState.q ? 'Rien pour ces mots.' : spendState.data ? 'Les achats de tes mails et de Tricount arrivent ici.' : '<span class="c-sk"></span>'}</p>`) + out;
  list.classList.toggle('quiet', bankOn() && spendState.tab === 'all'); // account.css : les boutons d'une ligne attendent la souris ou le clavier
  if (!acTools.held(listHtml)) paintList(list, listHtml, moneyState.look || spendState.at);
  acStops();
  drawSeen();
  drawSum();
  // ce qui empêche la liste d'être juste, en haut
  const d = spendState.data;
  const t = triState.data;
  const who = (t?.lists || []).filter((l) => !l.me).map((l) => `« ${l.title} »`);
  const lead = (who, text) => (text.startsWith(who) ? esc(text) : `<b>${who}.</b> ${esc(text)}`); // « Mes Dépenses est injoignable » : son nom une fois
  const says = [
    spendOn() && ['auth', 'readonly'].includes(d.account.errorCode) ? ['<b>Mes Dépenses refuse la clé de Cortex.</b>', 'money', 'Changer la clé', ' bad']
      : spendOn() && (d.error || d.account.error) && [lead('Mes Dépenses', d.error || d.account.error), 'retry', 'Réessayer', ' bad'],
    spendOn() && t && (t.stopped?.message || t.lists.find((l) => l.error)?.error || (!d.error && t.error)) && [lead('Tricount', t.stopped?.message || t.lists.find((l) => l.error)?.error || t.error), 'accounts', 'Voir', ' bad'],
    spendOn() && who.length && [`${esc(who.join(', '))} : dis qui tu es dans les Réglages.`, 'accounts', 'Choisir', ''],
    ...(bankState.data?.shut ? [] : window.CortexBankCards.says(spendSrc().bank, d?.error)) // verrouillée : dit à la place des lignes
      .map((x) => [lead('Ta banque', x.text), x.act, x.act === 'retry' ? 'Réessayer' : 'Voir', ' bad']),
  ].filter(Boolean).map(([text, act, label, cls]) => `<div class="c-say${cls}">${icon('warn')}<div class="c-grow">${text}</div><button type="button" class="c-b" data-sp-do="${act}">${label}</button></div>`).join('');
  if ($('#spSay').dataset.was !== says) { $('#spSay').dataset.was = says; $('#spSay').innerHTML = says; } // relu sans rien de neuf : le bouton reste sous la main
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
  else if (act === 'retry') spendReload({ fresh: true }); else if (act === 'older') { e.target.closest('button').disabled = true; spendOlder(); }
});
// tout relire : la boîte, Mes Dépenses, chaque tricount ; Tricount qui refuse n'est pas redemandé
async function spendScan() {
  if (spendState.scanning) return;
  spendState.scanning = true;
  toast('Je relis tes mails et Tricount…');
  try { await api('/api/spending/rescan', { method: 'POST' }); } catch (err) { toastError(err); }
  for (const l of triState.data?.lists || []) {
    try { await triPost('refresh', { id: l.id }); } catch (err) { toastError(err); if (['version', 'refused'].includes(err.data?.code)) break; }
  }
  await spendReload({ fresh: true });
  spendState.scanning = false;
  const n = spendCount();
  toast(n ? window.CortexAccount.asksText(n) : 'Rien de nouveau', 2500);
}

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
