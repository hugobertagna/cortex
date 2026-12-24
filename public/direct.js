// Ce que l'assistant vient de faire tout de suite, sous sa réponse : « Annuler », « Modifier » (ou « Ouvrir » une note) ;
// et la seule question de Cortex quand il manque quelque chose, avec ses réponses à toucher (lib/direct-run.js, qui décide
// et écrit). Le même sur le PC (public/app/actions.js) et le téléphone (public/m/chat.js). Tout est échappé.
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const WAITS = [0, 700, 1500, 3000]; // ms between two readings of what became of a click without an answer
  const mins = (hm) => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + m; };
  const hm = (n) => { const x = ((n % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
  const field = (label, name, value, type = 'text') => `<label class="c-fld">${label}<input class="c-in" type="${type}" name="${name}" value="${esc(value)}"></label>`;

  const askHtml = (q) => (q ? `<div class="dr-ask" role="group" aria-label="${esc(q.text)}">${q.choices.map((c) => `<button type="button" class="c-b" data-dr-say="${esc(c.label)}">${esc(c.label)}${c.hint ? `<small>${esc(c.hint)}</small>` : ''}</button>`).join('')}</div>` : '');
  function formHtml(e) {
    const v = e.edit;
    if (e.type === 'task') return `${field('Tâche', 'title', v.title)}${field('Pour quand', 'day', v.day, 'date')}`;
    return `${field('Titre', 'title', v.title)}<label class="dr-all"><input type="checkbox" class="c-ck" name="allDay"${v.allDay ? ' checked' : ''}>Toute la journée</label>
      <div class="dr-when">${field('Jour', 'day', v.day, 'date')}<div class="dr-hours"${v.allDay ? ' hidden' : ''}>${field('Début', 'start', v.start || '12:00', 'time')}${field('Fin', 'end', v.end || '13:00', 'time')}</div></div>${field('Lieu', 'place', v.place)}`;
  }
  // several things done by one answer: each says which one it is
  // a remark on its date: the other days, to touch (« Garder vendredi 25 », « Lundi 28 »)
  const daysHtml = (e) => (e.days ? `<div class="dr-ask" role="group" aria-label="Quel jour pour ${esc(e.title)} ?">${e.days.map((d) => `<button type="button" class="c-b" data-dr="day" data-day="${esc(d.day)}">${esc(d.label)}</button>`).join('')}</div>` : '');
  const rowHtml = (e, line) => `<div class="dr-row" data-dr-id="${esc(e.id)}">${line || e.edited ? `<p class="dr-line">${esc(e.line)}</p>` : ''}${e.before ? `<p class="dr-was">Avant : ${esc(e.before)}</p>` : ''}${daysHtml(e)}
    <div class="dr-acts"><button type="button" class="c-b" data-dr="undo" aria-label="Annuler : ${esc(e.title)}">Annuler</button>${e.edit ? `<button type="button" class="c-b" data-dr="edit" aria-expanded="false" aria-label="Modifier : ${esc(e.title)}">Modifier</button>` : e.note ? `<button type="button" class="c-b" data-dr="open" aria-label="Ouvrir : ${esc(e.title)}">Ouvrir</button>` : ''}</div></div>`;

  /**
   * h: { post(path, body), say(error) -> text, send(text): the user's own answer, open(note id), changed(),
   * reader(): a function that reads this conversation's { done, undone } again (/api/actions),
   * answer(): the text of the last answer on screen, null while it is being written }
   */
  function mount(box, h) {
    box.classList.add('dr');
    box.innerHTML = '<div data-dr-ask></div><div data-dr-done></div><div class="dr-say" role="status"></div>';
    const [ask, done, say] = box.children;
    let now = { done: [], ask: null };
    let shown = '';
    // an answer cut off did not say what was done: it is said here
    const bare = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    const unsaid = (e) => { const a = h.answer?.(); return typeof a === 'string' && !bare(a).includes(bare(e.line)); };
    const draw = () => {
      const a = askHtml(now.ask);
      if (ask.dataset.id !== (now.ask?.id || '')) { ask.dataset.id = now.ask?.id || ''; ask.innerHTML = a; }
      const key = JSON.stringify(now.done.map((e) => [e.id, e.line, e.edited, e.days, unsaid(e)]));
      // a form being filled in stays as it is: only what is done elsewhere redraws
      if (key !== shown && !(done.querySelector('form') && now.done.some((e) => e.id === done.querySelector('form').closest('[data-dr-id]').dataset.drId && !e.changed))) { shown = key; done.innerHTML = now.done.map((e) => rowHtml(e, now.done.length > 1 || unsaid(e))).join(''); }
      box.hidden = !now.ask && !now.done.length && !say.textContent;
    };
    const tell = (text) => { say.textContent = text; box.hidden = !text && !now.ask && !now.done.length; };
    const shut = (row, focus) => { row.querySelector('form')?.remove(); const b = row.querySelector('[data-dr="edit"]'); b?.setAttribute('aria-expanded', 'false'); if (focus) b?.focus(); shown = ''; draw(); };

    // no clear answer (the network cut, Cortex restarting): what really happened is read again. -> { undone: line } |
    // { entry } still there | null: Cortex does not say
    const unclear = (e) => !e.status || e.status >= 500 || e.status === 404;
    async function look(read, id) {
      let entry = null;
      for (const wait of WAITS) {
        await new Promise((r) => setTimeout(r, wait));
        const v = await read().catch(() => null);
        const gone = v?.undone?.find((x) => x.id === id);
        if (gone) return { undone: gone.line };
        entry = v?.done?.find((x) => x.id === id) || null;
        if (entry && !entry.busy) return { entry };
      }
      return null;
    }
    const drop = (e, line) => {
      now = { ...now, done: now.done.filter((x) => x.id !== e.id) };
      shown = ''; done.querySelectorAll('form').forEach((f) => f.remove());
      tell(line); draw(); h.changed?.();
    };
    async function undo(e) {
      const read = h.reader();
      try { drop(e, (await h.post('/api/actions/undo', { id: e.id })).line); } catch (err) {
        if (!unclear(err)) throw err;
        tell('Pas de réponse. Cortex vérifie…');
        const mine = () => now.done.some((x) => x.id === e.id) || !now.done.length; // another conversation meanwhile: nothing to say there
        const r = await look(read, e.id);
        if (!mine()) return;
        if (r?.undone) drop(e, r.undone);
        else tell(r ? `Pas annulé : « ${e.title} » est toujours là. Réessaie.` : `Cortex ne répond pas : impossible de dire si « ${e.title} » est annulé. Regarde avant de recommencer.`);
      }
    }
    // the same for « Modifier » and another day: told as saved only when Cortex says so
    async function edit(e, body) {
      const read = h.reader();
      try { return await h.post('/api/actions/edit', { id: e.id, ...body }); } catch (err) {
        if (!unclear(err)) throw err;
        tell('Pas de réponse. Cortex vérifie…');
        const x = (await look(read, e.id))?.entry;
        if (!x) throw err;
        const same = (a) => JSON.stringify([a.line, a.edit, a.days || null]);
        if (same(x) === same(e)) throw Object.assign(new Error('Pas enregistré : Cortex n\'a pas répondu. Réessaie.'), { status: 409 });
        return { now: { line: x.line, title: x.title, edit: x.edit, days: x.days || null } };
      }
    }

    async function run(b, fn) {
      const all = [...box.querySelectorAll('button')];
      all.forEach((x) => { x.disabled = true; });
      try { await fn(); } catch (e) { tell(h.say(e)); } finally { all.forEach((x) => { x.disabled = false; }); }
    }
    const save = (row) => run(null, async () => {
      const f = row.querySelector('form');
      const on = (n) => f.elements[n];
      const r = await edit(now.done.find((e) => e.id === row.dataset.drId), { title: on('title').value, day: on('day').value, ...(on('allDay') ? { allDay: on('allDay').checked, place: on('place').value, ...(on('allDay').checked ? {} : { start: on('start').value, end: on('end').value }) } : {}) });
      f.remove(); shown = '';
      now = { ...now, done: now.done.map((e) => (e.id === row.dataset.drId ? { ...e, ...r.now, edited: true } : e)) };
      tell(''); draw(); h.changed?.();
      done.querySelector(`[data-dr-id="${row.dataset.drId}"] [data-dr="edit"]`)?.focus();
    });
    box.addEventListener('click', (ev) => {
      const pick = ev.target.closest('[data-dr-say]');
      if (pick) { ask.querySelectorAll('button').forEach((x) => { x.disabled = true; }); h.send(pick.dataset.drSay); return; }
      const b = ev.target.closest('[data-dr]');
      const row = b?.closest('[data-dr-id]');
      const e = row && now.done.find((x) => x.id === row.dataset.drId);
      if (!e) return;
      const what = b.dataset.dr;
      if (what === 'open') h.open(e.note);
      else if (what === 'day') run(b, async () => {
        const { day } = b.dataset;
        const r = await edit(e, day ? { day } : { keep: true });
        now = { ...now, done: now.done.map((x) => (x.id === e.id ? { ...x, ...r.now, ...(day ? { edited: true } : {}) } : x)) };
        done.querySelectorAll('form').forEach((f) => f.remove());
        shown = ''; tell(''); draw(); h.changed?.();
        done.querySelector(`[data-dr-id="${e.id}"] [data-dr="undo"]`)?.focus();
      });
      else if (what === 'edit') {
        if (row.querySelector('form')) { shut(row, true); return; }
        b.setAttribute('aria-expanded', 'true');
        const f = Object.assign(root.document.createElement('form'), { className: 'dr-form', autocomplete: 'off', innerHTML: `${formHtml(e)}<button type="submit" class="c-b main" data-dr="save">Enregistrer</button>` });
        row.append(f);
        f.elements.title.focus({ preventScroll: true });
        f.scrollIntoView({ block: 'nearest' });
        let from = f.elements.start?.value;
        f.addEventListener('input', (i) => {
          if (i.target.name === 'allDay') f.querySelector('.dr-hours').hidden = i.target.checked;
          if (i.target.name === 'start' && i.target.value) { f.elements.end.value = hm(mins(f.elements.end.value) + mins(i.target.value) - mins(from)); from = i.target.value; } // it keeps its length
        });
      } else if (what === 'undo') run(b, () => undo(e));
    });
    box.addEventListener('submit', (ev) => { ev.preventDefault(); save(ev.target.closest('[data-dr-id]')); });
    box.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && ev.target.closest('form')) { ev.stopPropagation(); shut(ev.target.closest('[data-dr-id]'), true); } });
    draw();
    return {
      /** v: { done, ask } as /api/actions and its events give them; nothing in v: not said, so nothing changes. */
      set(v) { if (!v || !('done' in v)) return; now = { done: v.done || [], ask: v.ask || null }; draw(); },
      /** What this answer did and « Annuler » can take back: [{ id, line }]. */
      did() { return now.done.map((e) => ({ id: e.id, line: e.line })); },
      /** The same as « Annuler » for these ids, one by one -> the line of the first one still there, else ''. */
      async takeBack(ids) {
        for (const e of now.done.filter((x) => ids.includes(x.id))) {
          await undo(e);
          const left = now.done.find((x) => x.id === e.id);
          if (left) return left.line;
        }
        return '';
      },
      /** The answer is over, whole or cut off. */
      check() { draw(); },
      /** Another question, another conversation: what was done stays done, its buttons go. */
      clear() { now = { done: [], ask: null }; shown = ''; done.replaceChildren(); tell(''); draw(); },
    };
  }
  const api = { mount, askHtml, rowHtml, formHtml };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexDirect = api;
})(typeof window !== 'undefined' ? window : globalThis);
