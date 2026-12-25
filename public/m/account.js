// Cortex sur téléphone : l'écran « Argent ». « Mon compte » : ce qui est dépensé ce mois, un bouton pour les questions, « Plus »
// pour le reste, puis toutes les opérations par jour
// (public/spend-account.js, `rows` de GET /api/bank-cards). Les listes lues et la pile des cartes sont celles d'« À valider »
// (pend, public/m/spend.js) : une ligne à décider ouvre sa carte dans cette page, « Ajouter » d'une ligne simple appuie sur le
// bouton de sa carte. « Dépenses » et « Groupes » : mMoney et mGroups, leur onglet caché tant qu'ils n'existent pas.
'use strict';
const account = $('#account');
const Acc = window.CortexAccount;
const MONEY = {
  account: { el: '#acMine', has: () => true },
  spend: { el: '#acSpend', has: () => typeof mMoney === 'function', draw: (el, o) => mMoney(el, o) }, // eslint-disable-line no-undef -- public/m/money.js, s'il est là
  groups: { el: '#acGroups', has: () => typeof mGroups === 'function', draw: (el, o) => mGroups(el, o) },
};
// done : « b:ref » → { state, category, at }, fait ici et pas encore redit par le serveur ; month : GET /api/money/month
const ac = { tab: 'account', show: 'all', q: '', done: new Map(), sending: new Set(), stay: new Set(), chain: Promise.resolve(), month: null, look: null, inst: null }; // stay : ajoutées depuis ce filtre, encore à leur place ; inst : la lecture du compte est-elle installée sur le serveur (null : pas encore su, 'ask', 'mute')
const acTwice = Acc.twice();
const acShown = () => state.view === 'account' && !covered();
const acBank = () => (pend.data.bank?.connected ? pend.data.bank : null);
const acRows = () => Acc.rowsOf(acBank(), ac.done);
const acMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const acSrc = () => pendItems().src;
/** Les cartes qui attendent, sans celles qui viennent de partir */
const acCards = () => window.CortexSpending.items(acSrc()).filter((it) => !ac.done.has(it.key));

// les filtres (avec la recherche), « Relire », la catégorie d'une ligne : tools de public/spend-account.js
const acTools = Acc.tools({
  list: $('#acList'), filters: $('#acFilters'), read: $('#acRead'), post: (p, body) => post(p, body), say: (e) => said(e).message, toast: (t) => toast(t, 4000),
  draw: () => acDraw(), older: () => { pend.all = true; pendLoad(); }, reload: () => pendLoad(), renew: () => bankOpen(), show: (k) => { if (k) ac.show = k; return ac.show; }, form: () => null,
});

registerScreen('account', {
  el: account, title: 'Argent', search: () => { acTab('account'); $('#acFindBox').hidden = $('#acFilters').hidden = false; $('#acFind').focus(); },
  open: ({ tab = null, from, ...opts } = {}) => { ac.inst = null; acTab(tab || acFirst(), opts); pendLoad(); }, // eslint-disable-line no-unused-vars -- from : l'écran quitté, pas une option de l'onglet
  again: () => { ac.show = 'all'; acFindClose(); acTab(moneyLinked.only() ? 'groups' : 'account'); account.scrollTop = 0; },
});

