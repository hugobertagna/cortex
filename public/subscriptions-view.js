// « Récurrentes » (écran Argent du PC, public/app/subscriptions.js, et du téléphone, public/m/subscriptions.js) : les abonnements
// trouvés dans les débits de la banque (GET /api/subscriptions, lib/subscriptions.js), leurs alertes, et le point argent du bilan
// de la semaine (GET /api/money-week). Partagé avec les tests par require. Un nom vient d'un libellé de banque, le texte d'un
// tiers : tout est échappé. Styles : public/css/subscriptions.css.
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const { icon } = node ? require('./icons') : root.CortexIcons;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const round = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', ...(Number.isInteger(v) ? { maximumFractionDigits: 0 } : {}) });
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const parts = (d) => String(d).split('-').map(Number);
  const nth = (j) => (j === 1 ? '1er' : String(j));
  const dayFr = (d) => { const [y, m, j] = parts(d); return `${nth(j)} ${MONTHS[m - 1]}${y === new Date().getFullYear() ? '' : ` ${y}`}`; };
  const short = (d) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const PER = { 1: 'par mois', 3: 'par trimestre', 12: 'par an' };

  /** « Chaque mois, le 7 » ; le 31 : le dernier jour d'un mois plus court */
  function whenOf(s) {
    const day = s.on === 31 && s.pace !== 12 ? 'le dernier jour' : `le ${s.pace === 12 ? `${nth(s.on)} ${MONTHS[parts(s.next)[1] - 1]}` : nth(s.on)}`;
    return `${{ 1: 'Chaque mois', 3: 'Tous les trois mois', 12: 'Chaque année' }[s.pace]}, ${day}${s.times > 1 ? `, ${s.times} fois` : ''}`;
  }
  /** Une alerte en une phrase */
  function alertText(a) {
    const same = (x, y) => String(x).slice(0, 7) === String(y).slice(0, 7);
    if (a.kind === 'rise') return `${a.name} a augmenté : ${euro(a.after)} au lieu de ${euro(a.before)}, soit ${round(a.year)} de plus par an.`;
    if (a.kind === 'trial') return `L'essai${a.before ? '' : ' gratuit'} de ${a.name} est fini : ${euro(a.after)} débités le ${dayFr(a.day)}${a.before ? `, au lieu de ${euro(a.before)}` : ''}${a.year ? `, soit ${round(a.year)} par an` : ''}.`;
    if (a.kind === 'double') return `${a.name} débité deux fois : ${euro(a.after)} ${a.first === a.day ? `le ${dayFr(a.day)}` : `le ${same(a.first, a.day) ? nth(parts(a.first)[2]) : dayFr(a.first)} et le ${dayFr(a.day)}`}.`;
    if (a.kind === 'back') return `${a.name} est revenu : ${euro(a.after)} le ${dayFr(a.day)}, plus rien depuis le ${dayFr(a.since)}.`;
    return `Tu as résilié ${a.name}, mais il a encore été débité : ${euro(a.after)} le ${dayFr(a.day)}.`;
  }
  const alertHtml = (a) => `<div class="c-say rb-alert${a.kind === 'rise' || a.kind === 'trial' ? '' : ' bad'}">${icon('warn')}<div class="c-grow">${esc(alertText(a))}</div><span class="rb-acts">
    ${a.kind === 'again' ? `<button type="button" class="c-b text" data-rb-say="" data-rb-key="${esc(a.key)}">Il continue</button>` : ''}<button type="button" class="c-b" data-rb-seen="${esc(a.id)}" aria-label="J'ai vu : ${esc(a.name)}">J'ai vu</button></span></div>`;

  /** Le total par mois et ce qui doit encore partir */
  function sumHtml(d) {
    const spread = d.list.some((s) => s.pace > 1);
    return `<div class="rb-sum"><div><span>Par mois</span><b class="c-num">${esc(euro(d.month.total))}</b></div><div><span>Encore à venir ce mois-ci</span><b class="c-num">${esc(euro(d.month.left))}</b></div>${d.month.late ? `<small>${esc(euro(d.month.late))} attendus avant aujourd'hui, pas encore vus sur ton compte.</small>` : ''}${spread ? '<small>Un prix au trimestre ou à l\'année est réparti sur ses mois.</small>' : ''}</div>`;
  }
  const row = (s, open) => `<button type="button" class="c-ln rb-row" data-k="s:${esc(s.key)}"${open === undefined ? '' : ` aria-expanded="${open}"`}><span class="w">${esc(s.late ? 'attendu' : short(s.next))}</span><span class="t">${esc(s.name)}<small>${esc(whenOf(s))}</small></span><span class="sp-amt">${esc(euro(s.price * s.times))}</span></button>`;
  const aside = (list, title, back) => (list.length ? `<details class="rb-fold"><summary>${title} (${list.length})</summary>${list.map((s) => `<div class="rb-back"><span class="c-grow">${esc(s.name)}<small>${esc(euro(s.price))} ${PER[s.pace]}</small></span><button type="button" class="c-b" data-rb-say="" data-rb-key="${esc(s.key)}" aria-label="${back} : ${esc(s.name)}">${back}</button></div>`).join('')}</details>` : '');
  /** open : sur le téléphone, la ligne ouverte (son détail est dessous) ; undefined : le détail est à côté */
  function listHtml(d, { open } = {}) {
    const say = d.partial && d.list.length ? '<p class="rb-note">Mes Dépenses ne répond pas : un abonnement au trimestre ou à l\'année peut manquer.</p>' : '';
    const rows = d.list.map((s) => (open === undefined ? row(s) : row(s, open === s.key) + (open === s.key ? `<div class="rb-in">${oneHtml(s, d)}</div>` : ''))).join('');
    return `${d.alerts.length ? `<div class="rb-alerts">${d.alerts.map(alertHtml).join('')}</div>` : ''}${d.list.length ? `${sumHtml(d)}<h3 class="rb-h">Prochains débits</h3><div class="c-page">${rows}</div>` : ''}${say}
      ${d.list.length ? '' : `<div class="c-void">${icon('coin')}<b>Pas d'abonnement trouvé</b><p>Un débit du même prix, à la même date trois mois de suite, se range ici.</p></div>`}
      ${aside(d.ended, 'Résiliés', 'Il continue')}${aside(d.not, 'Pas des abonnements', 'Remettre')}`;
  }
  /** Un abonnement : ses débits, et ce que l'utilisateur en dit */
  function oneHtml(s, { lastRead = null } = {}) {
    return `<div class="c-card rb-one"><div><b class="sp-name">${esc(s.name)}</b><div class="sp-from">${esc(whenOf(s))}</div></div>
      <div class="sp-sum"><span class="c-amount">${esc(euro(s.price * s.times))}</span><span class="sp-part">${PER[s.pace]}</span></div>
      <p class="sp-when">${s.late ? `Attendu le ${esc(dayFr(s.next))}${lastRead && new Date(lastRead).toLocaleDateString('sv') < s.next ? '. Ta banque n\'a pas été relue depuis.' : ', pas encore débité.'}` : `Prochain débit vers le ${esc(dayFr(s.next))}.`}</p>
      <ul class="rb-paid" aria-label="Derniers débits">${s.paid.slice(0, 6).map((p) => `<li><span>${esc(dayFr(p.day))}</span><span class="c-num">${esc(euro(p.price))}</span></li>`).join('')}</ul>
      <div class="sp-acts rb-say"><button type="button" class="c-b" data-rb-say="ended" data-rb-key="${esc(s.key)}">Je l'ai résilié</button><button type="button" class="c-b text" data-rb-say="not" data-rb-key="${esc(s.key)}">Ce n'est pas un abonnement</button></div></div>`;
  }
  /** Le téléphone : une ligne en haut de « Mon compte », vide s'il n'y a rien à dire */
  // brief : une ligne (le téléphone) ; le détail est derrière
  function entryHtml(d, { brief = false } = {}) {
    if (!d?.connected || d.shut || (!d.list.length && !d.alerts.length)) return '';
    const n = d.alerts.length;
    const sub = n ? `<small class="rb-hot">${n > 1 ? `${n} choses à voir` : esc(alertText(d.alerts[0]))}</small>` : `<small>Encore ${esc(euro(d.month.left))} à venir ce mois-ci</small>`;
    if (brief) return `<button type="button" class="ac-else rb-entry" data-rb-open>${icon(n ? 'warn' : 'undo')}<span class="c-grow">Récurrentes, ${esc(euro(d.month.total))} par mois</span>${n ? `<small class="rb-hot">${n} à voir</small>` : ''}${icon('right')}</button>`;
    return `<button type="button" class="ac-else rb-entry" data-rb-open>${icon(n ? 'warn' : 'undo')}<span class="c-grow">Récurrentes : ${esc(euro(d.month.total))} par mois${sub}</span>${icon('right')}</button>`;
  }
  /** Le point argent du bilan : cinq lignes au plus, jamais dans la note */
  function pointHtml(lines) {
    if (!lines?.length) return '';
    return `<h3>Ton argent</h3><dl>${lines.slice(0, 5).map((l) => `<div${l.kind === 'over' ? ' class="over"' : ''}><dt>${esc(l.label)}</dt><dd>${esc(l.value)}</dd></div>`).join('')}</dl><p>Reste sur cet écran : ni dans la note, ni lu par l'assistant.</p>`;
  }

  /** Les gestes, dans el. host : { post(chemin, corps), say(erreur) → texte, toast(texte), changed() → relit et redessine } */
  function wire(el, host) {
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-rb-say], [data-rb-seen]');
      if (!b || b.disabled) return;
      b.disabled = true;
      const seen = b.dataset.rbSeen;
      const say = b.dataset.rbSay || null;
      try {
        if (seen) await host.post('/api/subscriptions/seen', { ids: [seen] });
        else {
          await host.post('/api/subscriptions/say', { key: b.dataset.rbKey, say });
          if (say === 'ended') host.toast('Noté. Cortex te prévient s\'il est encore débité.');
        }
        await host.changed();
      } catch (err) { b.disabled = false; host.toast(host.say(err)); }
    });
  }

  const api = { listHtml, sumHtml, oneHtml, entryHtml, pointHtml, alertText, whenOf, wire };
  if (node) module.exports = api; else root.CortexSubs = api;
})(typeof window !== 'undefined' ? window : globalThis);
