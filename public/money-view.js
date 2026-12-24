// L'onglet « Dépenses » de l'écran Argent : toutes les dépenses de Mes Dépenses, un mois à la fois, lues et changées ici
// (/api/money/*, lib/money.js). Le même dessin sur le PC (public/app/money.js) et le téléphone (public/m/money.js) ; styles
// dans public/css/money.css. `monthHtml` sert aussi à la colonne du mois de « Mon compte ».
// - Rien ne part sans un clic : Entrée dans un champ n'enregistre pas.
// - Ce qui est tapé est gardé par dépense (`drafts`) tant qu'il n'est pas enregistré : un autre mois, une recherche, une
//   relecture (événement `spending`) ou une erreur ne l'effacent pas.
// - Seuls les champs changés partent. Dépense changée ailleurs : les deux versions se montrent, l'utilisateur choisit.
// - Tout texte d'une dépense vient d'ailleurs : toujours échappé.
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const { readAmount, ymd } = node ? require('./spend-parse.js') : root.CortexSpendParse;
  const { icon } = node ? require('./icons.js') : root.CortexIcons;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (v) => Number(v || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const round = (v) => Number(v || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: Number.isInteger(Number(v || 0)) ? 0 : 2 });
  const typedOf = (v) => (v == null ? '' : Number(v).toFixed(2).replace('.', ','));
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const count = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
  const noon = (d) => { const [y, m, j] = d.split('-').map(Number); return new Date(y, m - 1, j || 1, 12); };
  const thisYear = (d) => d.slice(0, 4) === String(new Date().getFullYear());
  const dayName = (d) => cap(noon(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', ...(thisYear(d) ? {} : { year: 'numeric' }) }).replace(/\b1 (?=\p{L})/u, '1er '));
  const shortDay = (d) => noon(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', ...(thisYear(d) ? {} : { year: 'numeric' }) }).replace(/^1 /, '1er ');
  const monthName = (mo) => cap(noon(mo).toLocaleDateString('fr-FR', { month: 'long', ...(thisYear(mo) ? {} : { year: 'numeric' }) }));
  const thisMonth = () => ymd(new Date()).slice(0, 7);
  const shift = (mo, n) => { const d = noon(mo); d.setMonth(d.getMonth() + n); return ymd(d).slice(0, 7); };
  const inMonth = (mo) => `qu'en ${monthName(mo).toLowerCase()}`;
  const hour = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', ' h ');

  /**
   * Un mois : ce qui est dépensé, puis les budgets, comparés aux seules catégories qui en ont un. Ce qu'il reste n'est pas dit
   * ici : c'est `planHtml` (public/money-plan.js), une seule fois. data : GET /api/money/month.
   * Commence au montant dépensé. opts : nav → au-dessus, le nom du mois et ses flèches ; open → avec eux, le nom est un
   * bouton (data-money-open="AAAA-MM") ; pick → une catégorie est un bouton
   * (data-money-cat) ; cat → celle qui est choisie ; fold → les budgets repliés (téléphone), unfolded → ouverts ;
   * history → six mois, chacun un bouton (data-money-month).
   * Les flèches portent data-money-go="-1" ou "1" : à écouter par l'écran.
   */
  function monthHtml(data, { nav = false, open = false, pick = false, cat = '', fold = false, unfolded = false, history = false } = {}) {
    const name = monthName(data.month);
    const go = (n, ico, say) => `<button type="button" class="c-ib" data-money-go="${n}" data-k="go${n}" title="${say}" aria-label="${say}">${icon(ico)}</button>`;
    const line = (c) => {
      const over = c.budget != null && c.spent > c.budget;
      const wide = c.budget > 0 ? Math.min(100, Math.round((c.spent / c.budget) * 100)) : over ? 100 : 0;
      const inside = `<span class="mo-cat-top"><span class="mo-cat-name">${esc(c.name)}</span><span class="c-num">${esc(euro(c.spent))}</span></span>
        ${c.budget == null ? '' : `<span class="mo-bar${over ? ' over' : ''}" aria-hidden="true"><i style="width:${wide}%"></i></span><small>${over ? `${esc(euro(c.spent - c.budget))} de trop, ` : ''}sur ${esc(round(c.budget))}</small>`}`;
      const tint = `style="--mo-tint:var(--tint-${Number(c.tint) % 10 || 0})"`;
      return `<li>${pick ? `<button type="button" class="mo-cat" ${tint} data-money-cat="${esc(c.name)}" data-k="cat:${esc(c.name)}" aria-pressed="${c.name === cat}">${inside}</button>` : `<div class="mo-cat" ${tint}>${inside}</div>`}</li>`;
    };
    const cats = data.categories || [];
    const list = cats.length ? `<ul class="mo-cats">${cats.map(line).join('')}</ul>` : '';
    const b = data.before;
    const gap = b ? Math.round((b.here - b.spent) * 100) / 100 : 0;
    const versus = b ? `<p class="mo-versus">${gap ? `${esc(euro(Math.abs(gap)))} de ${gap > 0 ? 'plus' : 'moins'}` : 'Autant'} ${esc(inMonth(b.month))}${b.until ? ` au ${b.until === 1 ? '1er' : b.until}` : ''}</p>` : '';
    // une seule série : une seule couleur, le mois affiché en accent ; le montant au survol et pour un lecteur d'écran
    const top = Math.max(0, ...(data.history || []).map((x) => x.spent));
    const chart = history && (data.history || []).filter((x) => x.spent > 0).length > 1 ? `<div class="mo-hist" role="group" aria-label="Six mois">${data.history.map((x) => {
      const say = `${monthName(x.month)} : ${euro(x.spent)}`;
      return `<button type="button" data-money-month="${esc(x.month)}" data-k="mo:${esc(x.month)}" data-tip="${esc(euro(x.spent))}" aria-label="${esc(say)}"${x.month === data.month ? ' aria-current="true"' : ''}><span class="mo-hist-bar"><i style="height:${x.spent > 0 ? Math.max(3, Math.round((x.spent / top) * 100)) : 0}%"></i></span><span>${esc(noon(x.month).toLocaleDateString('fr-FR', { month: 'short' }))}</span></button>`;
    }).join('')}</div>` : '';
    const inside = chart + list;
    const limit = data.budget;
    const names = limit && (limit.names.length > 3 ? `${limit.names.length} catégories` : new Intl.ListFormat('fr').format(limit.names));
    const budget = limit ? `<p class="mo-budget">${esc(euro(limit.spent))} sur ${esc(round(limit.planned))} de budget, pour ${esc(names)}${Math.round((data.spent - limit.spent) * 100) > 0 ? ' seulement' : ''}</p>` : '';
    return `<div class="mo-month">
      ${nav || open ? `<div class="mo-nav">${go(-1, 'left', 'Mois précédent')}<h2 class="mo-name">${open ? `<button type="button" data-money-open="${esc(data.month)}" data-k="open" title="Voir les dépenses de ce mois">${esc(name)}</button>` : esc(name)}</h2>${go(1, 'right', 'Mois suivant')}</div>` : ''}
      <p class="mo-total"><span class="c-amount">${esc(euro(data.spent))}</span><span>dépensés</span></p>
      ${versus}
      ${budget}
      ${data.income ? `<p class="mo-in">${esc(euro(data.income))} de revenus</p>` : ''}
      ${inside && fold ? `<details class="mo-fold" data-fold="cats"${unfolded ? ' open' : ''}><summary data-k="fold">${chart ? 'Catégories et mois d\'avant' : 'Par catégorie'}</summary>${inside}</details>` : inside}
    </div>`;
  }

  const FIELDS = { amount: 'Montant', desc: 'Nom', category: 'Catégorie', date: 'Date', myShare: 'Ma part', sharedWith: 'Avec qui', eventId: 'Événement', note: 'Note' };
  /** Les champs d'une dépense, tels qu'ils se tapent. */
  const valuesOf = (e) => ({ amount: typedOf(e.amount), desc: e.desc, category: e.category, date: e.date, shared: e.myShare != null, myShare: typedOf(e.myShare), sharedWith: e.sharedWith, eventId: e.eventId || '', note: e.note });
  /** Ce qui a changé par rapport à la dépense lue, et rien d'autre : ce qui part à POST /api/money/edit. */
  function changes(e, v) {
    const set = {};
    const num = (t) => { const n = readAmount(t); return n == null ? String(t) : n; };
    if (num(v.amount) !== e.amount) set.amount = num(v.amount);
    for (const k of ['desc', 'category', 'date', 'note']) if (String(v[k]).trim() !== String(e[k]).trim()) set[k] = v[k];
    const share = v.shared ? num(v.myShare) : null;
    if (share !== e.myShare) set.myShare = share;
    if (v.shared && v.sharedWith.trim() !== e.sharedWith.trim()) set.sharedWith = v.sharedWith;
    if ((v.eventId || null) !== e.eventId) set.eventId = v.eventId || null;
    return set;
  }
  const signed = (e, v) => (e.kind === 'income' ? '+' : e.kind === 'inside' ? '' : '−') + euro(v);
  const underOf = (e, events) => [e.category, e.myShare != null && `partagé${e.sharedWith ? ' avec ' + e.sharedWith : ''}`, events.get(e.eventId), e.pending && 'pas encore débitée'].filter(Boolean).join(' · ');

  const reload = (text, act, label, bad) => `<div class="c-say${bad ? ' bad' : ''}">${icon('warn')}<span class="c-grow">${text}</span>${act ? `<button type="button" class="c-b" data-mo="${act}" data-k="say-${act}">${label}</button>` : ''}</div>`;

  /**
   * L'onglet entier dans `el`. host : { phone, get(chemin), post(chemin, corps), say(erreur) → texte, toast(texte, ms), shrink(fichier) (une photo réduite),
   * add() (« Ajouter une dépense »), connect() (les réglages de Mes Dépenses), page (téléphone) : { el, open(titre), close() },
   * la page où s'ouvre une dépense }
   * → { show({ month, q, cat }), refresh(), closed() (la page s'est fermée), save(), restore(v) }
   */
  function mount(el, host) {
    const st = { month: thisMonth(), q: '', cat: '', event: '', only: '', sort: 'date', more: false, panel: '', plan: null, again: null, data: null, key: '', error: '', loading: false, seq: 0, code: null, sel: null, focus: null, undo: null, open: {}, timer: null };
    const drafts = new Map(); // id → { base, v, conflict, error, gone, busy, ask, photo }
    el.innerHTML = `<div class="mo${host.phone ? ' mo-phone' : ''}"><div class="mo-in-grid">
      <section class="mo-side c-tile" aria-label="Le mois"></section>
      <section class="mo-list c-tile" aria-label="Les dépenses">
        <div class="mo-tools">
          <label class="mo-search">${icon('search')}<span class="c-sr">Chercher une dépense</span><input type="search" class="mo-q" placeholder="Nom ou montant" maxlength="100" autocomplete="off" enterkeyhint="search"></label>
          <label class="mo-pick"><span class="c-sr">Catégorie</span><select class="c-in mo-sel"><option value="">Toutes les catégories</option></select></label>
          <button type="button" class="c-b mo-more-b" data-mo="more" aria-expanded="false" aria-controls="moMore">${icon('gear')}Trier et filtrer</button>
          <button type="button" class="c-b" data-mo="add">${icon('plus')}Ajouter</button>
          <div class="mo-more" id="moMore" hidden>
            <label class="c-fld">Montrer<select class="c-in" data-mo-set="only"><option value="">Tout</option><option value="shared">Partagées</option><option value="photo">Avec un ticket</option><option value="bank">Reliées à ta banque</option><option value="income">Rentrées d'argent</option></select></label>
            <label class="c-fld">Trier par<select class="c-in" data-mo-set="sort"><option value="date">Date</option><option value="amount">Montant</option><option value="name">Nom</option></select></label>
            <label class="c-fld mo-ev">Événement<select class="c-in" data-mo-set="event"></select></label>
            <div class="mo-more-acts"><button type="button" class="c-b" data-mo="csv">${icon('down')}Exporter en tableur</button>${host.phone ? `<a class="c-b text mo-app" target="_blank" rel="noopener noreferrer">${icon('link')}Ouvrir Mes Dépenses</a>` : ''}<button type="button" class="c-b text mo-clear" data-mo="clear">Tout montrer</button></div>
          </div>
        </div>
        <div class="mo-say"></div><div class="mo-undo" role="status"></div><p class="mo-sum" role="status"></p><div class="mo-rows"></div>
      </section>
      ${host.page ? '' : '<section class="mo-card c-tile" aria-label="La dépense choisie"></section>'}
    </div></div>`;
    const at = (s) => el.querySelector(s);
    const [box, side, say, undo, sum, rows, search, select, app] = ['.mo', '.mo-side', '.mo-say', '.mo-undo', '.mo-sum', '.mo-rows', '.mo-q', '.mo-sel', '.mo-app'].map(at);
    const card = host.page ? host.page.el : at('.mo-card');
    card.classList.add('mo-form');

    // « Catégories et événements », « Préparer le mois » : prend la place de la dépense ; ce qui y est tapé reste tant que l'onglet vit
    function panel(title, lib, close) {
      const pane = document.createElement('div');
      pane.className = 'mo-sets';
      pane.innerHTML = `${host.page ? '' : `<div class="mo-card-top"><button type="button" class="c-ib mo-back" data-mo="close" title="Fermer" aria-label="${close}">${icon('x')}</button><h2 class="mo-card-name" tabindex="-1">${title}</h2></div>`}<div class="mo-pane"></div>`;
      return { title, box: pane, ctl: lib.mount(pane.lastElementChild, { post: host.post, say: host.say, toast: host.toast, saved: () => load() }) };
    }
    const panels = { sets: panel('Catégories et événements', root.CortexMoneySets, 'Fermer les catégories'), plan: panel('Préparer le mois', root.CortexMoneyPlan, 'Fermer la préparation') };

    // redessiner sans perdre le focus : le même élément (data-k) le reprend
    const drawn = new WeakMap();
    function draw(into, html) {
      if (drawn.get(into) === html) return;
      const k = into.contains(document.activeElement) && document.activeElement.dataset.k;
      into.innerHTML = html;
      drawn.set(into, html);
      if (k) [...into.querySelectorAll('[data-k]')].find((x) => x.dataset.k === k)?.focus({ preventScroll: true });
    }

    const rowOf = (id) => st.data?.rows?.find((e) => e.id === id) || null;
    const draftOf = (id) => drafts.get(id) || null;
    const eventNames = () => new Map((st.data?.events || []).map((e) => [e.id, e.name]));
    const readonly = () => Boolean(st.data?.readonly || st.data?.account?.errorCode === 'readonly');
    const filtered = () => Boolean(st.q || st.cat || st.event || st.only);
    const query = () => new URLSearchParams({ month: st.month, q: st.q, category: st.cat, event: st.event, only: st.only, sort: st.sort }).toString();
    const dirty = (d) => Object.keys(changes(d.base, d.v)).length > 0;

    // ---------- lire ----------
    async function load({ fresh = false } = {}) {
      const seq = ++st.seq;
      const key = query();
      st.loading = true;
      draw(rows, rowsHtml());
      box.setAttribute('aria-busy', 'true');
      if (st.key === key || st.plan?.month !== st.month) loadPlan(st.month); // pas à chaque lettre d'une recherche
      let d = null;
      let error = '';
      try { d = await host.get(`/api/money/expenses?${key}${fresh ? '&fresh=1' : ''}`); } catch (e) { error = host.say(e); }
      if (seq !== st.seq) return;
      st.loading = false;
      box.removeAttribute('aria-busy');
      if (d?.rows || (d && !d.error)) Object.assign(st, { data: d, key, error: '', code: null });
      else {
        st.error = error || d.error;
        st.code = d?.code || null;
        if (st.key !== key && st.data) st.data = { ...st.data, rows: null };
        if (!st.data && d) st.data = { ...d, rows: null };
      }
      follow();
      render();
    }
    // ce qu'il reste ce mois-ci : une aide, son échec ne cache rien d'autre
    async function loadPlan(month) {
      const p = await host.get('/api/money/plan?month=' + month).catch(() => null);
      if (month !== st.month || (!p && st.plan?.month === month)) return;
      st.plan = p;
      render();
    }
    let wait = null;
    function clearSearch() { clearTimeout(wait); search.value = ''; st.q = ''; }
    // la dépense ouverte suit ce qui vient d'être lu ; ce qui est tapé reste
    function follow() {
      for (const [id, d] of drafts) {
        const now = rowOf(id);
        if (!now || d.busy) continue;
        if (now.rev === d.base.rev) { d.conflict = null; d.base = now; continue; }
        if (!dirty(d)) { drafts.set(id, { base: now, v: valuesOf(now), ask: d.ask, photo: d.photo }); continue; }
        d.conflict = now;
      }
      // supprimée ailleurs, ou d'ici : rien de tapé, la fiche se ferme
      if (st.sel && st.data?.rows && st.data.month === draftOf(st.sel)?.base.date.slice(0, 7) && !filtered() && !rowOf(st.sel) && !draftOf(st.sel)?.busy) {
        const d = draftOf(st.sel);
        if (dirty(d)) d.gone = true; else { drafts.delete(st.sel); select1(null); }
      }
    }
    // q, cat : une recherche déjà faite (le lien sous une réponse de l'assistant)
    function show({ month, q, cat } = {}) {
      if (month) { st.month = month; clearSearch(); }
      if (q || cat) {
        Object.assign(st, { q: q || '', cat: cat || '', event: '', only: '', sort: 'date' });
        search.value = st.q;
      }
      load();
      // les factures qui reviennent, trouvées dans les mails (lib/expenses.js) : une aide, jamais une erreur
      host.get('/api/expenses').then((r) => { st.again = r?.list?.length ? r : null; render(); }, () => {});
    }

    // ---------- dessiner ----------
    function render() {
      const d = st.data;
      const on = d?.account ? d.account.connected : true;
      box.classList.toggle('mo-off', !on);
      box.dataset.open = st.sel || st.panel ? '1' : '';
      if (app) { app.hidden = !d?.account?.url; if (d?.account?.url) app.href = d.account.url; else app.removeAttribute('href'); } // sur le PC : en haut de l'écran
      at('[data-mo="add"]').disabled = readonly() || !on;
      const summary = d?.summary?.month === st.month ? d.summary : null;
      draw(side, summary ? monthHtml(summary, { nav: true, pick: true, cat: st.cat, fold: host.phone, unfolded: st.open.cats, history: true }) + (st.plan?.month === st.month ? root.CortexMoneyPlan.planHtml(st.plan, readonly(), summary.budget) : '') + (readonly() ? '' : `<button type="button" class="c-b mo-sets-b" data-mo="sets" data-k="sets">${icon('pen')}Catégories et budgets</button>`) + againHtml() + (st.month === thisMonth() ? '' : `<button type="button" class="c-b text mo-today" data-mo="today" data-k="today">Revenir à ce mois-ci</button>`)
        : monthHtml({ month: st.month, spent: 0, categories: [] }, { nav: true }).replace(/<p class="mo-total">.*?<\/p>/s, `<p class="mo-total">${st.loading ? '<i class="c-sk"></i><span class="c-sr">Lecture en cours</span>' : ''}</p>`));
      if (d?.categories) draw(select, '<option value="">Toutes les catégories</option>' + d.categories.map((c) => `<option value="${esc(c.name)}">${esc((c.icon ? c.icon + ' ' : '') + c.name)}</option>`).join(''));
      select.value = st.cat;
      draw(say, sayHtml());
      draw(undo, undoHtml());
      const more = at('.mo-more');
      more.hidden = !st.more;
      at('.mo-more-b').setAttribute('aria-expanded', String(st.more));
      at('.mo-more-b').classList.toggle('on', Boolean(st.event || st.only || st.sort !== 'date'));
      at('.mo-ev').hidden = !d?.events?.length;
      draw(at('[data-mo-set="event"]'), '<option value="">Tous</option>' + (d?.events || []).map((x) => `<option value="${esc(x.id)}">${esc((x.icon ? x.icon + ' ' : '') + x.name)}</option>`).join(''));
      for (const s of more.querySelectorAll('select')) s.value = st[s.dataset.moSet];
      at('.mo-clear').hidden = !filtered() && st.sort === 'date';
      const every = st.q || st.event ? ', dans tous les mois' : '';
      const found = d?.rows && filtered() ? `${d.more ? `Les ${d.rows.length} plus récentes sur ${d.rows.length + d.more}` : d.rows.length ? count(d.rows.length, 'dépense') + (d.rows.length > 1 ? ' trouvées' : ' trouvée') : ''}${d.rows.length ? every : ''}${d.total ? ` : ${euro(d.total)}` : ''}` : '';
      if (sum.textContent !== found) sum.textContent = found;
      draw(rows, rowsHtml());
      renderCard();
    }
    function againHtml() {
      if (!st.again) return '';
      const PACE = { mensuel: 'par mois', trimestriel: 'par trimestre', annuel: 'par an' };
      return `<details class="mo-fold" data-fold="again"${st.open.again ? ' open' : ''}><summary data-k="again">Ce qui revient${st.again.total ? ` : ≈ ${esc(euro(st.again.total))} par mois` : ''}</summary><ul class="mo-cats">${st.again.list.map((x, i) => `<li><button type="button" class="mo-cat" data-mo-find="${esc(x.name)}" data-k="again:${i}" title="Chercher « ${esc(x.name)} » dans tes dépenses">
        <span class="mo-cat-top"><span class="mo-cat-name">${esc(x.name)}</span>${x.last == null ? '' : `<span class="c-num">${esc(euro(x.last))}</span>`}</span><small>${esc(PACE[x.pace] || x.pace)}, dernière le ${esc(shortDay(x.lastDate))}${x.increase ? `<br><em>${esc(euro(x.last - x.previous))} de plus qu'avant</em>` : ''}</small></button></li>`).join('')}</ul></details>`;
    }
    function sayHtml() {
      const d = st.data;
      if (d?.account && !d.account.connected) return '';
      const out = [];
      const auth = st.code === 'auth' || d?.account?.errorCode === 'auth';
      if (st.error) out.push(reload(`<b>${esc(st.error)}</b>${d?.rows && d.at ? ` Liste lue à ${hour(d.at)}.` : ''}`, auth ? 'connect' : 'retry', auth ? 'Changer la clé' : 'Réessayer', true));
      else if (d?.error) out.push(reload(`<b>${esc(d.error)}</b> Liste lue à ${hour(d.at)}.`, 'retry', 'Réessayer', true));
      if (readonly()) out.push(reload('<b>Ta clé ne permet que de lire.</b> Pour changer une dépense ici, crée dans Mes Dépenses une clé avec le droit « écriture ».', 'connect', 'Changer la clé'));
      if (d?.trouble) out.push(reload(`<b>${esc(d.trouble)}</b>`, 'seen', 'J\'ai vu', true));
      const kept = [...drafts].filter(([id, x]) => id !== st.sel && dirty(x)).map(([id, x]) => `<button type="button" class="c-b" data-mo-draft="${esc(id)}" data-k="draft:${esc(id)}">${icon('pen')}${esc(x.base.desc || x.base.category)}</button>`);
      if (kept.length) out.push(`<div class="c-say">${icon('pen')}<span class="c-grow"><b>Pas encore ${kept.length > 1 ? 'enregistrées' : 'enregistrée'}</b></span>${kept.join('')}</div>`);
      return out.join('');
    }
    const undoHtml = () => (st.undo ? `<div class="c-say ok">${icon('trash')}<span class="c-grow">« ${esc(st.undo.desc)} » est supprimée.</span><button type="button" class="c-b" data-mo="undo" data-k="undo">${icon('undo')}Annuler</button></div>` : '');
    function rowsHtml() {
      const d = st.data;
      if (d?.account && !d.account.connected) return `<div class="c-void">${icon('coin')}<b>Mes Dépenses n'est pas branché</b><p>Avec une clé de ton appli de budget, toutes tes dépenses se voient et se changent ici.</p><button type="button" class="c-b main" data-mo="connect" data-k="connect">${host.phone ? 'Comment faire ?' : 'Brancher Mes Dépenses'}</button></div>`;
      if (st.loading && (!d?.rows || d.month !== st.month)) return '<div class="mo-wait" aria-hidden="true">' + '<i class="c-sk"></i>'.repeat(6) + '</div>';
      if (!d?.rows) return '';
      if (!d.rows.length) {
        if (filtered()) return `<div class="c-void"><b>Aucune dépense trouvée</b><p>${st.q ? `Rien ne porte « ${esc(st.q)} »${st.cat ? ` dans « ${esc(st.cat)} »` : ''}, dans aucun mois.` : st.event || st.only ? 'Rien avec ces filtres.' : `Rien dans « ${esc(st.cat)} » en ${esc(monthName(st.month).toLowerCase())}.`}</p><button type="button" class="c-b" data-mo="clear" data-k="clear">Tout montrer</button></div>`;
        return `<div class="c-void"><b>Aucune dépense en ${esc(monthName(st.month).toLowerCase())}</b><p>Ce que tu ajoutes ici va dans Mes Dépenses.</p></div>`;
      }
      const events = eventNames();
      const tint = new Map(d.categories.map((c) => [c.name, c.tint]));
      const tab = d.rows.some((e) => e.id === st.focus) ? st.focus : d.rows[0].id;
      const days = new Map();
      const flat = st.sort !== 'date'; // rangées par montant ou par nom : le jour est écrit sur chaque ligne
      for (const e of d.rows) { const day = flat ? '' : e.date; days.set(day, [...(days.get(day) || []), e]); }
      return [...days].map(([day, list]) => `<section class="mo-day">${flat ? '' : `<h3>${esc(dayName(day))}</h3>`}${list.map((e) => {
        const mine = e.myShare ?? e.amount;
        const x = draftOf(e.id);
        return `<button type="button" class="mo-row${e.kind === 'income' ? ' in' : ''}" data-mo-id="${esc(e.id)}" data-k="${esc(e.id)}" tabindex="${e.id === tab ? 0 : -1}"${e.id === st.sel ? ' aria-current="true"' : ''}>
          <span class="mo-ini" style="--mo-tint:var(--tint-${tint.get(e.category) ?? 0})" aria-hidden="true">${esc(([...(e.desc || e.category || '?').trim()][0] || '?').toUpperCase())}</span>
          <span class="mo-what"><b>${esc(e.desc || e.category)}</b><small>${flat ? esc(shortDay(e.date)) + ' · ' : ''}${esc(underOf(e, events))}${x && dirty(x) ? ' · <em>à enregistrer</em>' : ''}</small></span>
          <span class="mo-amt"><span class="c-num">${esc(signed(e, mine))}</span>${e.myShare != null ? `<small>sur ${esc(euro(e.amount))}</small>` : ''}</span></button>`;
      }).join('')}</section>`).join('');
    }

    // ---------- une dépense ----------
    let cardKey = '';
    function renderCard(force) {
      if (st.panel) {
        const { box: pane, ctl } = panels[st.panel];
        if (pane.parentNode !== card) card.replaceChildren(pane);
        cardKey = st.panel;
        if (st.panel === 'sets') ctl.draw(st.data, readonly());
        else ctl.draw(st.plan?.month === st.month ? st.plan : null, st.data?.categories, readonly());
        return;
      }
      const d = st.sel ? draftOf(st.sel) : null;
      const key = d ? JSON.stringify([st.sel, d.base.rev, d.conflict?.rev, d.error, d.gone, d.busy, d.ask, Boolean(d.photo), d.photoError, d.sending, d.askPhoto, d.base.hasPhoto, readonly(), st.data?.categories, st.data?.events, st.data?.tricount]) : 'none' + Boolean(st.data?.rows?.length);
      if (!force && key === cardKey) return;
      cardKey = key;
      const on = card.contains(document.activeElement) ? document.activeElement : null;
      const back = on && { k: on.dataset.k, from: on.selectionStart ?? null, to: on.selectionEnd ?? null };
      const top = card.scrollTop;
      card.innerHTML = d ? cardHtml(d) : st.data?.rows?.length ? `<div class="c-void"><p>Choisis une dépense pour la voir ou la changer.</p></div>` : '';
      card.scrollTop = top;
      const f = back && ([...card.querySelectorAll('[data-k]')].find((x) => x.dataset.k === back.k && !x.disabled) || card.querySelector('[data-first]'));
      if (f) { f.focus({ preventScroll: true }); if (back.from != null && f.dataset.k === back.k) try { f.setSelectionRange(back.from, back.to); } catch { /* une date n'a pas de curseur à rendre */ } }
    }
    const opt = (value, label, cur) => `<option value="${esc(value)}"${value === cur ? ' selected' : ''}>${esc(label)}</option>`;
    function cardHtml(d) {
      const { base: e, v } = d;
      const cats = (st.data?.categories || []).filter((c) => !e.bankDate || e.kind === 'inside' || c.kind === e.kind || c.kind === 'inside');
      const events = st.data?.events || [];
      const kind = st.data?.categories?.find((c) => c.name === v.category)?.kind || e.kind;
      const lock = readonly() || d.gone || d.busy;
      const facts = [e.bankDate && `Débitée le ${shortDay(String(e.bankDate).slice(0, 10))}, reliée à ta banque`, e.pending && 'Pas encore débitée par ta banque', e.noDebit && 'Sans débit sur ton compte : payée par quelqu\'un d\'autre'].filter(Boolean);
      const field = (k, html, cls = '') => `<label class="c-fld ${cls}">${FIELDS[k]}${html}</label>`;
      const input = (k, more) => `<input class="c-in" name="${k}" data-k="f-${k}" value="${esc(v[k])}" ${more}>`;
      return `<form class="mo-edit" autocomplete="off" novalidate>
        <div class="mo-card-top">${host.page ? '' : `<button type="button" class="c-ib mo-back" data-mo="close" data-k="close" title="Fermer cette dépense" aria-label="Fermer cette dépense">${icon('x')}</button>`}
          <h2 class="mo-card-name" tabindex="-1" data-first data-k="name">${esc(e.desc || e.category)}</h2>
          <p class="mo-card-when">${esc(dayName(e.date))}</p></div>
        ${facts.map((t) => `<p class="mo-fact">${icon('check')}${esc(t)}</p>`).join('')}
        <div class="mo-card-say" role="alert">${d.gone ? `<div class="c-say bad">${icon('warn')}<span class="c-grow"><b>Cette dépense n'est plus dans Mes Dépenses.</b> Elle a été supprimée ailleurs.</span><button type="button" class="c-b" data-mo="drop" data-k="drop">Fermer</button></div>` : d.conflict ? conflictHtml(d, events) : d.error ? `<div class="c-say bad">${icon('warn')}<span>${esc(d.error)}</span></div>` : ''}</div>
        <fieldset${lock ? ' disabled' : ''}><legend class="c-sr">Modifier la dépense</legend>
          ${field('amount', input('amount', 'inputmode="decimal" maxlength="12"'), 'mo-f-amount')}${field('date', input('date', 'type="date"'), 'mo-f-date')}
          ${field('desc', input('desc', 'maxlength="60"'), 'mo-wide')}
          ${field('category', `<select class="c-in" name="category" data-k="f-category">${cats.some((c) => c.name === v.category) ? '' : opt(v.category, v.category || 'Choisir…', v.category)}${cats.map((c) => opt(c.name, (c.icon ? c.icon + ' ' : '') + c.name, v.category)).join('')}</select>`, 'mo-wide')}
          <div class="mo-share mo-wide"${kind === 'spend' ? '' : ' hidden'}><label class="mo-check"><input type="checkbox" class="c-ck" name="shared" data-k="f-shared"${v.shared ? ' checked' : ''}>Partagée</label>
            <div class="mo-two"${v.shared ? '' : ' hidden'}>${field('myShare', input('myShare', 'inputmode="decimal" maxlength="12"'))}${field('sharedWith', input('sharedWith', 'maxlength="60"'))}<small>Seule ta part compte dans ton mois.</small></div></div>
          ${events.length || v.eventId ? field('eventId', `<select class="c-in" name="eventId" data-k="f-eventId">${opt('', 'Aucun', v.eventId)}${v.eventId && !events.some((x) => x.id === v.eventId) ? opt(v.eventId, 'Événement supprimé', v.eventId) : ''}${events.map((x) => opt(x.id, (x.icon ? x.icon + ' ' : '') + x.name, v.eventId)).join('')}</select>`, 'mo-wide') : ''}
          ${field('note', `<textarea class="c-in" name="note" data-k="f-note" rows="3" maxlength="${Number(e.noteRoom) || 280}">${esc(v.note)}</textarea>`, 'mo-wide')}
        </fieldset>
        ${photoHtml(d)}
        ${st.data?.tricount && e.kind === 'spend' ? root.CortexTricountAdd.spot(st.data.tricount, 'spend:' + e.id, !e.noDebit && !d.gone && !dirty(d)) : ''}
        ${readonly() ? '' : d.ask ? `<div class="mo-acts mo-ask"><p><b>Supprimer « ${esc(e.desc || e.category)} » ?</b> Elle quitte Mes Dépenses${e.bankDate ? '. L\'opération de ta banque ne la proposera pas de nouveau' : ''}.</p><button type="button" class="c-b danger" data-mo="remove" data-k="remove"${d.busy ? ' disabled' : ''}>Supprimer</button><button type="button" class="c-b" data-mo="keep" data-k="keep">Garder</button></div>`
        : `<div class="mo-acts"><button type="button" class="c-b main" data-mo="save" data-k="save"${lock || d.conflict || !dirty(d) ? ' disabled' : ''}>${d.busy ? '<span class="c-spin"></span>Enregistrement…' : 'Enregistrer'}</button><button type="button" class="c-b text" data-mo="reset" data-k="reset"${dirty(d) && !d.busy && !d.conflict ? '' : ' hidden'}>Annuler</button><span class="c-grow"></span><button type="button" class="c-b danger" data-mo="ask" data-k="ask"${d.busy || d.gone ? ' disabled' : ''}>Supprimer</button></div>`}
      </form>`;
    }
    function photoHtml(d) {
      const { hasPhoto } = d.base;
      const lock = readonly() || d.gone;
      if (lock && !hasPhoto) return '';
      const file = (label) => `<label class="c-b mo-file">${icon('cam')}${label}<input type="file" class="c-sr" data-mo-file data-k="file" accept="image/*"></label>`;
      const acts = d.sending ? '<p class="mo-fact" role="status"><span class="c-spin"></span>Envoi de la photo…</p>'
        : d.askPhoto ? `<p>Retirer la photo du ticket ?</p><button type="button" class="c-b danger" data-mo="photoDrop" data-k="photoDrop">Retirer</button><button type="button" class="c-b" data-mo="photoKeep" data-k="photoKeep">Garder</button>`
          : `${hasPhoto && !d.photo ? `<button type="button" class="c-b" data-mo="photo" data-k="photo">${icon('photo')}Voir le ticket</button>` : ''}${lock ? '' : hasPhoto ? `${file('Remplacer')}<button type="button" class="c-b text" data-mo="photoAsk" data-k="photoAsk">Retirer</button>` : file('Ajouter le ticket')}`;
      return `<div class="mo-ticket">${hasPhoto && d.photo ? `<img class="mo-photo" alt="Photo du ticket" src="${esc(d.photo)}">` : ''}${acts}${d.photoError ? `<p class="mo-fact bad" role="alert">${esc(d.photoError)}</p>` : ''}</div>`;
    }
    // la photo du ticket : au choix du fichier, envoyée tout de suite ; null : retirée
    async function putPhoto(id, file) {
      const d = draftOf(id);
      Object.assign(d, { sending: true, askPhoto: false, photoError: '' });
      renderCard();
      try {
        const blob = file && (host.shrink ? await host.shrink(file) : file);
        const data = blob && await new Promise((yes, no) => { const r = new FileReader(); r.onload = () => yes(r.result); r.onerror = () => no(new Error('Cette photo ne se lit pas.')); r.readAsDataURL(blob); });
        await host.post('/api/money/photo', { id, data });
        d.photo = null;
        host.toast(file ? 'Ticket ajouté dans Mes Dépenses.' : 'Ticket retiré.', 2500);
      } catch (e) { d.photoError = host.say(e); }
      d.sending = false;
      await load();
      if (file && !d.photoError && st.sel === id) await acts.photo();
      if (st.sel === id && document.activeElement === document.body) card.querySelector('[data-first]')?.focus({ preventScroll: true });
    }
    function conflictHtml(d, events) {
      const names = new Map(events.map((x) => [x.id, x.name]));
      const read = (e, k) => (k === 'amount' ? euro(e.amount) : k === 'myShare' ? (e.myShare == null ? 'pas partagée' : euro(e.myShare)) : k === 'date' ? shortDay(e.date) : k === 'eventId' ? (e.eventId ? names.get(e.eventId) || 'autre' : 'aucun') : e[k] || 'vide');
      const diff = Object.keys(FIELDS).filter((k) => read(d.base, k) !== read(d.conflict, k));
      return `<div class="c-say bad mo-conflict">${icon('warn')}<div class="c-grow"><b>Cette dépense a changé dans Mes Dépenses pendant ce temps.</b><ul>${diff.map((k) => `<li>${FIELDS[k]} : <span class="c-old">${esc(read(d.base, k))}</span> ${esc(read(d.conflict, k))}</li>`).join('')}</ul>
        <div class="mo-conflict-acts"><button type="button" class="c-b" data-mo="mine" data-k="mine">Garder mes changements</button><button type="button" class="c-b" data-mo="theirs" data-k="theirs">Prendre l'autre version</button></div></div></div>`;
    }

    // ---------- gestes ----------
    function select1(id, { focus = false } = {}) {
      const had = st.sel;
      if (had && had !== id) { const d = draftOf(had); if (d) { d.ask = false; d.askPhoto = false; d.photo = null; if (!dirty(d) && !d.busy) drafts.delete(had); } }
      const e = id && (rowOf(id) || draftOf(id)?.base);
      const were = st.panel;
      st.panel = '';
      st.sel = e ? id : null;
      if (e) { st.focus = id; if (!drafts.has(id)) drafts.set(id, { base: e, v: valuesOf(e) }); }
      card.scrollTop = 0;
      render();
      if (host.page) { if (st.sel) host.page.open('Dépense'); else if (had || were) host.page.close(); }
      if (st.sel && (focus || !at('.mo-list').getClientRects().length)) card.querySelector('[data-first]')?.focus({ preventScroll: true });
      if (!st.sel && were && (focus || host.page)) side.querySelector(`[data-mo="${were}"]`)?.focus();
      else if (!st.sel && had && focus) toRow(had);
    }
    function toRow(id) {
      const list = [...rows.querySelectorAll('.mo-row')];
      const b = list.find((x) => x.dataset.moId === id) || list[0] || search;
      if (b !== search) { st.focus = b.dataset.moId; for (const x of list) x.tabIndex = x === b ? 0 : -1; }
      b.focus();
      b.scrollIntoView({ block: 'nearest' });
    }
    async function save(id) {
      const d = draftOf(id);
      if (!d || d.busy) return;
      const set = changes(d.base, d.v);
      Object.assign(d, { busy: true, error: '' });
      render();
      try {
        const r = await host.post('/api/money/edit', { id, base: d.base.rev, set });
        drafts.delete(id);
        if (st.sel === id) drafts.set(id, { base: r.expense, v: valuesOf(r.expense), photo: d.photo });
        host.toast('Enregistré dans Mes Dépenses.', 2500);
      } catch (e) {
        d.busy = false;
        if (e.data?.current) d.conflict = e.data.current;
        else if (e.status === 404) d.gone = true;
        else d.error = host.say(e);
      }
      await load();
      if (st.sel === id && document.activeElement === document.body) card.querySelector('[data-first]')?.focus({ preventScroll: true });
    }
    async function remove(id) {
      const d = draftOf(id);
      if (!d || d.busy) return;
      Object.assign(d, { busy: true, error: '' });
      render();
      try {
        const r = await host.post('/api/money/remove', { id, base: d.base.rev });
        drafts.delete(id);
        clearTimeout(st.timer);
        st.undo = r.undo ? { id, desc: d.base.desc || d.base.category } : null;
        st.timer = setTimeout(() => { st.undo = null; const had = undo.contains(document.activeElement); render(); if (had) toRow(null); }, Math.max(0, r.undo - 500));
        if (st.data?.rows) st.data = { ...st.data, rows: st.data.rows.filter((e) => e.id !== id) };
        select1(null);
        undo.querySelector('button')?.focus();
      } catch (e) {
        Object.assign(d, { busy: false, ask: false });
        if (e.data?.current) { d.base = e.data.current; d.v = valuesOf(d.base); }
        d.error = host.say(e);
      }
      load();
    }
    async function takeBack() {
      const x = st.undo;
      clearTimeout(st.timer);
      st.undo = null;
      try { await host.post('/api/money/undo', { id: x.id }); st.focus = x.id; } catch (e) { host.toast(host.say(e), 5000); }
      await load();
      toRow(x.id);
    }
    function openPanel(name) {
      if (st.sel) select1(null);
      st.panel = name;
      card.scrollTop = 0;
      render();
      if (host.page) host.page.open(panels[name].title); else panels[name].box.querySelector('h2').focus({ preventScroll: true });
    }
    const acts = {
      add: () => host.add(), connect: () => host.connect(), retry: () => load({ fresh: true }), undo: takeBack,
      today: () => { st.month = thisMonth(); clearSearch(); load(); },
      more: () => { st.more = !st.more; render(); if (st.more) at('.mo-more select').focus(); },
      clear: () => { Object.assign(st, { cat: '', event: '', only: '', sort: 'date' }); clearSearch(); load(); search.focus(); },
      seen: async () => { try { await host.post('/api/money/seen', {}); } catch { /* il revient à la lecture suivante */ } load(); },
      close: () => select1(null, { focus: true }),
      save: () => save(st.sel),
      reset: () => { const d = draftOf(st.sel); d.v = valuesOf(d.base); d.error = ''; renderCard(true); render(); },
      sets: () => { openPanel('sets'); if (st.cat) panels.sets.ctl.open(st.cat); },
      plan: () => openPanel('plan'),
      csv: async () => {
        const b = at('[data-mo="csv"]');
        b.disabled = true;
        try {
          const r = await host.get('/api/money/csv?' + query());
          const link = document.createElement('a');
          link.href = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv' }));
          link.download = r.name;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 60e3);
          host.toast(`${count(r.count, 'dépense')} dans « ${r.name} ».`, 4000);
        } catch (e) { host.toast(host.say(e), 5000); }
        b.disabled = false;
      },
      photoAsk: () => { draftOf(st.sel).askPhoto = true; renderCard(); card.querySelector('[data-mo="photoKeep"]').focus(); },
      photoKeep: () => { draftOf(st.sel).askPhoto = false; renderCard(); card.querySelector('[data-mo="photoAsk"]').focus(); },
      photoDrop: () => putPhoto(st.sel, null),
      ask: () => { draftOf(st.sel).ask = true; renderCard(); card.querySelector('[data-mo="keep"]').focus(); },
      keep: () => { draftOf(st.sel).ask = false; renderCard(); card.querySelector('[data-mo="ask"]').focus(); },
      remove: () => remove(st.sel),
      drop: () => { drafts.delete(st.sel); select1(null, { focus: true }); },
      theirs: () => { const d = draftOf(st.sel); drafts.set(st.sel, { base: d.conflict, v: valuesOf(d.conflict) }); render(); },
      // les champs changés ici, posés sur l'autre version : le reste de l'autre version est gardé
      mine: () => { const d = draftOf(st.sel); const set = changes(d.base, d.v); const v = valuesOf(d.conflict); for (const k of Object.keys(set)) v[k] = d.v[k]; if ('myShare' in set) v.shared = d.v.shared; drafts.set(st.sel, { base: d.conflict, v }); save(st.sel); },
      photo: async () => {
        const id = st.sel;
        const d = draftOf(id);
        try { d.photo = (await host.get('/api/money/photo?id=' + encodeURIComponent(id))).data; d.photoError = ''; } catch (e) { d.photoError = host.say(e); }
        if (st.sel === id) renderCard();
      },
    };
    function click(e) {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.mo) acts[b.dataset.mo]();
      else if (b.dataset.moneyGo) { st.month = shift(st.month, Number(b.dataset.moneyGo)); clearSearch(); load(); render(); }
      else if (b.dataset.moneyMonth) { st.month = b.dataset.moneyMonth; clearSearch(); load(); render(); }
      else if (b.dataset.moFind) { Object.assign(st, { cat: '', event: '', only: '', q: b.dataset.moFind }); search.value = st.q; load(); if (host.phone) at('.mo-list').scrollIntoView({ block: 'start' }); }
      else if (b.dataset.moneyCat !== undefined) { st.cat = st.cat === b.dataset.moneyCat ? '' : b.dataset.moneyCat; load(); }
      else if (b.dataset.moId) select1(b.dataset.moId, { focus: Boolean(host.page) || e.detail === 0 });
      else if (b.dataset.moDraft) select1(b.dataset.moDraft, { focus: true });
    }
    // une saisie : gardée tout de suite, la fiche n'est redessinée que si un champ se montre ou se cache
    function typed(e) {
      const f = e.target;
      const d = st.sel && draftOf(st.sel);
      if (!d || !f.name || !(f.name in d.v)) return;
      d.v[f.name] = f.type === 'checkbox' ? f.checked : f.value;
      if (f.name === 'shared' && f.checked && !d.v.myShare) { const n = readAmount(d.v.amount); if (n) d.v.myShare = typedOf(Math.round(n * 50) / 100); }
      if (['shared', 'category'].includes(f.name)) { renderCard(true); return; }
      const on = dirty(d);
      const b = card.querySelector('[data-mo="save"]');
      if (b) { b.disabled = !on || Boolean(d.conflict); card.querySelector('[data-mo="reset"]').hidden = !on || Boolean(d.conflict); }
    }
    el.addEventListener('click', click);
    if (host.page) card.addEventListener('click', click);
    card.addEventListener('input', typed);
    card.addEventListener('change', (e) => { if (e.target.matches('[data-mo-file]') && e.target.files[0] && st.sel) putPhoto(st.sel, e.target.files[0]); });
    card.addEventListener('submit', (e) => e.preventDefault());
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('input')) e.preventDefault(); // seul le bouton enregistre
      if (e.key !== 'Escape' || host.page || !(st.sel || st.panel)) return;
      e.preventDefault();
      if (st.panel) { if (st.panel !== 'sets' || !panels.sets.ctl.back()) acts.close(); return; }
      if (draftOf(st.sel).ask) acts.keep(); else acts.close();
    });
    side.addEventListener('toggle', (e) => { if (e.target.matches('.mo-fold')) st.open[e.target.dataset.fold] = e.target.open; }, true);
    rows.addEventListener('keydown', (e) => {
      const list = [...rows.querySelectorAll('.mo-row')];
      const i = list.indexOf(e.target.closest('.mo-row'));
      const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
      if (i < 0 || to === undefined || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      if (list[to]) toRow(list[to].dataset.moId);
    });
    search.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(() => { st.q = search.value.trim(); load(); }, 250); });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' && rows.querySelector('.mo-row')) { e.preventDefault(); toRow(null); }
      if (e.key === 'Escape' && search.value) { e.preventDefault(); clearSearch(); load(); }
    });
    at('.mo-more').addEventListener('change', (e) => { st[e.target.dataset.moSet] = e.target.value; load(); });
    select.addEventListener('change', () => { st.cat = select.value; load(); });

    return {
      show,
      refresh: (o) => load(o),
      closed() { if (st.sel || st.panel) select1(null); },
      // la session du téléphone finie : la dépense en cours de saisie (public/m/kept.js)
      save() { const kept = [...drafts].filter(([, d]) => dirty(d)).map(([id, d]) => [id, { base: d.base, v: d.v }]); return kept.length ? { month: st.month, kept } : null; },
      restore(v) { st.month = v.month; for (const [id, d] of v.kept) drafts.set(id, d); load(); },
    };
  }

  const api = { monthHtml, mount, changes, valuesOf, monthName, shift };
  if (node) module.exports = api;
  else root.CortexMoney = api;
})(typeof window !== 'undefined' ? window : globalThis);
