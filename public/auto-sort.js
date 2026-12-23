// « Trier tout seul ce qui est sûr » (lib/auto-sort.js, routes /api/auto-sort) : l'interrupteur, et ce que Cortex a fait
// seul, à annuler une chose à la fois ou tout d'un coup. Le même dans « À valider » et Réglages, PC et téléphone.
// mount(box, host, { report }) : host = { get, post, say(erreur) → texte, toast } de la page ; event(ev) : l'événement du
// serveur ; load() : relu à l'ouverture d'un écran. Styles dans public/css/components.css.
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const count = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const euros = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const KINDS = [['removed', 'Retiré de ton profil', 'doublon retiré', 'doublons retirés'], ['spend', 'Déjà dans Mes Dépenses', 'dépense déjà là', 'dépenses déjà là'],
    ['added', 'Ajouté à ton profil', 'fait ajouté', 'faits ajoutés'], ['dropped', 'Cartes écartées', 'carte écartée', 'cartes écartées']];

  // ce qui a été fait → le bilan ; rien : une chaîne vide
  function reportHtml(st, open) {
    const all = [...st.done.lines, ...st.done.spend.map((x) => ({ did: 'spend', text: `${x.merchant} · ${euros(x.amount)}`, why: `du ${x.date.split('-').reverse().join('/')}`, spend: x.key }))];
    const of = (did) => all.filter((x) => x.did === did);
    if (!all.length) return '';
    const line = (x) => `<li><span><b>${esc(x.text)}</b>${x.why ? `<small>${esc(x.why)}</small>` : ''}</span><button type="button" class="c-b text" data-auto-undo ${x.spend ? `data-spend="${esc(x.spend)}"` : `data-run="${esc(x.run)}" data-id="${esc(x.id)}"`} aria-label="Annuler : ${esc(x.text)}">Annuler</button></li>`;
    return `<details class="sort-run"${open ? ' open' : ''}><summary>Rangé : ${KINDS.filter(([k]) => of(k).length).map(([k, , one, many]) => count(of(k).length, one, many)).join(', ')}</summary>
      ${KINDS.filter(([k]) => of(k).length).map(([k, title]) => `<h4>${title}</h4><ul>${of(k).map(line).join('')}</ul>`).join('')}
      <div class="c-row"><button type="button" class="c-b text" data-auto-all>Tout annuler</button><span class="c-grow"></span><button type="button" class="c-b text" data-auto-close>Vu</button></div></details>`;
  }

  const mounted = [];
  let last = null;
  function draw() {
    if (!last) return;
    for (const m of mounted) {
      m.sw.checked = last.on;
      m.sw.disabled = false;
      m.busy.textContent = last.running ? 'Tri en cours…' : '';
      if (!m.report) continue;
      const was = m.report.querySelector('details');
      const html = reportHtml(last, was?.open);
      if (m.report.dataset.was === html) continue;
      const focus = m.report.contains(document.activeElement);
      m.report.dataset.was = html;
      m.report.innerHTML = html;
      if (focus) (m.report.querySelector('summary') || m.sw).focus();
    }
  }
  // un état plus vieux que celui à l'écran (une réponse arrivée après l'événement qui la suit) est ignoré
  function take(st) { if (st?.done && !(last && st.rev < last.rev)) { last = st; draw(); } }

  function mount(box, host, { report = true } = {}) {
    box.classList.add('as-box');
    box.innerHTML = `<label class="as-row"><span class="c-grow"><b>Trier tout seul ce qui est sûr</b><small>Il ajoute les faits prouvés à ton profil, retire les doublons, range les dépenses déjà notées. Il n'en envoie aucune. Tout s'annule.</small><small class="as-busy" role="status"></small></span><input type="checkbox" class="c-sw" role="switch" data-auto-on disabled></label>${report ? '<div class="as-report"></div>' : ''}`;
    const m = { host, sw: box.querySelector('[data-auto-on]'), busy: box.querySelector('.as-busy'), report: box.querySelector('.as-report') };
    mounted.push(m);
    const ask = async (path, body) => {
      try { const r = await host.post(path, body); take(r); return r; } catch (e) { host.toast(host.say(e)); draw(); return null; }
    };
    m.sw.addEventListener('change', () => { ask('/api/auto-sort', { on: m.sw.checked }); });
    m.report?.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.hasAttribute('data-auto-close')) { ask('/api/auto-sort/close', {}); return; }
      b.disabled = true;
      const r = await ask('/api/auto-sort/undo', b.hasAttribute('data-auto-all') ? { all: true } : b.dataset.spend ? { spend: b.dataset.spend } : { run: b.dataset.run, id: b.dataset.id });
      b.disabled = false;
      if (r) host.toast(r.gone ? `${count(r.gone, 'chose a changé', 'choses ont changé')} depuis : laissée telle quelle` : 'Annulé : Cortex n\'y touchera plus tout seul');
    });
    draw();
    return load(host);
  }
  async function load(host = mounted[0]?.host) {
    if (host) try { take(await host.get('/api/auto-sort')); } catch { /* serveur plus ancien : l'interrupteur reste grisé */ }
  }

  root.CortexAutoSort = { mount, load, event: take, reportHtml };
  if (typeof module !== 'undefined') module.exports = root.CortexAutoSort;
})(typeof window !== 'undefined' ? window : globalThis);
