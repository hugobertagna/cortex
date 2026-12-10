/* Cortex page — markdown rendering, the side panels (links, properties, outline).
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- markdown rendering ----------------
marked.setOptions({ gfm: true, breaks: false });
function splitFrontmatter(src) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { fm: null, body: src };
  const fm = [];
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w\-. ]+):\s*(.*)$/);
    if (kv) fm.push([kv[1], kv[2]]);
    else if (/^\s*-\s+/.test(line) && fm.length) fm[fm.length - 1][1] += (fm[fm.length - 1][1] ? ', ' : '') + line.replace(/^\s*-\s+/, '');
  }
  return { fm, body: src.slice(m[0].length) };
}
// tex: an answer of the assistant, where a formula may also be written \(…\) or \[…\]
function preprocess(body, { tex = false } = {}) {
  // a formula ($…$, $$…$$) becomes one opaque word (public/math.js), before Markdown, the links and the tags read it
  body = CortexMath.protect(body, { brackets: tex });
  // protect code from wikilink / tag substitution
  const stash = [];
  const keep = (s) => { stash.push(s); return `\u0000${stash.length - 1}\u0000`; };
  let out = body.replace(/(```|~~~)[\s\S]*?\1/g, keep).replace(/`[^`\n]+`/g, keep);
  // bounded, and no « [ » in a target: a note full of « [[ » (synced from elsewhere) is read in linear time
  out = out.replace(/(!?)\[\[([^[\]|#\n]{1,300})(#[^\]|\n]{0,300})?(\|[^\]\n]{0,300})?\]\]/g, (_, bang, target, anchor, alias) => {
    target = target.trim();
    if (bang) {
      if (IMG_EXT.test(target)) {
        // resolved later against the note's real folder (fixLocalRefs), Obsidian-style names included
        const width = alias ? alias.slice(1).trim() : '';
        return `<img data-local="${esc(target)}" alt="${esc(target)}"${/^\d+$/.test(width) ? ` width="${width}"` : ''}>`;
      }
      const id = resolve(target);
      return id ? `\n\n<div class="embed" data-embed="${esc(id)}">Chargement…</div>\n\n` : `<a class="wikilink unresolved" data-target="${esc(target)}">${esc(target)}</a>`;
    }
    const id = resolve(target);
    const label = alias ? alias.slice(1).trim() : target + (anchor || '');
    return `<a class="wikilink${id ? '' : ' unresolved'}" data-target="${esc(id || target)}" data-anchor="${esc((anchor || '').slice(1))}">${esc(label)}</a>`;
  });
  out = out.replace(/(^|[\s(])#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu, (_, pre, tag) => `${pre}<a class="tag" data-tag="${esc(tag.toLowerCase())}">#${esc(tag)}</a>`);
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[i]);
}
const CALLOUT_ICONS = { note: 'ℹ', info: 'ℹ', tip: '💡', success: '✓', warning: '⚠', question: '?', danger: '⛔', bug: '🐞', example: '▸', quote: '❝', critical: '●', high: '●', medium: '●', low: '●' };
// What a note shows never loads anything from the internet by itself (public/safe-html.js), on the PC as on the
// phone: a note can come from someone else (a shared or synced folder, a task or a card the assistant wrote after
// reading a mail or a page), and ![](https://pirate/?d=…) would leak data without a click. Its web images become
// a placeholder; « Afficher les images distantes de cette note » shows them, for that note, until Cortex is
// closed (remoteShown), never by itself. The assistant's answers and its cards always stay blocked (no note).
// No <style>, no <form>, no position:fixed/sticky/absolute nor z-index (a note drawn over the page), ids and
// names prefixed (an id in a note never hides one of the page).
const NOTE_PURIFY = { ADD_ATTR: ['data-target', 'data-tag', 'data-embed', 'data-anchor', 'data-local'], FORBID_TAGS: ['style', 'form'], SANITIZE_NAMED_PROPS: true };
const remoteShown = new Set(); // ids of the notes whose web images the user asked to see, this session only
const webImageViews = new WeakMap(); // element -> what draws it again once the images are allowed
function onWebImagesShown(el, redraw) { webImageViews.set(el, redraw); }
function safeStyles(root) {
  root.querySelectorAll('[style]').forEach((el) => {
    if (/^(fixed|sticky|absolute)$/i.test(el.style.position)) el.style.removeProperty('position');
    el.style.removeProperty('z-index');
    if (!el.getAttribute('style').trim()) el.removeAttribute('style');
  });
}
// html: already cleaned by DOMPurify. Returns a <template> (an inert document: nothing loads while it is worked
// on) whose content is safe to show. note: as for renderMarkdown.
function noteFragment(html, note = null) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const web = []; // the web images' addresses, kept out of the HTML while it is neutralized
  tpl.content.querySelectorAll('img').forEach((img) => {
    img.removeAttribute('data-web-img');
    const src = (img.getAttribute('src') || '').trim();
    if (!/^https?:\/\//i.test(src)) return;
    img.setAttribute('data-web-img', String(web.push(src) - 1));
    img.removeAttribute('src');
  });
  tpl.innerHTML = neutralizeRemote(tpl.innerHTML);
  const root = tpl.content;
  const shown = note !== null && remoteShown.has(note);
  let blocked = 0;
  root.querySelectorAll('img[data-web-img], img[data-blocked-src], img[data-blocked-srcset]').forEach((img) => {
    const url = web[Number(img.getAttribute('data-web-img'))];
    img.removeAttribute('data-web-img');
    if (shown && url && !img.hasAttribute('data-blocked-srcset')) {
      img.setAttribute('src', url);
      img.setAttribute('referrerpolicy', 'no-referrer');
      return;
    }
    if (url) blocked++;
    const ph = document.createElement('span');
    ph.className = 'web-img-off';
    ph.textContent = 'Image distante bloquée';
    if (url) ph.title = url;
    img.replaceWith(ph);
  });
  safeStyles(root);
  // a web link opens in the browser, never in Cortex's window: an <area> of an image map like an <a>
  root.querySelectorAll('a[href], area[href]').forEach((a) => {
    if (/^https?:/i.test(a.getAttribute('href'))) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } else if (a.localName === 'area') a.removeAttribute('href');
  });
  CortexMath.mark(root); // the formulas: a span each, drawn by KaTeX once in the page
  if (blocked && note !== null) {
    const bar = document.createElement('div');
    bar.className = 'web-img-bar';
    bar.innerHTML = `<span>${blocked > 1 ? `${blocked} images d'Internet ne sont pas chargées` : 'Une image d\'Internet n\'est pas chargée'} : le site qui les donne saurait que tu lis cette note.</span><button class="btn" data-show-web="${esc(note)}">Afficher les images distantes de cette note</button>`;
    root.prepend(bar);
  }
  return tpl;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-show-web]');
  if (!b) return;
  e.preventDefault();
  remoteShown.add(b.dataset.showWeb);
  for (let el = b.parentElement; el; el = el.parentElement) {
    const redraw = webImageViews.get(el);
    if (redraw) { redraw(); return; }
  }
});
// note: the id of the note shown (its web images may then be allowed by a click); null for anything else
// (an answer of the assistant, a card, a draft): web images always blocked
function renderMarkdown(src, { note = null, tex = false } = {}) {
  const { fm, body } = splitFrontmatter(src);
  const tpl = noteFragment(DOMPurify.sanitize(marked.parse(preprocess(body, { tex })), NOTE_PURIFY), note);
  const root = tpl.content;
  // callouts: > [!type] Title
  for (const bq of root.querySelectorAll('blockquote')) {
    const p = bq.querySelector('p');
    const m = p && p.innerHTML.match(/^\[!(\w+)\]([+-]?)\s*([^\n<]*)(?:\n|<br>)?/);
    if (!m) continue;
    const type = m[1].toLowerCase();
    p.innerHTML = p.innerHTML.slice(m[0].length);
    if (!p.innerHTML.trim()) p.remove();
    const div = document.createElement('div');
    div.className = 'callout callout-' + type;
    const title = m[3].trim() || type.charAt(0).toUpperCase() + type.slice(1);
    div.innerHTML = `<div class="callout-title"><span>${CALLOUT_ICONS[type] || '▸'}</span>${esc(title)}</div>`;
    while (bq.firstChild) div.appendChild(bq.firstChild);
    bq.replaceWith(div);
  }
  root.querySelectorAll('input[type=checkbox]').forEach((cb, i) => { cb.removeAttribute('disabled'); cb.dataset.task = i; });
  root.querySelectorAll('pre').forEach((pre) => pre.insertAdjacentHTML('beforeend', '<button class="btn copy">copier</button>'));
  root.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => { h.id = 'h-' + slug(h.textContent); });
  let props = '';
  if (fm && fm.length) props = `<table class="props-table">${fm.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v.replace(/^\[|\]$/g, ''))}</td></tr>`).join('')}</table>`;
  return props + tpl.innerHTML;
}
const slug = (s) => s.toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

// Images and local links in a note point to files next to THAT note (its real folder on disk),
// which for mounted sources is not the vault: route them through the server's resolver.
const isExternal = (u) => /^(https?:|data:|blob:|mailto:|#|\/api\/|\/file\/|\/vendor\/)/i.test(u);
function localFileUrl(fromId, src, extra = '') {
  return `/api/file?from=${encodeURIComponent(fromId)}&src=${encodeURIComponent(src)}${extra}`;
}
function fixLocalRefs(root, fromId) {
  root.querySelectorAll('img').forEach((img) => {
    const src = img.dataset.local || img.getAttribute('src') || '';
    if (!src || isExternal(src)) return;
    img.setAttribute('src', localFileUrl(fromId, src));
    img.loading = 'lazy';
    img.onerror = () => { img.replaceWith(Object.assign(document.createElement('span'), { className: 'img-missing', textContent: 'Image introuvable : ' + src })); };
  });
  root.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href');
    if (!href || isExternal(href) || /^[a-z]+:/i.test(href)) return;
    a.dataset.localHref = href; // handled on click: open the note/PDF inside Cortex
    a.dataset.from = fromId;
    a.setAttribute('href', '#');
  });
}

function renderPreview() {
  if (!state.current) return;
  const el = $('#preview');
  el.innerHTML = renderMarkdown($('#editor').value, { note: state.current.id });
  onWebImagesShown(el, renderPreview);
  fixLocalRefs(el, state.current.id);
  fillEmbeds(el);
  fillQueries(el, state.current.id);
  renderOutline();
  updateWordCount();
}
// ---------------- automatic lists: ```dataview and ```tasks blocks (lib/query.js) ----------------
// The block stays text in the note (the editor, the file, read_note of the assistant); the preview shows what it
// asks for, computed by the server (POST /api/query) and drawn by public/query-view.js (every text escaped there).
// Results are kept until the notes or the tasks change (SSE change / tasks: refreshQueries), so typing in the
// editor redraws them without asking again. readOnly: the note beside, a card of the map (ticked in its own tab).
const queryState = { cache: new Map(), timer: null };
function fillQueries(root, from, { readOnly = false } = {}) {
  root.querySelectorAll('pre > code').forEach((code) => {
    const lang = [...code.classList].map((c) => /^language-(\w+)$/.exec(c)?.[1]).find((l) => CortexQuery.LANGS.includes(l));
    if (!lang) return;
    const box = document.createElement('div');
    box.className = 'qbox';
    box.dataset.qlang = lang;
    box.dataset.qfrom = from || '';
    if (readOnly) box.dataset.qreadonly = '1';
    box.qsource = code.textContent;
    code.parentElement.replaceWith(box);
    drawQuery(box);
  });
}
function paintQuery(box, r) {
  box.qresult = r;
  box.innerHTML = CortexQuery.html(r, { tick: !box.dataset.qreadonly, today: CortexTasks.ymd(new Date()) });
}
function drawQuery(box) {
  const key = [box.dataset.qlang, box.dataset.qfrom, box.qsource].join('\u0000');
  const hit = queryState.cache.get(key);
  if (hit && !(hit instanceof Promise)) { paintQuery(box, hit); return; }
  if (!box.qresult) paintQuery(box, null);
  setTimeout(() => { // a block being typed: asked once the typing pauses
    if (!box.isConnected) return;
    let ask = queryState.cache.get(key);
    if (!(ask instanceof Promise)) {
      if (queryState.cache.size > 200) queryState.cache.clear();
      ask = api('/api/query', { method: 'POST', body: { lang: box.dataset.qlang, source: box.qsource, from: box.dataset.qfrom } })
        .catch((e) => ({ ok: false, message: e.message, failed: true }));
      queryState.cache.set(key, ask);
      ask.then((r) => { if (queryState.cache.get(key) === ask) { if (r.failed) queryState.cache.delete(key); else queryState.cache.set(key, r); } });
    }
    ask.then((r) => { if (box.isConnected) paintQuery(box, r); });
  }, hit ? 0 : 250);
}
// the notes or the tasks changed: every list on screen is asked again (the old result stays until the new one)
function refreshQueries() {
  clearTimeout(queryState.timer);
  queryState.timer = setTimeout(() => {
    queryState.cache.clear();
    document.querySelectorAll('.qbox').forEach(drawQuery);
  }, 150);
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('.qbox [data-qnote]');
  if (!a) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) openSide(a.dataset.qnote); else openNote(a.dataset.qnote);
});
// a box of the list: the task ticked in its own note (the route of the home page, which checks the line)
document.addEventListener('change', async (e) => {
  const cb = e.target.closest('.qbox input[data-qtask]');
  if (!cb) return;
  const box = cb.closest('.qbox');
  const t = CortexQuery.tasksOf(box.qresult)[Number(cb.dataset.qtask)];
  if (!t || box.dataset.qreadonly) return;
  box.querySelectorAll('input[data-qtask]').forEach((x) => { x.disabled = true; });
  try {
    if (state.current?.id === t.note && state.current.dirty) await save(); // what is typed in that note first
    await api('/api/tasks/toggle', { method: 'POST', body: { note: t.note, line: t.line, raw: t.raw, done: cb.checked } });
    toast(cb.checked ? 'Tâche cochée' : 'Tâche décochée');
  } catch (err) { toastError(err); }
  refreshQueries();
});

// transclusions ![[note]] (one level deep)
function fillEmbeds(el) {
  el.querySelectorAll('.embed[data-embed]').forEach(async (box) => {
    try {
      const n = await api('/api/note?id=' + encodeURIComponent(box.dataset.embed));
      if (n.kind === 'doc' && n.docType === 'excalidraw') { fillDrawingEmbed(box, n); return; } // a drawing: its picture (public/app/drawing.js)
      if (n.kind === 'pdf') {
        box.innerHTML = `<div class="embed-title" data-target="${esc(n.id)}">↳ ${esc(n.id.split('/').pop())}</div><iframe class="pdf-embed" src="${esc(n.fileUrl)}#view=FitH"></iframe>`;
        return;
      }
      const inner = splitFrontmatter(n.content).body.replace(/!\[\[[^\]]+\]\]/g, '');
      box.innerHTML = `<div class="embed-title" data-target="${esc(n.id)}">↳ ${esc(n.id)}</div>` + noteFragment(DOMPurify.sanitize(marked.parse(preprocess(inner)), NOTE_PURIFY)).innerHTML;
      fixLocalRefs(box, n.id);
    } catch { box.textContent = 'Note introuvable'; }
  });
}
$('#preview').addEventListener('click', async (e) => {
  const wl = e.target.closest('.wikilink, .embed-title, .draw-embed');
  if (wl) {
    e.preventDefault();
    const target = wl.dataset.target;
    const id = state.byId.has(target) ? target : resolve(target);
    if (id && (e.ctrlKey || e.metaKey)) openSide(id); // Ctrl+click: beside this note
    else if (id) openNote(id);
    else if (confirm(`Créer la note « ${target} » ?`)) createNote(target);
    return;
  }
  const local = e.target.closest('a[data-local-href]');
  if (local) {
    e.preventDefault();
    const href = decodeURIComponent(local.dataset.localHref.split('#')[0]);
    // a link to another note (.md) or an indexed PDF opens inside Cortex; other files open in a new view
    const asNote = resolve(href.replace(/^\.?\//, '')) || resolve(href.split('/').pop());
    if (asNote && !/\.(png|jpe?g|gif|webp|svg)$/i.test(href)) return openNote(asNote);
    try {
      const r = await api(localFileUrl(local.dataset.from, href, '&as=id'));
      if (r.indexed) return openNote(r.id);
      window.open(localFileUrl(local.dataset.from, href), '_blank', 'noopener');
    } catch { toast('Fichier introuvable : ' + href); }
    return;
  }
  const tag = e.target.closest('.tag');
  if (tag) return searchFor('#' + tag.dataset.tag);
  const cb = e.target.closest('input[data-task]');
  if (cb) return toggleTask(Number(cb.dataset.task));
  const copy = e.target.closest('.copy');
  if (copy) {
    navigator.clipboard.writeText(copy.parentElement.querySelector('code')?.textContent || '');
    copy.textContent = 'copié ✓';
    setTimeout(() => (copy.textContent = 'copier'), 1200);
  }
});
function toggleTask(index) {
  const ed = $('#editor');
  let i = -1;
  let inCode = false;
  const lines = ed.value.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    if (inCode) return line;
    const m = line.match(/^(\s*[-*+]\s+\[)([ xX])(\].*)$/);
    if (m && ++i === index) return m[1] + (m[2] === ' ' ? 'x' : ' ') + m[3];
    return line;
  });
  ed.value = lines.join('\n');
  ed.dispatchEvent(new Event('input'));
}

// ---------------- side panels ----------------
function renderSidePanels(note) {
  const bl = note.backlinks || [];
  $('#blCount').textContent = bl.length;
  $('#backlinks').innerHTML = bl.length ? bl.map((b) => `<div class="item" data-id="${esc(b.id)}">${esc(b.id.split('/').pop())}${b.context.map((c) => `<div class="bl-ctx">${esc(c)}</div>`).join('')}</div>`).join('') : '<div class="none">Aucune note ne pointe ici</div>';
  const seen = new Set();
  const ol = (note.outgoing || []).filter((l) => { const k = l.id || 'ghost:' + l.target; if (seen.has(k)) return false; seen.add(k); return true; });
  $('#olCount').textContent = ol.length;
  $('#outlinks').innerHTML = ol.length ? ol.map((l) => l.id
    ? `<div class="item" data-id="${esc(l.id)}">${esc(l.id.split('/').pop())}</div>`
    : `<div class="item ghost" data-create="${esc(l.target)}" title="Cliquer pour créer">${esc(l.target)} (à créer)</div>`).join('') : '<div class="none">Aucun lien</div>';
  const fm = note.frontmatter || {};
  const rows = Object.entries(fm);
  $('#props').innerHTML = rows.length || note.tags.length ? `<table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(Array.isArray(v) ? v.join(', ') : v)}</td></tr>`).join('')}
    <tr><td>tags</td><td>${note.tags.map((t) => `<span class="tag" data-tag="${esc(t)}">#${esc(t)}</span>`).join(' ')}</td></tr>
    <tr><td>mots</td><td>${note.words}</td></tr></table>` : '<div class="none">Pas de frontmatter</div>';
  renderLocalGraph();
}
for (const sel of ['#backlinks', '#outlinks']) {
  $(sel).addEventListener('click', (e) => {
    const it = e.target.closest('.item');
    if (!it) return;
    if (it.dataset.id) openNote(it.dataset.id);
    else if (it.dataset.create) createNote(it.dataset.create);
  });
}
$('#props').addEventListener('click', (e) => { const t = e.target.closest('[data-tag]'); if (t) searchFor('#' + t.dataset.tag); });

function renderOutline() {
  const lines = $('#editor').value.split('\n');
  const out = [];
  let inCode = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    const m = !inCode && line.match(/^(#{1,6})\s+(.+)$/);
    if (m) out.push({ level: m[1].length, text: m[2], line: i });
  });
  $('#outline').innerHTML = out.length ? out.map((h) => `<div data-line="${h.line}" data-slug="${esc(slug(h.text))}" style="padding-left:${(h.level - 1) * 12 + 6}px">${esc(h.text)}</div>`).join('') : '<div class="none">Aucun titre</div>';
}
$('#outline').addEventListener('click', (e) => {
  const d = e.target.closest('[data-line]');
  if (!d) return;
  if (state.mode !== 'edit') {
    const h = $('#preview').querySelector('#h-' + CSS.escape(d.dataset.slug));
    if (h) h.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  if (state.mode !== 'read') gotoLine(Number(d.dataset.line));
});
function gotoLine(line) {
  const ed = $('#editor');
  const pos = ed.value.split('\n').slice(0, line).join('\n').length + (line ? 1 : 0);
  ed.focus();
  ed.setSelectionRange(pos, pos);
  const { top } = caretCoords(ed, pos);
  ed.scrollTop = top - 60;
}
function updateWordCount() {
  const txt = $('#editor').value;
  const words = splitFrontmatter(txt).body.split(/\s+/).filter(Boolean).length;
  $('#sbWords').textContent = state.current ? `${words} mots` : '';
}
