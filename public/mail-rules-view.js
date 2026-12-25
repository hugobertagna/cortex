// « Mails rangés à part » (lib/mail-rules.js, routes /api/mail/rules*) : la liste des règles de Réglages, avec « Arrêter »
// et « Tout remettre dans la boîte de réception », et « Ranger les mails de cet expéditeur » depuis un mail ouvert, qui
// montre la carte de « À valider » (public/pending-view.js). Les mêmes sur le PC et le téléphone. Tout est échappé.
//   mount(box, host) : la liste, redessinée à chaque événement ; load() la relit. ask(box, host, id) : la carte de ce mail.
//   host : { get(chemin), post(chemin, corps), say(erreur) → texte, toast(texte), close() : fermer la fenêtre d'`ask` }.
//   line(box, host) : la même proposition, une ligne en haut de la boîte de réception (plus bas).
(function (root) {
  'use strict';
  const { icon } = typeof module === 'object' && module.exports ? require('./icons') : root.CortexIcons;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const count = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const LEFT = { code: ['code ou alerte de sécurité', 'codes ou alertes de sécurité'], reply: ['réponse à un de tes mails', 'réponses à tes mails'], auth: ['sans expéditeur prouvé', 'sans expéditeur prouvé'],
    known: ['de quelqu\'un à qui tu écris', 'de gens à qui tu écris'], wait: ['dont une carte attend ton accord', 'dont une carte attend ton accord'] };
  const BACK = 'Tout remettre dans la boîte de réception';

  /** Où en est une règle, en une ou deux phrases */
  function stateText(r) {
    if (r.state === 'undo') return r.stuck ? 'Pas tout remis dans la boîte de réception.' : 'Tout revient dans la boîte de réception…';
    const left = Object.entries(LEFT).filter(([k]) => r.left[k]).map(([k, [one, many]]) => count(r.left[k], one, many));
    const n = r.moved ? count(r.moved, 'mail rangé', 'mails rangés') : '';
    return [r.state === 'off' ? 'Arrêtée : les prochains mails restent dans la boîte de réception.' : !r.done && !r.error ? 'Rangement en cours…' : '', n && `${n}.`,
      left.length ? `${left.length === 1 && Object.values(r.left)[0] === 1 ? 'Resté' : 'Restés'} dans la boîte de réception : ${left.join(', ')}.` : ''].filter(Boolean).join(' ') || 'Aucun mail à ranger pour l\'instant.';
  }
  function rowHtml(r) {
    const b = (op, text) => `<button type="button" class="c-b" data-rule-op="${op}" aria-label="${esc(`${text} : ${r.folder}`)}">${text}</button>`;
    const go = r.state === 'undo' ? (r.stuck ? b('undo', 'Réessayer') : '') : `${r.stuck ? b('start', 'Réessayer') : r.state === 'off' ? b('start', 'Reprendre') : b('stop', 'Arrêter')}${b('undo', BACK)}`;
    return `<li class="mf-row" data-rule="${esc(r.id)}">${icon('folder')}<div class="c-grow"><b>${esc(r.folder)}</b><small>${esc(r.domains.join(', '))}, dans ${esc(r.boxLabel)}</small><p>${esc(stateText(r))}</p>${r.error ? `<p class="late">${esc(r.error)}</p>` : ''}
      ${go ? `<div class="mf-acts">${go}</div>` : ''}</div></li>`;
  }
  const listHtml = (rules) => `<h4>Mails rangés à part</h4><p>${rules.length ? 'Chaque nouveau mail de ces expéditeurs va dans son dossier. Aucun n\'est supprimé ni marqué comme lu.'
    : 'Rien pour l\'instant. Cortex te le propose quand un expéditeur t\'écrit beaucoup ; ou, depuis un mail ouvert, « Ranger les mails de cet expéditeur ».'}</p>${rules.length ? `<ul class="mf-list">${rules.map(rowHtml).join('')}</ul>` : ''}`;

  const mounted = new Map(); // élément → host
  let last = null;
  let seq = 0;
  function draw() {
    if (!last) return;
    const html = listHtml(last);
    for (const [box] of mounted) {
      if (box.dataset.was === html) continue;
      const at = box.contains(box.ownerDocument.activeElement) && box.ownerDocument.activeElement.closest('[data-rule]')?.dataset.rule;
      box.dataset.was = html;
      box.innerHTML = html;
      if (at) { const b = [...box.querySelectorAll('[data-rule]')].find((x) => x.dataset.rule === at)?.querySelector('button') || box.querySelector('h4'); if (b.tagName === 'H4') b.tabIndex = -1; b.focus({ preventScroll: true }); }
    }
  }
  async function load() {
    const host = [...mounted.values()].pop();
    if (!host) return;
    const mine = ++seq;
    try { const r = await host.get('/api/mail/rules'); if (mine === seq) { last = r.rules; draw(); } } catch { /* serveur plus ancien ou coupé : la liste d'avant reste */ }
  }
  function mount(box, host) {
    if (!mounted.has(box)) {
      mounted.set(box, host);
      box.classList.add('mf');
      box.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-rule-op]');
        if (!b || b.disabled) return;
        b.disabled = true;
        try { await host.post('/api/mail/rules/change', { id: b.closest('[data-rule]').dataset.rule, op: b.dataset.ruleOp }); } catch (err) { host.toast(host.say(err)); }
        b.disabled = false;
        load();
      });
    }
    draw();
    return load();
  }

  // ---------- depuis un mail ouvert ----------
  const DONE = `<div class="c-void">${icon('check')}<b>C'est demandé à ta boîte</b><p>Les prochains mails suivront tout seuls. Pour l'arrêter : Réglages, « Mails rangés à part ».</p><button type="button" class="c-b" data-mr-close>Fermer</button></div>`;
  const no = (text, more = '') => `<div class="c-void">${icon('folder')}<p>${esc(text)}</p><div class="c-row">${more}<button type="button" class="c-b" data-mr-close>Fermer</button></div></div>`;
  // la fenêtre, prête : ses boutons à elle ; un numéro par ouverture, une réponse en retard ne remplace pas la suivante
  function ready(box, host, id) {
    box.mrRun = { host, id };
    if (!box.mrOn) {
      box.mrOn = true;
      box.addEventListener('click', (e) => {
        if (e.target.closest('[data-mr-close]')) box.mrRun.host.close();
        else if (e.target.closest('[data-mr-retry]')) ask(box, box.mrRun.host, box.mrRun.id);
      });
    }
    return box.mrSeq = (box.mrSeq || 0) + 1;
  }
  const items = (offer) => root.CortexPending.items({ rule: offer });
  function put(box, host, offer, more) {
    const at = root.document.createElement('div');
    box.replaceChildren(at);
    const p = root.CortexPending.pile(at, { post: host.post, get: host.get, say: host.say, hint: '', empty: DONE, close: host.close, ...more });
    p.set(items(offer));
    return p;
  }
  async function ask(box, host, id) {
    const mine = ready(box, host, id);
    box.innerHTML = '<div class="c-void" aria-busy="true"><p>Lecture…</p></div>';
    let offer;
    try { offer = await host.get('/api/mail/rules/for?id=' + encodeURIComponent(id)); } catch (e) {
      if (mine === box.mrSeq) box.innerHTML = no(host.say(e), [404, 409].includes(e.status) ? '' : '<button type="button" class="c-b main" data-mr-retry>Réessayer</button>');
      return;
    }
    if (mine === box.mrSeq) put(box, host, { ...offer, asked: true });
  }

  // ---------- en haut de la boîte de réception ----------
  // « GitHub t'a écrit 134 fois ce mois-ci. Les ranger à part ? », avec « Voir » : la carte de « À valider », la même
  // (`card` de GET /api/mail/rules). La liste ne l'attend jamais. Elle n'est posée qu'avec la liste ; arrivée après, elle
  // attend l'ouverture suivante : rien ne bouge sous le doigt. Répondue, ici ou ailleurs, elle part tout de suite.
  //   host : celui d'`ask`, et { body : où va la carte, open() : ouvrir sa fenêtre, here(carte) : sa boîte de réception est
  //   à l'écran, list : la liste, scroll : ce qui défile, focus() : le clavier dans la liste }
  //   → { load() : relire, open() : l'écran s'ouvre, list(lignes) : à chaque dessin de la liste, juste avant }
  function line(box, host) {
    let card = null; // celle qui attend, à la dernière lecture
    let shown = null; // celle de la ligne
    let may = true; // aucun mail à l'écran encore : elle peut se poser
    let seq = 0;
    let busy = 0; // la lecture en route
    let win = null; // la carte ouverte d'ici : { key, pile }
    const key = (c) => (c ? `${c.box}:${c.domains.join()}` : '');
    const html = (c) => `<div class="c-say">${icon('folder')}<p class="c-grow">${esc(root.CortexPending.ruleTitle(c))}</p><button type="button" class="c-b" aria-label="${esc(`Voir : ranger à part les mails de ${c.who}`)}">Voir</button></div>`;
    function draw() {
      const same = key(card) === key(shown);
      const want = !card || !host.here(card) || !(may || same) ? null : same && !may ? shown : card;
      if (want === shown) return;
      const top = host.list.getBoundingClientRect().top;
      const had = box.contains(root.document.activeElement);
      shown = want;
      box.innerHTML = want ? html(want) : '';
      if (want) return;
      const by = host.list.getBoundingClientRect().top - top;
      if (by && host.scroll.scrollTop) host.scroll.scrollTop += by; // la place rendue : le mail qu'on lit ne bouge pas
      if (had) host.focus();
    }
    async function read() {
      const mine = busy = ++seq;
      try {
        const r = await host.get('/api/mail/rules');
        if (mine !== seq) return;
        card = r.card || null;
        draw();
        win?.pile.set(key(card) === win.key ? items(card) : []);
      } catch { /* serveur coupé : la prochaine ouverture relit */ } finally { if (busy === mine) busy = 0; }
    }
    box.addEventListener('click', (e) => {
      if (!e.target.closest('button') || !shown) return;
      e.target.closest('button').focus({ preventScroll: true }); // Safari ne le donne pas au toucher : refermer y revient
      const it = key(card) === key(shown) ? card : shown;
      let did = false;
      ready(host.body, host, null);
      host.open();
      win = { key: key(it), pile: put(host.body, host, it, {
        empty: () => (did ? DONE : no('Déjà répondu, ici ou sur un autre appareil.')), reload: read,
        onDone(_, said) {
          did = Boolean(said);
          if (!did) return; // « Annuler »
          seq++; card = null; // une lecture partie avant la réponse ne la ramène pas
          draw();
          if (said === 'Ignoré') { host.close(); host.toast(`${it.who} : je ne le proposerai plus`); }
        },
      }) };
    });
    return { load: read, open() { may = true; draw(); if (!busy) read(); }, list(rows) { if (!rows) may = true; draw(); if (rows) may = false; } };
  }

  root.CortexMailRules = { mount, load, ask, line, stateText, listHtml };
  if (typeof module === 'object' && module.exports) module.exports = root.CortexMailRules;
})(typeof window !== 'undefined' ? window : globalThis);
