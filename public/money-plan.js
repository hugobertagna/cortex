// « Préparer le mois » de l'onglet « Dépenses » (public/money-view.js) : revenus attendus, épargne prévue, charges fixes ; et ce
// qu'il reste à dépenser (`planHtml`, dans la colonne du mois). GET / POST /api/money/plan (lib/money.js) : le kakeibo de Mes
// Dépenses, qui fait tous les calculs ; seule la ligne « il te resterait » d'une saisie pas encore enregistrée se compte ici.
// - Rien ne part sans un clic sur « Enregistrer » ; ce qui est tapé est gardé par mois.
(function (root) {
  'use strict';
  const { icon } = root.CortexIcons;
  const { readAmount } = root.CortexSpendParse;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: Number.isInteger(Number(v)) ? 0 : 2 });
  const whole = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const down = (v) => whole(Math.max(0, Math.floor(v))); // jamais plus que la réalité
  const typedOf = (v) => (v == null ? '' : (Number.isInteger(v) ? String(v) : v.toFixed(2)).replace('.', ','));
  const nameOf = (mo) => { const [y, m] = mo.split('-').map(Number); return new Date(y, m - 1, 1, 12).toLocaleDateString('fr-FR', { month: 'long' }); };

  /** Ce qu'il reste, l'épargne et le bouton, pour la colonne du mois. p : GET /api/money/plan. */
  function planHtml(p, readonly) {
    if (!p || p.old) return '';
    const button = (label) => (readonly ? '' : `<button type="button" class="c-b" data-mo="plan" data-k="plan">${icon('cal')}${label}</button>`);
    if (p.source === 'aucun') return p.phase === 'passe' || readonly ? '' : `<div class="mo-plan"><p class="mo-hint">Avec tes revenus, ton épargne et tes charges fixes, tu vois ce qu'il te reste chaque jour.</p>${button('Préparer le mois')}</div>`;
    const m = p.remaining.month;
    const big = !m ? '<p class="mo-hint">Donne tes revenus attendus pour voir ce qu\'il te reste.</p>'
      : m.left < 0 ? `<p><b class="c-num">${esc(whole(Math.round(-m.left)))}</b> de plus que prévu</p>`
        : `<p><b class="c-num">${esc(down(m.left))}</b> ${p.phase === 'passe' ? 'pas dépensés' : `à dépenser${p.phase === 'futur' ? '' : ' d\'ici la fin du mois'}`}</p>`;
    const lines = [
      p.remaining.week && p.remaining.day && `Cette semaine ${down(p.remaining.week.left)}, aujourd'hui ${down(p.remaining.day.left)}`,
      p.phase !== 'passe' && p.pending > 0 && `${euro(p.pending)} de charges fixes encore à venir, déjà mises de côté`,
      p.goal > 0 && (p.phase !== 'passe' ? `Épargne prévue : ${euro(p.goal)}` : p.received > 0 ? `Épargne : ${euro(p.saved)}, pour ${euro(p.goal)} prévus` : `Épargne prévue : ${euro(p.goal)}. Tes revenus de ce mois ne sont pas notés : l'épargne réelle n'est pas connue.`),
    ].filter(Boolean);
    return `<div class="mo-plan">${big}${lines.map((t) => `<p class="mo-hint">${esc(t)}</p>`).join('')}${button('Préparer le mois')}</div>`;
  }

  const FIELDS = ['name', 'amount', 'day', 'category'];
  const valuesOf = (p) => ({ income: typedOf(p.income), savings: p.savings ? typedOf(p.savings) : '', charges: p.charges.map((c) => ({ id: c.id, name: c.name, amount: typedOf(c.amount), day: String(c.day), category: c.category || '', paid: c.paid, actual: c.actual })) });
  const bare = (v) => JSON.stringify([v.income, v.savings, v.charges.map((c) => [c.id, ...FIELDS.map((k) => c[k])])]);

  /** host : { post, say, toast, saved() } → { draw(plan, categories, readonly) } */
  function mount(el, host) {
    const drafts = new Map(); // mois → { base, was, v, error, busy }
    let plan = null;
    let cats = [];
    let locked = false;
    let shown = '';
    const now = () => plan && drafts.get(plan.month);
    const dirty = (d) => bare(d.v) !== d.was;
    const fresh = (p) => { const v = valuesOf(p); return { base: p.rev, was: bare(v), v, error: '', busy: false }; };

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
      const field = (k, label, more, cls = '') => `<label class="c-fld ${cls}">${label}<input class="c-in" name="${k}" data-k="p-${k}" value="${esc(v[k])}" autocomplete="off" ${more}></label>`;
      const charge = (c, i) => {
        const sub = (k, label, more, cls = '') => `<label class="c-fld ${cls}">${label}<input class="c-in" name="${k}" data-i="${i}" data-k="p-${k}-${i}" value="${esc(c[k])}" autocomplete="off" ${more}></label>`;
        return `<li class="mo-charge" role="group" aria-label="${esc(c.name || 'Nouvelle charge fixe')}">${sub('name', 'Nom', 'maxlength="40"', 'mo-wide')}${sub('amount', 'Montant', 'inputmode="decimal" maxlength="12"')}${sub('day', 'Jour du mois', 'inputmode="numeric" maxlength="2"')}
          <label class="c-fld mo-wide">Catégorie<select class="c-in" name="category" data-i="${i}" data-k="p-category-${i}"><option value="">Aucune</option>${cats.filter((x) => x.kind === 'spend').map((x) => `<option value="${esc(x.name)}"${x.name === c.category ? ' selected' : ''}>${esc((x.icon ? x.icon + ' ' : '') + x.name)}</option>`).join('')}</select></label>
          <div class="mo-charge-end mo-wide">${c.paid ? `<span class="mo-fact">${icon('check')}Déjà passée : ${esc(euro(c.actual))}</span>` : ''}<button type="button" class="c-b text" data-mp="less" data-i="${i}" data-k="p-less-${i}" aria-label="Retirer ${esc(c.name || 'cette charge')}">Retirer</button></div></li>`;
      };
      const name = nameOf(plan.month);
      el.innerHTML = `<p class="mo-hint">${plan.phase === 'passe' ? `${esc(name.charAt(0).toUpperCase() + name.slice(1))} est fini : ce réglage ne change que ce mois.` : `${plan.source === 'reprise' ? `Repris de ${esc(nameOf(plan.from))}. ` : ''}Vaut pour ${esc(name)} et les mois suivants.`}</p>
        <fieldset${locked || d.busy ? ' disabled' : ''}><legend class="c-sr">Préparer le mois</legend>
          ${field('income', 'Revenus attendus', 'inputmode="decimal" maxlength="12"')}${field('savings', 'Épargne prévue', 'inputmode="decimal" maxlength="12"')}
          <h3 class="mo-wide">Charges fixes</h3>${v.charges.length ? `<ul class="mo-wide">${v.charges.map(charge).join('')}</ul>` : '<p class="mo-hint mo-wide">Loyer, forfait, abonnement : ce qui part chaque mois.</p>'}
          <button type="button" class="c-b mo-wide mo-more-charge" data-mp="more" data-k="p-more">${icon('plus')}Ajouter une charge fixe</button></fieldset>
        <p class="mo-left" role="status">${esc(left(v))}</p>
        <div role="alert">${d.error ? `<div class="c-say bad">${icon('warn')}<span>${esc(d.error)}</span></div>` : ''}</div>
        ${locked ? '' : `<div class="mo-acts"><button type="button" class="c-b main" data-mp="save" data-k="p-save"${d.busy || !dirty(d) ? ' disabled' : ''}>${d.busy ? '<span class="c-spin"></span>Enregistrement…' : 'Enregistrer'}</button><button type="button" class="c-b text" data-mp="reset" data-k="p-reset"${dirty(d) && !d.busy ? '' : ' hidden'}>Annuler</button></div>`}`;
      if (back) focus(back.k, back);
    }
    function focus(k, { from = null, to = null } = {}) {
      const x = [...el.querySelectorAll('[data-k]')].find((b) => b.dataset.k === k && !b.disabled);
      if (!x) return;
      x.focus({ preventScroll: from != null });
      if (from != null && x.matches('input')) x.setSelectionRange(from, to);
    }
    async function save() {
      const { month } = plan;
      const d = now();
      Object.assign(d, { busy: true, error: '' });
      render();
      try {
        const p = await host.post('/api/money/plan', { month, base: d.base, income: d.v.income, savings: d.v.savings, charges: d.v.charges.map((c) => ({ id: c.id, name: c.name, amount: c.amount, day: c.day, category: c.category })) });
        drafts.set(month, fresh(p));
        if (plan.month === month) plan = p;
        host.toast('Ton mois est prêt.', 2500);
      } catch (e) {
        Object.assign(d, { busy: false, error: host.say(e) });
        if (e.data?.current) d.base = e.data.current.rev; // dit à l'utilisateur ; un second clic garde sa version
      }
      await host.saved();
      render();
      if (document.activeElement === document.body) focus(d.error ? 'p-save' : 'p-income');
    }
    const acts = {
      save,
      reset() { drafts.set(plan.month, fresh(plan)); render(); focus('p-income'); },
      more() { const { charges } = now().v; charges.push({ name: '', amount: '', day: '', category: '' }); render(); focus(`p-name-${charges.length - 1}`); },
      less(i) { now().v.charges.splice(i, 1); render(); focus('p-more'); },
    };
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-mp]'); if (b && !b.disabled) acts[b.dataset.mp](Number(b.dataset.i)); });
    el.addEventListener('input', (e) => {
      const d = now();
      const f = e.target;
      if (!d || !f.name) return;
      if (f.dataset.i) d.v.charges[f.dataset.i][f.name] = f.value; else d.v[f.name] = f.value;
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
  root.CortexMoneyPlan = { mount, planHtml };
})(window);
