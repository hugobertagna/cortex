// « Ajouter tout seul les paiements sûrs » (lib/auto-add.js, routes /api/auto-add) : l'interrupteur dans Réglages, avec la semaine ; et, dans
// Argent, une ligne pour aujourd'hui ou hier (« 3 paiements ajoutés, 24,60 € »), à déplier, avec « Annuler » pour chacun. Le même sur PC et téléphone.
// mount(box, host) : l'interrupteur ; line(box, host) : la ligne d'Argent. host = { get, post, say(erreur) → texte, toast, prefs?() } ;
// load() : relu à l'événement `auto-add` et à l'ouverture. Styles : `.as-…` et `.sort-run` de public/css/components.css.
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euros = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const ago = (now, n) => { const d = new Date(now); d.setHours(12); d.setDate(d.getDate() - n); return ymd(d); };
  /** Le jour d'un ajout : « Aujourd'hui », « Hier », « Lundi 3 mars » */
  function dayName(day, now) {
    if (day === ago(now, 0)) return 'Aujourd\'hui';
    if (day === ago(now, 1)) return 'Hier';
    const t = new Date(day + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    return t[0].toUpperCase() + t.slice(1);
  }
  const said = (d) => `${d.n} paiement${d.n > 1 ? 's' : ''} ajouté${d.n > 1 ? 's' : ''}, ${euros(d.cents / 100)}`;
  const paid = (day) => day.split('-').reverse().slice(0, 2).join('/');
  // changée depuis : Cortex ne la retire plus, et le dit au lieu d'offrir un bouton qui refuse
  const item = (x) => `<li><span><b>${esc(x.name)} · ${esc(euros(x.amount))}</b><small>${esc(x.category)}, payé le ${paid(x.date)}${x.changed ? '. Changée depuis : supprime-la dans « Dépenses »' : ''}</small></span>${x.changed ? '' : `<button type="button" class="c-b text" data-aa-undo="${esc(x.key)}" aria-label="Annuler : ${esc(x.name)}, ${esc(euros(x.amount))}">Annuler</button>`}</li>`;
  /** Un jour, à déplier ; open : déjà ouvert */
  const dayHtml = (d, now, open) => `<details class="sort-run aa-day" data-aa-day="${esc(d.day)}"${open ? ' open' : ''}><summary>${esc(dayName(d.day, now))} : ${esc(said(d))}</summary><ul>${d.items.map(item).join('')}</ul></details>`;
  /** La ligne d'Argent : aujourd'hui et hier, rien d'autre ; rien d'ajouté, rien d'écrit */
  const lineHtml = (st, now, open = new Set()) => (st.days || []).filter((d) => d.day >= ago(now, 1)).map((d) => dayHtml(d, now, open.has(d.day))).join('');

  const mounted = [];
  let last = null;
  let seq = 0;
  function put(box, html) {
    if (box.dataset.was === html) return;
    const focus = box.contains(document.activeElement);
    box.dataset.was = html;
    box.innerHTML = html;
    if (focus) box.querySelector('summary')?.focus();
  }
  function draw() {
    if (!last) return;
    for (const m of mounted) {
      const open = new Set([...m.out.querySelectorAll('details[open]')].map((d) => d.dataset.aaDay));
      if (m.sw) {
        m.sw.checked = last.on;
        m.sw.disabled = false;
        put(m.out, last.error ? `<p class="as-note">${esc(last.error)}</p>` : last.days.map((d) => dayHtml(d, Date.now(), open.has(d.day))).join('') || (last.on ? '<p class="as-note">Rien ajouté tout seul cette semaine.</p>' : ''));
      } else {
        put(m.out, lineHtml(last, Date.now(), open));
        m.out.hidden = !m.out.firstChild;
      }
    }
  }
  // un état plus vieux que celui à l'écran est ignoré
  function take(st) { if (st?.days && !(last && st.rev < last.rev)) { last = st; draw(); } }
  function wire(m) {
    mounted.push(m);
    m.out.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-aa-undo]');
      if (!b || b.disabled) return;
      b.disabled = true;
      try {
        take(await m.host.post('/api/auto-add/undo', { key: b.dataset.aaUndo }));
        m.host.toast('Retirée de Mes Dépenses. Cortex te redemandera pour ce magasin.');
      } catch (err) { b.disabled = false; m.host.toast(m.host.say(err)); load(); }
    });
    draw();
    return load(m.host);
  }
  function mount(box, host) {
    if (box.firstChild) return load(host);
    box.classList.add('as-box');
    box.innerHTML = '<label class="as-row"><span class="c-grow"><b>Ajouter tout seul les paiements sûrs</b><small>Un paiement par carte, dans un magasin que tu as déjà noté trois fois, toujours dans la même catégorie, jamais partagé, pour un montant habituel. Au moindre doute, Cortex te demande. Tout s\'annule.</small></span><input type="checkbox" class="c-sw" role="switch" data-aa-on disabled></label><div class="as-report"></div>';
    const m = { host, sw: box.querySelector('[data-aa-on]'), out: box.querySelector('.as-report') };
    m.sw.addEventListener('change', async () => {
      m.sw.disabled = true;
      try { take(await host.post('/api/auto-add', { on: m.sw.checked })); } catch (e) { host.toast(host.say(e)); }
      draw();
    });
    return wire(m);
  }
  function line(box, host) { box.classList.add('as-box'); box.hidden = true; return wire({ host, out: box }); }
  async function load(host = mounted[0]?.host) {
    if (!host) return;
    const n = ++seq;
    try { const st = await host.get('/api/auto-add'); if (n === seq) take(st); } catch { /* serveur plus ancien : l'interrupteur reste grisé */ }
  }

  root.CortexAutoAdd = { mount, line, load, lineHtml, dayHtml, dayName };
  if (typeof module !== 'undefined') module.exports = root.CortexAutoAdd;
})(typeof window !== 'undefined' ? window : globalThis);