// ---------- les onglets ----------
// rien de relié : « Argent » quitte la barre du bas (⋯ dit quoi brancher, #moneyWire) et « Groupes » attend dans « Plus » ; à l'écran, ils se montrent
const moneyLinked = window.CortexMoneyLinked.mount({ get: (p) => getJson(p, { headers: { 'X-Cortex': '1' } }), draw: () => { moneyPlace(); if (acShown()) acTabs(); } });
const acTabOn = (k) => MONEY[k].has() && (k !== 'groups' || ac.tab === k || moneyLinked.linked());
const acFirst = () => (moneyLinked.only() ? 'groups' : ac.tab); // rien qu'un groupe : lui d'abord
function moneyPlace() {
  $('#moneyTab').hidden = state.view !== 'account' && !moneyLinked.linked();
  $('#moneyWire').hidden = moneyLinked.linked();
}
function acTabs() {
  for (const b of account.querySelectorAll('#acTabs [data-mo]')) b.hidden = !acTabOn(b.dataset.mo);
  $('#acTabs').hidden = Object.keys(MONEY).filter(acTabOn).length < 2; // seul, il ne dit rien
}
function acTab(name, opts = {}) {
  if (!MONEY[name].has()) name = 'account';
  ac.tab = name;
  for (const b of account.querySelectorAll('#acTabs [data-mo]')) {
    const t = MONEY[b.dataset.mo];
    b.setAttribute('aria-selected', String(b.dataset.mo === name));
    b.tabIndex = b.dataset.mo === name ? 0 : -1;
    $(t.el).hidden = b.dataset.mo !== name;
  }
  acTabs();
  $('#acTabs [aria-selected="true"]').scrollIntoView({ block: 'nearest', inline: 'nearest' }); // écran étroit : l'onglet choisi se voit en entier
  if (name === 'account' && opts.q) { acTools.clear(); ac.show = 'all'; ac.q = $('#acFind').value = opts.q; $('#acFindBox').hidden = $('#acFilters').hidden = false; }
  if (name === 'account') { acDraw(); acMonthLoad(); } else MONEY[name].draw($(MONEY[name].el), opts);
}
$('#acTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-mo]'); if (b) { acTab(b.dataset.mo); account.scrollTop = 0; } });
$('#acTabs').addEventListener('keydown', (e) => {
  const tabs = [...account.querySelectorAll('#acTabs [data-mo]:not([hidden])')];
  const to = tabs[(tabs.indexOf(document.activeElement) + { ArrowLeft: -1, ArrowRight: 1 }[e.key] + tabs.length) % tabs.length];
  if (to) { e.preventDefault(); acTab(to.dataset.mo); to.focus(); }
});

// ---------- le mois, en haut ----------
async function acMonthLoad() {
  if (!window.CortexMoney && !MONEY.spend.has()) return;
  const seq = ac.monthSeq = (ac.monthSeq || 0) + 1;
  let d = null;
  try { d = await getJson('/api/money/month?month=' + acMonth(), { headers: { 'X-Cortex': '1' } }); } catch { /* sans lui : ce que disent les listes déjà lues */ }
  if (seq !== ac.monthSeq) return;
  ac.month = d;
  acDraw();
}
function acHeadHtml(rows) {
  const mo = acMonth();
  const { mails, bank } = acSrc();
  const spent = ac.month?.month === mo ? ac.month.spent : mails && Acc.spentIn(bank?.readAt ? bank : mails, mo);
  const known = pend.ready && mails && pendLots().known();
  const n = known ? pendCount() : 0;
  const quiet = known && !n && acBank() && !acBank().shut && !Object.keys(pend.errors).length;
  return Acc.sumHtml(spent, rows, mo, n ? `<button type="button" class="c-b" data-ac-ask>${n > 1 ? `Répondre aux ${n} questions` : 'Répondre à la question'}</button>` : '') + (quiet ? Acc.calmHtml() : '');
}

// ---------- « Plus » : tout ce qui se fait ici sans être une question ----------
let acMoreRun = [];
function acMoreOpen() {
  const bank = acBank() && !acBank().shut ? acBank() : null;
  const on = Boolean(acSrc().mails);
  const other = acCards().find((it) => it.key[0] !== 'b' && !pendMute(it));
  const many = on && !pendLots().has('add') && !pend.batch?.busy() && pend.batch?.entry();
  const items = [
    on && ['plus', 'Ajouter une dépense', '', spendOpen],
    many && ['send', many, '', batchOpen],
    bank && ['search', 'Filtrer', 'À ajouter, un mois, une catégorie', () => { $('#acFindBox').hidden = $('#acFilters').hidden = false; acDraw(); account.scrollTop = 0; }],
    !acTabOn('groups') && ['link', 'Groupes', 'Un projet payé à plusieurs', () => acTab('groups')],
    subsEntry() && ['undo', 'Récurrentes', 'Abonnements qui reviennent', subsOpen],
    other && ['mail', 'Tricount et mails', 'Achats vus ailleurs que sur ton compte', () => openPending({ money: true, key: other.key })],
    ...(on ? pendLots().rest() : []).map((x) => ['archive', x.n ? `${x.title} (${x.n})` : x.title, x.sub, () => pendLots().open(x.id)]),
    on && ['check', 'Tri automatique', "L'allumer, l'éteindre, ce qu'il a rangé", () => { openPending({ money: true }); $('#pendAuto').scrollIntoView({ block: 'center' }); }],
    bank && ['check', 'Ajout automatique', 'Les paiements sûrs, sans te demander', () => { moreOpen(); $('#moreAutoAdd').scrollIntoView({ block: 'center' }); }],
    bank && Acc.readText(bank.read) && ['clock', 'Relire mon compte', Acc.readText(bank.read), () => acTools.reread()],
  ].filter(Boolean);
  acMoreRun = items.map((x) => x[3]);
  $('#acMoreList').innerHTML = items.map(([ic, label, sub], i) => `<button type="button" class="act" data-ac-more="${i}">${CortexIcons.icon(ic)}<span>${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></button>`).join('');
  openPanel('acmore', $('#acMore'), acMoreClose);
}
function acMoreClose() { closePanel('acmore', $('#acMore')); }
$('#acPlus').addEventListener('click', acMoreOpen);
$('#acMoreList').addEventListener('click', (e) => { const b = e.target.closest('[data-ac-more]'); if (b) { acMoreClose(); acMoreRun[Number(b.dataset.acMore)](); } });

