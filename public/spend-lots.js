// « À ranger d'un coup » (écran Argent du PC, « À valider » du téléphone) : les cartes en quelques lots, le plus sûr en haut, chacun
// chacun une question dans la pile des cartes (askHtml) ; un lot s'ouvre, tout y est coché, un seul bouton. Le tri est fait par le serveur
// (lib/spend-lots.js, GET /api/spending/lots), qui relit tout au clic. « À ajouter » ouvre « Envoyer plusieurs »
// (public/spend-batch.js). Dans le menu « Plus » (restOf), « Déjà rangé » : ce qui est parti d'ici, et ce qui a
// disparu tout seul, à remettre ligne par ligne ou d'un coup.
// - Ce qui arrive ou change pendant qu'un lot est ouvert n'est jamais coché tout seul. Décochée, une ligne redevient une carte.
// - Un tri qui ne se lit pas est dit (troubleHtml), et toutes les cartes se montrent.
// - Relier attend dix secondes (« Annuler ») : Mes Dépenses ne sait pas défaire un lien.
// Les noms viennent d'un mail, de Tricount ou de la banque : toujours échappés. Styles : public/css/spending.css.
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const { icon } = node ? require('./icons') : root.CortexIcons;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
  const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const dayFr = (d) => { const [y, m, j] = String(d || '').split('-').map(Number); return m ? `${j === 1 ? '1er' : j} ${MONTHS[m - 1]}${y === new Date().getFullYear() ? '' : ` ${y}`}` : ''; };
  const ymd = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const stop = (text) => text.replace(/\.*$/, '.'); // « 21 déc. » finit déjà la phrase
  const KNOWN_MS = 4000; // la liste en lots ne vient pas : toutes les cartes se montrent, comme sans elle

  // l'ordre est celui du serveur ; why : dans la liste ; une fois ouvert : lead (ce qui se passe, l'essentiel), text, off (décocher) ; go : le bouton
  const LOTS = {
    known: {
      title: 'Déjà dans tes dépenses', ask: (n) => (n > 1 ? `${n} achats sont déjà notés. Ranger leurs cartes ?` : 'Cet achat est déjà noté. Ranger sa carte ?'), why: 'Déjà notées : leur carte ne sert plus.', lead: 'Ces achats sont déjà dans Mes Dépenses. Rien n\'est ajouté, changé ni effacé.',
      text: 'Ranger enlève seulement leur carte d\'ici. Même prix, même nom, à trois jours près au plus.', off: 'Ce n\'est pas le même achat ? Décoche-le : il garde sa carte.', go: (n) => `Ranger ${plural(n, 'carte')}`,
    },
    link: {
      title: 'À relier à ta banque', ask: (n) => (n > 1 ? `${n} dépenses ont leur paiement. Les relier ?` : 'Cette dépense a son paiement. Les relier ?'), why: 'Déjà notées. Cortex a retrouvé leur paiement sur ton compte.', lead: 'Ces dépenses sont déjà notées. Rien n\'est ajouté, rien n\'est payé, ton total ne change pas.',
      text: 'Relier dit seulement à Cortex quel paiement de ta banque va avec chaque dépense. Son nom, son prix et sa catégorie restent ; seuls la date et le texte de la banque s\'y notent. Ces paiements ne te seront plus jamais proposés, donc pas de doublon. Tu as dix secondes pour annuler. Ensuite, un lien ne se défait plus d\'ici.',
      off: 'Un paiement ne va pas avec sa dépense ? Décoche la ligne : Cortex te demandera à part.', go: (n) => `Relier ${plural(n, 'dépense')} à ${n > 1 ? 'leur' : 'son'} paiement`,
    },
    twice: {
      title: 'Même achat vu deux fois', ask: (n) => (n > 1 ? `${n} achats ont deux cartes. En garder une seule ?` : 'Cet achat a deux cartes. En garder une seule ?'), why: 'Un achat, deux cartes : une seule suffit.', lead: 'Le même achat a ici deux cartes. Cortex en garde une et range l\'autre. Rien n\'est envoyé.',
      text: 'La carte qui reste te demandera quoi faire. Comme ça, tu ne l\'ajoutes pas deux fois.', off: 'Ce sont deux achats ? Décoche la ligne : chacun garde sa carte.', go: (n) => `Ranger ${plural(n, 'doublon')}`,
    },
    add: { title: 'Prêtes à partir', ask: (n) => `${plural(n, 'dépense')} ${n > 1 ? 'sont prêtes' : 'est prête'}. Tu les ajoutes ?`, why: 'Pas encore dans tes dépenses. Tu relis, puis tu envoies.' },
    old: {
      title: 'Trop vieux pour servir', why: 'Vus il y a plus de deux mois, sans réponse.', lead: 'Ces achats ont plus de deux mois et attendent toujours. Ranger enlève leur carte. Rien n\'est envoyé dans Mes Dépenses.',
      text: '', off: 'Tu veux en ajouter un ? Décoche-le : il garde sa carte.', go: (n) => `Ranger ${plural(n, 'carte')}`,
    },
  };
  const itemsOf = (d, id) => d?.lots.find((l) => l.id === id)?.items || [];
  const oldText = (o) => (o ? `${o.count > 1 ? `${o.count} dépenses datent` : 'Une dépense date'} d'avant le ${stop(dayFr(o.since))} Ta banque ne remonte pas si loin : rien à faire.` : '');
  const seenBy = (x) => (x.key[0] === 'b' ? 'à ta banque' : x.key[0] === 't' ? `dans Tricount${x.title ? ` « ${x.title} »` : ''}` : 'dans un mail');
  const glue = (t) => t.replace(/« /g, '«\u00a0').replace(/ »/g, '\u00a0»'); // un guillemet ne reste pas seul en bout de ligne
  const mineOf = (x) => `ta dépense « ${x.to.desc} » du ${dayFr(x.to.date)}`;
  // ce que la ligne d'un lot dit sous son nom
  function subOf(id, x) {
    const day = dayFr(x.date);
    if (id === 'known') return `${day}, vu ${seenBy(x)}. C'est déjà ${mineOf(x)}`;
    if (id === 'link') return `Paiement du ${day}, pour ${mineOf(x)}`;
    if (id === 'twice') return `${day}, vu ${seenBy(x)}. La carte qui reste : ${x.to.desc}, ${dayFr(x.to.date)}, vue ${seenBy({ key: x.behind, title: x.to.title })}`;
    return `${day}, vu ${seenBy(x)}`;
  }
  // la première ligne du lot, dite en une phrase
  function exampleOf(id, x) {
    const what = `« ${x.name} »${id === 'link' ? ' de' : ','} ${euro(x.amount)}`;
    if (id === 'known') return `${what}, vu ${seenBy(x)}, est déjà ${mineOf(x)}`;
    if (id === 'link') return `le paiement ${what}, le ${dayFr(x.date)}, va avec ${mineOf(x)}`;
    if (id === 'twice') return `${what}, vu ${seenBy(x)}, est le même achat que « ${x.to.desc} », vu ${seenBy({ key: x.behind, title: x.to.title })}`;
    return '';
  }
  function tellHtml(id, items) {
    const { lead, text, off } = LOTS[id];
    const x = items.find((y) => y.amount != null);
    const say = x && exampleOf(id, x);
    return `<div class="sl-tell"><p><b>${esc(lead)}</b></p>${text ? `<p>${esc(text)}</p>` : ''}${say ? `<p class="sl-eg">Par exemple : ${esc(glue(stop(say)))}</p>` : ''}${items.some((y) => y.share != null) ? '<p>Pour celles notées au prix entier, une carte te proposera de corriger ta part.</p>' : ''}<p>${esc(off)}</p></div>`;
  }
  const amountOf = (x) => (x.amount == null ? '' : `<span class="sp-amt">${x.income ? '+' : ''}${esc(euro(x.amount))}</span>`);

  // le tri ne se lit pas : 'slow' (il tarde), 'fail' ; old : ce qui est montré dessous date d'avant
  function troubleHtml(trouble, old) {
    if (!trouble) return '';
    const text = trouble === 'slow' ? '<b>Le tri prend du temps.</b> En attendant, tes cartes sont toutes là, une par une.'
      : `<b>Cortex n'arrive pas à trier tes cartes.</b> ${old ? 'Ce que tu vois ici date d\'avant.' : 'Elles sont toutes là, une par une.'} Rien n'est perdu.`;
    return `<div class="sl-run sl-bad" role="status"><span class="c-grow">${text}</span>${trouble === 'fail' ? '<button type="button" class="c-b" data-sl-retry>Réessayer</button>' : ''}</div>`;
  }
  // relier est en route : ce lot n'attend plus de réponse
  const linkRuns = (d) => Boolean(d.linking && !d.linking.end);
  /** Un lot, une question : { key, lot, n, sum, names } ; pas ce qui est trop vieux, qui ne demande rien */
  function asksOf(d) {
    if (!d?.ready) return [];
    return d.lots.filter((l) => l.id !== 'old' && !(l.id === 'link' && linkRuns(d))).map((l) => ({
      key: 'l:' + l.id, lot: l.id, n: l.items.length, names: [...new Set(l.items.map((x) => x.name))].slice(0, 3),
      sum: l.items.some((x) => x.amount == null || x.income) ? null : l.items.reduce((s, x) => s + Math.round(x.amount * 100), 0) / 100,
    }));
  }
  /** La carte de cette question ; la liste à relire s'ouvre d'un clic */
  function askHtml(q) {
    const more = q.n - q.names.length;
    return `<div class="sl-ask"><h3 class="sp-q">${esc(LOTS[q.lot].ask(q.n))}</h3>
      <div class="sl-what">${q.sum == null ? '' : `<span class="c-amount">${esc(euro(q.sum))}</span>`}<p>${esc(q.names.join(', '))}${more > 0 ? ` et ${plural(more, 'autre')}` : ''}</p></div>
      <p class="sp-when">${esc(LOTS[q.lot].why)}</p>
      <div class="sp-acts"><span class="c-grow"></span><button type="button" class="c-b main" data-sl="${q.lot}">${q.n > 1 ? `Relire les ${q.n}` : 'Regarder'}</button></div></div>`;
  }
  /** Ce qui se consulte sans rien demander, pour le menu « Plus » : [{ id, title, sub, n }] */
  function restOf(d) {
    if (!d?.ready) return [];
    const trace = d.runs.reduce((s, r) => s + r.items.length, 0) + d.typed.length;
    const loose = !linkRuns(d) && !itemsOf(d, 'link').length ? d.pairs.length : 0;
    return [
      loose && { id: 'link', title: 'Des liens à vérifier', sub: 'Déjà notées, sans urgence', n: loose },
      itemsOf(d, 'old').length && { id: 'old', title: LOTS.old.title, sub: LOTS.old.why, n: itemsOf(d, 'old').length },
      (trace || d.tooOld) && { id: 'done', title: 'Déjà rangé', sub: 'À remettre, si tu veux', n: trace },
    ].filter(Boolean);
  }
  /** Ce qu'un geste vient de faire, un lien en route, un tri qui ne se lit pas ; trouble : troubleHtml */
  function listHtml(d, { said = null, trouble = null } = {}) {
    if (!d?.ready) return troubleHtml(trouble, false);
    return `${said ? `<div class="sl-said" tabindex="-1" role="status"><span class="c-grow">${esc(said.text)}</span>${said.undo ? '<button type="button" class="c-b text" data-sl-undo-last>Annuler</button>' : ''}</div>` : ''}${troubleHtml(trouble, true)}${linkingHtml(d.linking)}`;
  }
  // relier : l'attente, l'avancée, puis le bilan ; le compte à rebours n'est lu qu'une fois par un lecteur d'écran
  function linkingHtml(l) {
    if (!l) return '';
    if (l.end) return `<div class="sl-run"><span class="c-grow" role="status">${l.done ? `${plural(l.done, 'dépense reliée', 'dépenses reliées')} à ${l.done > 1 ? 'leur' : 'son'} paiement. Rien n'a été ajouté.` : l.stopping ? 'Annulé : rien n\'est relié.' : 'Rien n\'est relié.'}${l.left && l.done ? ` ${plural(l.left, 'laissée')}${l.why || l.stopping ? '' : `, ${l.left > 1 ? 'elles ont' : 'elle a'} changé entre-temps`}.` : ''}${l.why ? ` ${esc(l.why)}` : ''}</span><button type="button" class="c-b text" data-sl-seen>Vu</button></div>`;
    const text = l.stopping ? 'Celle en cours finit, puis ça s\'arrête.' : l.waits ? `<span aria-hidden="true">${plural(l.total, 'dépense à relier', 'dépenses à relier')}, départ dans <b data-sl-wait></b></span><span class="c-sr" role="status">Départ dans dix secondes</span>` : `${l.done} sur ${l.total} reliées…`;
    return `<div class="sl-run"><span class="c-grow">${text}</span>${l.stopping ? '' : `<button type="button" class="c-b" data-sl-stop>${l.waits ? 'Annuler' : 'Arrêter'}</button>`}</div>`;
  }
  /** Le haut et les lignes d'un lot ouvert ; on(key) : cochée ; fresh(key) : arrivée ou changée depuis l'ouverture */
  function lotHtml(d, id, { on = () => true, fresh = () => false } = {}) {
    const items = itemsOf(d, id);
    const busy = id === 'link' && d.linking && !d.linking.end;
    const line = (x) => `<li class="sl-item"><label class="sl-line"><input type="checkbox" class="c-ck" data-sl-ck="${esc(x.key)}"${on(x.key) ? ' checked' : ''}><span class="sb-who"><b>${esc(x.name)}</b><small>${esc(glue(subOf(id, x)))}</small>${x.share != null ? `<small class="sb-why">Notée au prix entier. Ta part dans Tricount : ${esc(euro(x.share))}.</small>` : ''}${fresh(x.key) ? '<small class="sb-why">nouvelle, à voir</small>' : ''}</span>${amountOf(x)}</label></li>`;
    const pair = (x) => `<li class="sl-item sl-pair"><div class="sl-line"><span class="sb-who"><b>${esc(x.name)}</b><small>${esc(glue(subOf('link', x)))}</small><small class="sb-why">${esc(x.why)}</small></span>${amountOf(x)}</div><div class="c-row"><button type="button" class="c-b" data-sl-same="${esc(x.key)}" data-to="${esc(x.to.id)}" aria-label="C'est la même : ${esc(x.name)}"${busy ? ' disabled' : ''}>C'est la même</button><button type="button" class="c-b text" data-sl-apart="${esc(x.key)}" aria-label="Ce n'est pas la même : ${esc(x.name)}"${busy ? ' disabled' : ''}>Ce n'est pas la même</button></div></li>`;
    const all = items.length ? `<div class="sb-head"><h3>${plural(items.length, 'ligne')}</h3><span class="c-grow"></span><button type="button" class="c-b text" data-sl-tick>${items.every((x) => on(x.key)) ? 'Tout décocher' : 'Tout cocher'}</button></div><ul>${items.map(line).join('')}</ul>` : '';
    return (id === 'link' ? linkingHtml(d.linking) : '') + (items.length && !busy ? tellHtml(id, items) : '') + (busy ? '' : all)
      + (id === 'link' && d.pairs.length ? `<div class="sb-head"><h3>Cortex hésite</h3> <span class="c-num">${d.pairs.length}</span></div><p class="sb-aside">Ces dépenses sont déjà notées. Pour chacune : est-ce que ce paiement va avec ? Rien ne presse.</p><ul>${d.pairs.map(pair).join('')}</ul>` : '')
      + (id === 'link' && d.tooOld ? `<p class="sl-note">${esc(oldText(d.tooOld))}</p>` : '');
  }
  /** « Déjà rangé » : chaque lot parti d'ici, puis ce qui a disparu tout seul */
  function doneHtml(d) {
    const line = (x, act, sub) => `<li class="sl-item"><div class="sl-line"><span class="sb-who"><b>${esc(x.name || x.merchant)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${amountOf(x)}${act}</div></li>`;
    const runs = d.runs.map((r) => `<section><div class="sb-head"><h3>${LOTS[r.lot].title}, ${esc(dayFr(ymd(r.at)))}</h3><span class="c-grow"></span><button type="button" class="c-b text" data-sl-undo="${esc(r.id)}" aria-label="Tout annuler : ${LOTS[r.lot].title}">Tout annuler</button></div><ul>${r.items.map((x) => line(x, `<button type="button" class="c-b text" data-sl-undo="${esc(r.id)}" data-key="${esc(x.key)}" aria-label="Remettre : ${esc(x.name)}">Remettre</button>`, dayFr(x.date))).join('')}</ul></section>`).join('');
    const typed = d.typed.length ? `<section><div class="sb-head"><h3>Rangées toutes seules</h3></div><p class="sb-aside">Tu les avais déjà ajoutées à la main.</p><ul>${d.typed.map((x) => line(x, `<button type="button" class="c-b text" data-sl-apart="${esc(x.key)}" aria-label="Ce n'est pas la même : ${esc(x.merchant)}">Pas la même</button>`, `Dans tes dépenses : ${x.to.desc}, ${dayFr(x.to.date)}`)).join('')}</ul></section>` : '';
    return (runs || typed ? `<p class="sb-aside">Rien n'est perdu. Remise, une ligne redevient une carte. Un lot s'annule pendant un mois.</p>${runs}${typed}` : `<div class="c-void">${icon('check')}<b>Rien de rangé ici</b><p>Tout est revenu à sa place.</p></div>`) + (d.tooOld ? `<p class="sl-note">${esc(oldText(d.tooOld))}</p>` : '');
  }

  /**
   * lists : [{ el }], ce que disent les gestes ; asks : la pile qui montre leurs questions ; page : l'élément du lot ouvert. host : { get,
   * post, say(erreur) → français, show(ouvert, titre), batch() : ouvrir « Envoyer plusieurs », onState(), reload() : relire les listes }
   */
  function mount({ lists, asks, page }, host) {
    page.classList.add('sb');
    page.innerHTML = '<div class="sl-in"></div><div class="sb-live" role="status"></div><div class="sb-foot"><div class="sb-acts"><span class="c-grow"></span><button type="button" class="c-b main" data-sl-go></button></div></div>';
    const inside = page.querySelector('.sl-in');
    const live = page.querySelector('.sb-live');
    const goBtn = page.querySelector('[data-sl-go]');
    let d = null;
    let known = false;
    let trouble = null; // les lots ne se lisent pas : dit à l'écran (troubleHtml)
    let first = 0;
    let seq = 0;
    let soon = 0;
    let at = null; // le lot ouvert
    let on = new Map(); // clé → cochée
    let sig = new Map(); // clé → ce que disait la ligne quand elle a été cochée
    const late = new Set();
    let id = null; // un geste sans réponse : le même numéro au prochain essai
    let busy = false;
    let said = null;
    let hidden = null; // le bilan d'un lien déjà vu
    let until = 0; // l'heure du départ, à l'horloge d'ici
    let clock = 0;
    const newId = () => 'lot-' + [...root.crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, '0')).join('');
    const sigOf = (x) => [x.to?.id, x.to?.desc, x.behind, x.amount, x.date].join('|');
    const shown = () => d && { ...d, linking: d.linking && !(d.linking.end && d.linking.id === hidden) ? d.linking : null };

    // n'écrit que ce qui a changé ; le focus reste sur le même geste
    function put(el, html) {
      if (el.dataset.was === html) return;
      const f = el.contains(document.activeElement) ? document.activeElement : null;
      const same = f && [...f.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
      el.dataset.was = html;
      el.innerHTML = html;
      if (f) ((f.className === 'sl-said' && el.querySelector('.sl-said')) || (same && el.querySelector(same)) || el.querySelector('button:not(:disabled), input') || el.closest('[role]')?.querySelector('h2'))?.focus({ preventScroll: true });
    }
    function meet() {
      if (!at || at === 'done') return;
      for (const x of itemsOf(d, at)) {
        const s = sigOf(x);
        if (sig.get(x.key) === s) continue;
        if (sig.size || late.has(x.key)) { on.set(x.key, false); late.add(x.key); }
        sig.set(x.key, s);
      }
    }
    const ticked = () => itemsOf(d, at).filter((x) => on.get(x.key) !== false);
    function draw() {
      const v = shown();
      for (const l of lists) put(l.el, listHtml(v, { said, trouble }));
      if (at && v) {
        meet();
        put(inside, pageHtml(v));
        foot();
      }
      tick();
    }
    const pageHtml = (v) => (at === 'done' ? doneHtml(v) : lotHtml(v, at, { on: (k) => on.get(k) !== false, fresh: (k) => late.has(k) }));
    function foot() {
      const n = at === 'done' ? 0 : ticked().length;
      page.querySelector('.sb-foot').hidden = at === 'done' || !itemsOf(d, at).length || (at === 'link' && d.linking && !d.linking.end);
      goBtn.textContent = busy ? 'Un instant…' : n ? LOTS[at]?.go(n) : 'Rien de coché';
      goBtn.disabled = busy || !n;
    }
    function tick() {
      clearTimeout(clock);
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      for (const b of [...lists.map((l) => l.el), inside].flatMap((el) => [...el.querySelectorAll('[data-sl-wait]')])) b.textContent = `${left} s`;
      if (until && left) clock = setTimeout(tick, 250); else if (until) { until = 0; changed(300); }
    }
    function take(l) {
      if (!d) return;
      d.linking = l;
      until = l?.waits ? Date.now() + l.waits : 0;
    }
    async function load() {
      const me = ++seq;
      if (!first) first = setTimeout(() => { if (!known) { known = true; trouble = 'slow'; draw(); host.onState?.(); } }, KNOWN_MS);
      let r = null;
      let failed = false;
      try { r = await host.get('/api/spending/lots'); } catch { failed = true; } // serveur plus ancien ou muet
      if (me !== seq) return;
      if (failed || r.error) { // les derniers lots restent ; told : la page le dit déjà
        trouble = r?.told ? null : 'fail';
        draw();
        if (!known) { known = true; host.onState?.(); }
        return;
      }
      known = true;
      trouble = null;
      d = r;
      take(r.linking);
      if (at && at !== 'done' && !itemsOf(d, at).length && !(at === 'link' && (d.pairs.length || (d.linking && !d.linking.end)))) close();
      draw();
      host.onState?.();
    }
    function changed(ms = 400) { clearTimeout(soon); soon = setTimeout(load, ms); }

    function open(name) {
      at = name;
      on = new Map(); sig = new Map(); late.clear();
      id = said = null;
      live.textContent = '';
      for (const x of itemsOf(d, name)) sig.set(x.key, sigOf(x));
      if (!sig.size) sig.set('', '');
      draw();
      host.show(true, name === 'done' ? 'Déjà rangé' : LOTS[name].title);
    }
    function close() { if (!at) return; at = null; host.show(false); }
    const showSaid = () => lists.map((l) => l.el.querySelector('.sl-said')).find((x) => x?.getClientRects().length)?.focus({ preventScroll: true });

    // un geste : la réponse perdue se redemande avec le même numéro, rien n'est rangé deux fois
    async function ask(path, body, then) {
      if (busy) return;
      busy = true;
      live.textContent = '';
      draw();
      try {
        const r = await host.post('/api/spending/lots/' + path, body);
        id = null;
        busy = false;
        await then(r);
        for (const el of [...lists.map((x) => x.el), page]) root.CortexPile.hold(el); // les lignes ont bougé : un second appui ne répond pas à la suivante
      } catch (e) {
        busy = false;
        if (e.status) id = null;
        const text = e.status ? host.say(e) : 'Cortex n\'a pas répondu. Réessaie : rien ne se fera deux fois.';
        if (at) live.textContent = text; else said = { text };
        draw();
        if (e.status) changed(0);
      }
    }
    const again = async () => { host.reload(); await load(); };
    function go() {
      const lot = at;
      const go1 = ticked();
      if (!go1.length) return;
      const no = itemsOf(d, lot).filter((x) => !go1.includes(x) && !late.has(x.key)).map((x) => x.key);
      const run = id = id || newId();
      ask('apply', { id: run, lot, items: go1.map((x) => ({ key: x.key, to: x.to?.id })), no }, async (r) => {
        if (r.linking) { said = null; hidden = null; take(r.linking); close(); draw(); return; }
        const left = r.left ? ` ${plural(r.left, 'laissée')} : ${r.left > 1 ? 'elles ont' : 'elle a'} changé entre-temps.` : '';
        d.lots = d.lots.map((l) => (l.id === lot ? { ...l, items: l.items.filter((x) => late.has(x.key) && !go1.includes(x)) } : l)).filter((l) => l.items.length); // tout de suite : le même lot ne se reclique pas
        said = { text: `${r.done ? `${plural(r.done, 'rangée')}.` : 'Rien n\'est rangé.'}${left}`, undo: r.done ? run : null };
        close();
        draw();
        showSaid();
        await again();
      });
    }
    function undo(run, key = null) {
      ask('undo', { id: run, key }, async (r) => {
        said = { text: r.undone ? (key ? 'Remise : elle a de nouveau sa carte.' : `${plural(r.undone, 'remise')}.`) : 'Déjà annulé.' };
        if (at) live.textContent = said.text;
        await again();
        if (!at) showSaid();
      });
    }
    function onClick(e) {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      const has = (a) => b.hasAttribute(a);
      if (has('data-sl-retry')) again();
      else if (b.dataset.sl === 'add') host.batch();
      else if (b.dataset.sl) open(b.dataset.sl);
      else if (has('data-sl-undo-last')) undo(said.undo);
      else if (has('data-sl-undo')) undo(b.dataset.slUndo, b.dataset.key || null);
      else if (has('data-sl-seen')) { hidden = d.linking?.id; draw(); }
      else if (has('data-sl-stop')) ask('stop', {}, async (r) => { take(r.linking); draw(); changed(600); });
      else if (has('data-sl-same')) { id = id || newId(); ask('same', { id, key: b.dataset.slSame, to: b.dataset.to }, async (r) => { hidden = null; take(r.linking); draw(); }); } else if (has('data-sl-apart')) ask('apart', { key: b.dataset.slApart }, async () => { live.textContent = 'Elle a de nouveau sa carte.'; await again(); });
      else if (has('data-sl-tick')) { const all = ticked().length === itemsOf(d, at).length; for (const x of itemsOf(d, at)) on.set(x.key, !all); draw(); } else if (has('data-sl-go')) go();
    }
    for (const el of [...lists.map((l) => l.el), asks, page]) el.addEventListener('click', onClick);
    page.addEventListener('change', (e) => { const k = e.target.dataset.slCk; if (k === undefined) return; on.set(k, e.target.checked);
      inside.querySelector('[data-sl-tick]').textContent = ticked().length === itemsOf(d, at).length ? 'Tout décocher' : 'Tout cocher';
      inside.dataset.was = pageHtml(shown()); // déjà à l'écran : les lignes ne sont pas refaites
      foot();
    });
    return {
      load: () => Promise.race([load(), new Promise((r) => { setTimeout(r, KNOWN_MS); })]), // l'écran ne l'attend pas plus
      changed, close: () => { at = null; },
      /** Cette carte est dans un lot : elle n'a pas de question à poser */
      holds: (key) => (d?.ready && d.hold[key]) || null,
      /** Les lots sont lus, ou ne viendront pas */
      known: () => known,
      /** Une question par lot, pour la pile des cartes */
      asks: () => asksOf(d).map((q) => ({ ...q, draw: () => askHtml(q) })),
      rest: () => restOf(d),
      open,
      opened: () => at,
      has: (name) => itemsOf(d, name).length > 0,
    };
  }

  const api = { mount, listHtml, asksOf, askHtml, restOf, lotHtml, doneHtml, linkingHtml, LOTS };
  if (node) module.exports = api;
  else root.CortexSpendLots = api;
})(typeof window !== 'undefined' ? window : globalThis);
