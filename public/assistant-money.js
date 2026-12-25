// « L'assistant peut lire mon argent » (lib/money-answer.js, routes /api/assistant-money) : l'interrupteur de Réglages, le
// même sur le PC et le téléphone (allumé de base dès que Mes Dépenses ou la banque est branchée), le lien sous une réponse, qui ouvre l'écran Argent au bon endroit, et, tant que c'est
// éteint, « Allumer et répondre » : offer() son bouton, turnOn(host) l'allume, la page repose alors la question.
// mount(box, host) : host = { get, post, say(erreur) → texte, toast } de la page ; event(ev) : l'événement du serveur ;
// attr(source) et goOf(élément) : où mène un lien. Styles de l'interrupteur : .as-row de public/css/components.css.
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mounted = [];
  let on = null;
  const draw = () => { for (const m of mounted) { m.sw.checked = on === true; m.sw.disabled = on === null; } };
  function take(st) { if (typeof st?.on === 'boolean') { on = st.on; draw(); } }

  async function load(host = mounted[0]?.host) {
    if (host) try { take(await host.get('/api/assistant-money')); } catch { /* serveur plus ancien : l'interrupteur reste grisé */ }
  }
  /** Mes Dépenses ou la banque vient de changer : l'interrupteur, s'il est à l'écran, est relu */
  const changed = () => { if (mounted.some((m) => m.sw.offsetParent)) load(); };
  function mount(box, host) {
    box.classList.add('as-box');
    box.innerHTML = `<label class="as-row"><span class="c-grow"><b>L'assistant peut lire mon argent</b><small>À une question sur ton argent, il lit tes dépenses, ton budget, tes paiements à la banque et tes groupes, sans rien changer. Des totaux et quelques lignes partent alors chez Anthropic, par le compte Claude branché à Cortex : s'il est à quelqu'un d'autre, cette personne peut les voir.</small></span><input type="checkbox" class="c-sw" role="switch" data-money-on disabled></label>`;
    const m = { host, sw: box.querySelector('[data-money-on]') };
    mounted.push(m);
    m.sw.addEventListener('change', async () => {
      try { take(await host.post('/api/assistant-money', { on: m.sw.checked })); } catch (e) { host.toast(host.say(e)); draw(); }
    });
    draw();
    return load(host);
  }

  const WHY = 'Ces réponses passent par le compte Claude branché : son propriétaire peut les voir.';
  const offer = () => `<div class="am-offer"><button type="button" class="c-b main" data-money-yes>Allumer et répondre</button><small>${WHY}</small></div>`;
  const turnOn = async (host) => take(await host.post('/api/assistant-money', { on: true }));

  /** L'attribut du bouton d'une source « Argent » ; goOf le relit : { tab, month, q, cat, id } */
  const attr = (s) => `data-money-go="${esc(JSON.stringify(s.go || {}))}"`;
  function goOf(el) {
    const b = el.closest('[data-money-go]');
    if (!b) return null;
    try { return JSON.parse(b.dataset.moneyGo) || {}; } catch { return {}; }
  }

  root.CortexAssistantMoney = { mount, load, changed, event: take, attr, goOf, offer, turnOn, WHY };
  if (typeof module !== 'undefined') module.exports = root.CortexAssistantMoney;
})(typeof window !== 'undefined' ? window : globalThis);