// ---------- la liste ----------
/** Ce que dit public/m/bank.js de la banque, demandé dès que « Mon compte » n'a pas de compte à montrer */
function acBankIs(st) { const inst = st ? Boolean(st.installed) : 'mute'; if (inst !== ac.inst) { ac.inst = inst; acDraw(); } }
function acNoBank(mails) {
  if (mails?.account && !mails.account.connected) return Acc.noneHtml(moneyLinked.bank(), 'data-ac-wire');
  const [text, btn] = ac.inst === true ? ['Relie ta banque pour voir tes opérations ici, jour par jour.', '<button type="button" class="c-b main" data-ac-bank>Relier ma banque</button>']
    : ac.inst === false ? ['La lecture du compte n\'est pas installée sur ton serveur. Ce qui est vu dans Tricount et tes mails reste ici.', '']
      : ac.inst === 'mute' ? ['Cortex n\'a pas répondu.', '<button type="button" class="c-b" data-pend-retry>Réessayer</button>'] : ['', ''];
  return `<div class="c-void">${CortexIcons.icon('coin')}<b>Ton compte n'est pas relié</b>${text && `<p>${text}</p>`}${btn}</div>`;
}
function acListHtml(rows) {
  const { bank, mails } = pend.data;
  if (!pend.ready) return '<div class="c-void"><span class="c-spin"></span><p>Lecture de ton compte…</p></div>';
  if (!acBank()) return acNoBank(mails);
  if (bank.shut) return `<div class="c-void">${CortexIcons.icon('lock')}<b>Ta banque attend ton mot de passe Cortex</b><p>Ton compte revient juste après.</p><button type="button" class="c-b main" data-ac-bank>Déverrouiller</button></div>`;
  const { f } = acTools;
  const { html, total } = Acc.listHtml(rows, bank, { show: ac.show, q: ac.q, ...f, sending: ac.sending, stay: ac.stay });
  const many = pend.batch?.busy() ? pend.batch.entry() : ''; // un envoi en route, ou son bilan ; sinon « Plus »
  const soon = Acc.waitingHtml(bank, { show: ac.show, q: ac.q, ...f });
  const list = html || (soon && ac.q ? '' : `<p class="ac-none">${esc(Acc.nothing(ac.show, ac.q, f))}</p>`);
  const older = bank.oldRows ? `<button type="button" class="c-b ac-more" data-ac-older>Plus anciennes (${bank.oldRows})</button>` : '';
  if (ac.q || f.mon || f.cat) return `${soon}${html || !soon ? total : ''}${list}${older}`;
  return `${soon}${ac.show === 'all' ? (subs.data?.alerts?.length ? subsEntry() : '') + window.CortexTricountAdd.dueHtml(pend.data.tri?.due, pend.data.tri?.auto, { fold: true }) : ''}${many ? `<button type="button" class="c-b ac-many" data-ac-many>${esc(many)}</button>` : ''}${list}${older}${ac.show === 'all' ? window.CortexBankCards.foldsHtml(acSrc(), $('#acList')) : ''}`;
}
function acSayHtml() {
  const { bank, mails } = pend.data;
  const list = [...new Set([...(bank?.connected && !bank.shut ? window.CortexBankCards.says(bank, mails?.error).map((x) => x.text) : []), mails?.account?.connected && (mails.error || mails.account.error), pend.errors.bank].filter(Boolean))];
  return list.map(pendSayHtml).join('');
}
// n'écrit que ce qui a changé ; le focus reste sur la même ligne
function acPut(el, html) {
  if (el.dataset.was === html) return;
  const f = el.contains(document.activeElement) ? document.activeElement : null;
  const k = f?.dataset.k || f?.dataset.acAdd;
  el.dataset.was = html;
  el.innerHTML = html;
  if (f) (([...el.querySelectorAll('[data-k]')].find((x) => x.dataset.k === k)) || el.querySelector('button'))?.focus({ preventScroll: true });
}
function acDraw() {
  if (!acShown() || ac.tab !== 'account') return;
  if (pend.ready && pendBox.hidden) { pendPiles().spend.set(acSrc(), { rows: acBank() ? acRows() : null, only: pendShown, first: pendFirst(), extra: (it) => !it.draw && pendMute(it) }); if (acSrc().mails) pendBatch().set(acSrc()); }
  if (pend.ready && !acBank() && ac.inst === null) { ac.inst = 'ask'; bankLine(); }
  const rows = acRows();
  if (ac.show !== ac.stay.show) { ac.stay = new Set(); ac.stay.show = ac.show; }
  if (ac.show === 'add' && !Acc.counts(rows).add && !ac.sending.size && !ac.stay.size) ac.show = 'all';
  acPut($('#acHead'), acHeadHtml(rows));
  acTools.draw(acBank(), rows);
  acPut($('#acSay'), acSayHtml());
  $('#acLots').hidden = !acSrc().mails;
  const list = acListHtml(rows);
  $('#acList').classList.toggle('quiet', ac.show === 'all'); // account.css : « Ajouter » d'une ligne vient avec le filtre « À ajouter »
  if (!acTools.held(list)) acPut($('#acList'), list);
  // chaque ligne et son bouton s'atteignent au clavier
  for (const b of $('#acList').querySelectorAll('.ac-add, .ac-cat')) b.tabIndex = 0;
  if (ac.look) acSheetDraw();
}

