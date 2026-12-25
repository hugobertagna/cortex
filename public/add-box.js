// « Ajouter, une seule case » (docs/refonte/DESIGN.md) : la même case partout (saisie rapide de Windows ; puis
// Aujourd'hui, le bouton ＋ et le téléphone). On écrit comme on parle ; les mots compris se surlignent dans la case ;
// dessous, le type, puis ce que Cortex a compris en puces, qui se corrigent sur place. Styles : public/css/components.css.
// La lecture est dans public/add-parse.js. Rien n'est écrit ni envoyé ici : submit(kind, valeur) le fait, au geste de
// l'utilisateur. Une dépense ne part jamais par Entrée, qui mène à son bouton.
//
//   CortexAdd.mount(box, { kind, submit(kind, value), mic, photo, … }) → { focus(), set(text, kind), clear(), fail(message) }
//     kind : type choisi au départ (sinon la phrase décide) ; mic() : montre le micro et l'appelle ; photo : vrai montre
//     « Photo du reçu » sur une dépense (value.photo = le fichier) ; connect() : « Brancher un agenda » ; openBig(texte) :
//     « Ouvrir en grand » d'une note ; always : le panneau reste, même vide ; id : celui du champ ; label, placeholder ;
//     cam(kind) : montre l'appareil photo et l'appelle (le téléphone) ; kind() et photo(fichier) disent le type et joignent
//     une photo à la dépense ; now() : l'heure qu'il est. context(ctx) donne ce que la case doit savoir (CortexAddParse.context), ou sa promesse : un rendez-vous envoyé avant elle l'attend ; busy() dit si un
//     ajout est en cours ; on(jour) : le jour touché dans le calendrier, pris tant que la phrase n'en dit pas un autre ; usual(type) : le type proposé là d'où la case s'ouvre (« Dépense » depuis Argent), tant que rien
//     n'est tapé et que l'utilisateur n'en a pas choisi un autre ; back() ferme la puce ouverte, et dit s'il y en avait une.
//     submit rend une promesse : tenue, la case se vide (sauf si elle vaut false) ; rejetée, la phrase reste et l'avis dit
//     pourquoi (e.maybe : les dépenses qui ressemblent, « Ajouter quand même » les envoie dans value.anyway).
// Tout ce qui vient de l'utilisateur passe par esc.
(function (root) {
  'use strict';
  const A = root.CortexAddParse;
  const T = root.CortexTasks;
  const S = root.CortexSpendParse;
  const { icon } = root.CortexIcons;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const KINDS = [['task', 'Tâche', 'check'], ['devoir', 'Devoir', 'book'], ['event', 'Rendez-vous', 'cal'], ['spend', 'Dépense', 'coin'], ['note', 'Note', 'note'], ['link', 'Lien à lire', 'link']];
  const VERB = { task: 'Ajouter la tâche', devoir: 'Ajouter le devoir', event: "Mettre à l'agenda", spend: 'Envoyer à Mes Dépenses', note: 'Noter', link: 'Garder la page' };
  const DOING = { task: 'Ajout…', devoir: 'Ajout…', event: 'Ajout à l\'agenda…', spend: 'Envoi…', note: 'Ajout…', link: 'Lecture de la page…' };
  const WAIT_MS = 5000; // un rendez-vous attend la lecture des agendas, pas plus
  const NONE = { subjects: [], projects: [], calendars: [], calendar: null, canEvent: null, canSpend: false, categories: [] };
  let boxes = 0;

  function mount(box, opts = {}) {
    const { submit, mic = null, cam = null, photo = false, connect = null, openBig = null, always = false, now = () => new Date() } = opts;
    const id = opts.id || `cadd${++boxes}`;
    let ctx = NONE;
    let usual = opts.kind || null; // the kind of the screen it is opened from
    let next = usual; // the one to take once the box is empty
    let forced = usual; // chosen by the user: kept until the add
    let fix = {}; // what the user corrected: the sentence no longer changes it
    let given = null; // the day it was opened on: the one taken while the sentence names none
    let edit = null; // the fact being corrected
    let wrote = null; // { words, at }: its day and its hour, and when they were written: « demain » typed before midnight stays that day
    let busy = false;
    let coming = null; // ce que la case doit savoir, en cours de lecture
    let notice = null; // { text, acts: [{ label, run }] }
    let seenMarks = new Set();

    box.innerHTML = `<div class="c-add">${icon('plus')}<div class="c-add-in"><div class="c-ghost" aria-hidden="true"></div>`
      + `<label class="c-sr" for="${id}">${esc(opts.label || 'Ajouter une tâche, un rendez-vous, une dépense ou une note')}</label>`
      + `<textarea id="${id}" rows="1" maxlength="4000" autocomplete="off" enterkeyhint="done" aria-describedby="${id}-say" placeholder="${esc(opts.placeholder || 'Écris comme tu parles')}"></textarea></div>`
      + `${mic ? `<button type="button" class="c-ib" data-mic aria-label="Dicter">${icon('mic')}</button>` : ''}${cam ? `<button type="button" class="c-ib" data-cam aria-label="Prendre une photo">${icon('cam')}</button>` : ''}</div>`
      + `<div class="c-add-got" hidden><div class="c-kinds" role="group" aria-label="C'est">${KINDS.map(([k, name, ic]) => `<button type="button" data-k="${k}" aria-pressed="false">${icon(ic)}${name}</button>`).join('')}</div>`
      + '<div class="c-facts" role="group" aria-label="Ce que Cortex a compris"></div><div class="c-add-note" role="alert"></div>'
      + `<div class="c-row"><span class="c-grow c-add-hint"></span><button type="button" class="c-b main" data-go></button></div></div>`
      + `<span class="c-sr" id="${id}-say" role="status"></span>`;
    const $ = (s) => box.querySelector(s);
    const input = $('textarea');
    const ghost = $('.c-ghost');
    const panel = $('.c-add-got');
    const facts = $('.c-facts');
    const go = $('[data-go]');

    // ---------- what is on screen ----------
    const understood = (t, kind) => A.understand(input.value, t, { subjects: ctx.subjects, categories: ctx.categories, canSpend: ctx.canSpend, kind, day: given });
    const whenWords = () => understood(now(), forced).marks.filter((m) => m.what === 'date' || m.what === 'time').map((m) => input.value.slice(m.from, m.to)).join(' ');
    // the words of its day changed: read from now on; another word of the sentence is not another day
    function dated() { const words = whenWords(); if (words !== (wrote?.words || '')) wrote = words ? { words, at: now() } : null; }
    const has = (k) => Object.prototype.hasOwnProperty.call(fix, k);
    function read() {
      // « Dentiste demain », then an hour given in its fact: it becomes an appointment
      let kind = forced || (has('time') && fix.time ? 'event' : null);
      if (kind === 'spend' && !ctx.canSpend) kind = null;
      const u = understood(wrote ? new Date(wrote.at) : now(), kind);
      const v = { ...u, raw: input.value, project: null, place: '', calendar: ctx.calendar, keep: true, shared: false, myShare: null, sharedWith: '', photo: null, ...fix };
      if (given && !v.date && !has('date')) v.date = given;
      if (v.kind === 'event' && !v.date && v.time) v.date = T.ymd(now());
      return v;
    }
    const day = (d) => { const l = T.dueLabel(d, now()); return /^(?:Hier|Demain|Aujourd)/.test(l) ? `${l}, ${T.fromYmd(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}` : l; };
    const field = (name, type, value, label, more = '') => `<input name="${name}" type="${type}" value="${esc(value ?? '')}" aria-label="${esc(label)}"${type === 'text' ? ` placeholder="${esc(label.replace(' en euros', ''))}"` : ''} ${more}>`;
    const choice = (name, list, value, label, none) => `<select name="${name}" aria-label="${esc(label)}">${none ? `<option value="">${esc(none)}</option>` : ''}${list.map((o) => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
    const calKey = (c) => (c ? `${c.account}|${c.id || c.calendar}` : '');
    const calLabel = (c) => (c.label === c.of || ctx.calendars.filter((x) => x.label === c.label).length < 2 ? c.label : `${c.label} (${c.of})`);

    // → [{ name, icon, text, miss, edit | on | fixed }] : edit = its control, on = a yes or no
    function factsOf(v) {
      const date = (miss) => ({ name: 'date', icon: 'cal', text: v.date ? day(v.date) : miss, miss: !v.date, edit: () => field('date', 'date', v.date, 'Jour') });
      const time = (miss = 'Quelle heure ?') => ({ name: 'time', icon: 'clock', text: v.time ? v.time + (v.end ? ` à ${v.end}` : v.kind === 'event' ? ', 1 h' : '') : miss, miss: !v.time,
        edit: () => `${field('time', 'time', v.time, 'Heure de début')}<span>à</span>${field('end', 'time', v.end, 'Heure de fin, vide : une heure')}` });
      const important = { name: 'important', icon: 'flag', text: 'Important', on: v.important };
      if (v.kind === 'note') return [{ name: 'where', icon: 'folder', text: 'Journal du jour', fixed: true }, ...(openBig ? [{ name: 'big', icon: 'pen', text: 'Ouvrir en grand', act: true }] : [])];
      if (v.kind === 'link') return [{ name: 'keep', icon: 'globe', text: 'Garder la page', on: v.keep, set: true }, { name: 'keep', key: 'line', icon: 'link', text: 'Noter le lien seulement', on: !v.keep, set: false }];
      if (v.kind === 'devoir') {
        const known = [...new Set([...ctx.subjects, ...T.SUBJECTS, ...(v.subject ? [v.subject] : [])])].map((s) => ({ value: s, label: s }));
        return [{ name: 'subject', icon: 'book', text: v.subject || 'Matière', miss: !v.subject, edit: () => choice('subject', known, v.subject, 'Matière', 'Aucune') }, date('Pour quand ?'), important];
      }
      if (v.kind === 'event') {
        if (ctx.canEvent === false) return [];
        const list = ctx.calendars.map((c) => ({ value: calKey(c), label: calLabel(c) }));
        return [date('Quel jour ?'), time(), { name: 'place', icon: 'pin', text: v.place || 'Lieu', miss: !v.place, edit: () => field('place', 'text', v.place, 'Lieu', 'maxlength="200"') },
          { name: 'calendar', icon: 'folder', text: v.calendar ? calLabel(v.calendar) : 'Quel agenda ?', miss: !v.calendar, fixed: Boolean(v.calendar) && list.length < 2, edit: () => choice('calendar', list, calKey(v.calendar), 'Agenda', 'Choisir…') }];
      }
      if (v.kind === 'spend') {
        const cats = ctx.categories.map((c) => ({ value: c.name, label: `${c.icon ? c.icon + ' ' : ''}${c.name}` }));
        return [{ name: 'amount', icon: 'coin', text: v.amount > 0 ? euro(v.amount) : 'Combien ?', miss: !(v.amount > 0), edit: () => field('amount', 'text', v.amount > 0 ? String(v.amount.toFixed(2)).replace('.', ',') : '', 'Montant en euros', 'inputmode="decimal" maxlength="12" class="c-num"') },
          date('Quel jour ?'),
          { name: 'category', icon: 'folder', text: v.category || 'Catégorie', miss: !v.category, edit: () => choice('category', cats, v.category, 'Catégorie', 'Choisir…') },
          { name: 'shared', icon: 'user', text: v.shared ? 'Partagée' : 'Partagée ?', on: v.shared },
          ...(v.shared ? [{ name: 'myShare', icon: 'coin', text: v.myShare != null ? `Ma part : ${euro(v.myShare)}` : 'Ta part ?', miss: v.myShare == null, edit: () => field('myShare', 'text', v.myShare != null ? String(v.myShare.toFixed(2)).replace('.', ',') : '', 'Ma part en euros', 'inputmode="decimal" maxlength="12" class="c-num"') },
            { name: 'sharedWith', icon: 'user', text: v.sharedWith ? `Avec ${v.sharedWith}` : 'Avec qui ?', miss: !v.sharedWith, edit: () => field('sharedWith', 'text', v.sharedWith, 'Avec qui', 'maxlength="60"') }] : []),
          ...(photo ? [{ name: 'photo', icon: 'cam', text: v.photo ? v.photo.name || 'Photo jointe' : 'Photo du reçu', miss: !v.photo, act: true }] : [])];
      }
      return [date('Sans date'), ...(v.date && ctx.canEvent !== false ? [time()] : []),
        ...(ctx.projects.length ? [{ name: 'project', icon: 'folder', text: v.project || 'Projet', miss: !v.project, edit: () => choice('project', ctx.projects.map((p) => ({ value: p, label: p })), v.project, 'Projet', 'Aucun') }] : []), important];
    }
    function factHtml(f) {
      if (edit === f.name && f.edit) return `<span class="c-fact edit" data-f="${f.name}">${icon(f.icon)}${f.edit()}</span>`;
      const text = `${icon(f.icon)}<span>${esc(f.text)}</span>`;
      if (f.fixed) return `<span class="c-fact fixed" data-f="${f.name}">${text}</span>`;
      return `<button type="button" class="c-fact${f.miss || f.on === false ? ' miss' : ''}" data-f="${f.name}"${f.on === undefined ? '' : ` aria-pressed="${f.on}"`}${f.set === undefined ? '' : ` data-set="${f.set}"`}>${text}</button>`;
    }
    // only what changed is drawn again: a control being typed in, the focus and a click under way are not lost
    const drawn = new Map(); // key -> { html, el }
    function drawFacts(list) {
      const keys = list.map((f) => f.key || f.name);
      for (const [k, d] of drawn) if (!keys.includes(k)) { d.el.remove(); drawn.delete(k); }
      let before = null;
      for (const f of list) {
        const k = f.key || f.name;
        const was = drawn.get(k);
        const open = edit === f.name && was?.open; // its control is open: left alone while it is used
        const html = open ? was.html : factHtml(f);
        let el = was?.el;
        if (!was || was.html !== html) {
          const t = document.createElement('template');
          t.innerHTML = html;
          el = t.content.firstElementChild;
          const had = was && was.el.contains(document.activeElement);
          if (was) was.el.replaceWith(el);
          if (had) el.focus();
          drawn.set(k, { html, el, open: edit === f.name });
        }
        if ((before ? before.nextSibling : facts.firstChild) !== el) facts.insertBefore(el, before ? before.nextSibling : facts.firstChild);
        before = el;
      }
    }
    function drawText(v) {
      const text = input.value;
      const next = new Set();
      let at = 0; let html = '';
      for (const m of v.marks) {
        const word = text.slice(m.from, m.to);
        const key = m.what + ' ' + word;
        next.add(key);
        html += `${esc(text.slice(at, m.from))}<mark${seenMarks.has(key) ? '' : ' class="new"'}>${esc(word)}</mark>`;
        at = m.to;
      }
      seenMarks = next;
      ghost.innerHTML = html + esc(text.slice(at)) + '\u200b'; // a last empty line keeps its height
      ghost.scrollTop = input.scrollTop;
      $('.c-add-in').classList.toggle('marks', v.marks.length > 0);
    }
    function render() {
      const v = read();
      drawText(v);
      panel.hidden = !(always || input.value.trim() || forced);
      for (const b of box.querySelectorAll('[data-k]')) {
        const k = b.dataset.k;
        b.hidden = (k === 'spend' && !ctx.canSpend) || (k === 'link' && !v.url && v.kind !== 'link');
        b.setAttribute('aria-pressed', String(k === v.kind));
        b.tabIndex = k === v.kind ? 0 : -1; // one stop, the arrows inside
      }
      const list = factsOf(v);
      drawFacts(list);
      const stuck = v.kind === 'event' && ctx.canEvent === false;
      const n = notice || (stuck ? { text: connect ? 'Aucun agenda que Cortex peut modifier.' : 'Aucun agenda que Cortex peut modifier. Branche-le dans la fenêtre de Cortex, « Mails et agendas ».', acts: [{ label: 'En faire une tâche', run: asTask }, ...(connect ? [{ label: 'Brancher un agenda', run: connect }] : [])] } : null);
      drawNotice(n);
      go.hidden = stuck;
      go.disabled = busy;
      go.innerHTML = busy ? `<i class="c-spin"></i>${DOING[v.kind]}` : esc(v.kind === 'link' && !v.keep ? 'Noter le lien' : VERB[v.kind]);
      $('.c-add-hint').textContent = busy ? '' : v.kind === 'spend' ? 'Rien ne part avant ton clic.' : stuck ? '' : opts.hint ?? 'Entrée pour ajouter';
      // read aloud, only when what is understood changes
      const name = KINDS.find((x) => x[0] === v.kind)[1];
      const said = !input.value.trim() ? '' : [name, ...list.filter((f) => !f.miss && f.on !== false && !f.act).map((f) => f.text)].join(', ');
      if ($(`#${id}-say`).textContent !== said) $(`#${id}-say`).textContent = said;
      return v;
    }
    let noticeShown = null;
    function drawNotice(n) {
      const el = $('.c-add-note');
      const key = n && n.text + n.acts.map((a) => a.label).join();
      if (key === noticeShown) return;
      noticeShown = key;
      el.replaceChildren();
      if (!n) return;
      const say = document.createElement('div');
      say.className = 'c-say bad';
      say.innerHTML = `${icon('warn')}<div class="c-grow">${esc(n.text)}</div>`;
      for (const a of n.acts) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'c-b'; b.textContent = a.label;
        b.addEventListener('click', () => { if (!busy) a.run(); });
        say.append(b);
      }
      el.append(say);
    }

    // ---------- the gestures ----------
    function openFact(name) {
      edit = name;
      const d = drawn.get(name);
      if (d) d.html = ''; // drawn again as a control
      render();
      const c = facts.querySelector(`[data-f="${name}"] :is(input, select)`);
      if (c) { c.focus(); if (c.select && c.type === 'text') c.select(); }
    }
    function closeFact(focus) {
      if (!edit) return false;
      const name = edit;
      edit = null;
      const d = drawn.get(name);
      if (d) d.open = false;
      render();
      if (focus) facts.querySelector(`button[data-f="${name}"]`)?.focus();
      return true;
    }
    function take(c) { // a control of a fact, as it is typed
      const { name, value } = c;
      if (name === 'amount' || name === 'myShare') fix[name] = S.readAmount(value);
      else if (name === 'calendar') fix.calendar = ctx.calendars.find((x) => calKey(x) === value) || null;
      else fix[name] = value.trim() || null;
      if (name === 'time' && !value) fix.end = null;
      notice = null;
      render();
    }
    function pickPhoto() {
      const f = document.createElement('input');
      f.type = 'file'; f.accept = 'image/*';
      f.addEventListener('change', () => { if (f.files[0]) { fix.photo = f.files[0]; notice = null; render(); } });
      f.click();
    }
    function tapFact(b) {
      const name = b.dataset.f;
      if (name === 'big') { openBig(read().title); return; }
      if (name === 'photo') { if (fix.photo) { delete fix.photo; render(); } else pickPhoto(); return; }
      if (b.dataset.set) fix[name] = b.dataset.set === 'true';
      else if (b.hasAttribute('aria-pressed')) fix[name] = b.getAttribute('aria-pressed') !== 'true';
      else { openFact(name); return; }
      edit = null; notice = null;
      render();
      if (name === 'shared' && fix.shared) openFact('myShare');
    }
    function setKind(k) {
      forced = k; edit = null; notice = null;
      render();
    }
    function asTask() { // the hour stays in the text
      delete fix.time; delete fix.end;
      setKind('task');
      input.focus();
    }
    function hold(on) {
      busy = on;
      input.readOnly = on; // what is typed meanwhile would go with the sentence
      if (on) input.setAttribute('aria-busy', 'true'); else input.removeAttribute('aria-busy');
    }
    async function send(extra = {}) {
      if (busy) return;
      edit = null;
      let v = { ...read(), ...extra };
      const { kind } = v;
      if (kind === 'event' && ctx.canEvent === null && !v.calendar && coming) { // les agendas arrivent : elle les attend, sans rien redemander
        hold(true); notice = null; render();
        await Promise.race([coming, new Promise((r) => { setTimeout(r, WAIT_MS); })]);
        hold(false); render();
        v = { ...read(), ...extra };
      }
      if (kind === 'event' && ctx.canEvent === false) return;
      if (kind === 'event' && ctx.canEvent === null && !v.calendar) { notice = { text: 'Cortex ne répond pas encore : tes agendas ne sont pas lus. Réessaie, ou garde ta phrase en tâche.', acts: [{ label: 'En faire une tâche', run: asTask }] }; render(); return; }
      const lack = A.missing(kind, v);
      if (lack.length) {
        const [name] = lack[0];
        notice = { text: `Il manque ${lack.map((x) => x[1]).join(', ')}.`, acts: [] };
        render();
        if (name === 'text') input.focus(); else openFact(name);
        return;
      }
      hold(true); notice = null;
      render();
      let out; let err = null;
      try { out = await submit(kind, v); } catch (e) { err = e; }
      hold(false);
      if (err) {
        const acts = [];
        if (kind === 'event') acts.push({ label: 'En faire une tâche', run: asTask });
        const maybe = Array.isArray(err.maybe) ? err.maybe : err.data?.maybe;
        if (kind === 'spend' && maybe?.length) acts.push({ label: 'Ajouter quand même', run: () => send({ anyway: maybe.map((x) => String(x.id)) }) });
        const like = maybe?.length ? `Déjà envoyée ? ${maybe.slice(0, 2).map((x) => [x.desc && `« ${x.desc} »`, x.amount != null && euro(x.amount), x.date && `le ${T.fromYmd(x.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`].filter(Boolean).join(', ')).join(' ; ')}, déjà dans Mes Dépenses.` : err.message;
        fail(like || 'Pas ajouté. Ta phrase est gardée.', acts);
      } else if (out !== false) {
        clear();
        const at = document.activeElement; // gone elsewhere meanwhile: the focus stays there
        if (!at || at === document.body || box.contains(at)) input.focus();
      } else render();
    }
    function fail(message, acts = []) {
      notice = { text: String(message), acts };
      render();
      input.focus();
    }
    // a sentence already there keeps its kind; an empty box takes the one of its screen, unless the user chose another
    function settle() {
      if (input.value.trim() || usual === next) return;
      if (forced === usual) forced = next;
      usual = next;
    }
    function clear() {
      input.value = ''; wrote = null; given = null;
      usual = next;
      forced = usual; fix = {}; edit = null; notice = null;
      render();
    }

    input.addEventListener('input', () => {
      if (!input.value.trim()) { fix = {}; settle(); } // started again
      dated();
      edit = null; notice = null;
      render();
    });
    input.addEventListener('scroll', () => { ghost.scrollTop = input.scrollTop; });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const { kind } = read();
      if (e.shiftKey && kind === 'note') return; // a second line
      e.preventDefault();
      if (e.repeat || busy || !input.value.trim()) return; // held down: one line, one try
      if (kind === 'spend') go.focus(); else send();
    });
    box.addEventListener('click', (e) => {
      if (busy) return;
      const b = e.target.closest('button');
      if (!b || !box.contains(b)) return;
      if (b.dataset.k) { setKind(b.dataset.k); input.focus(); } else if (b.dataset.f) tapFact(b); else if (b === go) send(); else if (b.hasAttribute('data-mic')) mic(); else if (b.hasAttribute('data-cam')) cam(read().kind);
    });
    $('.c-kinds').addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step || busy) return;
      e.preventDefault();
      const all = [...box.querySelectorAll('[data-k]:not([hidden])')];
      const to = all[(all.indexOf(e.target) + step + all.length) % all.length];
      setKind(to.dataset.k);
      to.focus();
    });
    facts.addEventListener('input', (e) => { if (e.target.name) take(e.target); });
    // a choice made with the mouse closes its fact; with the keyboard each arrow is already a change: Entrée closes
    let byHand = false;
    facts.addEventListener('pointerdown', (e) => { byHand = e.target.matches('select'); });
    facts.addEventListener('change', (e) => { if (byHand && e.target.matches('select')) closeFact(true); });
    facts.addEventListener('keydown', (e) => {
      if (!e.target.matches('input, select')) return;
      byHand = false;
      if (e.key === 'Enter') { e.preventDefault(); closeFact(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFact(true); }
    });
    facts.addEventListener('focusout', (e) => {
      const name = edit;
      if (!name || facts.querySelector('.edit')?.contains(e.relatedTarget)) return;
      setTimeout(() => { if (edit === name && !facts.querySelector('.edit')?.contains(document.activeElement)) closeFact(false); });
    });

    render();
    return {
      focus: () => input.focus(),
      set(text, kind) { if (String(text ?? '') !== input.value) wrote = null; input.value = String(text ?? ''); fix = {}; edit = null; notice = null; usual = next; forced = kind || usual; dated(); render(); },
      clear, fail,
      on(day) { given = day || null; render(); },
      usual(kind) { next = kind || opts.kind || null; settle(); render(); },
      // ce qui est tapé, à garder puis à rendre (le téléphone, session finie) ; une photo ne l'est pas, c'est dit
      save() { const { photo: pic, ...rest } = fix; return input.value.trim() ? { text: input.value, kind: forced, fix: rest, photo: Boolean(pic), wrote: wrote && { ...wrote, at: +wrote.at } } : null; },
      restore(v) { input.value = v.text; forced = v.kind; fix = { ...v.fix }; edit = null; notice = null; wrote = v.wrote || null; dated(); render(); },
      refresh: () => render(), // « Demain » becomes « Aujourd'hui » once the night has passed: the same day, named as it is now
      context(c) {
        if (typeof c?.then !== 'function') { if (c) { ctx = { ...NONE, ...c }; render(); } return; }
        const mine = coming = c.then((x) => x, () => null).then((x) => { if (coming === mine) coming = null; if (x) { ctx = { ...NONE, ...x }; render(); } });
      },
      kind: () => read().kind,
      photo(file) { fix.photo = file; notice = null; render(); },
      busy: () => busy,
      back: () => closeFact(true),
      text: () => input.value,
      failed: () => Boolean(notice),
    };
  }

  root.CortexAdd = { mount };
})(window);
