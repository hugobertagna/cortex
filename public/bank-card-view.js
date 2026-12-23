// Ce qu'une carte de la banque a de plus qu'une carte de mail (lib/bank-box.js). À voir tout de suite (`asksHtml`) : une vraie
// question de l'agenda, le mail relié ou à confirmer ; le reste dans « Détails » (`restHtml`) : texte exact du relevé, date de
// la banque, agenda du jour, « Aucun mail trouvé ». La dépense qui ressemble est côte à côte (`duoHtml`). Autour des cartes
// (`lowHtml`) : déjà là, achats qui attendent leur débit, achats vus seulement dans les mails.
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
    const html = agendaHtml(card, true) + (hasMail(card) ? mailZone(card) : '');
    return html && `<div class="bk">${html}</div>`;
  }
  /** Dans « Détails » */
  const restHtml = (card) => `<div class="bk"><div class="bk-row">${icon('note')}<div class="c-grow">Sur ton relevé<small class="bk-label">${esc(card.bank.label)}</small></div></div>${datesHtml(card)}${agendaHtml(card, false)}${hasMail(card) ? '' : mailZone(card)}</div>`;

  /** « À comparer » : l'opération et la dépense de Mes Dépenses côte à côte ; plusieurs possibles : un « Oui » sous chacune */
  function duoHtml(card, list) {
    const cell = (title, name, amount, date, small, end = '') => `<div class="bk-cell"><small>${title}</small><b class="sp-name">${esc(name)}</b><span class="sp-amt">${esc(euro(amount))}</span><span>${esc(day(date))}</span>${small ? `<small>${esc(small)}</small>` : ''}${end}</div>`;
    return `<div class="sp-maybe sp-like" role="note"><div class="bk-duo">${cell('Sur ton compte', card.merchant, card.amount, card.date, [card.bank.memo, card.bank.paidOn ? '' : 'date de la banque'].filter(Boolean).join(', '))}
      <div class="bk-side">${list.map((x) => cell('Déjà dans Mes Dépenses', x.desc, x.amount, x.date, [x.category, x.myShare != null ? `ta part ${euro(x.myShare)}` : ''].filter(Boolean).join(', '), list.length > 1 ? `<button type="button" class="c-b" data-pile-act="same" data-sp-same="${esc(x.id)}">Oui, c'est elle</button>` : '')).join('')}</div></div></div>`;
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
  // « Relier à ma banque » : ce que le clic change est écrit au-dessus du bouton
  function linkHtml({ loose = 0, linking: l }) {
    if (l && !l.end) return `<p class="bk-link" role="status">${l.done} sur ${l.total} reliées…</p>`;
    const said = l ? `<p role="status">${plural(l.done, 'dépense reliée', 'dépenses reliées')}${l.why ? `. ${esc(l.why)}` : '.'}</p>` : '';
    if (!loose) return said && `<div class="bk-link">${said}</div>`;
    return `<div class="bk-link">${said}<p>${loose > 1 ? `${loose} dépenses ne sont pas encore reliées` : 'Une dépense n\'est pas encore reliée'} à ta banque. Relier ajoute la date et le texte de la banque. Nom, montant, date et catégorie ne changent pas.</p><button type="button" class="c-b" data-bk-link="${loose}">Relier à ma banque</button></div>`;
  }
  /** Ce qui n'attend aucune réponse : déjà rangé, achats qui attendent leur débit, achats que la banque n'a pas (elle fait
   *  foi). was : l'élément où c'était écrit, pour garder ouvert ce qui l'était */
  function lowHtml({ mails, bank }, was = null) {
    if (!bank?.connected) return '';
    const line = (w) => `<div class="sp-ign"><span class="c-grow">${esc(w.merchant)}${w.amount == null ? '' : `, ${esc(euro(w.amount))}`}, ${esc(day(w.date))}</span>${w.mail ? `<button type="button" class="c-b text" data-note="${esc(w.mail)}" aria-label="Voir le mail de ${esc(w.merchant)}">Voir</button>` : ''}<button type="button" class="c-b text" data-bk-now="${esc(w.key)}" aria-label="Ajouter : ${esc(w.merchant)}">Ajouter…</button></div>`;
    const fold = (cls, list, title, text) => (list?.length ? `<details class="sorts-ign ${cls}"${was?.querySelector('.' + cls)?.open ? ' open' : ''}><summary>${title}</summary><p class="sp-when">${text}</p>${list.map(line).join('')}</details>` : '');
    return (bank.there ? `<p class="bk-there">${icon('check')}${plural(bank.there, 'opération déjà là', 'opérations déjà là')}</p>${linkHtml(bank)}` : '')
      + fold('bk-wait', mails?.waiting, plural(mails?.waiting?.length, 'achat attend son débit', 'achats attendent leur débit'), 'Vus dans tes mails, pas encore sur ton compte. Leur débit fera une carte.')
      + fold('bk-off', mails?.offBank, `Vus dans tes mails, pas sur ton compte (${mails?.offBank?.length})`, 'Trois semaines après, ta banque n\'a toujours pas ce débit. Payé autrement ? Tu peux l\'ajouter.');
  }

  /** Les gestes du mail d'une carte. h : { get, post, say, reload } ; rien ne part dans Mes Dépenses d'ici */
  function wire(box, h) {
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-bk], [data-bk-no], [data-bk-find], [data-bk-back]');
      const form = b?.closest('.sp-card');
      if (!form || b.disabled) return;
      const zone = form.querySelector('[data-bk-mail]');
      const key = form.dataset.sp;
      const put = (html) => { zone.innerHTML = html; zone.tabIndex = -1; zone.focus(); };
      if (b.hasAttribute('data-bk-back')) { put(zone.was); return; }
      b.disabled = true;
      const say = form.querySelector('[data-pile-say]');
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
      } catch (err) {
        say.setAttribute('role', 'alert');
        say.innerHTML = `<div class="c-say bad">${icon('warn')}<div class="c-grow">${esc(h.say(err))}</div></div>`;
        b.disabled = false;
      }
    });
  }

  const api = { whenText, asksHtml, restHtml, duoHtml, mailHtml, says, lowHtml, wire };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexBankCards = api;
})(typeof window !== 'undefined' ? window : globalThis);
