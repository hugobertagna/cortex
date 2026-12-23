// Le carnet de santé en HTML (GET /api/health, lib/health.js) : une ligne par élément, rouge d'abord, « il y a … »,
// et le bouton qui répare (data-health-act, data-id). Partagé par la page du PC (public/app/health.js), le téléphone
// (public/m/settings.js) et les tests (require). Tout texte est échappé : un nom de compte ou une erreur ne devient jamais du HTML.
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const RANK = { bad: 0, warn: 1, ok: 2 };
  const WORD = { bad: 'en panne', warn: 'à surveiller', ok: 'marche' };
  const BUTTON = { reconnect: 'Reconnecter', renew: 'Changer le mot de passe', sync: 'Réessayer', claude: 'Reconnecter Claude', tidy: 'Ranger', bank: 'Ouvrir la banque' };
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
  function html(items, now = Date.now()) {
    const list = (items || []).slice().sort((a, b) => (RANK[a.level] ?? 3) - (RANK[b.level] ?? 3));
    if (!list.length) return '<p class="health-empty">Rien à surveiller pour l\'instant.</p>';
    return '<ul class="health-list">' + list.map((i) => {
      const lvl = RANK[i.level] === undefined ? 'warn' : i.level;
      const when = ago(i.last, now);
      const btn = BUTTON[i.action] ? `<button type="button" data-health-act="${esc(i.action)}" data-id="${esc(i.id)}">${BUTTON[i.action]}</button>` : '';
      return `<li class="health-row health-${lvl}" data-hid="${esc(i.id)}"><span class="health-dot" role="img" aria-label="${WORD[lvl]}"></span>`
        + `<div class="health-text"><b>${esc(i.label)}</b> <span>${esc(i.text)}</span>${when ? ` <small>· ${when}</small>` : ''}</div>${btn}</li>`;
    }).join('') + '</ul>';
  }
  // une phrase pour le haut de la page : « Tout marche » / « 2 choses à réparer »
  function summary(items) {
    const bad = (items || []).filter((i) => i.level === 'bad').length;
    const warn = (items || []).filter((i) => i.level === 'warn').length;
    if (bad) return bad > 1 ? `${bad} choses à réparer` : 'Une chose à réparer';
    if (warn) return warn > 1 ? `Tout marche, ${warn} choses à surveiller` : 'Tout marche, une chose à surveiller';
    return 'Tout marche';
  }

  const api = { html, summary, ago, TIDY_ASK, tidied };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexHealth = api;
})(typeof self !== 'undefined' ? self : this);
