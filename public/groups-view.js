// Les groupes de l'écran Argent (GET /api/groups, lib/groups.js) : la liste, un groupe (qui a remboursé, ce que tu as payé, ta
// part), un achat (son nom, son prix, « tout le monde m'a remboursé » pour lui seul), « Nouveau groupe » une question à la fois, les lignes d'un tricount à cocher. Le même écran sur le PC
// (public/app/groups.js) et le téléphone (public/m/groups.js) ; styles dans public/css/groups.css (gp-).
// Montants en centimes. Tout texte est échappé. Rien n'est redessiné pendant une saisie. Rien ne part sans un clic.
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (n) => (root.CortexIcons ? root.CortexIcons.icon(n) : '');
  const eur = (c) => (c / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const num = (c) => `<span class="c-num">${esc(eur(c))}</span>`;
  const plain = (c) => String(c / 100).replace('.', ',');
  const many = (n, one, more = one + 's') => `${n} ${n > 1 ? more : one}`;
  const LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const SHORT = ['janv.', 'févr.', 'mars', 'avril', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const nth = (d) => (Number(d) === 1 ? '1er' : String(Number(d)));
  // dans la marge : « 18 déc. », « juin », « 06/25 » une autre année
  function short(date, now = today()) {
    if (!date) return '';
    const [y, m, d] = date.split('-');
    if (y !== now.slice(0, 4) && Math.abs(Date.parse(now) - Date.parse(`${y}-${m}-01`)) > 300 * 864e5) return `${m}/${y.slice(2)}`;
    return d ? `${nth(d)} ${SHORT[m - 1]}` : LONG[m - 1];
  }
  const full = (date) => { const [y, m, d] = date.split('-'); return `${d ? nth(d) + ' ' : ''}${LONG[m - 1]} ${y}`; };
  function span(a, b) {
    if (!a && !b) return '';
    const one = (x, more = true) => { const [, m, d] = x.split('-'); return nth(d) + (more ? ' ' + LONG[m - 1] : ''); };
    if (!a || !b || a === b) return one(a || b);
    return `${one(a, a.slice(0, 7) !== b.slice(0, 7))} au ${one(b)}`;
  }
  const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.codePointAt(0)) >>> 0; return h % 10; };
  const face = (name) => `<span class="gp-av" style="--t: var(--tint-${hue(name)})" aria-hidden="true">${esc((/[\p{L}\p{N}]/u.exec(String(name)) || ['?'])[0].toUpperCase())}</span>`;
  const btn = (act, text, kind = '', more = '') => `<button type="button" class="c-b${kind ? ' ' + kind : ''}" data-gp="${act}"${more}>${text}</button>`;
  const say = (text, kind = '', more = '') => `<div class="c-say${kind ? ' ' + kind : ''}" role="note">${icon(kind === 'ok' ? 'check' : 'warn')}<div class="c-grow">${text}${more}</div></div>`;
  // retirer : un second clic confirme, et « Annuler » reste en haut de la page
  const drop = (line, what) => `<button type="button" class="c-ib gp-x" data-gp="drop" data-line="${esc(line)}" data-arm="Retirer ?" aria-label="Retirer ${esc(what)}" title="Retirer">${icon('x')}</button>`;
  const whoAreYou = (l) => `<div class="gp-ask c-tile" data-list="${esc(l.id)}"><p class="gp-q">Dans « ${esc(l.title)} », tu es qui ?</p><div class="c-chips">${l.members.map((m) => `<button type="button" class="c-chip" data-gp="me" data-v="${esc(m.uuid)}">${esc(m.name)}</button>`).join('')}</div></div>`;

  // ---------- la liste ----------
  function listHtml(d) {
    const row = (g) => {
      const when = span(g.start, g.end);
      const sub = g.asks ? `<span class="gp-dot"></span>${many(g.asks, 'question')}` : g.blind ? 'Tout ne se lit pas pour l\'instant' : esc([when, `à ${g.count}`].filter(Boolean).join(', '));
      const right = g.owed ? `<b>${num(g.owed)}</b><small>à te rendre</small>` : g.owe ? `<b>${num(g.owe)}</b><small>à rendre</small>` : g.total ? `<b>${num(g.total)}</b><small class="gp-ok">${icon('check')}réglé</small>` : '';
      return `<button type="button" class="gp-row" data-gp="open" data-id="${esc(g.id)}">${face(g.name)}<span class="c-grow"><b>${esc(g.name)}</b><small>${sub}</small></span><span class="gp-right">${right}</span></button>`;
    };
    // réglé ou rangé : replié en bas, il ne réclame plus rien
    const open = d.groups.filter((g) => !g.done).map(row).join('');
    const done = d.groups.filter((g) => g.done);
    const rows = d.groups.length;
    const ideas = d.ideas.map((i) => `<div class="gp-idea c-tile"><div class="gp-idea-t">${face(i.title)}<span class="c-grow"><b>${esc(i.title)}</b><small>${esc(i.sub)}</small></span>${num(i.total)}</div>
      <p>Toi, ${esc(i.names.slice(0, 6).join(', '))}${i.names.length > 6 ? ` et ${many(i.names.length - 6, 'autre')}` : ''}</p>
      <div class="gp-acts">${btn('idea', 'Créer ce groupe', d.groups.length ? '' : 'main', ` data-id="${esc(i.id)}"`)}${btn('dismiss', 'Pas celui-là', 'text', ` data-id="${esc(i.id)}"`)}</div></div>`).join('');
    const lost = d.lists.filter((l) => !l.me).map(whoAreYou).join('');
    const gone = d.gone ? `<div class="c-say gp-gone" role="status">${icon('trash')}<div class="c-grow">« ${esc(d.gone.name)} » est supprimé.</div>${btn('undo', 'Annuler', '', ` data-id="${esc(d.gone.id)}"`)}</div>` : '';
    const t = d.ties || { links: 0, asks: 0 };
    const ties = t.links || t.asks ? `<div class="c-tile gp-rows"><button type="button" class="gp-row" data-gp="ties"><span class="gp-av gp-tie" aria-hidden="true">${icon('link')}</span><span class="c-grow"><b>Virements</b><small>${[t.links ? `${many(t.links, 'relié')} à tes Tricounts` : '', t.asks ? `${t.asks} à confirmer, si tu veux` : ''].filter(Boolean).join(', ')}</small></span></button></div>` : '';
    const fresh = btn('new', `${icon('plus')}Nouveau groupe`, d.groups.length || !d.ideas.length ? 'main' : '');
    const none = !rows ? `<div class="c-void"><b>Un projet à plusieurs ?</b><p>Des vacances, une coloc, un cadeau : vois ta part, qui t'a remboursé et ce qu'on te doit encore.</p>${fresh}</div>` : '';
    return `<div class="gp gp-list">${gone}${rows ? `<div class="gp-bar"><h2 class="gp-h" tabindex="-1">${many(d.groups.length, 'groupe')}</h2>${fresh}</div>${open ? `<div class="c-tile gp-rows">${open}</div>` : ''}${done.length ? `<details class="gp-add" data-k="done"><summary>${icon('check')}Réglés ou rangés (${done.length})</summary><div class="c-tile gp-rows">${done.map(row).join('')}</div></details>` : ''}` : ''}${lost}
      ${ideas ? `<h3 class="gp-h3">${rows ? 'Un autre groupe ?' : 'Tout prêt, trouvé dans tes Tricounts'}</h3><div class="gp-ideas">${ideas}</div>` : ''}${none}${ties}</div>`;
  }

  // ---------- un groupe ----------
  const dateField = (label = 'Quand', month = false) => `<label class="c-fld">${label}<input class="c-in" type="${month ? 'month' : 'date'}" name="date" value="${month ? today().slice(0, 7) : today()}" max="${month ? today().slice(0, 7) : today()}" required></label><label class="gp-check"><input type="checkbox" class="c-ck" name="month" data-gp="month"${month ? ' checked' : ''}>Je ne sais que le mois</label>`;
  const amountField = (label, value = '', more = '') => `<label class="c-fld">${label}<input class="c-in" name="amount" inputmode="decimal" autocomplete="off" maxlength="12" placeholder="0,00" value="${esc(value)}"${more}></label>`;
  const formEnd = (text, cancel = '') => `<p class="gp-err" role="alert"></p><div class="gp-acts"><button type="submit" class="c-b main">${text}</button>${cancel}</div>`;

  function personHtml(p) {
    const seen = [...new Set(p.backs.filter((b) => !b.out).flatMap((b) => b.places))].join(', ');
    const told = p.paid || []; // achats que l'utilisateur dit remboursés : hors de ce qui reste
    const ok = !p.rest && (p.due !== 0 || told.length > 0);
    const apart = told.length ? (told.length > 1 ? `${told.length} achats sont réglés, pas le reste` : `« ${told[0].label} » est réglé, pas le reste`) : '';
    const sub = ok ? `${icon('check')}${p.word || told.some((x) => x.word > 5) ? 'Tu l\'as dit' : esc(seen || (p.due < 0 ? 'Tu as rendu' : 'Réglé par ses achats'))}` : p.rest > 0 ? (p.got > 0 ? `${esc(eur(p.got))} rendus, ${esc(seen)}` : p.word ? 'Une dépense de plus depuis' : esc(apart) || 'Te doit sa part') : p.rest < 0 ? (p.due < 0 ? 'A payé pour toi' : 'A trop rendu') : 'Rien à rendre';
    const amount = p.rest ? `<b>${num(Math.abs(p.rest))}</b>` : p.due || told.length ? `<b class="gp-soft">${num(Math.abs(p.due) || told.reduce((n, x) => n + x.amount, 0))}</b>` : '';
    const backs = p.backs.map((b) => `<li><span class="c-grow">${b.out ? 'Tu as rendu ' : ''}${num(b.amount)}, ${esc(full(b.date))}<small>${esc(b.places.join(', '))}${b.places.length > 1 ? ' : compté une fois' : ''}</small></span>${b.can ? drop(b.ids[b.ids.length - 1], `ce remboursement de ${p.name}`) : ''}</li>`).join('')
      + (p.word ? `<li><span class="c-grow">${p.word < 0 ? 'Tu as rendu ' : ''}${num(Math.abs(p.word))}<small>Tu l'as dit, le ${esc(full(p.wordAt))}</small></span><button type="button" class="c-ib gp-x" data-gp="unok" data-who="${esc(p.id)}" aria-label="Retirer : ${esc(p.name)} n'est pas à jour" title="Retirer">${icon('x')}</button></li>` : '')
      + told.map((x) => `<li><span class="c-grow">${x.word > 5 ? `${num(x.word)} pour ` : ''}« ${esc(x.label)} »<small>${x.word > 5 ? 'Tu l\'as dit' : 'Réglé, tu l\'as dit'}, le ${esc(full(x.at))}</small></span><button type="button" class="c-ib gp-x" data-gp="unpaid" data-id="${esc(x.cost)}" data-who="${esc(p.id)}" aria-label="Retirer : ${esc(p.name)} n'a pas remboursé ${esc(x.label)}" title="Retirer">${icon('x')}</button></li>`).join('');
    const note = p.guest ? '' : `<form class="gp-form" data-form="back" data-who="${esc(p.id)}"><b>Noter une partie, ou une date</b><div class="gp-two">${amountField('Montant (€)', p.rest ? plain(Math.abs(p.rest)) : '', ' required')}${dateField()}</div><label class="gp-check"><input type="checkbox" class="c-ck" name="out"${p.rest < 0 && p.due <= 0 ? ' checked' : ''}>C'est moi qui lui ai rendu</label>${formEnd('Noter')}</form>`;
    const paid = p.rest ? `<button type="button" class="c-b gp-ok-b" data-gp="ok" data-who="${esc(p.id)}" aria-label="${p.rest > 0 ? `${esc(p.name)} m'a remboursé` : `J'ai rendu à ${esc(p.name)}`}">${icon('check')}<span class="gp-w">${p.rest > 0 ? 'M\'a remboursé' : 'J\'ai rendu'}</span><span class="gp-n">${p.rest > 0 ? 'Reçu' : 'Rendu'}</span></button>` : '';
    return `<div class="gp-pr"><details class="gp-p" data-k="p:${esc(p.id)}"><summary>${face(p.name)}<span class="c-grow"><b>${esc(p.name)}</b><small${ok ? ' class="gp-ok"' : ''}>${sub}</small></span>${amount}</summary><div class="gp-in">${backs ? `<ul>${backs}</ul>` : ''}${note}</div></details>${paid}</div>`;
  }

  // le nom d'un achat ouvre sa page
  const openCost = (id, label, sub) => `<button type="button" class="t gp-open" data-gp="cost" data-id="${esc(id)}"><b>${esc(label)}</b><small>${sub}</small></button>`;
  function paidHtml(v) {
    const clear = new Set(v.buys.filter((b) => b.paid && !b.owed.some((o) => o.left)).map((b) => b.id));
    // un Tricount au long cours a cent lignes : les plus grosses restent, avec ce qui vient du compte ou de toi ; les autres se déplient
    const top = new Set(v.pays.length <= 8 ? v.pays : [...v.pays].sort((a, b) => (a.from === 'tricount') - (b.from === 'tricount') || b.amount - a.amount).slice(0, 6));
    const small = v.pays.filter((p) => !top.has(p));
    const line = (p) => `<div class="c-ln gp-pay${p.from === 'rest' ? ' gp-wait' : ''}"><span class="w">${esc(short(p.date))}</span>${openCost(p.cost, p.label, `${esc(p.sub)}${clear.has(p.cost) ? '. Remboursé' : ''}`)}<span class="gp-end">${num(p.amount)}${p.can ? drop(p.id, p.label) : ''}</span></div>`;
    const rows = [...top].sort((a, b) => v.pays.indexOf(a) - v.pays.indexOf(b)).map(line).join('');
    const rest = small.length ? `<details class="gp-add" data-k="small"><summary>${icon('down')}${small.length} autres paiements, ${esc(eur(small.reduce((n, p) => n + p.amount, 0)))}</summary><div class="c-page">${small.map(line).join('')}</div></details>` : '';
    const more = v.canPick ? `<div class="gp-acts">${btn('bank', `${icon('coin')}Choisir sur mon compte`)}</div>` : '';
    const wait = v.costs.filter((c) => v.pays.some((p) => p.from === 'rest' && p.cost === c.id));
    const what = [...wait, ...v.costs.filter((c) => !wait.includes(c))].map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('');
    const who = v.people.filter((p) => !p.guest).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    return `${rows ? `<div class="c-page">${rows}</div>` : '<p class="gp-none">Rien pour l\'instant.</p>'}${rest}${more}
      <details class="gp-add" data-k="pay"><summary>${icon('plus')}Noter un paiement à la main</summary><form class="gp-form" data-form="pay">
        ${what ? `<label class="c-fld">Pour<select class="c-in" name="cost" data-gp="cost">${what}<option value="">Autre chose…</option></select></label>` : ''}
        <div class="gp-new"${what ? ' hidden' : ''}><label class="c-fld">C'est quoi<input class="c-in" name="label" maxlength="60" autocomplete="off" placeholder="La location"></label>${who ? `<label class="c-fld">Payé par<select class="c-in" name="by"><option value="me">Moi</option>${who}</select></label>` : ''}<label class="c-fld">Prix total, si tu n'as pas tout payé (€)<input class="c-in" name="total" inputmode="decimal" autocomplete="off" maxlength="12"></label></div>
        <div class="gp-two">${amountField('Montant payé (€)', '', ' required')}${dateField()}</div>${formEnd('Noter')}</form></details>`;
  }
  const othersHtml = (v) => (v.others.length ? `<details class="gp-add" data-k="others"><summary>${icon('user')}Payé par les autres (${v.others.length})</summary><div class="c-page">${v.others.map((o) => `<div class="c-ln gp-pay"><span class="w">${esc(short(o.date))}</span>${v.buys.some((b) => b.id === o.id && b.hand) ? openCost(o.id, o.label, `Payé par ${esc(o.by)}. Ta part : ${esc(eur(o.share))}`) : `<span class="t"><b>${esc(o.label)}</b><small>Payé par ${esc(o.by)}. Ta part : ${esc(eur(o.share))}</small></span>`}<span class="gp-end">${num(o.amount)}</span></div>`).join('')}</div></details>` : '');

  // ---------- « Virements » : ce qui est relié entre le compte et les Tricounts ----------
  function tiesHtml(t) {
    const what = (l) => (l.kind === 'buy' ? l.label : l.out ? `Rendu à ${l.name || 'quelqu\'un'}` : `${l.name || 'Quelqu\'un'} t'a rendu`);
    const row = (x) => `<div class="c-ln gp-pay"><span class="w">${esc(short(x.money.date))}</span><span class="t"><b>${esc([...new Set(x.lines.map(what))].join(', '))}</b><small>${esc(x.money.name)}${x.money.bank ? '' : ', dans Mes Dépenses'}</small><small>${esc([...new Set(x.lines.map((l) => `« ${l.list} »`))].join(', '))}${x.lines.length > 1 ? `, ${x.lines.length} lignes` : ''}</small><small class="gp-ok">${icon('check')}${esc(x.why)}</small><button type="button" class="gp-not" data-gp="untie" data-id="${esc(x.money.id)}" aria-label="Ce n'est pas ça : ${esc(what(x.lines[0]))}, ${esc(eur(x.money.amount))}">Ce n'est pas ça</button></span><span class="gp-end">${num(x.money.amount)}</span></div>`;
    const top = t.links.slice(0, 20);
    const more = t.links.slice(20);
    const page = (list) => `<div class="c-page">${list.map(row).join('')}</div>`;
    return `<div class="gp gp-lines"><div class="gp-bar">${btn('back', `${icon('left')}Groupes`, 'text')}<span class="c-grow"></span>${t.undo ? btn('unties', `${icon('undo')}Annuler`, 'text', ' title="Défaire le dernier geste"') : ''}</div>
      ${t.blind ? (t.bank === 'locked' ? locked('Tes virements reviennent juste après.') : say('Ta banque ne se lit pas pour l\'instant.')) : ''}${askHtml(t, 'tie')}
      <section class="c-tile gp-tile"><h2 class="gp-h" tabindex="-1">Reliés à tes Tricounts</h2>${top.length ? page(top) : `<p class="gp-none">${t.blind ? 'Rien à montrer.' : 'Rien pour l\'instant.'}</p>`}
      ${more.length ? `<details class="gp-add" data-k="older"><summary>${icon('down')}${more.length} plus anciens</summary>${page(more)}</details>` : ''}<p class="gp-small">Pour t'y retrouver seulement : rien n'est écrit dans Tricount ni dans Mes Dépenses.</p></section></div>`;
  }

  // ---------- un achat : remboursé ou pas, son nom, son prix ----------
  const priceField = (label, value = '') => `<label class="c-fld">${label}<input class="c-in" name="total" inputmode="decimal" autocomplete="off" maxlength="12" value="${esc(value)}"></label>`;
  function costHtml(v, id) {
    const b = v.buys.find((x) => x.id === id);
    if (!b) return null;
    const left = b.owed.filter((o) => o.left);
    const even = (o) => !(v.people.find((p) => p.id === o.id)?.rest > 0); // à jour dans tout le groupe
    const row = (o) => `<li><span class="c-grow">${esc(o.name)}${b.paid && !o.left ? `<small class="gp-ok">${icon('check')}Remboursé</small>` : even(o) ? `<small class="gp-ok">${icon('check')}Ne te doit plus rien</small>` : ''}</span>${num(o.left || o.share)}${b.paid && !o.left && b.owed.length > 1 ? btn('unpaid', 'Pas encore', 'text', ` data-id="${esc(b.id)}" data-who="${esc(o.id)}" aria-label="${esc(o.name)} n'a pas encore remboursé"`) : ''}</li>`;
    const back = b.mine && b.owed.length ? `<h3>${left.length ? 'La part de chacun' : 'Remboursé par tous'}</h3><ul class="gp-owed">${b.owed.map(row).join('')}</ul>
      ${left.length ? btn('paid', `${icon('check')}Tout le monde m'a remboursé cet achat`, 'main gp-wide', ` data-id="${esc(b.id)}"`) : btn('unpaid', 'Ce n\'est pas réglé', '', ` data-id="${esc(b.id)}"`)}
      <p class="gp-small">${left.length ? 'Pour cet achat seulement : le groupe reste ouvert, et les autres dettes ne bougent pas.' : `Tu l'as dit le ${esc(full(b.paid))}. Les autres dettes du groupe n'ont pas bougé.`}</p>` : '';
    return `<div class="gp gp-lines"><div class="gp-bar">${btn('toone', `${icon('left')}${esc(v.name)}`, 'text')}</div>
      <section class="c-tile gp-tile"><h2 class="gp-h" tabindex="-1">${esc(b.label)}</h2><p>${num(b.amount)} en tout${b.mine ? '' : `, payé par ${esc(b.by)}`}. Ta part : ${num(b.share)}</p>${back}</section>
      <section class="c-tile gp-tile"><h3>Corriger cet achat</h3>${b.hand ? `<form class="gp-form" data-form="cost" data-id="${esc(b.id)}"><label class="c-fld">C'est quoi ?<input class="c-in" name="label" maxlength="60" autocomplete="off" value="${esc(b.label)}" required></label>${priceField('Prix en tout (€)', b.total == null ? '' : plain(b.total))}<p class="gp-small">Prix vide : ce qui est payé pour l'instant.</p>${formEnd('Enregistrer')}</form>` : `<p class="gp-small">Son nom et son prix viennent de « ${esc(b.from)} » : ils se corrigent dans Tricount.</p>`}</section></div>`;
  }

  // ---------- choisir un paiement sur le compte ----------
  const debitRows = (d, picked, act) => `${d.rows.map((o) => `<button type="button" class="gp-row gp-debit" data-gp="${act}" data-ref="${esc(o.ref)}"${picked ? ` aria-pressed="${Boolean(picked[o.ref])}"` : ''}><span class="c-grow"><b>${esc(o.name)}</b><small>${esc(full(o.date))}${o.memo && o.memo !== o.name ? `, ${esc(o.memo)}` : ''}</small></span>${num(o.amount)}${picked ? `<span class="gp-tick" aria-hidden="true">${icon('check')}</span>` : ''}</button>`).join('') || `<p class="gp-none">${d.blind ? 'Ta banque ne se lit pas pour l\'instant.' : 'Aucun paiement trouvé.'}</p>`}${d.more ? '<p class="gp-small">Il y en a d\'autres : cherche un nom ou un montant.</p>' : ''}`;
  const findField = (q) => `<label class="c-fld"><span class="c-sr">Chercher un paiement</span><input class="c-in" type="search" name="find" autocomplete="off" maxlength="60" placeholder="Un nom, un montant" value="${esc(q)}"></label>`;
  function bankHtml(v, d, q) {
    const mine = v.costs.filter((c) => c.by === 'me');
    const wait = mine.find((c) => v.pays.some((p) => p.from === 'rest' && p.cost === c.id));
    return `<div class="gp gp-lines"><div class="gp-bar">${btn('toone', `${icon('left')}${esc(v.name)}`, 'text')}</div><div class="c-tile gp-tile"><h2 class="gp-h" tabindex="-1">Quel paiement ?</h2>
      ${mine.length ? `<label class="c-fld">Pour<select class="c-in" name="cost" data-gp="cost">${mine.map((c) => `<option value="${esc(c.id)}"${c === wait ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}<option value=""${wait ? '' : ' selected'}>Un nouvel achat</option></select></label>` : ''}
      ${findField(q)}<div class="gp-debits" data-act="take">${debitRows(d, null, 'take')}</div></div></div>`;
  }

  // le paiement choisi est un nouvel achat : son nom, et son prix s'il n'est pas tout payé ; rien n'est gardé avant
  function nameHtml(o) {
    return `<div class="gp gp-new-page"><div class="gp-bar">${btn('tobank', `${icon('left')}Un autre paiement`, 'text')}</div>
      <form class="c-tile gp-step" data-form="take" data-ref="${esc(o.ref)}"><h2 class="gp-h" tabindex="-1">C'est quoi ?</h2><p>${num(o.amount)}, le ${esc(full(o.date))}. ${esc(o.name)}</p>
      <label class="c-fld"><span class="c-sr">Le nom de cet achat</span><input class="c-in gp-big" name="label" maxlength="60" autocomplete="off" placeholder="La location, les billets…" value="${esc(o.memo || '')}"></label>
      ${priceField('Prix en tout, si tu n\'as pas tout payé (€)')}${formEnd('Ajouter au groupe')}</form></div>`;
  }

  function sendHtml(v) {
    const t = v.budget.todo[0];
    const month = t.date.length === 7;
    return `<form class="gp-form gp-send" data-form="send" data-key="${esc(t.key)}" data-part="${t.part}">
      <p class="gp-send-t"><b>${esc(t.label)}, ${esc(full(t.date))}</b>${t.owed ? `Payé par ${esc(t.owed)}. Ta part : ${num(t.part)}` : t.part < t.amount ? `Paiement de ${num(t.amount)}, dont ta part : ${num(t.part)}` : `Paiement de ${num(t.amount)}`}</p>
      ${v.budget.todo.length > 1 ? `<p class="gp-small">Il en reste ${v.budget.todo.length}, de dates différentes. Tu les ajoutes un par un.</p>` : ''}
      <div class="gp-two"><label class="c-fld">Catégorie${v.guessed ? ' (devinée)' : ''}<select class="c-in" name="category" required><option value="">Choisis</option>${(v.categories || []).map((c) => `<option value="${esc(c.name)}"${c.name === v.category ? ' selected' : ''}>${esc(`${c.icon} ${c.name}`.trim())}</option>`).join('')}</select></label>
      ${month ? `<label class="c-fld">Quel jour de ${LONG[t.date.slice(5) - 1]} ?<input class="c-in" type="date" name="date" min="${t.date}-01" max="${t.date}-${new Date(t.date.slice(0, 4), Number(t.date.slice(5)), 0).getDate()}" value="${t.date}-01" required></label>` : ''}</div>
      <div class="gp-like"></div>${formEnd(`Ajouter ${esc(eur(t.part))}`, btn('unsend', 'Pas maintenant', 'text'))}</form>`;
  }
  const likeHtml = (list) => `<b>Déjà dans Mes Dépenses ?</b>${list.map((x) => `<div class="gp-m"><span class="c-grow">${esc(x.desc)}, ${esc(eur(Math.round(x.amount * 100)))}, ${esc(full(String(x.date).slice(0, 10)))}</span><button type="button" class="c-b" data-gp="same" data-v="${esc(x.id)}">C'est la même</button></div>`).join('')}`;

  function budgetHtml(v, ui) {
    if (!v.connected) return say('Relie Mes Dépenses pour y ajouter ta part.', '', ui.prefs ? `<div>${btn('prefs', 'Ouvrir les réglages')}</div>` : '');
    const b = v.budget;
    if (!b) return say(`Mes Dépenses ne répond pas. ${esc(v.money || '')}`, 'bad', `<div>${btn('again', 'Réessayer')}</div>`);
    const alerts = b.alerts.map((a) => say(`<b>${esc(a.title)}</b><p>${esc(a.text)}</p><ul>${a.items.map((i) => `<li>${esc(i.desc)}, ${esc(eur(i.amount))}, ${esc(full(i.date))}</li>`).join('')}</ul>`, 'bad')).join('');
    // tout est payé et déjà compté, mais pour trop peu : un paiement de plus compterait deux fois
    const short = !b.todo.length && b.left && b.counted && v.pays.length && !v.unpaid;
    const line = short ? `Il manque ${esc(eur(b.left))}. Tes paiements y sont déjà : corrige « ma part » dans Mes Dépenses.` : !b.todo.length && b.left ? 'Choisis ou note un paiement pour ajouter ta part.' : b.whole ? 'Tu notes le prix entier et chaque remboursement en « Revenus » : c\'est juste aussi, ta part n\'est pas à ajouter.'
      : v.moves ? 'Un remboursement vu à plusieurs endroits ne compte qu\'une fois.' : b.left && b.counted ? `Il reste ${esc(eur(b.left))} de ta part à ajouter.` : '';
    const box = `<div class="gp-budget"><b>Dans ton budget : ${num(b.counted)}</b>${line ? `<p>${line}</p>` : ''}${b.later ? `<p>Ta part des achats payés par les autres, ${esc(eur(b.later))}, comptera quand tu les rembourseras.</p>` : ''}</div>`;
    if (!b.todo.length) return `${alerts}${box}${!b.whole && v.myShare && !b.left && !b.later && !b.alerts.length ? `<p class="gp-done">${icon('check')}Ta part y est.</p>` : ''}`;
    if (!b.ready && v.closed && !v.blind && !ui.send) return `${alerts}${box}${btn('send', 'Ajouter ma part à mes dépenses', 'main gp-go')}`;
    if (!b.ready) return `${alerts}${box}<button type="button" class="c-b main gp-go" disabled>Ajouter ma part à mes dépenses</button><p class="gp-small">${v.blind ? 'Quand tout se lira de nouveau.' : 'Réponds d\'abord à la question en haut : elle change peut-être ta part.'}</p>`;
    return `${alerts}${box}${ui.send ? sendHtml(v) : btn('send', b.counted ? `Ajouter le reste de ma part, ${esc(eur(b.left))}` : 'Ajouter ma part à mes dépenses', 'main gp-go')}`;
  }

  function askHtml(v, act = 'answer') {
    const a = v.asks[0];
    if (!a) return '';
    return `<section class="gp-ask c-tile" aria-label="Question"><p class="gp-count">${v.asks.length > 1 ? `Question 1 sur ${v.asks.length}` : 'Une question'}</p><p class="gp-q">${esc(a.text)}</p>
      ${a.note ? `<p class="gp-note">${esc(a.note)}</p>` : ''}${a.items ? `<ul>${a.items.map((i) => `<li><b>${esc(i.name)}</b> ${num(i.amount)}<small>${esc(i.sub)}</small></li>`).join('')}</ul>` : ''}
      <div class="gp-acts">${a.choices.map((c, i) => btn(act, esc(c.label), i === 0 && a.choices.length < 4 && a.kind !== 'who' && c.label.startsWith('Oui') ? 'gp-yes' : '', ` data-ask="${esc(a.id)}" data-v="${esc(c.v)}"`)).join('')}</div>${a.why ? `<p class="gp-small">${esc(a.why)}</p>` : ''}</section>`;
  }

  // les mots et le geste de l'accueil (lib/needs.js)
  const locked = (why) => say(`<b>Ta banque attend ton mot de passe Cortex.</b> ${esc(why)}`, '', `<div>${btn('unlock', 'Déverrouiller')}</div>`);
  function blindText(v) {
    if (v.bank === 'locked') return 'Des paiements ou des remboursements de ce groupe manquent.';
    if (v.lost.length) return '';
    return v.needMe.length ? '' : 'Ta banque ne se lit pas pour l\'instant : des paiements ou des remboursements de ce groupe manquent.';
  }
  // tout le groupe : ce que le clic arrête, dit avant ; ou un seul achat
  function allHtml(v) {
    const some = v.buys.filter((b) => b.mine && b.owed.some((o) => o.left)).sort((a, b) => b.amount - a.amount).slice(0, 4);
    return `<div class="gp-send gp-form gp-all-q" role="group" aria-label="Régler tout le groupe ?"><p class="gp-send-t"><b>Régler tout le groupe ?</b>Cortex ne cherchera plus les remboursements et ne te demandera plus rien ici. Ce que tu dois aux autres reste. Tu pourras rouvrir.</p>
      <div class="gp-acts">${btn('allyes', 'Oui, tout est réglé', 'main')}${btn('noall', 'Pas maintenant', 'text')}</div>
      ${some.length ? `<p class="gp-label">Un seul achat est remboursé ? Le groupe reste ouvert.</p><div class="c-chips">${some.map((b) => `<button type="button" class="c-chip" data-gp="cost" data-id="${esc(b.id)}"><span class="c-cut">${esc(b.label)}</span></button>`).join('')}</div>` : ''}</div>`;
  }
  function groupHtml(v, ui = {}) {
    const when = span(v.start, v.end);
    const tri = v.sources.filter((s) => s.kind === 'tricount');
    const src = v.sources.map((s) => (s.kind === 'tricount' ? `<button type="button" class="c-chip" data-gp="lines" data-id="${esc(s.id)}">${icon('link')}<span class="c-cut">${esc(s.name)}</span></button>` : `<span class="c-chip gp-src">${icon(s.kind === 'bank' ? 'coin' : 'pen')}${esc(s.name)}</span>`)).join('');
    const blind = v.blind && blindText(v);
    const owing = v.people.filter((p) => p.rest < 0);
    const others = v.people.filter((p) => p.rest >= 0);
    const calm = others.length > 8 ? others.filter((p) => !p.rest) : []; // à jour : repliés quand on est nombreux
    const budget = budgetHtml({ ...v, moves: v.people.some((p) => p.backs.some((b) => b.places.length > 1)) }, ui);
    const figure = (name, c) => `<div><dt>${name}</dt><dd>${num(c)}</dd></div>`;
    const paid = (inside) => `<section class="c-tile gp-tile"><div class="gp-th"><h3>Ce que tu as payé</h3></div>${paidHtml(v)}
        <div class="gp-th gp-from"><p class="gp-label">D'où viennent ces infos</p>${tri.length ? btn('reread', 'Relire', 'text', ` aria-label="Relire ${tri.length > 1 ? 'les Tricounts' : 'le Tricount'}"`) : ''}</div><div class="c-chips">${src}<button type="button" class="c-chip src" data-gp="edit">${icon('plus')}Un Tricount</button></div>
        ${v.apart.length ? `<details class="gp-add" data-k="apart"><summary>${icon('warn')}Pas compté (${v.apart.length})</summary><ul class="gp-apart">${v.apart.map((a) => `<li>${esc(a.label)}${a.amount ? `, ${esc(eur(a.amount))}` : ''}<small>${esc(a.why)}</small></li>`).join('')}</ul></details>` : ''}
        ${inside ? budget : ''}</section>`;
    const got = `<section class="c-tile gp-tile"><div class="gp-th"><h3>Qui t'a remboursé</h3>${v.owing ? `<span>${v.settled} sur ${v.owing}</span>` : ''}</div>
        ${others.length ? others.filter((p) => !calm.includes(p)).map(personHtml).join('') + (calm.length ? `<details class="gp-add" data-k="calm"><summary>${icon('check')}À jour (${calm.length})</summary>${calm.map(personHtml).join('')}</details>` : '') : v.people.length ? '<p class="gp-none">Personne ne te doit rien.</p>' : `<p class="gp-none">Personne d'autre pour l'instant.</p>${btn('edit', 'Ajouter des personnes')}`}
        ${v.owed && !v.closed ? (ui.all ? allHtml(v) : btn('allok', `${icon('check')}Tout le monde m'a remboursé`, 'gp-wide')) : ''}</section>`;
    const owe = owing.length || v.others.length ? `<section class="c-tile gp-tile"><div class="gp-th"><h3>Ce que tu dois</h3>${v.owe ? `<span>${num(v.owe)}</span>` : ''}</div>${owing.map(personHtml).join('') || `<p class="gp-none">Rien.</p>`}${othersHtml(v)}</section>` : '';
    const top = `<div class="gp-bar">${btn('back', `${icon('left')}Groupes`, 'text')}<span class="c-grow"></span>${v.undo ? btn('undo', `${icon('undo')}Annuler`, 'text', ' title="Défaire le dernier geste"') : ''}${btn('edit', `${icon('pen')}Modifier`)}</div>
      <header class="c-seyes c-on-ink gp-top"><div class="c-grow"><h2 class="gp-h" tabindex="-1">${esc(v.name)}</h2><p>${esc([when, `à ${v.count}`, v.total ? `${eur(v.total)} en tout` : ''].filter(Boolean).join(', '))}</p></div>
        <dl>${figure('Tu as payé', v.paid)}${figure('Ta part', v.myShare)}${v.owed && !v.closed ? figure('On te doit', v.owed) : ''}${v.owe ? figure('Tu dois', v.owe) : ''}</dl></header>`;
    const warn = `${blind && !v.closed ? (v.bank === 'locked' ? locked(blind) : say(esc(blind))) : ''}${v.lost.map((l) => say(esc(l.text), '', `<div>${btn('drop', 'Le retirer du groupe', '', ` data-line="${esc(l.id)}" data-arm="Oui, le retirer"`)}</div>`)).join('')}${v.needMe.map(whoAreYou).join('')}`;
    if (v.closed) {
      return `<div class="gp gp-one">${top}${warn}
      <div class="c-say ok" role="note">${icon('check')}<div class="c-grow"><b>Tout le monde t'a remboursé</b><p>Tu l'as dit le ${esc(full(v.closed))}.${v.owed ? ` Depuis, il y a ${esc(eur(v.owed))} de plus à te rendre.` : ''}</p></div>${btn('reopen', 'Rouvrir')}</div>
      ${ui.send ? askHtml(v) : ''}<section class="c-tile gp-tile"><h3>Ta part : ${num(v.myShare)}</h3>${budget}</section>${v.owe ? owe : ''}
      <details class="gp-add" data-k="all"><summary>${icon('down')}Voir le détail</summary><div class="gp-cols">${paid(false)}<div class="gp-col">${got}${v.owe ? '' : owe}</div></div></details></div>`;
    }
    return `<div class="gp gp-one">${top}${warn}${askHtml(v)}<div class="gp-cols">${paid(true)}<div class="gp-col">${got}${owe}</div></div></div>`;
  }

  // ---------- nouveau groupe : une question à la fois ----------
  const STEPS = ['name', 'lists', 'people', 'total'];
  function steps(dr, d) { return STEPS.filter((s) => (s === 'lists' ? d.lists.some((l) => l.me) : true)); }
  const membersOf = (dr, d, how) => d.lists.filter((l) => (how === 'all' ? dr.lists[l.id] === 'all' : l.me)).flatMap((l) => l.members.filter((m) => m.uuid !== l.me).map((m) => ({ name: m.name, who: `${l.id}:${m.uuid}`, from: l.title })));
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  function newHtml(dr, d) {
    const list = steps(dr, d);
    const at = list.indexOf(dr.step);
    const q = {
      name: () => `<h2 class="gp-h" tabindex="-1">C'est pour quoi ?</h2><label class="c-fld"><span class="c-sr">Nom du groupe</span><input class="c-in gp-big" name="name" maxlength="60" autocomplete="off" placeholder="Vacances d'été, cadeau pour Farah…" value="${esc(dr.name)}"></label>`,
      lists: () => `<h2 class="gp-h" tabindex="-1">C'est dans un Tricount ?</h2><p>Tu peux en choisir plusieurs, ou aucun. Cortex les lit, il n'y change rien.</p>${d.lists.filter((l) => l.me).map((l) => `<fieldset class="gp-tri"><legend>${esc(l.title)}</legend><div class="c-chips">${[['', 'Non'], ['some', 'Quelques lignes'], ...(l.used ? [] : [['all', 'En entier']])].map(([v, t]) => `<button type="button" class="c-chip" data-gp="pick" data-id="${esc(l.id)}" data-v="${v}" aria-pressed="${(dr.lists[l.id] || '') === v}">${t}</button>`).join('')}</div>${l.used ? `<small>En entier dans « ${esc(l.used)} »</small>` : ''}</fieldset>`).join('')}`,
      people: () => {
        const fixed = membersOf(dr, d, 'all').filter((p, i, all) => all.findIndex((x) => same(x.name, p.name)) === i);
        const every = membersOf(dr, d, '');
        // le même prénom dans deux Tricounts : peut-être deux personnes, donc deux boutons, avec leur Tricount
        const known = every.filter((p) => ![...fixed, ...dr.people].some((x) => same(x.name, p.name))).slice(0, 16).map((p) => ({ ...p, label: every.filter((x) => same(x.name, p.name)).length > 1 ? `${p.name}, ${p.from}` : p.name }));
        return `<h2 class="gp-h" tabindex="-1">Avec qui ?</h2><p>Toi, tu y es déjà.</p><div class="c-chips gp-names">${fixed.map((p) => `<span class="c-chip gp-src">${esc(p.name)}</span>`).join('')}${dr.people.map((p) => `<button type="button" class="c-chip" aria-pressed="true" data-gp="unname" data-v="${esc(p.name)}" aria-label="Retirer ${esc(p.name)}">${esc(p.name)}${icon('x')}</button>`).join('')}</div>
          <div class="gp-addname"><label class="c-fld c-grow"><span class="c-sr">Un prénom</span><input class="c-in gp-big" name="person" maxlength="60" autocomplete="off" placeholder="Un prénom, puis Entrée"></label>${btn('addname', 'Ajouter')}</div>
          ${known.length ? `<p class="gp-label">Dans tes Tricounts</p><div class="c-chips">${known.map((p) => `<button type="button" class="c-chip" data-gp="addknown" data-v="${esc(p.name)}" data-who="${esc(p.who)}">${icon('plus')}<span class="c-cut">${esc(p.label)}</span></button>`).join('')}</div>` : ''}`;
      },
      total: () => `<h2 class="gp-h" tabindex="-1">Tu as payé un gros achat ?</h2><p>La location, le cadeau… ${Object.keys(dr.lists).length ? 'S\'il est déjà dans le Tricount choisi, passe.' : 'Passe si c\'est quelqu\'un d\'autre.'}</p><label class="c-fld">C'est quoi ?<input class="c-in" name="label" maxlength="60" autocomplete="off" placeholder="La location" value="${esc(dr.label || '')}"></label><label class="c-fld">Son prix en tout (€)<input class="c-in gp-big c-num" name="total" inputmode="decimal" autocomplete="off" maxlength="12" placeholder="0,00" value="${esc(dr.total)}"></label>
          ${dr.debits?.rows.length || dr.q ? `<p class="gp-label">Déjà payé sur ton compte ? Touche le ou les paiements.</p>${findField(dr.q || '')}<div class="gp-debits" data-act="op">${debitRows(dr.debits, dr.ops, 'op')}</div>` : ''}`,
    }[dr.step]();
    const last = at === list.length - 1;
    return `<div class="gp gp-new-page"><div class="gp-bar">${btn(at ? 'prev' : 'back', `${icon('left')}${at ? 'Retour' : 'Groupes'}`, 'text')}<span class="c-grow"></span><span class="gp-small">${at + 1} sur ${list.length}</span></div>
      <form class="c-tile gp-step" data-form="new">${q}<p class="gp-err" role="alert"></p><div class="gp-acts"><button type="submit" class="c-b main">${last ? 'Créer le groupe' : 'Suivant'}</button>${dr.step === 'total' ? btn('nototal', 'Passer', 'text') : ''}</div></form></div>`;
  }

  // ---------- modifier ----------
  const personRow = (p) => `<div class="gp-er" data-id="${esc(p.id || '')}"><label class="c-grow"><span class="c-sr">Prénom</span><input class="c-in" name="pname" maxlength="60" autocomplete="off" value="${esc(p.name)}"${p.id === 'me' ? ' disabled' : ''} placeholder="Un prénom"></label><label class="gp-parts"><input class="c-in c-num" name="parts" type="number" min="0" max="20" step="0.5" value="${p.parts ?? 1}" aria-label="Nombre de parts"><span>part${(p.parts ?? 1) > 1 ? 's' : ''}</span></label>${p.id === 'me' ? '<span class="gp-x"></span>' : `<button type="button" class="c-ib gp-x" data-gp="unperson" aria-label="Retirer cette personne">${icon('x')}</button>`}</div>`;
  function editHtml(v, d) {
    const people = [{ id: 'me', name: 'Toi', parts: v.meParts }, ...v.people.filter((p) => !p.guest)];
    const tri = d.lists.filter((l) => l.me).map((l) => { const s = v.sources.find((x) => x.id === l.id && (x.all || x.n)); return `<div class="gp-m"><span class="c-grow"><b>${esc(l.title)}</b><small>${s ? (s.all ? 'En entier' : many(s.n, 'ligne')) : l.used ? `En entier dans « ${esc(l.used)} »` : 'Pas dans ce groupe'}</small></span>${btn('lines', 'Choisir', '', ` data-id="${esc(l.id)}"`)}</div>`; }).join('');
    return `<div class="gp gp-edit"><div class="gp-bar">${btn('toone', `${icon('left')}${esc(v.name)}`, 'text')}</div>
      ${d.lists.filter((l) => !l.me).map(whoAreYou).join('')}
      <form class="c-tile gp-tile" data-form="save"><h2 class="gp-h" tabindex="-1">Modifier le groupe</h2>
        <label class="c-fld">Nom du groupe<input class="c-in" name="name" maxlength="60" autocomplete="off" value="${esc(v.name)}"></label>
        <div class="gp-two"><label class="c-fld">Du<input class="c-in" type="date" name="start" value="${esc(v.start || '')}"></label><label class="c-fld">Au<input class="c-in" type="date" name="end" value="${esc(v.end || '')}"></label></div>
        ${v.costs.length ? '<p class="gp-small">Un achat se corrige sur sa page : touche son nom dans le groupe.</p>' : ''}
        <h3>Les personnes</h3><p class="gp-small">Un couple : 2 parts. Un enfant : une demi-part.</p><div class="gp-people">${people.map(personRow).join('')}</div>${btn('person', `${icon('plus')}Une personne`)}
        ${formEnd('Enregistrer', btn('toone', 'Annuler', 'text'))}</form>
      ${tri ? `<section class="c-tile gp-tile"><h3>Les Tricounts</h3>${tri}</section>` : ''}
      <div class="gp-acts">${btn(v.archived ? 'unshelve' : 'shelve', v.archived ? 'Ressortir ce groupe' : 'Ranger ce groupe')}<span class="gp-small">${v.archived ? 'Il est replié en bas de la liste.' : 'Replié en bas de la liste, il ne demande plus rien.'}</span></div>
      <div class="gp-acts">${btn('remove', 'Supprimer ce groupe', 'danger', ' data-arm="Oui, supprimer"')}<span class="gp-small">Mes Dépenses et tes Tricounts ne changent pas.</span></div></div>`;
  }

  // ---------- les lignes d'un tricount ----------
  function linesHtml(l, name) {
    const KIND = { refund: 'Remboursement', income: 'Revenu', other: 'Autre' };
    return `<div class="gp gp-lines"><div class="gp-bar">${btn('toone', `${icon('left')}${esc(name)}`, 'text')}</div><form class="c-tile gp-tile" data-form="lines" data-list="${esc(l.id)}">
      <h2 class="gp-h" tabindex="-1">${esc(l.title)}</h2><label class="gp-check gp-all"><input type="checkbox" class="c-ck" name="all" data-gp="all"${l.all ? ' checked' : ''}><span><b>Tout ce Tricount</b><small>Les nouvelles lignes viendront aussi</small></span></label>
      <div class="gp-ls">${l.lines.map((x) => `<label class="gp-check${x.taken ? ' gp-off' : ''}"><input type="checkbox" class="c-ck" name="k" value="${esc(x.key)}"${x.on && !x.taken ? ' checked' : ''}${x.taken ? ' disabled' : ''}><span class="c-grow">${esc(x.label)}<small>${esc(full(x.date))}, ${KIND[x.kind] ? KIND[x.kind] + ', ' : ''}payé par ${esc(x.by)}${x.taken ? ', dans un autre groupe' : ''}</small></span>${x.amount == null ? '' : num(x.amount)}</label>`).join('') || '<p class="gp-none">Aucune ligne.</p>'}</div>
      ${formEnd('Enregistrer', btn('toone', 'Annuler', 'text'))}</form></div>`;
  }

  // ---------- l'écran ----------
  // host : { get(url), post(url, body), say(erreur) → texte, prefs() ou rien, unlock() : déverrouiller la banque, moved(vue) : pour le geste Retour du téléphone }
  function mount(el, host) {
    const st = { view: 'list', id: null, d: null, v: null, l: null, draft: null, cost: null, took: null, all: false, send: false, seq: 0, busy: false, dirty: false, late: false, reading: false };
    const $ = (s) => el.querySelector(s);
    const html = () => ({ list: () => listHtml(st.d), one: () => groupHtml(st.v, { send: st.send, all: st.all, prefs: Boolean(host.prefs) }), new: () => newHtml(st.draft, st.d), edit: () => editHtml(st.v, st.d), lines: () => linesHtml(st.l, st.v.name), bank: () => bankHtml(st.v, st.debits, st.q), name: () => nameHtml(st.took), cost: () => costHtml(st.v, st.cost) || groupHtml(st.v), ties: () => tiesHtml(st.t) }[st.view]());
    function draw({ focus = false } = {}) {
      const open = [...el.querySelectorAll('details[data-k][open]')].map((x) => x.dataset.k);
      const shut = [...el.querySelectorAll('details[data-k]:not([open])')].map((x) => x.dataset.k);
      const from = document.activeElement?.closest?.('[data-gp]');
      const again = from && el.contains(from) && !focus ? ['gp', 'id', 'line', 'v'].filter((k) => from.dataset[k] !== undefined).map((k) => `[data-${k}="${CSS.escape(from.dataset[k])}"]`).join('') : null;
      st.dirty = false;
      el.innerHTML = html();
      if (!focus) for (const x of el.querySelectorAll('details[data-k]')) if (open.includes(x.dataset.k)) x.open = true; else if (shut.includes(x.dataset.k)) x.open = false;
      if (focus) { (['new', 'name'].includes(st.view) ? $('input') || $('.gp-h') : $('.gp-h'))?.focus({ preventScroll: true }); el.scrollIntoView?.({ block: 'nearest' }); } else if (again) (el.querySelector(again) || $('.gp-ask button') || $('.gp-h'))?.focus({ preventScroll: true });
      if (st.late) changed(); // ce qui attendait la fin d'une saisie ou d'un geste
    }
    const go = (view, more = {}) => { Object.assign(st, { send: false, all: false }, more, { view }); draw({ focus: true }); host.moved?.(view); };
    const broken = (e) => { el.innerHTML = `<div class="gp">${say(esc(host.say(e)), 'bad', `<div>${btn('again', 'Réessayer')} ${st.view === 'list' ? '' : btn('back', 'Groupes', 'text')}</div>`)}</div>`; };
    // une saisie, un envoi, un bouton qui attend sa confirmation ou une autre page : rien ne se redessine tout seul
    const held = () => st.busy || st.dirty || st.send || $('.gp-armed') || !['one', 'list', 'ties', 'cost'].includes(st.view);
    // quiet : personne ne l'a demandée (changed)
    async function load({ focus = false, quiet = false } = {}) {
      const seq = ++st.seq;
      st.late = false; // ce qui change à partir d'ici redemande une lecture
      st.reading = true;
      try {
        const [d, v, t] = await Promise.all([host.get('/api/groups'), st.id && st.view !== 'list' && st.view !== 'new' ? host.get('/api/groups/one?id=' + encodeURIComponent(st.id)) : null, st.view === 'ties' ? host.get('/api/groups/transfers') : null]);
        if (seq !== st.seq) return;
        if (quiet && held()) { st.late = true; return; } // il a commencé à taper pendant la lecture
        Object.assign(st, { d, v, t });
        draw({ focus });
      } catch (e) {
        if (seq !== st.seq) return;
        if (quiet && held()) { st.late = true; return; }
        if (e.status === 404 && st.id) { st.id = null; st.view = 'list'; await load({ focus }); return; }
        broken(e);
      } finally { if (seq === st.seq) st.reading = false; }
    }
    async function open(id = null, { focus = true } = {}) {
      Object.assign(st, { view: id ? 'one' : 'list', id, send: false, all: false });
      if (!st.d) el.innerHTML = '<div class="gp" aria-busy="true"><span class="c-sk"></span><span class="c-sk"></span></div>';
      el.classList.add('gp-busy');
      await load({ focus });
      el.classList.remove('gp-busy');
      host.moved?.(st.view);
    }
    // quelque chose a changé ailleurs : relu, sauf pendant une saisie ou un envoi (relu juste après)
    function changed() {
      if (!st.d || !el.isConnected) return;
      if (held()) { st.late = true; return; }
      clearTimeout(changed.t);
      changed.t = setTimeout(() => { if (held()) st.late = true; else load({ quiet: true }); }, 250);
    }
    const errorAt = (form, text) => { const p = form?.querySelector('.gp-err'); if (p) p.textContent = text; else host.toast(text); };
    async function act(run, form = null) {
      if (st.busy) return;
      st.busy = true;
      st.seq++; // une lecture partie avant ce geste ne le recouvre pas : elle se refait après
      if (st.reading) { st.late = true; st.reading = false; }
      el.classList.add('gp-busy');
      for (const b of form?.querySelectorAll('button[type="submit"]') || []) b.disabled = true;
      if (form) errorAt(form, '');
      try { await run(); } catch (e) {
        const stale = e.status === 409 && !e.data?.maybe && (!form || form.dataset.form === 'send'); // ce qui est montré n'est plus vrai : relu, avec sa question
        if (form?.isConnected && !stale) errorAt(form, host.say(e)); else host.toast(host.say(e));
        if (stale) { st.busy = false; st.send = false; await load(); ($('.gp-ask button') || $('.gp-h'))?.focus(); }
      } finally {
        st.busy = false;
        el.classList.remove('gp-busy');
        for (const b of form?.isConnected ? form.querySelectorAll('button[type="submit"]') : []) b.disabled = false;
        if (st.late) changed();
      }
    }
    const debits = (q = '', id = null) => host.get(`/api/groups/debits?q=${encodeURIComponent(q)}${id ? `&id=${encodeURIComponent(id)}` : ''}`);
    const post = (what, body) => host.post('/api/groups/' + what, body);
    const mine = async (what, body, { focus = false } = {}) => { st.v = await post(what, { id: st.id, ...body }); st.view = 'one'; st.all = false; draw({ focus }); };
    // depuis la page d'un achat : retour au groupe
    const home = async (what, body, said) => { await mine(what, body, { focus: true }); host.moved?.('one'); host.toast(said); };

    const tied = (body) => act(async () => { st.t = await post('transfers', body); draw(); if (body.undo) host.toast('Annulé.'); });

    const clicks = {
      open: (b) => open(b.dataset.id), back: () => open(null), again: () => load(), toone: () => { go('one'); load(); },
      prefs: () => host.prefs(), unlock: () => host.unlock(),
      ties: () => act(async () => { const t = await host.get('/api/groups/transfers'); st.id = null; go('ties', { t }); }),
      tie: (b) => tied({ ask: b.dataset.ask, choice: b.dataset.v }),
      untie: (b) => tied({ not: b.dataset.id }),
      unties: () => tied({ undo: true }),
      new: () => go('new', { draft: { step: 'name', name: '', lists: {}, people: [], total: '', ops: {}, q: '', debits: null } }),
      idea: (b) => act(async () => { const v = await post('new', { idea: b.dataset.id }); go('one', { v, id: v.id }); }),
      dismiss: (b) => act(async () => { await post('dismiss', { idea: b.dataset.id }); st.busy = false; await load(); }),
      me: (b) => act(async () => { await host.post('/api/tricount/me', { id: b.closest('[data-list]').dataset.list, member: b.dataset.v }); await load(); }),
      undo: (b) => act(async () => { const v = await post('undo', { id: b.dataset.id || st.id }); go('one', { v, id: v.id }); host.toast('Annulé.'); }),
      answer: (b) => act(async () => { await mine('answer', { ask: b.dataset.ask, choice: b.dataset.v }); ($('.gp-ask button') || $('.gp-h')).focus({ preventScroll: true }); }),
      drop: (b) => act(() => mine('drop', { line: b.dataset.line })),
      ok: (b) => act(() => mine('settled', { who: b.dataset.who })),
      unok: (b) => act(() => mine('settled', { who: b.dataset.who, on: false })),
      allok: () => { st.all = true; draw(); $('.gp-all-q button')?.focus(); },
      noall: () => { st.all = false; draw(); $('[data-gp="allok"]')?.focus(); },
      allyes: () => act(async () => { await mine('settled', { who: 'all' }, { focus: true }); host.toast('C\'est réglé.'); }),
      cost: (b) => go('cost', { cost: b.dataset.id }),
      paid: (b) => act(() => home('settled', { cost: b.dataset.id }, 'Cet achat est réglé. Le reste ne bouge pas.')),
      unpaid: (b) => act(() => home('settled', { cost: b.dataset.id, who: b.dataset.who || undefined, on: false }, 'Noté : ce n\'est pas encore réglé.')),
      reopen: () => act(() => mine('settled', { who: 'all', on: false }, { focus: true })),
      shelve: () => act(async () => { await post('save', { id: st.id, archived: true }); await open(null); }),
      unshelve: () => act(async () => { await mine('save', { archived: false }, { focus: true }); host.moved?.('one'); }),
      reread: () => act(async () => { for (const s of st.v.sources.filter((x) => x.kind === 'tricount')) await host.post('/api/tricount/refresh', { id: s.id }); await load(); host.toast('Relu.'); }),
      bank: () => act(async () => { st.q = ''; st.debits = await debits('', st.id); go('bank'); }),
      tobank: () => go('bank'),
      take: (b) => {
        const cost = $('[name="cost"]')?.value;
        if (!cost) { go('name', { took: st.debits.rows.find((x) => x.ref === b.dataset.ref) }); return; }
        act(async () => { await mine('link', { ref: b.dataset.ref, cost }, { focus: true }); host.moved?.('one'); });
      },
      op: (b) => { const dr = st.draft; const row = dr.debits.rows.find((x) => x.ref === b.dataset.ref); if (dr.ops[row.ref]) delete dr.ops[row.ref]; else dr.ops[row.ref] = row; b.setAttribute('aria-pressed', String(Boolean(dr.ops[row.ref]))); const i = $('[name="label"]'); if (dr.ops[row.ref] && i && !i.value.trim()) i.value = row.memo || ''; },
      remove: () => act(async () => { await post('remove', { id: st.id }); await open(null); }),
      edit: () => go('edit'),
      lines: (b) => act(async () => { const l = await host.get(`/api/groups/lines?id=${encodeURIComponent(st.id)}&list=${encodeURIComponent(b.dataset.id)}`); go('lines', { l }); }),
      send: () => { st.send = true; draw(); ($('.gp-send [name="category"]') || $('.gp-ask button'))?.focus(); },
      unsend: () => { st.send = false; draw(); $('.gp-go')?.focus(); },
      same: (b) => act(async () => { const f = b.closest('form'); await mine('same', { key: f.dataset.key, expense: b.dataset.v }); st.send = false; draw(); host.toast('Noté : cette dépense est déjà ta part.'); }, b.closest('form')),
      person: () => { $('.gp-people').insertAdjacentHTML('beforeend', personRow({ name: '' })); $('.gp-people').lastElementChild.querySelector('input').focus(); },
      unperson: (b) => { b.closest('.gp-er').remove(); st.dirty = true; },
      pick: (b) => { const dr = st.draft; if (b.dataset.v) dr.lists[b.dataset.id] = b.dataset.v; else delete dr.lists[b.dataset.id]; for (const x of b.parentElement.children) x.setAttribute('aria-pressed', String(x === b)); },
      prev: () => { const s = steps(st.draft, st.d); keep(); st.draft.step = s[s.indexOf(st.draft.step) - 1]; draw({ focus: true }); },
      addname: () => { if (addName($('[name="person"]').value)) draw({ focus: true }); },
      addknown: (b) => { if (addName(b.dataset.v, b.dataset.who)) draw({ focus: true }); },
      unname: (b) => { st.draft.people = st.draft.people.filter((p) => p.name !== b.dataset.v); draw({ focus: true }); },
      nototal: () => { st.draft.total = ''; st.draft.label = ''; st.draft.ops = {}; act(create, $('form')); },
    };
    function addName(raw, who = undefined) {
      let ok = false;
      // « Ana, Bilal et Chloé » d'un coup
      for (const name of who ? [raw] : String(raw).split(/[,;\n]| et /).map((x) => x.trim()).filter(Boolean)) {
        if ([...st.draft.people, ...membersOf(st.draft, st.d, 'all'), { name: 'Toi' }, { name: 'Moi' }].some((p) => same(p.name, name))) { errorAt($('form'), `« ${name} » y est déjà : ajoute une lettre pour les distinguer.`); continue; }
        st.draft.people.push({ name, who });
        ok = true;
      }
      return ok;
    }
    function keep() { for (const k of ['name', 'label', 'total']) { const i = $(`[name="${k}"]`); if (i) st.draft[k] = i.value.trim(); } }
    async function create() {
      const dr = st.draft;
      const v = await post('new', { name: dr.name, lists: dr.lists, people: dr.people, label: dr.label, total: dr.total, ops: Object.keys(dr.ops) });
      const some = Object.keys(dr.lists).find((k) => dr.lists[k] === 'some');
      Object.assign(st, { v, id: v.id, draft: null });
      if (some) { st.l = await host.get(`/api/groups/lines?id=${encodeURIComponent(v.id)}&list=${encodeURIComponent(some)}`); go('lines'); } else go('one');
    }
    const forms = {
      new: (f) => {
        const dr = st.draft;
        keep();
        if (dr.step === 'name' && !dr.name) return errorAt(f, 'Donne un nom au groupe.');
        if (dr.step === 'people') {
          const typed = $('[name="person"]').value.trim();
          if (typed) { if (addName(typed)) draw({ focus: true }); return null; }
          if (!dr.people.length && !membersOf(dr, st.d, 'all').length && !Object.keys(dr.lists).length) return errorAt(f, 'Ajoute au moins une personne.');
        }
        if (dr.step === 'total' && !dr.label && (dr.total || Object.keys(dr.ops).length)) { errorAt(f, 'Dis ce que c\'est.'); $('[name="label"]').focus(); return null; }
        const list = steps(dr, st.d);
        const next = list[list.indexOf(dr.step) + 1];
        if (next === 'total' && !dr.debits) return act(async () => { dr.debits = await debits().catch(() => null); dr.step = next; draw({ focus: true }); }, f);
        if (next) { dr.step = next; draw({ focus: true }); return null; }
        return act(create, f);
      },
      back: (f, d) => act(() => mine('note', { kind: 'back', who: f.dataset.who, amount: d.get('amount'), date: d.get('date'), out: Boolean(d.get('out')) }), f),
      pay: (f, d) => act(async () => { await mine('note', { kind: 'pay', cost: d.get('cost') || undefined, label: d.get('label'), total: d.get('total'), by: d.get('by') || 'me', amount: d.get('amount'), date: d.get('date') }); $('[data-k="pay"]').open = false; }, f),
      take: (f, d) => act(async () => { await mine('link', { ref: f.dataset.ref, label: d.get('label'), total: d.get('total') }, { focus: true }); host.moved?.('one'); }, f),
      cost: (f, d) => act(() => home('save', { costs: [{ id: f.dataset.id, label: d.get('label'), total: d.get('total') }] }, 'Achat corrigé.'), f),
      lines: (f, d) => act(async () => { await mine('lines', { list: f.dataset.list, all: Boolean(d.get('all')), keys: d.getAll('k') }, { focus: true }); host.moved?.('one'); }, f),
      save: (f) => act(async () => {
        const val = (box, k) => box.querySelector(`[name="${k}"]`).value;
        const people = [...f.querySelectorAll('.gp-er')].map((r) => ({ id: r.dataset.id || undefined, name: val(r, 'pname'), parts: val(r, 'parts') })).filter((p) => p.name.trim());
        await mine('save', { name: val(f, 'name'), start: val(f, 'start'), end: val(f, 'end'), people }, { focus: true });
        host.moved?.('one');
      }, f),
      send: (f, d) => act(async () => {
        try {
          const r = await post('send', { id: st.id, key: f.dataset.key, part: Number(f.dataset.part), category: d.get('category'), date: d.get('date') || undefined, anyway: st.anyway || [] });
          st.anyway = null;
          st.v = r.group;
          st.send = r.group.budget?.ready && r.group.budget.todo.length > 0;
          draw();
          host.toast(r.already ? 'Déjà dans Mes Dépenses : rien n\'est parti deux fois.' : `Ta part est ajoutée : ${eur(Number(f.dataset.part))}.`);
          ($('.gp-send [name="category"]') || $('.gp-budget')).focus?.();
        } catch (e) {
          const like = e.data?.maybe;
          if (!like?.length) throw e;
          st.anyway = [...new Set([...(st.anyway || []), ...like.map((x) => String(x.id))])];
          f.querySelector('.gp-like').innerHTML = likeHtml(like);
          f.querySelector('[type="submit"]').textContent = 'Ajouter quand même';
        }
      }, f),
    };
    let disarm = null;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-gp]');
      if (!b || !el.contains(b)) return;
      const sure = b.classList.contains('gp-armed');
      disarm?.(); // confirmé, ou un autre bouton : celui d'avant n'attend plus
      disarm = null;
      if (b.dataset.arm && !sure) {
        const was = b.innerHTML;
        b.classList.add('gp-armed');
        b.textContent = b.dataset.arm;
        const label = b.getAttribute('aria-label');
        if (label) b.setAttribute('aria-label', `${label} : confirmer`);
        const off = () => { clearTimeout(end); b.removeEventListener('blur', off); if (!b.isConnected || !b.classList.contains('gp-armed')) return; b.classList.remove('gp-armed'); b.innerHTML = was; if (label) b.setAttribute('aria-label', label); if (st.late) changed(); };
        const end = setTimeout(off, 6000);
        b.addEventListener('blur', off);
        disarm = off;
        return;
      }
      if (b.dataset.gp !== 'send') st.anyway = b.dataset.gp === 'same' ? st.anyway : null;
      clicks[b.dataset.gp]?.(b);
    });
    el.addEventListener('submit', (e) => { const f = e.target.closest('form[data-form]'); if (!f) return; e.preventDefault(); forms[f.dataset.form](f, new FormData(f)); });
    el.addEventListener('input', (e) => {
      if (e.target.name !== 'find') { const f = e.target.closest('form'); if (f) { st.dirty = true; errorAt(f, ''); } return; }
      // chercher sur le compte : seule la liste change, la saisie reste
      const q = e.target.value;
      clearTimeout(st.find);
      st.find = setTimeout(async () => {
        const dr = st.view === 'new' ? st.draft : null;
        const d = await debits(q, dr ? null : st.id).catch(() => null);
        const box = $('.gp-debits');
        if (!d || !box || $('[name="find"]')?.value !== q) return;
        if (dr) { const picked = Object.values(dr.ops).filter((o) => !d.rows.some((x) => x.ref === o.ref)); d.rows.unshift(...picked); Object.assign(dr, { q, debits: d }); } else Object.assign(st, { q, debits: d });
        box.innerHTML = debitRows(d, dr?.ops, box.dataset.act);
      }, 200);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.name === 'find') e.preventDefault();
      if (e.key === 'Enter' && e.target.name === 'person' && e.target.value.trim()) { e.preventDefault(); clicks.addname(); }
    });
    el.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.gp === 'month') { const i = t.closest('form').querySelector('[name="date"]'); const v = i.value || today(); i.max = t.checked ? today().slice(0, 7) : today(); i.type = t.checked ? 'month' : 'date'; i.value = t.checked ? v.slice(0, 7) : v.length === 7 ? `${v}-01` : v; }
      if (t.dataset.gp === 'cost') { const more = t.closest('form, .gp-tile').querySelector('.gp-new'); if (more) more.hidden = Boolean(t.value); }
      if (t.dataset.gp === 'all') for (const k of el.querySelectorAll('[name="k"]:not(:disabled)')) k.checked = t.checked;
      if (t.name === 'k' && !t.checked) $('[name="all"]').checked = false;
      if (t.name === 'parts') t.nextElementSibling.textContent = Number(t.value) > 1 ? 'parts' : 'part';
    });
    // le geste Retour du téléphone : une vue en arrière ; false : déjà sur la liste
    const back = () => { if (st.view === 'list') return false; if (st.view === 'name') go('bank'); else if (['edit', 'lines', 'bank', 'cost'].includes(st.view)) { go('one'); load(); } else open(null); return true; };
    // le cadre redonne l'élément (onglet rouvert, dépense ajoutée ailleurs) : la page et la saisie en cours restent
    const again = () => { if (!st.d || !el.firstElementChild) return open(st.view === 'new' ? null : st.id, { focus: false }); changed(); return Promise.resolve(); };
    return { open, again, changed, back, view: () => st.view };
  }

  const api = { listHtml, groupHtml, newHtml, editHtml, linesHtml, mount, short, span, eur };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CortexGroups = api;
})(typeof window !== 'undefined' ? window : globalThis);
