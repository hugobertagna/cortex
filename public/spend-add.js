// « Ajouter une dépense » : tapée à la main, sans mail, envoyée à Mes Dépenses au clic (POST /api/spending/add,
// lib/spending.js). La même fenêtre sur l'accueil du PC (public/app/spending.js) et le téléphone (public/m/spend.js) ; styles
// dans public/spend-add.css, champs et lignes « Déjà dans Mes Dépenses ? » de public/spending-view.js.
// - La phrase remplit les champs que l'utilisateur n'a pas touchés (public/spend-parse.js) ; Entrée n'envoie jamais.
// - Chaque saisie a un id, gardé tant qu'elle n'est pas partie (fenêtre fermée, erreur, réponse perdue) : le serveur
//   s'en sert pour ne jamais l'ajouter deux fois.
// - Ajoutée : s'il a un Tricount où écrire (`tricount` de GET /api/spending/form), « Ajouter au Tricount » est proposé ici
//   (public/tricount-add.js, avec son propre clic) ; sinon la fenêtre se ferme, comme avant.
// - La photo du ticket part après la dépense : refusée, la dépense est ajoutée, l'écran le dit et propose de réessayer.
(function (root) {
  'use strict';
  const View = root.CortexSpending;
  const Parse = root.CortexSpendParse;
  const MAX_PHOTO = 15 * 1024 * 1024; // lib/capture-photo.js
  const { esc } = View;
  const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const dataUrl = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
  const options = (list, none) => `<option value="">${esc(none)}</option>` + list.map((o) => `<option value="${esc(o.value)}">${esc((o.icon ? o.icon + ' ' : '') + o.label)}</option>`).join('');

  const html = (phone) => `<form class="spa-form" autocomplete="off" novalidate>
    <label class="spa-phrase">En une phrase<input name="phrase" maxlength="200" enterkeyhint="next" placeholder="café 2,50 hier"></label>
    <div class="spa-load" role="status" hidden></div>
    <div class="sp-grid">
      <label>Montant (€)<input name="amount" inputmode="decimal" maxlength="12" placeholder="0,00"></label>
      <label><span>Date <span class="spa-day"></span></span><input name="date" type="date"></label>
      <label class="sp-wide">Nom de la dépense<input name="desc" maxlength="60"></label>
      <label class="sp-wide">Catégorie<select name="category"><option value="">Choisir…</option></select></label>
      <div class="sp-bud sp-wide" aria-live="polite"></div>
      <label class="sp-wide sp-check"><input type="checkbox" name="shared"> Dépense partagée</label>
      <div class="sp-share sp-wide" hidden>
        <span class="sp-when">Montant : le total débité de ton compte (ta banque le retrouvera) ; ta part se met ici.</span>
        <label>Ma part (€)<input name="myShare" inputmode="decimal" maxlength="12"></label>
        <label>Avec qui<input name="sharedWith" maxlength="60"></label>
      </div>
    </div>
    <details class="spa-more"><summary>Événement, note</summary><div class="sp-grid">
      <label class="sp-wide">Événement<select name="eventId"><option value="">Aucun</option></select></label>
      <label class="sp-wide">Note<textarea name="note" rows="2" maxlength="${View.NOTE_ROOM - 1}"></textarea></label>
    </div></details>
    <div class="spa-photo">
      ${phone ? '<button type="button" class="spa-btn" data-spa="camera">Photo du ticket</button>' : ''}<button type="button" class="spa-btn" data-spa="gallery">${phone ? 'Choisir une image' : 'Joindre une photo du ticket'}</button>
      <span class="spa-pic" hidden><img alt=""><span class="spa-name"></span><button type="button" class="spa-btn" data-spa="nophoto">Retirer</button></span>
      ${phone ? '<input type="file" data-spa-file="camera" accept="image/*" capture="environment" hidden>' : ''}<input type="file" data-spa-file="gallery" accept="image/*" hidden>
    </div>
    <p class="spa-msg" role="alert" hidden></p>
    <div class="spa-acts"><button type="button" class="spa-btn" data-spa="clear">Tout effacer</button><button type="submit" class="spa-btn spa-go">Ajouter à Mes Dépenses</button></div>
  </form>
  <div class="spa-after" hidden>
    <p><b>La dépense est dans Mes Dépenses.</b> <span class="spa-why" role="alert"></span></p>
    <div class="spa-acts"><button type="button" class="spa-btn" data-spa="done">Terminer sans photo</button><button type="button" class="spa-btn" data-spa="gallery">Choisir une autre image</button><button type="button" class="spa-btn spa-go" data-spa="again">Réessayer</button></div>
  </div>
  <div class="spa-next" hidden>
    <p role="status"></p>
    <div class="spa-acts"><button type="button" class="spa-btn" data-spa="end">Terminé</button><button type="button" class="spa-btn spa-go">Ajouter au Tricount</button></div>
  </div>`;

  /**
   * box : l'élément à remplir ; host : { phone, get(chemin), post(chemin, corps), say(erreur) → texte, toast(texte, ms),
   * shrink(fichier) (facultatif : réduit la photo avant l'envoi), show(), close(), changed() }
   * → { open } : à appeler quand la fenêtre se montre ; save() → la saisie et son id (sans la photo), rien si elle est vide ;
   * restore(v) la remet : le téléphone, quand la session se termine (public/m/kept.js)
   */
  function mount(box, host) {
    box.classList.add('spa');
    box.innerHTML = html(host.phone);
    const form = box.querySelector('form');
    const el = form.elements;
    const $ = (sel) => box.querySelector(sel);
    const go = $('[type=submit]');
    let data = {}; // GET /api/spending/form
    let id = newId();
    let photo = null; // { blob, name, url }
    let touched = new Set(); // les champs remplis par l'utilisateur : la phrase ne les change plus
    let busy = false;
    let sent = false; // la dépense est partie, il reste sa photo
    let made = null; // sa dépense dans Mes Dépenses : ce que « Ajouter au Tricount » ouvre

    const today = () => Parse.ymd(new Date());
    const say = (text) => { const p = $('.spa-msg'); p.textContent = text || ''; p.hidden = !text; };
    function budget() {
      const mine = el.shared.checked ? Parse.readAmount(el.myShare.value) : null;
      $('.sp-bud').innerHTML = View.budgetLine(data, { category: el.category.value, date: el.date.value, amount: Parse.readAmount(el.amount.value), mine });
      const d = el.date.value ? new Date(el.date.value + 'T12:00:00') : null;
      $('.spa-day').textContent = !d || Number.isNaN(d.getTime()) ? '' : el.date.value === today() ? '(aujourd\'hui)' : `(${d.toLocaleDateString('fr-FR', { weekday: 'long' })})`;
    }
    function fromPhrase() {
      const p = Parse.parseExpense(el.phrase.value, new Date(), { categories: cats() });
      const put = (name, v) => { if (!touched.has(name)) el[name].value = v ?? ''; };
      put('amount', p.amount == null ? '' : p.amount.toFixed(2).replace('.', ','));
      put('desc', p.desc);
      put('date', p.date);
      put('category', p.category);
      budget();
    }
    const cats = () => (data.categories || []).filter((c) => Parse.fold(c.name) !== 'revenus'); // une dépense, pas une rentrée
    // une dépense montrée « Déjà dans Mes Dépenses ? » ne vaut que pour ce qui était tapé
    function forget() {
      $('.sp-like')?.remove();
      go.textContent = 'Ajouter à Mes Dépenses';
    }
    function setPhoto(blob, name) {
      if (photo) URL.revokeObjectURL(photo.url);
      photo = blob ? { blob, name, url: URL.createObjectURL(blob) } : null;
      const img = $('.spa-pic img');
      img.hidden = false;
      if (photo) img.src = photo.url; else img.removeAttribute('src');
      $('.spa-name').textContent = photo ? name : '';
      $('.spa-pic').hidden = !photo;
      $('.spa-after [data-spa=again]').hidden = !photo;
    }
    function reset() {
      id = newId();
      sent = false;
      made = null;
      $('.spa-next').hidden = true;
      touched = new Set();
      form.reset();
      setPhoto(null);
      forget();
      say('');
      $('.sp-share').hidden = true;
      $('.spa-more').open = false;
      form.hidden = false;
      $('.spa-after').hidden = true;
      fromPhrase();
    }
    async function load(fresh = false) {
      const line = $('.spa-load');
      if (!data.categories) { line.hidden = false; line.textContent = 'Lecture de Mes Dépenses…'; }
      let r;
      try { r = await host.get('/api/spending/form' + (fresh ? '?fresh=1' : '')); } catch (e) { r = { error: host.say(e) }; }
      const error = r.error || (r.account && !r.account.connected ? 'Mes Dépenses n\'est plus branché : remets sa clé dans Réglages, « Mes Dépenses ».' : '');
      line.hidden = !error;
      if (error) { line.innerHTML = `${esc(error)} <button type="button" class="spa-btn" data-spa="reload">Réessayer</button>`; return; }
      data = r;
      const kept = [el.category.value, el.eventId.value];
      el.category.innerHTML = options(cats().map((c) => ({ value: c.name, icon: c.icon, label: c.name })), 'Choisir…');
      el.eventId.innerHTML = options((data.events || []).map((e) => ({ value: e.id, icon: e.icon, label: e.name })), 'Aucun');
      [el.category.value, el.eventId.value] = kept;
      if (el.category.value !== kept[0]) el.category.value = ''; // une catégorie supprimée depuis
      if (el.eventId.value !== kept[1]) el.eventId.value = '';
      if (el.phrase.value) fromPhrase(); else budget();
    }

    // ---------- l'envoi ----------
    function missing() {
      const list = [];
      if (!(Parse.readAmount(el.amount.value) > 0)) list.push(['amount', 'le montant']);
      if (!el.date.value) list.push(['date', 'la date']);
      if (!el.desc.value.trim()) list.push(['desc', 'le nom']);
      if (!el.category.value) list.push(['category', 'la catégorie']);
      if (el.shared.checked && Parse.readAmount(el.myShare.value) == null) list.push(['myShare', 'ta part']);
      return list;
    }
    function finish(text, ms) {
      const from = data.tricount && made;
      reset();
      if (!from) { host.toast(text, ms); host.close(); return; }
      $('.spa-next p').textContent = `${text}.`;
      $('.spa-next .spa-go').dataset.triAdd = `spend:${from}`;
      form.hidden = true;
      $('.spa-next').hidden = false;
      host.show();
      $('.spa-next [data-spa=end]').focus();
    }
    async function sendPhoto() {
      const failed = (why) => {
        sent = true;
        $('.spa-why').textContent = `La photo n'est pas jointe : ${why}`;
        form.hidden = true;
        $('.spa-after').hidden = false;
        host.show();
        $('.spa-after [data-spa=again]').focus();
      };
      try {
        await host.post('/api/spending/photo', { id, data: await dataUrl(photo.blob) });
      } catch (e) { failed(host.say(e)); return false; }
      return true;
    }
    async function send() {
      if (busy) return;
      const lack = missing();
      if (lack.length) { say(`Il manque ${lack.map((x) => x[1]).join(', ')}.`); el[lack[0][0]].focus(); return; }
      busy = true;
      go.disabled = true;
      say('');
      const f = View.fields(form);
      let text;
      try {
        const r = await host.post('/api/spending/add', { ...f, id });
        const e = r.expense || {};
        text = !r.already ? `« ${f.desc} » ajoutée à Mes Dépenses`
          : r.differs ? `Elle était déjà partie : « ${e.desc} », ${View.euro(e.amount)}. Corrige-la dans Mes Dépenses.`
            : `« ${f.desc} » était déjà dans Mes Dépenses : rien n'est parti deux fois.`;
        if (!r.already) made = e.id || null;
        host.changed();
        if (photo) {
          sent = true;
          go.textContent = 'Envoi de la photo…';
          if (!await sendPhoto()) return;
          text += ', avec sa photo';
        }
        finish(text, r.already ? 6000 : 3000);
      } catch (err) {
        forget();
        say(host.say(err));
        if (err.data?.maybe?.length) View.showMaybe(form, err.data.maybe); // ce qui est tapé reste
      } finally {
        busy = false;
        go.disabled = false;
        if (go.textContent.startsWith('Envoi')) forget();
      }
    }
    async function retryPhoto() {
      if (busy || !photo) return;
      busy = true;
      $('.spa-why').textContent = 'Envoi de la photo…';
      try { if (await sendPhoto()) finish('Photo jointe à la dépense', 3000); } finally { busy = false; }
    }
    async function pick(file) {
      if (!file) return;
      const refuse = (why) => { if (sent) $('.spa-why').textContent = why; else say(`${why} Ta saisie est gardée.`); };
      if (file.type && !file.type.startsWith('image/')) { refuse('Ce fichier n\'est pas une image.'); return; }
      const mine = id;
      const blob = host.shrink ? await host.shrink(file).catch(() => file) : file;
      if (mine !== id) return;
      if (blob.size > MAX_PHOTO) { refuse(`Photo trop lourde : ${MAX_PHOTO / 1048576} Mo au plus.`); return; }
      say('');
      setPhoto(blob, file.name || 'photo');
      if (sent) retryPhoto();
    }

    // ---------- les gestes ----------
    form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
    form.addEventListener('keydown', (e) => { // rien ne part par Entrée : elle mène à ce qui manque, puis au bouton
      if (e.key !== 'Enter' || e.isComposing || !e.target.matches('input:not([type=checkbox]), select')) return;
      e.preventDefault();
      const next = missing().find(([n]) => el[n] !== e.target);
      (next ? el[next[0]] : go).focus();
    });
    form.addEventListener('input', (e) => {
      const n = e.target.name;
      if (!n) return;
      if (['phrase', 'amount', 'date', 'desc', 'myShare', 'shared'].includes(n)) forget();
      say('');
      if (n === 'phrase') { fromPhrase(); return; }
      if (e.target.value) touched.add(n); else touched.delete(n);
      if (n === 'shared') $('.sp-share').hidden = !el.shared.checked;
      budget();
    });
    $('.spa-pic img').addEventListener('error', (e) => { e.target.hidden = true; }); // un format que ce navigateur ne montre pas
    for (const f of box.querySelectorAll('[data-spa-file]')) f.addEventListener('change', () => { const file = f.files[0]; f.value = ''; pick(file); });
    box.addEventListener('click', (e) => {
      if (e.target.closest('[data-tri-add]')) { reset(); host.close(); return; } // public/tricount-add.js ouvre la sienne
      if (e.target.closest('[data-sp-same]')) { if (!busy) finish('Rien n\'est ajouté : elle est déjà dans Mes Dépenses', 3000); return; }
      const act = e.target.closest('[data-spa]')?.dataset.spa;
      if (!act) return;
      if (act === 'reload') load(true);
      else if (busy) return;
      else if (act === 'camera' || act === 'gallery') $(`[data-spa-file="${act}"]`).click();
      else if (act === 'nophoto') setPhoto(null);
      else if (act === 'clear') { reset(); el.phrase.focus(); } else if (act === 'again') retryPhoto();
      else if (act === 'done') finish('La dépense est dans Mes Dépenses, sans photo', 3000);
      else if (act === 'end') { reset(); host.close(); }
    });

    reset();
    return {
      open() {
        if (!$('.spa-next').hidden) reset(); // une autre dépense
        if (!sent && !busy && !touched.has('date')) fromPhrase(); // rouverte un autre jour
        load();
        if (!sent) el.phrase.focus();
      },
      save() {
        if (sent) return { id, sent };
        if (!el.phrase.value && !touched.size && !photo) return null;
        return { id, touched: [...touched], photo: Boolean(photo), v: Object.fromEntries([...el].filter((x) => x.name).map((x) => [x.name, x.type === 'checkbox' ? x.checked : x.value])) };
      },
      restore(o) {
        reset();
        id = o.id;
        if (o.sent) { // la dépense est partie, pas sa photo
          sent = true;
          $('.spa-why').textContent = 'Il manque la photo du ticket : reprends-la.';
          form.hidden = true;
          $('.spa-after').hidden = false;
          return;
        }
        touched = new Set(o.touched);
        for (const [n, v] of Object.entries(o.v)) {
          if (el[n].type === 'checkbox') { el[n].checked = v; continue; }
          el[n].value = v;
          if (v && el[n].value !== v) { el[n].add(new Option(v, v)); el[n].value = v; } // les listes ne sont pas encore lues (load)
        }
        $('.sp-share').hidden = !el.shared.checked;
        $('.spa-more').open = Boolean(o.v.eventId || o.v.note);
        budget();
      },
    };
  }
  root.CortexSpendAdd = { mount };
})(window);
