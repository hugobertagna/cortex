// Cortex sur téléphone : les notes (chercher, lire, cocher), la note rapide, la page à garder, les photos.
'use strict';
// ---------- Notes : chercher, lire, cocher une case, note rapide dans le journal du jour ----------
// Only what Cortex has already read on the PC comes here: a file « en ligne uniquement » stays where it is (no route
// that would read it is ever called), a PDF or a document shows its text, nothing is loaded from the internet.
const notes = $('#notes');
const nq = $('#nq');
const nlist = $('#nlist');
const nbody = $('#nbody');
const Review = window.CortexReview; // « Réviser ce document » (public/review.js)
const nrev = { st: null }; // where the note on screen stands for it (lib/review.js)
const nstate = { timer: null, find: false, from: null, kind: 'all', recent: false, asked: 0, near: false, found: [], seq: 0, read: 0, open: null, lines: [], busy: false, live: null, today: null, queries: [], qcache: new Map() };
const KIND = { pdf: 'PDF', mail: 'Mail', event: 'Agenda', drive: 'Google Drive', remote: 'Sur ton autre PC' };
const DOC_KIND = { docx: 'Word', doc: 'Word', odt: 'Texte', rtf: 'Texte', xlsx: 'Excel', xls: 'Excel', ods: 'Tableur', pptx: 'PowerPoint', ppt: 'PowerPoint', odp: 'Présentation', txt: 'Texte', csv: 'Tableau', png: 'Image', jpg: 'Image', jpeg: 'Image', webp: 'Image' }; // a picture: its text recognized on the PC (lib/ocr.js)
const kindLabel = (kind, id) => (kind === 'doc' ? DOC_KIND[(/\.(\w+)$/.exec(id) || [])[1]?.toLowerCase()] || 'Document' : KIND[kind] || '');
const folderOf = (id) => (String(id).includes('/') ? String(id).slice(0, String(id).lastIndexOf('/')) : '');
const IMG = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const TICK = ''; // a task line's number travels through Markdown between these two private characters
const TICK_END = '';
const TICK_RE = new RegExp(`${TICK}(\\d+)${TICK_END}`);
const QMARK = '\uE002'; // an automatic list of the note: its number, alone on a line, between these two
const QMARK_END = '\uE003';

function itemHtml(r, snippet) {
  const where = r.where ?? [kindLabel(r.kind || 'md', r.id), folderOf(r.id) || 'dossier de notes'].filter(Boolean).join(' · ');
  return `<button type="button" class="nitem" data-nid="${esc(r.id)}"><b>${esc(r.title || r.id.split('/').pop())}</b><small>${[where, r.when].filter(Boolean).map(esc).join(' · ')}</small>${snippet ? `<span>${snippet}</span>` : ''}</button>`;
}
// the notes changed last ; what is searched has its own screen (askNotes)
async function findNotes() {
  const seq = ++nstate.seq;
  let r;
  try { r = await getJson('/api/notes?recent=30'); } catch (e) {
    if (seq !== nstate.seq || e.name === 'AbortError') return;
    $('#nhead').textContent = 'Notes récentes indisponibles';
    nlist.innerHTML = info('Cortex ne répond pas', said(e).message, ' <button type="button" data-nretry>Réessayer</button>');
    return;
  }
  if (seq !== nstate.seq) return; // a newer list is on its way
  $('#nhead').textContent = 'Modifiées récemment';
  nlist.innerHTML = r.notes.length ? r.notes.map((n) => itemHtml({ ...n, when: dayTime(n.mtime) })).join('') : '<p class="dnote">Pas encore de note : note une première idée en haut, elle ira dans ton journal du jour.</p>';
}

