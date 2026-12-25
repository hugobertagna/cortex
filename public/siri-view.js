// « Dis Siri, Cortex » dans Réglages (lib/siri.js, routes /api/siri*) : une clé par iPhone, montrée une seule fois, le
// raccourci à monter pas à pas, et ce que chaque iPhone a le droit de faire. Le même écran sur le PC (public/app/siri.js)
// et le téléphone (public/m/siri.js) ; styles dans public/css/siri.css. Tout texte est échappé.
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nb = (s) => s.replace(/« /g, '«\u00a0').replace(/ (»|:)/g, '\u00a0$1'); // jamais un « : » seul en début de ligne
  const day = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  const when = (t) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const b = (act, text, kind = '', more = '') => `<button type="button" class="c-b${kind ? ' ' + kind : ''}" data-siri="${act}"${more}>${text}</button>`;
  const w = (t) => `<code>${esc(t)}</code>`; // un mot à écrire exactement
  const REMOVE = 'Retirer cet iPhone ?\nSon raccourci ne marchera plus tout de suite. Pour recommencer, il faudra une nouvelle clé.';

  // les douze actions, dans l'ordre (docs/siri/RACCOURCI.md dit pourquoi celles-là)
  const STEPS = (copy) => [
    `<b>Texte</b>. Écris ${w('début')}.`,
    `<b>Définir la variable</b>. Nomme-la ${w('Suite')}.`,
    '<b>Répéter</b>. Mets 30 fois. Les actions 4 à 12 vont à l\'intérieur.',
    `<b>Si</b>. ${w('Suite')} <b>n'est pas</b> ${w('encore attends')}. Supprime la ligne « Sinon ».`,
    '<b>Dicter du texte</b>, dans ce « Si ». Langue : français. Arrêter l\'écoute : après une pause.',
    `<b>Obtenir le contenu de l'URL</b>, après « Fin de si ».
      <span class="siri-copy">${copy('address', 'Adresse')}</span>
      Touche la petite flèche. Méthode : <b>POST</b>.<br>En-têtes, ajoute ${w('Authorization')} avec cette valeur :
      <span class="siri-copy">${copy('key', 'Clé')}</span>
      Corps de la requête : <b>JSON</b>. Ajoute deux champs « Texte » : ${w('text')} avec la variable « Texte dicté », et ${w('next')} avec la variable ${w('Suite')}.<br><b>Pas « Texte »</b> pour ${w('next')} : Cortex croirait à chaque fois que tu viens de commencer, et tu ne pourrais rien valider.`,
    `<b>Obtenir la valeur du dictionnaire</b>. Clé : ${w('say')}, dans « Contenu de l'URL ».`,
    '<b>Énoncer le texte</b>. Touche la petite flèche : « Attendre la fin » allumé, langue français, et la voix de Siri si elle est proposée.',
    `<b>Obtenir la valeur du dictionnaire</b>. Clé : ${w('more')}, dans « Contenu de l'URL » (celui de l'action 6).`,
    `<b>Définir la variable</b> ${w('Suite')}.`,
    `<b>Si</b>. ${w('Suite')} <b>est</b> ${w('fin')}. Supprime la ligne « Sinon ».`,
    '<b>Arrêter ce raccourci</b>, dans ce « Si ».',
  ];
  const get = (k) => `<b>Obtenir la valeur du dictionnaire</b>, clé ${w(k)}`;
  const contact = `${get('to')}, puis <b>Rechercher des contacts</b> dont le nom contient cette valeur, un seul`;
  const DO = { // chaque bloc : ce qu'on ajoute dans un « Si » qui suit l'action 8
    trajet: `${get('to')}, puis <b>Afficher l'itinéraire</b> vers cette valeur. Verrouillé, l'iPhone demandera à être déverrouillé.`,
    minuteur: `${get('minutes')}, puis <b>Démarrer le minuteur</b> avec cette valeur, en minutes.`,
    appel: `${contact}, puis <b>Afficher l'alerte</b> « Appeler ? » avec « Bouton Annuler » allumé, puis <b>Appeler</b> ce contact. Garde bien l'alerte : c'est elle qui te demande.`,
    message: `${contact}. ${get('body')}, puis <b>Envoyer le message</b> avec cette valeur à ce contact. Laisse « Afficher à l'exécution » allumé : c'est toi qui envoies.`,
  };

  /** st : { devices, apps } de /api/siri ; ui : { key, name, address, tailnet, error } */
  function html(st, ui) {
    const list = st.devices.map((d) => `<li class="siri-dev" data-id="${esc(d.id)}">
        <div class="siri-top"><span><b>${esc(d.name)}</b><small>${d.last ? `A parlé ${esc(when(d.last))}` : `Clé faite le ${esc(day(d.first))}, pas encore utilisée`}</small></span>${b('remove', 'Retirer', 'danger', ` aria-label="Retirer ${esc(d.name)}"`)}</div>
        <label class="siri-row"><span>Peut toucher à mon argent<small>Quelqu'un qui tient ton iPhone, même verrouillé, pourrait l'entendre ou ajouter une dépense.</small></span><input type="checkbox" class="c-sw" role="switch" data-siri-money${d.money ? ' checked' : ''}></label>
        <details><summary>Ce que son raccourci sait faire d'autre</summary><p>Coche seulement ce que tu as ajouté au raccourci. Cortex ne le demande que pour ce que tu dis toi-même.</p>
        ${Object.entries(st.apps).map(([k, name]) => `<label class="siri-row"><span>${esc(name)}</span><input type="checkbox" data-siri-app="${esc(k)}"${d.apps.includes(k) ? ' checked' : ''}></label>`).join('')}</details></li>`).join('');
    const copy = (what, name) => (what === 'key' && !ui.key ? '<i>la clé n\'est plus affichée : fais-en une nouvelle</i>'
      : `<code data-siri-text="${what}">${esc(what === 'key' ? `Bearer ${ui.key}` : ui.address)}</code>${b(`copy-${what}`, `Copier ${what === 'key' ? 'la clé' : 'l\'adresse'}`, '', ` aria-label="Copier : ${name}"`)}`);
    const make = ui.tailnet ? `<p class="siri-note" data-locked><b>iPhone verrouillé, quelqu'un d'autre peut demander tes mails et tes notes à Siri, et faire écrire à ta place.</b> Pour l'empêcher : Réglages de l'iPhone, Siri, coupe « Autoriser Siri à l'état verrouillé ».</p>
      <div class="siri-form"><label>Nom de cet iPhone<input name="siriName" maxlength="40" autocomplete="off" placeholder="Mon iPhone" value="${esc(ui.name || '')}"></label>${b('create', st.devices.length ? 'Ajouter un iPhone' : 'Faire une clé', ui.key ? '' : 'main')}</div>`
      : '<p class="siri-note">Ouvre cette page depuis ton iPhone, à l\'adresse de ton Cortex en <b>.ts.net</b> : Siri ne passe que par elle.</p>';
    return nb(`<h2>Dis Siri, Cortex</h2>
      <p>Tu parles à Siri, Cortex répond par la voix de ton iPhone, puis t'écoute encore. Dis « merci », ou tais-toi, pour finir.</p>
      <p class="siri-err" role="alert">${esc(ui.error || '')}</p>
      ${ui.key ? `<div class="siri-note" role="status"><p><b>Voici la clé. Elle ne sera plus jamais montrée.</b> Copie-la à l'étape 6. Qui l'a peut parler à ton Cortex : ne l'envoie à personne, ne partage pas le raccourci.</p></div>` : ''}
      ${list ? `<ul class="siri-list">${list}</ul>` : ''}
      ${make}
      ${ui.tailnet ? `<details data-steps${ui.key ? ' open' : ''}><summary>Monter le raccourci : 12 actions, une seule fois</summary>
        <p>Apple ne laisse pas Cortex te donner un raccourci tout fait. Ouvre l'app Raccourcis, touche +, nomme-le <b>Cortex</b>, puis ajoute ces actions. Leur nom peut changer un peu selon ton iPhone.</p>
        <ol class="siri-steps">${STEPS(copy).map((s) => `<li>${s}</li>`).join('')}</ol>
        <p><b>Tu n'entends rien en mode silencieux ?</b> Réglages de l'iPhone, Siri, « Réponses de Siri » : choisis « Privilégier les réponses énoncées ».</p>
        <p>Lance-le une fois à la main et choisis « Toujours autoriser ». Puis dis : « Dis Siri, Cortex ».</p></details>
      <details><summary>Lui faire ouvrir un trajet, un minuteur, un appel, un message</summary>
        <p>Facultatif. Après l'action 8, ajoute ${get('action')}, puis un « Si » par ligne voulue. Coche ensuite la même ligne sur ton iPhone, plus haut.</p>
        <ul class="siri-steps">${Object.entries(DO).map(([k, t]) => `<li><b>Si</b> cette valeur <b>est</b> ${w(k)} : ${t}</li>`).join('')}</ul></details>
      <details><summary>À savoir</summary><ul class="siri-steps">
        <li>Le premier mot se perd parfois. « Un rendez-vous chez le dentiste mardi à 10 h » suffit : Cortex l'ajoute, et « annule » l'enlève.</li>
        <li>Tailscale doit être allumé sur l'iPhone.</li>
        <li>iPhone perdu : retire-le ici, sa clé ne vaut plus rien.</li>
        <li>« Je cherche » veut dire que la réponse arrive : attends, il la dira.</li></ul></details>` : ''}`);
  }

  /** host : { get, post, say(erreur) → texte, toast } → { refresh(), clear() } : clear oublie la clé montrée */
  function mount(box, host, { origin = root.location?.origin || '' } = {}) {
    const url = new URL('/api/siri/ask', origin || 'http://localhost');
    let left = 0; // the screen was left: a key that arrives after is not shown
    const ui = { key: '', keyOf: '', name: '', error: '', address: url.href, tailnet: /\.ts\.net$/.test(url.hostname) };
    let st = null;
    let shown = '';
    let who = null;
    box.classList.add('siri');
    function draw() {
      const next = html(st, ui);
      if (next === shown) return;
      const name = box.querySelector('[name=siriName]')?.value;
      const open = new Map([...box.querySelectorAll('details')].map((d) => [(d.closest('[data-id]')?.dataset.id || '') + d.firstElementChild.textContent, d.open]));
      box.innerHTML = shown = next;
      if (name && name !== ui.name) box.querySelector('[name=siriName]').value = name;
      for (const d of box.querySelectorAll('details')) if (open.get((d.closest('[data-id]')?.dataset.id || '') + d.firstElementChild.textContent)) d.open = true;
    }
    async function refresh() {
      // plusieurs personnes sur ce serveur : l'adresse dit laquelle, le raccourci n'a pas leur choix (lib/hub.js)
      if (who === null) { who = (await host.get('/hub/me').catch(() => null))?.user || ''; if (who) { url.searchParams.set('u', who); ui.address = url.href; } }
      st = await host.get('/api/siri');
      draw();
      return st;
    }
    const send = async (path, body) => { const r = await host.post(path, body); st = { ...st, devices: r.devices }; return r; };
    async function copy(what) {
      try { await navigator.clipboard.writeText(what === 'key' ? `Bearer ${ui.key}` : ui.address); host.toast(what === 'key' ? 'Clé copiée' : 'Adresse copiée', 2500); } catch {
        const t = box.querySelector(`[data-siri-text="${what}"]`);
        if (t) root.getSelection().selectAllChildren(t);
        host.toast('Copie refusée : le texte est sélectionné.', 4000);
      }
    }
    async function run(work) {
      ui.error = '';
      try { await work(); } catch (e) { ui.error = host.say(e); shown = ''; } // redessiné : un interrupteur refusé revient
      draw();
    }
    const idOf = (el) => el.closest('[data-id]').dataset.id;
    box.addEventListener('click', (e) => {
      const el = e.target.closest('[data-siri]');
      if (!el || el.disabled) return;
      const act = el.dataset.siri;
      if (act === 'copy-key') { copy('key'); return; }
      if (act === 'copy-address') { copy('address'); return; }
      if (act === 'create') { el.disabled = true; const n = left; run(async () => { const r = await send('/api/siri/create', { name: box.querySelector('[name=siriName]').value }); if (n === left) { ui.key = r.key; ui.keyOf = r.id; } box.querySelector('[name=siriName]').value = ''; }).finally(() => { el.disabled = false; }); return; }
      if (act === 'remove' && root.confirm(REMOVE)) { const id = idOf(el); run(async () => { await send('/api/siri/remove', { id }); if (id === ui.keyOf) ui.key = ''; }); }
    });
    box.addEventListener('change', (e) => {
      if (e.target.matches('[data-siri-money]')) run(() => send('/api/siri/set', { id: idOf(e.target), money: e.target.checked }));
      if (e.target.matches('[data-siri-app]')) run(() => send('/api/siri/set', { id: idOf(e.target), apps: [...e.target.closest('details').querySelectorAll('[data-siri-app]')].filter((x) => x.checked).map((x) => x.dataset.siriApp) }));
    });
    return { refresh, clear() { left++; ui.key = ''; ui.error = ''; if (st) draw(); } };
  }

  root.CortexSiri = { mount, html };
  if (typeof module !== 'undefined') module.exports = root.CortexSiri;
})(typeof window !== 'undefined' ? window : globalThis);
