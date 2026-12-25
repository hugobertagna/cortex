// Les dépenses trouvées dans les mails, dans Tricount et à la banque (lib/spending.js, lib/tricount-cards.js, lib/bank-box.js ;
// ce qu'une carte de la banque a de plus : public/bank-card-view.js) : une carte à la fois,
// sur l'écran Dépenses du PC (public/app/spending.js) et la page « À valider » du téléphone (public/m/spend.js) ;
// partagées avec les tests par require. Une carte = une question, en grand, et ses réponses en bas ; le seul choix à faire
// est la catégorie (`catHtml`), le reste est dans « Détails ». Tout ce qui vient d'un mail ou de
// Mes Dépenses est échappé ; chaque carte est un <form> que `fields` relit. Un clic = un envoi : ni Entrée dans un champ, ni « tout envoyer » (une liste cochée : public/spend-batch.js).
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const { icon } = node ? require('./icons') : root.CortexIcons;
  const Bank = node ? require('./bank-card-view') : root.CortexBankCards;
  const parse = () => (node ? require('./spend-parse') : root.CortexSpendParse); // chargé après, sur les deux pages
  const NOTE_ROOM = 280 - 24; // la place de la note : « · réf. cortex xxxxxxxx » est ajouté à l'envoi
  const NO_DEBIT = 'sans débit bancaire'; // ajouté aussi, par le serveur, à une dépense payée par un ami (lib/spending.js)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? '—' : Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }));
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  // « 22 décembre », avec l'année si ce n'est pas celle-ci
  const dayFr = (d) => { const [y, m, j] = String(d || '').split('-').map(Number); return y ? `${j === 1 ? '1er' : j} ${MONTHS[m - 1] || ''}${y === new Date().getFullYear() ? '' : ` ${y}`}` : ''; };

  // le budget du mois de la carte, après cette dépense : « Alimentation : 184 € sur 200 € en décembre »
  function budgetOf(data, { category, date, amount, mine }) {
    const cat = (data.categories || []).find((c) => c.name === category);
    if (!cat || cat.budget == null) return null;
    const mo = String(date || '').slice(0, 7);
    const before = (data.spent?.[mo] || {})[category] || 0;
    const add = Number(mine ?? amount) || 0;
    const after = Math.round((before + add) * 100) / 100;
    return { cat, before, add, after, over: after > cat.budget, month: MONTHS[Number(mo.slice(5, 7)) - 1] || '' };
  }
  function budgetLine(data, f) {
    const b = budgetOf(data, f);
    return b ? `<span class="sp-budget${b.over ? ' over' : ''}">${esc(b.cat.icon)} ${esc(f.category)} : ${esc(euro(b.after))} avec celle-ci, sur ${esc(euro(b.cat.budget))} en ${esc(b.month)}${b.over ? ', budget dépassé' : ''}</span>` : '';
  }
  // la même chose en barre : gris, ce qui est déjà dépensé ; en couleur, cette dépense
  function meterHtml(data, f) {
    const b = budgetOf(data, f);
    if (!b || !(b.add > 0)) return ''; // sans montant, rien à montrer
    const top = Math.max(b.cat.budget, b.after) || 1;
    const w = (v) => Math.round(Math.max(0, Math.min(1, v / top)) * 1000) / 10;
    return `<div class="c-meter${b.over ? ' over' : ''}" aria-hidden="true"><i style="width:${w(b.before)}%"></i><i class="c-add" style="width:${w(b.add)}%"></i></div>
      <p class="sp-budget${b.over ? ' over' : ''}">${esc(f.category)} en ${esc(b.month)} : <b>${esc(euro(b.after))}</b> avec celle-ci, sur ${esc(euro(b.cat.budget))}${b.over ? ', budget dépassé' : ''}</p>`;
  }

  function options(list, selected, { none = null } = {}) {
    return (none ? `<option value="">${esc(none)}</option>` : '')
      + list.map((o) => `<option value="${esc(o.value)}"${o.value === selected ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  }

  // les dépenses de Mes Dépenses qui ressemblent à cette carte, et pourquoi (`why`, lib/spending.js)
  const likeLine = (x) => `« ${esc(x.desc)} » · ${esc(euro(x.amount))}${x.myShare != null ? ` (ta part ${esc(euro(x.myShare))})` : ''} · ${esc(dayFr(x.date))} · ${esc(x.category)}`;
  const maybeText = (x) => `<div class="sp-mrow"><span>${likeLine(x)}${x.why?.length ? ` — ${esc(x.why.join(', '))}` : ''}</span></div>`;
  const maybeRow = (x) => `<div class="sp-mrow"><span>${likeLine(x)}${x.why?.length ? ` — ${esc(x.why.join(', '))}` : ''}</span><button type="button" class="c-b" data-pile-act="same" data-sp-same="${esc(x.id)}">${YES_ONE}</button></div>`;
  const maybeBox = (list, one = maybeRow) => `<div class="sp-maybe sp-like" role="note"><b>${list.every((x) => x.priceOnly) ? 'Au même prix dans Mes Dépenses' : 'Déjà dans Mes Dépenses'}</b>${list.map(one).join('')}</div>`;

  // ce que dit une puce ; `miss` : rien encore
  function chip(name, form) {
    const v = (n) => form[n] ?? '';
    if (name === 'date') return { icon: 'cal', text: v('date') ? dayFr(v('date')) : 'Date ?', miss: !v('date') };
    return { icon: 'user', text: !form.shared ? 'La partager' : v('myShare') === '' ? 'Partagée' : `Partagée, ta part ${euro(form.myShare)}` };
  }
  const dayText = (d) => (d ? `Le ${dayFr(d)}` : '');
  const partText = (f) => (!f.shared ? '' : f.myShare === '' || f.myShare == null ? 'partagée' : `ta part ${euro(f.myShare)}`);
  const chipHtml = (c) => `${icon(c.icon)}<span>${esc(c.text)}</span>`;
  const chipBtn = (name, f) => { const c = chip(name, f); return `<button type="button" class="c-fact${c.miss ? ' miss' : ''}" data-sp-open="${name}" aria-expanded="false">${chipHtml(c)}</button>`; };
  const sayBox = (html, cls = '') => `<div class="c-say${cls}" role="note">${icon('warn')}<div class="c-grow">${html}</div></div>`;

  // ---------- la question et ses réponses ----------
  const YES_ONE = 'Oui, c\'est elle';
  const NO = 'Non, l\'ajouter';
  const SAME = 'C\'est la même dépense ?';
  const ask = (card) => ((card.maybe || []).length ? SAME : card.income ? 'Tu notes cette rentrée ?' : 'Tu l\'ajoutes à tes dépenses ?');
  const yes = (income) => (income ? 'Noter' : 'Ajouter');

  const ALL = 'Ajouter en entier';
  const partYes = (v) => `Ajouter, ma part ${euro(v)}`;
  const mainOf = (form) => form.querySelector('[data-main]:not([data-sp-mypart])') || form.querySelector('[type=submit]');
  // ce que dit le bouton : la part tapée ou calculée y est toujours écrite, et remplace celle que Cortex proposait
  // et la barre du budget compte la même somme que lui
  function sayMain(form) {
    if (form.querySelector('.sp-like') || form.dataset.spIncome) return;
    const b = mainOf(form);
    const mine = form.querySelector('[data-sp-mypart]');
    const f = form.elements;
    const own = form.received ? form.received.share : f.shared?.checked && !form.dataset.byPart && f.myShare.value !== '' ? Number(f.myShare.value) : null;
    b.textContent = own != null ? partYes(own) : b.dataset.say || yes(false);
    if (mine) { mine.hidden = own != null; b.classList.toggle('main', own != null); }
    if (form.data) form.querySelector('.sp-bud').innerHTML = meterHtml(form.data, { category: f.category.value, date: f.date.value, amount: f.amount.value, mine: own ?? (mine ? Number(mine.dataset.spMypart) : null) });
  }

  // ---------- la catégorie : le seul vrai choix ----------
  const PICKS = 4;
  const NOT_SPENT = /^(revenus|remboursements? re[çc]us?|virements? internes?)$/i;
  // celle que Cortex devine, puis celle du marchand, puis celles où l'utilisateur dépense le plus
  function picksOf(card, data, cats, chosen) {
    const names = cats.map((c) => c.value).filter((n) => card.income || !NOT_SPENT.test(n));
    const total = {};
    for (const month of Object.values(data.spent || {})) for (const [n, v] of Object.entries(month)) total[n] = (total[n] || 0) + v;
    const shop = parse()?.shopCategory([card.merchant, card.desc, card.subject, card.bank?.label].filter(Boolean).join(' '), names.map((name) => ({ name })));
    const most = names.filter((n) => !/^autres?$/i.test(n)).sort((a, b) => (total[b] || 0) - (total[a] || 0));
    return [...new Set([chosen, shop, ...most, ...names])].filter((n) => n && (n === chosen || names.includes(n))).slice(0, PICKS);
  }
  function catHtml(card, data, cats, chosen) {
    const field = `<div class="sp-grid" hidden><label class="sp-wide" data-f="category" hidden>Toutes les catégories<select class="c-in" name="category" required>${chosen ? '' : '<option value="">Choisir…</option>'}${options(cats, chosen)}</select></label></div>`;
    if (cats.length < 2) return field; // une seule possible : rien à choisir
    const label = (n) => cats.find((c) => c.value === n).label;
    const why = !chosen ? 'obligatoire' : card.picked ? 'choisie par toi' : card.categoryFrom === 'usual' ? 'à vérifier' : ['choisie pour toi', card.categoryWhy].filter(Boolean).join(', ');
    return `<div class="sp-cat"><div class="sp-catq">Catégorie <small>${esc(why)}</small></div>
      <div class="c-chips" role="group" aria-label="Catégorie, obligatoire">${picksOf(card, data, cats, chosen).map((n) => `<button type="button" class="c-chip" data-sp-pick="${esc(n)}" aria-pressed="${n === chosen}">${esc(label(n))}</button>`).join('')}<button type="button" class="c-chip" data-sp-open="category" aria-expanded="false">Une autre…</button></div>
      <p class="sp-miss" role="alert"></p>${field}</div>`;
  }
  // une carte (public/pile.js la montre) ; data : la réponse de GET /api/spending (catégories, événements, budgets).
  // Tous les champs y sont, cachés : une puce ouvre le sien, « Tout modifier » les ouvre tous. Entrée n'envoie rien.
  function cardHtml(card, data) {
    const { bank } = card; // montant et date viennent de la banque : montrés, jamais corrigés ici
    const cats = (data.categories || []).filter((c) => !card.allowed || card.allowed.includes(c.name)).map((c) => ({ value: c.name, label: `${c.icon ? c.icon + ' ' : ''}${c.name}` }));
    const evs = (data.events || []).map((e) => ({ value: e.id, label: `${e.icon ? e.icon + ' ' : ''}${e.name}` }));
    const facts = [
      card.subject ? esc(card.subject) : '',
      card.order ? `Commande ${esc(card.order)}` : '',
      card.paid ? `Payé par ${esc(card.paid)}` : '',
      card.mails.length > 1 ? `${card.mails.length} mails réunis` : '',
    ].filter(Boolean).join('<span class="sp-sep">, </span>');
    const like = card.maybe || [];
    const f = { category: cats.some((c) => c.value === card.category) ? card.category : '', date: card.date, shared: !card.owed && Boolean(card.shared), myShare: card.myShare ?? '' };
    const amountOpen = card.amount == null || Boolean(card.unsure);
    const sum = `<div class="sp-sum"${card.amount == null ? ' hidden' : ''}>${bank || card.noForm ? `<span class="c-amount">${card.income ? '+' : ''}${esc(euro(card.amount))}</span>` : `<button type="button" class="c-amount" data-sp-open="amount" aria-expanded="${amountOpen}" title="Corriger le montant">${esc(euro(card.amount))}</button>`}<span class="sp-part" data-sp-part>${card.owed ? 'ta part' : partText(f)}</span></div>`;
    const from = bank ? esc(bank.memo) : facts;
    const see = card.mails.length && !bank ? `<button type="button" class="c-b text" data-note="${esc(card.mails[0])}">Voir le mail</button>` : '';
    const head = `<div class="sp-head">${sum}<div class="c-grow"><b class="sp-name">${esc(card.merchant)}</b>${from ? `<div class="sp-from${card.title ? ' sp-tri' : ''}">${from}</div>` : ''}<div class="sp-day"><span data-sp-day>${bank ? esc(Bank.whenText(card)) : dayText(card.date)}</span>${see}</div></div></div>`;
    const open = `<form class="sp-card" data-sp="${esc(card.key)}"${card.from ? ` data-sp-from="${esc(card.from)}"` : ''}${card.owed ? ' data-sp-owed="1"' : ''}${card.income ? ' data-sp-income="1"' : ''}${card.hint ? ` data-hint="${esc(card.hint.id)}"${card.hint.sure === false ? ' data-hint-ask="1"' : ''}${card.hint.out && card.decide === 'part' ? ' data-hint-out="1"' : ''}` : ''} autocomplete="off">`;
    if (card.noForm) { // rien à ajouter : dit, et retiré au clic
      return `${open}<h3 class="sp-q">Rien à ajouter</h3>${head}${sayBox(esc(card.alert))}<div class="sp-acts"><span class="c-grow"></span><button type="button" class="c-b main" data-skip>Ignorer</button></div></form>`;
    }
    const one = like.length === 1; // une seule : « Oui » et « Non » côte à côte, en bas
    const what = like.length && bank ? Bank.duoHtml(card, like) // le nom et le montant y sont déjà
      : head + (like.length ? maybeBox(like, one ? maybeText : maybeRow)
        : card.taken ? `<div class="sp-maybe" role="note" data-sp-taken="${esc(card.taken.id)}">Ressemble à ${likeLine(card.taken)}, déjà rapprochée d'un autre achat.</div>` : '');
    const last = ['refund', 'settled'].includes(card.apart); // un remboursement : « Ignorer » d'abord
    const part = bank && !like.length ? Bank.partOf(card) : null; // sa part : un bouton à elle, jamais appliquée d'avance
    const same = bank && !like.length ? Bank.askOf(card) : null; // le même montant dans l'autre sens, un remboursement : c'est la seule question
    const calm = last || card.apart === 'advance' || like.length || part || (same && !same.go); // rien n'est deviné : pas de bouton en avant
    const back = card.hint?.out && same?.act === 'settled'; // un remboursement noté dans un Tricount : dit d'abord, avant la catégorie
    const room = card.owed ? NOTE_ROOM - NO_DEBIT.length - 3 : NOTE_ROOM;
    const cat = catHtml(card, data, cats, f.category);
    const chips = [bank ? '' : chipBtn('date', f), card.owed || card.income ? '' : chipBtn('shared', f), `<button type="button" class="c-fact" data-sp-all aria-expanded="false">${icon('pen')}<span>Tout modifier</span></button>`].join('');
    return `${open}<h3 class="sp-q">${same ? esc(same.ask) : ask(card)}</h3>
      ${what}
      ${bank && !bank.agenda?.near ? Bank.saidHtml(card, room) : ''}
      ${bank ? `<input type="hidden" name="amount" value="${esc(card.amount)}"><input type="hidden" name="date" value="${esc(card.date)}">` : ''}
      ${card.alert ? sayBox(esc(card.alert)) : ''}
      ${card.unsure ? sayBox('<b>Montant à vérifier.</b> Le mail ne dit pas clairement le total.') : ''}
      ${card.needsRead ? sayBox(`<b>Le montant est dans la facture PDF.</b>${data.canRead ? ' <button type="button" class="c-b" data-sp-read>Lire le montant dans la facture PDF</button>' : ' Tape-le ici.'}`) : ''}
      ${bank ? '' : `<div class="sp-grid" hidden><label class="sp-wide" data-f="amount" hidden>${card.owed ? 'Ta part (€)' : 'Montant (€)'}<input class="c-in" name="amount" type="number" step="0.01" min="0.01" inputmode="decimal" required value="${card.amount == null ? '' : esc(card.amount)}" placeholder="0,00"></label></div>`}
      ${back ? Bank.partHtml(card) : ''}
      ${bank ? (back && !card.proof?.count ? '' : Bank.proofHtml(card, data.readAt)) + Bank.asksHtml(card) : ''}
      ${bank?.agenda?.near ? Bank.saidHtml(card, room) : '' /* une question de l'agenda se voit sans défiler */}
      ${like.length || same?.main ? '' : cat}
      ${bank && !like.length && !back ? Bank.partHtml(card) : ''}
      ${bank && !card.income && data.tricount && !card.hint?.out ? root.CortexTricountAdd.spot(data.tricount, 'bank:' + card.key, !like.length && !same?.main && !(card.hint?.kind === 'tricount' && card.hint.sure)) : ''}
      ${card.image && data.canPhoto ? `<label class="sp-check"><input class="c-ck" type="checkbox" name="photo" checked> Joindre la photo du reçu (${esc(card.image.name)})</label>` : ''}
      <div class="sp-bud"${same?.act === 'inside' ? ' hidden' : '' /* ni revenu ni dépense */}>${card.income || like.length ? '' : meterHtml(data, { category: f.category, date: card.date, amount: card.amount, mine: part ? part.part : f.shared ? card.myShare : null })}</div>
      <details class="sp-more"><summary>Détails</summary><div class="sp-morein">
        ${bank ? Bank.restHtml(card) : ''}
        ${like.length || same?.main ? cat : ''}
        <div class="c-facts">${chips}</div>
        <div class="sp-grid" hidden>
          <label class="sp-wide" data-f="desc" hidden>Nom de la dépense<input class="c-in" name="desc" maxlength="60" required value="${esc(card.desc)}"></label>
          ${bank ? '' : `<label class="sp-wide" data-f="date" hidden>Date<input class="c-in" name="date" type="date" required value="${esc(card.date)}"></label>`}
          ${card.owed || card.income ? '' : `<div class="sp-wide sp-shared" data-f="shared" hidden><label class="sp-check"><input class="c-ck" type="checkbox" name="shared"${f.shared ? ' checked' : ''}> Dépense partagée</label>
          <div class="sp-share"${f.shared ? '' : ' hidden'}>
            <span class="sp-when">Montant : le total débité de ton compte (ta banque le retrouvera) ; ta part se met ici.</span>
            <span class="sp-split">${[2, 3, 4, 5].map((n) => `<button type="button" class="c-b" data-sp-split="${n}" aria-label="Partager en ${n}">÷${n}</button>`).join('')}</span>
            <label>Ma part (€)<input class="c-in" name="myShare" type="number" step="0.01" min="0" inputmode="decimal" value="${esc(f.myShare)}"${f.shared ? ' required' : ''}></label>
            <label>Avec qui<input class="c-in" name="sharedWith" maxlength="60" value="${esc(card.sharedWith || '')}" placeholder="Ex : copine, tricount"></label>
          </div></div>`}
          ${bank ? '' : `<label class="sp-wide" data-f="event" hidden>Événement<select class="c-in" name="eventId">${options(evs, '', { none: 'Aucun' })}</select></label>`}
          <label class="sp-wide" data-f="note" hidden>Note${card.owed ? ` (« ${NO_DEBIT} » est ajouté)` : ''}<textarea class="c-in" name="note" rows="2" maxlength="${room}">${esc(String(card.note || '').slice(0, room))}</textarea></label>
        </div>
      </div></details>
      <div data-pile-say></div>
      <div class="sp-acts">
        ${same ? `<button type="button" class="c-b${same.main ? ' main' : ''}" data-pile-act="${same.act}">${esc(same.yes)}</button>` : `<button type="button" class="c-b ${last ? 'main' : 'text'}" data-skip>Ignorer</button>`}<span class="c-grow"></span>
        <button type="button" class="c-b${calm ? '' : ' main'}" data-main data-say="${esc(like.length ? NO : same ? same.no : part ? ALL : yes(card.income))}"${card.amount == null ? ' disabled' : ''}>${esc(like.length ? NO : same ? same.no : part ? ALL : yes(card.income))}</button>${part ? `<button type="button" class="c-b${card.hint?.sure === false ? '' : ' main'}" data-main data-sp-mypart="${part.part}" data-with="${esc(part.with)}">${esc(partYes(part.part))}</button>` : ''}${one ? `<button type="button" class="c-b${like[0].priceOnly ? '' : ' main'}" data-pile-act="same" data-sp-same="${esc(like[0].id)}">Oui, la même</button>` : ''}
      </div>
    </form>`;
  }

  // ce que la carte dit au moment du clic, pour POST /api/spending/send
  function fields(form) {
    const v = (n) => form.elements[n]?.value ?? '';
    const shared = Boolean(form.elements.shared?.checked);
    return {
      key: form.dataset.sp, desc: v('desc').trim(), amount: v('amount'), date: v('date'), category: v('category'),
      eventId: v('eventId') || null, note: v('note').trim(), shared, myShare: shared ? v('myShare') : null,
      sharedWith: shared ? v('sharedWith').trim() : '', photo: Boolean(form.elements.photo?.checked),
      ...(form.dataset.spOwed ? { owed: true } : {}),
      ...(v('said').trim() ? { said: true } : {}), // expliquée pour cette fois : pas une habitude
      ...(form.dataset.hint && !form.received && (form.dataset.byPart || form.dataset.hintOut || (form.dataset.spIncome && !form.dataset.hintAsk)) ? { hint: form.dataset.hint } : {}), // le groupe qui donne sa part
      ...(form.received ? { received: { refs: form.received.refs, typed: form.received.typed || null, apart: form.received.apart } } : {}),
      anyway: [...form.querySelectorAll('[data-sp-same], [data-sp-taken]')].map((b) => b.dataset.spSame ?? b.dataset.spTaken), // « quand même » : les dépenses montrées, rien d'autre
    };
  }

  // l'envoi a trouvé des dépenses que la carte ne montrait pas : ajoutées à la carte, ce qui est tapé reste. Le focus va
  // à l'avis, jamais à un bouton : Entrée tapée deux fois ne répond pas à sa place.
  function showMaybe(form, list) {
    let box = form.querySelector('.sp-like');
    const oui = form.querySelector('.sp-acts [data-sp-same]'); // plusieurs : un « Oui » à côté de chacune
    if (oui) { oui.className = 'c-b'; oui.textContent = YES_ONE; box.querySelector('.bk-side .bk-cell, .sp-mrow').append(oui); }
    const q = form.querySelector('.sp-q');
    if (q) q.textContent = SAME;
    if (box) box.insertAdjacentHTML('beforeend', list.map(maybeRow).join(''));
    else (form.querySelector('.sp-head') || form.querySelector('.c-facts, .sp-grid')).insertAdjacentHTML(form.querySelector('.sp-head') ? 'afterend' : 'beforebegin', maybeBox(list));
    box = form.querySelector('.sp-like');
    form.querySelector('[data-sp-mypart]')?.remove();
    form.querySelector('.sp-acts [data-pile-act]:not([data-pile-act="same"])')?.remove(); // le choix est fait : « Non, l'ajouter » le garde
    delete form.dataset.byPart;
    const b = mainOf(form);
    b.textContent = q ? NO : 'Ajouter quand même';
    if (q) b.classList.remove('main');
    b.disabled = false;
    box.tabIndex = -1;
    box.focus();
  }

  // ---------- les champs d'une carte ----------
  function openField(form, name, on = true, focus = true) {
    const x = form.querySelector(`[data-f="${name}"]`);
    if (!x) return;
    x.hidden = !on;
    const grid = x.closest('.sp-grid');
    grid.hidden = ![...grid.querySelectorAll('[data-f]')].some((y) => !y.hidden);
    if (on && x.closest('details')) x.closest('details').open = true;
    form.querySelector(`[data-sp-open="${name}"]`)?.setAttribute('aria-expanded', String(on));
    if (on && focus) { const i = name === 'shared' ? form.elements.myShare : x.querySelector('input, select, textarea'); i.focus(); i.select?.(); }
  }
  // un champ manque ou n'est pas bon : lui seul s'ouvre, et le dit
  function check(form) {
    const bad = [...form.elements].find((x) => x.willValidate && !x.checkValidity());
    if (!bad) return true;
    const picks = bad.name === 'category' && form.querySelector('.sp-cat');
    if (picks) {
      if (picks.closest('details')) picks.closest('details').open = true;
      picks.querySelector('.sp-miss').textContent = 'Choisis d\'abord une catégorie.';
      picks.querySelector('[data-sp-pick], [data-sp-open]').focus();
      return false;
    }
    openField(form, bad.closest('[data-f]')?.dataset.f);
    bad.focus();
    bad.reportValidity();
    return false;
  }
  function refresh(form, data) {
    if (!form.elements.amount) return;
    const fixed = form.dataset.spFrom === 'bank';
    const f = fields(form);
    const sum = form.querySelector('.sp-sum');
    const amount = Number(f.amount);
    if (sum) { const part = sum.querySelector('[data-sp-part]'); if (!form.dataset.spOwed) part.textContent = partText(f); }
    if (!fixed) { form.querySelector('[data-sp-day]').textContent = dayText(f.date); sum.hidden = !(amount > 0); sum.querySelector('.c-amount').textContent = euro(f.amount); }
    const picks = [...form.querySelectorAll('[data-sp-pick]')];
    for (const b of picks) b.setAttribute('aria-pressed', String(b.dataset.spPick === f.category));
    const other = form.querySelector('[data-sp-open="category"]');
    if (other) { // choisie dans la liste entière : écrite là
      const own = f.category && !picks.some((b) => b.dataset.spPick === f.category);
      other.textContent = own ? form.elements.category.selectedOptions[0].textContent : 'Une autre…';
      if (own) other.setAttribute('aria-pressed', 'true'); else other.removeAttribute('aria-pressed');
      if (f.category) form.querySelector('.sp-miss').textContent = '';
    }
    for (const name of ['date', 'shared']) {
      const b = form.querySelector(`[data-sp-open="${name}"]`);
      if (!b) continue;
      const c = chip(name, f);
      b.classList.toggle('miss', Boolean(c.miss));
      b.innerHTML = chipHtml(c);
    }
    form.data = data;
    if (form.dataset.spIncome || form.querySelector('.sp-like')) form.querySelector('.sp-bud').innerHTML = '';
    if (!form.closest('[aria-busy]')) { sayMain(form); for (const b of form.querySelectorAll('[data-main]')) b.disabled = !(amount > 0) || Boolean(form.dataset.gotWait); }
  }
  // ce qui bouge dans une carte sans rien envoyer ; read(form) : « Lire le montant dans la facture PDF »
  function wire(box, data, { read = null } = {}) {
    const formOf = (e) => e.target.closest('.sp-card');
    const share = (form, on) => {
      form.elements.shared.checked = on;
      form.elements.myShare.required = on;
      form.querySelector('.sp-share').hidden = !on;
    };
    box.addEventListener('submit', (e) => { if (formOf(e)) e.preventDefault(); }); // rien ne part par Entrée
    for (const type of ['input', 'change']) {
      box.addEventListener(type, (e) => {
        const form = formOf(e);
        if (!form) return;
        if (['shared', 'myShare'].includes(e.target.name)) delete form.dataset.byPart; // tapée : c'est la sienne
        if (e.target.name === 'shared') share(form, e.target.checked);
        refresh(form, data());
      });
    }
    box.addEventListener('click', (e) => {
      const form = formOf(e);
      const b = form && e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.spPick) {
        form.elements.category.value = b.dataset.spPick;
        form.elements.category.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (b.dataset.spOpen) {
        const name = b.dataset.spOpen;
        const on = b.getAttribute('aria-expanded') !== 'true';
        if (name === 'shared') { if (on && !form.elements.shared.checked) share(form, true); else if (!on && form.elements.myShare.value === '') share(form, false); }
        openField(form, name, on);
        refresh(form, data());
      } else if (b.hasAttribute('data-bk-edit')) { // « C'était quoi ? » : le nom et la note, là où ils sont
        openField(form, 'note', true, false);
        openField(form, 'desc');
      } else if (b.hasAttribute('data-sp-all')) {
        const on = b.getAttribute('aria-expanded') !== 'true';
        for (const x of form.querySelectorAll('[data-f]')) openField(form, x.dataset.f, on || (x.dataset.f === 'amount' && !(Number(form.elements.amount.value) > 0)), false);
        b.setAttribute('aria-expanded', String(on));
        b.querySelector('span').textContent = on ? 'Refermer' : 'Tout modifier';
        if (on) form.elements[form.elements.amount.type === 'hidden' ? 'desc' : 'amount'].focus();
      } else if (b.dataset.spSplit) {
        const amount = Number(form.elements.amount.value);
        if (amount > 0) form.elements.myShare.value = (Math.round((amount / Number(b.dataset.spSplit)) * 100) / 100).toFixed(2);
        form.elements.myShare.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (b.hasAttribute('data-sp-read') && read) read(form, b);
    });
  }

  // une dépense de Tricount modifiée ou supprimée après son envoi (lib/tricount-cards.js) : dite, rien n'est corrigé
  function changeHtml(c) {
    if (c.whole) {
      const { amount, share, date, priceOnly } = c.whole;
      // les deux noms, toujours : corriger change la dépense de Mes Dépenses, pas la ligne du Tricount
      return `<div class="sp-card sp-change"><div class="sp-head"><div class="c-grow"><b class="sp-name">${esc(c.desc)}</b><div class="sp-from">Dans Mes Dépenses, le ${dayFr(date)}</div></div></div>
      <p class="sp-when">${priceOnly ? 'Tu l\'as dite la même que' : 'C\'est'} « ${esc(c.line)} » du Tricount « ${esc(c.title)} », le ${dayFr(c.lineDate)}.${priceOnly ? ' <b>Seul le prix est pareil.</b>' : ''}</p>${sayBox(`<b>Comptée au prix entier.</b> Mes Dépenses compte ${esc(euro(amount))}. Ta part dans Tricount : ${esc(euro(share))}.`)}
      <p class="sp-when">Corriger garde le montant et met ta part à ${esc(euro(share))}.${c.whole.then ? ` Ce prix entier compte aussi tes parts payées par tes amis : Cortex te proposera d'ajouter ${esc(euro(c.whole.then))} juste après.` : ''}</p><div data-pile-say></div><div class="sp-acts"><button type="button" class="c-b text" data-pile-act="whole">Laisser</button>${c.mine ? `<button type="button" class="c-b${priceOnly ? '' : ' text'}" data-pile-act="unsame">Ce n'est pas la même</button>` : ''}<span class="c-grow"></span><button type="button" class="c-b${priceOnly ? ' text' : ' main'}" data-main data-sp-whole="${esc(c.key)}">Corriger ma part</button></div></div>`;
    }
    const say = (s) => `${euro0(s.amount, s.currency)}${s.share !== s.amount ? ` (ta part ${euro0(s.share, s.currency)})` : ''} le ${dayFr(s.date)}`;
    const text = !c.now ? `<b>Supprimée de Tricount.</b> Elle est toujours dans Mes Dépenses (${esc(say(c.was))}).`
      : `<b>Modifiée dans Tricount</b> : ${esc(say(c.was))} → ${esc(say(c.now))}${c.was.mine !== c.now.mine ? ', payeur changé' : ''}${c.was.kind !== c.now.kind ? ', type changé' : ''}. Mes Dépenses n'a pas bougé.`;
    return `<div class="sp-card sp-change"><div class="sp-head"><div class="c-grow"><b class="sp-name">${esc(c.desc)}</b><div class="sp-from">Tricount « ${esc(c.title)} »</div></div></div>${sayBox(text)}
      <p class="sp-when">Corrige-la dans Mes Dépenses si tu veux, puis dis que tu l'as vue.</p><div data-pile-say></div><div class="sp-acts"><span class="c-grow"></span><button type="button" class="c-b main" data-main data-sp-seen="${esc(c.key)}">Vu</button></div></div>`;
  }
  const euro0 = (v, currency) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency });

  // ---------- la liste et la pile, les mêmes sur le PC et le téléphone ----------
  // dans l'ordre à faire
  const GROUPS = { ready: 'Nouvelles', likely: 'À comparer', income: 'Rentrées d\'argent', apart: 'Remboursements et montants à vérifier', change: 'Changées dans Tricount', whole: 'Comptées au prix entier' };
  const ORDER = Object.keys(GROUPS);
  const byLine = (a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group) || b.date.localeCompare(a.date) || a.key.localeCompare(b.key);
  // d'où vient une carte : la lettre de sa clé à l'écran, et ses routes
  const FROM = { mail: ['m:', '/api/spending/'], tricount: ['t:', '/api/tricount/'], bank: ['b:', '/api/bank-cards/'] };
  const keyOf = (from, key) => FROM[from || 'mail'][0] + key;
  // mails, tri, bank : les réponses de GET /api/spending, /api/tricount et /api/bank-cards → [{ key, group, name, date, amount, card | change }]
  function items({ mails = null, tri = null, bank = null } = {}) {
    const out = [];
    for (const [group, list] of [['ready', mails?.cards], ['likely', mails?.likely], ['ready', tri?.cards], ['likely', tri?.likely], ['apart', tri?.apart], ['ready', bank?.cards], ['likely', bank?.likely], ['income', bank?.income]]) {
      for (const card of list || []) out.push({ key: keyOf(card.from, card.key), group, name: card.merchant, date: card.date, amount: card.amount, card });
    }
    for (const c of tri?.changes || []) out.push({ key: 'c:' + c.key, group: c.whole ? 'whole' : 'change', name: c.desc, date: (c.whole || c.now || c.was).date, amount: null, change: c });
    return out.sort(byLine);
  }
  /** « Mon compte » : dans l'ordre de ses lignes, puis ce qui n'est pas sur le compte. rows : `rows` de lib/bank-box.js */
  function byAccount(all, rows) {
    const at = new Map(rows.map((r, i) => ['b:' + r.ref, i]));
    const of = (it) => at.get(it.key) ?? rows.length;
    return [...all].sort((a, b) => of(a) - of(b) || byLine(a, b));
  }
  // la seule ligne d'aide, au-dessus de la carte : quoi faire, combien il en reste
  const LEFT = { ready: ['nouvelle', 'nouvelles'], likely: ['à comparer'], income: ['rentrée d\'argent', 'rentrées d\'argent'], apart: ['à vérifier'], change: ['changée dans Tricount', 'changées dans Tricount'], whole: ['part à corriger', 'parts à corriger'] };
  function helpText(all) {
    if (!all.length) return '';
    const parts = ORDER.map((g) => [all.filter((it) => it.group === g).length, LEFT[g]]).filter(([n]) => n).map(([n, [one, many = one]]) => `${n} ${n > 1 ? many : one}`);
    return `Réponds à chaque carte. Il en reste ${parts.length > 1 ? `${all.length} : ` : ''}${parts.join(', ')}.`;
  }
  /** Ce qu'une réponse vient de faire, pour le bandeau de « Mon compte » (public/added.js) */
  function saidOf(it, line, did, { text = '' } = {}) {
    const added = ['Ajoutée', 'Notée'].includes(line);
    const more = added ? text.replace(/^(ajoutée|notée)(, )?/, '') : text === line.toLowerCase() ? '' : text;
    return {
      head: line, title: it.name, undone: added ? 'Ajout annulé' : 'Elle attend de nouveau',
      lines: [added && it.amount != null && euro(it.amount), did?.share != null && `ta part ${euro(did.share)}`, did?.category, more && more[0].toUpperCase() + more.slice(1)].filter(Boolean),
    };
  }
  // pourquoi une dépense n'est pas partie, sans jamais dire « pas envoyée » d'un envoi dont on ne sait rien
  function failure(e, message) {
    const d = e.data || {};
    if (d.unsure) return message;
    if (!e.status) return 'Cortex n\'a pas répondu : la dépense est peut-être partie. Réessaie dans une minute, il regardera d\'abord si elle y est.';
    if (e.status < 500) return message;
    return `Pas envoyée. ${message.replace(/\s*: réessaie.*$/i, '').replace(/[.\s]*$/, '.')} Rien n'est perdu, réessaie dans une minute.`;
  }
  // h : { post(chemin, corps), get(chemin), say(erreur) → français, empty, onShow(item), onDone(item, dit | null), reload() }
  function pile(box, h) {
    let src = {};
    let now = null; // la carte à l'écran
    let left = []; // ce qui attend encore une réponse
    const help = box.ownerDocument.createElement('p');
    help.className = 'sp-help';
    let helped = true; // la ligne d'aide, sauf dans « Mon compte »
    const say = () => { help.textContent = helpText(left); help.hidden = !helped || !left.length; };
    const fromOf = (it) => (it?.change ? 'tricount' : it?.card.from || 'mail');
    const dataOf = (it) => src[{ mail: 'mails', tricount: 'tri', bank: 'bank' }[fromOf(it)]] || {};
    const base = (it) => FROM[fromOf(it)][1];
    // did : { state, category }, pour la ligne de « Mon compte » ; le dernier argument : ce que dit son bandeau (saidOf)
    const done = (it, text, line, undo, did = null) => { left = left.filter((x) => x.key !== it.key); h.onDone?.(it, line, did, { text, undo }); h.reload?.(); return { said: `${it.name} : ${text}`, undo }; };
    const stale = (e, it) => { // traitée ailleurs : elle s'en va, avec la raison ; changée : la liste est relue
      if (e.data?.done) return done(it, e.message.replace(/^Cette dépense est /, '').replace(/^Elle est /, 'elle est '), 'Déjà traitée');
      if (e.status === 404 || e.status === 409) h.reload?.();
      return null;
    };
    // une carte en échec n'attend plus de réponse : ce que les listes relues en disent, ou null si elles ne disent rien
    let tried = '';
    function went(it) {
      const d = dataOf(it);
      if (d.error || items(src).some((x) => x.key === it.key)) return null; // pas lue, ou seulement hors du filtre
      if (it.change) return `${it.name} : ${it.change.whole ? 'elle n\'attend plus de réponse' : 'vue'}`;
      const { key, income } = it.card;
      const of = fromOf(it);
      const state = of === 'bank' ? d.rows?.find((r) => r.ref === key)?.state : !d.cards ? null : d.ignored?.some((x) => x.key === key) ? 'ignored' : of === 'mail' && src.bank ? 'away' : 'there';
      const text = { there: tried === 'same' ? 'déjà dans Mes Dépenses' : income ? 'notée' : 'ajoutée', ignored: 'ignorée', away: 'elle n\'attend plus de réponse' }[state];
      if (!text) return null;
      return { said: `${it.name} : ${text}`, undo: tried === 'main' && state === 'there' ? takeBack(it, { from: of, key }) : null };
    }
    // « Annuler » d'un ajout ; which : son jeton, ou la carte quand la réponse s'est perdue
    const takeBack = (it, which) => async () => {
      await tell(() => h.post('/api/spending/undo', which));
      h.onDone?.(it, null);
      h.reload?.();
    };
    async function main(it, { el, button }) {
      tried = 'main';
      if (it.change?.whole) {
        try { await tell(() => h.post('/api/tricount/share', { key: it.change.key, rev: it.change.whole.rev })); } catch (e) { h.reload?.(); throw e; }
        return done(it, `ta part est maintenant de ${euro(it.change.whole.share)}${it.change.whole.then ? `. Il reste ${euro(it.change.whole.then)} à ajouter, en haut` : ''}`, 'Corrigée');
      }
      if (it.change) {
        await tell(() => h.post('/api/tricount/seen', { key: it.change.key }));
        return done(it, 'vue', 'Vue');
      }
      const form = el.querySelector('.sp-card');
      const b = button || mainOf(form);
      if (b.hasAttribute('data-sp-mypart')) { // sa part, choisie par ce clic
        Object.assign(form.elements.shared, { checked: true });
        form.elements.myShare.value = b.dataset.spMypart;
        if (!form.elements.sharedWith.value) form.elements.sharedWith.value = b.dataset.with;
        form.dataset.byPart = '1';
      } else if (form.dataset.byPart) { form.elements.shared.checked = false; form.elements.myShare.value = ''; delete form.dataset.byPart; } // l'essai d'avant n'est pas parti
      if (it.card.from === 'bank') await said.settle(form);
      if (!check(form)) return false;
      const f = fields(form);
      b.textContent = 'Envoi…';
      try {
        const r = await h.post(base(it) + 'send', f);
        said.forget(it.card.key);
        const photo = r.photo && r.photo !== 'ok' ? `, sans la photo du reçu (${r.photo})` : '';
        const there = r.already && !r.undo; // avec « Annuler » : c'est ce clic qui l'a ajoutée, sa réponse s'était perdue
        const word = it.card.income ? 'notée' : 'ajoutée';
        return done(it, there ? 'elle était déjà dans Mes Dépenses, rien n\'est parti deux fois' : r.already ? `${word}, une seule fois` : `${word}${photo}`, there ? 'Déjà là' : it.card.income ? 'Notée' : 'Ajoutée', r.undo ? takeBack(it, { undo: r.undo }) : null, { state: 'there', category: f.category, share: r.expense?.myShare ?? null });
      } catch (e) {
        const got = e.data?.received; // une rentrée déjà notée : la question est dans la zone « déjà remboursé »
        const like = got ? null : e.data?.maybe;
        if (got) { Bank.askApart(form, e.data.maybe); b.textContent = 'Réessayer'; } else if (like?.length) showMaybe(form, like);
        else b.textContent = form.querySelector('.sp-like') ? NO : 'Réessayer';
        const gone = !like && stale(e, it);
        if (gone) return gone;
        throw new Error(failure(e, h.say(e)));
      }
    }
    const tell = async (run) => { try { return await run(); } catch (e) { throw Object.assign(new Error(h.say(e)), { status: e.status, data: e.data }); } };
    async function skip(it) {
      try { await tell(() => h.post(base(it) + 'ignore', { key: it.card.key })); } catch (e) { const gone = stale(e, it); if (gone) return gone; throw e; }
      return done(it, 'ignorée', 'Ignorée', async () => {
        await tell(() => h.post(base(it) + 'unignore', { key: it.card.key }));
        h.onDone?.(it, null);
        h.reload?.();
      }, { state: 'ignored' });
    }
    // un transfert entre ses comptes, un achat annulé : les deux moitiés s'ignorent ensemble, et reviennent ensemble
    async function both(it) {
      const other = it.card.bank.mirror;
      const keys = [it.card.key, ...(other.state === 'new' ? [other.ref] : [])];
      const twin = { key: keyOf('bank', other.ref), name: other.name };
      try { await tell(() => h.post(base(it) + 'ignore', { keys })); } catch (e) { const gone = stale(e, it); if (gone) return gone; throw e; }
      if (keys.length > 1) { h.onDone?.(twin, 'Ignorée', { state: 'ignored' }); p.set(left.filter((x) => x.key !== twin.key)); left = left.filter((x) => x.key !== twin.key); }
      return done(it, keys.length > 1 ? 'les deux sont ignorées' : 'ignorée', 'Ignorée', async () => {
        await tell(() => h.post(base(it) + 'unignore', { keys }));
        for (const x of [it, twin]) h.onDone?.(x, null);
        h.reload?.();
      }, { state: 'ignored' });
    }
    // une seule ligne mise de côté, avec sa raison ; elle se reprend
    async function aside(it, why, text) {
      try { await tell(() => h.post(base(it) + 'ignore', { key: it.card.key, why })); } catch (e) { const gone = stale(e, it); if (gone) return gone; throw e; }
      return done(it, text, 'Mise de côté', async () => {
        await tell(() => h.post(base(it) + 'unignore', { key: it.card.key }));
        h.onDone?.(it, null);
        h.reload?.();
      }, { state: 'ignored', why });
    }
    // entre ses comptes : notée dans « Virements internes », que Mes Dépenses ne compte nulle part ; sans cette catégorie, mise de côté
    async function inside(it, ctx) {
      if (!it.card.inside) return aside(it, 'inside', 'un virement entre tes comptes, rien n\'est parti');
      const form = ctx.el.querySelector('.sp-card');
      await said.settle(form);
      const { category } = form.elements;
      const was = category.value;
      const ask = form.dataset.hintAsk;
      const back = () => { category.value = was; if (!ask) delete form.dataset.hintAsk; };
      category.value = it.card.inside;
      form.dataset.hintAsk = '1'; // ni un remboursement, ni pour un groupe
      form.received = null;
      return main(it, ctx).then((r) => { if (!r) back(); return r; }, (e) => { back(); throw e; });
    }
    // son argent rendu : noté dans « Remboursements reçus », hors du budget ; sans cette catégorie, mis de côté
    async function refund(it, ctx) {
      const { to } = it.card.hint.refund;
      if (!to) return aside(it, 'refund', 'un remboursement déjà compté, pas noté');
      const { category } = ctx.el.querySelector('.sp-card').elements;
      const form = category.form;
      const was = category.value;
      const ask = form.dataset.hintAsk;
      const back = () => { category.value = was; if (ask) form.dataset.hintAsk = ask; };
      await said.settle(form);
      category.value = to;
      delete form.dataset.hintAsk; // « oui » : ce que l'indice demandait est vrai
      return main(it, { ...ctx, button: form.querySelector('[data-main]') }).then((r) => { if (!r) back(); return r; }, (e) => { back(); throw e; });
    }
    const settled = (it) => aside(it, 'settled', it.card.hint?.out?.advice === 'counted' ? 'déjà compté dans tes parts, rien n\'est parti' : 'pas ajouté, rien n\'est parti');
    const whole = async (it) => { await tell(() => h.post('/api/tricount/share', { key: it.change.key, keep: true })); return done(it, 'laissée au prix entier', 'Laissée'); };
    // le lien d'une carte de Tricount se défait : sa carte revient, rien ne bouge dans Mes Dépenses
    const leftText = (r) => (r?.left ? `. Dans Mes Dépenses, ta part de « ${r.left.desc} » est restée à ${euro(r.left.share)} : remets-la dans l'onglet « Dépenses »` : '');
    const unsame = async (it) => { const r = await tell(() => h.post('/api/tricount/unsame', { key: it.change.key })); h.onDone?.({ key: keyOf('tricount', it.change.key) }, null); p.free(keyOf('tricount', it.change.key)); return done(it, `ce n'est plus la même que « ${it.change.line} »${leftText(r)}`, 'Lien défait'); };
    async function same(it, { button }) {
      tried = 'same';
      let r;
      try { r = await tell(() => h.post(base(it) + 'same', { key: it.card.key, remoteId: button.dataset.spSame })); } catch (e) { const gone = stale(e, it); if (gone) return gone; throw e; }
      const like = it.card.maybe.find((x) => String(x.id) === button.dataset.spSame);
      return done(it, r?.whole ? 'déjà là, mais au prix entier. Une carte propose de corriger ta part' : 'déjà dans Mes Dépenses, rien n\'est parti', 'Déjà là', fromOf(it) === 'bank' ? null : async () => { // relié dans Mes Dépenses, qui ne sait pas défaire
        await tell(() => h.post(base(it) + 'unsame', { key: it.card.key }));
        h.onDone?.(it, null);
        h.reload?.();
      }, { state: 'there', category: like?.category });
    }
    const said = Bank.sayer(box, h, (form) => refresh(form, dataOf(now)));
    const p = root.CortexPile.mount(box, {
      key: (it) => it.key, card: (it) => (it.change ? changeHtml(it.change) : cardHtml(it.card, dataOf(it))),
      main, skip, went, acts: { same, unsame, both, inside, refund, settled, whole }, empty: h.empty, onShow: (it) => { now = it; say(); const form = box.querySelector('.sp-card'); if (it?.card && form) { openStart(form, it.card); said.restore(form, it.card); } h.onShow?.(it); },
    });
    box.prepend(help);
    function openStart(form, card) { if (!card.noForm && (card.amount == null || card.unsure)) openField(form, 'amount', true, false); }
    async function read(form, b) {
      const it = now;
      b.disabled = true;
      b.textContent = 'Lecture du PDF…';
      const say = form.querySelector('[data-pile-say]');
      say.setAttribute('role', 'alert');
      say.replaceChildren();
      try {
        const r = await h.post('/api/spending/read', { key: it.card.key });
        if (r.amount == null) { say.innerHTML = sayBox('Pas de montant trouvé dans le PDF : tape-le.'); form.elements.amount.focus(); } else {
          form.elements.amount.value = r.amount;
          form.elements.amount.dispatchEvent(new Event('input', { bubbles: true }));
          b.closest('.c-say').remove();
          form.querySelector('[data-main]').focus();
        }
      } catch (e) { say.innerHTML = sayBox(esc(h.say(e)), ' bad'); b.disabled = false; }
      b.textContent = 'Lire le montant dans la facture PDF';
    }
    wire(box, () => dataOf(now), { read });
    Bank.wire(box, h, sayMain);
    return {
      ...p,
      /** rows : les lignes de « Mon compte », qui donnent l'ordre ; only(item) : le filtre à l'écran ; help : la ligne d'aide */
      set(next, { rows = null, only = null, help: on = true } = {}) {
        src = next;
        const every = items(src);
        const all = (rows ? byAccount(every, rows) : every).filter(only || (() => true));
        helped = on;
        left = all;
        p.set(all);
        say();
        const form = box.querySelector('form.sp-card');
        if (form && now?.card) refresh(form, dataOf(now)); // le budget du mois a pu bouger
        return all;
      },
    };
  }

  const api = { cardHtml, changeHtml, fields, showMaybe, items, pile, byLine, GROUPS, FROM, keyOf, failure, budgetLine, meterHtml, helpText, saidOf, esc, euro, NOTE_ROOM };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexSpending = api;
})(typeof window !== 'undefined' ? window : globalThis);
