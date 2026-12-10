// Formulas of a note: $…$ in a line and $$…$$ on its own, as in Obsidian, drawn by KaTeX (served by Cortex from
// /vendor/katex/, fonts included: nothing comes from the internet). Shared by the page of the PC, the phone's page
// and the tests (require).
//
// Three steps, so that no caller has to carry anything along:
//   protect(md)  before marked: each formula becomes one opaque word (its TeX in hexadecimal between two private
//                characters), which Markdown, the [[links]], the #tags and DOMPurify leave alone. Code is skipped
//                (``` fences, `inline`), « \$ » is a dollar, and « 5 $ et 10 $ » is not a formula: an opening $ is
//                followed by something, a closing $ follows something and is not followed by a digit (pandoc's rule).
//   mark(root)   on the cleaned HTML, still inert: each word becomes <span class="math" data-tex="…">$…$</span>
//                (the source as text, so that a title's anchor or a copy keeps it); a word that ended in an
//                attribute or in code goes back to its source.
//   typeset()    in the page: KaTeX is loaded at the first formula, then draws every span not drawn yet. mark() asks
//                for it by itself, before the next paint.
// KaTeX runs with trust: false (no \href, \url, \includegraphics, \html…: a formula cannot make a link nor load a
// file) and its output goes through neutralizeRemote (safe-html.js) like the rest of a note. One linear reading of
// the text, no backtracking: a note full of « $ » or « ` » costs what it weighs.
(function (root) {
  'use strict';
  const OPEN = '';
  const CLOSE = '';
  const MAX_INLINE = 2000; // characters of a formula in a line
  const MAX_BLOCK = 20000; // characters of a $$…$$ formula
  const WORD = new RegExp(`${OPEN}([di])([0-9a-f]*)${CLOSE}`, 'g');

  const toHex = (s) => { let h = ''; for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0'); return h; };
  const fromHex = (h) => { let s = ''; for (let i = 0; i + 4 <= h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return s; };
  const word = (tex, display) => OPEN + (display ? 'd' : 'i') + toHex(tex) + CLOSE;
  const source = (tex, display) => (display ? `$$${tex}$$` : `$${tex}$`);
  const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === undefined;
  const isDigit = (c) => c >= '0' && c <= '9';

  // the end of the code that starts at i (a fence at the start of a line, or `inline`), else -1
  function codeEnd(s, i, lineStart, dead) {
    const c = s[i];
    let k = i;
    while (s[k] === c) k++;
    const run = k - i;
    if (lineStart && run >= 3) { // ``` or ~~~ : up to the line that closes it, or the end of the text
      let at = s.indexOf('\n', k);
      while (at !== -1) {
        let j = at + 1;
        while (s[j] === ' ' && j - at <= 3) j++;
        let e = j;
        while (s[e] === c) e++;
        if (e - j >= run) { const nl = s.indexOf('\n', e); return nl === -1 ? s.length : nl; }
        at = s.indexOf('\n', at + 1);
      }
      return s.length;
    }
    if (c !== '`') return -1;
    // `inline` : closed by the same number of backticks, before the end of the paragraph
    if (dead.has(run)) return -1;
    let j = k;
    for (;;) {
      j = s.indexOf('`', j);
      if (j === -1) { dead.add(run); return -1; }
      let e = j;
      while (s[e] === '`') e++;
      if (e - j === run) return s.slice(k, j).includes('\n\n') ? -1 : e;
      j = e;
    }
  }

  // md -> md where every formula is one opaque word. brackets: also \(…\) and \[…\] (an answer of the assistant).
  // lines: the text keeps its number of lines (the line breaks of a $$…$$ follow its word), for a caller that
  // counts them (the phone ticks a task by its line)
  function protect(md, { brackets = false, lines = false } = {}) {
    const s = String(md == null ? '' : md).replace(/[]/g, '');
    if (!s.includes('$') && !(brackets && s.includes('\\'))) return s;
    const n = s.length;
    const dead = new Set();
    let out = '';
    let from = 0; // what is before is already in out
    let i = 0;
    let lineStart = true;
    const put = (start, end, tex, display) => {
      out += s.slice(from, start) + word(tex, display);
      if (lines) for (let k = start; k < end; k++) if (s[k] === '\n') out += '\n';
      from = end;
      i = end;
      lineStart = false;
    };
    // the next « \) » or « \] » : asked for growing positions only, so found once (a text full of « \( » stays linear)
    const closes = {};
    const nextClose = (close, at) => {
      if (closes[close] === -1) return -1;
      if (closes[close] === undefined || closes[close] < at) closes[close] = s.indexOf(close, at);
      return closes[close];
    };
    while (i < n) {
      const c = s[i];
      if (c === '\n') { lineStart = true; i++; continue; }
      if (lineStart && (c === ' ' || c === '\t')) { i++; continue; }
      if (c === '`' || (c === '~' && lineStart)) {
        const end = codeEnd(s, i, lineStart, dead);
        if (end !== -1) { i = end; lineStart = false; continue; }
        while (s[i] === c) i++;
        lineStart = false;
        continue;
      }
      if (c === '\\') {
        const open = s[i + 1];
        if (brackets && (open === '(' || open === '[')) {
          const close = open === '(' ? '\\)' : '\\]';
          const max = open === '(' ? MAX_INLINE : MAX_BLOCK;
          const j = nextClose(close, i + 2);
          const tex = j === -1 || j - i > max + 2 ? '' : s.slice(i + 2, j);
          if (tex.trim() && tex.length <= max && !(open === '(' && tex.includes('\n\n'))) { put(i, j + 2, tex.trim(), open === '['); continue; }
        }
        i += 2; // « \$ » is a dollar, « \\ » a backslash
        lineStart = false;
        continue;
      }
      if (c === '$') {
        if (s[i + 1] === '$') { // $$ … $$
          let j = i + 2;
          const stop = Math.min(n, i + 2 + MAX_BLOCK);
          let end = -1;
          while (j < stop) {
            if (s[j] === '\\') { j += 2; continue; }
            if (s[j] === '$' && s[j + 1] === '$') { end = j; break; }
            j++;
          }
          // a formula of a quotation or of a callout: without the « > » of its lines
          const tex = end === -1 ? '' : s.slice(i + 2, end).replace(/\n[ \t]*(?:>[ \t]?)+/g, '\n').trim();
          if (tex) { put(i, end + 2, tex, true); continue; }
          i += 2;
          lineStart = false;
          continue;
        }
        if (!isSpace(s[i + 1])) { // $ … $ in one line
          let j = i + 1;
          const stop = Math.min(n, i + 1 + MAX_INLINE);
          let end = -1;
          while (j < stop) {
            const d = s[j];
            if (d === '\n') break;
            if (d === '\\') { j += 2; continue; }
            if (d === '$') { if (!isSpace(s[j - 1]) && !isDigit(s[j + 1])) end = j; break; }
            j++;
          }
          if (end > i + 1) { put(i, end + 1, s.slice(i + 1, end), false); continue; }
        }
      }
      lineStart = false;
      i++;
    }
    return out + s.slice(from);
  }

  // a text where words remain (an attribute, code, no page to draw in) -> its source again
  const restore = (text) => String(text == null ? '' : text).replace(WORD, (_, kind, hex) => source(fromHex(hex), kind === 'd'));

  const cache = new Map(); // « d|tex » -> HTML drawn by KaTeX
  function draw(tex, display) {
    const key = (display ? 'd' : 'i') + tex;
    let html = cache.get(key);
    if (html === undefined) {
      try {
        html = root.katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, output: 'htmlAndMathml', maxSize: 20, maxExpand: 1000 });
      } catch { html = null; } // a formula KaTeX cannot read at all: its source stays
      if (html && root.neutralizeRemote) html = root.neutralizeRemote(html);
      if (cache.size > 2000) cache.clear();
      cache.set(key, html);
    }
    return html;
  }

  // the cleaned HTML of a note, in a <template> or an element: each word becomes a span waiting for KaTeX
  function mark(node) {
    if (!node || !root.document) return node;
    const doc = root.document;
    const found = [];
    const walker = doc.createTreeWalker(node, 1 | 4); // elements and texts
    for (let cur = walker.nextNode(); cur; cur = walker.nextNode()) {
      if (cur.nodeType === 3) { if (cur.nodeValue.includes(OPEN)) found.push(cur); continue; }
      for (const a of cur.attributes || []) if (a.value.includes(OPEN)) a.value = restore(a.value);
    }
    for (const text of found) {
      if (text.parentElement && text.parentElement.closest('code, pre, textarea, .math')) { text.nodeValue = restore(text.nodeValue); continue; }
      const frag = doc.createDocumentFragment();
      const value = text.nodeValue;
      let last = 0;
      for (const m of value.matchAll(WORD)) {
        if (m.index > last) frag.appendChild(doc.createTextNode(value.slice(last, m.index)));
        const display = m[1] === 'd';
        const tex = fromHex(m[2]);
        const span = doc.createElement('span');
        span.className = display ? 'math math-block' : 'math';
        span.dataset.tex = tex;
        span.textContent = source(tex, display);
        frag.appendChild(span);
        last = m.index + m[0].length;
      }
      if (last < value.length) frag.appendChild(doc.createTextNode(value.slice(last)));
      text.replaceWith(frag);
    }
    if (found.length) later();
    return node;
  }
  // the same on a string of cleaned HTML (the side of a revision card); without a page, the source back
  function markHtml(html) {
    const text = String(html == null ? '' : html);
    if (!text.includes(OPEN)) return text;
    if (!root.document) return restore(text);
    const tpl = root.document.createElement('template');
    tpl.innerHTML = text;
    mark(tpl.content);
    return tpl.innerHTML;
  }

  let loading = null;
  // KaTeX and its style, asked from Cortex at the first formula of the session
  function load() {
    if (root.katex) return Promise.resolve(true);
    if (!root.document) return Promise.resolve(false);
    if (!loading) {
      loading = new Promise((resolve) => {
        const doc = root.document;
        const css = doc.createElement('link');
        css.rel = 'stylesheet';
        css.href = '/vendor/katex/katex.min.css';
        doc.head.appendChild(css);
        const js = doc.createElement('script');
        js.src = '/vendor/katex/katex.min.js';
        js.onload = () => resolve(Boolean(root.katex));
        js.onerror = () => { loading = null; resolve(false); }; // the formulas stay as written, asked again at the next one
        doc.head.appendChild(js);
      });
    }
    return loading;
  }
  // draws the formulas of the page (or of node) that are not drawn yet
  function drawAll(node) {
    const scope = node || root.document;
    if (!scope || !root.katex) return 0;
    let n = 0;
    for (const span of scope.querySelectorAll('.math[data-tex]:not(.math-done)')) {
      const html = draw(span.dataset.tex, span.classList.contains('math-block'));
      span.classList.add('math-done');
      if (html) { span.innerHTML = html; n++; } else span.classList.add('math-error');
    }
    return n;
  }
  async function typeset(node) {
    if (!(await load())) return 0;
    return drawAll(node);
  }
  let queued = false;
  // after mark(): once what was marked is in the page, before the next paint when KaTeX is already there
  function later() {
    if (queued || !root.document) return;
    queued = true;
    const run = () => { queued = false; if (root.katex) drawAll(); else typeset(); };
    if (root.requestAnimationFrame) root.requestAnimationFrame(run); else root.setTimeout(run, 0);
    root.setTimeout(() => { if (root.katex) drawAll(); else typeset(); }, 250); // a page that was hidden, a slow insert
  }

  const api = { protect, restore, mark, markHtml, typeset, load, OPEN, CLOSE };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexMath = api;
})(typeof window !== 'undefined' ? window : globalThis);