// ---------- une opération ----------
function acOpen(key) {
  if (acCards().some((it) => it.key === key)) { pendFrom(key); return; }
  ac.look = key;
  acSheetDraw();
  if (ac.look) { openPanel('acsheet', $('#acSheet'), acSheetClose); window.CortexPile.hold($('#acSheetIn')); }
}
function acSheetDraw() {
  const r = acRows().find((x) => 'b:' + x.ref === ac.look);
  if (!r) { if (!$('#acSheet').hidden) acSheetClose(); ac.look = null; return; }
  acPut($('#acSheetIn'), Acc.seenHtml(r, { url: pend.data.mails?.account?.url || '', money: MONEY.spend.has(), off: !pend.data.mails?.account?.connected, phone: true, tricount: pend.data.bank?.tricount }));
}
function acSheetClose() { ac.look = null; closePanel('acsheet', $('#acSheet')); }
$('#acSheet').addEventListener('click', async (e) => {
  const key = ac.look;
  const month = e.target.closest('[data-ac-month]');
  const b = e.target.closest('[data-ac-do], [data-sp-do]');
  const mail = e.target.closest('[data-note]');
  if (mail) { acSheetClose(); openMail(mail.dataset.note); return; }
  if (month) { acSheetClose(); acTab('spend', { month: month.dataset.acMonth }); return; }
  if (!b) return;
  b.disabled = true;
  if (b.dataset.spDo === 'retry') { await pendLoad(true); b.disabled = false; return; }
  try {
    await post('/api/bank-cards/' + b.dataset.acDo, { key: key.slice(2) });
    ac.done.delete(key);
    acMonthLoad();
    await pendLoad();
    acSheetClose();
    acOpen(key); // elle attend de nouveau : sa carte
  } catch (err) { b.disabled = false; $('#acSheetIn [data-ac-say]').innerHTML = `<div class="c-say bad">${CortexIcons.icon('warn')}<div class="c-grow">${esc(said(err).message)}</div></div>`; }
});
// « Ajouter » d'une ligne simple : l'une après l'autre ; pas partie, sa carte dit pourquoi
function acAdd(key) {
  if (ac.sending.has(key)) return;
  ac.sending.add(key);
  acDraw();
  ac.chain = ac.chain.then(async () => {
    const pile = pendPiles().spend;
    while (pile.busy()) await new Promise((r) => setTimeout(r, 40));
    let ok = false;
    pend.pick = key; // dans un lot, sa carte n'est pas dans la pile sans cela
    acDraw();
    try { ok = await pile.press(key); } catch (e) { toast(said(e).message, 4000); }
    ac.sending.delete(key);
    ac.stay.add(key); // réponse perdue comprise : sa ligne ne quitte pas le filtre sous ses yeux
    acDraw();
    if (!ok && acShown() && pendBox.hidden) acOpen(key);
  });
}
/** Une carte vient de partir, ou revient (did : null) : dit par la pile */
function acDone(it, did) {
  if (it.key[0] !== 'b' && !did) return;
  if (did) ac.done.set(it.key, { ...did, at: pend.seq }); else ac.done.delete(it.key);
  acDraw();
}
/** … et ce que dit son bandeau : la ligne qui l'avait ouverte est de nouveau à l'écran, jamais une autre question */
function acSaid(it, line, did, more) {
  if (!line) { if (ac.told === it.key) { ac.told = null; added.close(); } return; }
  if (!more || (!pendBox.hidden && !pend.from)) return; // la pile le dit elle-même
  if (!pendBox.hidden) {
    ac.stay.add(it.key);
    pendClose();
    for (const s of ['#acMine', '#tabs', '#dadded']) window.CortexPile.hold($(s)); // le même appui ne touche rien de ce qui revient dessous
    const row = [...$('#acList').querySelectorAll('[data-k]')].find((x) => x.dataset.k === it.key);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }
  ac.told = it.key;
  added.done(window.CortexSpending.saidOf(it, line, did, more), more.undo && (async () => {
    ac.told = null; // le bandeau dit lui-même la suite
    try { await more.undo(); } catch (e) { ac.told = it.key; throw e; }
    pendPiles().spend.free(it.key); // sa ligne garde sa place dans le filtre (stay) en attendant la relecture
    acDraw();
    acMonthLoad();
  }));
}

