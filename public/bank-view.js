// La banque dans « Comptes » (GET /api/bank, lib/routes/bank.js) : préparer, copier le certificat, relier, déverrouiller,
// lire maintenant, retirer. Le même écran dans Réglages du PC (public/app/bank.js) et la page ⋯ du téléphone
// (public/m/bank.js) ; styles dans public/css/bank.css. Aucune opération n'arrive ici, seulement leur nombre.
// Tout texte est échappé. Un mot de passe tapé ne reste pas : effacé dès que le geste a réussi, ou par clear().
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const day = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const when = (t) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const button = (act, text, kind = '') => `<button type="button" class="c-b${kind ? ' ' + kind : ''}" data-bank="${act}">${text}</button>`;
  const secret = (name, label) => `<label>${label}<input type="password" name="${name}" autocomplete="${name === 'password' ? 'current-password' : 'off'}" maxlength="1000"></label>`;
  const ERASE = 'Effacer la clé et tout ce que la banque a donné ?\nPour recommencer, il faudra créer une nouvelle application chez Enable Banking.';
  const UNLINK = 'Terminer l\'accord avec la banque ?\nLes opérations gardées sont effacées. La clé reste : tu pourras relier de nouveau.';

  // une vieille copie du disque et l'ancien mot de passe ouvrent toujours l'accord en cours : seul le terminer y change quelque chose
  const LEAK = '<p class="bank-small">Un ancien mot de passe a pu être vu ? « Retirer », puis relie : l\'accord d\'avant ne vaut plus rien.</p>';

  // lib/bank-box.js _check : dit avant de relier
  const SHARE = '<p class="bank-small" data-bank-share>Une fois reliée, Cortex envoie le texte, le montant et la date de tes opérations à ton appli Mes Dépenses, si elle est branchée, pour savoir lesquelles y sont déjà. Rien n\'y est ajouté sans que tu le demandes.</p>';

  // st : la réponse de /api/bank ; ui : { error, link: { url, expiresAt }, cert, askOld }
  function html(st, ui = {}) {
    if (!st || !st.installed) return '';
    const err = `<p class="bank-err" role="alert">${esc(ui.error || '')}</p>`;
    const head = '<h2>Banque</h2>';
    if (st.state === 'down') return `${head}<p class="bank-line bank-bad">Le service de la banque ne répond pas sur le serveur.</p>${err}${st.error?.code === 'gone' ? `<details class="bank-more"><summary>Tu l'as retiré du serveur ?</summary><p>Cortex peut l'oublier. Termine aussi l'accord sur <a href="https://enablebanking.com/data-sharing-consents/" target="_blank" rel="noopener noreferrer">enablebanking.com</a>.</p>${button('forget', 'Oublier la banque')}</details>` : ''}`;
    if (st.state === 'new') {
      return `${head}<p>Cortex peut lire les opérations de ton compte courant, par Enable Banking. Il lit seulement : aucun paiement n'est possible d'ici.</p>
        <p>Une clé est créée sur ton serveur, dans un programme à part, et fermée avec ton mot de passe Cortex.</p>
        <div class="bank-form">${secret('password', 'Mot de passe Cortex')}<div class="bank-acts">${button('prepare', 'Préparer', 'main')}</div></div>${err}`;
    }
    const erase = (text) => `<details class="bank-more"><summary>${text}</summary>`;
    if (st.state === 'locked') {
      return `${head}<p class="bank-line">Verrouillée : le serveur a redémarré. Tape ton mot de passe Cortex pour que la lecture reprenne.</p>
        ${unlockForm(st, ui, 'Déverrouiller')}${err}
        ${erase('Mot de passe oublié ?')}<p>Sans lui, personne ne peut ouvrir la banque. Tu peux tout effacer et recommencer. Termine aussi l'accord sur <a href="https://enablebanking.com/data-sharing-consents/" target="_blank" rel="noopener noreferrer">enablebanking.com</a>.</p>${button('erase-locked', 'Tout effacer', 'danger')}</details>`;
    }
    const changed = st.passwordChanged ? `<div class="bank-note"><p>Ton mot de passe Cortex a changé. La banque attend encore l'ancien.</p>${LEAK}${unlockForm(st, { ...ui, askOld: true }, 'Mettre à jour')}</div>` : '';
    const linked = ['ok', 'renew', 'expired'].includes(st.state);
    if (!linked) return `${head}<p class="bank-line">Pas encore reliée.</p>${changed}${steps(st, ui)}${err}${erase('Retirer la banque')}${button('erase', 'Tout effacer', 'danger')}</details>`;
    const over = st.state === 'expired';
    const end = !st.until ? '' : over ? `L'accord est fini depuis le ${day(st.until)}. Cortex ne lit plus.` : `Reliée jusqu'au ${day(st.until)}.`;
    return `${head}<p class="bank-line${over ? ' bank-bad' : ''}">${end}${st.state === 'renew' ? ' <b>Renouvelle l\'accord avant cette date.</b>' : ''}</p>
      <p class="bank-line">${st.lastRead ? `Dernière lecture : ${esc(when(st.lastRead))} · ${plural(Number(st.count) || 0, 'opération gardée', 'opérations gardées')}.` : 'Pas encore lue.'}${over ? '' : ' Cortex lit tout seul matin, midi et soir.'}</p>
      ${st.error ? `<p class="bank-line bank-bad">Dernier essai raté : ${esc(st.error.message)}</p>` : ''}
      ${changed}
      ${st.state === 'ok' ? '' : linkPart(st, ui, over ? 'Relier' : 'Renouveler')}
      ${over ? '' : `<div class="bank-acts">${button('read', 'Lire maintenant', st.state === 'ok' ? 'main' : '')}<span class="bank-small">${st.readsLeft > 0 ? `Encore ${plural(Number(st.readsLeft), 'lecture', 'lectures')} possible${st.readsLeft > 1 ? 's' : ''} sur 24 heures` : 'Maximum de la banque atteint sur 24 heures'}</span></div>`}
      ${err}
      <details class="bank-more"><summary>Réglages de l'application</summary>${st.state === 'ok' ? steps(st, ui, true) : copies(st, ui)}</details>
      ${erase('Retirer la banque')}<p>« Retirer » termine l'accord et efface les opérations. « Tout effacer » efface aussi la clé.</p>${LEAK}<div class="bank-acts">${button('unlink', 'Retirer')}${button('erase', 'Tout effacer', 'danger')}</div></details>`;
  }
  const unlockForm = (st, ui, text) => `<div class="bank-form">${secret('password', 'Mot de passe Cortex')}${ui.askOld || st.passwordChanged ? secret('old', 'Ancien mot de passe Cortex') : ''}<div class="bank-acts">${button('unlock', text, 'main')}</div></div>`;
  const copies = (st, ui) => `<div class="bank-copy"><span>Certificat${st.certificateUntil ? `, valable jusqu'au ${day(st.certificateUntil)}` : ''}</span>${button('copy-cert', 'Copier le certificat')}</div>
      ${ui.cert ? `<textarea readonly rows="4" aria-label="Certificat">${esc(ui.cert)}</textarea>` : ''}
      <div class="bank-copy"><span>Adresse de retour<code>${esc(st.redirect || '')}</code></span>${button('copy-back', 'Copier l\'adresse')}</div>`;
  const steps = (st, ui, again = false) => `<ol class="bank-steps">
      <li>Sur <a href="https://enablebanking.com/sign-in/" target="_blank" rel="noopener noreferrer">enablebanking.com</a>, menu « API applications », ajoute une application en <b>Production</b>. Donne-lui ce certificat et cette adresse de retour.${copies(st, ui)}</li>
      <li>Toujours là-bas, « Activate by linking accounts » : choisis La Banque Postale, et <b>seulement ton compte courant</b>.</li>
      <li>Copie ici l'identifiant de l'application, puis relie.
        ${linkPart(st, ui, again ? 'Relier de nouveau' : 'Relier', true)}</li></ol>`;
  // relier : le service demande l'adresse de la banque, l'utilisateur l'ouvre lui-même (un onglet ouvert tout seul après
  // une attente est bloqué par les téléphones)
  const linkPart = (st, ui, text, ask = !st.application) => (ui.link && ui.link.expiresAt > Date.now()
    ? `<div class="bank-note"><p>Donne ton accord chez ta banque, avant ${esc(new Date(ui.link.expiresAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }))}. Ne tape ton mot de passe de banque que sur une adresse en <b>labanquepostale.fr</b>.</p><a class="c-b main" data-bank-go href="${esc(ui.link.url)}" target="_blank" rel="noopener noreferrer">Ouvrir ma banque</a></div>`
    : `<div class="bank-form">${ask ? `<label>Identifiant de l'application<input name="application" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="60" placeholder="${st.application ? 'déjà enregistré' : 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'}"></label>${secret('password', `Mot de passe Cortex${st.application ? ', si l\'identifiant change' : ''}`)}` : ''}${SHARE}<div class="bank-acts">${button('link', text, st.state === 'ok' ? '' : 'main')}</div></div>`);

  /**
   * host : { get(chemin), post(chemin, corps), say(erreur) → texte, toast(texte, ms) }
   * → { refresh() → l'état, clear() } : clear oublie ce qui est tapé (écran quitté)
   */
  function mount(box, host) {
    const ui = { error: '', link: null, cert: '', askOld: false };
    let st = null;
    let shown = null;
    let seq = 0;
    box.classList.add('bank');

    function draw() {
      const next = html(st, ui);
      box.hidden = !next;
      if (next === shown) return;
      // redessiné : ce qui est tapé, ce qui est ouvert et le focus restent
      const typed = new Map([...box.querySelectorAll('input')].map((i) => [i.name, i.value]));
      const open = new Set([...box.querySelectorAll('details[open] > summary')].map((s) => s.textContent));
      const on = box.contains(document.activeElement) ? document.activeElement : null;
      const back = on && (on.name ? `[name="${on.name}"]` : on.dataset.bank ? `[data-bank="${on.dataset.bank}"]` : null);
      box.innerHTML = shown = next;
      for (const i of box.querySelectorAll('input')) if (typed.get(i.name)) i.value = typed.get(i.name);
      for (const s of box.querySelectorAll('details > summary')) if (open.has(s.textContent)) s.parentNode.open = true;
      if (back) box.querySelector(back)?.focus({ preventScroll: true });
    }
    async function refresh() {
      const n = ++seq;
      let r;
      try { r = await host.get('/api/bank'); } catch (e) { if (!st) return null; r = st; ui.error = host.say(e); }
      if (n !== seq) return st;
      if (st && r.state !== st.state) { ui.error = ''; ui.link = null; if (r.state === 'new') ui.cert = ''; }
      st = r;
      draw();
      return st;
    }
    const value = (name) => box.querySelector(`[name="${name}"]`)?.value || '';
    const forget = () => { for (const i of box.querySelectorAll('input[type=password]')) i.value = ''; };
    async function copy(text, said) {
      try { await navigator.clipboard.writeText(text); host.toast(said, 2500); } catch { host.toast('Copie refusée par le navigateur : sélectionne le texte.', 4000); }
    }

    const DO = {
      prepare: async () => { ui.cert = (await host.post('/api/bank/prepare', { password: value('password') })).certificate; forget(); },
      unlock: async () => {
        const old = value('old');
        try { await host.post('/api/bank/unlock', { password: value('password'), ...(old ? { old } : {}) }); } catch (e) { if (e.data?.code === 'old') ui.askOld = true; throw e; }
        ui.askOld = false;
        forget();
        host.toast('La banque est ouverte', 2500);
      },
      link: async () => { const application = value('application').trim(); ui.link = await host.post('/api/bank/link', application ? { application, password: value('password') } : {}); forget(); },
      read: async () => { const r = await host.post('/api/bank/read', {}); host.toast(`Lue : ${plural(r.count, 'opération gardée', 'opérations gardées')}`, 3000); },
      'copy-cert': async () => { ui.cert = ui.cert || (await host.post('/api/bank/prepare', {})).certificate; await copy(ui.cert, 'Certificat copié'); },
      'copy-back': () => copy(st.redirect || '', 'Adresse copiée'),
      unlink: () => remove(UNLINK, { all: false }),
      erase: () => remove(ERASE, { all: true }),
      forget: () => host.post('/api/bank/remove', { all: true, force: true }),
      'erase-locked': () => remove(ERASE, { all: true, force: true }),
    };
    async function remove(question, body) {
      if (!window.confirm(question)) return;
      try { await host.post('/api/bank/remove', body); } catch (e) {
        // Enable Banking ne répond pas : effacer quand même, si l'utilisateur le veut
        if (body.force || !window.confirm(`${host.say(e)}\n\nL'accord n'a pas pu être terminé chez Enable Banking. Effacer quand même ici ? Tu pourras le terminer sur enablebanking.com.`)) throw e;
        await host.post('/api/bank/remove', { ...body, force: true });
      }
      ui.cert = '';
      ui.link = null;
    }
    async function act(b) {
      if (b.disabled) return;
      ui.error = '';
      b.disabled = true;
      b.setAttribute('aria-busy', 'true');
      try { await DO[b.dataset.bank](); } catch (e) { ui.error = host.say(e); }
      b.disabled = false;
      b.removeAttribute('aria-busy');
      const error = ui.error;
      await refresh();
      if (error && ui.error !== error) { ui.error = error; draw(); }
    }
    box.addEventListener('click', (e) => { const b = e.target.closest('[data-bank]'); if (b) act(b); });
    // Entrée dans un champ : le bouton de ce champ
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
      e.preventDefault();
      act(e.target.closest('.bank-form').querySelector('[data-bank]'));
    });
    return { refresh, clear() { forget(); ui.error = ''; ui.askOld = false; } };
  }

  const api = { html, mount };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexBank = api;
})(typeof self !== 'undefined' ? self : this);