// ---------- Rechercher : la même que sur le PC (public/search-view.js), en plein écran, depuis chaque écran ----------
const nfound = $('#nfound');
const Find = window.CortexSearch;
function openFind({ from = null, kind = 'all' } = {}) {
  nstate.find = true;
  nstate.from = from;
  nstate.kind = kind;
  nstate.recent = false;
  nq.value = '';
  openLayer('search', closeFind);
  showList();
  nq.focus();
  nfound.innerHTML = '';
  askNotes();
}
// Retour (la couche est déjà partie) ramène à l'écran d'où l'on vient ; un autre écran demandé la ferme en passant
function closeFind() {
  if (!nstate.find) return;
  const back = !layers.has('search') && nstate.from;
  nstate.find = false;
  nstate.asked++;
  clearTimeout(nstate.timer);
  nq.blur();
  document.body.classList.remove('kbd'); // les onglets reviennent tout de suite
  dropLayer('search');
  showList();
  if (back && back !== 'notes') setTimeout(() => goScreen(back)); // une fois ce retour traité (popstate)
  else findNotes();
}
const foundRow = (r) => `<button type="button" class="c-ln nitem" data-nid="${esc(r.note || r.id)}">${Find.line(r, { where: folderOf(r.id) || (r.kind === 'folder' ? '' : 'dossier de notes'), hits: 2 })}</button>`;
const foundPage = (groups) => `<div class="c-page">${groups.map((g) => `<span class="c-sec">${esc(g.label)}</span>${g.items.map(foundRow).join('')}${g.more ? `<button type="button" class="c-ln nmore" data-more="${g.more}"><span class="w"></span><span class="t"><b>${g.more === 'mails' ? 'Tous les mails trouvés' : 'Tous les rendez-vous trouvés'}</b></span></button>` : ''}`).join('')}</div>`;
function drawKinds() {
  $('#nkinds').innerHTML = Find.KINDS.map(([k, label]) => `<button type="button" class="c-chip" data-k="${k}" aria-pressed="${nstate.kind === k}">${label}</button>`).join('')
    + `<button type="button" class="c-chip" id="nrecent" aria-pressed="${nstate.recent}">Plus récents</button>`;
}
async function askNotes() {
  clearTimeout(nstate.timer);
  const text = nq.value.trim();
  const { kind, recent } = nstate;
  const seq = ++nstate.asked;
  $('#nclear').hidden = !text;
  drawKinds();
  $('#nspin').hidden = false;
  if (!nfound.innerHTML) nfound.innerHTML = `<div class="c-page" aria-label="Recherche…">${'<div class="c-ln"><span class="w"></span><span class="t"><i class="c-sk"></i><i class="c-sk"></i></span></div>'.repeat(6)}</div>`;
  let groups;
  let said1 = '';
  let few = false;
  try {
    if (!text && kind === 'all' && !recent) {
      groups = [{ label: 'Modifiées récemment', items: (await getJson('/api/notes?recent=12')).notes }];
    } else {
      const [found, tasks] = await Promise.all([
        getJson(Find.url(text, { kind, recent, limit: 50 })),
        text && kind === 'all' ? getJson('/api/tasks?q=' + encodeURIComponent(text)).then((r) => Find.fromTasks(r.tasks), () => []) : [],
      ]);
      groups = Find.arrange(found, tasks).map((g) => (kind === 'all' && g.key !== 'notes' && g.items.length > Find.MOST ? { ...g, items: g.items.slice(0, Find.MOST), more: g.key === 'mails' ? 'mails' : 'events' } : g));
      const n = groups.reduce((x, g) => x + g.items.length, 0);
      few = Boolean(text) && n < 5 && !['mails', 'events'].includes(kind);
      said1 = n ? `${n} résultat${n > 1 ? 's' : ''}` : 'Aucun résultat';
    }
  } catch (e) {
    if (seq !== nstate.asked || e.name === 'AbortError') return;
    $('#nspin').hidden = true;
    $('#nsay').textContent = 'La recherche ne répond pas.';
    nfound.innerHTML = `<div class="c-say bad">${window.CortexIcons.icon('warn')}<div class="c-grow"><b>La recherche ne répond pas.</b> ${esc(said(e).message)} <button type="button" class="c-b" data-nretry>Réessayer</button></div></div>`;
    return;
  }
  if (seq !== nstate.asked) return; // a newer search is on its way
  $('#nspin').hidden = true;
  $('#nsay').textContent = said1;
  nstate.found = groups;
  const any = groups.some((g) => g.items.length);
  nfound.innerHTML = any ? foundPage(groups) : `<div class="c-void"><b>${text ? `Rien avec « ${esc(text)} »` : kind === 'mails' ? 'Pas encore de mail' : 'Rien ici pour l\'instant'}</b><p>${text ? 'Vérifie le mot, ou essaie-en un seul.' : kind === 'mails' ? 'Branche une boîte depuis ton PC, dans Réglages.' : ''}</p>${text && kind !== 'all' ? '<button type="button" class="c-b" data-more="all">Chercher partout</button>' : ''}</div>`;
  nfound.scrollTop = 0;
  if (few && await senseOn() && seq === nstate.asked) nfound.insertAdjacentHTML('beforeend', '<div class="nsense"><button type="button" class="c-b" data-near>Chercher par le sens</button></div>');
}
// par le sens : seulement si c'est déjà activé (sur l'ordinateur où Cortex tourne)
const senseOn = () => getJson('/api/semantic/status').then((s) => Boolean(s.enabled && s.here !== false && ['ready', 'indexing'].includes(s.state)), () => false);
async function askNear(b) {
  const seq = nstate.asked;
  b.disabled = true;
  try {
    const have = new Set(nstate.found.flatMap((g) => g.items.map((r) => r.id)));
    const near = (await getJson('/api/semantic/search?limit=20&q=' + encodeURIComponent(nq.value.trim()))).filter((r) => !have.has(r.id)).slice(0, 12);
    if (seq !== nstate.asked) return;
    if (!near.length) { b.parentElement.remove(); toast('Aucune note proche de ce sujet.'); return; }
    nstate.found = [...nstate.found, { label: 'Par le sens', items: near.map((r) => ({ ...r, hits: [{ text: r.excerpt || '', ranges: [] }] })) }].filter((g) => g.items.length);
    nfound.innerHTML = foundPage(nstate.found);
  } catch (e) { b.disabled = false; if (e.name !== 'AbortError') toast(said(e).message, 5000); }
}
const reading = () => !$('#nread').hidden;
function showList() {
  nstate.open = null;
  nstate.read++; // a note still loading does not come back over the list
  $('#nread').hidden = true;
  $('#nrev').hidden = true;
  $('#nfind').hidden = nstate.find || dirs.length > 0;
  $('#nsearch').hidden = !nstate.find;
  ndir.hidden = nstate.find || !dirs.length;
  if (!ndir.hidden) ndir.scrollTop = dirs[dirs.length - 1].top;
  drawFrame();
}
function openNotes({ search = false, kind, from } = {}) {
  if (search) openFind({ from, kind }); else if (!reading()) findNotes();
}
const listAgain = () => { if (reading()) $('#nback').click(); else if (dirs.length) closeDir(dirs.length); else $('#nfind').scrollTop = 0; };
registerScreen('notes', { el: notes, title: 'Notes', box: ['Noter une idée', 'Note rapide, ajoutée à ton journal du jour', 'Ajouter au journal du jour', 'Dicter une note rapide'], search: () => openFind(), open: openNotes, again: listAgain });
// a note changed on the PC (or a task ticked): the one being read and the list follow
function notesChanged(ids) {
  clearTimeout(nstate.live);
  nstate.live = setTimeout(() => {
    if (!reading()) { if (nstate.find) askNotes(); else { findNotes(); if (dirs.length) drawDir(); } return; }
    nstate.qcache.clear(); // the automatic lists are asked again
    // not while another note is loading: the one being left would come back over it
    if (nstate.open && nstate.open.id === nbody.dataset.id && !nstate.busy && (!ids || !ids.length || ids.includes(nstate.open.id) || nstate.queries.length)) openNoteView(nstate.open.id, { push: false, quiet: true });
  }, 400);
}