// ---------- les gestes ----------
function acFindClose() { ac.q = ''; acTools.clear(); $('#acFind').value = ''; $('#acFindBox').hidden = $('#acFilters').hidden = true; }
$('#acFind').addEventListener('input', (e) => { ac.q = e.target.value; acDraw(); });
$('#acFind').addEventListener('keydown', (e) => { if (e.key === 'Escape') { acFindClose(); acDraw(); $('#find').focus(); } });
$('#acFindX').addEventListener('click', () => { acFindClose(); acDraw(); $('#find').focus(); });
$('#acMine').addEventListener('click', (e) => {
  const on = (s) => e.target.closest(s);
  const add = on('[data-ac-add]');
  const row = on('[data-k]');
  const show = on('[data-ac-show]');
  if (pendLowClick(e)) return;
  if (add && acTwice(e, add.dataset.acAdd)) return;
  if (add) { if (add.hasAttribute('data-ac-open')) acOpen(add.dataset.acAdd); else acAdd(add.dataset.acAdd); } else if (row) acOpen(row.dataset.k);
  else if (show) { ac.show = show.dataset.acShow; acDraw(); } else if (on('[data-ac-bank]')) bankOpen(); else if (on('[data-ac-wire]')) openFull('argent'); else if (on('[data-ac-many]')) batchOpen();
  else if (on('[data-ac-older]')) { on('[data-ac-older]').disabled = true; pend.all = true; pendLoad(); } else if (on('[data-pend-retry]')) { if (ac.inst === 'mute') ac.inst = null; pendLoad(true); } else if (on('[data-pend-key]')) onFullPage('money');
  else if (on('[data-ac-ask]')) openPending({ money: true });
});
/** Une dépense écrite ailleurs : le mois, et l'onglet à l'écran (pendChanged, public/m/spend.js) */
function acEvent(ev) {
  if (ev.type !== 'spending' || !acShown()) return;
  acMonthLoad();
  if (ac.tab !== 'account') MONEY[ac.tab].draw($(MONEY[ac.tab].el), {});
}
