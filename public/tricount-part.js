// « Quand un ami paie, ma part compte » (lib/tricount-cards.js, routes /api/tricount/part et /lost), le même sur le PC et le téléphone :
// - mount(box, host) : le choix, dans Réglages : quand je rembourse (d'office), ou tout de suite ; et s'il veut être demandé pour une part
//   réglée sans virement (d'office, non) ;
// - questions(host) : une part réglée sans virement, donc comptée nulle part, est une question dans la pile des cartes ({ key, sig, draw() }) :
//   « Ajouter » (nom, date, catégorie, puis un second clic) ou « Ne pas la compter ». `hold` : un achat payé pour tous la compte
//   peut-être déjà, à dire d'abord ; `over` : comptée deux fois, avec « Corriger ma part ». lost(box, host) : ce qui n'attend pas
//   de réponse ici, la carte d'un achat la donne déjà (`hold.card`) ;
// - waits(box, host) : ce que ce choix tait, repliés, à lire ; ce qu'il a payé pour d'autres (sa part est 0) ; et ses « Oui, la même »,
//   à défaire (/api/tricount/unsame ; host.back(clé) : sa carte revient). set(d) : ce que répond GET /api/tricount.
// host = { get, post, say, toast, changed() : relu après une réponse }. Titres et noms viennent d'autres personnes : toujours échappés.
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = (n) => Number(n).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const day = (d) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  const CHOICES = [['back', 'Quand je rembourse', 'Son achat ne te demande rien. Ton virement te sera proposé comme dépense.'], ['now', 'Tout de suite', 'Ta part est proposée dès son achat. Ton virement ne comptera pas.']];
  let data = null;
  let pick = null; // { box, host }
  const losts = [];
  const folds = [];

  // ---------- une part réglée sans virement ----------
  const keyOf = (x) => `p:${x.id}${x.over ? ':over' : ''}`;
  // only : la clé d'une seule part
  function lostHtml(d, only = null) {
    const l = d?.later;
    if (!l) return '';
    const rows = l.lost.filter((x) => (only ? keyOf(x) === only : x.hold?.card)).map((x) => {
      const box = (title, text, acts) => `<div class="c-say tp-lost" role="note" data-tp="${esc(x.id)}"${x.over ? ' data-tp-over' : ''}><div class="c-grow"><b>${title}</b><p>${text}</p>${acts ? `
        <div class="c-row">${acts}</div>` : ''}</div></div>`;
      const no = '<button type="button" class="c-b text" data-tp-no>Ne pas la compter</button>';
      if (x.over) return box(`${esc(eur(x.amount))} comptés deux fois`, `Dans « ${esc(x.title)} », tu as ajouté ta part, et « ${esc(x.name)} » est noté au prix entier, qui la compte déjà. ${x.fix ? `Corriger met ta part de « ${esc(x.fix.desc || x.name)} », dans Mes Dépenses, à ${esc(eur(x.fix.share))}.` : `Dans Mes Dépenses, mets seulement ta part de « ${esc(x.name)} ».`}`, x.fix && '<button type="button" class="c-b" data-tp-fix>Corriger ma part</button>');
      if (x.hold) return box(`${esc(eur(x.amount))} de ta part, peut-être déjà comptés`, `Dans « ${esc(x.title)} », ils sont réglés par ce que tu as payé pour les autres. « ${esc(x.hold.name)} » (${esc(eur(x.hold.amount))}, le ${esc(day(x.hold.date))}) semble noté au prix entier, qui les compte déjà. ${x.hold.card ? `Réponds d'abord pour « ${esc(x.hold.name)} ».` : 'Si c\'est bien lui, ne la compte pas.'}`, no);
      const how = x.who ? `Tu as remboursé ${esc(x.who)} le ${esc(day(x.date))} (« ${esc(x.title)} »). Cortex ne voit pas ce virement sur ton compte.` : `Dans « ${esc(x.title)} », tu l'as réglée en payant autre chose pour les autres, sans virement.`;
      return box(`${esc(eur(x.amount))} de ta part, comptés nulle part`, `${how}${x.unsure ? ' Tu l\'as peut-être déjà notée : regarde avant.' : ''}`, `<button type="button" class="c-b" data-tp-open>Ajouter à mes dépenses</button>${no}`);
    }).join('');
    return rows + (l.unread && !only ? '<div class="c-say" role="note"><div class="c-grow">Un de tes Tricounts a une ligne que Cortex ne sait pas compter : il ne peut pas dire si une part y a été réglée sans virement.</div></div>' : '');
  }
  const formHtml = (x, cats) => `<form class="tp-form" autocomplete="off" novalidate>
    <label class="c-fld">Nom<input class="c-in" name="desc" maxlength="60" value="${esc(x.desc)}"></label>
    <label class="c-fld">Date<input class="c-in" name="date" type="date" value="${esc(x.date)}"></label>
    <label class="c-fld">Catégorie<select class="c-in" name="category"><option value="">Choisir…</option>${cats.map((c) => `<option value="${esc(c.name)}"${c.name === x.category ? ' selected' : ''}>${esc(`${c.icon || ''} ${c.name}`.trim())}</option>`).join('')}</select></label>
    <p class="tp-msg" role="alert"></p>
    <div class="c-row"><button type="submit" class="c-b main">Ajouter ${esc(eur(x.amount))}</button><button type="button" class="c-b text" data-tp-shut>Annuler</button></div></form>`;
  async function send(n, row, b, body, fix = null) {
    b.disabled = true;
    try {
      await n.host.post(fix ? '/api/tricount/share' : '/api/tricount/lost', body);
      n.open = null;
      n.host.toast(fix ? `Ta part est maintenant de ${eur(fix.share)}` : body.add ? `${eur(body.amount)} ajoutés à Mes Dépenses` : 'Cette part ne sera pas comptée');
      await load(n.host);
      n.host.changed?.();
    } catch (e) {
      b.disabled = false;
      const like = body.add && e.data?.maybe;
      if (!body.add || !b.isConnected) { n.host.toast(n.host.say(e)); await load(n.host); n.host.changed?.(); return; }
      row.querySelector('.tp-msg').textContent = like?.length ? `Déjà dans Mes Dépenses ? ${like.map((x) => `« ${x.desc} », ${eur(x.amount)}, le ${day(String(x.date).slice(0, 10))}`).join(' ; ')}.` : n.host.say(e);
      if (like?.length) { n.anyway = like.map((x) => String(x.id)); b.textContent = 'Ajouter quand même'; }
    }
  }
  const asks = new Map(); // clé → son élément : ce qu'il y remplit reste, d'une relecture à l'autre
  function questions(host) {
    return (data?.later?.lost || []).filter((x) => !x.hold?.card).map((x) => ({ key: keyOf(x), sig: JSON.stringify(x), draw() {
      const key = keyOf(x);
      if (!asks.has(key)) { const el = document.createElement('div'); el.className = 'tp-ask'; asks.set(key, el); lost(el, host, key); }
      return asks.get(key);
    } }));
  }
  function lost(box, host, only = null) {
    const n = { box, host, only, was: '', open: null, anyway: [] };
    losts.push(n);
    const rowOf = (e) => { const row = e.target.closest('[data-tp]'); return { row, x: data?.later?.lost.find((y) => y.id === row?.dataset.tp && Boolean(y.over) === row.hasAttribute('data-tp-over')) }; };
    box.addEventListener('click', (e) => {
      const { row, x } = rowOf(e);
      if (!x) return;
      if (e.target.closest('[data-tp-fix]')) send(n, row, e.target.closest('button'), { key: x.fix.key, rev: x.fix.rev }, x.fix);
      else if (e.target.closest('[data-tp-no]')) send(n, row, e.target.closest('button'), { id: x.id, amount: x.amount });
      else if (e.target.closest('[data-tp-open]')) {
        Object.assign(n, { open: x.id, anyway: [] });
        row.querySelector('.c-row').outerHTML = formHtml(x, (data.categories || []).filter((c) => !/^(?:revenus|remboursements? re[çc]us?|virements? internes?)$/i.test(c.name)));
        row.querySelector(x.category ? '[type=submit]' : 'select').focus();
      } else if (e.target.closest('[data-tp-shut]')) { n.open = null; n.was = ''; draw(); box.querySelector(`[data-tp="${CSS.escape(x.id)}"] [data-tp-open]`)?.focus(); }
    });
    // ce qui est changé n'est plus ce que « quand même » voulait dire
    box.addEventListener('input', (e) => { const b = e.target.form?.querySelector('[type=submit]'); const { x } = rowOf(e); if (b && x && !b.disabled) { n.anyway = []; b.textContent = `Ajouter ${eur(x.amount)}`; e.target.form.querySelector('.tp-msg').textContent = ''; } });
    box.addEventListener('submit', (e) => {
      e.preventDefault();
      const { row, x } = rowOf(e);
      const f = e.target.elements;
      const b = e.target.querySelector('[type=submit]');
      if (!x || b.disabled) return;
      const lack = ['desc', 'date', 'category'].find((k) => !f[k].value.trim());
      if (lack) { row.querySelector('.tp-msg').textContent = `Il manque ${{ desc: 'le nom', date: 'la date', category: 'la catégorie' }[lack]}.`; f[lack].focus(); return; }
      send(n, row, b, { id: x.id, amount: x.amount, add: { desc: f.desc.value.trim(), date: f.date.value, category: f.category.value, anyway: n.anyway } });
    });
    draw();
  }

  // ---------- ce qui attend son remboursement ----------
  function waitsHtml(d) {
    const l = d?.later;
    if (!l?.rows.length) return '';
    const line = (x) => `<div class="sp-ign"><span class="c-grow">${esc(x.name)}${x.amount == null ? '' : `, ${esc(eur(x.amount))}`}<small>${x.to ? `Remboursé à ${esc(x.to)}` : `${x.refund ? 'Remboursé' : 'Payé'} par ${esc(x.by)}`}, ${esc(day(x.date))}, « ${esc(x.title)} »${x.done ? '. Ta part est déjà ajoutée.' : ''}</small></span></div>`;
    const title = l.count ? `Payé par tes amis (${l.count})${l.amount ? `, ta part : ${esc(eur(l.amount))}` : ''}` : `Réglé avec tes amis (${l.rows.length})`;
    return `<summary>${title}</summary><p class="sp-when">Rien à faire : ta part compte quand tu rembourses, par ton virement. Ça se change dans Réglages.</p>${l.rows.map(line).join('')}`;
  }
  // payé en entier pour d'autres : rien à compter
  function othersHtml(d) {
    if (!d?.others?.length) return '';
    return `<summary>Payé pour d'autres (${d.others.length})</summary><p class="sp-when">Rien à faire : ta part est de 0 €.</p>${d.others.map((x) => `<div class="sp-ign"><span class="c-grow">${esc(x.name)}, ${esc(eur(x.amount))}<small>Pour ${esc(x.to)}, ${esc(day(x.date))}, « ${esc(x.title)} »</small></span></div>`).join('')}`;
  }
  // ses « Oui, la même » : les deux noms, et de quoi se dédire
  function linkedHtml(d) {
    if (!d?.linked?.length) return '';
    const line = (x) => `<div class="sp-ign"><span class="c-grow">${esc(x.name)}${x.amount == null ? '' : `, ${esc(eur(x.amount))}`}, ${esc(day(x.date))}<small>${x.to ? `La même que « ${esc(x.to.desc)} », ${esc(eur(x.to.amount))}, ${esc(day(x.to.date))}` : 'Sa dépense n\'est plus dans Mes Dépenses'}</small></span><button type="button" class="c-b text" data-tp-unsame="${esc(x.key)}" aria-label="Défaire : ${esc(x.name)}">Défaire</button></div>`;
    return `<summary>Dites « la même » (${d.linked.length})</summary><p class="sp-when">Défaire rend sa carte. Rien ne bouge dans Mes Dépenses.</p>${d.linked.map(line).join('')}`;
  }
  function waits(box, host) {
    folds.push({ box, was: null });
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-tp-unsame]');
      if (!b || b.disabled) return;
      b.disabled = true;
      try {
        const r = await host.post('/api/tricount/unsame', { key: b.dataset.tpUnsame });
        host.toast(r.left ? `Lien défait. Ta part de « ${r.left.desc} » est restée à ${eur(r.left.share)} : remets-la dans l'onglet « Dépenses ».` : 'Lien défait, sa carte revient');
        host.back(b.dataset.tpUnsame);
      } catch (err) { b.disabled = false; host.toast(host.say(err)); }
      await load(host);
      box.querySelector('[data-tp-fold="linked"] summary')?.focus({ preventScroll: true });
    });
    draw();
  }

  // ---------- le choix ----------
  function drawPick() {
    if (!pick || !data) return;
    pick.box.hidden = !data.lists?.length || !data.part; // rien à régler, ou un serveur plus ancien
    for (const r of pick.box.querySelectorAll('[name=tpWhen]')) { r.checked = r.value === data.part; r.disabled = false; }
    const ask = pick.box.querySelector('[name=tpAsk]');
    ask.checked = data.partAsk === true;
    ask.disabled = false;
    ask.closest('label').hidden = data.part !== 'back';
  }
  function mount(box, host) {
    if (!pick) {
      box.classList.add('as-box', 'tp-pick');
      box.innerHTML = `<div role="radiogroup" aria-labelledby="tpTitle"><h4 id="tpTitle">Quand un ami paie, ma part compte</h4>${CHOICES.map(([v, name, text]) => `<label class="as-row"><input type="radio" name="tpWhen" value="${v}" disabled><span class="c-grow"><b>${name}</b><small>${text}</small></span></label>`).join('')}</div><label class="as-row tp-askrow"><span class="c-grow"><b>Me demander aussi pour une part réglée sans virement</b><small>Quand ce que tu as payé pour les autres règle ta part de leurs achats. Éteint, elle ne compte pas.</small></span><input type="checkbox" role="switch" class="c-sw" name="tpAsk" disabled></label>`;
      pick = { box, host };
      box.hidden = true;
      box.addEventListener('change', async (e) => {
        try { await host.post('/api/tricount/part', e.target.name === 'tpAsk' ? { ask: e.target.checked } : { when: e.target.value }); await load(host); } catch (err) { host.toast(host.say(err)); drawPick(); }
      });
    }
    return load(host);
  }

  function draw() {
    drawPick();
    for (const n of losts) {
      const html = lostHtml(data, n.only);
      if (n.open && data?.later?.lost.some((x) => x.id === n.open && !x.over && !x.hold)) continue; // ce qu'il remplit reste
      n.open = null;
      if (n.was !== html || n.box.querySelector('.tp-form')) { n.was = html; n.box.innerHTML = html; }
    }
    const parts = [['waits', waitsHtml(data)], ['others', othersHtml(data)], ['linked', linkedHtml(data)]].filter(([, h]) => h);
    const fold = parts.map(([, h]) => h).join('');
    for (const n of folds) if (n.was !== fold) {
      const open = [...n.box.querySelectorAll('[data-tp-fold][open]')].map((x) => x.dataset.tpFold);
      n.was = fold;
      n.box.innerHTML = parts.map(([k, h]) => `<details class="sorts-ign tp-waits" data-tp-fold="${k}"${open.includes(k) ? ' open' : ''}>${h}</details>`).join('');
    }
  }
  function set(d) { if (d) { data = d; draw(); } }
  const load = async (host) => { try { set(await host.get('/api/tricount')); } catch { /* ce qui était lu reste */ } };

  root.CortexTricountPart = { mount, lost, questions, waits, set, lostHtml, waitsHtml, othersHtml, linkedHtml };
  if (typeof module !== 'undefined') module.exports = root.CortexTricountPart;
})(typeof window !== 'undefined' ? window : globalThis);
