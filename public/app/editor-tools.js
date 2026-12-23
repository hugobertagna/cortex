/* Cortex page — export and print, editor helpers (toolbar, keys, paste), autocomplete of [[ and #.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- export ----------------
function cleanForPlatform(src) {
  let { body } = splitFrontmatter(src);
  body = body.replace(/!\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, (_, t) => `[image: ${t.split('/').pop()}]`);
  body = body.replace(/\[\[([^\]|#]+)(#[^\]|]*)?(\|([^\]]*))?\]\]/g, (_, t, a, __, alias) => alias || t.split('/').pop());
  body = body.replace(/^>\s*\[!(\w+)\][+-]?\s*(.*)$/gm, (_, type, title) => `> **${title || type.toUpperCase()}**`);
  return body.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
$('#btnCopy').addEventListener('click', () => copyText($('#editor').value, 'Note copiée'));
const copyForPlatform = () => copyText(cleanForPlatform($('#editor').value), 'Copié pour HackerOne, sans propriétés ni [[liens]]');
const copyText = (text, said) => navigator.clipboard.writeText(text).then(() => toast(said), (e) => toastError(e, null, 'Pas copié : '));
$('#btnPrint').addEventListener('click', () => {
  renderPreview();
  setTimeout(() => window.print(), 150);
});
// printing takes the light theme, then gives the user's own back: public/theme.js

// ---------------- editor helpers ----------------
function wrapSel(before, after = before, placeholder = '') {
  const ed = $('#editor');
  const { selectionStart: s, selectionEnd: e, value } = ed;
  const sel = value.slice(s, e) || placeholder;
  ed.setRangeText(before + sel + after, s, e, 'end');
  if (!value.slice(s, e)) ed.setSelectionRange(s + before.length, s + before.length + sel.length);
  ed.focus();
  ed.dispatchEvent(new Event('input'));
}
function insertBlock(text) {
  const ed = $('#editor');
  const s = ed.selectionStart;
  const prefix = s > 0 && ed.value[s - 1] !== '\n' ? '\n\n' : '';
  ed.setRangeText(prefix + text, s, ed.selectionEnd, 'end');
  ed.focus();
  ed.dispatchEvent(new Event('input'));
}
function linePrefix(prefix) {
  const ed = $('#editor');
  const s = ed.value.lastIndexOf('\n', ed.selectionStart - 1) + 1;
  ed.setRangeText(prefix, s, s, 'end');
  ed.focus();
  ed.dispatchEvent(new Event('input'));
}
const FORMATS = {
  h2: () => linePrefix('## '),
  bold: () => wrapSel('**', '**', 'gras'),
  italic: () => wrapSel('*', '*', 'italique'),
  code: () => wrapSel('`', '`', 'code'),
  codeblock: () => wrapSel('\n```http\n', '\n```\n', 'GET / HTTP/1.1'),
  link: () => { wrapSel('[[', ']]', ''); updateAutocomplete(); },
  task: () => linePrefix('- [ ] '),
  table: () => insertBlock('| Colonne | Colonne |\n| --- | --- |\n|  |  |\n'),
  // an automatic list (lib/query.js): the open tasks due within a week, as the Tasks plugin of Obsidian writes it
  query: () => insertBlock('```tasks\nnot done\ndue before next week\nsort by due\n```\n'),
};
$('#toolbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fmt]');
  if (!b) return;
  const f = b.dataset.fmt;
  if (f.startsWith('callout:')) {
    return insertCallout(f.split(':')[1]);
  }
  FORMATS[f]?.();
});
const CALLOUTS = { critical: 'Sévérité : Critical', high: 'Sévérité : High', medium: 'Sévérité : Medium', low: 'Sévérité : Low', note: 'Note', warning: 'Attention' };
const insertCallout = (type) => insertBlock(`> [!${type}] ${CALLOUTS[type]}\n> \n`);
$('#editor').addEventListener('keydown', (e) => {
  if (acState.open && handleAcKey(e)) return;
  const ed = e.target;
  if (e.key === 'Tab') {
    e.preventDefault();
    ed.setRangeText('  ', ed.selectionStart, ed.selectionEnd, 'end');
    ed.dispatchEvent(new Event('input'));
  } else if (e.key === 'Enter' && !e.shiftKey) {
    // continue lists / tasks / quotes
    const s = ed.selectionStart;
    const lineStart = ed.value.lastIndexOf('\n', s - 1) + 1;
    const line = ed.value.slice(lineStart, s);
    const m = line.match(/^(\s*)([-*+]\s+\[[ xX]\]\s+|[-*+]\s+|(\d+)\.\s+|>\s?)(.*)$/);
    if (!m) return;
    e.preventDefault();
    if (!m[4].trim()) { ed.setRangeText('', lineStart, s, 'end'); ed.dispatchEvent(new Event('input')); return; }
    let marker = m[2];
    if (m[3]) marker = Number(m[3]) + 1 + '. ';
    else marker = marker.replace(/\[[xX]\]/, '[ ]');
    ed.setRangeText('\n' + m[1] + marker, s, ed.selectionEnd, 'end');
    ed.dispatchEvent(new Event('input'));
  } else if (e.ctrlKey && !e.shiftKey && ['b', 'i', 'k'].includes(e.key.toLowerCase())) {
    e.preventDefault();
    FORMATS[{ b: 'bold', i: 'italic', k: 'link' }[e.key.toLowerCase()]]();
  } else if (e.key === '[' && ed.value[ed.selectionStart - 1] === '[' && ed.selectionStart === ed.selectionEnd) {
    // auto-close [[ ]]
    e.preventDefault();
    const s = ed.selectionStart;
    ed.setRangeText('[]]', s, s, 'start');
    ed.setSelectionRange(s + 1, s + 1);
    ed.dispatchEvent(new Event('input'));
  }
});
// paste / drop images -> _assets
async function uploadImage(file) {
  const cur = state.current; // where it was pasted: another note may be on screen once it is written
  const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
  const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
  const name = file.name && file.name !== 'image.png' ? file.name : `capture-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.${ext}`;
  const { path } = await api('/api/asset', { method: 'POST', body: { name, data } });
  if (state.current === cur) insertBlock(`![[${path}]]\n`);
  else {
    const n = await api('/api/note?id=' + encodeURIComponent(cur.id));
    await api('/api/note', { method: 'PUT', body: { id: n.id, content: `${n.content.replace(/\s+$/, '')}\n\n![[${path}]]\n`, baseMtime: n.mtime } });
  }
  toast('Image ajoutée dans _assets/');
}
$('#editor').addEventListener('paste', (e) => {
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
  if (file) { e.preventDefault(); uploadImage(file).catch((err) => toastError(err, null, 'Image pas ajoutée : ')); }
});
$('#editor').addEventListener('drop', (e) => {
  const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
  if (file) { e.preventDefault(); uploadImage(file).catch((err) => toastError(err, null, 'Image pas ajoutée : ')); }
});

// ---------------- autocomplete [[ and # ----------------
const acState = { open: false, items: [], sel: 0, start: 0, kind: 'link' };
function caretCoords(ta, pos) {
  const div = document.createElement('div');
  const cs = getComputedStyle(ta);
  for (const p of ['boxSizing', 'width', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderLeftWidth', 'tabSize', 'wordSpacing', 'textIndent']) div.style[p] = cs[p];
  Object.assign(div.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', top: '0', left: '-9999px' });
  div.textContent = ta.value.slice(0, pos);
  const span = document.createElement('span');
  span.textContent = ta.value.slice(pos, pos + 1) || '.';
  div.appendChild(span);
  document.body.appendChild(div);
  const r = { top: span.offsetTop, left: span.offsetLeft, height: parseFloat(cs.lineHeight) || 20 };
  div.remove();
  return r;
}
function updateAutocomplete() {
  const ed = $('#editor');
  const pos = ed.selectionStart;
  const before = ed.value.slice(Math.max(0, pos - 200), pos);
  let m = before.match(/\[\[([^\][\n|#]*)$/);
  if (m) {
    const q = m[1].toLowerCase();
    let items = state.notes.filter((n) => !n.isTemplate && (n.id.toLowerCase().includes(q))).sort((a, b) => {
      const an = a.id.split('/').pop().toLowerCase(); const bn = b.id.split('/').pop().toLowerCase();
      return (bn.startsWith(q) - an.startsWith(q)) || an.length - bn.length;
    }).slice(0, 8).map((n) => ({ label: n.id.split('/').pop(), hint: n.folder, value: linkNameFor(n.id) }));
    if (q && !resolve(m[1])) items.push({ label: `Créer « ${m[1]} »`, value: m[1], create: true });
    return openAc('link', pos - m[1].length, items);
  }
  m = before.match(/(^|\s)#([\p{L}\p{N}_\-/]+)$/u);
  if (m) {
    const q = m[2].toLowerCase();
    api('/api/tags').then((tags) => {
      const items = tags.filter((t) => t.tag.includes(q) && t.tag !== q).slice(0, 8).map((t) => ({ label: '#' + t.tag, hint: t.count + ' notes', value: t.tag }));
      openAc('tag', pos - m[2].length, items);
    });
    return;
  }
  closeAc();
}
function openAc(kind, start, items) {
  if (!items.length) return closeAc();
  Object.assign(acState, { open: true, items, sel: 0, start, kind });
  const ed = $('#editor');
  const c = caretCoords(ed, ed.selectionStart);
  const rect = ed.getBoundingClientRect();
  const box = $('#autocomplete');
  box.innerHTML = items.map((it, i) => `<div class="ac-item ${i === 0 ? 'sel' : ''} ${it.create ? 'create' : ''}" data-i="${i}">${esc(it.label)}${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</div>`).join('');
  box.style.left = Math.min(rect.left + c.left, innerWidth - 300) + 'px';
  box.style.top = Math.min(rect.top + c.top - ed.scrollTop + c.height + 4, innerHeight - 260) + 'px';
  box.classList.remove('hidden');
}
function closeAc() { acState.open = false; $('#autocomplete').classList.add('hidden'); }
function handleAcKey(e) {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    acState.sel = (acState.sel + (e.key === 'ArrowDown' ? 1 : -1) + acState.items.length) % acState.items.length;
    $$('#autocomplete .ac-item').forEach((el, i) => el.classList.toggle('sel', i === acState.sel));
    return true;
  }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickAc(acState.sel); return true; }
  if (e.key === 'Escape') { e.preventDefault(); closeAc(); return true; }
  return false;
}
function pickAc(i) {
  const it = acState.items[i];
  const ed = $('#editor');
  const pos = ed.selectionStart;
  if (acState.kind === 'link') {
    const closing = ed.value.slice(pos, pos + 2) === ']]';
    ed.setRangeText(it.value + (closing ? '' : ']]'), acState.start, pos, 'end');
    ed.setSelectionRange(acState.start + it.value.length + 2, acState.start + it.value.length + 2);
  } else {
    ed.setRangeText(it.value + ' ', acState.start, pos, 'end');
  }
  closeAc();
  ed.focus();
  ed.dispatchEvent(new Event('input'));
  closeAc();
}
$('#autocomplete').addEventListener('mousedown', (e) => { const it = e.target.closest('[data-i]'); if (it) { e.preventDefault(); pickAc(Number(it.dataset.i)); } });
$('#editor').addEventListener('blur', () => setTimeout(closeAc, 150));
$('#editor').addEventListener('click', closeAc);
