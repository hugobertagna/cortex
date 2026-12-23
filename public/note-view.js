// What a note shows besides plain Markdown, the same on the PC (public/app/markdown.js) and on the phone
// (public/m/notes.js): its formulas ($…$, $$…$$) and its callouts (> [!note]). The note itself is never rewritten: it reads
// the same in Obsidian.
//   takeFormulas(text)  before Markdown: each formula becomes a mark (Markdown would eat its _ and \), as many lines as before
//   putFormulas(root, list)  after the cleaning, in an inert document: each mark becomes a <span class="fx"> that holds the
//     formula as written, drawn at once if KaTeX is there, else when it has loaded (/vendor/katex/, asked for only by a note
//     that has a formula). A formula KaTeX refuses, too big or trapped keeps its text.
//   callouts(root, note)  note: its id
// Loaded by index.html and m.html, and by the tests through require().
(function (root) {
  'use strict';
  const MARK = '\uE010';
  const END = '\uE011';
  const MARKS = /\uE010(\d+)\uE011((?:\n[ \t>]*(?=\n|$))*)/g;
  const MAX = 1000; // formulas drawn in one note
  const MAX_INLINE = 1000; // characters
  const MAX_BLOCK = 5000;
  const BLOCK_LINES = 200;

  // ---------- finding them ----------
  // « de $5 à 10$ » : two prices, not a formula: it starts with a number and holds a word, an accent or a currency
  const priced = (s) => /^\s*\d/.test(s) && /[^\x00-\x7f]|\s\p{L}{2,}(?:[\s.,;]|$)/u.test(s.replace(/\\[a-z]+\s*\{[^{}]*\}|\\[a-z]+/gi, '')); // eslint-disable-line no-control-regex
  // passed over as they are: a link of the brain, an HTML tag, the address of a link, an address
  const OVER = { '[': /\[\[[^[\]\n]{1,900}\]\]/y, '<': /<\/?[a-z][^<>\n]{0,900}>/iy, ']': /\]\([^()\s]{0,900}\)/y, h: /https?:\/\/[^\s<>]{1,900}/y };
  // the formulas of one line; every step moves forward, so a line made to be slow is read in linear time
  function inLine(line, keep) {
    if (!line.includes('$')) return line;
    let out = '';
    let from = 0; // what is copied so far
    let i = 0;
    const put = (end, tex, block) => { out += line.slice(from, i) + keep(tex, block, line.slice(i, end)); i = from = end; };
    while (i < line.length) {
      const c = line[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '`') {
        let n = 1; while (line[i + n] === '`') n++;
        let j = i + n; let close = -1;
        for (const stop = Math.min(line.length, j + 2000); j < stop && close < 0;) { // the same run of ` closes
          if (line[j] !== '`') { j++; continue; }
          let k = 1; while (line[j + k] === '`') k++;
          if (k === n) close = j + k; else j += k;
        }
        i = close > 0 ? close : i + n;
        continue;
      }
      const over = Object.hasOwn(OVER, c) ? OVER[c] : null;
      if (over) { over.lastIndex = i; const m = over.exec(line); i += m ? m[0].length : 1; continue; }
      if (c !== '$') { i++; continue; }
      if (line[i + 1] === '$') {
        const j = line.slice(i + 2, i + 4 + MAX_BLOCK).indexOf('$$');
        const tex = j > 0 ? line.slice(i + 2, i + 2 + j) : '';
        if (tex.trim()) put(i + 4 + j, tex.trim(), true); else i += 2;
        continue;
      }
      // « 5$ » : a price; « $ x » : a lone dollar
      if (/[\p{L}\p{N}]/u.test(line[i - 1] || '') || /\s|^$/.test(line[i + 1] || '')) { i++; continue; }
      let j = i + 1;
      for (const stop = Math.min(line.length, i + MAX_INLINE); j < stop && line[j] !== '$' && line[j] !== '`'; j++) if (line[j] === '\\') j++;
      if (line[j] !== '$') { i = Math.min(j, line.length); continue; }
      const tex = line.slice(i + 1, j);
      if (/\s$/.test(tex) || /\d/.test(line[j + 1] || '')) { i = j; continue; } // this $ may open another
      if (priced(tex)) { i = j + 1; continue; }
      put(j + 1, tex, false);
    }
    return out + line.slice(from);
  }
  function takeFormulas(text) {
    const src = String(text ?? '');
    const list = [];
    if (!src.includes('$')) return { text: src, list };
    const keep = (tex, block, raw) => (list.length < MAX ? MARK + (list.push({ tex, block, raw }) - 1) + END : raw);
    const lines = src.split('\n');
    let fence = '';
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const f = /^[ \t>]*(?:[-*+][ \t]+)?(`{3,}|~{3,})(.*)$/.exec(l);
      if (fence) { if (f && f[1].startsWith(fence) && !f[2].trim()) fence = ''; continue; }
      if (f && !(f[1][0] === '`' && f[2].includes('`'))) { fence = f[1]; continue; }
      if (!l.includes('$')) continue;
      const lead = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?/.exec(l)[0];
      if (l.startsWith('$$', lead.length) && !l.includes('$$', lead.length + 2)) { // $$ alone: up to the line that ends with $$
        const inner = [l.slice(lead.length + 2)];
        let end = -1;
        let size = inner[0].length;
        for (let j = i + 1; j < Math.min(lines.length, i + BLOCK_LINES) && end < 0; j++) {
          const x = lines[j].replace(/^[ \t]*(?:>[ \t]?)*/, '').trimEnd();
          size += x.length;
          if (!x || size > MAX_BLOCK) break;
          const at = x.indexOf('$$');
          if (at >= 0 && at !== x.length - 2) break;
          if (at >= 0) end = j;
          inner.push(at >= 0 ? x.slice(0, at) : x);
        }
        const tex = inner.join('\n').trim();
        if (end > 0 && tex) {
          lines[i] = lead + keep(tex, true, '$$' + inner.join('\n') + '$$');
          for (let j = i + 1; j <= end; j++) lines[j] = /^[ \t>]*/.exec(lines[j])[0].trimEnd();
          i = end;
          continue;
        }
      }
      lines[i] = inLine(l, keep);
    }
    return { text: lines.join('\n'), list };
  }

  // ---------- drawing them ----------
  // a formula that defines commands may grow without end: not drawn. What it asks to be trusted (a link, an image, a class)
  // is refused, and the whole formula stays as written.
  const DEFINES = /\\(?:[gex]?def|let|futurelet|global|long|(?:re)?newcommand|providecommand)(?![a-z])/i;
  const FAR = 60; // em: nothing is drawn further than that from its place
  const CLEAN = { USE_PROFILES: { html: true, svg: true, mathMl: true }, FORBID_TAGS: ['a', 'img', 'image', 'style', 'form', 'input', 'button', 'use', 'foreignobject', 'video', 'audio', 'picture', 'source'], FORBID_ATTR: ['id', 'name', 'href', 'xlink:href', 'src'] };
  const drawn = new Map(); // what is typed around a formula does not draw it again
  function draw(tex, block) {
    const key = (block ? '$$' : '$') + tex;
    if (drawn.has(key)) return drawn.get(key);
    let html = null;
    let asks = false;
    try {
      if (!DEFINES.test(tex)) {
        html = root.katex.renderToString(tex, { displayMode: block, throwOnError: true, strict: 'ignore', trust: () => { asks = true; return false; }, maxSize: 20, maxExpand: 500 });
        // the source kept by KaTeX in <annotation>: the cleaning would leave it as text
        html = root.neutralizeRemote(root.DOMPurify.sanitize(html.replace(/<annotation[^>]*>[^<]*<\/annotation>/g, ''), CLEAN));
        for (const st of html.matchAll(/ style="([^"]*)"/g)) for (const m of st[1].matchAll(/(-?\d[\d.]*)em/g)) if (Math.abs(Number(m[1])) > FAR) asks = true;
      }
    } catch { html = null; }
    if (asks || !html) html = null;
    if (drawn.size > 3000) drawn.clear();
    drawn.set(key, html);
    return html;
  }
  function paint(el) {
    const block = el.classList.contains('block');
    const text = el.textContent;
    const html = draw(text.slice(block ? 2 : 1, block ? -2 : -1), block);
    el.dataset.fx = html ? 'on' : 'bad';
    if (html) { el.dataset.tex = text; el.innerHTML = html; } else el.title = 'Cette formule ne se lit pas : la voici telle qu\'elle est écrite.';
  }
  let loading = null;
  function load() {
    loading ||= new Promise((ok, ko) => {
      const doc = root.document;
      const css = doc.createElement('link');
      css.rel = 'stylesheet'; css.href = '/vendor/katex/katex.min.css';
      const js = doc.createElement('script');
      js.src = '/vendor/katex/katex.min.js';
      js.onload = ok; js.onerror = () => { css.remove(); js.remove(); ko(new Error('KaTeX')); };
      doc.head.append(css, js);
    });
    loading.catch(() => { loading = null; }); // asked again by the next note
    return loading;
  }
  // what waits on the page, a little at a time: a long note never holds it
  let timer = 0;
  function later() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const until = Date.now() + 40;
      for (const el of root.document.querySelectorAll('.fx[data-fx="wait"]')) {
        if (Date.now() > until) { later(); return; }
        paint(el);
      }
    }, 0);
  }
  function putFormulas(box, list) {
    if (!list.length) return;
    const own = box.ownerDocument;
    const back = (s) => s.replace(MARKS, (m, n, blank) => (list[n] ? list[n].raw + (list[n].raw.includes('\n') ? '' : blank) : m));
    const walk = own.createTreeWalker(box, 4 /* SHOW_TEXT */);
    const texts = [];
    for (let t = walk.nextNode(); t; t = walk.nextNode()) if (t.data.includes(MARK)) texts.push(t);
    const until = Date.now() + 60;
    let waits = false;
    for (const t of texts) {
      if (t.parentElement?.closest('code, pre')) { t.data = back(t.data); continue; } // code indented by spaces
      const parts = own.createDocumentFragment();
      let at = 0;
      for (const m of t.data.matchAll(/\uE010(\d+)\uE011/g)) {
        const f = list[m[1]];
        if (!f) continue;
        const el = own.createElement('span');
        el.className = f.block ? 'fx block' : 'fx';
        el.textContent = f.block ? `$$${f.tex}$$` : `$${f.tex}$`;
        el.dataset.fx = 'wait';
        parts.append(t.data.slice(at, m.index), el);
        at = m.index + m[0].length;
        if (root.katex && Date.now() < until) paint(el); else waits = true;
      }
      parts.append(t.data.slice(at));
      t.replaceWith(parts);
    }
    box.querySelectorAll('*').forEach((el) => { // the text of an image, a title
      for (const a of el.attributes) if (a.value.includes(MARK)) a.value = back(a.value);
    });
    if (!waits) return;
    if (root.katex) later(); else load().then(later, () => {});
  }

  // the text of a title as it is written in the note (its address, #u_n), its formulas drawn or not
  function textOf(el) {
    if (!el.querySelector('.fx[data-tex]')) return el.textContent;
    const copy = el.cloneNode(true);
    copy.querySelectorAll('.fx[data-tex]').forEach((f) => { f.textContent = f.dataset.tex; });
    return copy.textContent;
  }

  // ---------- callouts: > [!type] Title, folded by > [!type]- ----------
  // the types of Obsidian, and those of a report (Critical, High…): [drawn as, icon, title when it has none]
  const KINDS = {
    note: ['note', 'note', 'Note'], info: ['info', 'note', 'Info'], abstract: ['info', 'cards', 'Résumé'], summary: ['info', 'cards', 'Résumé'], tldr: ['info', 'cards', 'Résumé'], todo: ['info', 'check', 'À faire'],
    tip: ['tip', 'star', 'Astuce'], hint: ['tip', 'star', 'Astuce'], important: ['tip', 'star', 'Important'], success: ['success', 'check', 'Réussi'], check: ['success', 'check', 'Réussi'], done: ['success', 'check', 'Fait'],
    question: ['question', 'help', 'Question'], help: ['question', 'help', 'Aide'], faq: ['question', 'help', 'Questions'], warning: ['warning', 'warn', 'Attention'], caution: ['warning', 'warn', 'Attention'], attention: ['warning', 'warn', 'Attention'],
    failure: ['danger', 'x', 'Échec'], fail: ['danger', 'x', 'Échec'], missing: ['danger', 'x', 'Manquant'], danger: ['danger', 'warn', 'Danger'], error: ['danger', 'warn', 'Erreur'], bug: ['bug', 'warn', 'Bug'],
    example: ['example', 'book', 'Exemple'], quote: ['quote', 'pen', 'Citation'], cite: ['quote', 'pen', 'Citation'],
    critical: ['critical', 'flag', 'Critical'], high: ['high', 'flag', 'High'], medium: ['medium', 'flag', 'Medium'], low: ['low', 'flag', 'Low'],
  };
  // a folded callout the user opened stays open when its note is drawn again (each key typed, a change from elsewhere)
  const folds = new Map();
  root.document?.addEventListener('click', (e) => { // Enter and Space too; « toggle » would come after a redraw
    const d = e.target.closest?.('summary')?.parentElement;
    if (d?.dataset.fold) folds.set(d.dataset.fold, !d.open);
  });
  function callouts(box, note = '') {
    const own = box.ownerDocument;
    for (const bq of box.querySelectorAll('blockquote')) {
      const p = bq.firstElementChild;
      const head = p?.localName === 'p' ? p.firstChild : null;
      const m = head?.nodeType === 3 && /^\s*\[!([\w-]{1,40})\]([+-]?)[ \t]*/.exec(head.data);
      if (!m) continue;
      const [kind, icon, label] = (Object.hasOwn(KINDS, m[1].toLowerCase()) && KINDS[m[1].toLowerCase()]) || ['note', 'note', m[1].charAt(0).toUpperCase() + m[1].slice(1)];
      head.data = head.data.slice(m[0].length);
      const title = own.createElement('span'); // the first line, with its bold and its formulas
      for (let n = p.firstChild; n; n = p.firstChild) {
        const cut = n.nodeType === 3 ? n.data.indexOf('\n') : -1;
        if (cut >= 0) { title.append(n.data.slice(0, cut)); n.data = n.data.slice(cut + 1); break; }
        n.remove();
        if (n.localName === 'br') break;
        title.append(n);
      }
      if (!p.textContent.trim() && !p.firstElementChild) p.remove();
      if (!title.textContent.trim() && !title.firstElementChild) title.textContent = label;
      const el = own.createElement(m[2] ? 'details' : 'div');
      el.className = 'callout callout-' + kind;
      if (m[2]) {
        el.dataset.fold = `${note}\n${textOf(title)}`;
        if (folds.get(el.dataset.fold) ?? m[2] === '+') el.setAttribute('open', '');
      }
      const top = own.createElement(m[2] ? 'summary' : 'div');
      top.className = 'callout-title';
      top.innerHTML = root.CortexIcons.icon(icon);
      top.append(title);
      if (m[2]) top.insertAdjacentHTML('beforeend', root.CortexIcons.icon('down'));
      el.append(top, ...bq.childNodes);
      bq.replaceWith(el);
    }
  }

  const api = { takeFormulas, putFormulas, textOf, callouts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CortexNoteView = api;
})(typeof window !== 'undefined' ? window : globalThis);
