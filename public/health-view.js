// Le carnet de santé en HTML (GET /api/health, lib/health.js) : une ligne par élément, rouge d'abord, « il y a … »,
// et le bouton qui répare (data-health-act, data-id) ; et le message de l'accueil et d'Aujourd'hui (say) : la phrase la plus
// grave, son bouton, les autres repliées. Phrases et boutons viennent de lib/needs.js. Partagé par la page du PC (public/app/health.js), le téléphone
// (public/m/settings.js) et les tests (require). Tout texte est échappé : un nom de compte ou une erreur ne devient jamais du HTML.
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const RANK = { bad: 0, warn: 1, ok: 2 };
  const WORD = { bad: 'en panne', warn: 'à surveiller', ok: 'marche' };
  const BUTTON = { reconnect: 'Reconnecter', renew: 'Changer le mot de passe', sync: 'Réessayer', claude: 'Reconnecter', tidy: 'Ranger', bank: 'Ouvrir la banque' };
  // skip : ce que cet écran ne sait pas faire (le téléphone ne reconnecte pas Claude), ou l'écran où on est déjà
  const buttonOf = (n, skip = []) => (n.act && n.button && !skip.includes(n.act) ? `<button type="button" class="c-b" data-need="${esc(n.act)}" data-id="${esc(n.id)}">${esc(n.button)}</button>` : '');
  // avant et après « Ranger » (POST /api/health/tidy), les mêmes mots sur le PC et le téléphone
  const TIDY_ASK = 'Ranger ces copies dans la corbeille du dossier de notes ? Rien n\'est supprimé, tes notes ne changent pas.';
  const tidied = (r) => (r.moved ? `${r.moved} ${r.moved > 1 ? 'copies rangées' : 'copie rangée'}.` : 'Aucune copie rangée.') + (r.online ? ` ${r.online} ${r.online > 1 ? 'sont' : 'est'} en ligne uniquement : range-${r.online > 1 ? 'les' : 'la'} depuis un Cortex qui les a (le serveur).` : '')
    + (r.left > r.online ? ` Il en reste ${r.left - r.online} : réessaie dans quelques minutes.` : '');

  function ago(ms, now = Date.now()) {
    if (!ms) return '';
    const min = Math.max(0, Math.round((now - ms) / 60e3));
    if (min < 1) return "à l'instant";
    if (min < 60) return `il y a ${min} min`;
    const h = Math.round(min / 60);
    if (h < 48) return `il y a ${h} h`;
    return `il y a ${Math.round(h / 24)} jours`;
  }

  // items de /api/health -> HTML ; vide : une phrase
  function html(items, now = Date.now(), { skip = [] } = {}) {
    // ce qui est à réparer d'abord, dans l'ordre du message de l'accueil (rank : lib/needs.js)
    const list = (items || []).slice().sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || (RANK[a.level] ?? 3) - (RANK[b.level] ?? 3));
    if (!list.length) return '<p class="health-empty">Rien à surveiller pour l\'instant.</p>';
    return '<ul class="health-list">' + list.map((i) => {
      const lvl = RANK[i.level] === undefined ? 'warn' : i.level;
      const when = ago(i.last, now);
      const label = i.button || BUTTON[i.action];
      const btn = label && i.action !== 'see' && !skip.includes(i.action) ? `<button type="button" data-health-act="${esc(i.action)}" data-id="${esc(i.id)}">${esc(label)}</button>` : '';
      const words = i.say ? `<b>${esc(i.say)}.</b> <span>${esc(sentence(i.why || i.text))}</span>` : `<b>${esc(i.label)}</b> <span>${esc(i.text)}</span>`;
      return `<li class="health-row health-${lvl}" data-hid="${esc(i.id)}"><span class="health-dot" role="img" aria-label="${WORD[lvl]}"></span>`
        + `<div class="health-text">${words}${when ? ` <small>· ${when}</small>` : ''}</div>${btn}</li>`;
    }).join('') + '</ul>';
  }
  const sentence = (s) => (s ? String(s).replace(/^./, (c) => c.toUpperCase()).replace(/([^.!?…])$/, '$1.') : '');
  // une phrase pour le haut de la page : « Tout marche » / « 2 choses à réparer » ; needs : le même compte que l'accueil
  function summary(items, needs = null) {
    const red = (items || []).filter((i) => i.level === 'bad').length;
    const bad = needs ? needs.length : red;
    const warn = (items || []).filter((i) => i.level === 'warn').length;
    if (bad) return bad > 1 ? `${bad} choses à réparer` : 'Une chose à réparer';
    if (red) return 'Une panne qui vient de commencer : Cortex réessaie tout seul';
    if (warn) return warn > 1 ? `Tout marche, ${warn} choses à surveiller` : 'Tout marche, une chose à surveiller';
    return 'Tout marche';
  }

  // ---------- le message de l'accueil (PC) et d'Aujourd'hui (téléphone) ----------
  // masqué par « × » : un compte, jusqu'à ce que sa panne change ; le reste (again) revient après un jour, rien de grave
  // n'est caché pour de bon. Gardé dans le localStorage de cet écran ({ id: clé }, ou { id: { key, at } })
  const DAY = 24 * 3600e3;
  const HIDDEN = 'cortexHealthHidden';
  const hiddenNow = () => { try { return JSON.parse(localStorage.getItem(HIDDEN) || '{}') || {}; } catch { return {}; } };
  function shown(needs, hidden = hiddenNow(), now = Date.now()) {
    const off = (n, id) => { const h = hidden[id]; return h && h.key !== undefined ? h.key === n.keys[id] && now - h.at < DAY : h === n.keys[id]; };
    return (needs || []).filter((n) => !Object.keys(n.keys).every((id) => off(n, id)));
  }
  function hide(needs) {
    const h = hiddenNow();
    for (const n of needs) for (const [id, key] of Object.entries(n.keys)) h[id] = n.again ? { key, at: Date.now() } : key;
    try { localStorage.setItem(HIDDEN, JSON.stringify(h)); } catch { /* navigation privée */ }
  }
  // needs déjà filtrés par shown() ; open : les autres dépliées
  function say(needs, { open = false, skip = [], elsewhere = '' } = {}) {
    if (!needs.length) return '';
    const text = (n) => `<b>${esc(n.say)}.</b>${n.why ? ` <span>${esc(sentence(n.why))}</span>` : ''}${skip.includes(n.act) && elsewhere ? ` <span>${esc(elsewhere)}</span>` : ''}`;
    const [top, ...rest] = needs;
    const more = rest.length ? ` <button type="button" class="need-more" data-need-more aria-expanded="${open}" aria-controls="needRest">Et ${rest.length} ${rest.length > 1 ? 'autres' : 'autre'}</button>` : '';
    return `<div class="c-say need" role="status" data-nid="${esc(top.id)}"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.5 21 19.5H3zM12 10.5v4M12 17h.01"/></svg><p>${text(top)}${more}</p>${buttonOf(top, skip)}`
      + `<button type="button" class="c-ib need-x" data-need-hide aria-label="Masquer"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button>`
      + (rest.length ? `<ul id="needRest"${open ? '' : ' hidden'}>${rest.map((n) => `<li data-nid="${esc(n.id)}"><p>${text(n)}</p>${buttonOf(n, skip)}</li>`).join('')}</ul>` : '') + '</div>';
  }

  // le même message sur les deux écrans. host : { get, post, act: { reconnect, renew, bank, claude, money, pcs, see }, skip,
  // elsewhere, error, changed } ; ce qui se refait d'ici (sync, retry) se fait ici
  function mount(host) {
    const st = { needs: [], open: false, seq: 0, lost: 0, held: null, timer: null, read: 0 };
    const { skip = [], elsewhere = '' } = host;
    async function load() {
      clearTimeout(st.timer);
      const seq = ++st.seq;
      let r = null;
      try { r = await host.get('/api/health'); } catch { st.lost = seq; } // Cortex ne répond pas : dit ailleurs, ce qui est montré reste
      if (r && !(st.held?.seq > seq)) st.held = { seq, needs: r.needs, shown: false };
      // la dernière demandée fait foi ; si elle s'est perdue, la plus récente des autres : une panne lue n'est jamais jetée
      if (st.held && !st.held.shown && (st.held.seq === st.seq || st.lost === st.seq)) { st.held.shown = true; set(st.held.needs); }
      return st.needs;
    }
    function set(needs) {
      st.needs = needs || [];
      st.read = Date.now();
      if (shown(st.needs).length < 2) st.open = false;
      host.changed(st.needs);
    }
    // plusieurs événements de suite (une synchro en envoie une dizaine) : une seule lecture
    const soon = (ms = 400) => { clearTimeout(st.timer); st.timer = setTimeout(load, ms); };
    async function repair(act, id, button) {
      const n = st.needs.find((x) => x.id === id || x.items?.includes(id));
      const ids = n?.act === act && n.id === id ? n.ids : [String(id).replace(/^account:/, '')];
      if (act !== 'sync' && act !== 'retry') return host.act[act]?.(ids[0], id);
      const was = button?.textContent;
      if (button) { button.disabled = true; button.textContent = 'Un instant…'; }
      try {
        if (act === 'sync') await Promise.all(ids.map((x) => host.post('/api/accounts/sync', { id: x })));
        else await host.post('/api/health/retry', { id });
      } catch (e) { host.error(e); }
      await load();
      if (button?.isConnected) { button.disabled = false; button.textContent = was; }
      return null;
    }
    // les comptes viennent d'être relus (événement « accounts ») : la santé n'est redemandée que si leurs pannes ont changé
    function accounts(list) {
      const now = root.CortexErrors.troubles(list).map((t) => t.id + ' ' + t.key).sort().join('\n');
      if (st.accounts !== undefined ? now === st.accounts : !now) { st.accounts = now; return; }
      st.accounts = now;
      soon();
    }
    // ce qui est demandé pour cette ligne du carnet : un autre écran le dit avec les mêmes mots et le même bouton
    const about = (id) => st.needs.find((n) => n.items.includes(id)) || null;
    // relue seulement si elle date
    const fresh = (ms) => (Date.now() - st.read < ms ? Promise.resolve(st.needs) : load());
    // un clic dans le message ; vrai si c'était pour lui
    function click(e) {
      const on = (s) => e.target.closest(s);
      const b = on('[data-need]');
      if (b) { repair(b.dataset.need, b.dataset.id, b); return true; }
      if (on('[data-need-more]')) { st.open = !st.open; host.changed(st.needs); return true; }
      if (on('[data-need-hide]')) { const list = shown(st.needs); hide(st.open ? list : list.slice(0, 1)); /* jamais ce qui n'a pas été vu */ st.open = false; host.changed(st.needs); return true; }
      return false;
    }
    return { load, soon, fresh, about, accounts, set, repair, click, html: () => say(shown(st.needs), { open: st.open, skip, elsewhere }), needs: () => st.needs };
  }

  const api = { html, summary, ago, TIDY_ASK, tidied, say, shown, mount, button: buttonOf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexHealth = api;
})(typeof self !== 'undefined' ? self : this);