// ---------- a note, rendered like the assistant's answers (marked + DOMPurify + no remote content) ----------
const info = (title, text, extra = '') => `<div class="ninfo"><b>${esc(title)}</b>${esc(text)}${extra}</div>`;
// [[wiki links]] open in this view; an image of the brain (![[x.png]], ![](img/x.png)) is named here, then shown by
// noteImages through /api/note-image (never a file online only); an image of the internet is only named
const localImage = (src) => IMG.test(src) && !/\.svg$/i.test(src) && !/^[a-z][\w+.-]*:|^\/\/|\\/i.test(src);
function wikify(text) {
  return text.split(/(`[^`\n]*`)/).map((part, i) => (i % 2 ? part : part
    .replace(/(!?)\[\[([^\]|#\n]+)(#[^\]|\n]*)?(\|[^\]\n]*)?\]\]/g, (_, bang, target, anchor, alias) => {
      target = target.trim();
      if (bang && IMG.test(target)) return `<span class="nimg"${localImage(target) ? ` data-img="${esc(target)}"` : ''}>Image : ${esc(target.split('/').pop())}</span>`;
      const label = alias ? alias.slice(1).trim() : target + (anchor || '');
      return `<a href="#" class="wl" data-wl="${esc(target)}">${bang ? '↳ ' : ''}${esc(label)}</a>`;
    })
    .replace(/!\[([^\]\n]*)\]\(\s*<?([^)\s>]*)[^)\n]*\)/g, (_, alt, src) => `<span class="nimg"${localImage(src) ? ` data-img="${esc(src)}"` : ''}>Image${alt.trim() ? ' : ' + esc(alt.trim()) : ''}</span>`))).join('');
}
// the images named by wikify, in the inert copy of the note: a picture that opens at full screen on a tap
function noteImages(box, id) {
  const own = box.ownerDocument;
  box.querySelectorAll('.nimg[data-img]').forEach((s) => {
    const b = own.createElement('button');
    b.type = 'button';
    b.className = 'nphoto';
    b.setAttribute('aria-label', 'Agrandir : ' + s.textContent);
    const img = own.createElement('img');
    img.alt = s.textContent;
    img.loading = 'lazy';
    img.src = '/api/note-image?from=' + encodeURIComponent(id) + '&src=' + encodeURIComponent(s.dataset.img);
    b.appendChild(img);
    s.replaceWith(b);
  });
}
// no tag or attribute that would fetch something by itself (a file of the brain by the routes that read files, which would
// download it if it is « en ligne uniquement », or an address of the internet): <table background>, <input src>…
const NOTE_FORBID = {
  FORBID_TAGS: ['img', 'picture', 'video', 'audio', 'source', 'track', 'iframe', 'frame', 'object', 'embed', 'svg', 'math', 'style', 'link', 'form', 'button', 'textarea', 'select', 'image', 'meta', 'base'],
  FORBID_ATTR: ['style', 'background', 'src', 'srcset', 'poster', 'data', 'action', 'formaction', 'ping', 'lowsrc', 'dynsrc', 'longdesc', 'usemap'],
};
function noteHtml(n) {
  const lines = String(n.content || '').split(/\r?\n/);
  let start = 0;
  if (lines[0] === '---') { const end = lines.indexOf('---', 1); if (end > 0) start = end + 1; } // the properties are not shown
  const math = CortexNoteView.takeFormulas(lines.slice(start).join('\n')); // as many lines: a box keeps its own
  const read = lines.slice(0, start).concat(math.text.split('\n'));
  const out = [];
  const queries = []; // the automatic lists (```dataview, ```tasks): a mark here, drawn by fillQueries
  let fence = ''; // the code block open: its fence
  for (let i = start; i < lines.length; i++) {
    let l = read[i];
    const f = /^\s*(`{3,}|~{3,})/.exec(l);
    const lang = f && !fence ? /^\s*(?:`{3,}|~{3,})\s*(\w+)\s*$/.exec(l)?.[1] : null;
    const close = lang && CortexQuery.LANGS.includes(lang) ? lines.findIndex((x, j) => j > i && x.trim().startsWith(f[1])) : -1;
    if (close > 0) {
      queries.push({ lang, source: lines.slice(i + 1, close).join('\n') });
      out.push('', `${QMARK}${queries.length - 1}${QMARK_END}`, '');
      i = close;
      continue;
    }
    if (f && (!fence || f[1].startsWith(fence))) { fence = fence ? '' : f[1]; out.push(l); continue; }
    if (fence) { out.push(l); continue; }
    // a task the user may tick (lib/tasks.js: a note of the folder of notes): its line number goes with it
    if (n.tasks && T.parseLine(lines[i])) l = l.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+)/, `$1${TICK}${i}${TICK_END}`);
    out.push(wikify(l));
  }
  if (fence) out.push(fence); // a text cut in a code block (a long note): closed
  // parsed in an inert document (a <template>): nothing in it loads, an <input type="image"> is gone before it is live
  const tpl = document.createElement('template');
  tpl.innerHTML = neutralizeRemote(DOMPurify.sanitize(marked.parse(out.join('\n')), NOTE_FORBID));
  const box = tpl.content;
  const own = box.ownerDocument;
  if (n.id) noteImages(box, n.id);
  CortexNoteView.putFormulas(box, math.list);
  CortexNoteView.callouts(box, n.id);
  box.querySelectorAll('p').forEach((para) => {
    const m = new RegExp(`^${QMARK}(\\d+)${QMARK_END}$`).exec(para.textContent.trim());
    if (!m || !queries[Number(m[1])]) return;
    const q = own.createElement('div');
    q.className = 'qbox';
    q.dataset.q = m[1];
    q.innerHTML = CortexQuery.html(null);
    para.replaceWith(q);
  });
  nstate.queries = queries;
  box.querySelectorAll('input').forEach((cb) => {
    if (cb.type !== 'checkbox') { cb.remove(); return; }
    const t = cb.nextSibling;
    const m = t && t.nodeType === 3 && TICK_RE.exec(t.data);
    const line = m ? Number(m[1]) : -1;
    const task = line >= 0 ? T.parseLine(lines[line]) : null;
    const tick = own.createElement('label'); // the box's touch area: 40 px around a 22 px square
    tick.className = 'tick';
    cb.replaceWith(tick);
    tick.appendChild(cb);
    if (task) {
      cb.removeAttribute('disabled');
      cb.dataset.line = String(line);
      cb.setAttribute('aria-label', task.text || 'Tâche');
    } else {
      cb.disabled = true; // in a plugged folder, a quote…: shown, not ticked from here
      tick.classList.add('off');
    }
  });
  const walk = own.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) if (t.data.includes(TICK)) t.data = t.data.replace(new RegExp(`${TICK}\\d*${TICK_END}?`, 'g'), '');
  const gone = new Set((n.outgoing || []).filter((o) => !o.id).map((o) => o.target)); // links to a note that does not exist (yet)
  box.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href');
    if (a.classList.contains('wl')) { if (gone.has(a.dataset.wl) && !a.dataset.wl.startsWith('Mail/')) a.classList.add('miss'); return; }
    if (/^(https?:|mailto:|tel:)/i.test(href)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; return; }
    if (href.startsWith('#')) { a.dataset.anchor = href.slice(1); return; } // a heading of this note: scrolled to, no new page
    if (/^[a-z][\w+.-]*:/i.test(href)) return;
    // [texte](autre note.md): another note of the brain, opened here
    let target = href.split('#')[0];
    try { target = decodeURIComponent(target); } catch { /* as written */ }
    a.classList.add('wl');
    a.dataset.wl = target.replace(/^\.?\//, '').replace(/\.md$/i, '');
    a.setAttribute('href', '#');
  });
  // boxes that are not the user's to tick from here (lib/tasks.js): a plugged folder, a template…
  const fixed = !n.tasks && box.querySelector('.tick.off') ? '<p class="dnote nfixed">Les cases de cette note ne se cochent pas d\'ici (dossier branché ou modèle) : ouvre-la sur le PC.</p>' : '';
  return fixed + (tpl.innerHTML.trim() || '<p class="dnote">Cette note est vide.</p>');
}
// the text Cortex read from a PDF (its pages) or a document; a mail, an event: their text
function textHtml(text, pdf) {
  if (!pdf) return `<div class="ntext">${esc(text)}</div>`;
  return String(text).split(/^--- page (\d+) ---$/m).map((part, i, all) => (i % 2 ? '' : (i ? `<h3 class="npage">Page ${esc(all[i - 1])}</h3>` : '') + (part.trim() ? `<div class="ntext">${esc(part.trim())}</div>` : ''))).join('');
}
function bodyHtml(n) {
  const kind = n.kind || 'md';
  const onPc = 'Ouvre-le sur le PC.';
  if (n.textStatus === 'cloud') return info('Fichier « en ligne uniquement »', `Il est sur OneDrive ou Google Drive mais pas encore sur le PC : Cortex ne le télécharge pas depuis ton téléphone. ${onPc}`);
  if (n.textStatus === 'pending') return info('Lecture en cours', 'Cortex lit encore ce fichier sur le PC : réessaie dans un instant.', ' <button type="button" data-nreload>Réessayer</button>');
  const more = n.truncated ? '<p class="dnote">Le texte est long : la suite est dans Cortex sur le PC.</p>' : '';
  if (kind === 'md') return noteHtml(n) + more;
  if (kind === 'pdf' || kind === 'doc') {
    if (n.textStatus === 'ok' && n.content) return textHtml(n.content, kind === 'pdf') + more;
    if (n.textStatus === 'error') return info('Fichier illisible', `${n.textError ? n.textError + ' ' : ''}${onPc}`);
    return info('Pas de texte à afficher', `${kind === 'pdf' ? 'Ce PDF ne contient que des images (scanné ?).' : 'Cortex n\'a trouvé aucun texte dans ce fichier.'} ${onPc}`);
  }
  const link = kind === 'drive' && /^https:\/\//i.test(n.drive?.link || '') ? `<p><a class="nout" href="${esc(n.drive.link)}" target="_blank" rel="noopener noreferrer">Ouvrir dans Google Drive</a></p>` : '';
  return textHtml(n.content || '', false) + link + more;
}
const slug = (s) => String(s).toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
const NO_JOURNAL = info('Pas encore de journal aujourd\'hui', 'Écris une note rapide dans la case du bas : elle crée ta note du jour.');
const missing = (id) => info('Note introuvable', `« ${id} » n'existe pas (encore) dans ton cerveau, ou elle a été déplacée.`);
const isMail = (id) => String(id).startsWith('Mail/');
async function openNoteView(id, { push = true, quiet = false, absent = false } = {}) {
  if (isMail(id)) { openMail(id); return; } // un mail a sa page (mails.js)
  if (push) pushEntry(() => ({ note: id, under: (layers.get('search') || layers.get('dir' + dirs.length) || layers.get('view'))?.tok, ...(absent ? { absent } : {}) }));
  const seq = ++nstate.read;
  $('#nfind').hidden = $('#nsearch').hidden = ndir.hidden = true;
  $('#nread').hidden = false;
  if (!quiet || absent) { $('#nedit').hidden = true; noteMore(null); }
  if (!quiet || absent) { $('#nrev').hidden = true; $('#nrevNote').hidden = true; nrev.st = null; } // « Réviser » comes back with this note's state
  if (!quiet) {
    $('#ntitle').textContent = String(id).split('/').pop();
    $('#nwhere').textContent = '';
    nbody.innerHTML = '<p class="dnote">Chargement…</p>';
  }
  // a link Cortex could not resolve, today's journal not written yet: not asked again
  nbody.dataset.id = id;
  drawFrame();
  if (absent) { nstate.open = null; nbody.innerHTML = absent === 'today' ? NO_JOURNAL : missing(id); $('#ntitle').focus({ preventScroll: true }); return; }
  let n;
  try { n = await getJson('/api/note?text=1&id=' + encodeURIComponent(id)); } catch (e) {
    if (seq !== nstate.read || e.name === 'AbortError') return;
    nstate.open = null;
    $('#nedit').hidden = true;
    noteMore(null);
    $('#nrev').hidden = true; $('#nrevNote').hidden = true; nrev.st = null;
    nbody.innerHTML = e.status === 404 ? (id === nstate.today ? NO_JOURNAL : missing(id)) : info('Cette note ne se charge pas', said(e).message, ' <button type="button" data-nreload>Réessayer</button>');
    return;
  }
  if (seq !== nstate.read) return; // another note was asked for meanwhile
  const top = $('#nread').scrollTop;
  nstate.open = n;
  nstate.lines = String(n.content || '').split(/\r?\n/);
  if (nbody.dataset.id !== n.id) { nbody.dataset.id = n.id; drawFrame(); }
  $('#ntitle').textContent = n.title || n.id.split('/').pop();
  $('#nwhere').textContent = [kindLabel(n.kind || 'md', n.id), folderOf(n.id) || 'dossier de notes', n.mtime && n.kind !== 'event' ? 'modifiée ' + dayTime(n.mtime) : ''].filter(Boolean).join(' · ');
  $('#nedit').hidden = !n.writable; // écrire : note-edit.js
  nstate.queries = [];
  nbody.innerHTML = bodyHtml(n);
  noteMore(n); // note-more.js
  phoneReview(n, seq);
  fillQueries(n.id);
  if (quiet) $('#nread').scrollTop = top; // drawn again in place (a box ticked, a change on the PC)
  else { $('#nread').scrollTop = 0; $('#ntitle').focus({ preventScroll: true }); }
}
// « Réviser ce document », « Interroge-moi » (public/review.js): only when the PC already has its text (lib/review.js
// says where it stands); the recognition of a scan and « Lire ce fichier » are done on the PC, never from here
async function phoneReview(n, seq) {
  const hide = () => { nrev.st = null; $('#nrev').hidden = true; $('#nrevNote').hidden = true; };
  if (!['md', 'pdf', 'doc'].includes(n.kind || 'md')) { hide(); return; }
  let st = null;
  try { st = await getJson('/api/flashcards/document?id=' + encodeURIComponent(n.id)); } catch { /* no button */ }
  if (seq !== nstate.read) return; // another note meanwhile
  if (!st) { hide(); return; }
  nrev.st = st;
  $('#nrev').hidden = st.state !== 'ready';
  const say = Review.phoneNote(st);
  $('#nrevNote').hidden = !say;
  $('#nrevNote').textContent = say;
}
$('#nrev').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  const st = nrev.st;
  if (!b || !st || st.state !== 'ready') return;
  const text = b.id === 'nquiz' ? Review.quizPrompt(st) : Review.reviewPrompt(st);
  askHere(text);
});
// a link of the note: the note it points to, as Cortex resolved it from the note's own folder (else asked by its name)
nbody.addEventListener('click', (e) => {
  const ph = e.target.closest('.nphoto');
  if (ph) { showPhoto(ph.querySelector('img')); return; }
  const qa = e.target.closest('.qbox [data-qnote]');
  if (qa) { e.preventDefault(); openNoteView(qa.dataset.qnote); return; }
  const a = e.target.closest('a.wl');
  if (a) {
    e.preventDefault();
    const hit = (nstate.open?.outgoing || []).find((o) => o.target === a.dataset.wl);
    openNoteView(hit?.id || a.dataset.wl, { absent: Boolean(hit && !hit.id) }); // le lien d'une tâche faite d'un mail : openMail
    return;
  }
  // [voir](#Une section): its heading, in this page (no step in the history: « ‹ » and the back gesture stay right)
  const anchor = e.target.closest('a[data-anchor]');
  if (anchor) {
    e.preventDefault();
    let want = anchor.dataset.anchor;
    try { want = decodeURIComponent(want); } catch { /* as written */ }
    const h = [...nbody.querySelectorAll('h1, h2, h3, h4, h5, h6')].find((x) => slug(CortexNoteView.textOf(x)) === slug(want) || x.id === want);
    if (h) h.scrollIntoView({ block: 'start' });
    return;
  }
  if (e.target.closest('[data-nreload]')) openNoteView(nbody.dataset.id, { push: false });
});
// the automatic lists of the note (```dataview, ```tasks: lib/query.js), computed on the PC (POST /api/query: the
// notes it has already read) and drawn by public/query-view.js; kept until a change on the PC (notesChanged)
function fillQueries(from) {
  const seq = nstate.read;
  nbody.querySelectorAll('.qbox[data-q]').forEach(async (box) => {
    const q = nstate.queries[Number(box.dataset.q)];
    if (!q) return;
    const key = [q.lang, from, q.source].join('\u0000');
    let r = nstate.qcache.get(key);
    if (!r) {
      try { r = await post('/api/query', { lang: q.lang, source: q.source, from }); nstate.qcache.set(key, r); } catch (e) {
        if (e.status === 401) return; // la page de connexion (post)
        r = { ok: false, message: said(e).message };
      }
    }
    if (seq !== nstate.read || !box.isConnected) return;
    box.qresult = r;
    box.innerHTML = CortexQuery.html(r, { tick: true, today: T.ymd(new Date()) });
  });
}
// a box ticked: the same route as « Aujourd'hui » (lib/tasks.js checks that the line has not changed meanwhile)
nbody.addEventListener('change', async (e) => {
  const qcb = e.target.closest('.qbox input[data-qtask]');
  if (qcb) { tickQuery(qcb); return; }
  const cb = e.target.closest('input[data-line]');
  const n = nstate.open;
  if (!cb || !n || nstate.busy) return;
  nstate.busy = true;
  nbody.querySelectorAll('input[data-line]').forEach((x) => { x.disabled = true; });
  const line = Number(cb.dataset.line);
  try {
    await post('/api/tasks/toggle', { note: n.id, line, raw: nstate.lines[line], done: cb.checked });
    toast(cb.checked ? 'Tâche cochée' : 'Tâche décochée', 1200);
  } catch (err) {
    if (err.status === 401) return; // la page de connexion (post)
    toast(said(err).message, 5000);
  }
  nstate.busy = false;
  if (reading() && nbody.dataset.id === n.id) openNoteView(n.id, { push: false, quiet: true }); // the line as written now (its ✅ date), or as it is after a change on the PC
});
// a task of an automatic list: ticked in its own note
async function tickQuery(cb) {
  const box = cb.closest('.qbox');
  const t = CortexQuery.tasksOf(box.qresult)[Number(cb.dataset.qtask)];
  const n = nstate.open;
  if (!t || !n || nstate.busy) return;
  nstate.busy = true;
  nbody.querySelectorAll('input[data-line], input[data-qtask]').forEach((x) => { x.disabled = true; });
  try {
    await post('/api/tasks/toggle', { note: t.note, line: t.line, raw: t.raw, done: cb.checked });
    toast(cb.checked ? 'Tâche cochée' : 'Tâche décochée', 1200);
  } catch (err) {
    if (err.status === 401) return; // la page de connexion (post)
    toast(said(err).message, 5000);
  }
  nstate.busy = false;
  nstate.qcache.clear();
  if (reading() && nbody.dataset.id === n.id) openNoteView(n.id, { push: false, quiet: true });
}
nlist.addEventListener('click', (e) => {
  const it = e.target.closest('[data-nid]');
  if (it) { openNoteView(it.dataset.nid); return; }
  if (e.target.closest('[data-nretry]')) findNotes();
});
nq.addEventListener('input', () => { $('#nclear').hidden = !nq.value; clearTimeout(nstate.timer); nstate.timer = setTimeout(askNotes, 150); });
nq.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); askNotes(); nq.blur(); } });
$('#nclear').addEventListener('click', () => { nq.value = ''; nq.focus(); askNotes(); });
$('#nsback').addEventListener('click', () => history.back());
$('#nkinds').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.k) nstate.kind = b.dataset.k; else nstate.recent = !nstate.recent;
  const on = b.dataset.k ? `[data-k="${b.dataset.k}"]` : '#nrecent';
  askNotes();
  $('#nkinds ' + on).focus();
});
nfound.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.nid) openNoteView(b.dataset.nid);
  else if (b.dataset.more) { nstate.kind = b.dataset.more; askNotes(); } else if ('near' in b.dataset) askNear(b); else if ('nretry' in b.dataset) askNotes();
});
// today on the PC (its clock dates the quick notes), not on the phone: another time zone, or around midnight
$('#ntoday').addEventListener('click', async () => {
  let r;
  try { r = await getJson('/api/capture'); } catch (e) {
    if (e.status === 401) return; // la page de connexion (post)
    if (e.name !== 'AbortError') toast(said(e).message, 5000);
    return;
  }
  nstate.today = r.id;
  openNoteView(r.id, { absent: r.exists ? false : 'today' }); // not written yet: said, not asked for
});
// « ‹ » and the phone's own back gesture do the same: the page before (a note, the list)
$('#nback').addEventListener('click', () => { if (history.state?.note) history.back(); else showList(); });
window.addEventListener('popstate', (e) => {
  if (quietPop) { quietPop--; if (!quietPop) afterPop.splice(0).forEach((f) => f()); return; }
  // ce qui a été ouvert après l'entrée où l'on revient se ferme (le menu, la photo, le mode vocal, une vue…)
  const keep = e.state?.tok || e.state?.under; // a note read is inside the view « Notes » it was opened in
  const wasNotes = onScreen().el === notes;
  for (const [name, l] of [...layers].reverse()) { if (l.tok === keep) break; layers.delete(name); l.close(); }
  const id = e.state?.note;
  // an entry left behind (a note read before going elsewhere, a view closed by its tab): skipped, one more step back
  const open = (tok) => [...layers.values()].some((l) => l.tok === tok);
  if ((id && (!wasNotes || (e.state.under && !open(e.state.under)))) || (e.state?.tok && !open(e.state.tok))) { history.back(); return; }
  if (id) { if (onScreen().el !== notes) goScreen('notes'); openNoteView(id, { push: false, absent: e.state.absent || false }); } else if (reading()) showList();
});
if (!history.state) history.replaceState({ depth: 0 }, '');

