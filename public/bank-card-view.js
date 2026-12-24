// Ce qu'une carte de la banque a de plus qu'une carte de mail (lib/bank-box.js). À voir tout de suite (`asksHtml`) : une vraie
// question de l'agenda, le mail relié ou à confirmer ; le reste dans « Détails » (`restHtml`) : texte exact du relevé, date de
// la banque, agenda du jour, « Aucun mail trouvé ». La dépense qui ressemble est côte à côte (`duoHtml`). Autour des cartes
// (`lowHtml`) : déjà là, achats qui attendent leur débit, achats vus seulement dans les mails.
// « C'était quoi ? » (`saidHtml`, `sayer`) : sa phrase, lue par le serveur (lib/spend-said.js), remplit le nom, la note et la
// catégorie de la carte ; ce qu'il a changé lui-même ne bouge plus. Ce qui est tapé est gardé par carte, jusqu'à l'envoi.
// Utilisé par public/spending-view.js, sur le PC et le téléphone ; partagé avec les tests par require. Un libellé de banque,
// un mail et un titre d'agenda sont les textes d'un tiers : tout est échappé. Styles : public/css/spending.css.
(function (root) {
  'use strict';
  const { icon } = typeof module === 'object' && module.exports ? require('./icons') : root.CortexIcons;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (v) => (v == null ? '—' : Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }));
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const day = (d) => { const [y, m, j] = String(d || '').split('-').map(Number); return y ? `${j === 1 ? '1er' : j} ${MONTHS[m - 1] || ''}${y === new Date().getFullYear() ? '' : ` ${y}`}` : ''; };
  // « le 9 », avec le mois s'il n'est pas celui de l'autre date
  const near = (d, other) => (String(d).slice(0, 7) === String(other).slice(0, 7) ? String(Number(d.slice(8)) === 1 ? '1er' : Number(d.slice(8))) : day(d));
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const row = (ic, html, cls = '') => `<div class="bk-row${cls}">${icon(ic)}<div class="c-grow">${html}</div></div>`;

  // ---------- les dates : la vraie sous le nom, celle de la banque dans « Détails » ----------
  const whenText = ({ income, bank: { paidOn, bookedOn } }) => `${income ? 'Reçu' : paidOn ? 'Payé' : 'Sur ton compte'} le ${day(paidOn || bookedOn)}`;
  function datesHtml({ income, bank: { paidOn, bookedOn } }) {
    if (!paidOn) return income ? '' : row('cal', `Date de la banque : ${esc(day(bookedOn))}<small>Le relevé ne dit pas le jour du paiement.</small>`);
    return row('cal', paidOn === bookedOn ? `${income ? 'Sur ton compte' : 'Débité'} le même jour` : `${income ? 'Sur ton compte' : 'Débité'} le ${esc(day(bookedOn))}`);
  }

  // ---------- l'agenda du jour du paiement : une aide, jamais une réponse ----------
  const hour = (t) => { const d = new Date(t); return `${d.getHours()} h${d.getMinutes() ? ` ${String(d.getMinutes()).padStart(2, '0')}` : ''}`; };
  const event = (e, on) => `${esc(e.title || 'Sans titre')}${e.allDay || e.day !== on ? '' : `, ${esc(hour(e.start))}`}${e.location ? ` <span class="bk-soft">(${esc(e.location)})</span>` : ''}`;
  function agendaHtml({ bank }, ask) {
    const a = bank.agenda;
    if (!a || ask !== Boolean(a.near)) return '';
    const that = a.events.length ? `Ce jour-là : ${a.events.map((e) => event(e, bank.paidOn)).join(' · ')}${a.more ? ` et ${plural(a.more, 'autre', 'autres')}` : ''}` : '';
    if (a.near) return row('warn', `<b>${esc(a.near.title || 'Sans titre')} : ton agenda dit le ${esc(near(a.near.day, bank.paidOn))}, payé le ${esc(near(bank.paidOn, a.near.day))}.</b>${that ? `<small>${that}</small>` : ''}`, ' ask');
    return row('clock', that || '<span class="bk-soft">Rien dans ton agenda ce jour-là.</span>');
  }

  // ---------- déjà dans tes dépenses, ou pas ----------
  const hourFr = (t) => { const d = new Date(t); return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`; };
  /** La réponse en clair, avec l'heure où Mes Dépenses a été lue (`proof` de lib/spend-sense.js) */
  function proofHtml({ proof, maybe = [], income, amount }, readAt) {
    if (!proof || proof.count == null || maybe.length || !readAt) return ''; // rien de lu : rien n'est conclu
    const when = `vérifié à ${hourFr(readAt)}`;
    const one = (x) => `« ${x.desc} », le ${day(x.date)}`;
    const share = proof.share[0] ? `Ta part de ${one(proof.share[0])}, fait aussi ${euro(amount)}. ` : '';
    const none = income ? 'Pas encore notée' : 'Pas encore dans tes dépenses';
    const [title, text] = proof.count === 0 ? [none, `${share}Aucune autre de ${euro(amount)}, ${when}`]
      : [`${none}, sans doute`, `${proof.count > 1 ? `${proof.count} autres` : 'Une autre'} de ${euro(amount)} : ${proof.count > 1 ? 'la plus proche, ' : ''}${one(proof.same[0])}. V${when.slice(1)}`];
    return `<div class="sp-proof${proof.count || share ? ' no' : ''}">${icon(proof.count || share ? 'clock' : 'check')}<div><b>${title}</b><small>${esc(text)}</small></div></div>`;
  }

  // ---------- le même montant dans l'autre sens, le même jour : demandé, jamais affirmé ----------
  /** La question de la carte, et ses deux réponses ; null : rien à demander. act : ce que fait « Oui » (acts de
   *  public/spending-view.js) ; main : la réponse proposée. Un achat rendu : les deux lignes s'ignorent. Une rentrée du montant
   *  d'un paiement du même jour : sans doute son propre argent, le paiement reste une dépense. L'autre moitié d'un virement
   *  interne, ou un virement vers son épargne : la même question ; vers quelqu'un, aucune réponse n'est proposée. Un
   *  remboursement déjà compté : pas noté. Un partage possible aussi (hint.rival) : une seule question, aucune réponse proposée */
  function askOf({ decide, income, hint, bank: { mirror: m, saves } = {} }) {
    const no = income ? 'Non, une vraie rentrée' : hint?.part != null ? 'Non, l\'ajouter en entier' : 'Non, l\'ajouter';
    if (decide === 'inside') return { ask: 'C\'est un virement entre tes comptes ?', yes: 'Oui, entre mes comptes', no, act: 'inside', main: Boolean(income || saves) && !hint };
    if (decide === 'part' && hint?.refund?.skip) return { ask: `C'est le remboursement de ${hint.refund.name} ?`, yes: hint.refund.to ? 'Oui, un remboursement' : 'Oui, ne pas la noter', no: hint.refund.to ? 'Non, un revenu' : 'Non, la noter', act: 'refund', main: hint.sure !== false };
    // un remboursement noté dans un Tricount (`out` de lib/groups.js) : go = « Ajouter » est la réponse proposée
    if (decide === 'part' && hint?.out) { const { advice } = hint.out; return { ask: 'Ajouter ce remboursement ?', yes: advice === 'counted' ? 'Déjà compté, ne pas ajouter' : 'Ne pas l\'ajouter', no: advice === 'counted' ? 'Ajouter quand même' : 'Ajouter', act: 'settled', main: advice === 'counted', go: advice === 'add' }; }
    if (decide !== 'mirror' || !m) return null;
    return { ask: 'Cet achat a été annulé ?', yes: m.state === 'new' ? 'Oui, ignorer les deux' : 'Oui, l\'ignorer', no: income ? 'Non, la noter' : no, act: 'both' };
  }
  function mirrorHtml({ income, amount, decide, inside, bank: { mirror: m } }) {
    const noted = decide !== 'inside' ? '' : inside ? `Cortex la notera dans « ${esc(inside)} » : ni revenu ni dépense, ton budget ne change pas.` : 'Rien ne partira dans Mes Dépenses : ton budget ne change pas.';
    if (!m) return noted && row('undo', `<b>On dirait un virement vers ton épargne.</b><small>${noted}</small>`, ' ask');
    if (m.state === 'ignored' && !income && !noted) return '';
    const after = m.back ? '' : noted ? ` ${noted}` : !income ? ' Si cet argent vient d\'un autre de tes comptes, il ne comptera pas comme un revenu.' // une vraie dépense : dit seulement
      : '';
    return row('undo', `<b>Le même jour, ${esc(euro(amount))} ${m.income ? (m.back ? 'te sont rendus' : 'sont arrivés') : (m.back ? 'étaient partis' : 'sont partis')}.</b><small>« ${esc(m.name)} »${m.state === 'ignored' && !m.inside ? ', ignorée' : ''}${after && '.' + after}</small>`, ['mirror', 'inside'].includes(decide) ? ' ask' : '');
  }

  // ---------- « C'était quoi ? » ----------
  // seulement sur une dépense à ajouter : ni question sur un doublon ou un virement interne, ni rentrée, ni envoi pas confirmé
  function saidHtml(card, room) {
    if (card.income || card.noForm || card.retry || (card.maybe || []).length || askOf(card)) return '';
    return `<div class="bk-say"><label>C'était quoi ?<input class="c-in" name="said" maxlength="${room}" enterkeyhint="done" placeholder="Ex : ma part du cadeau de Zoé"></label><div class="bk-heard" data-bk-heard hidden><p role="status"></p><button type="button" class="c-b text" data-bk-edit>Modifier</button></div></div>`;
  }
  const FILLED = ['desc', 'note', 'category'];
  const SAY_WAIT = 600; // une courte pause
  /** refresh(form) : la carte après un changement → { restore(form, card), settle(form), forget(clé) } */
  function sayer(box, h, refresh) {
    const drafts = new Map(); // clé → { said, own: ce qu'il a changé lui-même, asked, got, wait, error, timer }
    const shown = () => { const form = box.querySelector('form.sp-card'); return form?.elements.said ? form : null; };
    const draftOf = (key) => { if (!drafts.has(key)) drafts.set(key, { said: '', own: {}, asked: '', got: null, wait: null, error: '', timer: 0 }); return drafts.get(key); };
    function put(form, d) {
      const { was } = form;
      for (const n of FILLED) form.elements[n].value = d.own[n] ?? (n === 'category' && was.picked ? null : d.got?.[n]) ?? was[n];
      const why = form.querySelector('.sp-catq small');
      if (why) why.textContent = d.own.category != null ? 'choisie par toi' : d.got?.category && !was.picked ? 'd\'après ta phrase' : was.why;
      heard(form, d);
      refresh(form);
    }
    function heard(form, d) {
      const zone = form.querySelector('[data-bk-heard]');
      zone.hidden = !d.got && !d.error;
      zone.querySelector('button').hidden = !d.got;
      const html = d.error ? `Ta phrase n'est pas encore lue. ${esc(d.error)}` : d.got ? `Nom : <b>${esc(form.elements.desc.value)}</b>${d.got.category && form.elements.category.value === d.got.category ? `. Catégorie : ${esc(d.got.category)}` : ''}${form.elements.note.value === d.got.note ? '. Note : ta phrase' : ''}` : '';
      const p = zone.querySelector('p');
      if (p.innerHTML !== html) p.innerHTML = html;
    }
    function ask(key) {
      const d = draftOf(key);
      const text = d.said.trim();
      clearTimeout(d.timer);
      const show = () => { const form = shown(); if (form?.dataset.sp === key) put(form, d); };
      if (text === d.asked) return d.wait;
      Object.assign(d, { asked: text, error: '', wait: null });
      if (!text) { d.got = null; show(); return null; }
      d.wait = h.post('/api/bank-cards/explain', { key, text }).then((got) => { if (d.asked === text) Object.assign(d, { got, wait: null }); }, (e) => { if (d.asked === text) Object.assign(d, { asked: null, got: null, error: h.say(e), wait: null }); }).then(show);
      return d.wait;
    }
    const mine = (e) => { const form = e.target.closest('form.sp-card'); return form?.elements.said ? form : null; };
    box.addEventListener('input', (e) => {
      const form = mine(e);
      if (!form) return;
      const { name, value } = e.target;
      const key = form.dataset.sp;
      if (name === 'said') {
        const d = draftOf(key);
        d.said = value;
        clearTimeout(d.timer);
        if (value.trim()) d.timer = setTimeout(ask, SAY_WAIT, key); else ask(key);
      } else if (FILLED.includes(name)) {
        const d = draftOf(key);
        d.own[name] = value;
        if (name === 'category') { const why = form.querySelector('.sp-catq small'); if (why) why.textContent = 'choisie par toi'; }
        heard(form, d);
      }
    });
    box.addEventListener('change', (e) => { if (e.target.name === 'said' && mine(e)) ask(mine(e).dataset.sp); }); // le champ quitté, ou Entrée
    return {
      restore(form, card) {
        if (!form.elements.said) return;
        form.was = { desc: form.elements.desc.value, note: form.elements.note.value, category: form.elements.category.value, picked: card.picked, why: form.querySelector('.sp-catq small')?.textContent };
        const d = drafts.get(card.key);
        if (!d) return;
        form.elements.said.value = d.said;
        put(form, d);
      },
      // avant un envoi : la phrase tapée à l'instant est lue d'abord ; pas lue, rien ne part
      async settle(form) {
        if (!form.elements.said || !drafts.has(form.dataset.sp)) return;
        const d = drafts.get(form.dataset.sp);
        await ask(form.dataset.sp);
        if (d.error) throw new Error(`Rien n'est parti : ta phrase n'est pas lue. ${d.error}`);
      },
      forget: (key) => { clearTimeout(drafts.get(key)?.timer); drafts.delete(key); },
    };
  }

  // ---------- sa part : proposée avec sa raison, un bouton à elle en bas de la carte ----------
  /** → null ou { part, with } */
  const partOf = ({ hint: h, suggest: s, income, sharedWith }) => (income || h?.out ? null : h && h.part != null ? { part: h.part, with: h.name.slice(0, 60) } : s ? { part: s.part, with: s.with || sharedWith || '' } : null);
  const sums = (list) => `<dl class="bk-sums">${list.filter(([, v]) => v != null).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(euro(v))}</dd></div>`).join('')}</dl>`;
  function hintTitle(card) {
    const { hint: h, income } = card;
    const q = askOf(card) ? '' : ' ?'; // la question est déjà en haut
    if (h.rival && !h.first) return `Peut-être ${h.kind === 'tricount' ? `${h.line ? `« ${esc(h.line)} » du` : 'dans le'} Tricount` : 'pour le groupe'} « ${esc(h.name)} »`;
    if (h.kind === 'friend') return `Pour « ${esc(h.name)} »${h.sure ? '' : q}`;
    if (h.kind !== 'tricount') return `Pour le groupe « ${esc(h.name)} »${income ? q : ''}`;
    return h.sure || !h.line ? `Dans le Tricount « ${esc(h.name)} »${h.sure ? '' : q}` : `C'est « ${esc(h.line)} » du Tricount « ${esc(h.name)} » ?`;
  }
  const glue = (t) => esc(t).replace(/« /g, '«&nbsp;').replace(/ »/g, '&nbsp;»'); // un guillemet ne reste pas seul en bout de ligne
  function partHtml(card) {
    const { hint: h, suggest: s, income } = card;
    let html = '';
    if (h?.out && !h.rival) {
      return `<div class="bk-part"><b>${glue(h.out.text)}</b><small>${glue(h.why)}</small>${h.sure ? '' : `<div class="bk-acts"><button type="button" class="c-b bk-who" data-bk-who>Oui, c'est bien ${esc(h.out.name)}</button><button type="button" class="c-b text" data-bk-who="no">Non</button></div>`}</div>`;
    }
    if (h?.out) html = `<div class="bk-part"><b>${hintTitle(card)}</b></div>`;
    else if (h) {
      html = `<div class="bk-part"><b>${hintTitle(card)}</b>${h.why ? `<small>${esc(h.why)}</small>` : ''}${sums([[h.people ? `Total, à ${h.people}` : 'Total', h.total], ['Ta part', h.myShare], ['Déjà comptée', h.already || null]])}
        ${income ? '' : `<small>${h.myShare === 0 ? 'Rien n\'est pour toi : les autres te remboursent tout.' : h.part === 0 ? 'Ta part est déjà comptée : le reste, les autres te le remboursent.' : 'Les autres te remboursent le reste : il ne compte pas dans ton budget.'}</small>`}</div>`;
    } else if (s) html = `<div class="bk-part"><b>Partagée${s.with ? ` avec ${esc(s.with)}` : ''} ?</b><small>Tu partages d'habitude ce marchand.</small>${sums([['Ta part serait de', s.part]])}</div>`;
    return html + (income || askOf(card)?.act === 'inside' ? '' : `<div class="bk-got" data-bk-got>${GOT}</div>`);
  }
  const GOT = '<button type="button" class="c-b text" data-got="open">On t\'a déjà remboursé ?</button>';
  const STATE = { used: 'déjà comptée ailleurs', there: 'déjà notée comme rentrée', unsure: 'envoi pas confirmé' };
  const gotHtml = (list) => `<span data-pile-hold></span><b>Qu'as-tu déjà reçu pour cette dépense ?</b>
    ${list.map((x) => `<label class="bk-in${x.free ? '' : ' off'}"><input class="c-ck" type="checkbox" value="${esc(x.ref)}" data-got-in${x.free ? '' : ' disabled'}><span class="c-grow">${esc(x.name)}<small>${esc([x.memo, day(x.date), x.free ? (x.state === 'there' ? 'notée en remboursement reçu' : '') : STATE[x.state]].filter(Boolean).join(', '))}</small></span><span class="sp-amt">+${esc(euro(x.amount))}</span></label>`).join('') || '<small>Aucune rentrée sur ton compte autour de cette date.</small>'}
    <label class="bk-typed">Reçu autrement (€)<input class="c-in" inputmode="decimal" autocomplete="off" data-got-typed placeholder="0,00"></label>
    <div class="bk-sum" data-got-sum role="status"></div><div class="bk-acts"><button type="button" class="c-b text" data-got="close">Ne rien enlever</button></div>`;
  /** L'argent choisi est peut-être déjà noté comme rentrée : demandé ici, `apart` dit que c'en est une autre */
  function askApart(form, list) {
    const sum = form.querySelector('[data-got-sum]');
    if (!sum || !list?.length) return;
    sum.innerHTML = `<b>C'est cet argent ?</b>${list.map((x) => `<div>« ${esc(x.desc)} », ${esc(euro(x.amount))}, le ${esc(day(x.date))}</div>`).join('')}<div class="bk-acts"><button type="button" class="c-b" data-got-apart="${esc(JSON.stringify(list.map((x) => String(x.id))))}">Non, c'en est une autre</button></div>`;
  }

  // ---------- le mail ----------
  const mailLine = (m) => `${esc(m.merchant)}${m.amount == null ? '' : ` · ${esc(euro(m.amount))}`} · ${esc(day(m.date))}${m.subject ? `<small>${esc(m.subject)}</small>` : ''}`;
  const see = (m) => `<button type="button" class="c-b text" data-note="${esc(m.id)}" aria-label="Voir le mail de ${esc(m.merchant)}">Voir</button>`;
  const use = (m, label) => `<button type="button" class="c-b" data-bk="${esc(m.key)}" aria-label="${esc(label)} : ${esc(m.merchant)}, ${esc(day(m.date))}">${esc(label)}</button>`;
  function mailHtml(mail, income = false) {
    if (mail.sure) {
      return row('mail', `<div class="bk-t"><b>${mail.sure.by === 'user' ? 'Mail choisi par toi' : 'Relié à ce mail'}</b> ${mailLine(mail.sure)}${mail.sure.why.length ? `<small>${esc(mail.sure.why.join(', '))}</small>` : ''}</div>
        <div class="bk-acts">${see(mail.sure)}<button type="button" class="c-b text" data-bk-find>Changer</button><button type="button" class="c-b text" data-bk-no="${esc(JSON.stringify([mail.sure.key]))}">Retirer</button></div>`);
    }
    if (mail.maybe.length) {
      const n = mail.maybe.length;
      const no = `<button type="button" class="c-b text" data-bk-no="${esc(JSON.stringify(mail.maybe.map((m) => m.key)))}">${['Non', 'Aucun des deux'][n - 1] || 'Aucun de ceux-là'}</button><button type="button" class="c-b text" data-bk-find>Un autre mail</button>`;
      const one = (m) => `<div class="bk-one"><div class="bk-t">${mailLine(m)}<small>${esc(m.why.join(', '))}</small></div><div class="bk-acts">${use(m, 'Oui, c\'est lui')}${n === 1 ? no : ''}${see(m)}</div></div>`;
      return row('mail', `<b>Peut-être ${n > 1 ? 'un de ces mails' : 'ce mail'} ?</b>${mail.maybe.map(one).join('')}${n > 1 ? `<div class="bk-acts">${no}</div>` : ''}`, ' ask');
    }
    if (income) return ''; // une rentrée n'en a presque jamais
    return row('mail', '<span class="bk-soft">Aucun mail trouvé.</span> <button type="button" class="c-b text" data-bk-find>Choisir un mail</button>', ' mid');
  }
  const foundHtml = (list) => '<span data-pile-hold></span>' + (list.length ? `<b>Quel mail ?</b>${list.map((m) => `<div class="bk-one"><div class="bk-t">${mailLine(m)}</div><div class="bk-acts">${see(m)}${use(m, 'C\'est lui')}</div></div>`).join('')}` : '<span class="bk-soft">Aucun mail d\'achat autour de cette date.</span>')
    + '<div class="bk-acts"><button type="button" class="c-b text" data-bk-back>Refermer</button></div>';

  const mailZone = (card) => `<div class="bk-mail" data-bk-mail>${mailHtml(card.bank.mail, card.income)}</div>`;
  const hasMail = ({ bank: { mail } }) => Boolean(mail.sure || mail.maybe.length);
  /** Ce qui se voit sans rien ouvrir : la question de l'agenda, le mail relié ou à confirmer */
  function asksHtml(card) {
    const html = mirrorHtml(card) + agendaHtml(card, true) + (hasMail(card) ? mailZone(card) : '');
    return html && `<div class="bk">${html}</div>`;
  }
  /** Dans « Détails » */
  const restHtml = (card) => `<div class="bk"><div class="bk-row">${icon('note')}<div class="c-grow">Sur ton relevé<small class="bk-label">${esc(card.bank.label)}</small></div></div>${datesHtml(card)}${agendaHtml(card, false)}${hasMail(card) ? '' : mailZone(card)}
    ${(askOf(card) && !(card.hint?.rival && card.hint.first)) || card.maybe?.length || card.retry ? '' : `<div class="bk-row">${icon('undo')}<div class="c-grow"><button type="button" class="c-b text" data-pile-act="inside">C'est un virement entre mes comptes</button></div></div>`}</div>`;

  /** « À comparer » : l'opération et la dépense de Mes Dépenses côte à côte ; plusieurs possibles : un « Oui » sous chacune */
  function duoHtml(card, list) {
    const cell = (title, name, amount, date, small, end = '') => `<div class="bk-cell"><small>${title}</small><b class="sp-name">${esc(name)}</b><span class="sp-amt">${esc(euro(amount))}</span><span>${esc(day(date))}</span>${small ? `<small>${esc(small)}</small>` : ''}${end}</div>`;
    return `<div class="sp-maybe sp-like" role="note"><div class="bk-duo">${cell('Sur ton compte', card.merchant, card.amount, card.date, [card.bank.memo, card.bank.paidOn ? '' : 'date de la banque'].filter(Boolean).join(', '))}
      <div class="bk-side">${list.map((x) => cell('Déjà dans Mes Dépenses', x.desc, x.amount, x.date, [x.category, x.myShare != null ? `ta part ${euro(x.myShare)}` : ''].filter(Boolean).join(', '), list.length > 1 ? `<button type="button" class="c-b" data-pile-act="same" data-sp-same="${esc(x.id)}">Oui, c'est elle</button>` : '')).join('')}</div></div>${list.every((x) => x.priceOnly) ? '<p class="sp-when">Seul le prix est pareil.</p>' : ''}</div>`;
  }

  // ---------- autour des cartes ----------
  /** Ce qui empêche la liste d'être juste : [{ text, act }] ; other : l'erreur déjà dite pour les mails */
  function says(bank, other) {
    if (!bank?.connected) return [];
    return [
      bank.bankError && { text: bank.bankError, act: 'accounts' },
      bank.error && bank.error !== other && bank.error !== bank.bankError && { text: bank.error, act: 'retry' },
    ].filter(Boolean);
  }
  /** Ce qui n'attend aucune réponse : déjà rangé, achats qui attendent leur débit, achats que la banque n'a pas (elle fait
   *  foi). was : l'élément où c'était écrit, pour garder ouvert ce qui l'était */
  function lowHtml({ mails, bank }, was = null) {
    if (!bank?.connected) return '';
    return (bank.there ? `<p class="bk-there">${icon('check')}${plural(bank.there, 'opération déjà là', 'opérations déjà là')}</p>` : '') + foldsHtml({ mails }, was);
  }
  function foldsHtml({ mails }, was = null) {
    const line = (w) => `<div class="sp-ign"><span class="c-grow">${esc(w.merchant)}${w.amount == null ? '' : `, ${esc(euro(w.amount))}`}, ${esc(day(w.date))}</span>${w.mail ? `<button type="button" class="c-b text" data-note="${esc(w.mail)}" aria-label="Voir le mail de ${esc(w.merchant)}">Voir</button>` : ''}<button type="button" class="c-b text" data-bk-now="${esc(w.key)}" aria-label="Ajouter : ${esc(w.merchant)}">Ajouter…</button></div>`;
    const fold = (cls, list, title, text) => (list?.length ? `<details class="sorts-ign ${cls}"${was?.querySelector('.' + cls)?.open ? ' open' : ''}><summary>${title}</summary><p class="sp-when">${text}</p>${list.map(line).join('')}</details>` : '');
    return fold('bk-wait', mails?.waiting, plural(mails?.waiting?.length, 'achat attend son débit', 'achats attendent leur débit'), 'Vus dans tes mails, pas encore sur ton compte. Leur débit fera une carte.')
      + fold('bk-off', mails?.offBank, `Vus dans tes mails, pas sur ton compte (${mails?.offBank?.length})`, 'Trois semaines après, ta banque n\'a toujours pas ce débit. Payé autrement ? Tu peux l\'ajouter.');
  }

  /** Les gestes du mail d'une carte, et « On t'a déjà remboursé ? ». h : { get, post, say, reload } ; sayMain(form) : le
   *  bouton redit la part. Rien ne part dans Mes Dépenses d'ici */
  function wire(box, h, sayMain) {
    const zoneOf = (e) => e.target.closest('[data-bk-got]');
    let turn = 0;
    // `gotWait` : de l'argent reçu est choisi, sa part n'est pas encore calculée ; la carte ne part jamais avec l'ancienne
    const lock = (form, on) => { for (const b of form.querySelectorAll('[data-main]')) b.disabled = on; };
    const hold = (form) => { form.dataset.gotWait = '1'; lock(form, true); };
    const free = (form) => { delete form.dataset.gotWait; lock(form, false); sayMain(form); };
    // la part se calcule sur le serveur, à chaque choix ; le bouton attend la réponse
    async function count(zone, apart = []) {
      const form = zone.closest('form');
      const sum = zone.querySelector('[data-got-sum]');
      const me = ++turn;
      const refs = [...zone.querySelectorAll('[data-got-in]:checked')].map((x) => x.value);
      const typed = zone.querySelector('[data-got-typed]').value.trim();
      form.received = null;
      if (!refs.length && !typed) { sum.replaceChildren(); free(form); return; }
      hold(form);
      zone.apart = [...new Set([...(zone.apart || []), ...apart])];
      try {
        const r = await h.post('/api/bank-cards/share', { key: form.dataset.sp, received: { refs, typed: typed || null, apart: zone.apart } });
        if (me !== turn) return;
        if (r.noted.length) { askApart(form, r.noted); return; }
        form.received = { ...r, typed, apart: zone.apart };
        sum.innerHTML = `<b>${esc(r.text)}</b><small>${refs.length ? 'Ce que tu as choisi ne sera pas proposé comme rentrée.' : 'Si tu l\'as déjà noté en « Revenus », ne l\'enlève pas ici.'}</small>`;
      } catch (err) {
        if (me !== turn) return;
        if (err.data?.maybe?.length) { askApart(form, err.data.maybe); return; }
        sum.innerHTML = `<div class="c-say bad">${icon('warn')}<div class="c-grow">${esc(h.say(err))}</div></div>`;
        return;
      }
      free(form);
    }
    let soon = 0;
    box.addEventListener('input', (e) => {
      const zone = zoneOf(e);
      if (!zone) return;
      clearTimeout(soon);
      turn++; // la réponse d'avant ne compte plus
      zone.closest('form').received = null;
      hold(zone.closest('form'));
      soon = setTimeout(() => { if (zone.isConnected) count(zone); }, e.target.matches('[data-got-typed]') ? 450 : 0);
    });
    box.addEventListener('click', async (e) => {
      const zone = zoneOf(e);
      const b = zone && e.target.closest('[data-got], [data-got-apart]');
      if (!b || b.disabled) return;
      if (b.dataset.gotApart) { count(zone, JSON.parse(b.dataset.gotApart)); return; }
      if (b.dataset.got === 'close') { zone.innerHTML = GOT; const form = zone.closest('form'); clearTimeout(soon); turn++; form.received = null; free(form); zone.querySelector('button').focus(); return; }
      b.disabled = true;
      try {
        const { incomes } = await h.get('/api/bank-cards/incomes?key=' + encodeURIComponent(zone.closest('form').dataset.sp));
        zone.innerHTML = gotHtml(incomes);
        zone.querySelector('input:not(:disabled)').focus();
      } catch (err) { b.disabled = false; zone.insertAdjacentHTML('beforeend', `<div class="c-say bad" role="alert">${icon('warn')}<div class="c-grow">${esc(h.say(err))}</div></div>`); }
    });
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-bk], [data-bk-no], [data-bk-find], [data-bk-back], [data-bk-who]');
      const form = b?.closest('.sp-card');
      if (!form || b.disabled) return;
      const key = form.dataset.sp;
      const say = form.querySelector('[data-pile-say]');
      const bad = (err) => {
        say.setAttribute('role', 'alert');
        say.innerHTML = `<div class="c-say bad">${icon('warn')}<div class="c-grow">${esc(h.say(err))}</div></div>`;
        b.disabled = false;
      };
      if (b.hasAttribute('data-bk-who')) { // la même personne sous deux noms : la carte est redite ensuite
        b.disabled = true;
        say.replaceChildren();
        try { await h.post('/api/bank-cards/who', { key, ...(b.dataset.bkWho === 'no' ? { no: true } : {}) }); h.reload(); } catch (err) { bad(err); }
        return;
      }
      const zone = form.querySelector('[data-bk-mail]');
      const put = (html) => { zone.innerHTML = html; zone.tabIndex = -1; zone.focus(); };
      if (b.hasAttribute('data-bk-back')) { put(zone.was); return; }
      b.disabled = true;
      say.replaceChildren();
      try {
        if (b.hasAttribute('data-bk-find')) {
          const r = await h.get('/api/bank-cards/mails?key=' + encodeURIComponent(key));
          const now = zone.innerHTML;
          put(row('mail', foundHtml(r.mails)));
          zone.was = now.replace(' disabled=""', '');
          return;
        }
        const no = b.dataset.bkNo;
        const r = await h.post('/api/bank-cards/mail', { key, mail: b.dataset.bk ?? null, not: no == null ? [] : JSON.parse(no) });
        put(mailHtml(r.mail));
        h.reload();
      } catch (err) { bad(err); }
    });
  }

  const api = { whenText, asksHtml, restHtml, duoHtml, mailHtml, proofHtml, askOf, partHtml, partOf, askApart, says, lowHtml, foldsHtml, saidHtml, sayer, wire };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexBankCards = api;
})(typeof window !== 'undefined' ? window : globalThis);
