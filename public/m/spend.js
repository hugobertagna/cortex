// Cortex sur téléphone : « À valider » (docs/refonte/DESIGN.md), une page ouverte depuis Aujourd'hui : dépenses, mails,
// rendez-vous, notes et profil, une carte à la fois (public/spending-view.js, public/pending-view.js, public/pile.js) ;
// et « Ajouter une dépense ». Rien ne part sans un toucher sur sa carte.
'use strict';
const pendBox = $('#pendBox');
const pend = { kind: null, data: {}, errors: {}, seq: 0, piles: null, timer: 0 };
// ---------- la page ----------
const PEND_KINDS = { spend: 'Dépenses', ...window.CortexPending.GROUPS };
function pendItems() {
  const { mails, tri, bank, cards, found, me } = pend.data;
  const src = { mails: mails?.account?.connected ? mails : null, tri: tri?.account?.connected ? tri : null, bank: bank?.connected && bank.account?.connected ? bank : null };
  const rest = window.CortexPending.items({ actions: cards?.actions || [], found: found?.pending || [], writable: found?.writable || [], chosen: found?.chosen || null, profile: me?.suggestions || [], rule: cards?.rule });
  return { src, spend: window.CortexSpending.items(src), rest };
}
// ce qui ne pose pas de question : dans un lot (public/spend-lots.js), ou trop vieux ; la carte choisie sur sa ligne, ou commencée, se montre quand même
const pendMute = (it) => Boolean(pendLots().holds(it.key) || it.card?.old);
const pendShown = (it) => pendLots().known() && (!pendMute(it) || it.key === pend.pick || it.key === pend.piles?.spend.begun());
// avant les cartes : un lot, une part comptée nulle part, chacun une question
const pendFirst = (src = pendItems().src) => (src.mails && pendLots().known() ? [...pendLots().asks(), ...window.CortexTricountPart.questions(partHost)] : []);
/** Combien de questions attendent sur l'argent : le même nombre dans la pile, sur son bouton et sur la pastille */
function pendCount() { const { src, spend } = pendItems(); return pendFirst(src).length + spend.filter((it) => !pendMute(it) && !ac.done.has(it.key)).length; }
// ce qui ne se relit pas (lib/pending.js) : compté dans « Dépenses », avec sa raison en haut
const pendDown = () => (!pend.from && pend.data.cards?.down ? pend.data.cards : null);
function pendGo(key) { pend.pick = key; pendDraw(); pend.piles.spend.go(key); }
function pendEmpty() {
  const { rest } = pendItems();
  if (pend.ready && pend.kind === 'spend' && !pendLots().known()) return '<div class="c-void"><p>Lecture…</p></div>';
  const left = Object.keys(PEND_KINDS).filter((k) => k !== pend.kind && (k === 'spend' ? pendCount() : rest.filter((x) => x.group === k).length));
  if (!pend.ready) return '<div class="c-void"><p>Lecture…</p></div>';
  if (pend.kind === 'spend' && pendDown()) return window.CortexPending.downEmpty(pendDown());
  if (left.length && !pend.from) return `<div class="c-void">${CortexIcons.icon('check')}<b>C'est tout pour ça</b><p>Il reste d'autres choses à valider.</p><button type="button" class="c-b main" data-pend-kind="${left[0]}">Voir la suite : ${esc(PEND_KINDS[left[0]])}</button></div>`;
  if (Object.keys(pend.errors).length) return `<div class="c-void">${CortexIcons.icon('warn')}<b>Rien à montrer pour l'instant</b><p>Une liste ne se lit pas : la raison est en haut.</p></div>`;
  if (pend.from) return `<div class="c-void">${CortexIcons.icon('check')}<b>Rien à faire, tout est rangé.</b><button type="button" class="c-b main" data-pend-back>Revoir mon compte</button></div>`;
  return `<div class="c-void">${CortexIcons.icon('check')}<b>Rien à faire, tout est rangé.</b></div>`;
}
// « Ajouter » ne répond que d'une carte qu'on voit : tant que son nom et son montant sont plus bas (les lots la poussent), ses boutons
// restent à leur place, au bout de la carte ; une fois défilés vers le haut, la barre les redit
const pendScr = pendBox.querySelector('.scr');
function pendBar() {
  const bar = pendScr.querySelector('.pend-pile:not([hidden]) .c-card :is(.sp-acts, .pv-acts)');
  if (!bar) return;
  const card = bar.closest('.c-card');
  const says = [...card.querySelectorAll('.c-amount, .sp-name, .pv-name')].filter((x) => x.getClientRects().length);
  const view = pendScr.getBoundingClientRect();
  const at = says.map((x) => x.getBoundingClientRect());
  const of = at.some((r) => r.top < view.top - 1) ? says.map((x) => x.textContent.trim()).join(' · ') : '';
  if ((bar.dataset.of || '') !== of) { if (of) bar.dataset.of = of; else delete bar.dataset.of; }
  const pad = `${bar.offsetHeight + (of ? 8 : 34)}px`; // un champ où l'on écrit s'arrête au-dessus d'elle (fitPanels, public/m/core.js), sa ligne en plus comprise
  if (pendScr.style.scrollPaddingBottom !== pad) pendScr.style.scrollPaddingBottom = pad;
  bar.classList.toggle('below', at.some((r) => r.bottom > view.bottom - bar.offsetHeight + 1));
}
pendScr.addEventListener('scroll', pendBar, { passive: true });
pendScr.addEventListener('animationend', pendBar);
{ const seen = new ResizeObserver(pendBar); for (const x of [pendScr, ...pendScr.children]) seen.observe(x); }
// une autre carte : en vue si l'on répondait déjà aux cartes, sinon la page depuis le haut ; la même, relue : rien ne bouge
pendBox.addEventListener('click', (e) => { pend.on = Boolean(e.target.closest('.pend-pile')); }, true);
function pendShow(it) {
  if (it?.key !== pend.showing) {
    pend.showing = it?.key;
    const pile = pend.on && pendScr.querySelector('.pend-pile:not([hidden])');
    pendScr.scrollTop = pile ? pendScr.scrollTop + pile.getBoundingClientRect().top - pendScr.getBoundingClientRect().top : 0;
  }
  pendBar();
}
function pendPiles() {
  const h = {
    post, get: (p) => getJson(p, { headers: { 'X-Cortex': '1' } }), say: (e) => said(e).message, empty: pendEmpty,
    onShow: (it) => { if (pend.kind === 'spend') pendShow(it); }, onDone: (it, line, did, more) => { navigator.vibrate?.(18); acDone(it, did); acSaid(it, line, did, more); }, reload: () => { clearTimeout(pend.timer); pend.timer = setTimeout(pendAgain, 500); },
  };
  pend.piles = pend.piles || {
    spend: window.CortexSpending.pile($('#spPile'), h),
    rest: window.CortexPending.pile($('#pvPile'), {
      ...h, onShow: (it) => { if (pend.kind !== 'spend') pendShow(it); }, hint: 'Rien ne part sans ton doigt', changed() {},
      async openChat(a) { pendClose(); if (!await openChat(a.chatId)) toast('Cette conversation n\'est plus gardée. Sa carte reste dans « À valider ».', 4000); },
    }),
  };
  return pend.piles;
}
function pendDraw() {
  const { src, rest } = pendItems();
  const down = pendDown();
  const asks = (k) => (k === 'spend' ? pendCount() : rest.filter((x) => x.group === k).length);
  const n = (k) => (k !== 'spend' || !down ? asks(k) : pend.errors.mailsWhy ? window.CortexPending.money(down) : asks(k) + (down.held || 0));
  const kinds = Object.keys(PEND_KINDS).filter(n);
  // la sorte à l'écran reste, même vide : ce qu'on vient d'y faire est dit là, et s'annule là
  if (!pend.kind || (!asks(pend.kind) && !pend.touched)) pend.kind = kinds.find(asks) || kinds[0] || 'spend'; // d'abord ce qui peut avoir sa réponse
  const chips = [...new Set([...kinds, pend.kind])].length < 2 ? '' : kinds.map((k) => `<button type="button" class="c-chip" data-pend-kind="${k}" aria-pressed="${k === pend.kind}">${esc(PEND_KINDS[k])}${n(k) ? ` <span class="c-num">${n(k)}</span>` : ''}</button>`).join('');
  if ($('#pendKinds').innerHTML !== chips) {
    const had = document.activeElement?.closest('#pendKinds [data-pend-kind]')?.dataset.pendKind;
    $('#pendKinds').innerHTML = chips;
    if (had) $(`#pendKinds [data-pend-kind="${had}"]`)?.focus();
  }
  const errors = [...new Set(Object.values(pend.errors))].filter((t) => !down || ![pend.errors.mailsWhy, pend.errors.bankWhy].includes(t));
  const say = window.CortexPending.downHtml(down) + errors.map(pendSayHtml).join('');
  if ($('#pendSay').dataset.was !== say) { $('#pendSay').dataset.was = say; $('#pendSay').innerHTML = say; } // relu sans rien de neuf : le bouton reste sous le doigt
  pendBox.classList.toggle('from-ac', pend.from); // ouverte depuis « Mon compte » : la carte, sans le reste
  $('#pendTitle').textContent = pend.from ? 'Mon compte' : 'À valider';
  $('#spPile').hidden = pend.kind !== 'spend';
  for (const s of ['#pendPart', '#pendWaits']) $(s).hidden = pend.kind !== 'spend' || Boolean(pend.from);
  window.CortexTricountPart.set(pend.data.tri);
  $('#pendLots').hidden = pend.kind !== 'spend' || Boolean(pend.from) || !src.mails;
  // « N opérations déjà là », les achats qui attendent leur débit ou que la banque n'a pas : sous la carte
  const low = pend.kind === 'spend' ? window.CortexBankCards.lowHtml(src, $('#pendLow')) : '';
  if ($('#pendLow').dataset.was !== low) { $('#pendLow').dataset.was = low; $('#pendLow').innerHTML = low; }
  $('#pvPile').hidden = pend.kind === 'spend';
  const piles = pendPiles();
  piles.spend.set(src, { rows: acBank() ? acRows() : null, only: pendShown, first: pendFirst(src), extra: (it) => !it.draw && pendMute(it) });
  if (src.mails) pendBatch().set(src);
  pendMany();
  profManyDraw();
  piles.rest.set(rest.filter((x) => x.group === pend.kind));
  pendBar();
}
// dépassée par une autre lecture (un événement du serveur), elle attend celle-là : après `await`, les listes sont à jour
function pendLoad(again) { const mine = pendRead(again).then((late) => (late && pend.last !== mine ? pend.last : undefined)); return (pend.last = mine); }
async function pendRead(again) { // again === true : « Réessayer »
  const wide = !pendBox.hidden && !pend.from; // « Mon compte » ne demande que les dépenses
  if (pendBox.hidden && !acShown()) return;
  const seq = pend.loading = ++pend.seq;
  const read = async (k, url) => {
    try { const r = await getJson(url, { headers: { 'X-Cortex': '1' } }); if (seq === pend.seq) { pend.data[k] = r; delete pend.errors[k]; } } catch (e) { if (seq === pend.seq && e.name !== 'AbortError') pend.errors[k] = said(e).message; }
  };
  await Promise.all([pendLots().load(), subsLoad(), read('mails', '/api/spending' + (pend.all ? '?all=1' : '')), read('tri', '/api/tricount' + (pend.all ? '?all=1' : '')), read('bank', '/api/bank-cards?' + (pend.all ? 'all=1&' : '') + (again === true ? 'fresh=1' : '')), ...(wide ? [read('cards', '/api/pending?cards=1'), read('found', '/api/mail-actions'), read('me', '/api/profile')] : [])]);
  if (seq !== pend.seq) return true; // dépassée
  pend.loading = 0;
  if (wide) profMany().load();
  if (!pend.errors.bank) for (const [k, v] of ac.done) if (v.at < seq) ac.done.delete(k); // redit par le serveur
  // Mes Dépenses et Tricount répondent, mais disent ne pas pouvoir lire : la raison reste au-dessus des cartes
  const { mails, tri, bank } = pend.data;
  const why = { bankWhy: bank?.account?.connected && window.CortexBankCards.says(bank, mails?.error).map((x) => x.text).join(' '), mailsWhy: mails?.account?.connected && (mails.error || mails.account.error), triWhy: tri?.account?.connected && tri.lists?.length && (tri.stopped?.message || tri.error || tri.lists.find((l) => l.error)?.error) };
  for (const [k, t] of Object.entries(why)) if (t) pend.errors[k] = t; else delete pend.errors[k];
  pend.ready = true;
  acDraw();
  if (pendBox.hidden) return;
  if (pend.back) pendRestore(); else pendDraw();
}
/** Une raison au-dessus des listes et son bouton ; une clé refusée se change, comme le dit Aujourd'hui : relire n'y ferait rien */
function pendSayHtml(t) {
  const m = pend.data.mails;
  const key = ['auth', 'readonly'].includes(m?.account?.errorCode) && [m.error, m.account.error].includes(t);
  return `<div class="c-say bad" role="alert">${CortexIcons.icon('warn')}<div class="c-grow">${key ? 'Mes Dépenses refuse la clé de Cortex.' : esc(t)}<br><button type="button" class="c-b" ${key ? 'data-pend-key>Changer la clé' : 'data-pend-retry>Réessayer'}</button></div></div>`;
}
// après un geste d'ici : les listes et le mois, sans attendre l'événement du serveur (le flux peut être coupé)
function pendAgain() { acEvent({ type: 'spending' }); return pendLoad(); }
// « Trier tout seul ce qui est sûr » (public/auto-sort.js) : en haut des cartes, et dans Réglages (public/m/settings.js)
const autoSortHost = { get: (p) => getJson(p, { headers: { 'X-Cortex': '1' } }), post, say: (e) => said(e).message, toast };
window.CortexAutoAdd.line($('#acAuto'), autoSortHost); // « 3 paiements ajoutés, 24,60 € »
const partHost = { ...autoSortHost, changed: () => pendAgain() };
window.CortexTricountPart.lost($('#pendPart'), partHost); // une part réglée sans virement, dont une autre carte donne la réponse
window.CortexTricountPart.waits($('#pendWaits'), { ...autoSortHost, back: (key) => { ac.done.delete('t:' + key); pendPiles().spend.free('t:' + key); pendAgain(); } }); // et, sous les cartes, ce qui attend son remboursement
function autoSortShow(box, opts) {
  if (box.firstChild) window.CortexAutoSort.load(autoSortHost); else window.CortexAutoSort.mount(box, autoSortHost, opts);
}
/** La carte de cette opération, depuis « Mon compte » ; une réponse, ou Retour, y ramène */
function pendFrom(key) {
  Object.assign(pend, { from: true, kind: 'spend', touched: true });
  if (added.state() === 'ok') added.close(); // le bandeau d'avant couvrirait cette carte ; « Annuler » reste au-dessus d'elle
  openPanel('pend', pendBox, pendClose);
  pendGo(key);
  pendHold();
}
// la page vient de s'ouvrir, ou montre autre chose : le même appui ne répond pas à la carte qui arrive
function pendHold() { for (const p of Object.values(pendPiles())) p.hold(); }
function pendLeave() { for (const p of Object.values(pendPiles())) p.leave(); }
// money : droit aux questions sur l'argent, à celle-ci si key est donnée
function openPending({ money = false, key = null } = {}) {
  pend.from = false;
  autoSortShow($('#pendAuto'));
  openPanel('pend', pendBox, pendClose);
  pend.on = false;
  pendScr.scrollTop = 0;
  Object.assign(pend, { kind: money ? 'spend' : null, touched: money, all: false, pick: null });
  pendLeave();
  if (key) pendGo(key); else pendDraw();
  pendHold();
  pendLoad();
}
function pendClose() { closePanel('pend', pendBox); pend.from = false; if (state.view === 'day') loadDay(); else acDraw(); }
// un événement du serveur (listen, public/m/review.js) : la page, si elle est ouverte ; la ligne d'Aujourd'hui est dans day.js
function pendChanged(ev) {
  if (ev.type === 'spend-batch') { pend.batch?.event(ev); return; }
  acEvent(ev);
  if (['actions', 'mail-actions', 'mail-rules', 'profile', 'spending', 'tricount', 'bank', 'bank-cards', 'subscriptions'].includes(ev.type)) { clearTimeout(pend.timer); pend.timer = setTimeout(pendLoad, 500); }
}
$('#pendBack').addEventListener('click', () => pendClose());
// un achat vu dans un mail et pas sur le compte : sous les cartes, et sous « Mon compte »
function pendLowClick(e) {
  const now = e.target.closest('[data-bk-now]');
  if (now) { now.disabled = true; post('/api/bank-cards/propose', { key: now.dataset.bkNow }).then(pendLoad).then(() => { if (pendBox.hidden) pendFrom(null); pendGo(window.CortexSpending.keyOf('mail', now.dataset.bkNow)); $('#spPile .c-card').focus(); }, (x) => { now.disabled = false; toast(said(x).message, 4000); }); }
  return Boolean(now);
}
pendBox.addEventListener('click', (e) => {
  const kind = e.target.closest('[data-pend-kind]');
  const mail = e.target.closest('[data-note]');
  if (e.target.closest('.pend-pile')) pend.touched = true;
  if (pendLowClick(e)) return;
  // une réponse perdue puis retrouvée : « Continuer » ramène à la ligne, comme une réponse
  if (e.target.closest('[data-pile-on]') && pend.from) { pendClose(); window.CortexPile.hold($('#acMine')); return; }
  if (kind) { pendLeave(); pend.kind = kind.dataset.pendKind; pend.touched = true; pendDraw(); pendHold(); if (!kind.isConnected) $('#pendTitle').focus(); } else if (mail) openMail(mail.dataset.note);
  else if (e.target.closest('[data-pend-back]')) pendClose(); else if (e.target.closest('[data-pend-retry]')) pendLoad(true); else if (e.target.closest('[data-pend-key]')) onFullPage('money');
  const fix = e.target.closest('[data-pv-fix]')?.dataset.pvFix;
  if (fix === 'money') onFullPage('money'); else if (fix === 'bank') bankOpen(); else if (fix) pendLoad(true);
});

