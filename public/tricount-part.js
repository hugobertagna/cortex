// « Payé par un ami : compter ma part quand je rembourse » (lib/tricount-cards.js, routes /api/tricount/part et /lost), le même
// sur le PC et le téléphone : l'interrupteur de Réglages (éteint de base : tout de suite), ce qu'il tait, et la ligne d'« À valider »
// qui dit une part réglée sans virement, donc comptée nulle part, jusqu'à « C'est noté ».
// mount(box, host), notice(box, host) ; set(d) : ce que répond GET /api/tricount. host = { get, post, say, toast }.
// Les titres des tricounts viennent d'autres personnes : toujours échappés.
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = (n) => Number(n).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  let data = null;
  let sw = null; // { box, host }
  const notes = [];

  function waitText(d) {
    const l = d.later;
    if (!l) return '';
    const some = l.count ? `${l.count} dépense${l.count > 1 ? 's' : ''} payée${l.count > 1 ? 's' : ''} par un ami ne demande${l.count > 1 ? 'nt' : ''} plus rien${l.amount ? ` (ta part : ${eur(l.amount)})` : ''}. ` : '';
    return `${some}Ton virement te sera proposé comme dépense. Si tu éteins, les cartes reviennent.`;
  }
  function lostHtml(d) {
    const l = d?.part === 'back' ? d.later : null;
    if (!l) return '';
    const rows = l.lost.map((x) => `<div class="c-say" role="note"><div class="c-grow"><b>${esc(eur(x.amount))} de ta part, comptés nulle part</b><p>Dans « ${esc(x.title)} », tu les as réglés en payant autre chose pour les autres, sans virement. Ajoute-les à la main dans tes dépenses si tu veux les compter.</p><button type="button" class="c-b" data-tp-done="${esc(x.id)}" data-tp-amount="${esc(x.amount)}">C'est noté</button></div></div>`).join('');
    return rows + (l.unread ? '<div class="c-say" role="note"><div class="c-grow">Un de tes tricounts a une ligne que Cortex ne sait pas compter : il ne peut pas dire si une part y a été réglée sans virement.</div></div>' : '');
  }
  function draw() {
    if (sw && data) {
      const i = sw.box.querySelector('input');
      sw.box.hidden = !data.lists?.length;
      i.checked = data.part === 'back';
      i.disabled = !data.part; // serveur plus ancien
      sw.box.querySelector('[data-tp-wait]').textContent = waitText(data);
    }
    const html = lostHtml(data);
    for (const n of notes) if (n.was !== html) { n.was = html; n.box.innerHTML = html; }
  }
  function set(d) { if (d) { data = d; draw(); } }
  const load = async (host) => { try { set(await host.get('/api/tricount')); } catch { /* ce qui était lu reste */ } };

  function mount(box, host) {
    if (!sw) {
      box.classList.add('as-box');
      box.innerHTML = `<label class="as-row"><span class="c-grow"><b>Payé par un ami : compter ma part quand je rembourse</b><small>Éteint, ta part est proposée dès qu'un ami paie. Allumé, seul ton virement compte.</small><small data-tp-wait role="status"></small></span><input type="checkbox" class="c-sw" role="switch" data-tp-on disabled></label>`;
      sw = { box, host };
      box.hidden = true;
      box.querySelector('input').addEventListener('change', async (e) => {
        try { await host.post('/api/tricount/part', { when: e.target.checked ? 'back' : 'now' }); await load(host); } catch (err) { host.toast(host.say(err)); draw(); }
      });
    }
    return load(host);
  }
  function notice(box, host) {
    notes.push({ box, was: '' });
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-tp-done]');
      if (!b) return;
      b.disabled = true;
      try { await host.post('/api/tricount/lost', { id: b.dataset.tpDone, amount: Number(b.dataset.tpAmount) }); } catch (err) { host.toast(host.say(err)); }
      b.disabled = false;
      await load(host);
    });
    draw();
  }

  root.CortexTricountPart = { mount, notice, set, lostHtml, waitText };
  if (typeof module !== 'undefined') module.exports = root.CortexTricountPart;
})(typeof window !== 'undefined' ? window : globalThis);
