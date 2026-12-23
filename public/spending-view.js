// Les cartes « Dépenses trouvées dans tes mails » (lib/spending.js), pour l'accueil du PC (public/dashboard.js) et la
// vue Aujourd'hui du téléphone (public/m/spend.js), partagées avec les tests par require. Tout ce qui vient d'un mail ou de
// Mes Dépenses est échappé ; chaque carte est un <form> que `fields` relit : rien ne part sans le clic « Ajouter ».
(function (root) {
  'use strict';
  const NOTE_ROOM = 280 - 24; // la place de la note : « · réf. cortex xxxxxxxx » est ajouté à l'envoi
  const NO_DEBIT = 'sans débit bancaire'; // ajouté aussi, par le serveur, à une dépense payée par un ami (lib/spending.js)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? '—' : Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }));
  const dayFr = (d) => { const [y, m, j] = String(d || '').split('-'); return y ? `${j}/${m}/${y}` : ''; };
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

  // le budget du mois de la carte, après cette dépense : « Alimentation : 184 € sur 200 € en décembre »
  function budgetLine(data, { category, date, amount, mine }) {
    const cat = (data.categories || []).find((c) => c.name === category);
    if (!cat || cat.budget == null) return '';
    const mo = String(date || '').slice(0, 7);
    const before = (data.spent?.[mo] || {})[category] || 0;
    const add = Number(mine ?? amount) || 0;
    const after = Math.round((before + add) * 100) / 100;
    const over = after > cat.budget;
    const month = MONTHS[Number(mo.slice(5, 7)) - 1] || '';
    return `<span class="sp-budget${over ? ' over' : ''}">${esc(cat.icon)} ${esc(category)} : ${esc(euro(after))} sur ${esc(euro(cat.budget))} en ${esc(month)}${over ? ' — budget dépassé' : ''}</span>`;
  }

  function options(list, selected, { none = null } = {}) {
    return (none ? `<option value="">${esc(none)}</option>` : '')
      + list.map((o) => `<option value="${esc(o.value)}"${o.value === selected ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  }

  // les dépenses de Mes Dépenses qui ressemblent à cette carte, et pourquoi (`why`, lib/spending.js)
  const likeLine = (x) => `« ${esc(x.desc)} » · ${esc(euro(x.amount))}${x.myShare != null ? ` (ta part ${esc(euro(x.myShare))})` : ''} · ${esc(dayFr(x.date))} · ${esc(x.category)}`;
  const maybeRow = (x) => `<div class="sp-mrow"><span>${likeLine(x)}${x.why?.length ? ` — ${esc(x.why.join(', '))}` : ''}</span><button type="button" class="link-btn small" data-sp-same="${esc(x.id)}">C'est la même</button></div>`;
  const maybeBox = (list) => `<div class="sp-maybe sp-like" role="note"><b>Déjà dans Mes Dépenses ?</b>${list.map(maybeRow).join('')}</div>`;

  // une carte ; data : la réponse de GET /api/spending (catégories, événements, budgets) ; opts.phone : sans lien de mail
  function cardHtml(card, data, opts = {}) {
    const k = esc(card.key);
    const cats = (data.categories || []).map((c) => ({ value: c.name, label: `${c.icon ? c.icon + ' ' : ''}${c.name}` }));
    const evs = (data.events || []).map((e) => ({ value: e.id, label: `${e.icon ? e.icon + ' ' : ''}${e.name}` }));
    const facts = [
      card.order ? `Commande ${esc(card.order)}` : '',
      card.paid ? `Payé par ${esc(card.paid)}` : '',
      card.mails.length > 1 ? `${card.mails.length} mails réunis` : '',
    ].filter(Boolean).join(' · ');
    const source = opts.phone || !card.mails.length ? `<span class="sp-src">${esc(card.subject)}</span>`
      : `<button type="button" class="sp-src link-btn small" data-note="${esc(card.mails[0])}" title="Ouvrir le mail">${esc(card.subject)}</button>`;
    const like = card.maybe || [];
    const maybe = like.length ? maybeBox(like)
      : card.taken ? `<div class="sp-maybe" role="note" data-sp-taken="${esc(card.taken.id)}">Ressemble à ${likeLine(card.taken)}, déjà rapprochée d'un autre achat.</div>` : '';
    if (card.noForm) { // rien à ajouter : dit, et retiré au clic
      return `<form class="sp-card" data-sp="${k}" data-sp-from="${esc(card.from)}"><div class="sp-head"><b>${esc(card.merchant)}</b><span class="sp-when">${esc(dayFr(card.date))}</span>${source}</div>
        <div class="sp-maybe" role="note">${esc(card.alert)}</div><div class="sp-acts"><button type="button" class="btn-primary" data-sp-ignore>Ignorer</button></div></form>`;
    }
    // un remboursement : « Ignorer » d'abord
    const last = card.apart === 'refund';
    const room = card.owed ? NOTE_ROOM - NO_DEBIT.length - 3 : NOTE_ROOM;
    return `<form class="sp-card" data-sp="${k}"${card.from ? ` data-sp-from="${esc(card.from)}"` : ''}${card.owed ? ' data-sp-owed="1"' : ''} autocomplete="off">
      <div class="sp-head"><b>${esc(card.merchant)}</b><span class="sp-when">${esc(dayFr(card.date))}</span>${source}</div>
      ${facts ? `<div class="sp-facts">${facts}</div>` : ''}
      ${maybe}
      ${card.alert ? `<div class="sp-maybe" role="note">${esc(card.alert)}</div>` : ''}
      ${card.unsure ? '<div class="sp-maybe" role="note">Montant à vérifier : le mail ne dit pas clairement le total.</div>' : ''}
      <div class="sp-grid">
        <label class="sp-wide">Nom de la dépense<input name="desc" maxlength="60" required value="${esc(card.desc)}"></label>
        <label>${card.owed ? 'Ta part (€)' : 'Montant (€)'}<input name="amount" type="number" step="0.01" min="0.01" inputmode="decimal" required value="${card.amount == null ? '' : esc(card.amount)}" placeholder="${card.needsRead ? 'dans le PDF' : '0,00'}"></label>
        <label>Date<input name="date" type="date" required value="${esc(card.date)}"></label>
        <label>Catégorie<select name="category" required>${options(cats, card.category)}</select></label>
        <label>Événement<select name="eventId">${options(evs, '', { none: 'Aucun' })}</select></label>
        ${card.owed ? '' : `<label class="sp-wide sp-check"><input type="checkbox" name="shared"${card.shared ? ' checked' : ''}> Dépense partagée</label>
        <div class="sp-share sp-wide"${card.shared ? '' : ' hidden'}>
          <span class="sp-when">Montant : le total débité de ton compte (ta banque le retrouvera) ; ta part se met ici.</span>
          <span class="sp-split">${[2, 3, 4, 5].map((n) => `<button type="button" class="link-btn small" data-sp-split="${n}">÷${n}</button>`).join('')}</span>
          <label>Ma part (€)<input name="myShare" type="number" step="0.01" min="0" inputmode="decimal" value="${card.myShare == null ? '' : esc(card.myShare)}"></label>
          <label>Avec qui<input name="sharedWith" maxlength="60" value="${esc(card.sharedWith || '')}" placeholder="Ex : copine, tricount"></label>
        </div>`}
        <label class="sp-wide">Note${card.owed ? ` (« ${NO_DEBIT} » est ajouté)` : ''}<textarea name="note" rows="2" maxlength="${room}">${esc(String(card.note || '').slice(0, room))}</textarea></label>
        ${card.image && data.canPhoto ? `<label class="sp-wide sp-check"><input type="checkbox" name="photo" checked> Joindre la photo du reçu (${esc(card.image.name)})</label>` : ''}
      </div>
      <div class="sp-bud">${budgetLine(data, { category: card.category, date: card.date, amount: card.amount, mine: card.shared ? card.myShare : null })}</div>
      <div class="sp-acts">
        ${card.needsRead && data.canRead ? '<button type="button" class="link-btn small" data-sp-read>Lire le montant dans la facture PDF</button>' : ''}
        <button type="button" class="${last ? 'btn-primary' : 'link-btn small'}" data-sp-ignore>Ignorer</button>
        <button type="submit" class="${last ? 'link-btn small' : 'btn-primary'}">${like.length ? 'Ajouter quand même' : 'Ajouter à Mes Dépenses'}</button>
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

  // l'envoi a trouvé des dépenses que la carte ne montrait pas : ajoutées à la carte, ce qui est tapé reste
  function showMaybe(form, list) {
    const box = form.querySelector('.sp-like');
    if (box) box.insertAdjacentHTML('beforeend', list.map(maybeRow).join(''));
    else form.querySelector('.sp-grid').insertAdjacentHTML('beforebegin', maybeBox(list));
    const b = form.querySelector('[type=submit]');
    b.textContent = 'Ajouter quand même';
    b.disabled = false;
    form.querySelector(`[data-sp-same="${CSS.escape(String(list[0].id))}"]`).focus();
  }

  // ce qui bouge dans une carte sans aller au serveur : la part partagée, la ligne du budget
  function wire(box, data) {
    box.addEventListener('change', (e) => {
      const form = e.target.closest('.sp-card');
      if (!form) return;
      if (e.target.name === 'shared') form.querySelector('.sp-share').hidden = !e.target.checked;
      refreshBudget(form, data());
    });
    box.addEventListener('input', (e) => { const form = e.target.closest('.sp-card'); if (form && /amount|myShare/.test(e.target.name)) refreshBudget(form, data()); });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sp-split]');
      if (!b) return;
      const form = b.closest('.sp-card');
      const amount = Number(form.elements.amount.value);
      if (amount > 0) form.elements.myShare.value = (Math.round((amount / Number(b.dataset.spSplit)) * 100) / 100).toFixed(2);
      refreshBudget(form, data());
    });
  }
  function refreshBudget(form, data) {
    const f = fields(form);
    form.querySelector('.sp-bud').innerHTML = budgetLine(data, { category: f.category, date: f.date, amount: f.amount, mine: f.shared && f.myShare !== '' ? f.myShare : null });
  }

  // une dépense de Tricount modifiée ou supprimée après son envoi (lib/tricount-cards.js) : dite, rien n'est corrigé
  function changeHtml(c) {
    const say = (s) => `${euro0(s.amount, s.currency)}${s.share !== s.amount ? ` (ta part ${euro0(s.share, s.currency)})` : ''} le ${dayFr(s.date)}`;
    const text = !c.now ? `supprimée de Tricount. Elle est toujours dans Mes Dépenses (${say(c.was)}).`
      : `modifiée dans Tricount : ${say(c.was)} → ${say(c.now)}${c.was.mine !== c.now.mine ? ', payeur changé' : ''}${c.was.kind !== c.now.kind ? ', type changé' : ''}. Mes Dépenses n'a pas bougé.`;
    return `<div class="sp-maybe sp-change" role="note"><b>${esc(c.desc)}</b> (${esc(c.title)}) : ${esc(text)} <button type="button" class="link-btn small" data-sp-seen="${esc(c.key)}">Vu</button></div>`;
  }
  const euro0 = (v, currency) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency });

  const api = { cardHtml, changeHtml, fields, showMaybe, wire, budgetLine, esc, euro, NOTE_ROOM };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexSpending = api;
})(typeof window !== 'undefined' ? window : globalThis);