// « À ranger d'un coup » (public/spend-lots.js) : chaque lot est une question de la pile ; ouvert, une page
const lotBox = $('#lotBox');
function pendLots() {
  pend.lots = pend.lots || window.CortexSpendLots.mount({ lists: [{ el: $('#pendLots') }, { el: $('#acLots') }], asks: $('#spPile'), page: $('#lotIn') }, {
    get: (p) => getJson(p, { headers: { 'X-Cortex': '1' } }), post, say: (e) => said(e).message, batch: () => batchOpen(),
    onState: () => { if (pend.loading) return; /* pendLoad dessine tout à la fin */ acDraw(); if (!pendBox.hidden && !pend.back) pendDraw(); }, reload: () => { clearTimeout(pend.timer); pend.timer = setTimeout(pendAgain, 300); },
    show(on, title) {
      if (!on) { closePanel('lot', lotBox); pendHold(); window.CortexPile.hold($('#acMine')); return; }
      $('#lotTitle').textContent = title; openPanel('lot', lotBox, lotClose); window.CortexPile.hold($('#lotIn')); lotBox.querySelector('.scr').scrollTop = 0;
    },
  });
  return pend.lots;
}
function lotClose() { pendLots().close(); closePanel('lot', lotBox); }
$('#lotBack').addEventListener('click', lotClose);

