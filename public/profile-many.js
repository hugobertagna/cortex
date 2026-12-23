// « Retirer plusieurs » (« À valider », PC et téléphone) : les lignes du profil en double, celle qui part et celle qui reste
// côte à côte, une case chacune, un seul bouton qui dit combien partent. Rien ne part sans ce clic (lib/profile-sort.js,
// routes /api/profile/removals et /remove) ; le bilan annule une ligne ou tout.
// - Tout est coché d'avance, sauf ce que Cortex voit changer un fait (un montant, un nom, une négation, une personne) et la
//   ligne qui reste pour une autre cochée : jamais les deux d'une paire.
// Tout le texte est échappé. Styles : ceux d'« Envoyer plusieurs » (.sb-*), et .pm-* dans public/css/spending.css.
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const { icon } = node ? require('./icons') : root.CortexIcons;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lines = (n) => `${n} ligne${n > 1 ? 's' : ''}`;
  const newId = () => 'lot-' + [...root.crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, '0')).join('');

  // pourquoi une ligne ne peut pas partir avec celles déjà cochées, ou rien
  function blocked(row, checked) {
    if (checked.some((r) => r !== row && r.k === row.g)) return 'Elle reste pour une autre ligne cochée';
    return checked.some((r) => r !== row && r.g === row.k) ? 'La ligne gardée est cochée pour partir' : '';
  }
  // les coches de départ : dans l'ordre, sans jamais prendre une ligne qui sert de raison
  function first(rows) {
    const out = [];
    for (const r of rows) if (!r.look && !blocked(r, out)) out.push(r);
    return out;
  }
  function summary(run) {
    const n = (did) => run.items.filter((x) => x.did === did).length;
    return [n('removed') ? `${lines(n('removed'))} retirée${n('removed') > 1 ? 's' : ''}` : 'Aucune ligne retirée', n('left') && `${n('left')} laissée${n('left') > 1 ? 's' : ''}`].filter(Boolean).join(', ');
  }

  // host : { get, post, say(erreur) → français, toast(texte), onState() : le texte d'entrée a pu changer }
  function mount(box, host) {
    box.classList.add('sb');
    box.innerHTML = `<div class="sb-top"></div><div class="sb-live" role="status"></div><div class="sb-list"></div>
      <div class="sb-foot"><p class="sb-note">Tout s'annule dans le bilan, une ligne ou toutes.</p><div class="sb-acts"><span class="c-grow"></span><button type="button" class="c-b main" data-pm-go></button></div></div>`;
    const $ = (s) => box.querySelector(s);
    const top = $('.sb-top');
    const listBox = $('.sb-list');
    const go = $('[data-pm-go]');
    let data = null;
    let on = new Map(); // carte → cochée
    const home = new Map(); // carte → son groupe : une ligne ne saute pas quand on la coche
    let id = null; // un clic dont la réponse n'est pas arrivée : le même numéro au prochain essai
    let busy = false;
    let seq = 0;
    const live = (t) => { $('.sb-live').textContent = t; };
    const rows = () => data?.rows || [];
    const checked = () => rows().filter((r) => on.get(r.id));

    function meet() {
      // ce qui arrive après l'ouverture n'est jamais coché tout seul
      const ready = home.size || on.size ? [] : first(rows());
      for (const r of rows()) {
        if (!on.has(r.id)) on.set(r.id, ready.includes(r));
        if (!home.has(r.id)) home.set(r.id, on.get(r.id) ? 'ready' : 'look');
      }
    }
    const lost = (r) => r.lost.filter((w) => !(r.look || '').includes(`« ${w} »`)); // pas dit deux fois
    const rowHtml = (r) => `<li class="pm-row" data-r="${esc(r.id)}"><label><input type="checkbox" class="c-ck"><span class="pm-pair">
      <span class="pm-l"><small>Part</small><span class="pm-gone">${esc(r.gone)}</span></span>
      <span class="pm-l"><small>Reste</small><span class="pm-kept">${esc(r.kept)}</span></span>
      <small class="pm-where">${esc(r.where === r.keptWhere ? r.where : `${r.where} ; reste dans ${r.keptWhere}`)}</small>
      ${lost(r).length ? `<small class="pm-lost">Pas dans l'autre : ${esc(lost(r).join(', '))}</small>` : ''}<small class="pm-why"></small></span></label></li>`;
    function reportHtml(run, open) {
      const gone = run.items.filter((x) => x.did === 'removed');
      const left = run.items.filter((x) => x.did === 'left');
      return `<div class="sb-report pm-report" data-run="${esc(run.id)}" tabindex="-1"><div class="c-say${left.length ? '' : ' ok'}">${icon(left.length ? 'warn' : 'check')}<div class="c-grow"><b>${esc(summary(run))}.</b>
        ${left.length ? `<ul>${left.map((x) => `<li><b>${esc(x.text)}</b> : ${esc(x.why)}.</li>`).join('')}</ul>` : ''}
        ${gone.length ? `<details${open ? ' open' : ''}><summary>Voir ce qui est parti</summary><ul class="pm-gones">${gone.map((x) => `<li><span class="c-grow">${esc(x.text)}</span><button type="button" class="c-b text" data-pm-undo data-item="${esc(x.id)}" aria-label="Annuler : ${esc(x.text)}">Annuler</button></li>`).join('')}</ul></details>` : ''}
        <div class="c-row">${gone.length ? '<button type="button" class="c-b" data-pm-undo>Tout annuler</button>' : ''}<button type="button" class="c-b" data-pm-seen>Vu</button></div></div></div></div>`;
    }
    function paint() {
      const c = checked();
      for (const li of box.querySelectorAll('.pm-row')) {
        const r = rows().find((x) => x.id === li.dataset.r);
        const stop = blocked(r, c);
        const ck = li.querySelector('.c-ck');
        ck.checked = Boolean(on.get(r.id));
        ck.disabled = busy || Boolean(stop && !ck.checked);
        const why = stop || r.look || '';
        const el = li.querySelector('.pm-why');
        const text = why && why[0].toUpperCase() + why.slice(1);
        if (el.textContent !== text) el.textContent = text;
      }
      go.textContent = busy ? 'Retrait…' : c.length ? `Retirer ${lines(c.length)}` : 'Rien de coché';
      go.disabled = busy || !c.length;
      const all = $('[data-pm-all]');
      if (all) { all.disabled = busy; all.textContent = group('ready').every((r) => on.get(r.id) || blocked(r, c)) ? 'Tout décocher' : 'Tout cocher'; }
      $('.sb-foot').hidden = !rows().length;
    }
    const group = (g) => rows().filter((r) => home.get(r.id) === g);
    function draw() {
      meet();
      const groups = [['ready', 'À retirer'], ['look', 'À regarder d\'abord']].filter(([g]) => group(g).length);
      const html = groups.map(([g, title]) => `<section><div class="sb-head"><h3>${title}</h3><span class="c-grow"></span>${g === 'ready' ? '<button type="button" class="c-b text" data-pm-all></button>' : ''}</div><ul>${group(g).map(rowHtml).join('')}</ul></section>`).join('');
      if (listBox.dataset.was !== html) {
        // la case qui avait le focus le garde
        const had = document.activeElement?.closest?.('.pm-row')?.dataset.r;
        listBox.dataset.was = html;
        listBox.innerHTML = html;
        if (had) [...listBox.querySelectorAll('.pm-row')].find((x) => x.dataset.r === had)?.querySelector('.c-ck').focus({ preventScroll: true });
      }
      const open = new Set([...top.querySelectorAll('.pm-report')].filter((x) => x.querySelector('details')?.open).map((x) => x.dataset.run));
      const aside = data?.aside || 0;
      const t = (data?.runs || []).map((r) => reportHtml(r, open.has(r.id))).join('')
        + (!rows().length && !data?.runs?.length ? `<div class="c-void">${icon('check')}<b>${data ? 'Rien à retirer' : 'Lecture…'}</b><p>${data ? 'Aucune ligne de ton profil n\'attend.' : ''}</p></div>` : '')
        + (aside ? `<p class="sb-aside">${aside > 1 ? `${aside} autres lignes gardent leur carte` : 'Une autre ligne garde sa carte'} : pas de seconde ligne à montrer.</p>` : '');
      if (top.dataset.was !== t) { top.dataset.was = t; top.innerHTML = t; }
      paint();
      host.onState?.();
    }
    function take(st) { if (Array.isArray(st?.rows)) { data = st; draw(); } }
    async function load() {
      const mine = ++seq;
      try { const st = await host.get('/api/profile/removals'); if (mine === seq && !busy) take(st); } catch { /* serveur plus ancien, ou absent : dit au clic */ }
    }
    async function remove() {
      const c = checked();
      if (!c.length || busy) return;
      busy = true;
      seq++; // une lecture demandée avant ce clic ne le recouvre pas
      id = id || newId();
      live('');
      paint();
      let st = null;
      try { st = await host.post('/api/profile/remove', { id, rows: c.map((r) => ({ id: r.id, gone: r.gone, kept: r.kept })) }); } catch (e) {
        // pas de réponse : c'est peut-être fait ; le même numéro ne retire jamais deux fois
        if (e.status) { id = null; live(host.say(e)); } else {
          try { st = await host.get('/api/profile/removals'); } catch { /* dit dessous */ }
          if (!st?.runs?.some((r) => r.id === id)) { st = null; live('Cortex n\'a pas répondu. Réessaie : rien ne sera retiré deux fois.'); }
        }
      }
      busy = false;
      if (!st) { paint(); return; }
      id = null;
      take(st);
      $('.pm-report')?.focus({ preventScroll: true });
      top.scrollIntoView({ block: 'nearest' });
    }
    async function answer(b) {
      const run = b.closest('[data-run]').dataset.run;
      const undo = b.hasAttribute('data-pm-undo');
      b.disabled = true;
      try {
        const r = await host.post(undo ? '/api/profile/sort/undo' : '/api/profile/sort/close', { run, item: b.dataset.item });
        if (undo) host.toast(r.gone ? 'Sa note n\'est plus là : rien n\'a été remis' : 'Remis dans ton profil. Cortex ne le proposera plus.');
      } catch (e) { live(host.say(e)); }
      b.disabled = false;
      await load();
      (document.activeElement && document.activeElement !== document.body ? null : box.querySelector('.pm-report') || go)?.focus({ preventScroll: true });
    }
    box.addEventListener('change', (e) => {
      const r = e.target.closest('.pm-row');
      if (r) { on.set(r.dataset.r, e.target.checked); live(''); paint(); }
    });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b === go) remove();
      else if (b.hasAttribute('data-pm-undo') || b.hasAttribute('data-pm-seen')) answer(b);
      else if (b.hasAttribute('data-pm-all')) {
        const yes = b.textContent === 'Tout cocher';
        for (const r of group('ready')) on.set(r.id, yes && (on.get(r.id) || !blocked(r, checked())));
        paint();
      }
    });
    draw();
    return {
      load,
      // le texte du bouton qui ouvre la liste, ou rien
      entry: () => (rows().length > 1 ? `Retirer plusieurs (${rows().length})` : data?.runs?.length ? `Bilan : ${summary(data.runs[0])}` : ''),
      // les coches, gardées par le téléphone quand la session finit
      save: () => ({ on: [...on], id }),
      restore(v) { on = new Map(v.on); id = v.id || null; home.clear(); draw(); },
    };
  }

  const api = { mount, blocked, first, summary };
  if (node) module.exports = api;
  else root.CortexProfileMany = api;
})(typeof window !== 'undefined' ? window : globalThis);
