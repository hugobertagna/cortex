// « Ajouter au Tricount » : une dépense qu'il a payée, écrite dans un de ses tricounts au clic (POST /api/tricount/write,
// lib/tricount-write.js). La même fenêtre sur le PC (public/app/tricount.js) et le téléphone (public/m/tricount.js) ; styles
// dans public/css/tricount.css. Partagé avec le serveur et les tests par require : split, fold, stemOf, lastOf, ratio, readPart, readCents.
// - Ouverte par tout bouton [data-tri-add="bank:<réf>" | "spend:<id>" | "due:<clé>"] ; `button(from)` le dessine. Déjà ajoutée :
//   `spot` montre à sa place « Dans « … » », « Voir » et « Annuler l'ajout » ([data-tri-undo]).
// - Pour qui : parts égales, en parts (1, 2, ½) ou en montants, qui doivent tomber juste au centime. Ce que l'écran montre part
//   tel quel (`shares`, en centimes), et ce que Tricount a gardé est comparé part par part.
// - Remplie d'après la dernière dépense du même nom dans ce tricount, au mois près, et elle le dit ; un résumé, puis un seul bouton. Entrée n'envoie jamais.
// - Une ligne qui ressemble est montrée d'abord. « Annuler » retire la ligne ajoutée, et elle seule.
// - Titres et noms viennent d'autres personnes : toujours échappés.
(function (root) {
  'use strict';
  const fold = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  /** Des centimes répartis selon des poids, au centime près ; ce qui reste va aux plus lésés, puis dans l'ordre donné */
  function split(total, weights, order) {
    const who = order.filter((u) => weights[u] > 0);
    const sum = who.reduce((n, u) => n + weights[u], 0);
    if (!sum) return {};
    const parts = who.map((u, i) => { const exact = (total * weights[u]) / sum; return { u, i, c: Math.floor(exact + 1e-9), rest: exact - Math.floor(exact + 1e-9) }; });
    let left = total - parts.reduce((n, x) => n + x.c, 0);
    for (const x of [...parts].sort((a, b) => (Math.abs(b.rest - a.rest) < 1e-9 ? a.i - b.i : b.rest - a.rest))) if (left > 0) { x.c++; left--; }
    return Object.fromEntries(parts.map((x) => [x.u, x.c]));
  }
  const MONTHS = new Set('janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre'.split(' '));
  /** Le nom sans mois ni année (« Abonnement septembre 2026 » → « abonnement »), pour comparer ; un nom qui n'est que cela reste entier */
  const stemOf = (desc) => fold(desc).split(/[^\p{L}\p{N}]+/u).filter((w) => w && !MONTHS.has(w) && !/^20\d\d$/.test(w)).join(' ') || fold(desc);
  const dated = (desc) => fold(desc).split(/[^\p{L}\p{N}]+/u).some((w) => MONTHS.has(w) || /^20\d\d$/.test(w));
  /** La dernière dépense de ce nom (names : la plus récente d'abord) ; sinon, ou si le nom dit son mois, la dernière du même nom à un autre mois */
  const lastOf = (names, desc) => {
    const f = fold(desc);
    if (!f) return null;
    const s = stemOf(desc);
    return (!dated(desc) && names.find((n) => fold(n.desc) === f)) || names.find((n) => stemOf(n.desc) === s) || null;
  };
  /** Des centimes → les parts entières les plus simples qui les redonnent (6 € et 3 € → 2 et 1), 12 parts au plus ; sinon null */
  function ratio(shares) {
    const who = Object.keys(shares).filter((u) => shares[u] > 0);
    const total = who.reduce((n, u) => n + shares[u], 0);
    for (let n = who.length; n <= 12; n++) {
      const w = Object.fromEntries(who.map((u) => [u, Math.round((shares[u] / total) * n)]));
      if (who.every((u) => w[u] > 0 && Math.abs((total * w[u]) / n - shares[u]) < 1) && who.reduce((s, u) => s + w[u], 0) === n) return w;
    }
    return null;
  }
  const HALF = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
  /** « 1 », « 1,5 », « ½ », « 1½ », « 1/2 » → un nombre ; vide = 0 ; null : illisible */
  function readPart(v) {
    const t = String(v ?? '').replace(/\s/g, '');
    if (!t) return 0;
    const m = /^(\d{0,3})([½¼¾⅓⅔])$/.exec(t);
    if (m) return Number(m[1] || 0) + HALF[m[2]];
    const f = /^(\d{1,3})\/(\d{1,3})$/.exec(t);
    if (f) return Number(f[2]) ? Number(f[1]) / Number(f[2]) : null;
    return /^\d{1,3}(?:[.,]\d{1,3})?$/.test(t) ? Number(t.replace(',', '.')) : null;
  }
  /** « 6 », « 6,50 € » → des centimes ; vide = 0 ; null : illisible */
  function readCents(v) {
    const t = String(v ?? '').replace(/[\s\u00a0\u202f€]/g, '');
    if (!t) return 0;
    return /^\d{1,7}(?:[.,]\d{1,2})?$/.test(t) ? Math.round(Number(t.replace(',', '.')) * 100) : null;
  }
  if (typeof module === 'object' && module.exports) { module.exports = { split, fold, stemOf, lastOf, ratio, readPart, readCents }; return; }

  const { esc, euro } = root.CortexSpending;
  const { icon } = root.CortexIcons;
  const { readAmount } = root.CortexSpendParse;
  const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const dayFr = (d) => { const [y, m, j] = d.split('-').map(Number); return new Date(y, m - 1, j, 12).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', ...(y === new Date().getFullYear() ? {} : { year: 'numeric' }) }).replace(/^1 /, '1er '); };
  const eur = (c) => euro(c / 100);
  const say = (html, ico = 'warn', cls = 'bad') => `<div class="c-say ${cls}">${icon(ico)}<div class="c-grow">${html}</div></div>`;
  const even = (shares) => { const v = Object.values(shares); return Math.max(...v) - Math.min(...v) <= 1; };

  const button = (from) => `<button type="button" class="c-b text ta-open" data-tri-add="${esc(from)}" data-k="tri">${icon('plus')}Ajouter au Tricount</button>`;
  /** Sur la fiche d'une dépense : le bouton (can), ou où elle est déjà. places : `tricount` de la liste (`places` du serveur) ;
   *  spent : sa dépense de Mes Dépenses, si l'on part d'une opération de la banque */
  function spot(places, from, can = true, spent = null) {
    const of = (k) => (Object.hasOwn(places.lines, k) ? places.lines[k] : []);
    const lines = [...new Map([...of(from), ...(spent ? of('spend:' + spent) : [])].map((x) => [x.uuid, x])).values()];
    if (!lines.length) return can ? button(from) : '';
    return `<div class="ta-in">${lines.map((x, i) => `<div class="ta-in-line">${icon('check')}<div class="c-grow"><b>Dans « ${esc(x.title)} »</b>${x.undo ? '' : '<small>Pour la retirer, passe par l\'appli Tricount.</small>'}</div><div class="ta-in-acts">${i ? '' : `<button type="button" class="c-b" data-tri-add="${esc(from)}" data-k="tri" aria-label="Voir la ligne dans Tricount">Voir</button>`}${x.undo ? `<button type="button" class="c-b text" data-tri-undo="${esc(x.uuid)}" data-k="tri-undo">Annuler l'ajout</button>` : ''}</div></div>`).join('')}</div>`;
  }
  const skipped = new Map(); // ignorées à l'instant : « Remettre » reste là jusqu'au rechargement
  let unfolded = false; // « Ajouts automatiques » déplié : gardé quand la liste se redessine
  let folded = true; // « À noter dans Tricount » du téléphone, pareil
  const owes = (people) => people.map((x) => `${x.name ? esc(x.name) : 'toi'} ${esc(eur(x.c))}`).join(', ');
  /** → { news : ce qui s'est ajouté tout seul cette semaine, more : les abonnements à allumer ou arrêter, odd : l'un d'eux est à regarder }. auto : `auto` de GET /api/tricount */
  function autoHtml(auto) {
    const { rules = [], habits = [], added = [] } = auto || {};
    const stop = (key, what) => `<button type="button" class="c-b text" data-tri-stop="${esc(key)}" aria-label="Arrêter d'ajouter ${esc(what)} tout seul">Arrêter</button>`;
    const news = added.map((a) => `<div class="ta-row">${icon('check')}<div class="c-grow"><b>${esc(a.desc)}</b> <span class="c-num">${esc(euro(a.amount))}</span><small>Ajouté tout seul à « ${esc(a.title)} », débité le ${esc(dayFr(a.date))}${a.undo ? '' : '. Pour le retirer, passe par l\'appli Tricount'}</small></div>${a.undo ? `<button type="button" class="c-b" data-tri-undo="${esc(a.uuid)}" aria-label="Annuler l'ajout de ${esc(a.desc)}">Annuler</button>` : ''}${a.key ? stop(a.key, a.desc) : ''}</div>`).join('');
    const odd = rules.some((r) => r.note || r.changed);
    const on = rules.map((r) => `<div class="ta-row"><div class="c-grow"><b>${esc(r.desc)}</b> <span class="c-num">${esc(euro(r.amount))}</span><small>${r.note ? esc(r.note) : r.changed ? 'Le prix, le partage ou les membres ont changé : rien n\'est ajouté.' : `Le prochain, dans « ${esc(r.title)} » : ${owes(r.people)}`}</small></div>${r.changed && !r.note ? `<button type="button" class="c-b" data-tri-auto="${esc(r.key)}" aria-label="Revoir ${esc(r.desc)}">Revoir</button>` : ''}${stop(r.key, r.desc)}</div>`).join('');
    const off = habits.map((h) => `<div class="ta-row"><div class="c-grow"><b>${esc(h.desc)}</b> <span class="c-num">${esc(euro(h.amount))}</span><small>« ${esc(h.title)} » · éteint</small></div><button type="button" class="c-b" data-tri-auto="${esc(h.key)}" aria-label="Ajouter ${esc(h.desc)} tout seul chaque mois">Allumer</button></div>`).join('');
    const count = rules.length ? `${rules.length} allumé${rules.length > 1 ? 's' : ''}${odd ? ', à regarder' : ''}` : 'aucun';
    return { news, odd, more: on || off ? `<details class="ta-auto" data-ta-auto${unfolded ? ' open' : ''}><summary>${icon('right')}<span class="c-grow">Ajouts automatiques</span><small>${count}</small></summary>${on}${off}</details>` : '' };
  }
  /** « À noter dans Tricount », en haut de « Mon compte ». due, auto : ceux de GET /api/tricount ; fold : une ligne, dépliable (le téléphone) ;
   *  ce qui s'est ajouté tout seul, ou ne l'a pas été, reste au-dessus : c'est ce que sa notification lui dit de regarder */
  function dueHtml(due, auto, { fold = false } = {}) {
    const { news, more, odd } = autoHtml(auto);
    const list = [...(due || []).filter((d) => !skipped.has(d.key)).map((d) => ({ d })), ...[...skipped.values()].map((d) => ({ d, off: true }))].sort((a, b) => b.d.date.localeCompare(a.d.date));
    if (!list.length && !news && !more) return '';
    const rowsOf = (l) => l.map(({ d, off }) => `<div class="ta-row${off ? ' off' : ''}"><div class="c-grow"><b>${esc(d.desc)}</b> <span class="c-num">${esc(euro(d.amount))}</span><small>${off ? 'Ignorée pour ce mois' : `Débitée le ${esc(dayFr(d.date))}, pas encore dans « ${esc(d.title)} »`}</small>${d.why && !off ? `<small class="ta-why">Pas ajouté tout seul. ${esc(d.why)}</small>` : ''}</div>
      ${off ? `<button type="button" class="c-b text" data-tri-back="${esc(d.key)}">Remettre</button>` : `<button type="button" class="c-b" data-tri-add="due:${esc(d.key)}" aria-label="Noter ${esc(d.desc)} dans Tricount">Noter</button><button type="button" class="c-b text" data-tri-skip="${esc(d.key)}" aria-label="Ignorer ${esc(d.desc)} pour ce mois">Ignorer</button>`}</div>`).join('');
    const title = list.length ? 'À noter dans Tricount' : 'Tricount';
    if (!fold) return `<section class="ta-due" aria-label="Tricount"><h3>${title}</h3>${rowsOf(list)}${news}${more}</section>`;
    const calm = list.filter((x) => !x.d.why);
    const left = calm.filter((x) => !x.off).length;
    const note = [left || '', odd ? 'à regarder' : ''].filter(Boolean).join(', ');
    const rest = rowsOf(calm) + more;
    return `<section class="ta-due ta-fold" aria-label="Tricount">${rowsOf(list.filter((x) => x.d.why))}${news}${rest ? `<details class="ta-rest-of" data-ta-fold${folded ? '' : ' open'}><summary>${icon('right')}<span class="c-grow">${calm.length ? 'À noter dans Tricount' : 'Tricount'}</span>${note ? `<small class="c-num">${note}</small>` : ''}</summary>${rest}</details>` : ''}</section>`;
  }

  /**
   * box : l'élément à remplir ; host : { get(chemin), post(chemin, corps), say(erreur) → texte, toast(texte, ms), show(), close(),
   * changed() (une ligne écrite ou retirée, une proposition ignorée), due() → les propositions à l'écran } → { open(from) }
   */
  function mount(box, host) {
    box.classList.add('ta');
    let st = {};
    let seq = 0;
    const list = () => st.lists.find((l) => l.id === st.v.list) || null;
    const amount = () => { const n = readAmount(st.v.amount); return n > 0 ? Math.round(n * 100) : 0; };
    const people = () => { const l = list(); return l ? [l.me, ...l.members.map((m) => m.uuid).filter((u) => u !== l.me)] : []; };
    const nameOf = (u, l = list()) => (u === l.me ? 'toi' : l.members.find((m) => m.uuid === u)?.name || '?');
    const evenly = (who) => split(amount(), Object.fromEntries([...who].map((u) => [u, 1])), people());
    // ce que chacun doit, en centimes ; une saisie illisible compte 0 et se dit (lack)
    const shares = () => {
      const { v } = st;
      if (!list()) return {};
      if (v.mode === 'even') return evenly(v.who);
      if (v.mode === 'parts') return split(amount(), Object.fromEntries(people().map((u) => [u, readPart(v.parts[u]) || 0])), people());
      return Object.fromEntries(people().map((u) => [u, readCents(v.euros[u]) || 0]).filter(([, c]) => c > 0));
    };
    const rest = () => amount() - Object.values(shares()).reduce((n, c) => n + c, 0); // en montants : ce qui manque (> 0) ou dépasse
    const typed = (c) => (c / 100).toFixed(2).replace('.', ',');
    const partText = (n) => { const whole = Math.floor(n); const h = Object.keys(HALF).find((k) => Math.abs(HALF[k] - (n - whole)) < 1e-6); return h ? `${whole || ''}${h}` : String(Math.round(n * 1000) / 1000).replace('.', ','); };
    // un partage connu, écrit de la façon la plus simple : égal, en parts, sinon en montants
    function setShares(s) {
      const { v } = st;
      const who = Object.keys(s).filter((u) => s[u] > 0);
      const w = even(Object.fromEntries(who.map((u) => [u, s[u]]))) ? null : ratio(s);
      v.who = new Set(who);
      v.mode = w ? 'parts' : who.length && even(Object.fromEntries(who.map((u) => [u, s[u]]))) ? 'even' : 'euros';
      if (w) v.parts = Object.fromEntries(who.map((u) => [u, partText(w[u])]));
      if (v.mode === 'euros') v.euros = Object.fromEntries(Object.entries(split(amount(), s, people())).map(([u, c]) => [u, typed(c)]));
    }
    // changer de façon garde le partage en cours
    function setMode(mode) {
      const { v } = st;
      const now = shares();
      const who = Object.keys(now).filter((u) => now[u] > 0);
      if (mode === 'even' && who.length) v.who = new Set(who);
      if (mode === 'parts') { const w = v.mode === 'even' ? null : ratio(now); v.parts = Object.fromEntries((v.mode === 'even' ? [...v.who] : who).map((u) => [u, partText(w ? w[u] : 1)])); }
      if (mode === 'euros') v.euros = Object.fromEntries(Object.entries(now).map(([u, c]) => [u, typed(c)]));
      v.mode = mode;
      v.own = true;
    }
    const today = () => root.CortexSpendParse.ymd(new Date());

    // pour qui : comme la dernière du même nom, sinon tout le monde ; plus rien ne change ce qu'il a coché lui-même
    function guess() {
      const l = list();
      if (!l || st.v.own) return;
      const last = lastOf(l.names, st.v.desc);
      const ok = last && usable(last);
      if (ok) setShares(last.shares); else Object.assign(st.v, { mode: 'even', who: new Set(l.members.map((m) => m.uuid)) });
      st.v.like = ok ? last : null;
    }
    // une dépense passée dont tout le monde est encore là
    const usable = (x) => { const who = Object.keys(x.shares); return who.length > 0 && who.every((u) => list().members.some((m) => m.uuid === u)); };
    // « Comme la dernière fois » : la dernière du même nom, sinon la dernière du tricount
    const lastTime = () => { const l = list(); const x = lastOf(l.names, st.v.desc) || l.names[0]; return x && usable(x) ? x : null; };
    function lack() {
      if (!list()) return ['list', 'le tricount'];
      if (!st.v.desc.trim()) return ['desc', 'le nom'];
      if (!amount()) return ['amount', 'le montant'];
      if (!st.v.date) return ['date', 'la date'];
      const { mode, parts, euros } = st.v;
      const bad = mode === 'even' ? null : people().find((u) => (mode === 'parts' ? readPart(parts[u]) : readCents(euros[u])) === null);
      if (bad) return [`${mode}:${bad}`, '', `${mode === 'parts' ? 'La part' : 'Le montant'} de ${nameOf(bad)} ne se lit pas : tape par exemple ${mode === 'parts' ? '1, 2 ou ½' : '12,50'}.`];
      const off = mode === 'euros' ? rest() : 0;
      if (off) return ['euros:' + people()[0], '', `Le partage ne tombe pas juste : ${off > 0 ? 'il manque' : 'il y a en trop'} ${eur(Math.abs(off))}.`];
      return Object.values(shares()).some((c) => c > 0) ? null : ['who', 'pour qui elle est'];
    }
    function sumHtml() {
      const miss = lack();
      if (miss) return st.v.mode === 'euros' && miss[2] ? '' : `<p>${esc(miss[2] || `Il manque ${miss[1]}.`)}</p>`; // en montants, dit sous les champs
      const l = list();
      const part = shares();
      return `<p>Dans « ${esc(l.title)} » : <b>${esc(st.v.desc.trim())}</b>, <b>${esc(eur(amount()))}</b>, payé par toi le ${esc(dayFr(st.v.date))}.</p>
        <p>${amongHtml(part, l)}${oweHtml(part, l)}</p>`;
    }
    // à trois ou plus : entre combien, juste au-dessus du bouton
    function amongHtml(part, l) {
      const n = l.members.filter((m) => part[m.uuid]).length;
      const all = l.members.length;
      return all < 3 || n < 2 ? '' : `<b>Partagé entre ${n === all ? `les ${n}` : `${n} personnes sur ${all}`}.</b> `;
    }
    function oweHtml(part, l) {
      const owe = l.members.filter((m) => m.uuid !== l.me && part[m.uuid]);
      return `${owe.length ? `${owe.map((m) => `${esc(m.name)} te doit ${esc(eur(part[m.uuid]))}`).join(', ')}. ` : 'Personne ne te doit rien. '}Ta part : ${esc(eur(part[l.me] || 0))}.`;
    }
    // en montants : ce qui reste, et sur qui le mettre
    function restHtml() {
      const bad = people().find((u) => readCents(st.v.euros[u]) === null);
      if (bad) return `<p><b>Le montant de ${esc(nameOf(bad))} ne se lit pas.</b> Tape par exemple 12,50.</p>`;
      const off = rest();
      if (!off) return amount() ? `<p class="ta-ok">${icon('check')}Le compte est juste.</p>` : '';
      const now = shares();
      const can = people().filter((u) => (now[u] || 0) + off >= 0);
      return `<p><b>${off > 0 ? `Il manque ${esc(eur(off))}` : `${esc(eur(-off))} en trop`}</b></p>${can.length ? `<div class="c-chips" role="group" aria-label="${off > 0 ? 'Mettre le reste sur' : 'Retirer le surplus à'}"><span>${off > 0 ? 'Mettre le reste sur' : 'Le retirer à'}</span>${can.map((u) => `<button type="button" class="c-chip" data-ta-rest="${esc(u)}">${u === list().me ? 'Toi' : esc(nameOf(u))}</button>`).join('')}</div>` : ''}`;
    }
    // ce qui se calcule, sans toucher aux champs où il tape
    function refresh() {
      const part = shares();
      for (const el of box.querySelectorAll('[data-ta-part]')) el.textContent = part[el.dataset.taPart] ? eur(part[el.dataset.taPart]) : '';
      const left = box.querySelector('.ta-rest');
      if (left) left.innerHTML = restHtml();
      const sum = box.querySelector('.ta-sum');
      if (sum) sum.innerHTML = sumHtml();
    }
    const doneHtml = (d) => say(`<b>Déjà dans « ${esc(d.title)} »</b><br>${esc(d.desc)}, ${esc(euro(d.amount))}, le ${esc(dayFr(d.date))}.${doneOwe(d)}${d.undo ? ` <button type="button" class="c-b text" data-ta-undo="${esc(d.uuid)}">Annuler l'ajout</button>` : '<br>Pour la retirer, passe par l\'appli Tricount.'}`, 'check', 'ok');
    function doneOwe(d) { const l = st.lists.find((x) => x.id === d.list); return l && d.shares ? `<br>${oweHtml(d.shares, l)}` : ''; }
    function whoHtml() {
      const l = list();
      if (!l) return '';
      const { v } = st;
      const others = people().filter((u) => u !== l.me);
      const last = v.own ? lastTime() : null;
      const n = (shares) => { const c = Object.keys(shares).length; return `${c} personne${c > 1 ? 's' : ''}`; };
      const field = (kind, u, value, label, more = '') => `<input class="c-in" name="${kind}:${esc(u)}" inputmode="${kind === 'euros' ? 'decimal' : 'text'}" maxlength="12" value="${esc(value ?? '')}" placeholder="0" aria-label="${label} ${esc(nameOf(u, l))}"${more}>`;
      const row = (m) => {
        const who = `<span class="c-grow">${m.uuid === l.me ? 'Toi' : esc(m.name)}</span>`;
        const part = `<span class="c-num" data-ta-part="${esc(m.uuid)}"></span>`;
        if (v.mode === 'even') return `<label><input class="c-ck" type="checkbox" name="who" value="${esc(m.uuid)}"${v.who.has(m.uuid) ? ' checked' : ''}>${who}${part}</label>`;
        if (v.mode === 'euros') return `<div class="ta-r">${who}${field('euros', m.uuid, v.euros[m.uuid], 'Montant pour')}<span>€</span></div>`;
        return `<div class="ta-r">${who}${part}<button type="button" class="c-b" data-ta-step="-1" data-u="${esc(m.uuid)}" aria-label="Une part de moins pour ${esc(nameOf(m.uuid, l))}">−</button>${field('parts', m.uuid, v.parts[m.uuid], 'Parts pour')}<button type="button" class="c-b" data-ta-step="1" data-u="${esc(m.uuid)}" aria-label="Une part de plus pour ${esc(nameOf(m.uuid, l))}">+</button></div>`;
      };
      return `<fieldset class="ta-who"><legend>Pour qui</legend>
        <div class="ta-modes" role="group" aria-label="Comment partager">${[['even', 'Parts égales'], ['parts', 'En parts'], ['euros', 'En montants']].map(([k, t]) => `<button type="button" class="c-chip" data-ta-mode="${k}" aria-pressed="${v.mode === k}">${t}</button>`).join('')}</div>
        ${v.like && !v.own ? `<p class="ta-hint">Comme « ${esc(v.like.desc)} » du ${esc(dayFr(v.like.date))} : ${n(v.like.shares)}.</p>` : ''}
        ${l.members.map(row).join('')}
        ${v.mode === 'euros' ? '<div class="ta-rest" aria-live="polite"></div>' : ''}
        <div class="c-chips ta-short">${v.mode === 'even' && others.length <= 6 ? others.map((u) => `<button type="button" class="c-chip" data-ta-all="${esc(u)}">Tout pour ${esc(nameOf(u, l))}</button>`).join('') : ''}${last ? `<button type="button" class="c-chip" data-ta="last">Comme « ${esc(last.desc)} » du ${esc(dayFr(last.date))}</button>` : ''}</div></fieldset>`;
    }
    const drawWho = () => { box.querySelector('.ta-people').innerHTML = whoHtml(); refresh(); };
    // un bouton du partage : redessiné, le focus revient au même endroit
    function redo(find) { edited(); drawWho(); box.querySelector(find)?.focus({ preventScroll: true }); }
    const at = (attr, u) => `[${attr}="${CSS.escape(u)}"]`;
    function draw(focus) {
      if (st.after) {
        box.innerHTML = `${st.after.html}${st.after.offer ? `<button type="button" class="c-b" data-tri-auto="${esc(st.after.offer.key)}">${st.after.offer.changed ? 'Reprendre l\'ajout automatique' : 'L\'ajouter tout seul chaque mois'}</button>` : ''}<div data-ta-say role="alert"></div><div class="ta-acts">${st.after.undo ? `<button type="button" class="c-b" data-ta-undo="${esc(st.after.undo)}">Annuler</button>` : ''}${st.after.auto ? '<button type="button" class="c-b" data-ta="close">Pas maintenant</button><button type="button" class="c-b main" data-ta="on">L\'ajouter tout seul</button>' : '<button type="button" class="c-b main" data-ta="close">Fermer</button>'}</div>`;
      } else if (st.error) box.innerHTML = `${say(esc(st.error))}<div class="ta-acts"><button type="button" class="c-b" data-ta="retry">Réessayer</button></div>`;
      else if (!st.lists) box.innerHTML = '<div class="c-void" role="status"><span class="c-spin"></span><p>Un instant…</p></div>';
      else if (st.done.length && !st.more) box.innerHTML = `${st.done.map(doneHtml).join('')}<div data-ta-say role="alert"></div><div class="ta-acts"><button type="button" class="c-b text" data-ta="more">En ajouter une autre</button><button type="button" class="c-b main" data-ta="close">Fermer</button></div>`;
      else {
        const { v } = st;
        const opts = `${list() ? '' : '<option value="">Choisir…</option>'}${st.lists.map((l) => `<option value="${esc(l.id)}"${l.id === v.list ? ' selected' : ''}>${esc(l.title)}</option>`).join('')}`;
        box.innerHTML = `<form class="ta-form" autocomplete="off" novalidate>
          <label class="c-fld ta-wide">Tricount<select class="c-in" name="list">${opts}</select></label>
          <label class="c-fld ta-wide">Nom<input class="c-in" name="desc" maxlength="80" value="${esc(v.desc)}"></label>
          <label class="c-fld">Montant payé (€)<input class="c-in" name="amount" inputmode="decimal" maxlength="12" value="${esc(v.amount)}"></label>
          <label class="c-fld">Date<input class="c-in" name="date" type="date" max="${today()}" value="${esc(v.date)}"></label>
          <div class="ta-people ta-wide">${whoHtml()}</div>
          <div class="ta-sum ta-wide" aria-live="polite"></div>
          <div class="ta-wide" data-ta-say role="alert"></div>
          <div class="ta-acts ta-wide"><small>Tout le groupe verra cette ligne.</small><button type="submit" class="c-b main">Ajouter au Tricount</button></div></form>`;
        refresh();
      }
      if (focus) (box.querySelector('[data-ta="close"], .ta-form [name=list]') || box.querySelector('button'))?.focus({ preventScroll: true });
    }
    const put = (html) => { const el = box.querySelector('[data-ta-say]'); if (el) el.innerHTML = html; };
    function edited() { // ce qui ressemblait ne vaut que pour ce qui était tapé
      st.anyway = [];
      put('');
      const go = box.querySelector('[type=submit]');
      if (go) go.textContent = 'Ajouter au Tricount';
    }
    async function load(from) {
      const mine = ++seq;
      st = { from, id: newId(), anyway: [], busy: false };
      draw();
      try {
        const r = await host.get('/api/tricount/write?from=' + encodeURIComponent(from));
        if (mine !== seq) return;
        const { draft } = r;
        Object.assign(st, { from: r.from, lists: r.lists, done: r.done, v: { list: draft.list, desc: draft.desc, amount: draft.amount == null ? '' : Number(draft.amount).toFixed(2).replace('.', ','), date: draft.date, mode: 'even', who: new Set(), parts: {}, euros: {}, own: false } });
        if (!r.lists.length) st.error = r.unset ? 'Dis d\'abord qui tu es dans ton tricount : Réglages, « Tricount ».' : 'Aucun tricount en euros n\'est branché : Réglages, « Tricount ».';
        guess();
      } catch (e) { if (mine !== seq) return; st.error = host.say(e); }
      draw(true);
    }
    // « L'ajouter tout seul chaque mois » : ce qui sera écrit, puis son clic
    async function loadAuto(key) {
      const mine = ++seq;
      st = { from: null, id: null, anyway: [], busy: false };
      draw();
      try {
        const next = await host.get('/api/tricount/auto?key=' + encodeURIComponent(key));
        if (mine !== seq) return;
        st.next = next;
        st.after = { auto: true, html: `<div class="ta-sum"><p>Quand ta banque montrera le prochain prélèvement, Cortex écrira tout seul dans « ${esc(next.title)} » :</p><p><b>${esc(next.desc)}</b>, <b class="c-num">${esc(euro(next.amount))}</b>, payée par toi</p><p>Partage : ${owes(next.people)}</p></div><p class="ta-hint">Puis pareil chaque mois. Si le prix, les membres ou le partage change, rien n'est écrit : Cortex te le demande. Tu peux annuler une ligne pendant 24 h, et arrêter quand tu veux. Tout le groupe voit ces lignes.</p>` };
      } catch (e) { if (mine !== seq) return; st.after = { html: say(esc(host.say(e))) }; }
      draw(true);
    }
    async function turnOn(b) {
      const mine = seq;
      const { next } = st;
      b.disabled = true;
      try {
        await host.post('/api/tricount/auto', { key: next.key, on: true, seen: { desc: next.desc, amount: next.amount, shares: next.shares } });
        host.changed();
        if (mine !== seq) return;
        st.after = { html: say(`<b>C'est allumé.</b> Le prochain : ${esc(next.desc)}, dans « ${esc(next.title)} ». Pour l'arrêter : écran Argent, « Ajouts automatiques ».`, 'check', 'ok') };
        draw(true);
      } catch (e) { b.disabled = false; if (mine === seq) put(say(esc(host.say(e)))); }
    }
    async function send() {
      if (st.busy) return;
      const miss = lack();
      if (miss) { [...box.querySelectorAll('[name]')].find((x) => x.name === miss[0])?.focus(); put(say(esc(miss[2] || `Il manque ${miss[1]}.`))); return; }
      const mine = seq;
      const go = box.querySelector('[type=submit]');
      const set = box.querySelectorAll('.ta-form :is(input, select, button)');
      const body = { id: st.id, from: st.from, list: st.v.list, desc: st.v.desc, amount: amount() / 100, date: st.v.date, shares: shares(), anyway: st.anyway };
      const l = list();
      const label = go.textContent;
      st.busy = true;
      put('');
      go.textContent = 'Envoi…';
      for (const x of set) x.disabled = true;
      const free = () => { st.busy = false; for (const x of set) x.disabled = false; go.textContent = label; };
      try {
        const r = await host.post('/api/tricount/write', body);
        host.changed();
        if (mine !== seq) { host.toast(`« ${r.desc} » ajoutée à « ${r.title} »`, 4000); return; }
        // relue dans Tricount : ce qui y est vraiment, part par part
        const off = l.members.filter((m) => (r.shares[m.uuid] || 0) !== (body.shares[m.uuid] || 0)).map((m) => `${m.uuid === l.me ? 'toi' : esc(m.name)} ${esc(eur(r.shares[m.uuid] || 0))} au lieu de ${esc(eur(body.shares[m.uuid] || 0))}`);
        st.after = { undo: r.undo ? r.uuid : null, offer: r.differs ? null : r.auto, html: say(`<b>${r.already ? 'Elle était déjà arrivée' : 'Ajoutée'} dans « ${esc(r.title)} »</b><br>${esc(r.desc)}, ${esc(euro(r.amount))}, le ${esc(dayFr(r.date))}.<br>${oweHtml(r.shares, l)}`, 'check', 'ok')
          + (r.differs ? say(`<b>Tricount n'a pas gardé ce que tu as tapé.</b> ${off.length ? `Le partage : ${off.join(', ')}. ` : ''}${r.undo ? 'Annule, ou corrige' : 'Corrige'}-la dans l'appli Tricount.`) : '') };
        draw(true);
      } catch (e) {
        if (mine !== seq) { host.toast(host.say(e), 6000); return; }
        free();
        const like = e.data?.maybe || [];
        if (like.length) {
          st.anyway.push(...like.map((x) => x.uuid));
          put(say(`<b>Est-ce la même ?</b> Rien n'est parti.<ul>${like.map((x) => `<li>${esc(x.desc)}, ${x.currency === 'EUR' ? esc(euro(x.amount)) : `${esc(x.amount)} ${esc(x.currency)}`}, le ${esc(dayFr(x.date))}, payée par ${x.payer ? esc(x.payer) : 'toi'}</li>`).join('')}</ul><button type="button" class="c-b" data-ta="close">C'est la même</button>`));
          go.textContent = 'Ajouter quand même';
        } else put(say(esc(host.say(e))));
        box.querySelector('[data-ta-say]').scrollIntoView({ block: 'nearest' });
        go.focus({ preventScroll: true });
      }
    }
    async function undo(b) {
      const mine = seq;
      b.disabled = true;
      try {
        const r = await host.post('/api/tricount/write/undo', { uuid: b.dataset.taUndo });
        host.changed();
        if (mine !== seq) return;
        st.after = { html: say(r.gone ? '<b>Elle n\'était déjà plus dans Tricount.</b>' : '<b>Retirée de Tricount.</b> Les autres lignes n\'ont pas bougé.', 'check', 'ok') };
        draw(true);
      } catch (e) { b.disabled = false; if (mine === seq) put(say(esc(host.say(e)))); }
    }

    box.addEventListener('submit', (e) => { e.preventDefault(); send(); });
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input, select')) e.preventDefault(); });
    box.addEventListener('input', (e) => {
      const { name, value } = e.target;
      if (!st.v || !name) return;
      edited();
      const kind = /^(parts|euros):(.+)$/s.exec(name);
      if (kind) { st.v.own = true; st.v[kind[1]][kind[2]] = value; refresh(); return; }
      if (name === 'who') {
        st.v.own = true;
        if (e.target.checked) st.v.who.add(value); else st.v.who.delete(value);
        refresh();
        return;
      }
      st.v[name] = value;
      if (name === 'list') { st.v.own = false; e.target.querySelector('option[value=""]')?.remove(); }
      if (name === 'list' || (!st.v.own && (name === 'desc' || name === 'amount')) || name === 'desc') { guess(); drawWho(); } else refresh();
    });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.taUndo) { undo(b); return; }
      if (b.dataset.triAuto) { loadAuto(b.dataset.triAuto); return; }
      const { taMode, taAll, taRest, taStep, u } = b.dataset;
      if (taMode) { setMode(taMode); redo(at('data-ta-mode', taMode)); return; }
      if (taAll) { Object.assign(st.v, { mode: 'even', who: new Set([taAll]), own: true }); redo(at('data-ta-all', taAll)); return; }
      if (taRest) { st.v.own = true; st.v.euros[taRest] = typed((shares()[taRest] || 0) + rest()); redo(`[name="euros:${CSS.escape(taRest)}"]`); return; }
      if (taStep) { // 0, ½, 1, 2…
        const n = readPart(st.v.parts[u]) || 0;
        const to = taStep === '1' ? (n < 0.5 ? 0.5 : Math.floor(n) + 1) : n > 1 ? Math.ceil(n) - 1 : n > 0.5 ? 0.5 : 0;
        st.v.own = true;
        st.v.parts[u] = to ? partText(to) : '';
        redo(`[data-ta-step="${taStep}"]${at('data-u', u)}`);
        return;
      }
      const act = b.dataset.ta;
      if (act === 'on') turnOn(b); else if (act === 'close') host.close(); else if (act === 'retry') load(st.from); else if (act === 'more') { st.more = true; draw(true); } else if (act === 'last') { setShares(lastTime().shares); st.v.own = true; redo('[data-ta=last]'); }
    });
    root.document.addEventListener('toggle', (e) => { if (e.target.matches?.('[data-ta-auto]')) unfolded = e.target.open; else if (e.target.matches?.('[data-ta-fold]')) folded = !e.target.open; }, true);
    root.document.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-tri-add], [data-tri-skip], [data-tri-back], [data-tri-undo], [data-tri-auto], [data-tri-stop]');
      if (!b || box.contains(b)) return;
      if (b.dataset.triAuto) { host.show(); loadAuto(b.dataset.triAuto); return; }
      if (b.dataset.triStop) {
        b.disabled = true;
        try { await host.post('/api/tricount/auto', { key: b.dataset.triStop, on: false }); host.toast('Arrêté : Cortex ne l\'ajoute plus tout seul', 4000); host.changed(); } catch (err) { b.disabled = false; host.toast(host.say(err), 6000); }
        return;
      }
      if (b.dataset.triAdd) { host.show(); load(b.dataset.triAdd); return; }
      if (b.dataset.triUndo) { // « Annuler l'ajout », sur la fiche : sans ouvrir la fenêtre
        const was = b.textContent;
        b.disabled = true;
        b.textContent = 'Retrait…';
        try {
          const r = await host.post('/api/tricount/write/undo', { uuid: b.dataset.triUndo });
          host.toast(r.gone ? 'Elle n\'était déjà plus dans Tricount' : 'Retirée de Tricount', 4000);
          host.changed();
        } catch (err) { b.disabled = false; b.textContent = was; host.toast(host.say(err), 6000); }
        return;
      }
      const key = b.dataset.triSkip || b.dataset.triBack;
      const back = Boolean(b.dataset.triBack);
      b.disabled = true;
      try {
        await host.post('/api/tricount/skip', { key, back });
        if (back) skipped.delete(key); else { const d = (host.due() || []).find((x) => x.key === key); if (d) skipped.set(key, d); }
        host.changed();
      } catch (err) { b.disabled = false; host.toast(host.say(err), 4000); }
    });
    return { open: (from) => { host.show(); load(from); } };
  }
  root.CortexTricountAdd = { split, fold, lastOf, ratio, readPart, readCents, button, spot, dueHtml, mount };
})(typeof window !== 'undefined' ? window : globalThis);
