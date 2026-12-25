// « Envoyer plusieurs » (Dépenses du PC, « À valider » du téléphone) : une ligne par dépense, une case, un seul bouton qui
// dit exactement ce qui part. L'envoi est fait par le serveur (lib/spend-batch.js), qui partage `cents` et `twins`.
// - Cochées d'avance : seulement les sûres (montant lu avec son libellé, catégorie reconnue, aucune autre au même prix), à
//   l'ouverture ; ce qui arrive ou change ensuite n'est jamais coché tout seul. Les autres sont à part, avec la raison.
// - Banque : montant et date viennent d'elle, montrés sans se corriger ; une rentrée d'argent garde sa carte.
// - Tricount : l'utilisateur tape toujours sa part, jamais remplie ici. Une dépense qui ressemble à une autre de Mes
//   Dépenses n'est pas dans la liste : elle garde sa carte et sa question.
// Tout ce qui vient d'un mail, de Tricount ou de la banque est échappé. Styles : public/css/spending.css.
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const { icon } = node ? require('./icons') : root.CortexIcons;
  const { fold } = node ? require('./spend-parse.js') : root.CortexSpendParse;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
  const TWIN_DAYS = 10; // la fenêtre de l'import bancaire de l'appli
  const TWIN_SHOP_DAYS = 21; // chez le même marchand, comme lib/spending.js

  // ---------- ce que dit la liste, sans la page ----------
  // un montant en centimes entiers, ou null : jamais arrondi ni deviné
  function cents(v) {
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
    const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(String(v ?? '').replace(/[\s\u00a0\u202f€]/g, ''));
    return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : null;
  }
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
  const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
  // [{ key, name, amount, date }] → Map(clé → les clés au même prix, à quelques jours)
  function twins(list) {
    const out = new Map();
    const all = list.map((x) => ({ ...x, c: cents(x.amount), shop: fold(x.name || '').trim() })).filter((x) => x.c);
    for (const a of all) {
      const near = all.filter((b) => b !== a && b.c === a.c && days(a.date, b.date) <= (a.shop === b.shop ? TWIN_SHOP_DAYS : TWIN_DAYS));
      if (near.length) out.set(a.key, near.map((b) => b.key));
    }
    return out;
  }
  // items : CortexSpending.items → celles qui peuvent partir d'ici ; les autres gardent leur carte
  const offered = (items) => items.filter((i) => i.group === 'ready' && !i.card.taken && !i.card.noForm);
  const keptAside = (items) => items.filter((i) => i.card).length - offered(items).length;

  const text = (v) => (v == null || v === '' ? '' : Number(v).toFixed(2).replace('.', ','));
  function valuesOf(card, edit = {}) {
    const tri = card.from === 'tricount';
    return {
      desc: card.desc, amount: card.owed ? '' : text(card.amount), date: card.date, category: card.category || '',
      shared: Boolean(card.shared) && !card.owed, myShare: tri ? '' : text(card.myShare), photo: Boolean(card.image), ...edit,
    };
  }
  // une dépense et ce qui y est corrigé → ce qui lui manque pour partir, pourquoi la regarder d'abord, sûre ou non
  function row(item, edit = {}) {
    const { card } = item;
    const values = valuesOf(card, edit);
    const c = cents(values.amount);
    const share = cents(values.myShare);
    const missing = !c ? (card.owed ? 'ta part à taper' : 'montant à taper')
      : !String(values.desc || '').trim() ? 'nom à taper'
        : !isDay(values.date) ? 'date à mettre'
          : !values.category ? 'catégorie à choisir'
            : values.shared && (share == null || share > c) ? 'ta part à taper' : null;
    const mail = card.bank?.mail.maybe.length ? 'un mail à confirmer, sur sa carte' : null;
    // sa carte pose une question : un partage proposé, ou le même montant rendu par le marchand
    const ask = card.decide === 'part' && edit.myShare == null && !values.shared ? (card.hint?.out ? 'un remboursement noté dans Tricount, sur sa carte' : 'un partage proposé, sur sa carte') : card.decide === 'mirror' ? 'même montant rendu, sur sa carte' : card.decide === 'inside' ? 'peut-être un virement entre tes comptes, sur sa carte' : card.noted ? 'même prix qu\'une déjà notée' : null;
    const look = missing ? null : card.unsure && edit.amount == null ? 'montant à vérifier' : ask || (card.guessed && edit.category == null ? 'catégorie à vérifier' : mail);
    return { key: item.key, item, card, values, cents: c, missing, ask, look, twins: [], sure: !missing && !card.unsure && !card.guessed && !ask && !mail };
  }
  function rows(items, edits = new Map()) {
    const list = items.map((i) => row(i, edits.get(i.key)));
    const same = twins(list.map((r) => ({ key: r.key, name: r.item.name, amount: (r.cents || 0) / 100, date: r.values.date })));
    for (const r of list) {
      r.twins = same.get(r.key) || [];
      if (r.twins.length) { r.sure = false; if (!r.missing && !r.ask && r.look !== 'montant à vérifier') r.look = 'même prix qu\'une autre'; }
    }
    return list;
  }
  const SOURCES = { m: ['mail', 'mails', '/api/spending/'], t: ['tricount', 'tri', '/api/tricount/'], b: ['bank', 'bank', '/api/bank-cards/'] }; // lettre des clés → nom du serveur, réponse lue, routes
  const letterOf = (from) => Object.keys(SOURCES).find((l) => SOURCES[l][0] === (from || 'mail'));
  const serverKey = (k) => `${SOURCES[k[0]][0]}:${k.slice(2)}`;
  const ready = (list) => list.filter((r) => !r.missing);
  const total = (list) => list.reduce((s, r) => s + r.cents, 0);
  const buttonText = (list) => `Envoyer ${plural(list.length, 'dépense')}, ${euro(total(list) / 100)}`;
  // les lignes cochées → ce que POST /api/spending/batch attend, moins son numéro
  function order(checked) {
    const list = ready(checked);
    return {
      count: list.length, cents: total(list),
      items: list.map((r) => ({
        key: r.card.key, from: r.card.from || 'mail', name: r.item.name, was: { amount: r.card.amount ?? null, date: r.card.date }, twins: r.twins.map(serverKey),
        fields: {
          desc: r.values.desc.trim(), amount: (r.cents / 100).toFixed(2), date: r.values.date, category: r.values.category, note: r.card.note || '',
          shared: r.values.shared, myShare: r.values.shared ? (cents(r.values.myShare) / 100).toFixed(2) : null, sharedWith: r.values.shared ? r.card.sharedWith || '' : '',
          photo: Boolean(r.card.image && r.values.photo), ...(r.card.owed ? { owed: true } : {}),
        },
      })),
    };
  }
  function summary(st) {
    const n = (s) => st.items.filter((i) => i.status === s).length;
    return [n('sent') || !st.items.length ? plural(n('sent'), 'envoyée') : 'Aucune envoyée', n('unsure') && plural(n('unsure'), 'incertaine'), n('left') && plural(n('left'), 'laissée')].filter(Boolean).join(', ');
  }

  // ---------- à l'écran ----------
  const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const dayFr = (d) => { const [, m, j] = String(d).split('-').map(Number); return m ? `${j === 1 ? '1er' : j} ${MONTHS[m - 1]}` : ''; };
  const say = (html, cls = '') => `<div class="c-say${cls}">${icon(cls === ' ok' ? 'check' : 'warn')}<div class="c-grow">${html}</div></div>`;
  const AGAIN_MS = 4000;
  const newId = () => 'lot-' + [...root.crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, '0')).join('');

  // host : { get, post, say(erreur) → français, reload(), older() : montrer les plus anciennes, onState(état) }
  function mount(box, host) {
    box.classList.add('sb');
    box.innerHTML = `<div class="sb-top"></div><div class="sb-live" role="status"></div><div class="sb-list"></div>
      <div class="sb-foot"><b class="sb-prog" hidden></b><p class="sb-note"></p><div class="sb-acts"><button type="button" class="c-b text" data-sb-ignore></button><button type="button" class="c-b" data-sb-stop hidden>Arrêter</button><span class="c-grow"></span><button type="button" class="c-b main" data-sb-send></button></div></div>`;
    const $ = (s) => box.querySelector(s);
    const top = $('.sb-top');
    const listBox = $('.sb-list');
    const send = $('[data-sb-send]');
    const drop = $('[data-sb-ignore]');
    let src = {};
    let all = [];
    let list = [];
    let edits = new Map(); // clé → ce que l'utilisateur a corrigé
    let on = new Map(); // clé → cochée ; posé la première fois que la dépense est vue
    const home = new Map(); // clé → son groupe, qui ne change plus : une ligne ne saute pas pendant qu'on la corrige
    const seen = new Map(); // clé → ce que disait la carte quand elle a été cochée
    const notes = new Map(); // clé → une raison à dire sur sa ligne
    const from = {}; // les sources déjà lues une fois
    const els = new Map();
    const back = new Map(); // clé → la ligne d'un envoi fini qui n'est pas partie, en attendant sa carte
    let open = null;
    let batch = { rev: 0, items: [], running: false };
    let id = null; // un envoi demandé dont la réponse n'est pas arrivée : le même numéro au prochain essai
    let busy = false;
    let went = 0; // l'heure du clic « Envoyer » : « Arrêter » prend sa place, un double appui ne l'arrête pas
    let want = null; // la ligne à rouvrir quand sa dépense sera lue
    let undo = null; // les dépenses qu'on vient d'ignorer
    let until = 0; // l'heure du départ, à l'horloge d'ici : rien n'est parti avant
    let clock = 0;
    let again = 0; // une liste pas lue : le prochain essai
    let pause = AGAIN_MS;
    const looks = (c) => [c.amount, c.date, Boolean(c.unsure), c.myShare ?? ''].join('|');
    const checked = () => list.filter((r) => on.get(r.key));
    // Mes Dépenses ou la banque n'a pas répondu : ses dépenses manquent ici, elles ne sont pas parties. Relu tout seul tant qu'on regarde
    const lost = () => [src.mails, src.bank, src.tri].find((d) => d?.error)?.error || null;
    function retry() {
      if (!lost()) { clearTimeout(again); again = 0; pause = AGAIN_MS; return; }
      if (again) return;
      again = setTimeout(() => { again = 0; if (box.getClientRects().length && !batch.running && !busy) { pause = Math.min(pause * 2, 30e3); host.reload(); } retry(); }, pause);
    }

    // ---------- les lignes ----------
    function meet() {
      // une source est « lue » une fois, puis une fois avec ses plus anciennes : là seulement les sûres sont cochées
      const read = (w) => { const d = src[SOURCES[w][1]]; return d && !d.error && w + (d.older ? '' : ' entière'); };
      for (const r of list) {
        const late = from[read(r.key[0])];
        if (!on.has(r.key)) { on.set(r.key, !late && r.sure); if (late && r.sure) notes.set(r.key, 'nouvelle, à voir'); }
        if (!home.has(r.key)) home.set(r.key, r.sure && !notes.has(r.key) ? 'ready' : 'look');
        if (seen.has(r.key) && seen.get(r.key) !== looks(r.card)) { on.set(r.key, false); notes.set(r.key, 'elle a changé depuis'); }
        seen.set(r.key, looks(r.card));
        if (back.has(r.key)) giveBack(r, back.get(r.key));
      }
      for (const w of Object.keys(SOURCES)) if (read(w)) from[read(w)] = true;
    }
    // ce qu'un envoi n'a pas fait partir : corrigé comme avant ; coché seulement si rien n'a été essayé ni changé
    function giveBack(r, i) {
      back.delete(r.key);
      const same = i.was && cents(i.was.amount) === cents(r.card.amount) && i.was.date === r.card.date;
      if (same && !edits.has(r.key)) {
        const f = { ...i.fields, amount: text(i.fields.amount), myShare: text(i.fields.myShare) };
        const def = valuesOf(r.card);
        const diff = Object.keys(def).filter((k) => f[k] !== undefined && f[k] !== def[k] && !(k === 'photo' && !r.card.image));
        if (diff.length) edits.set(r.key, Object.fromEntries(diff.map((k) => [k, f[k]])));
      }
      on.set(r.key, Boolean(same && i.status === 'left' && !i.tried));
      if (i.tried || i.status === 'unsure') notes.set(r.key, i.why || '');
      else if (!same) notes.set(r.key, 'elle a changé depuis');
      if (!on.get(r.key)) home.set(r.key, 'look'); // « Tout cocher » ne la reprend pas
    }
    function rowEl(r) {
      const li = document.createElement('li');
      li.className = 'sb-row';
      li.dataset.r = r.key;
      li.innerHTML = `<label class="sb-ck"><input type="checkbox" class="c-ck"></label><button type="button" class="sb-line" aria-expanded="false"><span class="sb-who"><b></b><small class="sb-what"></small><small class="sb-why"></small></span><span class="sp-amt"></span></button><div class="sb-edit" hidden></div>`;
      return li;
    }
    const asks = (c) => (c.bank?.agenda?.near ? `agenda : ${c.bank.agenda.near.title} le ${dayFr(c.bank.agenda.near.day)}` : null); // écrit, jamais décochée pour ça
    const put = (el, t) => { if (el.textContent !== t) el.textContent = t; };
    const sending = (r) => batch.items.find((i) => serverKey(r.key) === `${i.from}:${i.key}`);
    function paint() {
      list = rows(offered(all), edits);
      const freeze = batch.running || busy;
      for (const r of list) {
        const li = els.get(r.key);
        if (!li) continue;
        const b = sending(r);
        const ck = li.querySelector('.c-ck');
        ck.checked = Boolean(on.get(r.key));
        ck.disabled = freeze;
        const name = r.values.desc.trim() || r.item.name;
        const amount = r.cents ? euro(r.cents / 100) : '—';
        ck.setAttribute('aria-label', `${name}, ${r.cents ? amount : 'montant à taper'}`);
        put(li.querySelector('b'), name);
        put(li.querySelector('.sp-amt'), amount);
        put(li.querySelector('.sb-what'), [dayFr(r.values.date), r.values.category || null, r.card.from === 'tricount' ? `Tricount « ${r.card.title} »` : r.card.bank?.mail.sure ? 'mail relié' : null, asks(r.card), r.values.shared && !r.missing ? `ta part ${euro(cents(r.values.myShare) / 100)}` : null].filter(Boolean).join(', '));
        const state = b && (batch.running || b.status === 'sent') ? { sending: 'envoi…', sent: b.why ? `envoyée, ${b.why}` : 'envoyée', unsure: b.why, left: b.why }[b.status] : null;
        put(li.querySelector('.sb-why'), state || r.missing || notes.get(r.key) || r.look || '');
        li.classList.toggle('sent', b?.status === 'sent');
        li.querySelector('.sb-line').disabled = freeze || b?.status === 'sent';
      }
      foot();
    }
    function draw() {
      list = rows(offered(all), edits);
      meet();
      list = rows(offered(all), edits);
      for (const k of els.keys()) if (!list.some((r) => r.key === k)) { els.delete(k); if (open === k) open = null; }
      const had = document.activeElement;
      const groups = [['ready', 'Prêtes'], ['look', 'À regarder d\'abord']].map(([g, title]) => [g, title, list.filter((r) => home.get(r.key) === g)]).filter((x) => x[2].length);
      const sig = JSON.stringify(groups.map((g) => [g[0], g[2].map((r) => r.key)]));
      if (listBox.dataset.sig !== sig) {
        listBox.dataset.sig = sig;
        listBox.replaceChildren(...groups.map(([g, title, l]) => {
          const s = document.createElement('section');
          s.innerHTML = `<div class="sb-head"><h3>${title}</h3><span class="c-grow"></span>${g === 'ready' ? '<button type="button" class="c-b text" data-sb-all></button>' : ''}</div><ul></ul>`;
          s.querySelector('ul').append(...l.map((r) => { if (!els.has(r.key)) els.set(r.key, rowEl(r)); return els.get(r.key); }));
          return s;
        }));
        if (had && had !== document.activeElement && box.contains(had)) had.focus({ preventScroll: true });
      }
      const aside = keptAside(all);
      const older = (src.mails?.older || 0) + (src.tri?.older || 0) + (src.bank?.older || 0);
      const t = [report(),
        undo ? `<div class="sb-undo"><span class="c-grow">${plural(undo.n, 'ignorée')}</span><button type="button" class="c-b text" data-sb-undo>Annuler</button></div>` : '',
        lost() && !batch.running ? say(`<b>La liste n'a pas pu être relue.</b> ${esc(lost())}${/[.!?]$/.test(lost()) ? '' : '.'} Cortex réessaie tout seul : ce qui attend revient ici.<br><button type="button" class="c-b" data-sb-again>Réessayer</button>`, ' bad') : '',
        !list.length && !batch.items.length && !lost() ? `<div class="c-void">${icon('check')}<b>Rien à envoyer d'ici</b><p>${src.bank ? 'Les opérations de ta banque arrivent ici.' : src.mails || src.tri ? 'Les achats de tes mails et de Tricount arrivent ici.' : 'Lecture…'}</p></div>` : '',
        list.length && !batch.running && !batch.items.length ? '<p class="sb-aside"><b>Ces achats ne sont pas encore dans Mes Dépenses.</b> Ton clic les y ajoute, une seule fois. Décoche ceux dont tu ne veux pas.</p>' : '',
        aside && !batch.running ? `<p class="sb-aside">${aside > 1 ? `${aside} autres gardent leur carte : à comparer, ou à vérifier.` : 'Une autre garde sa carte : à comparer, ou à vérifier.'}</p>` : '',
        older && !batch.running ? `<button type="button" class="c-b text" data-sb-older>Plus anciennes (${older})</button>` : ''].join('');
      if (top.dataset.was !== t) { top.dataset.was = t; top.innerHTML = t; }
      paint();
      if (want && els.has(want)) { const k = want; want = null; toggle(k, true); }
    }
    function report() {
      if (!batch.items.length || batch.running) return '';
      const rest = batch.items.filter((i) => i.status !== 'sent' || i.why);
      const by = new Map();
      for (const i of rest) by.set(i.why || '', [...(by.get(i.why || '') || []), i.name]);
      const lines = [...by].map(([why, names]) => `<li><b>${esc(names.length > 3 ? `${names.slice(0, 2).join(', ')} et ${names.length - 2} autres` : names.join(', '))}</b> : ${esc(why)}.</li>`).join('');
      const bad = batch.items.some((i) => i.status !== 'sent');
      return `<div class="sb-report" tabindex="-1">${say(`<b>${esc(summary(batch))}.</b>${batch.stopped ? ` ${esc(batch.stopped)}` : ''}${lines ? `<ul>${lines}</ul>` : ''}${batch.items.some((i) => i.status === 'unsure') ? '<p>Attends une minute avant de la renvoyer : Cortex cherchera d\'abord si elle y est.</p>' : ''}<button type="button" class="c-b" data-sb-seen>Vu</button>`, bad ? '' : ' ok')}</div>`;
    }
    function foot() {
      const c = checked();
      const go = ready(c);
      const sent = batch.items.filter((i) => i.status === 'sent').length;
      const run = batch.running;
      const wait = run ? Math.max(0, Math.ceil((until - Date.now()) / 1000)) : 0;
      clearTimeout(clock);
      if (wait) clock = setTimeout(foot, 250);
      const note = wait ? (batch.stopping ? 'Un instant…' : 'Rien n\'est encore parti.') : run ? (batch.stopping ? 'Celle en cours finit, puis l\'envoi s\'arrête.' : 'Tu peux fermer : l\'envoi continue, le bilan sera ici.')
        : [c.length > go.length ? `${plural(c.length - go.length, 'cochée')} ne ${c.length - go.length > 1 ? 'partent' : 'part'} pas : il ${c.length - go.length > 1 ? 'leur' : 'lui'} manque quelque chose.` : '', 'Une fois partie, une dépense se retire dans l\'onglet « Dépenses ».'].filter(Boolean).join(' ');
      put($('.sb-note'), note);
      put($('.sb-prog'), wait ? `Départ dans ${wait} s` : run ? `${sent} sur ${batch.items.length} envoyées` : '');
      $('.sb-prog').hidden = !run;
      send.hidden = run;
      put(send, busy ? 'Envoi…' : go.length ? buttonText(go) : 'Rien de coché');
      send.disabled = run || busy || !go.length;
      drop.hidden = run || !c.length;
      drop.disabled = busy;
      put(drop, c.length > 1 ? `Ignorer les ${c.length} cochées` : 'Ignorer la cochée');
      $('[data-sb-stop]').hidden = !run;
      put($('[data-sb-stop]'), wait ? 'Annuler' : 'Arrêter');
      $('[data-sb-stop]').disabled = Boolean(batch.stopping);
      const allBtn = $('[data-sb-all]');
      if (allBtn) { const r = list.filter((x) => home.get(x.key) === 'ready'); allBtn.disabled = run || busy; put(allBtn, r.every((x) => on.get(x.key)) ? 'Tout décocher' : 'Tout cocher'); }
      $('.sb-foot').hidden = !run && !list.length;
    }

    // ---------- corriger une ligne ----------
    function editor(r) {
      const data = src[SOURCES[r.key[0]][1]] || {};
      const { bank } = r.card;
      const cats = (data.categories || []).filter((c) => !r.card.allowed || r.card.allowed.includes(c.name));
      const v = r.values;
      const share = r.card.from === 'tricount' && r.card.myShare != null ? `<span class="sp-when">Tricount compte ${esc(euro(r.card.myShare))} pour toi.</span>` : '';
      return `${r.card.subject ? `<p class="sp-from">${esc(r.card.subject)}${r.card.mails?.length ? ` <button type="button" class="c-b text" data-note="${esc(r.card.mails[0])}">Voir le mail</button>` : ''}</p>` : ''}
        ${r.card.alert ? say(esc(r.card.alert)) : ''}
        <div class="sp-grid">
        <label class="sp-wide">Nom<input class="c-in" name="desc" maxlength="60" value="${esc(v.desc)}"></label>
        ${bank ? `<p class="sp-when sp-wide">${bank.paidOn ? 'Payé' : 'Date de la banque'} : ${esc(dayFr(r.card.date))}. Montant et date viennent de ta banque.</p>` : `<label>${r.card.owed ? 'Ta part (€)' : 'Montant (€)'}<input class="c-in" name="amount" inputmode="decimal" autocomplete="off" value="${esc(v.amount)}" placeholder="0,00">${r.card.owed && r.card.amount != null ? `<span class="sp-when">Tricount compte ${esc(euro(r.card.amount))} pour toi.</span>` : ''}</label>
        <label>Date<input class="c-in" name="date" type="date" value="${esc(v.date)}"></label>`}
        <label class="sp-wide">Catégorie<select class="c-in" name="category"><option value="">Choisir…</option>${cats.map((c) => `<option value="${esc(c.name)}"${c.name === v.category ? ' selected' : ''}>${esc(`${c.icon ? c.icon + ' ' : ''}${c.name}`)}</option>`).join('')}</select></label>
        ${r.card.owed ? '' : `<label class="sp-check sp-wide"><input class="c-ck" type="checkbox" name="shared"${v.shared ? ' checked' : ''}> Dépense partagée</label>
        <label class="sp-wide" data-share${v.shared ? '' : ' hidden'}>Ma part (€)<input class="c-in" name="myShare" inputmode="decimal" autocomplete="off" value="${esc(v.myShare)}" placeholder="0,00">${share}</label>`}
        ${r.card.image && data.canPhoto ? `<label class="sp-check sp-wide"><input class="c-ck" type="checkbox" name="photo"${v.photo ? ' checked' : ''}> Joindre la photo du reçu</label>` : ''}
        </div><div class="c-row"><button type="button" class="c-b" data-sb-ok>C'est bon, la cocher</button><button type="button" class="c-b text" data-sb-fold>Refermer</button></div>`;
    }
    function toggle(k, yes = open !== k, focus = false) {
      for (const key of [open, k].filter(Boolean)) {
        const li = els.get(key);
        const show = yes && key === k;
        const e = li?.querySelector('.sb-edit');
        if (!e || e.hidden === !show) continue;
        e.hidden = !show;
        e.innerHTML = show ? editor(list.find((r) => r.key === key)) : '';
        li.querySelector('.sb-line').setAttribute('aria-expanded', String(show));
      }
      open = yes ? k : null;
      if (yes && focus) bad(k)?.focus();
    }
    // le champ à remplir
    const bad = (k) => {
      const r = list.find((x) => x.key === k);
      const name = !r?.missing ? 'amount' : { 'montant à taper': 'amount', 'nom à taper': 'desc', 'date à mettre': 'date', 'catégorie à choisir': 'category' }[r.missing] || (r.card.owed ? 'amount' : 'myShare');
      return els.get(k)?.querySelector(`.sb-edit [name="${name}"]`);
    };
    function change(e) {
      const li = e.target.closest('.sb-edit')?.closest('.sb-row');
      const { name } = e.target;
      if (!li || !name) return;
      edits.set(li.dataset.r, { ...edits.get(li.dataset.r), [name]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
      if (name === 'shared') li.querySelector('[data-share]').hidden = !e.target.checked;
      e.target.removeAttribute('aria-invalid');
      notes.delete(li.dataset.r);
      paint();
    }
    box.addEventListener('input', change);
    box.addEventListener('change', (e) => {
      if (e.target.matches('.sb-ck input')) { on.set(e.target.closest('.sb-row').dataset.r, e.target.checked); live(''); foot(); } else change(e);
    });
    const live = (t) => put($('.sb-live'), t);

    // ---------- les gestes ----------
    async function go() {
      const o = order(checked());
      if (!o.count || busy || batch.running) return;
      busy = true;
      went = Date.now();
      undo = null;
      toggle(null, false);
      id = id || newId();
      live('');
      draw();
      let done = null;
      try { done = await host.post('/api/spending/batch', { id, ...o }); } catch (e) {
        // pas de réponse : l'envoi a peut-être commencé ; le même numéro ne fait jamais deux envois
        if (!e.status) { try { done = await host.get('/api/spending/batch'); } catch { /* dit plus bas */ } if (done && done.id !== id) done = null; }
        if (e.status) id = null;
        if (!done) live(e.status ? host.say(e) : 'Cortex n\'a pas répondu : l\'envoi a peut-être commencé. Réessaie, rien ne partira deux fois.');
        if (e.status === 409) load();
      }
      busy = false;
      if (done) { id = null; take(done); }
      draw();
    }
    async function ignore() {
      const c = checked();
      if (!c.length || busy) return;
      busy = true;
      draw();
      const gone = { n: 0, by: Object.keys(SOURCES).map((l) => [l, c.filter((r) => r.key[0] === l).map((r) => r.card.key)]).filter((x) => x[1].length) };
      try {
        for (const [l, keys] of gone.by) gone.n += (await host.post(SOURCES[l][2] + 'ignore', { keys })).ignored;
      } catch (e) { live(host.say(e)); }
      busy = false;
      if (gone.n) undo = gone;
      host.reload();
      draw();
    }
    async function bringBack() {
      const u = undo;
      try {
        for (const [l, keys] of u.by) await host.post(SOURCES[l][2] + 'unignore', { keys });
        undo = null;
        live('Remises');
      } catch (e) { live(host.say(e)); }
      host.reload();
      draw();
    }
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      const k = b.closest('.sb-row')?.dataset.r;
      if (b.hasAttribute('data-sb-send')) go();
      else if (b.hasAttribute('data-sb-ignore')) ignore();
      else if (b.hasAttribute('data-sb-undo')) bringBack();
      else if (b.hasAttribute('data-sb-again')) host.reload();
      else if (b.hasAttribute('data-sb-older')) { b.disabled = true; host.older(); }
      else if (b.hasAttribute('data-sb-stop')) { if (Date.now() - went > 800) host.post('/api/spending/batch/stop', {}).then(take, (x) => live(host.say(x))); }
      else if (b.hasAttribute('data-sb-seen')) host.post('/api/spending/batch/seen', {}).then(take, (x) => live(host.say(x)));
      else if (b.hasAttribute('data-sb-all')) {
        const r = list.filter((x) => home.get(x.key) === 'ready');
        const all1 = r.every((x) => on.get(x.key));
        for (const x of r) on.set(x.key, !all1);
        paint();
      } else if (b.classList.contains('sb-line')) toggle(k, open !== k, true);
      else if (b.hasAttribute('data-sb-fold')) { toggle(k, false); els.get(k).querySelector('.sb-line').focus(); } else if (b.hasAttribute('data-sb-ok')) {
        const r = list.find((x) => x.key === k);
        if (r.missing) { const f = bad(k); f.setAttribute('aria-invalid', 'true'); f.focus(); live(`${r.item.name} : ${r.missing}`); return; }
        on.set(k, true);
        toggle(k, false);
        paint();
        els.get(k).querySelector('.c-ck').focus();
      }
    });
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.sb-edit input:not([type=checkbox])')) { e.preventDefault(); e.target.closest('.sb-edit').querySelector('[data-sb-ok]').click(); } });

    // ---------- l'envoi, dit par le serveur (sa réponse, l'événement spend-batch) ----------
    function take(st) {
      if (!st || !Array.isArray(st.items) || st.rev < batch.rev) return;
      const was = batch;
      batch = st;
      until = st.running && st.waits ? Date.now() + st.waits : 0;
      if (st.running && !was.running) toggle(null, false);
      if (!st.running && st.items.length && (was.running || was.id !== st.id)) {
        for (const i of st.items) {
          const k = `${letterOf(i.from)}:${i.key}`;
          if (i.status === 'sent') continue;
          back.set(k, i);
        }
        host.reload();
      }
      draw();
      host.onState?.(st);
      if (was.running && !st.running) { live(''); box.querySelector('.sb-report')?.focus({ preventScroll: true }); top.scrollIntoView?.({ block: 'nearest' }); }
    }
    async function load() { try { take(await host.get('/api/spending/batch')); } catch { /* serveur plus ancien, ou absent : dit à l'envoi */ } }

    draw();
    load();
    return {
      load, event: take,
      // le texte du bouton qui ouvre la liste, ou rien
      entry() {
        const n = offered(all).length;
        if (batch.running && until > Date.now()) return 'Envoi dans quelques secondes';
        if (batch.running) return `Envoi en cours, ${batch.items.filter((i) => i.status === 'sent').length} sur ${batch.items.length}`;
        return batch.items.length ? `Bilan : ${summary(batch)}` : n > 1 ? 'Envoyer plusieurs' : '';
      },
      set(next) { src = next; all = root.CortexSpending.items(src); draw(); retry(); },
      running: () => batch.running,
      busy: () => batch.running || batch.items.length > 0, // un envoi en cours, ou son bilan pas encore vu
      // les coches et les corrections, gardées par le téléphone quand la session finit
      save: () => ({ on: [...on], edits: [...edits], id, open }),
      restore(v) { on = new Map(v.on); edits = new Map(v.edits); id = v.id || null; for (const w of Object.keys(SOURCES)) from[w] = from[w + ' entière'] = true; want = v.open; draw(); },
    };
  }

  const api = { mount, cents, twins, offered, keptAside, row, rows, order, buttonText, summary, euro };
  if (node) module.exports = api;
  else root.CortexSpendBatch = api;
})(typeof window !== 'undefined' ? window : globalThis);
