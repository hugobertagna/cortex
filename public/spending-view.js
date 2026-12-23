// Les dépenses trouvées dans les mails, dans Tricount et à la banque (lib/spending.js, lib/tricount-cards.js, lib/bank-box.js ;
// ce qu'une carte de la banque a de plus : public/bank-card-view.js) : une carte à la fois,
// sur l'écran Dépenses du PC (public/app/spending.js) et la page « À valider » du téléphone (public/m/spend.js) ;
// partagées avec les tests par require. Tout ce qui vient d'un mail ou de
// Mes Dépenses est échappé ; chaque carte est un <form> que `fields` relit. Un clic = un envoi : ni Entrée dans un champ, ni « tout envoyer » (une liste cochée : public/spend-batch.js).
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const { icon } = node ? require('./icons') : root.CortexIcons;
  const Bank = node ? require('./bank-card-view') : root.CortexBankCards;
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
    return b ? `<span class="sp-budget${b.over ? ' over' : ''}">${esc(b.cat.icon)} ${esc(f.category)} : ${esc(euro(b.after))} sur ${esc(euro(b.cat.budget))} en ${esc(b.month)}${b.over ? ', budget dépassé' : ''}</span>` : '';
  }
  // la même chose en barre : gris, ce qui est déjà dépensé ; en couleur, cette dépense
  function meterHtml(data, f) {
    const b = budgetOf(data, f);
    if (!b || !(b.add > 0)) return ''; // sans montant, rien à montrer
    const top = Math.max(b.cat.budget, b.after) || 1;
    const w = (v) => Math.round(Math.max(0, Math.min(1, v / top)) * 1000) / 10;
    return `<div class="c-meter${b.over ? ' over' : ''}" aria-hidden="true"><i style="width:${w(b.before)}%"></i><i class="c-add" style="width:${w(b.add)}%"></i></div>
      <p class="sp-budget${b.over ? ' over' : ''}">${esc(f.category)} en ${esc(b.month)} : <b>${esc(euro(b.after))}</b> sur ${esc(euro(b.cat.budget))}${b.over ? ', budget dépassé' : ''}</p>`;
  }

  function options(list, selected, { none = null } = {}) {
    return (none ? `<option value="">${esc(none)}</option>` : '')
      + list.map((o) => `<option value="${esc(o.value)}"${o.value === selected ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  }

  // les dépenses de Mes Dépenses qui ressemblent à cette carte, et pourquoi (`why`, lib/spending.js)
  const likeLine = (x) => `« ${esc(x.desc)} » · ${esc(euro(x.amount))}${x.myShare != null ? ` (ta part ${esc(euro(x.myShare))})` : ''} · ${esc(dayFr(x.date))} · ${esc(x.category)}`;
  const maybeRow = (x) => `<div class="sp-mrow"><span>${likeLine(x)}${x.why?.length ? ` — ${esc(x.why.join(', '))}` : ''}</span><button type="button" class="c-b" data-pile-act="same" data-sp-same="${esc(x.id)}">C'est la même</button></div>`;
  const maybeBox = (list) => `<div class="sp-maybe sp-like" role="note"><b>Déjà dans Mes Dépenses ?</b>${list.map(maybeRow).join('')}</div>`;

  // ce que dit une puce ; `miss` : rien encore
  function chip(name, form) {
    const v = (n) => form[n] ?? '';
    if (name === 'category') return { icon: 'folder', text: v('category') || 'Catégorie ?', miss: !v('category') };
    if (name === 'date') return { icon: 'cal', text: v('date') ? dayFr(v('date')) : 'Date ?', miss: !v('date') };
    return { icon: 'user', text: !form.shared ? 'Partagée ?' : v('myShare') === '' ? 'Partagée' : `Partagée, ta part ${euro(form.myShare)}`, miss: !form.shared };
  }
  const chipHtml = (c) => `${icon(c.icon)}<span>${esc(c.text)}</span>`;
  const chipBtn = (name, f) => { const c = chip(name, f); return `<button type="button" class="c-fact${c.miss ? ' miss' : ''}" data-sp-open="${name}" aria-expanded="false">${chipHtml(c)}</button>`; };
  const sayBox = (html, cls = '') => `<div class="c-say${cls}" role="note">${icon('warn')}<div class="c-grow">${html}</div></div>`;

  const anyway = (from) => (from === 'bank' ? 'C\'est une autre, l\'ajouter' : 'Ajouter quand même');
  // une carte (public/pile.js la montre) ; data : la réponse de GET /api/spending (catégories, événements, budgets).
  // Tous les champs y sont, cachés : une puce ouvre le sien, « Tout modifier » les ouvre tous. Entrée n'envoie rien.
  function cardHtml(card, data, opts = {}) {
    const { bank } = card; // montant et date viennent de la banque : montrés, jamais corrigés ici
    const cats = (data.categories || []).filter((c) => !card.allowed || card.allowed.includes(c.name)).map((c) => ({ value: c.name, label: `${c.icon ? c.icon + ' ' : ''}${c.name}` }));
    const evs = (data.events || []).map((e) => ({ value: e.id, label: `${e.icon ? e.icon + ' ' : ''}${e.name}` }));
    const facts = [
      card.subject ? esc(card.subject) : '',
      card.order ? `Commande ${esc(card.order)}` : '',
      card.paid ? `Payé par ${esc(card.paid)}` : '',
      card.mails.length > 1 ? `${card.mails.length} mails réunis` : '',
    ].filter(Boolean).join('<span class="sp-sep">, </span>');
    // sur le téléphone, le montant à côté du nom : les questions restent au-dessus des boutons
    const sum = `<span class="c-amount">${card.income ? '+' : ''}${esc(euro(card.amount))}</span>`;
    const head = `<div class="sp-head"><div class="c-grow"><b class="sp-name">${esc(card.merchant)}</b><div class="sp-from">${bank ? (card.income ? 'Rentrée d\'argent' : 'Sur ton compte') : facts}</div></div>${bank && opts.phone ? sum : ''}${card.mails.length && !bank ? `<button type="button" class="c-b text" data-note="${esc(card.mails[0])}">Voir le mail</button>` : ''}</div>`;
    const open = `<form class="sp-card" data-sp="${esc(card.key)}"${card.from ? ` data-sp-from="${esc(card.from)}"` : ''}${card.owed ? ' data-sp-owed="1"' : ''} autocomplete="off">${head}`;
    if (card.noForm) { // rien à ajouter : dit, et retiré au clic
      return `${open}${sayBox(esc(card.alert))}<div class="sp-acts"><span class="c-grow"></span><button type="button" class="c-b main" data-skip>Ignorer</button></div></form>`;
    }
    const like = card.maybe || [];
    const maybe = like.length ? (bank ? Bank.duoHtml(card, like) : maybeBox(like))
      : card.taken ? `<div class="sp-maybe" role="note" data-sp-taken="${esc(card.taken.id)}">Ressemble à ${likeLine(card.taken)}, déjà rapprochée d'un autre achat.</div>` : '';
    const last = card.apart === 'refund'; // un remboursement : « Ignorer » d'abord
    const room = card.owed ? NOTE_ROOM - NO_DEBIT.length - 3 : NOTE_ROOM;
    const f = { category: cats.some((c) => c.value === card.category) ? card.category : '', date: card.date, shared: !card.owed && Boolean(card.shared), myShare: card.myShare ?? '' };
    const amountOpen = card.amount == null || Boolean(card.unsure);
    return `${open}
      ${bank ? `${opts.phone ? '' : `<div class="sp-sum">${sum}</div>`}<input type="hidden" name="amount" value="${esc(card.amount)}"><input type="hidden" name="date" value="${esc(card.date)}">` : `<div class="sp-sum"${card.amount == null ? ' hidden' : ''}><button type="button" class="c-amount" data-sp-open="amount" aria-expanded="${amountOpen}" title="Corriger le montant">${esc(euro(card.amount))}</button>${card.owed ? '<span class="sp-part">ta part</span>' : ''}</div>`}
      ${maybe}
      ${bank ? Bank.factsHtml(card) : ''}
      ${card.alert ? sayBox(esc(card.alert)) : ''}
      ${card.unsure ? sayBox('<b>Montant à vérifier.</b> Le mail ne dit pas clairement le total.') : ''}
      ${card.needsRead ? sayBox(`<b>Le montant est dans la facture PDF.</b>${data.canRead ? ' <button type="button" class="c-b" data-sp-read>Lire le montant dans la facture PDF</button>' : ' Tape-le ici.'}`) : ''}
      <div class="c-facts">${chipBtn('category', f)}${bank ? '' : chipBtn('date', f)}${card.owed || card.income ? '' : chipBtn('shared', f)}<button type="button" class="c-fact miss" data-sp-all aria-expanded="false">${icon('pen')}<span>${opts.phone ? 'Modifier' : 'Tout modifier'}</span></button></div>
      <div class="sp-grid" hidden>
        ${bank ? '' : `<label class="sp-wide" data-f="amount" hidden>${card.owed ? 'Ta part (€)' : 'Montant (€)'}<input class="c-in" name="amount" type="number" step="0.01" min="0.01" inputmode="decimal" required value="${card.amount == null ? '' : esc(card.amount)}" placeholder="0,00"></label>`}
        <label class="sp-wide" data-f="desc" hidden>Nom de la dépense<input class="c-in" name="desc" maxlength="60" required value="${esc(card.desc)}"></label>
        <label${bank ? ' class="sp-wide"' : ''} data-f="category" hidden>Catégorie<select class="c-in" name="category" required>${f.category ? '' : '<option value="">Choisir…</option>'}${options(cats, f.category)}</select></label>
        ${bank ? '' : `<label data-f="date" hidden>Date<input class="c-in" name="date" type="date" required value="${esc(card.date)}"></label>`}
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
      ${card.image && data.canPhoto ? `<label class="sp-check"><input class="c-ck" type="checkbox" name="photo" checked> Joindre la photo du reçu (${esc(card.image.name)})</label>` : ''}
      <div class="sp-bud">${card.income ? '' : meterHtml(data, { category: f.category, date: card.date, amount: card.amount, mine: f.shared ? card.myShare : null })}</div>
      <div data-pile-say></div>
      <div class="sp-acts">
        <button type="button" class="c-b ${last ? 'main' : 'text'}" data-skip>Ignorer</button><span class="c-grow"></span>
        <button type="button" class="c-b${last ? '' : ' main'}" data-main${card.amount == null ? ' disabled' : ''}>${like.length ? anyway(card.from) : 'Ajouter à Mes Dépenses'}</button>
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
      anyway: [...form.querySelectorAll('[data-sp-same], [data-sp-taken]')].map((b) => b.dataset.spSame ?? b.dataset.spTaken), // « quand même » : les dépenses montrées, rien d'autre
    };
  }

  // l'envoi a trouvé des dépenses que la carte ne montrait pas : ajoutées à la carte, ce qui est tapé reste. Le focus va
  // à l'avis, jamais à un bouton : Entrée tapée deux fois ne répond pas à sa place.
  function showMaybe(form, list) {
    let box = form.querySelector('.sp-like');
    if (box) box.insertAdjacentHTML('beforeend', list.map(maybeRow).join(''));
    else form.querySelector('.c-facts, .sp-grid').insertAdjacentHTML('beforebegin', maybeBox(list));
    box = form.querySelector('.sp-like');
    const b = form.querySelector('[data-main], [type=submit]');
    b.textContent = anyway(form.dataset.spFrom);
    b.disabled = false;
    box.tabIndex = -1;
    box.focus();
  }

  // ---------- les champs d'une carte ----------
  const shownFields = (form) => [...form.querySelectorAll('[data-f]')].filter((x) => !x.hidden).map((x) => x.dataset.f);
  function openField(form, name, on = true, focus = true) {
    const x = form.querySelector(`[data-f="${name}"]`);
    if (!x) return;
    x.hidden = !on;
    form.querySelector('.sp-grid').hidden = !shownFields(form).length;
    form.querySelector(`[data-sp-open="${name}"]`)?.setAttribute('aria-expanded', String(on));
    if (on && focus) { const i = name === 'shared' ? form.elements.myShare : x.querySelector('input, select, textarea'); i.focus(); i.select?.(); }
  }
  // un champ manque ou n'est pas bon : lui seul s'ouvre, et le dit
  function check(form) {
    const bad = [...form.elements].find((x) => x.willValidate && !x.checkValidity());
    if (!bad) return true;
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
    if (!fixed) { sum.hidden = !(amount > 0); sum.querySelector('.c-amount').textContent = euro(f.amount); }
    for (const name of ['category', 'date', 'shared']) {
      const b = form.querySelector(`[data-sp-open="${name}"]`);
      if (!b) continue;
      const c = chip(name, f);
      b.classList.toggle('miss', c.miss);
      b.innerHTML = chipHtml(c);
    }
    form.querySelector('.sp-bud').innerHTML = fixed && !form.elements.shared ? '' : meterHtml(data, { category: f.category, date: f.date, amount: f.amount, mine: f.shared && f.myShare !== '' ? f.myShare : null });
    if (!form.closest('[aria-busy]')) form.querySelector('[data-main]').disabled = !(amount > 0);
  }
  // ce qui bouge dans une carte sans rien envoyer ; read(form) : « Lire le montant dans la facture PDF »
  function wire(box, data, { read = null, phone = false } = {}) {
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
        if (e.target.name === 'shared') share(form, e.target.checked);
        refresh(form, data());
      });
    }
    box.addEventListener('click', (e) => {
      const form = formOf(e);
      const b = form && e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.spOpen) {
        const name = b.dataset.spOpen;
        const on = b.getAttribute('aria-expanded') !== 'true';
        if (name === 'shared') { if (on && !form.elements.shared.checked) share(form, true); else if (!on && form.elements.myShare.value === '') share(form, false); }
        openField(form, name, on);
        refresh(form, data());
      } else if (b.hasAttribute('data-sp-all')) {
        const on = b.getAttribute('aria-expanded') !== 'true';
        for (const x of form.querySelectorAll('[data-f]')) openField(form, x.dataset.f, on || (x.dataset.f === 'amount' && !(Number(form.elements.amount.value) > 0)), false);
        b.setAttribute('aria-expanded', String(on));
        b.querySelector('span').textContent = on ? 'Refermer' : phone ? 'Modifier' : 'Tout modifier';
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
    const say = (s) => `${euro0(s.amount, s.currency)}${s.share !== s.amount ? ` (ta part ${euro0(s.share, s.currency)})` : ''} le ${dayFr(s.date)}`;
    const text = !c.now ? `<b>Supprimée de Tricount.</b> Elle est toujours dans Mes Dépenses (${esc(say(c.was))}).`
      : `<b>Modifiée dans Tricount</b> : ${esc(say(c.was))} → ${esc(say(c.now))}${c.was.mine !== c.now.mine ? ', payeur changé' : ''}${c.was.kind !== c.now.kind ? ', type changé' : ''}. Mes Dépenses n'a pas bougé.`;
    return `<div class="sp-card sp-change"><div class="sp-head"><div class="c-grow"><b class="sp-name">${esc(c.desc)}</b><div class="sp-from">Tricount « ${esc(c.title)} »</div></div></div>${sayBox(text)}
      <p class="sp-when">Corrige-la dans Mes Dépenses si tu veux, puis dis que tu l'as vue.</p><div data-pile-say></div><div class="sp-acts"><span class="c-grow"></span><button type="button" class="c-b main" data-main data-sp-seen="${esc(c.key)}">Vu</button></div></div>`;
  }
  const euro0 = (v, currency) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency });

  // ---------- la liste et la pile, les mêmes sur le PC et le téléphone ----------
  const GROUPS = { ready: 'À envoyer', likely: 'Peut-être déjà envoyées', income: 'Rentrées d\'argent', late: 'Achats sans débit', apart: 'Remboursements et montants à vérifier', change: 'Changées dans Tricount' };
  const ORDER = Object.keys(GROUPS);
  const byLine = (a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group) || b.date.localeCompare(a.date) || a.key.localeCompare(b.key);
  // d'où vient une carte : la lettre de sa clé à l'écran, et ses routes
  const FROM = { mail: ['m:', '/api/spending/'], tricount: ['t:', '/api/tricount/'], bank: ['b:', '/api/bank-cards/'] };
  const keyOf = (from, key) => FROM[from || 'mail'][0] + key;
  // mails, tri, bank : les réponses de GET /api/spending, /api/tricount et /api/bank-cards → [{ key, group, name, date, amount, card | change }]
  function items({ mails = null, tri = null, bank = null } = {}) {
    const out = [];
    for (const [group, list] of [['ready', mails?.cards], ['likely', mails?.likely], ['ready', tri?.cards], ['likely', tri?.likely], ['apart', tri?.apart], ['ready', bank?.cards], ['likely', bank?.likely], ['income', bank?.income]]) {
      for (const card of list || []) out.push({ key: keyOf(card.from, card.key), group: card.late && group === 'ready' ? 'late' : group, name: card.merchant, date: card.date, amount: card.amount, card });
    }
    for (const c of tri?.changes || []) out.push({ key: 'c:' + c.key, group: 'change', name: c.desc, date: (c.now || c.was).date, amount: null, change: c });
    return out.sort(byLine);
  }
  // pourquoi une dépense n'est pas partie, sans jamais dire « pas envoyée » d'un envoi dont on ne sait rien
  function failure(e, message) {
    const d = e.data || {};
    if (d.unsure) return message;
    if (!e.status) return 'Cortex n\'a pas répondu : la dépense est peut-être partie. Réessaie dans une minute, il regardera d\'abord si elle y est.';
    if (e.status < 500) return message;
    return `Pas envoyée. ${message.replace(/\s*: réessaie.*$/i, '').replace(/[.\s]*$/, '.')} Rien n'est perdu, réessaie dans une minute.`;
  }
  // h : { post(chemin, corps), get(chemin), say(erreur) → français, phone, hint, empty, onShow(item), onDone(item, dit | null), reload() }
  function pile(box, h) {
    let src = {};
    let now = null; // la carte à l'écran
    const fromOf = (it) => (it?.change ? 'tricount' : it?.card.from || 'mail');
    const dataOf = (it) => src[{ mail: 'mails', tricount: 'tri', bank: 'bank' }[fromOf(it)]] || {};
    const base = (it) => FROM[fromOf(it)][1];
    const done = (it, text, line, undo) => { h.onDone?.(it, line); h.reload?.(); return { said: `${it.name} : ${text}`, undo }; };
    const stale = (e, it) => { // traitée ailleurs : elle s'en va, avec la raison ; changée : la liste est relue
      if (e.data?.done) return done(it, e.message.replace(/^Cette dépense est /, '').replace(/^Elle est /, 'elle est '), 'Déjà traitée');
      if (e.status === 404 || e.status === 409) h.reload?.();
      return null;
    };
    async function main(it, { el, button }) {
      if (it.change) {
        await tell(() => h.post('/api/tricount/seen', { key: it.change.key }));
        return done(it, 'vue', 'Vue');
      }
      const form = el.querySelector('.sp-card');
      if (!check(form)) return false;
      const f = fields(form);
      const b = button || form.querySelector('[data-main]');
      b.textContent = 'Envoi…';
      try {
        const r = await h.post(base(it) + 'send', f);
        const photo = r.photo && r.photo !== 'ok' ? `, sans la photo du reçu (${r.photo})` : '';
        return done(it, r.already ? 'elle était déjà dans Mes Dépenses, rien n\'est parti deux fois' : `ajoutée${photo}`, r.already ? 'Déjà là' : 'Ajoutée');
      } catch (e) {
        const like = e.data?.maybe;
        if (like?.length) showMaybe(form, like);
        else b.textContent = form.querySelector('.sp-like') ? anyway(form.dataset.spFrom) : 'Réessayer';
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
      });
    }
    async function same(it, { button }) {
      try { await tell(() => h.post(base(it) + 'same', { key: it.card.key, remoteId: button.dataset.spSame })); } catch (e) { const gone = stale(e, it); if (gone) return gone; throw e; }
      return done(it, 'déjà dans Mes Dépenses, rien n\'est parti', 'Déjà là');
    }
    const p = root.CortexPile.mount(box, {
      key: (it) => it.key, card: (it) => (it.change ? changeHtml(it.change) : cardHtml(it.card, dataOf(it), { phone: h.phone })),
      main, skip, acts: { same }, hint: h.hint, empty: h.empty, onShow: (it) => { now = it; const form = box.querySelector('.sp-card'); if (it?.card && form) openStart(form, it.card); h.onShow?.(it); },
    });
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
    wire(box, () => dataOf(now), { read, phone: h.phone });
    Bank.wire(box, h);
    return {
      ...p,
      set(next) {
        src = next;
        const all = items(src);
        p.set(all);
        const form = box.querySelector('form.sp-card');
        if (form && now?.card) refresh(form, dataOf(now)); // le budget du mois a pu bouger
        return all;
      },
    };
  }

  const api = { cardHtml, changeHtml, fields, showMaybe, items, pile, byLine, GROUPS, FROM, keyOf, failure, budgetLine, meterHtml, esc, euro, NOTE_ROOM };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexSpending = api;
})(typeof window !== 'undefined' ? window : globalThis);
