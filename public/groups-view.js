// Les groupes de l'écran Argent (GET /api/groups, lib/groups.js) : la liste, un groupe (qui a remboursé, ce que tu as payé, ta
// part), « Nouveau groupe » une question à la fois, les lignes d'un tricount à cocher. Le même écran sur le PC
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
  const face = (name) => `<span class="gp-av" style="--t: var(--tint-${hue(name)})" aria-hidden="true">${esc([...String(name).trim()][0]?.toUpperCase() || '?')}</span>`;
  const btn = (act, text, kind = '', more = '') => `<button type="button" class="c-b${kind ? ' ' + kind : ''}" data-gp="${act}"${more}>${text}</button>`;
  const say = (text, kind = '', more = '') => `<div class="c-say${kind ? ' ' + kind : ''}" role="note">${icon(kind === 'ok' ? 'check' : 'warn')}<div class="c-grow">${text}${more}</div></div>`;
  // retirer : un second clic confirme, et « Annuler » reste en haut de la page
  const drop = (line, what) => `<button type="button" class="c-ib gp-x" data-gp="drop" data-line="${esc(line)}" data-arm="Retirer ?" aria-label="Retirer ${esc(what)}" title="Retirer">${icon('x')}</button>`;
  const whoAreYou = (l) => `<div class="gp-ask c-tile" data-list="${esc(l.id)}"><p class="gp-q">Dans « ${esc(l.title)} », tu es qui ?</p><div class="c-chips">${l.members.map((m) => `<button type="button" class="c-chip" data-gp="me" data-v="${esc(m.uuid)}">${esc(m.name)}</button>`).join('')}</div></div>`;

  // ---------- la liste ----------
  function listHtml(d) {
    const rows = d.groups.map((g) => {
      const when = span(g.start, g.end);
      const sub = g.asks ? `<span class="gp-dot"></span>${many(g.asks, 'question')}` : g.blind ? 'Tout ne se lit pas pour l\'instant' : esc([when, `à ${g.count}`].filter(Boolean).join(', '));
      const right = g.owed ? `<b class="gp-late">${num(g.owed)}</b><small>à te rendre</small>` : g.owe ? `<b>${num(g.owe)}</b><small>à rendre</small>` : g.total ? `<b>${num(g.total)}</b><small class="gp-ok">${icon('check')}réglé</small>` : '';
      return `<button type="button" class="gp-row" data-gp="open" data-id="${esc(g.id)}">${face(g.name)}<span class="c-grow"><b>${esc(g.name)}</b><small>${sub}</small></span><span class="gp-right">${right}</span></button>`;
    }).join('');
    const ideas = d.ideas.map((i) => `<div class="gp-idea c-tile"><div class="gp-idea-t">${face(i.title)}<span class="c-grow"><b>${esc(i.title)}</b><small>${esc(i.sub)}</small></span>${num(i.total)}</div>
      <p>Toi, ${esc(i.names.slice(0, 6).join(', '))}${i.names.length > 6 ? ` et ${many(i.names.length - 6, 'autre')}` : ''}</p>
      <div class="gp-acts">${btn('idea', 'Créer ce groupe', d.groups.length ? '' : 'main', ` data-id="${esc(i.id)}"`)}${btn('dismiss', 'Pas celui-là', 'text', ` data-id="${esc(i.id)}"`)}</div></div>`).join('');
    const lost = d.lists.filter((l) => !l.me).map(whoAreYou).join('');
    const gone = d.gone ? `<div class="c-say gp-gone" role="status">${icon('trash')}<div class="c-grow">« ${esc(d.gone.name)} » est supprimé.</div>${btn('undo', 'Annuler', '', ` data-id="${esc(d.gone.id)}"`)}</div>` : '';
    const fresh = btn('new', `${icon('plus')}Nouveau groupe`, d.groups.length || !d.ideas.length ? 'main' : '');
    const none = !rows ? `<div class="c-void"><b>Un projet à plusieurs ?</b><p>Des vacances, une coloc, un cadeau : vois ta part, qui t'a remboursé et ce qu'on te doit encore.</p>${fresh}</div>` : '';
    return `<div class="gp gp-list">${gone}${rows ? `<div class="gp-bar"><h2 class="gp-h" tabindex="-1">${many(d.groups.length, 'groupe')}</h2>${fresh}</div><div class="c-tile gp-rows">${rows}</div>` : ''}${lost}
      ${ideas ? `<h3 class="gp-h3">${rows ? 'Un autre groupe ?' : 'Tout prêt, trouvé dans tes Tricounts'}</h3><div class="gp-ideas">${ideas}</div>` : ''}${none}</div>`;
  }

  // ---------- un groupe ----------
  const dateField = (label = 'Quand', month = false) => `<label class="c-fld">${label}<input class="c-in" type="${month ? 'month' : 'date'}" name="date" value="${month ? today().slice(0, 7) : today()}" max="${month ? today().slice(0, 7) : today()}" required></label><label class="gp-check"><input type="checkbox" class="c-ck" name="month" data-gp="month"${month ? ' checked' : ''}>Je ne sais que le mois</label>`;
  const amountField = (label, value = '', more = '') => `<label class="c-fld">${label}<input class="c-in" name="amount" inputmode="decimal" autocomplete="off" maxlength="12" placeholder="0,00" value="${esc(value)}"${more}></label>`;
  const formEnd = (text, cancel = '') => `<p class="gp-err" role="alert"></p><div class="gp-acts"><button type="submit" class="c-b main">${text}</button>${cancel}</div>`;

  function personHtml(p) {
    const seen = [...new Set(p.backs.filter((b) => !b.out).flatMap((b) => b.places))].join(', ');
    const ok = p.rest <= 0 && p.due > 0;
    const sub = ok ? `${icon('check')}${esc(seen || 'Réglé par ses achats')}` : p.rest > 0 ? (p.got > 0 ? `${esc(eur(p.got))} rendus, ${esc(seen)}` : 'Rien trouvé') : p.rest < 0 ? (p.due < 0 ? 'Tu lui dois' : 'A trop rendu') : 'Rien à rendre';
    const amount = p.rest > 0 ? `<b class="gp-late">${num(p.rest)}</b>` : p.rest < 0 ? `<b>${num(-p.rest)}</b>` : p.due > 0 ? `<b>${num(p.due)}</b>` : '';
    const backs = p.backs.map((b) => `<li><span class="c-grow">${b.out ? 'Tu as rendu ' : ''}${num(b.amount)}, ${esc(full(b.date))}<small>${esc(b.places.join(', '))}${b.places.length > 1 ? ' : compté une fois' : ''}</small></span>${b.can ? drop(b.ids[b.ids.length - 1], `ce remboursement de ${p.name}`) : ''}</li>`).join('');
    const note = p.guest ? '' : `<form class="gp-form" data-form="back" data-who="${esc(p.id)}"><b>Noter un remboursement</b><div class="gp-two">${amountField('Montant (€)', p.rest ? plain(Math.abs(p.rest)) : '', ' required')}${dateField()}</div><label class="gp-check"><input type="checkbox" class="c-ck" name="out"${p.rest < 0 && p.due <= 0 ? ' checked' : ''}>C'est moi qui lui ai rendu</label>${formEnd('Noter')}</form>`;
    return `<details class="gp-p" data-k="p:${esc(p.id)}"><summary>${face(p.name)}<span class="c-grow"><b>${esc(p.name)}</b><small${ok ? ' class="gp-ok"' : ''}>${sub}</small></span>${amount}</summary><div class="gp-in">${backs ? `<ul>${backs}</ul>` : ''}${note}</div></details>`;
  }

  function paidHtml(v) {
    const rows = v.pays.map((p) => `<div class="c-ln gp-pay${p.from === 'rest' ? ' gp-wait' : ''}"><span class="w">${esc(short(p.date))}</span><span class="t"><b>${esc(p.label)}</b><small>${esc(p.sub)}</small></span><span class="gp-end">${num(p.amount)}${p.can ? drop(p.id, p.label) : ''}</span></div>`).join('');
    const others = v.others.map((o) => `<div class="c-ln gp-pay"><span class="w">${esc(short(o.date))}</span><span class="t"><b>${esc(o.label)}</b><small>Payé par ${esc(o.by)}. Ta part : ${esc(eur(o.share))}</small></span><span class="gp-end">${num(o.amount)}</span></div>`).join('');
    const wait = v.costs.filter((c) => v.pays.some((p) => p.from === 'rest' && p.cost === c.id));
    const what = [...wait, ...v.costs.filter((c) => !wait.includes(c))].map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('');
    const who = v.people.filter((p) => !p.guest).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    return `${rows ? `<div class="c-page">${rows}</div>` : '<p class="gp-none">Rien pour l\'instant.</p>'}
      <details class="gp-add" data-k="pay"><summary>${icon('plus')}Noter un paiement à la main</summary><form class="gp-form" data-form="pay">
        ${what ? `<label class="c-fld">Pour<select class="c-in" name="cost" data-gp="cost">${what}<option value="">Autre chose…</option></select></label>` : ''}
        <div class="gp-new"${what ? ' hidden' : ''}><label class="c-fld">C'est quoi<input class="c-in" name="label" maxlength="60" autocomplete="off" placeholder="La location"></label>${who ? `<label class="c-fld">Payé par<select class="c-in" name="by"><option value="me">Moi</option>${who}</select></label>` : ''}<label class="c-fld">Prix total, si tu n'as pas tout payé (€)<input class="c-in" name="total" inputmode="decimal" autocomplete="off" maxlength="12"></label></div>
        <div class="gp-two">${amountField('Montant payé (€)', '', ' required')}${dateField()}</div>${formEnd('Noter')}</form></details>
      ${others ? `<details class="gp-add" data-k="others"${v.pays.length ? '' : ' open'}><summary>${icon('user')}Payé par les autres (${v.others.length})</summary><div class="c-page">${others}</div></details>` : ''}`;
  }

  function sendHtml(v) {
    const t = v.budget.todo[0];
    const month = t.date.length === 7;
    return `<form class="gp-form gp-send" data-form="send" data-key="${esc(t.key)}" data-part="${t.part}">
      <p class="gp-send-t"><b>${esc(t.label)}</b>${t.owed ? `Payé par ${esc(t.owed)}. Ta part : ${num(t.part)}` : t.part < t.amount ? `Paiement de ${num(t.amount)}, dont ta part : ${num(t.part)}` : `Paiement de ${num(t.amount)}`}</p>
      ${v.budget.todo.length > 1 ? `<p class="gp-small">Ta part est sur ${v.budget.todo.length} paiements. Tu les ajoutes un par un.</p>` : ''}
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
    const line = !b.todo.length && b.left ? 'Tu pourras ajouter ta part dès qu\'un paiement est retrouvé ou noté.' : b.whole ? 'Tu notes le prix entier et chaque remboursement en rentrée d\'argent : c\'est juste aussi, ta part n\'est pas à ajouter.'
      : v.moves ? 'Un remboursement vu à plusieurs endroits ne compte qu\'une fois.' : b.left && b.counted ? `Il reste ${esc(eur(b.left))} de ta part à ajouter.` : '';
    const box = `<div class="gp-budget"><b>Dans ton budget : ${num(b.counted)}</b>${line ? `<p>${line}</p>` : ''}</div>`;
    if (!b.todo.length) return `${alerts}${box}${!b.whole && v.myShare && !b.left && !b.alerts.length ? `<p class="gp-done">${icon('check')}Ta part y est.</p>` : ''}`;
    if (!b.ready) return `${alerts}${box}<button type="button" class="c-b main gp-go" disabled>Ajouter ma part à mes dépenses</button><p class="gp-small">${v.blind ? 'Quand tout se lira de nouveau.' : 'Réponds d\'abord à la question en haut : elle change peut-être ta part.'}</p>`;
    return `${alerts}${box}${ui.send ? sendHtml(v) : btn('send', b.counted ? `Ajouter le reste de ma part, ${esc(eur(b.left))}` : 'Ajouter ma part à mes dépenses', 'main gp-go')}`;
  }

  function askHtml(v) {
    const a = v.asks[0];
    if (!a) return '';
    return `<section class="gp-ask c-tile" aria-label="Question"><p class="gp-count">${v.asks.length > 1 ? `Question 1 sur ${v.asks.length}` : 'Une question'}</p><p class="gp-q">${esc(a.text)}</p>
      ${a.note ? `<p class="gp-note">${esc(a.note)}</p>` : ''}${a.items ? `<ul>${a.items.map((i) => `<li><b>${esc(i.name)}</b> ${num(i.amount)}<small>${esc(i.sub)}</small></li>`).join('')}</ul>` : ''}
      <div class="gp-acts">${a.choices.map((c, i) => btn('answer', esc(c.label), i === 0 && a.choices.length < 4 && a.kind !== 'who' ? 'gp-yes' : '', ` data-ask="${esc(a.id)}" data-v="${esc(c.v)}"`)).join('')}</div>${a.why ? `<p class="gp-small">${esc(a.why)}</p>` : ''}</section>`;
  }

  function blindText(v) {
    if (v.bank === 'locked') return 'Ta banque est verrouillée : des paiements ou des remboursements de ce groupe manquent. Déverrouille-la dans Réglages.';
    if (v.lost.length) return '';
    return v.needMe.length ? '' : 'Ta banque ne se lit pas pour l\'instant : des paiements ou des remboursements de ce groupe manquent.';
  }
  function groupHtml(v, ui = {}) {
    const when = span(v.start, v.end);
    const last = v.owed || !v.owe ? ['On te doit encore', v.owed] : ['Tu dois encore', v.owe];
    const src = v.sources.map((s) => (s.kind === 'tricount' ? `<button type="button" class="c-chip" data-gp="lines" data-id="${esc(s.id)}">${icon('link')}<span class="c-cut">${esc(s.name)}</span></button>` : `<span class="c-chip gp-src">${icon(s.kind === 'bank' ? 'coin' : 'pen')}${esc(s.name)}</span>`)).join('');
    const blind = v.blind && blindText(v);
    return `<div class="gp gp-one">
      <div class="gp-bar">${btn('back', `${icon('left')}Groupes`, 'text')}<span class="c-grow"></span>${v.undo ? btn('undo', `${icon('undo')}Annuler`, 'text', ' title="Défaire le dernier geste"') : ''}${btn('edit', `${icon('pen')}Modifier`)}</div>
      <header class="c-seyes c-on-ink gp-top"><div class="c-grow"><h2 class="gp-h" tabindex="-1">${esc(v.name)}</h2><p>${esc([when, `à ${v.count}`].filter(Boolean).join(', '))}</p></div>
        <dl><div><dt>${esc(v.totalLabel)}</dt><dd>${num(v.total)}</dd></div><div><dt>Ta part</dt><dd>${num(v.myShare)}</dd></div><div><dt>${last[0]}</dt><dd>${num(last[1])}</dd></div></dl></header>
      ${blind ? say(esc(blind)) : ''}${v.lost.map((l) => say(esc(l.text), '', `<div>${btn('drop', 'Le retirer du groupe', '', ` data-line="${esc(l.id)}" data-arm="Oui, le retirer"`)}</div>`)).join('')}
      ${v.needMe.map(whoAreYou).join('')}${askHtml(v)}
      <div class="gp-cols"><section class="c-tile gp-tile"><div class="gp-th"><h3>Qui t'a remboursé</h3>${v.owing ? `<span>${v.settled} sur ${v.owing}</span>` : ''}</div>
        ${v.people.length ? v.people.map(personHtml).join('') : `<p class="gp-none">Personne d'autre pour l'instant.</p>${btn('edit', 'Ajouter des personnes')}`}</section>
      <section class="c-tile gp-tile"><div class="gp-th"><h3>Ce que tu as payé</h3></div>${paidHtml(v)}
        <p class="gp-label">D'où viennent ces infos</p><div class="c-chips">${src}<button type="button" class="c-chip src" data-gp="edit">${icon('plus')}Un Tricount</button></div>
        ${v.apart.length ? `<details class="gp-add" data-k="apart"><summary>${icon('warn')}Pas compté (${v.apart.length})</summary><ul class="gp-apart">${v.apart.map((a) => `<li>${esc(a.label)}${a.amount ? `, ${esc(eur(a.amount))}` : ''}<small>${esc(a.why)}</small></li>`).join('')}</ul></details>` : ''}
        ${budgetHtml({ ...v, moves: v.people.some((p) => p.backs.some((b) => b.places.length > 1)) }, ui)}</section></div></div>`;
  }

  // ---------- nouveau groupe : une question à la fois ----------
  const STEPS = ['name', 'lists', 'people', 'total'];
  const whole = (dr) => Object.values(dr.lists).includes('all');
  function steps(dr, d) { return STEPS.filter((s) => (s === 'lists' ? d.lists.some((l) => l.me) : s === 'total' ? !whole(dr) : true)); }
  const membersOf = (dr, d, how) => [...new Set(d.lists.filter((l) => (how === 'all' ? dr.lists[l.id] === 'all' : l.me)).flatMap((l) => l.members.filter((m) => m.uuid !== l.me).map((m) => m.name)))];
  function newHtml(dr, d) {
    const list = steps(dr, d);
    const at = list.indexOf(dr.step);
    const q = {
      name: () => `<h2 class="gp-h" tabindex="-1">C'est pour quoi ?</h2><label class="c-fld"><span class="c-sr">Nom du groupe</span><input class="c-in gp-big" name="name" maxlength="60" autocomplete="off" placeholder="Vacances d'été, cadeau pour Farah…" value="${esc(dr.name)}"></label>`,
      lists: () => `<h2 class="gp-h" tabindex="-1">C'est dans un Tricount ?</h2><p>Tu peux en choisir plusieurs, ou aucun. Cortex les lit, il n'y change rien.</p>${d.lists.filter((l) => l.me).map((l) => `<fieldset class="gp-tri"><legend>${esc(l.title)}</legend><div class="c-chips">${[['', 'Non'], ['some', 'Quelques lignes'], ...(l.used ? [] : [['all', 'En entier']])].map(([v, t]) => `<button type="button" class="c-chip" data-gp="pick" data-id="${esc(l.id)}" data-v="${v}" aria-pressed="${(dr.lists[l.id] || '') === v}">${t}</button>`).join('')}</div>${l.used ? `<small>En entier dans « ${esc(l.used)} »</small>` : ''}</fieldset>`).join('')}`,
      people: () => {
        const fixed = membersOf(dr, d, 'all');
        const known = membersOf(dr, d, '').filter((n) => !fixed.includes(n) && !dr.people.includes(n)).slice(0, 12);
        return `<h2 class="gp-h" tabindex="-1">Avec qui ?</h2><p>Toi, tu y es déjà.</p><div class="c-chips gp-names">${fixed.map((n) => `<span class="c-chip gp-src">${esc(n)}</span>`).join('')}${dr.people.map((n) => `<button type="button" class="c-chip" aria-pressed="true" data-gp="unname" data-v="${esc(n)}" aria-label="Retirer ${esc(n)}">${esc(n)}${icon('x')}</button>`).join('')}</div>
          <div class="gp-addname"><label class="c-fld c-grow"><span class="c-sr">Un prénom</span><input class="c-in gp-big" name="person" maxlength="60" autocomplete="off" placeholder="Un prénom, puis Entrée"></label>${btn('addname', 'Ajouter')}</div>
          ${known.length ? `<p class="gp-label">Dans tes Tricounts</p><div class="c-chips">${known.map((n) => `<button type="button" class="c-chip" data-gp="addknown" data-v="${esc(n)}">${icon('plus')}${esc(n)}</button>`).join('')}</div>` : ''}`;
      },
      total: () => `<h2 class="gp-h" tabindex="-1">Ça coûte combien en tout ?</h2><p>Le prix pour tout le monde, même si tu n'as pas tout payé. Laisse vide si c'est quelqu'un d'autre qui a payé.</p><label class="c-fld"><span class="c-sr">Prix total en euros</span><input class="c-in gp-big c-num" name="total" inputmode="decimal" autocomplete="off" maxlength="12" placeholder="0,00 €" value="${esc(dr.total)}"></label>`,
    }[dr.step]();
    const last = at === list.length - 1;
    return `<div class="gp gp-new-page"><div class="gp-bar">${btn(at ? 'prev' : 'back', `${icon('left')}${at ? 'Retour' : 'Groupes'}`, 'text')}<span class="c-grow"></span><span class="gp-small">${at + 1} sur ${list.length}</span></div>
      <form class="c-tile gp-step" data-form="new">${q}<p class="gp-err" role="alert"></p><div class="gp-acts"><button type="submit" class="c-b main">${last ? 'Créer le groupe' : 'Suivant'}</button>${dr.step === 'total' ? btn('nototal', 'Je ne sais pas encore', 'text') : ''}</div></form></div>`;
  }

  // ---------- modifier ----------
  const personRow = (p) => `<div class="gp-er" data-id="${esc(p.id || '')}"><label class="c-grow"><span class="c-sr">Prénom</span><input class="c-in" name="pname" maxlength="60" autocomplete="off" value="${esc(p.name)}"${p.id === 'me' ? ' disabled' : ''} placeholder="Un prénom"></label><label class="gp-parts"><input class="c-in c-num" name="parts" type="number" min="0" max="20" step="0.5" value="${p.parts ?? 1}" aria-label="Nombre de parts"><span>part${(p.parts ?? 1) > 1 ? 's' : ''}</span></label>${p.id === 'me' ? '<span class="gp-x"></span>' : `<button type="button" class="c-ib gp-x" data-gp="unperson" aria-label="Retirer cette personne">${icon('x')}</button>`}</div>`;
  function editHtml(v, d) {
    const people = [{ id: 'me', name: 'Toi', parts: v.meParts }, ...v.people.filter((p) => !p.guest)];
    const tri = d.lists.filter((l) => l.me).map((l) => { const s = v.sources.find((x) => x.id === l.id && (x.all || x.n)); return `<div class="gp-m"><span class="c-grow"><b>${esc(l.title)}</b><small>${s ? (s.all ? 'En entier' : many(s.n, 'ligne')) : l.used ? `En entier dans « ${esc(l.used)} »` : 'Pas dans ce groupe'}</small></span>${btn('lines', 'Choisir', '', ` data-id="${esc(l.id)}"`)}</div>`; }).join('');
    return `<div class="gp gp-edit"><div class="gp-bar">${btn('toone', `${icon('left')}${esc(v.name)}`, 'text')}</div>
      ${d.lists.filter((l) => !l.me).map(whoAreYou).join('')}
      <form class="c-tile gp-tile" data-form="save"><h2 class="gp-h" tabindex="-1">Modifier le groupe</h2>
        <label class="c-fld">Nom<input class="c-in" name="name" maxlength="60" autocomplete="off" value="${esc(v.name)}"></label>
        <div class="gp-two"><label class="c-fld">Du<input class="c-in" type="date" name="start" value="${esc(v.start || '')}"></label><label class="c-fld">Au<input class="c-in" type="date" name="end" value="${esc(v.end || '')}"></label></div>
        ${v.costs.length ? `<h3>Les achats</h3>${v.costs.map((c) => `<div class="gp-two gp-cost" data-id="${esc(c.id)}"><label class="c-fld">Nom<input class="c-in" name="label" maxlength="60" autocomplete="off" value="${esc(c.label)}"></label><label class="c-fld">Prix total (€)<input class="c-in" name="total" inputmode="decimal" autocomplete="off" maxlength="12" value="${c.total == null ? '' : plain(c.total)}" placeholder="Ce qui est payé"></label></div>`).join('')}` : ''}
        <h3>Les personnes</h3><p class="gp-small">Un couple : 2 parts. Un enfant : une demi-part.</p><div class="gp-people">${people.map(personRow).join('')}</div>${btn('person', `${icon('plus')}Une personne`)}
        ${formEnd('Enregistrer', btn('toone', 'Annuler', 'text'))}</form>
      ${tri ? `<section class="c-tile gp-tile"><h3>Les Tricounts</h3>${tri}</section>` : ''}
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
  // host : { get(url), post(url, body), say(erreur) → texte, prefs() ou rien, moved(vue) : pour le geste Retour du téléphone }
  function mount(el, host) {
    const st = { view: 'list', id: null, d: null, v: null, l: null, draft: null, send: false, seq: 0, busy: false, dirty: false, late: false };
    const $ = (s) => el.querySelector(s);
    const html = () => ({ list: () => listHtml(st.d), one: () => groupHtml(st.v, { send: st.send, prefs: Boolean(host.prefs) }), new: () => newHtml(st.draft, st.d), edit: () => editHtml(st.v, st.d), lines: () => linesHtml(st.l, st.v.name) }[st.view]());
    function draw({ focus = false } = {}) {
      const open = [...el.querySelectorAll('details[data-k][open]')].map((x) => x.dataset.k);
      const shut = [...el.querySelectorAll('details[data-k]:not([open])')].map((x) => x.dataset.k);
      const from = document.activeElement?.closest?.('[data-gp]');
      const again = from && el.contains(from) && !focus ? ['gp', 'id', 'line', 'v'].filter((k) => from.dataset[k] !== undefined).map((k) => `[data-${k}="${CSS.escape(from.dataset[k])}"]`).join('') : null;
      st.dirty = false;
      st.late = false;
      el.innerHTML = html();
      if (!focus) for (const x of el.querySelectorAll('details[data-k]')) if (open.includes(x.dataset.k)) x.open = true; else if (shut.includes(x.dataset.k)) x.open = false;
      if (focus) { (st.view === 'new' ? $('input') || $('.gp-h') : $('.gp-h'))?.focus({ preventScroll: true }); el.scrollIntoView?.({ block: 'nearest' }); } else if (again) (el.querySelector(again) || $('.gp-ask button') || $('.gp-h'))?.focus({ preventScroll: true });
    }
    const go = (view, more = {}) => { Object.assign(st, { send: false }, more, { view }); draw({ focus: true }); host.moved?.(view); };
    const broken = (e) => { el.innerHTML = `<div class="gp">${say(esc(host.say(e)), 'bad', `<div>${btn('again', 'Réessayer')} ${st.view === 'list' ? '' : btn('back', 'Groupes', 'text')}</div>`)}</div>`; };
    async function load({ focus = false } = {}) {
      const seq = ++st.seq;
      try {
        const [d, v] = await Promise.all([host.get('/api/groups'), st.id && st.view !== 'list' && st.view !== 'new' ? host.get('/api/groups/one?id=' + encodeURIComponent(st.id)) : null]);
        if (seq !== st.seq) return;
        Object.assign(st, { d, v });
        draw({ focus });
      } catch (e) {
        if (seq !== st.seq) return;
        if (e.status === 404 && st.id) { st.id = null; st.view = 'list'; await load({ focus }); return; }
        broken(e);
      }
    }
    async function open(id = null, { focus = true } = {}) {
      Object.assign(st, { view: id ? 'one' : 'list', id, send: false });
      if (!st.d) el.innerHTML = '<div class="gp" aria-busy="true"><span class="c-sk"></span><span class="c-sk"></span></div>';
      el.classList.add('gp-busy');
      await load({ focus });
      el.classList.remove('gp-busy');
      host.moved?.(st.view);
    }
    // quelque chose a changé ailleurs : relu, sauf pendant une saisie ou un envoi (relu juste après)
    function changed() {
      if (!st.d || !el.isConnected) return;
      if (st.busy || st.dirty || st.send || ['new', 'edit', 'lines'].includes(st.view)) { st.late = true; return; }
      clearTimeout(changed.t);
      changed.t = setTimeout(() => { if (!st.busy && !st.dirty && !st.send && ['one', 'list'].includes(st.view)) load(); }, 250);
    }
    const errorAt = (form, text) => { const p = form?.querySelector('.gp-err'); if (p) p.textContent = text; else host.toast(text); };
    async function act(run, form = null) {
      if (st.busy) return;
      st.busy = true;
      st.seq++; // une lecture partie avant ce geste ne le recouvre pas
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
    const post = (what, body) => host.post('/api/groups/' + what, body);
    const mine = async (what, body, { focus = false } = {}) => { st.v = await post(what, { id: st.id, ...body }); st.view = 'one'; draw({ focus }); };

    const clicks = {
      open: (b) => open(b.dataset.id), back: () => open(null), again: () => load(), toone: () => { go('one'); load(); },
      prefs: () => host.prefs(),
      new: () => go('new', { draft: { step: 'name', name: '', lists: {}, people: [], total: '' } }),
      idea: (b) => act(async () => { const v = await post('new', { idea: b.dataset.id }); go('one', { v, id: v.id }); }),
      dismiss: (b) => act(async () => { await post('dismiss', { idea: b.dataset.id }); st.busy = false; await load(); }),
      me: (b) => act(async () => { await host.post('/api/tricount/me', { id: b.closest('[data-list]').dataset.list, member: b.dataset.v }); await load(); }),
      undo: (b) => act(async () => { const v = await post('undo', { id: b.dataset.id || st.id }); go('one', { v, id: v.id }); host.toast('Annulé.'); }),
      answer: (b) => act(async () => { await mine('answer', { ask: b.dataset.ask, choice: b.dataset.v }); ($('.gp-ask button') || $('.gp-h')).focus({ preventScroll: true }); }),
      drop: (b) => act(() => mine('drop', { line: b.dataset.line })),
      remove: () => act(async () => { await post('remove', { id: st.id }); await open(null); }),
      edit: () => go('edit'),
      lines: (b) => act(async () => { const l = await host.get(`/api/groups/lines?id=${encodeURIComponent(st.id)}&list=${encodeURIComponent(b.dataset.id)}`); go('lines', { l }); }),
      send: () => { st.send = true; draw(); $('.gp-send [name="category"]').focus(); },
      unsend: () => { st.send = false; draw(); $('.gp-go')?.focus(); },
      same: (b) => act(async () => { const f = b.closest('form'); await mine('same', { key: f.dataset.key, expense: b.dataset.v }); st.send = false; draw(); host.toast('Noté : cette dépense est déjà ta part.'); }, b.closest('form')),
      person: () => { $('.gp-people').insertAdjacentHTML('beforeend', personRow({ name: '' })); $('.gp-people').lastElementChild.querySelector('input').focus(); },
      unperson: (b) => { b.closest('.gp-er').remove(); st.dirty = true; },
      pick: (b) => { const dr = st.draft; if (b.dataset.v) dr.lists[b.dataset.id] = b.dataset.v; else delete dr.lists[b.dataset.id]; for (const x of b.parentElement.children) x.setAttribute('aria-pressed', String(x === b)); },
      prev: () => { const s = steps(st.draft, st.d); keep(); st.draft.step = s[s.indexOf(st.draft.step) - 1]; draw({ focus: true }); },
      addname: () => { if (addName($('[name="person"]').value)) draw({ focus: true }); },
      addknown: (b) => { if (addName(b.dataset.v)) draw({ focus: true }); },
      unname: (b) => { st.draft.people = st.draft.people.filter((n) => n !== b.dataset.v); draw({ focus: true }); },
      nototal: () => { st.draft.total = ''; act(create, $('form')); },
    };
    function addName(raw) {
      let ok = false;
      // « Ana, Bilal et Chloé » d'un coup
      for (const name of String(raw).split(/[,;\n]| et /).map((x) => x.trim()).filter(Boolean)) {
        const same = [...st.draft.people, ...membersOf(st.draft, st.d, 'all'), 'Toi', 'Moi'].some((n) => n.toLowerCase() === name.toLowerCase());
        if (same) { errorAt($('form'), `« ${name} » y est déjà : ajoute une lettre pour les distinguer.`); continue; }
        st.draft.people.push(name);
        ok = true;
      }
      return ok;
    }
    function keep() { for (const k of ['name', 'total']) { const i = $(`[name="${k}"]`); if (i) st.draft[k] = i.value.trim(); } }
    async function create() {
      const dr = st.draft;
      const v = await post('new', { name: dr.name, lists: dr.lists, people: dr.people, total: whole(dr) ? '' : dr.total });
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
        const list = steps(dr, st.d);
        const next = list[list.indexOf(dr.step) + 1];
        if (next) { dr.step = next; draw({ focus: true }); return null; }
        return act(create, f);
      },
      back: (f, d) => act(() => mine('note', { kind: 'back', who: f.dataset.who, amount: d.get('amount'), date: d.get('date'), out: Boolean(d.get('out')) }), f),
      pay: (f, d) => act(async () => { await mine('note', { kind: 'pay', cost: d.get('cost') || undefined, label: d.get('label'), total: d.get('total'), by: d.get('by') || 'me', amount: d.get('amount'), date: d.get('date') }); $('[data-k="pay"]').open = false; }, f),
      lines: (f, d) => act(async () => { await mine('lines', { list: f.dataset.list, all: Boolean(d.get('all')), keys: d.getAll('k') }, { focus: true }); host.moved?.('one'); }, f),
      save: (f) => act(async () => {
        const val = (box, k) => box.querySelector(`[name="${k}"]`).value;
        const people = [...f.querySelectorAll('.gp-er')].map((r) => ({ id: r.dataset.id || undefined, name: val(r, 'pname'), parts: val(r, 'parts') })).filter((p) => p.name.trim());
        await mine('save', { name: val(f, 'name'), start: val(f, 'start'), end: val(f, 'end'), people, costs: [...f.querySelectorAll('.gp-cost')].map((c) => ({ id: c.dataset.id, label: val(c, 'label'), total: val(c, 'total') })) }, { focus: true });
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
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-gp]');
      if (!b || !el.contains(b)) return;
      if (b.dataset.arm && !b.classList.contains('gp-armed')) {
        const was = b.innerHTML;
        b.classList.add('gp-armed');
        b.textContent = b.dataset.arm;
        const label = b.getAttribute('aria-label');
        if (label) b.setAttribute('aria-label', `${label} : confirmer`);
        const off = () => { if (!b.isConnected || !b.classList.contains('gp-armed')) return; b.classList.remove('gp-armed'); b.innerHTML = was; if (label) b.setAttribute('aria-label', label); };
        b.addEventListener('blur', off, { once: true });
        setTimeout(off, 6000);
        return;
      }
      if (b.dataset.gp !== 'send') st.anyway = b.dataset.gp === 'same' ? st.anyway : null;
      clicks[b.dataset.gp]?.(b);
    });
    el.addEventListener('submit', (e) => { const f = e.target.closest('form[data-form]'); if (!f) return; e.preventDefault(); forms[f.dataset.form](f, new FormData(f)); });
    el.addEventListener('input', (e) => { if (e.target.closest('form')) st.dirty = true; });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.name === 'person' && e.target.value.trim()) { e.preventDefault(); clicks.addname(); } });
    el.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.gp === 'month') { const i = t.closest('form').querySelector('[name="date"]'); const v = i.value || today(); i.max = t.checked ? today().slice(0, 7) : today(); i.type = t.checked ? 'month' : 'date'; i.value = t.checked ? v.slice(0, 7) : v.length === 7 ? `${v}-01` : v; }
      if (t.dataset.gp === 'cost') t.closest('form').querySelector('.gp-new').hidden = Boolean(t.value);
      if (t.dataset.gp === 'all') for (const k of el.querySelectorAll('[name="k"]:not(:disabled)')) k.checked = t.checked;
      if (t.name === 'k' && !t.checked) $('[name="all"]').checked = false;
      if (t.name === 'parts') t.nextElementSibling.textContent = Number(t.value) > 1 ? 'parts' : 'part';
    });
    // le geste Retour du téléphone : une vue en arrière ; false : déjà sur la liste
    const back = () => { if (st.view === 'list') return false; if (['edit', 'lines'].includes(st.view)) { go('one'); load(); } else open(null); return true; };
    return { open, changed, back, view: () => st.view };
  }

  const api = { listHtml, groupHtml, newHtml, editHtml, linesHtml, mount, short, span, eur };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CortexGroups = api;
})(typeof window !== 'undefined' ? window : globalThis);
