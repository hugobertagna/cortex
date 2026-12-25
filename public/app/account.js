/* Cortex page — l'écran Argent, onglet « Mon compte » : la barre du haut (chercher, les trois onglets), le seul grand chiffre
   (dépensé ce mois), les lignes du compte (public/spend-account.js, `rows` de GET /api/bank-cards), le menu « Plus », les
   filtres qu'il ouvre, et l'opération déjà rangée, à la place de la question. La pile des questions et les sources sont dans
   public/app/spending.js. « Dépenses » et « Groupes » sont dessinés par openMoney et openGroups dans l'élément qui leur est
   donné ; sans eux, leur onglet est caché. Rien ne part sans un clic : « Ajouter » d'une ligne appuie sur le bouton de sa
   carte, et l'ouvre seulement si quelque chose est à décider.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// done : « b:ref » → { state, category, at }, ce qui vient d'être fait ici et que le serveur n'a pas encore redit ;
// from : l'opération choisie sur sa ligne ; après la réponse, l'écran revient à elle, pas à une autre question
const moneyState = { q: '', look: null, from: null, done: new Map(), sending: new Set(), stay: new Set(), chain: Promise.resolve(), monthData: null, monthSeq: 0, tab: 'account', tools: false }; // tools : les filtres sont ouverts
const bankOn = () => Boolean(bankState.data?.connected);
const acRows = () => window.CortexAccount.rowsOf(bankOn() ? bankState.data : null, moneyState.done);
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

// ---------- les trois onglets ----------
const MONEY = {
  account: { panel: '#moAccount', has: () => true },
  spend: { panel: '#moSpend', has: () => typeof openMoney === 'function', draw: (el, o) => openMoney(el, o) }, // eslint-disable-line no-undef -- public/app/money.js, s'il est là
  groups: { panel: '#moGroups', has: () => typeof openGroups === 'function', draw: (el, o) => openGroups(el, o) },
};
// « Groupes » attend que quelque chose soit relié ; d'ici là il s'ouvre par « Plus »
const moneyLinked = window.CortexMoneyLinked.mount({ get: (p) => api(p), draw: () => { moneyChanged(); if (screenState.name === 'spend') moneyTabs(); } });
const moneyTabOn = (k) => MONEY[k].has() && (k !== 'groups' || moneyState.tab === k || moneyLinked.linked());
function moneyTabs() {
  for (const b of $$('#moneyTabs [data-mo]')) b.classList.toggle('hidden', !moneyTabOn(b.dataset.mo));
  $('#moneyTabs').classList.toggle('hidden', Object.keys(MONEY).filter(moneyTabOn).length < 2); // seul, il ne dit rien
}
/** Un onglet de l'écran Argent ; opts : { month } pour « Dépenses », { id } pour « Groupes » */
function moneyTab(name, opts = {}) {
  if (!MONEY[name]?.has()) name = 'account';
  moneyState.tab = name;
  $('#layout').dataset.money = name;
  for (const b of $$('#moneyTabs [data-mo]')) {
    const on = b.dataset.mo === name;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    $(MONEY[b.dataset.mo].panel).classList.toggle('hidden', !on);
  }
  moneyTabs();
  if (name === 'account' && opts.q) { spendTab('all'); acTools.clear(); moneyState.look = null; moneyState.q = $('#acFind').value = opts.q; } // le lien sous une réponse de l'assistant
  if (name === 'account') { drawSpend(); loadMonth(); } else MONEY[name].draw($(MONEY[name].panel), opts);
}
$('#moneyTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-mo]'); if (b) moneyTab(b.dataset.mo); });
$('#moneyTabs').addEventListener('keydown', (e) => {
  const tabs = $$('#moneyTabs [data-mo]:not(.hidden)');
  const to = tabKey(e, tabs);
  if (to) { moneyTab(to.dataset.mo); to.focus(); }
});
// ← → Début Fin entre les onglets d'une barre → celui à montrer
function tabKey(e, tabs) {
  const i = tabs.indexOf(document.activeElement);
  const to = { ArrowLeft: tabs[(i - 1 + tabs.length) % tabs.length], ArrowRight: tabs[(i + 1) % tabs.length], Home: tabs[0], End: tabs[tabs.length - 1] }[e.key];
  if (to) e.preventDefault();
  return to || null;
}
// une dépense écrite ailleurs (SSE « spending ») : l'onglet à l'écran et le mois se redessinent
function moneyEvent() {
  if ($('#spendView').classList.contains('hidden')) return;
  loadMonth();
  if (moneyState.tab !== 'account') MONEY[moneyState.tab].draw($(MONEY[moneyState.tab].panel), {});
}