// « Envoyer plusieurs » (public/spend-batch.js) : une page par-dessus les cartes
const batchBox = $('#batchBox');
function pendBatch() {
  pend.batch = pend.batch || window.CortexSpendBatch.mount($('#batchIn'), {
    phone: true, post, get: (p) => getJson(p, { headers: { 'X-Cortex': '1' } }), say: (e) => said(e).message, onState: pendMany,
    older: () => { pend.all = true; pendLoad(); }, reload: () => { clearTimeout(pend.timer); pend.timer = setTimeout(pendAgain, 300); },
  });
  return pend.batch;
}
function pendMany() {
  // le lot « À ajouter » ouvre déjà cette liste
  const text = (pend.kind === 'spend' && pend.data.mails?.account?.connected && (pend.batch?.busy() || !pendLots().has('add') || pend.from) && pend.batch?.entry()) || '';
  $('#pendMany').textContent = text;
  $('#pendMany').hidden = !text;
}
function batchOpen() { pendBatch().load(); openPanel('batch', batchBox, batchClose); window.CortexPile.hold($('#batchIn')); }
function batchClose() { closePanel('batch', batchBox); }
$('#pendMany').addEventListener('click', batchOpen);
$('#batchBack').addEventListener('click', batchClose);
batchBox.addEventListener('click', (e) => { const n = e.target.closest('[data-note]'); if (n) openMail(n.dataset.note); });

