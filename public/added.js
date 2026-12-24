/* What « Ajouter » just did, right next to its box: the home page of the PC (public/dashboard.js) and the view
   Aujourd'hui of the phone (public/m/day.js). A check and what was written (title, day, hours, where), « Annuler », gone by
   itself; a failure has another sign, another title, and stays until the user goes on. Everything is written as text
   (textContent), never as HTML. The role="status" region is always in the page: a screen reader only reads what
   changes in a region it already knows, and the buttons are out of it. Style: public/added.css.
   CortexAdded.event / task / failure: what to say (pure, tested by require); mount(box, { say, home }): the card. */
(function (root) {
  'use strict';
  const T = typeof module === 'object' && module.exports ? require('./task-parse') : root.CortexTasks;
  const STAY = 12000; // a confirmation stays this long: read, and « Annuler » reached
  const AFTER = 4000; // and this long once the mouse or the focus has left it
  const SOON = 6000; // « Ajout annulé »

  // « aujourd'hui », « demain, mercredi 23 décembre », « samedi 26 décembre », the year when it is not this one
  function dayText(ymd, now = new Date()) {
    const d = T.fromYmd(ymd);
    const long = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
    if (ymd === T.ymd(now)) return `aujourd'hui, ${long}`;
    return ymd === T.ymd(T.addDays(now, 1)) ? `demain, ${long}` : long;
  }
  const hour = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const quoted = (s) => `« ${s} »`;

  // reminder: when Cortex will really remind it (POST /api/calendar/event), null: nothing is said
  function event({ title, start, end, calendar, reminder = null }, now = new Date()) {
    const day = T.ymd(new Date(start));
    const lines = [`${dayText(day, now)}, ${hour(start)}${end ? `\u00a0–\u00a0${hour(end)}` : ''}`, `Agenda ${quoted(calendar)}`];
    if (reminder) {
      const on = T.ymd(new Date(reminder));
      lines.push(`Rappel ${on === day ? '' : 'la veille '}à ${hour(reminder)}`);
    }
    return { head: 'Rendez-vous ajouté', title, lines };
  }
  function task(t, now = new Date()) {
    const devoir = t.kind === 'devoir';
    const where = t.project ? `Projet ${quoted(t.project)}` : `Dans ${quoted(t.noteTitle || t.note)}`;
    return {
      head: devoir ? 'Devoir ajouté' : 'Tâche ajoutée', title: t.text,
      lines: [t.due ? `${devoir ? 'pour ' : ''}${dayText(t.due, now)}` : 'sans date', devoir && t.subject, t.important && 'important', where].filter(Boolean),
    };
  }
  // sure: Cortex refused, nothing was written; else its answer was lost on the way, and the item may be there
  function failure(e, { where = 'ta liste' } = {}) {
    const sure = e.status >= 400 && e.status < 500 && !(e.retry || e.data?.retry);
    return sure ? { head: 'Pas ajouté', title: '', lines: [e.message] }
      : { head: 'Ajout non confirmé', title: '', lines: [e.message, `Regarde ${where} avant de réessayer.`] };
  }

  const ICONS = { ok: 'm5.5 12.5 4 4 9-10', bad: 'M12 6.5v7M12 17v.5', wait: 'M12 7v5l3 2' };
  // box: an empty element next to the field. say(text): the message of the page, when the card is not what is on
  // screen (another view, another add meanwhile). home(): the field, given the focus back when the card closes with it.
  function mount(box, { say = () => {}, home = () => null } = {}) {
    const doc = box.ownerDocument;
    const el = (tag, cls, text) => { const x = doc.createElement(tag); if (cls) x.className = cls; if (text) x.textContent = text; return x; };
    box.classList.add('added');
    const sign = el('span', 'added-ic');
    sign.setAttribute('aria-hidden', 'true');
    const text = el('div', 'added-tx');
    text.setAttribute('role', 'status');
    text.setAttribute('aria-atomic', 'true');
    const undoBtn = el('button', 'added-undo', 'Annuler');
    const closeBtn = el('button', 'added-x', '×');
    closeBtn.setAttribute('aria-label', 'Fermer ce message');
    for (const b of [undoBtn, closeBtn]) { b.type = 'button'; b.hidden = true; }
    box.replaceChildren(sign, text, undoBtn, closeBtn);
    let seq = 0; let timer = 0; let stay = 0; let undo = null; let undone = ''; let over = false; let busy = false;

    const titleNow = () => text.querySelector('.added-t')?.textContent || '';
    const held = () => over || busy || box.contains(doc.activeElement);
    const free = () => { busy = false; undoBtn.removeAttribute('aria-disabled'); };
    function arm(ms) {
      clearTimeout(timer);
      if (stay) timer = setTimeout(() => (held() || doc.hidden ? arm(AFTER) : close()), ms);
    }
    function show(state, v, { ms = 0, onUndo = null } = {}) { // v.undone : ce qui est dit après « Annuler », si ce n'est pas un ajout
      const had = box.contains(doc.activeElement);
      seq++;
      stay = ms; undo = onUndo; undone = v.undone || undone;
      box.dataset.state = state;
      sign.innerHTML = `<svg viewBox="0 0 24 24"><path d="${ICONS[state]}"/></svg>`;
      const head = el('b', 'added-h', v.head);
      const parts = [head];
      if (v.title) parts.push(doc.createTextNode(' '), el('span', 'added-t', v.title));
      if (v.lines?.length) parts.push(el('span', 'added-l', v.lines.join(' · ')));
      text.replaceChildren(...parts);
      undoBtn.hidden = !undo; undoBtn.textContent = 'Annuler'; free();
      closeBtn.hidden = state === 'wait';
      box.classList.remove('show');
      void box.offsetWidth; // the entrance plays again for a second add
      box.classList.add('show');
      if (had && !box.contains(doc.activeElement)) home()?.focus();
      arm(ms);
    }
    function close() {
      const had = box.contains(doc.activeElement);
      clearTimeout(timer);
      seq++;
      stay = 0; undo = null; over = false;
      box.classList.remove('show');
      delete box.dataset.state;
      sign.replaceChildren(); text.replaceChildren();
      undoBtn.hidden = closeBtn.hidden = true; free();
      if (had) home()?.focus();
    }
    undoBtn.addEventListener('click', async () => {
      if (!undo || busy) return;
      const mine = seq; const run = undo; const what = titleNow(); const back = undone || 'Ajout annulé';
      busy = true; undoBtn.setAttribute('aria-disabled', 'true'); undoBtn.textContent = 'Annulation…'; // not disabled: the focus would be lost
      let err = null;
      try { await run(); } catch (e) { err = e; }
      const v = err ? { head: 'Pas annulé', title: what, lines: [err.message] } : { head: back, title: what, lines: [] };
      if (mine !== seq) return say(`${v.head} : ${[what, ...v.lines].filter(Boolean).join(' · ')}`); // another add is on the card
      // gone or changed meanwhile: trying again would not help
      if (err) show('bad', v, { onUndo: err.status === 404 || err.status === 409 ? null : run }); else show('ok', v, { ms: SOON });
    });
    closeBtn.addEventListener('click', close);
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    box.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') { over = true; clearTimeout(timer); } });
    box.addEventListener('pointerleave', () => { over = false; arm(AFTER); });
    box.addEventListener('focusin', () => clearTimeout(timer));
    box.addEventListener('focusout', () => setTimeout(() => { if (!held()) arm(AFTER); }));
    return {
      done: (v, onUndo = null) => { undone = ''; show('ok', v, { ms: STAY, onUndo }); },
      wait: (head) => show('wait', { head }),
      fail: (v) => show('bad', v),
      close,
      state: () => box.dataset.state || null,
    };
  }

  const api = { event, task, failure, dayText, mount };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexAdded = api;
})(typeof self !== 'undefined' ? self : this);