// ---------- les filtres, « Relire », la catégorie d'une ligne (tools de public/spend-account.js) ----------
const acTools = window.CortexAccount.tools({
  list: $('#spList'), filters: $('#acFilters'), read: $('#acRead'), post: (p, body) => spendPost(p, body), say: (e) => sayFr(e), toast: (t) => toast(t, 4000),
  draw: () => drawSpend(), older: () => spendOlder(), reload: () => bankBlock(), renew: () => openPrefs('money'),
  form: (ref) => $$('#spPile .sp-card').find((x) => x.dataset.sp === ref),
});
// les filtres se montrent quand on les demande, ou tant qu'un d'eux est mis
const acToolsOn = () => moneyState.tools || spendState.tab !== 'all' || Boolean(acTools.f.mon || acTools.f.cat);
function acToolsShow(tab = null) {
  moneyState.tools = true;
  if (tab) spendTab(tab); else drawSpend();
  $('#spendTabs [aria-selected="true"]').focus();
}
$('#acShut').addEventListener('click', () => { moneyState.tools = false; acTools.clear(); spendTab('all'); $('#acPlus').focus(); });

// ---------- « Plus » : tout ce qui se fait ici sans être une question ----------
menuButton('#acPlus', () => {
  const bank = bankOn() && !bankState.data.shut ? bankState.data : null;
  const url = spendState.data?.account?.url;
  const tabs = acTabs(acOthers(spendWaits())).map(([k]) => k);
  const many = lotAdds(spendState.batch) ? '' : spendState.batch?.entry();
  openFrameMenu($('#acPlus'), 'Plus', [
    spendOn() && { icon: 'plus', label: 'Ajouter une dépense', run: openSpendAdd },
    spendOn() && many && { icon: 'send', label: many, run: () => showBatch(true) },
    bank && { icon: 'search', label: 'Filtrer', sub: 'À ajouter, un mois, une catégorie', run: () => acToolsShow() },
    !moneyTabOn('groups') && { icon: 'link', label: 'Groupes', sub: 'Un projet payé à plusieurs', run: () => moneyTab('groups') },
    { icon: 'undo', label: 'Récurrentes', sub: 'Abonnements et factures qui reviennent', run: () => acToolsShow('again') },
    tabs.includes('else') && { icon: 'mail', label: 'Tricount et mails', sub: 'Achats vus ailleurs, ignorés, en attente', run: () => acToolsShow('else') },
    ...(spendOn() ? spendLots().rest() : []).map((x) => ({ icon: 'archive', label: x.title, sub: x.sub, count: x.n, run: () => spendLots().open(x.id) })),
    spendOn() && { icon: 'check', label: 'Tri automatique', sub: 'L\'allumer, l\'éteindre, ce qu\'il a rangé', run: () => goScreen('pending', { stay: true }) },
    bank && { icon: 'check', label: 'Ajout automatique', sub: 'Les paiements sûrs, sans te demander', run: () => openPrefs('money', { to: '#prefsAutoAdd' }) },
    bank && window.CortexAccount.readText(bank.read) && { icon: 'clock', label: 'Relire mon compte', sub: window.CortexAccount.readText(bank.read), run: () => acTools.reread() },
    spendOn() && { icon: 'mail', label: 'Relire mes mails et Tricount', sub: 'Ce que tu as ignoré reste ignoré', run: spendScan },
    url && { icon: 'link', label: 'Ouvrir Mes Dépenses', run: () => window.open(url, '_blank', 'noopener,noreferrer') },
  ].filter(Boolean));
});