// « Note rapide » : the text (typed, or dictated with the mic) goes under « ## Notes rapides » of today's note
const MAX_CAPTURE = 2000; // lib/capture.js: counted the same way, said before sending
async function capture(text) {
  text = String(text || '').trim();
  if (!text || state.capturing) return;
  const kept = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[\t ]+/g, ' ').trim()).filter(Boolean).join('\n');
  if (kept.length > MAX_CAPTURE) { toast(`Note rapide trop longue : ${MAX_CAPTURE} caractères au plus (${kept.length} ici). Écris le reste dans une note.`, 6000); return; }
  state.capturing = true;
  sendState();
  try {
    const r = await post('/api/capture', { text });
    q.value = '';
    grow();
    toast(`Noté à ${r.time} dans ton journal du jour`, 3000);
    journalWritten(r.id);
  } catch (e) {
    if (e.status === 401) return; // la page de connexion (post)
    toast(said(e).message, 7000); // the text stays in the box
  } finally {
    state.capturing = false;
    sendState();
  }
}
// ---------- Lire plus tard : a link pasted in the box of the Notes view, the page kept in « Lire plus tard/ » (lib/read-later.js) ----------
// The PC fetches the page (never an address of its own network), writes it as a note and adds its line to the journal.
const isLink = (s) => /^https?:\/\/[^\s<>"]+$/i.test(String(s || '').trim());
function keepState() {
  const show = state.view === 'notes' && isLink(q.value);
  $('#keep').hidden = !show;
  $('#keepGo').disabled = $('#keepNote').disabled = Boolean(state.keeping || state.capturing);
  $('#keepGo').textContent = state.keeping ? 'Lecture de la page…' : 'Garder la page';
  $('#send').setAttribute('aria-label', show ? 'Garder la page' : onScreen().box?.[2] || 'Envoyer');
}
async function keepPage(text) {
  const url = String(text || '').trim();
  if (!isLink(url) || state.keeping) return;
  state.keeping = true;
  sendState();
  try {
    const r = await post('/api/read-later', { url });
    q.value = '';
    grow();
    toast(`Page gardée dans « Lire plus tard » : ${r.title}`, 4000);
    if (r.journal) journalWritten(r.journal);
    else if (!reading() && !nstate.find) findNotes();
  } catch (e) {
    if (e.status === 401) return; // la page de connexion (post)
    toast(said(e).message, 7000); // the link stays in the box
  } finally {
    state.keeping = false;
    sendState();
  }
}
// shared from another app (Android, Cortex installed on the home screen: share_target of manifest.webmanifest): ＋ opens
// filled with the link, « Lien à lire » chosen; nothing is fetched before the user's tap
function sharedLink() {
  const p = new URLSearchParams(location.search);
  if (!p.has('url') && !p.has('text')) return;
  history.replaceState(history.state, '', location.pathname); // a reload does not paste it again
  const found = [p.get('url'), ...String(p.get('text') || '').split(/\s+/)].map((x) => String(x || '').trim()).find(isLink);
  if (found) addOpen({ text: found, kind: 'link' });
}
$('#keepGo').addEventListener('click', () => keepPage(q.value));
$('#keepNote').addEventListener('click', () => capture(q.value)); // the link only, as a quick note

// a quick note or a photo just written: the journal on screen drawn again (created a moment ago or not), or the list
function journalWritten(id) {
  nstate.today = id;
  if (history.state?.note === id && history.state.absent) { const { absent, ...was } = history.state; history.replaceState(was, ''); } // it exists now
  if (reading() && nbody.dataset.id === id) openNoteView(id, { push: false, quiet: true });
  else if (onScreen().el === notes && !reading() && !nstate.find) findNotes();
}

// ---------- Photo : un tableau, un polycopié, rangé avec le journal du jour (POST /api/capture/photo, lib/capture-photo.js) ----------
// Made smaller here first (2560 px, JPEG): fast on mobile data. Drawn on a canvas, turned upright by its EXIF
// orientation, and sent without any of its metadata (place, phone). The PC encodes it again anyway.
const PHOTO_SIDE = 2560;
const MAX_PHOTO = 15 * 1024 * 1024; // lib/capture-photo.js
const photos = { queue: [], now: null, busy: false, done: 0, total: 0 };
// la session finie : la légende revient ; les photos, non (trop lourdes) : dit, sans promettre qu'elles ne sont pas arrivées
registerKept('photos', {
  save() { const all = [photos.now, ...photos.queue].filter(Boolean); return all.length ? { n: all.length, caption: all.map((x) => x.caption).filter(Boolean).join('\n') } : null; },
  restore(v) {
    if (v.caption) putBack('notes', v.caption);
    return v.n > 1 ? `${v.n} photos ne sont peut-être pas parties : regarde ton journal du jour, puis reprends-les.` : 'Ta photo n\'est peut-être pas partie : regarde ton journal du jour, puis reprends-la.';
  },
});
async function shrinkPhoto(file) {
  let pic = null;
  let url = null;
  try { pic = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {
    url = URL.createObjectURL(file); // a browser without this option: an <img> applies the orientation itself
    const img = new Image();
    img.src = url;
    try { await img.decode(); pic = img; } catch { pic = null; }
  }
  try {
    if (!pic) return file; // a format this browser does not draw (HEIC outside Safari): sent as it is, the PC says
    const w = pic.naturalWidth || pic.width;
    const h = pic.naturalHeight || pic.height;
    const k = Math.min(1, PHOTO_SIDE / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; // a transparent PNG: white, not black, in a JPEG
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(pic, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob && blob.size ? blob : file;
  } finally {
    pic?.close?.();
    if (url) URL.revokeObjectURL(url);
  }
}
const dataUrl = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
// XMLHttpRequest, not fetch: the upload's progress
function uploadPhoto(data, caption, progress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/capture/photo');
    x.setRequestHeader('Content-Type', 'application/json');
    x.setRequestHeader('X-Cortex', '1');
    x.upload.onprogress = (e) => { if (e.lengthComputable) progress(e.loaded / e.total); };
    x.onload = () => {
      if (x.status === 401) signIn();
      let j = {};
      try { j = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status >= 200 && x.status < 300) resolve(j);
      else reject(Object.assign(new Error(j.error || `Erreur ${x.status}`), { status: x.status }));
    };
    x.onerror = () => reject(new TypeError('Failed to fetch')); // said by CortexErrors: no network, the PC off
    x.send(JSON.stringify({ data, caption }));
  });
}
function photoStatus(text, part) {
  const box = $('#pup');
  box.hidden = !text;
  if (!text) return;
  $('#pupText').textContent = text;
  const bar = $('#pupBar');
  if (part == null) bar.removeAttribute('value'); else bar.value = Math.round(part * 100);
}
// the photos chosen (one from the camera, or several from the gallery): sent one after the other; the caption (the text of
// the box) goes with the first one, and comes back through back(text) if it is not sent. → false: too long, nothing taken
function addPhotos(files, caption, back) {
  const list = [...(files || [])];
  if (!list.length) return false;
  const kept = caption.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[\t ]+/g, ' ').trim()).filter(Boolean).join('\n');
  if (kept.length > MAX_CAPTURE) { toast(`Légende trop longue : ${MAX_CAPTURE} caractères au plus (${kept.length} ici).`, 6000); return false; }
  list.forEach((file, i) => photos.queue.push({ file, caption: i ? '' : caption, back }));
  photos.total += list.length;
  pumpPhotos();
  return true;
}
async function pumpPhotos() {
  if (photos.busy) return;
  photos.busy = true;
  let item;
  while ((item = photos.queue.shift())) {
    photos.now = item;
    const which = photos.total > 1 ? ` ${photos.done + 1} sur ${photos.total}` : '';
    try {
      photoStatus(`Préparation de la photo${which}…`, null);
      const blob = await shrinkPhoto(item.file);
      if (blob.size > MAX_PHOTO) throw new Error(`Photo trop lourde : ${MAX_PHOTO / 1048576} Mo au plus.`);
      const data = await dataUrl(blob);
      photoStatus(`Envoi de la photo${which}…`, 0);
      const r = await uploadPhoto(data, item.caption, (part) => photoStatus(`Envoi de la photo${which}… ${Math.round(part * 100)} %`, part));
      photos.done++;
      toast(photos.total > 1 ? `Photo ${photos.done} sur ${photos.total} ajoutée au journal du jour` : 'Photo ajoutée au journal du jour', 3000);
      journalWritten(r.id);
    } catch (e) {
      if (e.status === 401) return; // la page de connexion (uploadPhoto)
      const left = photos.queue.length;
      photos.queue = [];
      if (item.caption) item.back(item.caption); // not lost
      toast(said(e).message + (left ? ` ${left} autre${left > 1 ? 's' : ''} photo${left > 1 ? 's' : ''} non envoyée${left > 1 ? 's' : ''}.` : ''), 8000);
    }
  }
  photos.busy = false;
  photos.now = null;
  photos.done = 0;
  photos.total = 0;
  photoStatus('');
}
for (const id of ['#camIn', '#galIn']) {
  $(id).addEventListener('change', (e) => { 
    if (addPhotos(e.target.files, q.value.trim(), (t) => { if (!q.value.trim()) { q.value = t; grow(); } })) { q.value = ''; grow(); }
    e.target.value = ''; // the same photo may be chosen again
  });
}
$('#cam').addEventListener('click', () => $('#camIn').click());
$('#gal').addEventListener('click', () => $('#galIn').click());
// a photo of a note at full screen; a tap, « Fermer » or Échap closes it
function showPhoto(img) {
  if (!img || !img.complete || !img.naturalWidth) return; // not shown (online only, gone): nothing to enlarge
  const box = $('#nphoto');
  $('#nphotoImg').src = img.currentSrc || img.src;
  $('#nphotoImg').alt = img.alt;
  box.hidden = false;
  openLayer('photo', closePhoto);
  $('#nphotoClose').focus();
}
function closePhoto() { $('#nphoto').hidden = true; $('#nphotoImg').removeAttribute('src'); dropLayer('photo'); }
$('#nphoto').addEventListener('click', closePhoto);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#nphoto').hidden) closePhoto(); });
// an image the PC does not give (online only, not found): named, as before
nbody.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.closest('.nphoto')) return;
  const s = document.createElement('span');
  s.className = 'nimg';
  s.textContent = img.alt;
  img.closest('.nphoto').replaceWith(s);
}, true);

