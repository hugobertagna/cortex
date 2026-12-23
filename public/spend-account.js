// « Mon compte » (écran Argent du PC, public/app/account.js, et du téléphone, public/m/account.js) : toutes les opérations
// de la banque par jour, chacune avec ce qu'elle est (`rows` de lib/bank-box.js) : déjà dans tes dépenses, à ajouter, à
// comparer, rentrée, ignorée, pas vérifiée. Du HTML seulement, aucun appel ; partagé avec les tests par require. Un libellé
// de banque est le texte d'un tiers : tout est échappé. Styles : public/css/account.css.
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const { icon } = node ? require('./icons') : root.CortexIcons;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const DAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
  const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const parts = (d) => String(d).split('-').map(Number);
  const nth = (j) => (j === 1 ? '1er' : j);
  // « Mercredi 23 décembre », puis « Mardi 22 » tant que le mois est le même
  function dayTitle(d, before, now = new Date()) {
    const [y, m, j] = parts(d);
    const same = before && String(before).slice(0, 7) === String(d).slice(0, 7);
    return `${DAYS[new Date(y, m - 1, j, 12).getDay()]} ${nth(j)}${same ? '' : ` ${MONTHS[m - 1]}${y === now.getFullYear() ? '' : ` ${y}`}`}`;
  }
  const dayFr = (d) => { const [y, m, j] = parts(d); return `${nth(j)} ${MONTHS[m - 1]}${y === new Date().getFullYear() ? '' : ` ${y}`}`; };
  const monthName = (mo) => { const [y, m] = parts(mo); return `${MONTHS[m - 1]}${y === new Date().getFullYear() ? '' : ` ${y}`}`; };
  const hourFr = (t) => { const d = new Date(t); return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`; };
  const shiftMonth = (mo, n) => { const [y, m] = parts(mo); const d = new Date(y, m - 1 + n, 1, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const signed = (r) => `${r.income ? '+' : '−'}${euro(r.amount)}`;
  // une catégorie garde sa couleur partout (--tint-0 à --tint-9 de tokens.css)
  const tint = (name) => { let h = 7; for (const c of fold(name)) h = (h * 31 + c.codePointAt(0)) % 9973; return h % 10; };

  // ---------- les filtres ----------
  const TODO = ['new', 'likely', 'unsure'];
  const SHOWS = { all: 'Tout', add: 'À ajouter', compare: 'À comparer', income: 'Rentrées', else: 'Tricount et mails', again: 'Récurrentes' };
  const inShow = {
    all: () => true, add: (r) => !r.income && ['new', 'unsure'].includes(r.state), compare: (r) => r.state === 'likely',
    income: (r) => r.income && ['new', 'unsure'].includes(r.state),
  };
  // un mot du nom, du motif ou de la catégorie ; un nombre : le début du montant (« 12 », « 12,5 »)
  function finder(q) {
    const t = fold(q).trim();
    if (!t) return () => true;
    const n = t.replace(/[\s€+−-]/g, '').replace(',', '.');
    const sum = /^\d+(?:\.\d{0,2})?$/.test(n);
    const words = t.split(/\s+/);
    return (r) => (sum && r.amount.toFixed(2).startsWith(n)) || words.every((w) => fold(`${r.name} ${r.memo} ${r.category}`).includes(w));
  }

  // mise de côté, et pourquoi : la ligne, puis la phrase
  const ASIDE = { inside: ['Virement entre tes comptes', 'Ni revenu ni dépense : elle ne compte pas dans ton budget.'], refund: ['Remboursement déjà compté', 'Ta dépense ne compte que ta part. Le noter aussi compterait cet argent deux fois.'] };
  // ---------- une ligne ----------
  /** Ce que dit la ligne sous le nom : { text, icon } ; card : sa carte, si elle attend une réponse */
  function subOf(r, card) {
    const cat = r.category;
    if (r.state === 'there') return { icon: 'check', text: [cat || 'Déjà dans tes dépenses', r.expense?.myShare != null ? `ta part ${euro(r.expense.myShare)}` : ''].filter(Boolean).join(', ') };
    if (r.state === 'gone') return { text: 'Retirée de tes dépenses' };
    if (r.state === 'ignored') return { text: ASIDE[r.why]?.[0] || 'Ignorée' };
    if (r.state === 'used') return { icon: 'check', text: r.usedFor ? `Comptée dans ta part de « ${r.usedFor} »` : 'Comptée dans ta part d\'une dépense' };
    if (r.state === 'unchecked') return { text: 'Pas vérifié' };
    if (r.state === 'unsure') return { text: 'Envoi pas confirmé' };
    if (r.state === 'likely') return { text: 'Déjà dans tes dépenses ?' };
    if (card?.decide === 'mirror') return { text: 'Même montant rendu le même jour : annulé ?' };
    if (card?.decide === 'inside') return { text: 'Virement entre tes comptes ?' };
    const h = card?.hint;
    const more = h ? `pour « ${h.name} »${r.income ? ' ?' : ''}` : card?.suggest ? `partagé${card.suggest.with ? ` avec ${card.suggest.with}` : ''} ?` : '';
    return { text: [cat + (card?.decide === 'category' ? ' ?' : ''), more].filter(Boolean).join(', ') };
  }
  /** Le bouton d'une ligne : { label, open } ; open : il montre la carte au lieu d'envoyer */
  function actOf(r, card) {
    if (!card || !TODO.includes(r.state)) return null;
    if (r.state === 'likely') return { label: 'Comparer', open: true };
    if (r.state === 'unsure') return { label: 'Réessayer', open: true };
    if (card.decide === 'mirror') return r.income && r.mirror.state === 'new' ? null : { label: 'Regarder', open: true }; // demandé une fois, sur le paiement
    if (card.decide === 'inside') return { label: 'Regarder', open: true };
    return { label: `${r.income ? 'Noter' : 'Ajouter'}${card.decide ? '…' : ''}`, open: Boolean(card.decide), plus: true };
  }
  function rowHtml(r, card, { sending = false } = {}) {
    const sub = subOf(r, card);
    const act = actOf(r, card);
    const what = `${r.name}, ${euro(r.amount)}`;
    return `<div class="ac-row${act ? ' has-act' : ''}${['ignored', 'used', 'gone'].includes(r.state) ? ' off' : ''}"><button type="button" class="ac-ln" data-k="b:${esc(r.ref)}" data-state="${r.state}">`
      + `<span class="ac-dot" style="--t:var(--tint-${tint(r.category || r.name)})" aria-hidden="true">${esc((r.name.replace(/^Virement (?:à|de|d') ?/, '').match(/[\p{L}\d]/u) || ['?'])[0].toUpperCase())}</span>`
      + `<span class="ac-t"><b>${esc(r.name)}</b><small>${sub.icon ? icon(sub.icon) + '<span class="c-sr">Dans tes dépenses : </span>' : ''}<span>${esc(sub.text)}</span></small></span>`
      + `<span class="ac-amt${r.income ? ' in' : ''}">${esc(signed(r))}</span></button>`
      + (act ? `<button type="button" class="c-b ac-add" data-ac-add="b:${esc(r.ref)}"${act.open ? ' data-ac-open' : ''} tabindex="-1" aria-label="${esc(`${act.label.replace('…', '')} : ${what}`)}"${sending ? ' disabled' : ''}>${sending ? '<span class="c-spin"></span>Envoi' : `${act.plus ? icon('plus') : ''}${act.label}`}</button>` : '') + '</div>';
  }

  // ---------- la liste ----------
  const cardsOf = (bank) => new Map([...(bank?.cards || []), ...(bank?.likely || []), ...(bank?.income || [])].map((c) => [c.key, c]));
  /** Les lignes, avec ce qui vient d'être fait ici et que le serveur n'a pas encore redit. done : Map(« b:ref » → { state, category }) */
  const rowsOf = (bank, done = new Map()) => (bank?.rows || []).map((r) => { const d = done.get('b:' + r.ref); return d?.state && TODO.includes(r.state) ? { ...r, ...(d.why ? { why: d.why } : {}), ...(d.category ? { category: d.category } : {}), state: d.state } : r; });
  /** Combien attendent dans chaque filtre */
  function counts(rows) { const n = (k) => rows.filter(inShow[k]).length; return { add: n('add'), compare: n('compare'), income: n('income') }; }
  /** → { html, shown } ; sending : Set des clés en cours d'envoi */
  function listHtml(rows, bank, { show = 'all', q = '', sending = new Set() } = {}) {
    const cards = cardsOf(bank);
    const seen = rows.filter(q ? finder(q) : inShow[show] || inShow.all);
    let html = '';
    let day = null;
    for (const r of seen) {
      if (r.date !== day) { html += `${day ? '</div>' : ''}<div class="ac-day" role="group" aria-label="${esc(dayTitle(r.date, null))}"><h3 class="ac-dt">${esc(dayTitle(r.date, day))}</h3>`; day = r.date; }
      html += rowHtml(r, cards.get(r.ref), { sending: sending.has('b:' + r.ref) });
    }
    return { html: html && html + '</div>', shown: seen.length };
  }
  const NOTHING = { add: 'Plus rien à ajouter.', compare: 'Rien à comparer.', income: 'Aucune rentrée à noter.', all: 'Aucune opération pour l\'instant.' };
  const nothing = (show, q) => (q ? `Aucune opération pour « ${q} ».` : NOTHING[show] || NOTHING.all);

  // ---------- une opération qui n'attend pas de réponse ----------
  /** url : l'adresse de Mes Dépenses ; money : l'onglet « Dépenses » existe ; todo : combien de cartes attendent ; off : l'appli n'est pas branchée ;
   *  phone : le téléphone, où elle ne se branche pas */
  function seenHtml(r, { url = '', money = false, todo = 0, off = false, phone = false } = {}) {
    const see = money ? `<button type="button" class="c-b" data-ac-month="${esc((r.expense?.date || r.date).slice(0, 7))}">Voir dans Dépenses</button>`
      : url ? `<a class="c-b" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('link')}Ouvrir Mes Dépenses</a>` : '';
    const e = r.expense;
    const [mark, title, text, act] = {
      there: ['check', r.income ? 'Notée dans tes dépenses' : 'Dans tes dépenses', [r.category && `Catégorie : ${r.category}.`, e?.myShare != null && `Ta part : ${euro(e.myShare)}${e.sharedWith ? `, avec ${e.sharedWith}` : ''}.`, e && e.date !== r.date && `Datée du ${dayFr(e.date)}.`].filter(Boolean).join(' '), see],
      gone: ['warn', 'Retirée de tes dépenses', 'Elle y était, elle n\'y est plus. Supprimée exprès ? Rien à faire.', '<button type="button" class="c-b main" data-ac-do="again">La proposer de nouveau</button>'],
      ignored: [r.why ? 'check' : 'x', ...(ASIDE[r.why] || ['Ignorée', 'Elle ne compte pas dans tes dépenses.']), '<button type="button" class="c-b main" data-ac-do="unignore">La remettre à ajouter</button>'],
      used: ['check', 'Déjà comptée', `Cet argent réduit ta part${r.usedFor ? ` de « ${r.usedFor} »` : ' d\'une dépense'}. Il ne compte pas aussi comme une rentrée.`, ''],
      unchecked: off ? ['warn', 'Pas vérifié', 'Mes Dépenses n\'est pas branché. Cortex ne sait pas si cette opération y est déjà.', phone ? '' : '<button type="button" class="c-b main" data-sp-do="accounts">Brancher Mes Dépenses</button>'] : ['warn', 'Pas vérifié', 'Cortex n\'a pas pu lire Mes Dépenses. Il ne sait pas si cette opération y est déjà.', '<button type="button" class="c-b main" data-sp-do="retry">Réessayer</button>'],
    }[r.state] || ['clock', 'Un instant…', '', ''];
    return `<div class="c-card ac-seen" data-ac-seen="${esc(r.ref)}"><span class="c-amount">${esc(signed(r))}</span><div><b class="sp-name">${esc(r.name)}</b><div class="sp-day">${esc([r.memo, dayFr(r.date)].filter(Boolean).join(', '))}</div></div>
      <div class="sp-proof${mark === 'check' ? '' : ' no'}">${icon(mark)}<div><b>${esc(title)}</b>${text ? `<small>${esc(text)}</small>` : ''}</div></div><div data-ac-say role="alert"></div>
      ${act || todo ? `<div class="ac-acts">${act}${todo ? `<button type="button" class="c-b text" data-ac-do="back">${todo > 1 ? `Voir les ${todo} qui attendent` : 'Voir celle qui attend'}</button>` : ''}</div>` : ''}</div>`;
  }

  // ---------- le mois ----------
  const NOT_SPENT = /^(revenus|remboursements? re[çc]us?|virements? internes?)$/i;
  /** Dépensé ce mois, d'après `spent` d'une liste ; null si elle n'est pas lue */
  function spentIn(data, month) {
    if (!data?.categories?.length || data.error) return null;
    return Object.entries(data.spent?.[month] || {}).reduce((n, [c, v]) => (NOT_SPENT.test(c) ? n : n + v), 0);
  }
  /** Les paiements de ce mois que le total ne compte pas encore */
  const waitingIn = (rows, month) => rows.filter((r) => inShow.add(r) && r.date.slice(0, 7) === month).length;

  const api = { SHOWS, TODO, tint, dayTitle, dayFr, monthName, shiftMonth, hourFr, signed, finder, subOf, actOf, rowHtml, rowsOf, cardsOf, counts, listHtml, nothing, seenHtml, spentIn, waitingIn };
  if (node) module.exports = api;
  else root.CortexAccount = api;
})(typeof window !== 'undefined' ? window : globalThis);
