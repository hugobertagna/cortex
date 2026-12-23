// « Catégories et événements » de l'onglet « Dépenses » (public/money-view.js) : créer, renommer, donner un budget par mois.
// POST /api/money/category et /event (lib/money.js). Le même dessin sur le PC et le téléphone ; styles dans css/money.css.
// - Rien ne part sans un clic sur « Enregistrer » ou « Créer » ; ce qui est tapé reste après une erreur ou une relecture.
// - Les noms viennent de Mes Dépenses : toujours échappés.
(function (root) {
  'use strict';
  const { icon } = root.CortexIcons;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const round = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: Number.isInteger(Number(v)) ? 0 : 2 });

  /** host : { post, say, toast, saved() } → { draw(data, readonly), open(nom), back() : un formulaire ouvert s'est fermé } */
  function mount(el, host) {
    let data = null;
    let locked = false;
    let on = null; // { type: 'category' | 'event', id, base, v, error, busy }
    const listOf = (type) => (type === 'category' ? data?.categories : data?.events) || [];
    const itemOf = (x) => listOf(x.type).find((c) => c.id === x.id) || null;

    function form() {
      const c = on.id ? itemOf(on) : null;
      const cat = on.type === 'category';
      const budget = cat && (!c || c.kind === 'spend');
      const renamed = c && cat && c.used && on.v.name.trim() !== c.name;
      const field = (k, label, more, cls) => `<label class="c-fld ${cls}">${label}<input class="c-in" name="${k}" data-k="s-${k}" value="${esc(on.v[k])}" autocomplete="off" ${more}></label>`;
      return `<div class="mo-set-form"><fieldset${on.busy ? ' disabled' : ''}><legend class="c-sr">${c ? esc(c.name) : cat ? 'Nouvelle catégorie' : 'Nouvel événement'}</legend>
        ${field('icon', 'Icône', 'maxlength="8"', 'mo-set-icon')}${field('name', 'Nom', `maxlength="${cat ? 30 : 40}"${c?.fixed ? ' readonly' : ''}`, '')}
        ${budget ? field('budget', 'Budget par mois', 'inputmode="decimal" maxlength="12" placeholder="Aucun"', 'mo-wide') : ''}</fieldset>
        ${c?.fixed ? '<p class="mo-hint">Mes Dépenses a besoin de ce nom : il ne change pas.</p>' : `<p class="mo-hint mo-set-used"${renamed ? '' : ' hidden'}>${c?.used > 1 ? `Ses ${c.used} dépenses prendront` : 'Sa dépense prendra'} le nouveau nom.</p>`}
        <div role="alert">${on.error ? `<div class="c-say bad">${icon('warn')}<span>${esc(on.error)}</span></div>` : ''}</div>
        <div class="mo-set-acts"><button type="button" class="c-b main" data-ms="save" data-k="s-save"${on.busy ? ' disabled' : ''}>${on.busy ? '<span class="c-spin"></span>Enregistrement…' : c ? 'Enregistrer' : 'Créer'}</button><button type="button" class="c-b text" data-ms="cancel" data-k="s-cancel">Annuler</button></div></div>`;
    }
    function group(type, title, add) {
      const row = (c) => {
        const open = on?.type === type && on.id === c.id;
        const right = type === 'event' || c.kind !== 'spend' ? '' : c.budget == null ? '<small>Sans budget</small>' : `<span class="c-num">${esc(round(c.budget))}</span>`;
        return `<li><button type="button" class="mo-set" data-ms-type="${type}" data-ms-id="${esc(c.id)}" data-k="${type}:${esc(c.id)}" aria-expanded="${open}"${locked ? ' disabled' : ''}><span class="mo-set-ico" aria-hidden="true">${esc(c.icon)}</span><span class="mo-cat-name">${esc(c.name)}</span>${right}</button>${open ? form() : ''}</li>`;
      };
      const list = listOf(type);
      return `<section><h3>${title}</h3>${list.length ? `<ul>${list.map(row).join('')}</ul>` : ''}
        ${locked ? '' : on?.type === type && !on.id ? form() : `<button type="button" class="c-b" data-ms-type="${type}" data-ms-id="" data-k="${type}:">${icon('plus')}${add}</button>`}</section>`;
    }
    function render() {
      const f = el.contains(document.activeElement) ? document.activeElement : null;
      const back = f && { k: f.dataset.k, from: f.selectionStart ?? null, to: f.selectionEnd ?? null };
      el.innerHTML = group('category', 'Catégories', 'Nouvelle catégorie') + group('event', 'Événements', 'Nouvel événement');
      if (back) focus(back.k, back);
    }
    function focus(k, { from = null, to = null } = {}) {
      const x = [...el.querySelectorAll('[data-k]')].find((b) => b.dataset.k === k && !b.disabled);
      if (!x) return;
      x.focus({ preventScroll: true });
      if (from != null && x.matches('input')) x.setSelectionRange(from, to);
    }
    function open(type, id) {
      const c = id ? listOf(type).find((x) => x.id === id) : null;
      on = { type, id: c?.id || null, base: c?.rev, v: { name: c?.name || '', icon: c?.icon || '', budget: c?.budget == null ? '' : String(c.budget).replace('.', ',') }, error: '', busy: false };
      render();
      focus(c?.fixed ? 's-budget' : 's-name');
    }
    function close() {
      const k = `${on.type}:${on.id || ''}`;
      on = null;
      render();
      focus(k);
    }
    async function save() {
      const x = on;
      Object.assign(x, { busy: true, error: '' });
      render();
      try {
        await host.post('/api/money/' + x.type, { id: x.id, ...(x.type === 'category' ? { base: x.base, ...x.v } : { name: x.v.name, icon: x.v.icon }) });
        if (on === x) on = null;
        host.toast(x.id ? 'Enregistré dans Mes Dépenses.' : `« ${x.v.name.trim()} » est créé${x.type === 'category' ? 'e' : ''}.`, 2500);
      } catch (e) {
        Object.assign(x, { busy: false, error: host.say(e) });
      }
      await host.saved();
      if (x.error && x.id) x.base = itemOf(x)?.rev; // la version que l'écran montre maintenant
      render();
      if (document.activeElement === document.body) focus(on ? 's-save' : `${x.type}:${x.id || ''}`);
    }
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.ms === 'save') save();
      else if (b.dataset.ms === 'cancel' || b.getAttribute('aria-expanded') === 'true') close();
      else if (b.dataset.msType) open(b.dataset.msType, b.dataset.msId);
    });
    el.addEventListener('input', (e) => {
      if (!on || !(e.target.name in on.v)) return;
      on.v[e.target.name] = e.target.value;
      const c = itemOf(on);
      const used = el.querySelector('.mo-set-used');
      if (used) used.hidden = !(c?.used && on.v.name.trim() !== c.name);
    });
    return {
      draw(d, lock) { data = d; locked = lock; render(); },
      open(name) { const c = listOf('category').find((x) => x.name === name); if (c && !on?.busy && !locked) open('category', c.id); },
      back() { if (!on || on.busy) return false; close(); return true; },
    };
  }
  root.CortexMoneySets = { mount };
})(window);
