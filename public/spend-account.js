// « Mon compte » (écran Argent du PC, public/app/account.js, et du téléphone, public/m/account.js) : toutes les opérations
// de la banque par jour, chacune avec ce qu'elle est (`rows` de lib/bank-box.js) : déjà dans tes dépenses, à ajouter, à
// comparer, rentrée, ignorée, pas vérifiée. Aussi les filtres, « Relire » et la catégorie changée sur la ligne (tools) ; partagé avec les tests par require. Un libellé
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
  const ASIDE = { inside: ['Virement entre tes comptes', 'Ni revenu ni dépense : elle ne compte pas dans ton budget.'], refund: ['Remboursement déjà compté', 'Ta dépense ne compte que ta part. En « Revenus », cet argent compterait deux fois.'], settled: ['Remboursement laissé de côté', 'Tes parts comptent déjà cet argent, ou le compteront : ce virement compterait deux fois.'] };
  // un doublon rangé d'un lot (lib/spend-lots.js) : la carte qui reste répond pour les deux
  const asideOf = (r) => (r.why === 'twice' ? [r.twin ? `Même achat que « ${r.twin} », dans Tricount` : 'Même achat qu\'une autre carte', r.twin ? 'Une seule carte suffit : réponds sur la carte de Tricount. Cortex regardera ensuite cette ligne de nouveau.' : 'Une seule carte suffit pour les deux.'] : ASIDE[r.why]);
  // ---------- une ligne ----------
  // payée en entier pour quelqu'un d'autre, d'après son Tricount ou son groupe : à lire, sans question
  const paidFor = (r) => `Payé pour ${r.others?.to || 'd\'autres'}`;
  /** Ce que dit la ligne sous le nom : { text, icon } ; card : sa carte, si elle attend une réponse */
  function subOf(r, card) {
    const cat = r.category;
    if (r.state === 'there') return { icon: 'check', text: [cat ? `${r.income ? 'Notée' : 'Ajoutée'}, ${cat}` : 'Déjà dans tes dépenses', r.expense?.myShare != null ? `ta part ${euro(r.expense.myShare)}` : ''].filter(Boolean).join(', ') };
    if (r.state === 'gone') return { text: 'Retirée de tes dépenses' };
    if (r.state === 'ignored') return { text: asideOf(r)?.[0] || 'Ignorée' };
    if (r.state === 'others') return { text: paidFor(r) };
    if (r.state === 'used') return { icon: 'check', text: r.usedFor ? `Comptée dans ta part de « ${r.usedFor} »` : 'Comptée dans ta part d\'une dépense' };
    if (r.state === 'unchecked') return { text: 'Pas vérifié' };
    if (r.state === 'unsure') return { text: 'Envoi pas confirmé' };
    if (r.state === 'likely') return { text: 'Déjà dans tes dépenses ?' };
    if (card?.decide === 'mirror') return { text: 'Même montant rendu le même jour : annulé ?' };
    if (card?.decide === 'inside') return { text: 'Virement entre tes comptes ?' };
    const h = card?.hint;
    const more = h?.out ? `tu rembourses ${h.out.name}${h.sure ? '' : ' ?'}` : h?.kind === 'tricount' && !r.income ? `dans « ${h.name} »${h.sure ? '' : ' ?'}` : h && h.kind && h.kind !== 'group' ? `rendu par ${h.refund.name}${h.sure ? '' : ' ?'}` : h ? `pour « ${h.name} »${r.income ? ' ?' : ''}` : card?.suggest ? `partagé${card.suggest.with ? ` avec ${card.suggest.with}` : ''} ?` : '';
    return { text: [cat + (card?.decide === 'category' ? ' ?' : ''), more].filter(Boolean).join(', ') };
  }
  /** Le bouton d'une ligne : { label, open } ; open : il montre la carte au lieu d'envoyer */
  function actOf(r, card) {
    if (!card || !TODO.includes(r.state)) return null;
    if (r.state === 'likely') return { label: 'Comparer', open: true };
    if (r.state === 'unsure') return { label: 'Réessayer', open: true };
    if (card.decide === 'mirror') return r.income && r.mirror.state === 'new' ? null : { label: 'Regarder', open: true }; // demandé une fois, sur le paiement
    if (card.decide === 'inside' || card.hint?.out?.advice === 'counted') return { label: 'Regarder', open: true };
    return { label: `${r.income ? 'Noter' : 'Ajouter'}${card.decide ? '…' : ''}`, open: Boolean(card.decide), plus: true };
  }
  // la catégorie se change sur la ligne quand c'est la seule chose qu'elle dit
  const canPick = (r, card) => Boolean(card) && r.state === 'new' && [null, undefined, 'category'].includes(card.decide) && (card.allowed || []).length > 1;
  function catHtml(r, card, open) {
    const what = `${r.name}, ${euro(r.amount)}`;
    if (!open) return `<button type="button" class="ac-cat" data-ac-cat="b:${esc(r.ref)}" tabindex="-1" aria-label="${esc(`Catégorie : ${r.category}. Changer : ${what}`)}"><span>${esc(subOf(r, card).text)}</span>${icon('down')}</button>`;
    return `<select class="ac-cat" data-ac-pick="b:${esc(r.ref)}" aria-label="${esc(`Catégorie : ${what}`)}">${card.allowed.map((c) => `<option${c === r.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>`;
  }
  function rowHtml(r, card, { sending = false, picking = false } = {}) {
    const sub = subOf(r, card);
    const act = actOf(r, card);
    const what = `${r.name}, ${euro(r.amount)}`;
    const pick = !sending && canPick(r, card);
    return `<div class="ac-row${pick ? ' has-cat' : ''}${act ? ' has-act' : ''}${['ignored', 'used', 'gone'].includes(r.state) ? ' off' : ''}"><button type="button" class="ac-ln" data-k="b:${esc(r.ref)}" data-state="${r.state}">`
      + `<span class="ac-dot" style="--t:var(--tint-${tint(r.category || r.name)})" aria-hidden="true">${esc((r.name.replace(/^Virement (?:à|de|d') ?/, '').match(/[\p{L}\d]/u) || ['?'])[0].toUpperCase())}</span>`
      + `<span class="ac-t"><b>${esc(r.name)}</b><small>${sub.icon ? icon(sub.icon) : ''}<span>${act?.plus ? `${r.income ? 'À noter' : 'À ajouter'}${sub.text ? ', ' : ''}` : ''}${esc(sub.text)}</span></small></span>`
      + `<span class="ac-amt${r.income ? ' in' : ''}">${esc(signed(r))}</span></button>`
      + (act ? `<button type="button" class="c-b ac-add" data-ac-add="b:${esc(r.ref)}"${act.open ? ' data-ac-open' : ''} tabindex="-1" aria-label="${esc(`${act.label.replace('…', '')} : ${what}`)}"${sending ? ' disabled' : ''}>${sending ? '<span class="c-spin"></span>Envoi' : `${act.plus ? icon('plus') : ''}${act.label}`}</button>` : '') + (pick ? catHtml(r, card, picking) : '') + '</div>';
  }

  // ---------- la liste ----------
  const cardsOf = (bank) => new Map([...(bank?.cards || []), ...(bank?.likely || []), ...(bank?.income || [])].map((c) => [c.key, c]));
  /** Les lignes, avec ce qui vient d'être fait ici et que le serveur n'a pas encore redit. done : Map(« b:ref » → { state, category }) */
  const rowsOf = (bank, done = new Map()) => (bank?.rows || []).map((r) => { const d = done.get('b:' + r.ref); return d?.state && TODO.includes(r.state) ? { ...r, ...(d.why ? { why: d.why } : {}), ...(d.category ? { category: d.category } : {}), state: d.state } : r; });
  /** Combien de lignes dans chaque filtre : un filtre vide ne se propose pas. Jamais montré : le seul nombre est celui des questions */
  function counts(rows) { const n = (k) => rows.filter(inShow[k]).length; return { add: n('add'), compare: n('compare'), income: n('income') }; }
  /** → { html, shown } ; sending : Set des clés en cours d'envoi ; stay : Set des clés ajoutées d'ici, qui gardent leur place dans
   *  le filtre (partie, une ligne ferait glisser la suivante sous le doigt) */
  function listHtml(rows, bank, { show = 'all', q = '', cat = '', mon = '', pick = null, sending = new Set(), stay = new Set() } = {}) {
    const cards = cardsOf(bank);
    const seen = rows.filter(q ? finder(q) : (r) => (inShow[show] || inShow.all)(r) || stay.has('b:' + r.ref) || sending.has('b:' + r.ref)).filter((r) => (!cat || r.category === cat) && (!mon || r.date.slice(0, 7) === mon));
    let html = '';
    let day = null;
    for (const r of seen) {
      if (r.date !== day) { html += `${day ? '</div>' : ''}<div class="ac-day" role="group" aria-label="${esc(dayTitle(r.date, null))}"><h3 class="ac-dt">${esc(dayTitle(r.date, day))}</h3>`; day = r.date; }
      html += rowHtml(r, cards.get(r.ref), { sending: sending.has('b:' + r.ref), picking: pick === 'b:' + r.ref });
    }
    return { html: html && html + '</div>', shown: seen.length, total: q || cat || mon ? totalHtml(seen) : '' };
  }
  /** Les opérations en cours (`waiting` de lib/bank-box.js), au-dessus des autres : à lire seulement. Ni bouton ni total : leur
   *  montant peut changer, et ajoutée maintenant, une dépense pourrait revenir avec le débit. f : { show, q, cat, mon, now } */
  function waitingHtml(bank, { show = 'all', q = '', cat = '', mon = '', now = new Date() } = {}) {
    if (cat || mon || (!q && show !== 'all')) return '';
    const list = (bank?.waiting || []).map((w) => ({ ...w, category: '' })).filter(finder(q));
    if (!list.length) return '';
    const ymd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const when = (d) => (!d ? 'Date pas encore connue' : d === ymd ? 'Aujourd\'hui' : dayTitle(d, null, now));
    return `<div class="ac-day ac-soon" role="group" aria-label="En cours"><h3 class="ac-dt">En cours</h3><p>Le montant peut encore changer. Tu pourras l'ajouter à tes dépenses une fois débité.</p>${list.map((w) => `<div class="ac-row"><div class="ac-ln">`
      + `<span class="ac-dot" aria-hidden="true">${icon('clock')}</span><span class="ac-t"><b>${esc(w.name)}</b><small><span>${esc([w.memo, when(w.date)].filter(Boolean).join(', '))}</span></small></span>`
      + `<span class="ac-amt${w.income ? ' in' : ''}">${esc(signed(w))}</span></div></div>`).join('')}</div>`;
  }
  /** → (événement, clé) : vrai pour un second appui au même endroit, tombé sur une autre ligne parce que la liste a bougé */
  function twice() {
    let last = null;
    return (e, key) => {
      const bad = Boolean(last && e.detail && last.key !== key && e.timeStamp - last.t < 700 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 40);
      if (!bad) last = { key, t: e.timeStamp, x: e.clientX, y: e.clientY };
      return bad;
    };
  }
  /** Ce que font ensemble les lignes cherchées ou filtrées */
  function totalHtml(list) {
    const sum = (income) => list.filter((r) => r.income === income).reduce((n, r) => n + Math.round(r.amount * 100), 0) / 100;
    const [out, got] = [sum(false), sum(true)];
    return `<p class="ac-total" role="status">${list.length} opération${list.length > 1 ? 's' : ''}${out ? `, <b>${esc(euro(out))}</b> sortis` : ''}${got ? `, <b>${esc(euro(got))}</b> reçus` : ''}</p>`;
  }
  const NOTHING = { add: 'Plus rien à ajouter.', compare: 'Rien à comparer.', income: 'Aucune rentrée à noter.', all: 'Aucune opération pour l\'instant.' };
  const nothing = (show, q, f = null) => (f?.cat || f?.mon ? 'Aucune opération avec ces filtres.' : q ? `Aucune opération pour « ${q} ».` : NOTHING[show] || NOTHING.all);

  // ---------- une opération qui n'attend pas de réponse ----------
  /** url : l'adresse de Mes Dépenses ; money : l'onglet « Dépenses » existe ; todo : combien de cartes attendent ; off : l'appli n'est pas branchée ;
   *  phone : le téléphone, où elle ne se branche pas */
  function seenHtml(r, { url = '', money = false, todo = 0, off = false, phone = false, tricount = false } = {}) {
    const see = money ? `<button type="button" class="c-b" data-ac-month="${esc((r.expense?.date || r.date).slice(0, 7))}">Voir dans Dépenses</button>`
      : url ? `<a class="c-b" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('link')}Ouvrir Mes Dépenses</a>` : '';
    const mail = r.mail ? `<button type="button" class="c-b text" data-note="${esc(r.mail.id)}" title="${esc(r.mail.subject)}">Voir le mail</button>` : '';
    const e = r.expense;
    const tri = tricount && !r.income ? root.CortexTricountAdd.spot(tricount, 'bank:' + r.ref, r.state === 'there', r.expense?.id) : '';
    const [mark, title, text, act] = {
      there: ['check', r.income ? 'Notée dans tes dépenses' : 'Dans tes dépenses', [r.category && `Catégorie : ${r.category}.`, e?.myShare != null && `Ta part : ${euro(e.myShare)}${e.sharedWith ? `, avec ${e.sharedWith}` : ''}.`, e && e.date !== r.date && `Datée du ${dayFr(e.date)}.`].filter(Boolean).join(' '), see],
      gone: ['warn', 'Retirée de tes dépenses', 'Elle y était, elle n\'y est plus. Supprimée exprès ? Rien à faire.', '<button type="button" class="c-b main" data-ac-do="again">La proposer de nouveau</button>'],
      ignored: [r.why ? 'check' : 'x', ...(asideOf(r) || ['Ignorée', 'Elle ne compte pas dans tes dépenses.']), `<button type="button" class="c-b${r.why === 'twice' ? '' : ' main'}" data-ac-do="unignore">La remettre à ajouter</button>`],
      others: ['check', paidFor(r), `${r.others?.line ? `C'est « ${r.others.line} »${r.others.list ? `, dans le Tricount « ${r.others.list} »` : ''}. ` : ''}L'argent est sorti de ton compte, mais ta part est de 0 € : elle ne compte pas dans tes dépenses.`, '<button type="button" class="c-b" data-ac-do="again">L\'ajouter quand même</button>'],
      used: ['check', 'Déjà comptée', `Cet argent réduit ta part${r.usedFor ? ` de « ${r.usedFor} »` : ' d\'une dépense'}. Il ne compte pas aussi comme une rentrée.`, ''],
      unchecked: off ? ['warn', 'Pas vérifié', 'Mes Dépenses n\'est pas branché. Cortex ne sait pas si cette opération y est déjà.', phone ? '' : '<button type="button" class="c-b main" data-sp-do="accounts">Brancher Mes Dépenses</button>'] : ['warn', 'Pas vérifié', 'Cortex n\'a pas pu lire Mes Dépenses. Il ne sait pas si cette opération y est déjà.', '<button type="button" class="c-b main" data-sp-do="retry">Réessayer</button>'],
    }[r.state] || ['clock', 'Un instant…', '', ''];
    return `<div class="c-card ac-seen" data-ac-seen="${esc(r.ref)}"><span class="c-amount">${esc(signed(r))}</span><div><b class="sp-name">${esc(r.name)}</b><div class="sp-day">${esc([r.memo, dayFr(r.date)].filter(Boolean).join(', '))}</div></div>
      <div class="sp-proof${mark === 'check' ? '' : ' no'}">${icon(mark)}<div><b>${esc(title)}</b>${text ? `<small>${esc(text)}</small>` : ''}</div></div>${tri}<div data-ac-say role="alert"></div>
      ${act || mail || todo ? `<div class="ac-acts">${act}${mail}${todo ? `<button type="button" class="c-b text" data-ac-do="back">${todo > 1 ? `Voir les ${todo} questions` : 'Voir la question'}</button>` : ''}</div>` : ''}</div>`;
  }

  // ---------- le mois ----------
  const NOT_SPENT = /^(revenus|remboursements? re[çc]us?|virements? internes?)$/i;
  /** Dépensé ce mois, d'après `spent` d'une liste ; null si elle n'est pas lue */
  function spentIn(data, month) {
    if (!data?.categories?.length || data.error) return null;
    return Object.entries(data.spent?.[month] || {}).reduce((n, [c, v]) => (NOT_SPENT.test(c) ? n : n + v), 0);
  }
  /** Ce que le total du mois ne compte pas encore : dit sans nombre, le seul nombre est celui des questions */
  const waitText = (rows, month) => (rows.some((r) => inShow.add(r) && r.date.slice(0, 7) === month) ? 'Des paiements n\'y sont pas encore comptés.' : '');
  /** Le seul grand chiffre de l'écran ; spent null : pas lu, rien ; act : le bouton du téléphone */
  function sumHtml(spent, rows, month, act = '') {
    if (spent == null && !act) return '';
    const wait = spent == null ? '' : waitText(rows, month);
    return `<div class="ac-ink c-seyes c-on-ink">${spent == null ? '' : `<div class="c-grow"><span>Dépensé en ${esc(monthName(month).split(' ')[0])}</span><b>${esc(euro(spent))}</b></div>`}${wait && `<small>${wait}</small>`}${act}</div>`;
  }
  /** « 3 questions » : la pastille, la pile et le bouton disent le même nombre */
  const asksText = (n) => `${n} question${n > 1 ? 's' : ''}`;
  /** Rien à faire : une ligne */
  const calmHtml = (text = 'Rien à faire, tout est rangé.') => `<p class="ac-calm">${icon('check')}<span>${esc(text)}</span></p>`;

  /** Ni Mes Dépenses ni la banque : proposé, jamais imposé (un groupe marche sans) ; bank : la lecture du compte est installée */
  const noneHtml = (bank, attr) => `<div class="c-void">${icon('coin')}<b>Ton compte n'est pas relié</b><p>Branche Mes Dépenses, ton appli de budget${bank ? ', ou ta banque' : ''}\u00a0: tes dépenses se voient ici. Tes groupes marchent sans.</p><button type="button" class="c-b main" ${attr}>Choisir quoi brancher</button></div>`;

  // ---------- les filtres, la dernière lecture et la catégorie d'une ligne : les mêmes sur le PC et le téléphone ----------
  // show : ce qui est montré, quand l'écran n'a pas ses propres onglets pour ça (le téléphone)
  function filtersHtml(rows, f, older, show = null) {
    const opt = (v, t, on) => `<option value="${esc(v)}"${v === on ? ' selected' : ''}>${esc(t)}</option>`;
    const mons = [...new Set([...rows.map((r) => r.date.slice(0, 7)), f.mon].filter(Boolean))].sort().reverse();
    const cats = [...new Set([...rows.map((r) => r.category), f.cat].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
    if (mons.length < 2 && cats.length < 2 && !older) return '';
    return (show ? `<select class="ac-sel" data-ac-f="show" aria-label="Montrer">${['all', 'add', 'compare', 'income'].map((k) => opt(k, SHOWS[k], show)).join('')}</select>` : '')
      + `<select class="ac-sel" data-ac-f="mon" aria-label="Mois">${opt('', 'Tous les mois', f.mon)}${mons.map((m) => opt(m, monthName(m), f.mon)).join('')}${older ? '<option value="older">Plus anciens…</option>' : ''}</select>`
      + `<select class="ac-sel" data-ac-f="cat" aria-label="Catégorie">${opt('', 'Toutes les catégories', f.cat)}${cats.map((c) => opt(c, c, f.cat)).join('')}</select>`
      + (f.mon || f.cat || (show && show !== 'all') ? `<button type="button" class="c-ib" data-ac-f="clear" title="Enlever les filtres" aria-label="Enlever les filtres">${icon('x')}</button>` : '');
  }
  function whenRead(t, now = new Date()) {
    const d = new Date(t);
    const ymd = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    return ymd(d) === ymd(now) ? `à ${hourFr(t)}` : `le ${dayFr(ymd(d))} à ${hourFr(t)}`;
  }
  /** « Lu à 14 h 05, encore 3 lectures », sous « Relire mon compte ». read : `read` de lib/bank-box.js ; vide : rien à relire */
  function readText(read) {
    if (!read || (!read.at && read.left == null)) return '';
    const { at, left, until } = read;
    const end = until && until > Date.now() ? new Date(until) : null;
    const day = end && dayFr(`${end.getFullYear()}-${end.getMonth() + 1}-${end.getDate()}`);
    return [at ? `Lu ${whenRead(at)}` : 'Pas encore lu', left === 0 ? 'déjà quatre fois en 24 heures, le maximum' : left > 0 && `encore ${left} fois aujourd'hui`, day && `relié jusqu'au ${day}`].filter(Boolean).join(', ');
  }
  /** La fin de l'accord avec la banque, quand elle approche : la seule chose à dire sans qu'on la demande */
  function readHtml(read) {
    if (!read?.renew) return '';
    const end = new Date(read.until);
    return `<div class="ac-end">${icon('clock')}<span class="c-grow">L'accord avec ta banque finit le ${esc(dayFr(`${end.getFullYear()}-${end.getMonth() + 1}-${end.getDate()}`))}</span><button type="button" class="c-b" data-ac-renew>Renouveler</button></div>`;
  }
  /** h : { list, filters, read (éléments), post, say, toast, draw(), older(), reload(), renew(), show(k) → ce qui est montré (sans onglets), form(clé) → la carte de cette opération, si elle est à l'écran }
   *  → { f: { mon, cat, pick }, draw(bank, rows), clear(), reread() : relire le compte } */
  function tools(h) {
    const f = { mon: '', cat: '', pick: null };
    let busy = false;
    const put = (el, html) => {
      if (el.dataset.was === html) return;
      const at = el.contains(el.ownerDocument.activeElement) ? el.ownerDocument.activeElement.dataset : null;
      el.dataset.was = html;
      el.innerHTML = html;
      if (at) (el.querySelector(at.acF ? `[data-ac-f="${at.acF}"]` : 'button:not(:disabled)') || el.querySelector('select'))?.focus({ preventScroll: true });
    };
    const clear = () => { f.mon = ''; f.cat = ''; h.show?.('all'); };
    h.filters.addEventListener('change', (e) => {
      const { acF } = e.target.dataset;
      if (!acF) return;
      if (e.target.value === 'older') { e.target.value = f.mon; h.older(); return; }
      if (acF === 'show') h.show(e.target.value); else f[acF] = e.target.value;
      h.draw();
    });
    h.filters.addEventListener('click', (e) => { if (e.target.closest('[data-ac-f="clear"]')) { clear(); h.draw(); h.filters.querySelector('select')?.focus(); } });
    h.read.addEventListener('click', (e) => { if (e.target.closest('[data-ac-renew]')) h.renew(); });
    async function reread() {
      if (busy) return;
      busy = true;
      h.toast('Je relis ton compte…');
      try { await h.post('/api/bank/read', {}); h.toast('Compte relu'); } catch (err) { h.toast(h.say(err)); } // la limite dit quand réessayer
      busy = false;
      await h.reload();
    }
    // la catégorie : le bouton devient la liste de choix, à la même place
    const rowOf = (key) => [...h.list.querySelectorAll('[data-k]')].find((x) => x.dataset.k === key);
    h.list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ac-cat]');
      if (!b) return;
      f.pick = b.dataset.acCat;
      h.draw();
      const s = h.list.querySelector('[data-ac-pick]');
      s?.focus({ preventScroll: true });
      try { s?.showPicker(); } catch { /* ouverte au toucher suivant */ }
    });
    const shut = (key) => { if (f.pick !== key) return; f.pick = null; h.draw(); };
    h.list.addEventListener('change', async (e) => {
      const key = e.target.dataset.acPick;
      if (!key) return;
      const category = e.target.value;
      e.target.disabled = true;
      try {
        await h.post('/api/bank-cards/category', { key: key.slice(2), category });
        const field = h.form(key.slice(2))?.elements.category; // sa carte est à l'écran : elle dit la même chose
        if (field) { field.value = category; field.dispatchEvent(new Event('change', { bubbles: true })); }
        await h.reload();
      } catch (err) { h.toast(h.say(err)); }
      shut(key);
      rowOf(key)?.focus({ preventScroll: true });
    });
    h.list.addEventListener('keydown', (e) => { const key = e.target.dataset.acPick; if (key && e.key === 'Escape') { e.stopPropagation(); shut(key); rowOf(key)?.focus({ preventScroll: true }); } });
    h.list.addEventListener('focusout', (e) => { const key = e.target.dataset.acPick; if (key && e.target.isConnected && !e.target.disabled) setTimeout(() => { if (h.list.ownerDocument.activeElement !== e.target) shut(key); }, 0); });
    // le choix d'une catégorie est ouvert : la liste attend, une relecture ne le ferme pas ; shut() la redessine
    const held = (html) => { const at = h.list.ownerDocument.activeElement; return Boolean(f.pick && at?.dataset.acPick === f.pick && h.list.contains(at) && html.includes('data-ac-pick=')); };
    return { f, clear, held, reread, draw(bank, rows) {
      const on = Boolean(bank) && !bank.shut;
      put(h.filters, on ? filtersHtml(rows, f, bank.oldRows, h.show?.()) : '');
      put(h.read, on ? readHtml(bank.read) : '');
    } };
  }

  const api = { SHOWS, TODO, tint, dayTitle, dayFr, monthName, shiftMonth, hourFr, signed, finder, subOf, actOf, rowHtml, twice, rowsOf, cardsOf, counts, listHtml, waitingHtml, nothing, seenHtml, spentIn, sumHtml, asksText, calmHtml, noneHtml, readText, readHtml, tools };
  if (node) module.exports = api;
  else root.CortexAccount = api;
})(typeof window !== 'undefined' ? window : globalThis);