// « Retirer plusieurs » (public/profile-many.js) : les lignes du profil en double, une page par-dessus les cartes
const manyBox = $('#manyBox');
function profMany() {
  pend.many = pend.many || window.CortexProfileMany.mount($('#manyIn'), { post, get: (p) => getJson(p, { headers: { 'X-Cortex': '1' } }), say: (e) => said(e).message, toast, onState: profManyDraw });
  return pend.many;
}
function profManyDraw() {
  const text = (pend.kind === 'profile' && pend.many?.entry()) || '';
  $('#profMany').textContent = text;
  $('#profMany').hidden = !text;
}
function manyOpen() { profMany().load(); openPanel('many', manyBox, manyClose); }
function manyClose() { closePanel('many', manyBox); }
$('#profMany').addEventListener('click', manyOpen);
$('#manyBack').addEventListener('click', manyClose);

// « Ajouter une dépense » : tapée à la main, avec la photo du ticket (public/spend-add.js) ; une saisie pas partie reste
const spendBox = $('#spendBox');
let spendAdd = null;
function spendShow() { openPanel('spend', spendBox, spendClose); }
function spendClose() { closePanel('spend', spendBox); }
const spendForm = () => {
  spendAdd = spendAdd || window.CortexSpendAdd.mount($('#spendBody'), {
    phone: true, get: (p) => getJson(p, { headers: { 'X-Cortex': '1' } }), post, say: (e) => said(e).message,
    toast, shrink: shrinkPhoto, show: spendShow, close: spendClose, changed: () => { navigator.vibrate?.(18); loadDay(); pendAgain(); },
  });
  return spendAdd;
};
function spendOpen() { spendForm(); spendShow(); spendAdd.open(); }
// la session finie : la carte à l'écran avec ce qui y est changé, puis la dépense tapée (kept.js)
registerKept('pend', {
  save() {
    if (pendBox.hidden) return null;
    if (pend.back) return pend.back;
    const el = pendBox.querySelector('.pend-pile:not([hidden]) .c-card');
    return { kind: pend.kind, key: pend.piles[pend.kind === 'spend' ? 'spend' : 'rest'].key(), v: el && changedIn(el) };
  },
  restore(v) { openPending(); pend.back = v; },
});
function pendRestore() {
  const v = pend.back;
  pend.back = null;
  Object.assign(pend, { kind: v.kind, touched: true });
  pendDraw();
  const pile = pend.piles[v.kind === 'spend' ? 'spend' : 'rest'];
  if (pile.key() !== v.key) { if (v.kind === 'spend') pendGo(v.key); else pile.go(v.key); }
  if (!v.v) return;
  if (pile.key() !== v.key) { toast('La carte que tu modifiais n\'est plus à valider.', 5000); return; }
  const el = pendBox.querySelector('.pend-pile:not([hidden]) .c-card');
  el.classList.remove('c-new'); // ce clic-ci n'est pas un second appui : la carte n'attend qu'après
  el.querySelector(':is([data-pv=edit], [data-sp-all])')?.click(); // ses champs, ouverts : jamais un texte rendu sans être montré
  fillIn(el, v.v);
  pile.hold();
}
// les coches et les corrections d'« Envoyer plusieurs », après la page « À valider » (l'ordre des registerKept)
registerKept('batch', {
  save() { return batchBox.hidden ? null : pend.batch.save(); },
  restore(v) { if (pendBox.hidden) openPending(); pendBatch().restore(v); batchOpen(); },
});
registerKept('many', {
  save() { return manyBox.hidden ? null : pend.many.save(); },
  restore(v) { if (pendBox.hidden) openPending(); profMany().restore(v); manyOpen(); },
});
registerKept('spend', {
  save() { const v = spendAdd?.save(); return v && { ...v, open: !spendBox.hidden }; },
  restore(v) { spendForm().restore(v); if (v.open) spendOpen(); return v.photo && 'La photo du ticket n\'est pas gardée : reprends-la.'; },
});
$('#spendClose').addEventListener('click', spendClose);
day.addEventListener('click', (e) => {
  if (e.target.closest('[data-spend-add]')) spendOpen(); else if (e.target.closest('[data-pend]')) openPending();
});