// ---------- chercher ----------
// Ctrl+P sur « Mon compte » : sa case d'abord ; une seconde fois, toute la recherche de Cortex
function findInAccount() {
  const i = $('#acFind');
  if (!i.getClientRects().length || document.activeElement === i || $$('.modal').some((m) => !m.classList.contains('hidden'))) return false;
  i.focus();
  i.select();
  return true;
}
$('#acFind').addEventListener('input', (e) => { moneyState.q = e.target.value; drawSpend(); $('#spSend').scrollTop = 0; });
$('#acFind').addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && moneyState.q) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; moneyState.q = ''; drawSpend(); } else if (e.key === 'ArrowDown') { const row = $('#spList [data-k][tabindex="0"]'); if (row) { e.preventDefault(); row.focus(); } }
});

// ---------- les filtres ----------
/** L'ordre des filtres et ce qu'ils disent ; `else` : les cartes qui ne viennent pas de la banque */
function acTabs(others) {
  const { SHOWS, counts } = window.CortexAccount;
  if (!bankOn()) return [['all', 'À ranger'], ['again', SHOWS.again]];
  const n = { ...counts(acRows()), else: others.length };
  // sans carte, cet onglet garde ce qui se consulte : achats en attente ou pas sur le compte, plus anciennes, ignorées
  const { mails, tri } = spendSrc();
  const rest = [mails?.waiting, mails?.offBank, mails?.ignored, tri?.ignored].some((l) => l?.length) || mails?.older || tri?.older;
  const keep = (k) => k === 'all' || k === 'again' || n[k] > 0 || (k === 'else' && rest) || spendState.tab === k;
  return Object.entries(SHOWS).filter(([k]) => keep(k));
}
function drawTabs(others) {
  const html = acTabs(others).map(([k, label]) => `<button type="button" role="tab" id="${k === 'all' ? 'spTabSend' : k === 'again' ? 'spTabAgain' : `spTab-${k}`}" data-sp-tab="${k}" aria-controls="${k === 'again' ? 'dashExpBlock' : 'spSend'}" aria-selected="${k === spendState.tab}" tabindex="${k === spendState.tab ? 0 : -1}">${label}</button>`).join('');
  const box = $('#spendTabs');
  if (box.dataset.was === html) return;
  const had = box.contains(document.activeElement);
  box.dataset.was = html;
  box.innerHTML = html;
  if (had) box.querySelector('[aria-selected="true"]')?.focus();
}

// ---------- la liste ----------
const acOthers = (all) => all.filter((it) => it.key[0] !== 'b');
/** Le HTML de #spList quand la banque est reliée ; others : les lignes de Tricount et des mails, déjà dessinées */
function acList(rows, { othersHtml, folds, ignored }) {
  const A = window.CortexAccount;
  const d = bankState.data;
  const show = spendState.tab;
  if (show !== moneyState.stay.show) { moneyState.stay = new Set(); moneyState.stay.show = show; } // ajoutées depuis ce filtre, encore à leur place
  if (show === 'else') return (othersHtml || '<p class="sorts-none">Rien d\'autre à regarder.</p>') + folds + ignored;
  const { q } = moneyState;
  const { f } = acTools;
  const { html, total } = A.listHtml(rows, d, { show, q, ...f, sending: moneyState.sending, stay: moneyState.stay });
  const soon = d.shut ? '' : A.waitingHtml(d, { show, q, ...f });
  const more = (n) => (n ? `<button type="button" class="c-b sorts-more" data-sp-do="older">Plus anciennes (${n})</button>` : '');
  if (!d.shut && (q || f.mon || f.cat)) return `${soon}${html || !soon ? total : ''}${html || (soon ? '' : `<p class="sorts-none">${esc(A.nothing(show, q, f))}</p>`)}${f.mon || f.cat ? '' : othersHtml}${more(d.oldRows)}`;
  if (d.shut) return `<div class="c-void">${icon('lock')}<b>Ta banque attend ton mot de passe Cortex</b><p>Ton compte revient juste après.</p><button type="button" class="c-b main" data-sp-do="bank">Déverrouiller</button></div>`;
  const top = show === 'all' ? subsLine() + window.CortexTricountAdd.dueHtml(triState.data?.due, triState.data?.auto, { fold: true }) : '';
  return `${soon}${top}${html || `<p class="sorts-none">${esc(A.nothing(show, ''))}</p>`}${more(d.oldRows)}`;
}
// « Ajouter » est sur l'arrêt de tabulation de sa ligne
function acStops() { for (const b of $$('#spList :is(.ac-add, button.ac-cat)')) b.tabIndex = b.parentElement.firstElementChild.tabIndex; }
$('#spList').addEventListener('focusin', acStops);

