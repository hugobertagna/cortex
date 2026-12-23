// « Ajouter au Tricount » : une dépense qu'il a payée, écrite dans un de ses tricounts au clic (POST /api/tricount/write,
// lib/tricount-write.js). La même fenêtre sur le PC (public/app/tricount.js) et le téléphone (public/m/tricount.js) ; styles
// dans public/css/tricount.css. Partagé avec le serveur et les tests par require : split, fold, lastOf.
// - Ouverte par tout bouton [data-tri-add="bank:<réf>" | "spend:<id>" | "due:<clé>"] ; `button(from)` le dessine.
// - Remplie d'après la dernière dépense du même nom dans ce tricount ; un résumé, puis un seul bouton. Entrée n'envoie jamais.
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
  /** La dernière dépense de ce nom (names : la plus récente d'abord) */
  const lastOf = (names, desc) => { const f = fold(desc); return (f && names.find((n) => fold(n.desc) === f)) || null; };
  if (typeof module === 'object' && module.exports) { module.exports = { split, fold, lastOf }; return; }

  const { esc, euro } = root.CortexSpending;
  const { icon } = root.CortexIcons;
  const { readAmount } = root.CortexSpendParse;
  const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const dayFr = (d) => { const [y, m, j] = d.split('-').map(Number); return new Date(y, m - 1, j, 12).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', ...(y === new Date().getFullYear() ? {} : { year: 'numeric' }) }).replace(/^1 /, '1er '); };
  const eur = (c) => euro(c / 100);
  const say = (html, ico = 'warn', cls = 'bad') => `<div class="c-say ${cls}">${icon(ico)}<div class="c-grow">${html}</div></div>`;
  const even = (shares) => { const v = Object.values(shares); return Math.max(...v) - Math.min(...v) <= 1; };

  const button = (from) => `<button type="button" class="c-b text ta-open" data-tri-add="${esc(from)}">${icon('plus')}Ajouter au Tricount</button>`;
  const skipped = new Map(); // ignorées à l'instant : « Remettre » reste là jusqu'au rechargement
  /** « À noter dans Tricount », en haut de « Mon compte ». due : `due` de GET /api/tricount */
  function dueHtml(due) {
    const list = [...(due || []).filter((d) => !skipped.has(d.key)).map((d) => ({ d })), ...[...skipped.values()].map((d) => ({ d, off: true }))].sort((a, b) => b.d.date.localeCompare(a.d.date));
    if (!list.length) return '';
    return `<section class="ta-due" aria-label="À noter dans Tricount"><h3>À noter dans Tricount</h3>${list.map(({ d, off }) => `<div class="ta-row${off ? ' off' : ''}"><div class="c-grow"><b>${esc(d.desc)}</b> <span class="c-num">${esc(euro(d.amount))}</span><small>${off ? 'Ignorée pour ce mois' : `Débitée le ${esc(dayFr(d.date))}, pas encore dans « ${esc(d.title)} »`}</small></div>
      ${off ? `<button type="button" class="c-b text" data-tri-back="${esc(d.key)}">Remettre</button>` : `<button type="button" class="c-b" data-tri-add="due:${esc(d.key)}" aria-label="Noter ${esc(d.desc)} dans Tricount">Noter</button><button type="button" class="c-b text" data-tri-skip="${esc(d.key)}" aria-label="Ignorer ${esc(d.desc)} pour ce mois">Ignorer</button>`}</div>`).join('')}</section>`;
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
    const weights = () => { const l = list(); return l ? Object.fromEntries(l.members.filter((m) => st.v.who.has(m.uuid)).map((m) => [m.uuid, st.v.last ? st.v.last[m.uuid] : 1])) : {}; };
    const shares = () => { const l = list(); return l ? split(amount(), weights(), [l.me, ...l.members.map((m) => m.uuid).filter((u) => u !== l.me)]) : {}; };
    const today = () => root.CortexSpendParse.ymd(new Date());

    // pour qui : comme la dernière du même nom, sinon tout le monde ; plus rien ne change ce qu'il a coché lui-même
    function guess() {
      const l = list();
      if (!l || st.v.own) return;
      const last = lastOf(l.names, st.v.desc);
      const known = last && Object.keys(last.shares).filter((u) => l.members.some((m) => m.uuid === u));
      const ok = known?.length && known.length === Object.keys(last.shares).length;
      st.v.who = new Set(ok ? known : l.members.map((m) => m.uuid));
      st.v.last = ok && !even(last.shares) ? last.shares : null;
      st.v.like = ok ? last : null;
    }
    function lack() {
      if (!list()) return ['list', 'le tricount'];
      if (!st.v.desc.trim()) return ['desc', 'le nom'];
      if (!amount()) return ['amount', 'le montant'];
      if (!st.v.date) return ['date', 'la date'];
      return st.v.who.size ? null : ['who', 'pour qui elle est'];
    }
    function sumHtml() {
      const miss = lack();
      if (miss) return `<p>Il manque ${miss[1]}.</p>`;
      const l = list();
      const part = shares();
      const owe = l.members.filter((m) => m.uuid !== l.me && part[m.uuid]);
      return `<p>Dans « ${esc(l.title)} » : <b>${esc(st.v.desc.trim())}</b>, <b>${esc(eur(amount()))}</b>, payé par toi le ${esc(dayFr(st.v.date))}.</p>
        <p>${owe.length ? `${owe.map((m) => `${esc(m.name)} te doit ${esc(eur(part[m.uuid]))}`).join(', ')}. ` : 'Personne ne te doit rien. '}Ta part : ${esc(eur(part[l.me] || 0))}.</p>`;
    }
    // ce qui se calcule, sans toucher aux champs où il tape
    function refresh() {
      const part = shares();
      for (const el of box.querySelectorAll('[data-ta-part]')) el.textContent = part[el.dataset.taPart] ? eur(part[el.dataset.taPart]) : '';
      const sum = box.querySelector('.ta-sum');
      if (sum) sum.innerHTML = sumHtml();
    }
    const doneHtml = (d) => say(`<b>Déjà dans « ${esc(d.title)} »</b><br>${esc(d.desc)}, ${esc(euro(d.amount))}, le ${esc(dayFr(d.date))}.${d.undo ? ` <button type="button" class="c-b text" data-ta-undo="${esc(d.uuid)}">Annuler cet ajout</button>` : ''}`, 'check', 'ok');
    function whoHtml() {
      const l = list();
      if (!l) return '';
      return `<fieldset class="ta-who"><legend>Pour qui</legend>${l.members.map((m) => `<label><input class="c-ck" type="checkbox" name="who" value="${esc(m.uuid)}"${st.v.who.has(m.uuid) ? ' checked' : ''}><span class="c-grow">${m.uuid === l.me ? 'Toi' : esc(m.name)}</span><span class="c-num" data-ta-part="${esc(m.uuid)}"></span></label>`).join('')}
        ${st.v.like ? `<p class="ta-hint">Comme « ${esc(st.v.like.desc)} » du ${esc(dayFr(st.v.like.date))}.${st.v.last ? ' <button type="button" class="c-b text" data-ta="even">Parts égales</button>' : ''}</p>` : ''}</fieldset>`;
    }
    const drawWho = () => { box.querySelector('.ta-people').innerHTML = whoHtml(); refresh(); };
    function draw(focus) {
      if (st.after) {
        box.innerHTML = `${st.after.html}<div data-ta-say role="alert"></div><div class="ta-acts">${st.after.undo ? `<button type="button" class="c-b" data-ta-undo="${esc(st.after.undo)}">Annuler</button>` : ''}<button type="button" class="c-b main" data-ta="close">Fermer</button></div>`;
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
        Object.assign(st, { from: r.from, lists: r.lists, done: r.done, v: { list: draft.list, desc: draft.desc, amount: draft.amount == null ? '' : Number(draft.amount).toFixed(2).replace('.', ','), date: draft.date, who: new Set(), last: null, own: false } });
        if (!r.lists.length) st.error = r.unset ? 'Dis d\'abord qui tu es dans ton tricount : Réglages, « Tricount ».' : 'Aucun tricount en euros n\'est branché : Réglages, « Tricount ».';
        guess();
      } catch (e) { if (mine !== seq) return; st.error = host.say(e); }
      draw(true);
    }
    async function send() {
      if (st.busy) return;
      const miss = lack();
      if (miss) { box.querySelector(`[name="${miss[0]}"]`)?.focus(); put(say(`Il manque ${miss[1]}.`)); return; }
      const mine = seq;
      const go = box.querySelector('[type=submit]');
      const set = box.querySelectorAll('.ta-form :is(input, select, button)');
      const body = { id: st.id, from: st.from, list: st.v.list, desc: st.v.desc, amount: amount() / 100, date: st.v.date, weights: weights(), anyway: st.anyway };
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
        st.after = { undo: r.undo ? r.uuid : null, html: say(`<b>${r.already ? 'Elle était déjà arrivée' : 'Ajoutée'} dans « ${esc(r.title)} »</b><br>${esc(r.desc)}, ${esc(euro(r.amount))}, le ${esc(dayFr(r.date))}.${r.differs ? '<br>Ce n\'est pas ce que tu viens de taper : corrige-la dans l\'appli Tricount.' : ''}`, 'check', 'ok') };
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
      if (name === 'who') {
        st.v.own = true;
        if (e.target.checked) st.v.who.add(value); else st.v.who.delete(value);
        if (st.v.last && !st.v.last[value]) st.v.last = null; // quelqu'un de plus que la dernière fois : parts égales
        refresh();
        return;
      }
      st.v[name] = value;
      if (name === 'list') { st.v.own = false; e.target.querySelector('option[value=""]')?.remove(); }
      if (name === 'list' || (name === 'desc' && !st.v.own)) { guess(); drawWho(); } else refresh();
    });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.taUndo) { undo(b); return; }
      const act = b.dataset.ta;
      if (act === 'close') host.close(); else if (act === 'retry') load(st.from); else if (act === 'more') { st.more = true; draw(true); } else if (act === 'even') { Object.assign(st.v, { last: null, own: true }); edited(); drawWho(); box.querySelector('[name=who]').focus(); }
    });
    root.document.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-tri-add], [data-tri-skip], [data-tri-back]');
      if (!b) return;
      if (b.dataset.triAdd) { host.show(); load(b.dataset.triAdd); return; }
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
  root.CortexTricountAdd = { split, fold, lastOf, button, dueHtml, mount };
})(typeof window !== 'undefined' ? window : globalThis);
