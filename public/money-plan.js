// « Préparer le mois » de l'onglet « Dépenses » (public/money-view.js) : revenus attendus, épargne prévue, charges fixes ; et ce
// qu'il reste à dépenser (`planHtml`, dans la colonne du mois). GET / POST /api/money/plan (lib/money.js) : le kakeibo de Mes
// Dépenses, qui fait tous les calculs ; seule la ligne « il te resterait » d'une saisie pas encore enregistrée se compte ici.
// - `leftOf` : le seul « reste » du mois, celui de l'écran et celui de l'assistant (lib/money-answer.js, par require).
// - Rien ne part sans un clic sur « Enregistrer » ; ce qui est tapé est gardé par mois.
(function (root) {
  'use strict';
  const inNode = typeof module === 'object' && module.exports;
  const { icon } = inNode ? require('./icons') : root.CortexIcons;
  const { readAmount } = inNode ? require('./spend-parse') : root.CortexSpendParse;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: Number.isInteger(Number(v)) ? 0 : 2 });
  const whole = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const down = (v) => whole(Math.max(0, Math.floor(v))); // jamais plus que la réalité
  const typedOf = (v) => (v == null ? '' : (Number.isInteger(v) ? String(v) : v.toFixed(2)).replace('.', ','));
  const nameOf = (mo) => { const [y, m] = mo.split('-').map(Number); return new Date(y, m - 1, 1, 12).toLocaleDateString('fr-FR', { month: 'long' }); };

  /**
   * Le seul « reste » d'un mois : celui de « Préparer le mois » s'il est rempli, sinon celui des budgets, comparés à leurs
   * seules catégories. p : GET /api/money/plan (null : pas lu, donc rien) ; budget : celui de GET /api/money/month.
   * → { from: 'plan' | 'budget', over, amount, week, day }, prêts à dire ; null : rien à dire
   */
  function leftOf(p, budget) {
    if (!p) return null;
    const { month, week, day } = (p.source !== 'aucun' && p.remaining) || {};
    if (month) return { from: 'plan', over: month.left < 0, amount: month.left < 0 ? whole(Math.round(-month.left)) : down(month.left), ...(week && day ? { week: down(week.left), day: down(day.left) } : {}) };
    if (!budget) return null;
    const left = Math.round((budget.planned - budget.spent) * 100) / 100;
    return { from: 'budget', over: left < 0, amount: euro(Math.abs(left)) };
  }

  // les charges fixes pas encore retrouvées dans les dépenses ; celles dont le jour est passé ne sont plus « à venir »
  function chargesSay(p) {
    if (p.phase === 'passe' || !(p.pending > 0)) return [];
    const [y, m] = p.month.split('-').map(Number);
    const today = p.today || new Date().toLocaleDateString('sv');
    const past = p.phase !== 'en_cours' ? [] : p.charges.filter((c) => !c.paid && `${p.month}-${String(Math.min(c.day, new Date(y, m, 0).getDate())).padStart(2, '0')}` < today);
    const late = past.reduce((n, c) => n + Math.round(c.amount * 100), 0) / 100;
    const next = Math.round((p.pending - late) * 100) / 100;
    return [
      next > 0 && `${euro(next)} de charges fixes encore à venir, déjà mises de côté`,
      past.length === 1 && `${past[0].name}, prévue le ${past[0].day === 1 ? '1er' : past[0].day} : pas retrouvée dans tes dépenses. Ses ${euro(late)} restent de côté.`,
      past.length > 1 && `${past.length} charges fixes prévues avant aujourd'hui : pas retrouvées dans tes dépenses (${past.map((c) => c.name).join(', ')}). Leurs ${euro(late)} restent de côté.`,
    ];
  }

  /** Ce qu'il reste, l'épargne et le bouton, pour la colonne du mois. p : GET /api/money/plan ; budget : celui du mois. */
  function planHtml(p, readonly, budget) {
    if (!p) return '';
    const left = leftOf(p, budget);
    const what = left?.from === 'budget' ? 'de budget ' : '';
    const big = !left ? '' : `<p><b class="c-num">${esc(left.amount)}</b> ${left.over ? `de plus que ${what ? 'tes budgets' : 'prévu'}` : p.phase === 'passe' ? `${what}pas dépensés` : `${what}à dépenser${p.phase === 'futur' ? '' : ' d\'ici la fin du mois'}`}</p>`;
    const alone = big && `<div class="mo-plan">${big}</div>`;
    if (p.old) return alone;
    const button = (label) => (readonly ? '' : `<button type="button" class="c-b" data-mo="plan" data-k="plan">${icon('cal')}${label}</button>`);
    if (p.source === 'aucun') return p.phase === 'passe' || readonly ? alone : `<div class="mo-plan">${big}<p class="mo-hint">Avec tes revenus, ton épargne et tes charges fixes, tu vois ce qu'il te reste chaque jour.</p>${button('Préparer le mois')}</div>`;
    const lines = [
      left?.from !== 'plan' && 'Donne tes revenus attendus pour voir ce qu\'il te reste en tout.',
      left?.week && `Cette semaine ${left.week}, aujourd'hui ${left.day}`,
      ...chargesSay(p),
      p.goal > 0 && (p.phase !== 'passe' ? `Épargne prévue : ${euro(p.goal)}` : p.received > 0 ? `Épargne : ${euro(p.saved)}, pour ${euro(p.goal)} prévus` : `Épargne prévue : ${euro(p.goal)}. Tes revenus de ce mois ne sont pas notés : l'épargne réelle n'est pas connue.`),
    ].filter(Boolean);
    return `<div class="mo-plan">${big}${lines.map((t) => `<p class="mo-hint">${esc(t)}</p>`).join('')}${button('Préparer le mois')}</div>`;
  }

  const FIELDS = ['name', 'amount', 'day', 'category'];
  const valuesOf = (p) => ({ income: typedOf(p.income), savings: p.savings ? typedOf(p.savings) : '', charges: p.charges.map((c) => ({ id: c.id, name: c.name, amount: typedOf(c.amount), day: String(c.day), category: c.category || '', paid: c.paid, actual: c.actual })) });
  const bare = (v) => JSON.stringify([v.income, v.savings, v.charges.map((c) => [c.id, ...FIELDS.map((k) => c[k])])]);

  /** host : { post, say, toast, saved() } → { draw(plan, categories, readonly) } */
  function mount(el, host) {
    const drafts = new Map(); // mois → { base, was, v, error, at, busy } ; at : { field, i }, la case que l'erreur vise
    let plan = null;
    let cats = [];
    let locked = false;
    let shown = '';
    const now = () => plan && drafts.get(plan.month);
    const dirty = (d) => bare(d.v) !== d.was;
    const fresh = (p) => { const v = valuesOf(p); return { base: p.rev, was: bare(v), v, error: '', at: null, busy: false }; };

    // ce qu'il resterait : une charge déjà passée compte pour ce qu'elle a coûté
    function left(v) {
      const income = readAmount(v.income);
      if (income == null) return 'Avec tes revenus attendus, tu verras ici ce qu\'il te reste.';
      const n = v.charges.reduce((s, c) => s + (c.paid ? c.actual : readAmount(c.amount) || 0), readAmount(v.savings) || 0);
      const rest = Math.round((income - n) * 100) / 100;
      return rest < 0 ? `Il manque ${euro(-rest)} : épargne et charges dépassent tes revenus.` : `Il te reste ${euro(rest)} à dépenser dans le mois.`;
    }
    function render() {
      const d = now();
      if (!d) { el.innerHTML = ''; return; }
      const f = el.contains(document.activeElement) ? document.activeElement : null;
      const back = f && { k: f.dataset.k, from: f.selectionStart ?? null, to: f.selectionEnd ?? null };
      const { v } = d;
      const say = d.error ? `<div class="c-say bad" id="moPlanBad" role="alert">${icon('warn')}<span>${esc(d.error)}</span></div>` : '';
      const bad = (k, i) => (d.at && d.at.field === k && d.at.i === i ? 'aria-invalid="true" aria-describedby="moPlanBad"' : '');
      const top = d.at && d.at.i === undefined; // l'erreur vise les revenus ou l'épargne
      const field = (k, label, more, cls = '') => `<label class="c-fld ${cls}">${label}<input class="c-in" name="${k}" data-k="p-${k}" value="${esc(v[k])}" autocomplete="off" ${more} ${bad(k)}></label>`;
      const charge = (c, i) => {
        const sub = (k, label, more, cls = '') => `<label class="c-fld ${cls}">${label}<input class="c-in" name="${k}" data-i="${i}" data-k="p-${k}-${i}" value="${esc(c[k])}" autocomplete="off" ${more} ${bad(k, i)}></label>`;
        return `<li class="mo-charge" role="group" aria-label="${esc(c.name || 'Nouvelle charge fixe')}">${sub('name', 'Nom', 'maxlength="40"', 'mo-wide')}${sub('amount', 'Montant', 'inputmode="decimal" maxlength="12"')}${sub('day', 'Jour du mois', 'inputmode="numeric" maxlength="2"')}${d.at?.i === i ? say : ''}
          <label class="c-fld mo-wide">Catégorie<select class="c-in" name="category" data-i="${i}" data-k="p-category-${i}"><option value="">Aucune</option>${cats.filter((x) => x.kind === 'spend').map((x) => `<option value="${esc(x.name)}"${x.name === c.category ? ' selected' : ''}>${esc((x.icon ? x.icon + ' ' : '') + x.name)}</option>`).join('')}</select></label>
          <div class="mo-charge-end mo-wide">${c.paid ? `<span class="mo-fact">${icon('check')}Déjà passée : ${esc(euro(c.actual))}</span>` : ''}<button type="button" class="c-b text" data-mp="less" data-i="${i}" data-k="p-less-${i}" aria-label="Retirer ${esc(c.name || 'cette charge')}">Retirer</button></div></li>`;
      };
      const name = nameOf(plan.month);
      el.innerHTML = `<p class="mo-hint">${plan.phase === 'passe' ? `${esc(name.charAt(0).toUpperCase() + name.slice(1))} est fini : ce réglage ne change que ce mois.` : `${plan.source === 'reprise' ? `Repris de ${esc(nameOf(plan.from))}. ` : ''}Vaut pour ${esc(name)} et les mois suivants.`}</p>
        <fieldset${locked || d.busy ? ' disabled' : ''}><legend class="c-sr">Préparer le mois</legend>
          ${field('income', 'Revenus attendus', 'inputmode="decimal" maxlength="12"')}${field('savings', 'Épargne prévue', 'inputmode="decimal" maxlength="12"')}${top ? say : ''}
          <h3 class="mo-wide">Charges fixes</h3>${v.charges.length ? `<ul class="mo-wide">${v.charges.map(charge).join('')}</ul>` : '<p class="mo-hint mo-wide">Loyer, forfait, abonnement : ce qui part chaque mois.</p>'}
          <button type="button" class="c-b mo-wide mo-more-charge" data-mp="more" data-k="p-more">${icon('plus')}Ajouter une charge fixe</button></fieldset>
        <p class="mo-left" role="status">${esc(left(v))}</p>
        ${d.at ? '' : say}
        ${locked ? '' : `<div class="mo-acts"><button type="button" class="c-b main" data-mp="save" data-k="p-save"${d.busy || !dirty(d) ? ' disabled' : ''}>${d.busy ? '<span class="c-spin"></span>Enregistrement…' : 'Enregistrer'}</button><button type="button" class="c-b text" data-mp="reset" data-k="p-reset"${dirty(d) && !d.busy ? '' : ' hidden'}>Annuler</button></div>`}`;
      if (back) focus(back.k, back);
    }
    function focus(k, { from = null, to = null } = {}) {
      const x = [...el.querySelectorAll('[data-k]')].find((b) => b.dataset.k === k && !b.disabled);
      if (!x) return;
      x.focus({ preventScroll: from != null });
      if (from == null && x.matches('[aria-invalid="true"]')) (x.closest('.mo-charge') || x).scrollIntoView({ block: 'center' });
      if (from != null && x.matches('input')) x.setSelectionRange(from, to);
    }
    async function save() {
      const { month } = plan;
      const d = now();
      Object.assign(d, { busy: true, error: '', at: null });
      render();
      try {
        const p = await host.post('/api/money/plan', { month, base: d.base, income: d.v.income, savings: d.v.savings, charges: d.v.charges.map((c) => ({ id: c.id, name: c.name, amount: c.amount, day: c.day, category: c.category })) });
        drafts.set(month, fresh(p));
        if (plan.month === month) plan = p;
        host.toast('Ton mois est prêt.', 2500);
      } catch (e) {
        Object.assign(d, { busy: false, error: host.say(e), at: e.data?.at || null });
        if (e.data?.current) d.base = e.data.current.rev; // dit à l'utilisateur ; un second clic garde sa version
      }
      if (!d.at) await host.saved(); // une case à corriger : rien n'est parti, rien à relire
      render();
      if (document.activeElement !== document.body) return;
      if (d.at && plan.month === month) focus(['p-' + d.at.field, ...(d.at.i === undefined ? [] : [d.at.i])].join('-'));
      else focus(d.error ? 'p-save' : 'p-income');
      if (d.error && !d.at) el.querySelector('#moPlanBad')?.scrollIntoView({ block: 'nearest' });
    }
    const acts = {
      save,
      reset() { drafts.set(plan.month, fresh(plan)); render(); focus('p-income'); },
      more() { const { charges } = now().v; charges.push({ name: '', amount: '', day: '', category: '' }); render(); focus(`p-name-${charges.length - 1}`); },
      less(i) { const d = now(); d.v.charges.splice(i, 1); if (d.at) Object.assign(d, { error: '', at: null }); render(); focus('p-more'); },
    };
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-mp]'); if (b && !b.disabled) acts[b.dataset.mp](Number(b.dataset.i)); });
    el.addEventListener('input', (e) => {
      const d = now();
      const f = e.target;
      if (!d || !f.name) return;
      if (f.dataset.i) d.v.charges[f.dataset.i][f.name] = f.value; else d.v[f.name] = f.value;
      if (d.at?.field === f.name && String(d.at.i ?? '') === (f.dataset.i ?? '')) { // il corrige : la marque s'en va, la saisie reste
        Object.assign(d, { error: '', at: null });
        f.removeAttribute('aria-invalid'); f.removeAttribute('aria-describedby');
        el.querySelector('#moPlanBad')?.remove();
      }
      const on = dirty(d);
      el.querySelector('[data-mp="save"]').disabled = !on;
      el.querySelector('[data-mp="reset"]').hidden = !on;
      el.querySelector('.mo-left').textContent = left(d.v);
    });
    return {
      draw(p, categories, lock) {
        if (!p) { plan = null; shown = ''; el.innerHTML = '<div class="mo-wait" aria-hidden="true"><i class="c-sk"></i><i class="c-sk"></i><i class="c-sk"></i></div>'; return; }
        const d = drafts.get(p.month);
        if (!d || (!dirty(d) && !d.busy)) drafts.set(p.month, fresh(p));
        plan = p;
        cats = categories || [];
        locked = lock;
        const key = JSON.stringify([p, cats, lock]);
        if (key === shown && el.firstElementChild) return; // rien de nouveau : la saisie et le focus ne bougent pas
        shown = key;
        render();
      },
    };
  }
  const api = { mount, planHtml, leftOf };
  if (inNode) module.exports = api;
  else root.CortexMoneyPlan = api;
})(typeof window !== 'undefined' ? window : globalThis);
