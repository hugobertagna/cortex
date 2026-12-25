// La pile (docs/refonte/DESIGN.md, « À valider et Dépenses ») : une carte à la fois, « 1 sur 15 », la suivante arrive
// quand celle-ci est traitée. Un clic = une carte : aucun « tout envoyer » ici (plusieurs : public/spend-batch.js), et le focus revient sur la carte, jamais sur le
// bouton de la suivante (Entrée deux fois de suite n'en envoie pas deux). Styles : public/css/components.css.
//
//   CortexPile.mount(box, { items, key, card(item), main(item, at), skip(item, at), acts, empty }) → { set(items), next(), prev() }
//     key(item) → son nom, stable ; card(item) → le contenu de la carte, HTML déjà échappé par l'appelant ou élément ;
//     ses boutons : data-main et data-skip ; data-pile-hold : un choix ouvert, la carte n'est pas redessinée ; data-pile-say : la place des erreurs (sinon en bas de la carte) ;
//     acts : { nom: fn(item, at) }, d'autres boutons [data-pile-act="nom"] qui font partir la carte (« C'est la même »,
//     « Brouillon ») ; at = { el: la carte, button: le bouton cliqué, s'il y en a un } ;
//     main et skip rendent (ou promettent) ce qui est dit de la carte partie (« Boulanger : ajoutée »), ou
//     { said, undo } pour offrir « Annuler », ou false : la carte reste. Un échec reste sur la carte, avec sa raison ;
//     empty : HTML (échappé) montré quand il n'y a plus rien, ou fonction qui le rend ; hint : la phrase du haut au
//     départ ; onShow(item) : la carte à l'écran a changé (la liste à côté la suit). go(clé) : montre cette carte.
//     went(item) : une carte en échec n'est plus dans la liste relue. Ce qu'elle est devenue (« Orline : ajoutée »), dit à sa
//     place sans montrer la suivante ; null, on ne sait pas : elle reste, avec sa raison.
//   Ce qui vient d'arriver à l'écran (`hold`, .c-new) ne prend aucun geste qui écrit ou décide pendant HOLD ms : un second
//   appui au même endroit n'envoie jamais une carte qu'on n'a pas lue. Lire, écrire dans un champ et défiler restent possibles.
//   Clavier, hors d'un champ : ← → d'une carte à l'autre, I ignore ; Entrée et Espace sur les boutons.
(function (root) {
  'use strict';
  const { icon } = root.CortexIcons;
  const LEAVE = 320; // c-gok, public/css/components.css
  const HOLD = 700;

  /** el vient d'arriver, ou de changer sous le doigt : ses boutons attendent un peu (aussi public/spend-lots.js et spend-batch.js) */
  function hold(el) {
    if (!el) return;
    clearTimeout(el.cHold);
    el.classList.add('c-new');
    el.cHold = setTimeout(() => el.classList.remove('c-new'), HOLD);
  }
  // le doigt et la souris passent à côté (css/components.css) ; le clavier, et ce qui passerait quand même, s'arrêtent ici
  root.document?.addEventListener('click', (e) => {
    if (!e.target.closest?.('.c-new') || !e.target.closest('button, a, summary, select, [type=checkbox], [type=radio]')) return;
    if (e.target.closest('[data-pv=hold]')) return; // « Annuler l'envoi » d'un mail n'attend jamais
    e.preventDefault();
    e.stopPropagation();
  }, true);

  function mount(box, { items = [], key = (x) => x.id, card, main, skip = null, acts = {}, empty = '', hint = '', onShow = () => {}, went = () => 'C\'est déjà fait', word = '', extra = () => false }) {
    const doc = box.ownerDocument;
    let list = [];
    let at = 0;
    let busy = false;
    let undo = null;
    let want = null; // the card asked for while another one leaves
    let said = hint;
    let touched = false; // something typed in this card: a refresh does not erase it
    let shown = null; // { key, json }
    let kept = null; // { it, until } brought back by « Annuler »: stays while a list read just before does not have it yet
    let stuck = null; // { it, text } : son geste a échoué, et la raison est à l'écran
    let ended = null; // ce qu'est devenue une carte en échec, montré à sa place ; la suivante attend « Continuer »
    const gone = new Set(); // done here, maybe still in a list read just before
    const calm = () => root.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    box.innerHTML = `<div class="c-pos"><span class="c-num" data-n></span><span class="c-grow c-cut" data-said role="status"></span><button type="button" class="c-b text" data-undo hidden>Annuler</button>`
      + `<button type="button" class="c-ib" data-prev aria-label="Carte précédente">${icon('left')}</button><button type="button" class="c-ib" data-next aria-label="Carte suivante">${icon('right')}</button></div>`
      + '<div class="c-pile"><div class="under"></div><div class="c-card" tabindex="-1" role="group"></div></div><div class="c-pile-none"></div>';
    const $ = (s) => box.querySelector(s);
    const pos = $('.c-pos');
    const pile = $('.c-pile');
    const none = $('.c-pile-none');
    let el = $('.c-card');
    const cur = () => list[at] || null;

    function head() {
      const asks = list.filter((x) => !extra(x)); // une carte montrée sans être une question ne compte pas
      const n = asks.indexOf(cur()) + 1;
      $('[data-n]').textContent = n ? `${word}${n} sur ${asks.length}` : '';
      $('[data-n]').hidden = !n || Boolean(ended);
      if ($('[data-said]').textContent !== said) $('[data-said]').textContent = said;
      $('[data-undo]').hidden = !undo;
      // not disabled: the focus would be lost at the last card
      for (const [s, off] of [['[data-prev]', at <= 0], ['[data-next]', at >= list.length - 1]]) { $(s).setAttribute('aria-disabled', String(off)); $(s).hidden = !list.length; }
      pos.hidden = list.length < (hint ? 1 : 2) && (!said || said === hint) && !undo; // sans phrase, « 1 sur 1 » ne dit rien
      pile.querySelector('.under').hidden = ended ? !list.length : at >= list.length - 1;
    }
    // come: from = the card had the focus, the new one takes it
    function draw({ come = false, focus = false } = {}) {
      const it = ended ? null : cur();
      const some = Boolean(it || ended);
      pile.hidden = !some;
      none.hidden = some;
      none.innerHTML = some ? '' : (typeof empty === 'function' ? empty() : empty);
      head();
      if (!some) { shown = null; el.replaceChildren(); if (focus) { none.tabIndex = -1; none.focus(); } onShow(null); return; }
      const fresh = el.cloneNode(false);
      fresh.className = `c-card${come && !calm() ? ' c-come' : ''}`;
      fresh.removeAttribute('aria-busy');
      fresh.setAttribute('aria-label', ended ? 'Déjà fait' : `Carte ${at + 1} sur ${list.length}`);
      const inside = ended ? `<div class="c-void">${icon('check')}<b data-ended></b><p>La réponse s'était perdue en route. C'est fait, une seule fois.</p><button type="button" class="c-b" data-pile-on>Continuer</button></div>` : card(it);
      if (typeof inside === 'string') fresh.innerHTML = inside; else fresh.append(inside);
      el.replaceWith(fresh);
      el = fresh;
      hold(el);
      touched = false;
      if (ended) el.querySelector('[data-ended]').textContent = ended;
      shown = ended ? null : { key: String(key(it)), json: JSON.stringify(it) };
      if (focus) el.focus({ preventScroll: false });
      onShow(it);
    }
    function move(to) {
      if (busy || to < 0 || to >= list.length || (to === at && !ended)) return false;
      const inside = el.contains(doc.activeElement);
      stuck = ended = null;
      at = to;
      draw({ come: true, focus: inside });
      return true;
    }
    const same = (a, b) => String(key(a)) === String(key(b));
    // « Continuer » : la suivante, ou plus rien
    function on(focus = true) { ended = undo = null; said = ''; draw({ come: true, focus }); }
    function warn(text) {
      let p = el.querySelector('[data-pile-say]');
      if (!p) { p = doc.createElement('div'); p.dataset.pileSay = ''; el.append(p); }
      p.setAttribute('role', 'alert');
      p.innerHTML = `<div class="c-say bad">${icon('warn')}<div class="c-grow"></div></div>`;
      p.querySelector('.c-grow').textContent = text;
    }
    async function act(run, way, button = null) {
      const it = cur();
      if (busy || !it || !run || ended) return;
      const mine = el;
      busy = true; want = null; stuck = null;
      const had = box.contains(doc.activeElement);
      const buttons = [...mine.querySelectorAll('[data-main], [data-skip], [data-pile-act]')].filter((b) => !b.disabled);
      mine.setAttribute('aria-busy', 'true');
      for (const b of buttons) b.disabled = true;
      mine.querySelector('[data-pile-say]')?.replaceChildren();
      let out; let err = null;
      try { out = await run(it, { el: mine, button }); } catch (e) { err = e; }
      if (err && !list.some((x) => same(x, it))) { // la liste relue pendant l'envoi ne l'a plus : la réponse seule s'est perdue
        const text = went(it);
        if (text == null) { list.splice(Math.min(at, list.length), 0, it); at = Math.min(at, list.length - 1); } else { out = typeof text === 'string' ? { said: text } : text; err = null; }
      }
      if (err || out === false) {
        busy = false;
        mine.removeAttribute('aria-busy');
        for (const b of buttons) b.disabled = false;
        if (out === false && !list.some((x) => same(x, it))) { draw({ focus: had }); return; } // partie ailleurs entre-temps
        hold(mine); // ce que disent ses boutons a pu changer (« Non, l'ajouter »)
        if (err) { stuck = { it, text: err.message || 'Rien n\'est parti. Réessaie.' }; warn(stuck.text); }
        if (had && !mine.contains(doc.activeElement)) mine.focus();
        return;
      }
      const res = out && typeof out === 'object' ? out : { said: out };
      gone.add(String(key(it)));
      if (kept && key(kept.it) === key(it)) kept = null;
      if (!calm()) { mine.classList.remove('c-come'); mine.classList.add(way); await new Promise((r) => setTimeout(r, LEAVE)); }
      busy = false;
      const i = list.findIndex((x) => key(x) === key(it)); // the list may have been read again meanwhile
      if (i >= 0) list.splice(i, 1);
      at = Math.max(0, Math.min(i >= 0 ? i : at, list.length - 1));
      said = String(res.said || '');
      const w = want === null ? -1 : list.findIndex((x) => String(key(x)) === want);
      if (w >= 0) at = w;
      undo = typeof res.undo === 'function' ? { it, at: i, run: res.undo } : null;
      draw({ come: true, focus: had });
      return true; // pas `gone` : la liste relue pendant son départ l'a déjà oubliée
    }
    async function back() {
      const u = undo;
      if (!u || busy) return;
      busy = true; want = null; stuck = ended = null;
      try { await u.run(); } catch (e) { busy = false; said = e.message; head(); return; }
      busy = false;
      undo = null; said = '';
      gone.delete(String(key(u.it)));
      if (!list.some((x) => key(x) === key(u.it))) list.splice(Math.max(0, Math.min(u.at, list.length)), 0, u.it);
      at = list.findIndex((x) => String(key(x)) === (want ?? String(key(u.it)))); // une autre demandée entre-temps : elle
      if (at < 0) at = list.findIndex((x) => key(x) === key(u.it));
      kept = { it: u.it, until: Date.now() + 5000 };
      draw({ come: true, focus: true });
    }

    /** Une liste relue : la carte à l'écran reste à l'écran tant qu'elle y est, avec ce qui y est tapé. */
    function set(next) {
      const keys = new Set(next.map((x) => String(key(x))));
      for (const k of gone) if (!keys.has(k)) gone.delete(k); // gone from the server too: it may come back later
      const was = cur() && String(key(cur()));
      list = next.filter((x) => !gone.has(String(key(x))));
      if (kept && (Date.now() > kept.until || list.some((x) => key(x) === key(kept.it)))) kept = null;
      if (kept) list.splice(Math.min(at, list.length), 0, kept.it);
      const lost = stuck && !busy && !list.some((x) => same(x, stuck.it));
      if (lost) {
        const text = went(stuck.it);
        if (text == null) list.splice(Math.min(at, list.length), 0, stuck.it); else {
          const { said: now, undo: run } = typeof text === 'string' ? { said: text } : text;
          undo = typeof run === 'function' ? { it: stuck.it, at, run } : null;
          ended = said = now; stuck = null;
        }
      }
      const i = was === null ? 0 : list.findIndex((x) => String(key(x)) === was);
      at = i >= 0 ? i : Math.max(0, Math.min(at, list.length - 1));
      if (busy) return; // drawn when the card has left
      if (ended && !(lost && ended)) { head(); return; }
      const it = cur();
      if (!ended && it && shown?.key === String(key(it)) && (touched || el.querySelector('[data-pile-hold]') || shown.json === JSON.stringify(it))) { head(); el.setAttribute('aria-label', `Carte ${at + 1} sur ${list.length}`); return; }
      draw({ focus: box.contains(doc.activeElement) });
      if (stuck && !ended) warn(stuck.text); // relue après l'échec : la raison reste
    }

    box.addEventListener('input', () => { touched = true; });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.matches('[aria-expanded]')) touched = true; // un champ ouvert : une relecture ne le referme pas
      if (b.matches('[data-main]')) act(main, 'c-go-ok', b);
      else if (b.matches('[data-skip]')) act(skip, 'c-go-no', b);
      else if (b.matches('[data-pile-act]')) act(acts[b.dataset.pileAct], 'c-go-ok', b);
      else if (b.matches('[data-pile-on]')) on();
      else if (b.matches('[data-prev]')) move(at - 1);
      else if (b.matches('[data-next]')) move(ended ? at : at + 1);
      else if (b.matches('[data-undo]')) back();
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.repeat) { e.preventDefault(); return; } // held down: one card
      if (e.ctrlKey || e.altKey || e.metaKey || e.target.matches('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); move(at + (e.key === 'ArrowLeft' ? -1 : ended ? 0 : 1)); } else if (e.key.toLowerCase() === 'i' && !e.repeat && skip && !el.classList.contains('c-new') && el.querySelector('[data-skip]')) { e.preventDefault(); act(skip, 'c-go-no'); }
    });

    set(items);
    return {
      set,
      key: () => (cur() ? String(key(cur())) : null),
      /** La carte où quelque chose est commencé (tapé, ouvert), ou null : elle ne part pas dans un lot */
      begun: () => (cur() && (touched || stuck || el.querySelector('[data-pile-hold]')) ? String(key(cur())) : null),
      next: () => move(at + 1),
      prev: () => move(at - 1),
      /** « Ajouter » d'une ligne de liste : le bouton principal de cette carte, comme si on l'avait touché → true si elle est partie */
      async press(k) {
        if (busy || !cur()) return false;
        if ((ended || String(key(cur())) !== String(k)) && !move(list.findIndex((x) => String(key(x)) === String(k)))) return false;
        const b = el.querySelector('[data-main]');
        if (!b) return false;
        return Boolean(await act(main, 'c-go-ok', b));
      },
      /** Annulée ailleurs que par « Annuler » d'ici (un bandeau) : la carte revient avec la liste */
      free(k) {
        gone.delete(String(k));
        if (undo && String(key(undo.it)) === String(k)) { undo = null; said = ''; head(); }
      },
      busy: () => busy,
      /** La pile vient d'apparaître (une page ouverte, un autre onglet) : sa carte aussi */
      hold: () => hold(el),
      /** On regarde autre chose : une carte en échec ne retient plus la pile */
      leave() { stuck = null; if (ended) on(false); },
      go: (k) => (busy ? Boolean(want = String(k)) : move(list.findIndex((x) => String(key(x)) === String(k)))),
    };
  }

  root.CortexPile = { mount, hold };
})(window);