// ---------- « Ajouter » depuis une ligne ----------
const acTwice = window.CortexAccount.twice();
function acAdd(key) {
  if (moneyState.sending.has(key)) return;
  $$('#spList [data-k]').find((r) => r.dataset.k === key)?.focus({ preventScroll: true }); // le bouton s'en va : le focus reste sur sa ligne
  moneyState.sending.add(key);
  drawSpend();
  moneyState.chain = moneyState.chain.then(() => acSend(key)); // l'une après l'autre
}
async function acSend(key) {
  const pile = spendPile();
  while (pile.busy()) await new Promise((r) => setTimeout(r, 40));
  moneyState.look = null;
  let ok = false;
  moneyState.from = key;
  spendPick(key);
  try { ok = await pile.press(key); } catch (e) { toastError(e); }
  moneyState.sending.delete(key);
  moneyState.stay.add(key); // réponse perdue comprise : sa ligne ne quitte pas le filtre sous ses yeux
  if (!ok) acLook(key); // la raison est sur sa carte
  drawSpend();
}
/** L'opération choisie : sa carte si elle attend une réponse, sinon ce qu'elle est devenue */
function acLook(key) {
  const waits = spendWaits().some((it) => it.key === key);
  moneyState.look = waits ? null : key;
  moneyState.from = waits && key[0] === 'b' ? key : null;
  if (waits) { spendGo(key); spendPile().hold(); }
  drawSeen();
  listStops($('#spList'), moneyState.look || spendState.at);
  acStops();
}
/** Une carte vient de partir (line), ou revient (null) : son bandeau, et sa ligne si c'est elle qu'on avait choisie */
function acSaid(it, line, did, more) {
  moneyState.added = moneyState.added || window.CortexAdded.mount($('#spAdded'), { say: (t) => toast(t, 6000), home: () => $('#spList [aria-current]') });
  if (!line) { if (moneyState.told === it.key) moneyState.added.close(); return; }
  if (!more || moneyState.from !== it.key) return; // la pile le dit elle-même, au-dessus de la carte suivante
  const back = document.activeElement === document.body || $('#spPile').contains(document.activeElement); // son bouton, éteint pendant l'envoi, a pu perdre le focus
  Object.assign(moneyState, { from: null, look: it.key, told: it.key });
  moneyState.stay.add(it.key);
  drawSpendList();
  for (const s of ['#spSeen', '#spAdded']) CortexPile.hold($(s));
  if (back) $$('#spList [data-k]').find((r) => r.dataset.k === it.key)?.focus();
  moneyState.added.done(window.CortexSpending.saidOf(it, line, did, more), more.undo && (async () => {
    moneyState.told = null; // le bandeau dit lui-même la suite
    try { await more.undo(); } catch (e) { moneyState.told = it.key; throw e; }
    spendPile().free(it.key);
    await moneyAgain(); // sa carte n'est peut-être plus dans la liste lue
    if (moneyState.look === it.key) acLook(it.key);
  }));
}
function drawSeen() {
  const box = $('#spSeen');
  const row = moneyState.look && spendState.tab !== 'again' ? acRows().find((r) => 'b:' + r.ref === moneyState.look) : null;
  if (moneyState.look && !row && bankState.data) moneyState.look = null;
  const { url } = spendState.data?.account || {};
  const html = row ? window.CortexAccount.seenHtml(row, { url: url || '', money: MONEY.spend.has(), todo: spendCount(), off: !spendOn(), tricount: bankState.data?.tricount }) : '';
  box.classList.toggle('hidden', !row);
  $('#spPile').classList.toggle('hidden', Boolean(row) || spendState.tab === 'again');
  if (box.dataset.was === html) return;
  const had = box.contains(document.activeElement);
  box.dataset.was = html;
  box.innerHTML = html;
  if (had) (row ? box : $('#spPile .c-card')).focus({ preventScroll: true });
}
// une réponse perdue puis retrouvée : « Continuer » montre l'opération choisie, pas une autre question
$('#spPile').addEventListener('click', (e) => { if (e.target.closest('[data-pile-on]') && moneyState.from) { const key = moneyState.from; moneyState.from = null; moneyState.look = key; drawSeen(); CortexPile.hold($('#spSeen')); } });
$('#spSeen').addEventListener('click', async (e) => {
  const month = e.target.closest('[data-ac-month]');
  if (month) { moneyTab('spend', { month: month.dataset.acMonth }); return; }
  const b = e.target.closest('[data-ac-do]');
  if (!b) return;
  const key = moneyState.look;
  if (b.dataset.acDo === 'back') { moneyState.look = null; drawSpend(); $('#spPile .c-card')?.focus(); return; }
  b.disabled = true;
  try {
    await spendPost('/api/bank-cards/' + b.dataset.acDo, { key: key.slice(2) });
    moneyState.done.delete(key);
    spendState.done.delete(key);
    loadMonth();
    await bankBlock();
    acLook(key); // elle attend de nouveau : sa carte
    $('#spPile .c-card')?.focus();
  } catch (err) {
    b.disabled = false;
    $('#spSeen [data-ac-say]').innerHTML = `<div class="c-say bad">${icon('warn')}<div class="c-grow">${esc(sayFr(err))}</div></div>`;
  }
});

// ---------- le seul grand chiffre : dépensé ce mois ----------
async function loadMonth() {
  if ($('#spendView').classList.contains('hidden')) return;
  const seq = ++moneyState.monthSeq;
  let d = null;
  try { d = await api('/api/money/month?month=' + thisMonth()); } catch { d = null; } // ce que disent les listes déjà lues
  if (seq !== moneyState.monthSeq) return;
  moneyState.monthData = d;
  drawSum();
}
function drawSum() {
  const { spentIn, sumHtml } = window.CortexAccount;
  const mo = thisMonth();
  const { mails, bank } = spendSrc();
  const spent = moneyState.monthData?.month === mo ? moneyState.monthData.spent : spentIn(bank?.readAt ? bank : mails, mo);
  const html = spendOn() ? sumHtml(spent, acRows(), mo) : '';
  if ($('#acSum').innerHTML !== html) $('#acSum').innerHTML = html;
}
$('#spendView').addEventListener('click', (e) => {
  const add = e.target.closest('[data-ac-add]');
  if (add && acTwice(e, add.dataset.acAdd)) return;
  if (add) { if (add.hasAttribute('data-ac-open')) { acLook(add.dataset.acAdd); $('#spPile .c-card')?.focus({ preventScroll: true }); } else acAdd(add.dataset.acAdd); return; }
  const go = e.target.closest('[data-sp-tab-go]');
  if (go) { spendTab(go.dataset.spTabGo); $('#spendTabs [aria-selected="true"]').focus(); }
});
