/* Cortex page — the integrated terminal.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- integrated terminal (VS Code-like bottom panel) ----------------
const termState = { id: null, xterm: null, fit: null, es: null, open: false, queue: '', flushTimer: null, resizeTimer: null };

function ensureXterm() {
  if (termState.xterm) return termState.xterm;
  if (!window.Terminal) { $('#termHost').innerHTML = '<div class="term-msg">Terminal indisponible.</div>'; return null; }
  const t = new window.Terminal({
    fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
    fontSize: 13,
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: 5000,
    allowTransparency: false,
    // dark in both themes (#termPanel is .keep-dark): the programs run here (Claude Code, git…) pick their colors
    // for a dark terminal, and a light background would make some of them unreadable
    theme: {
      background: '#000000', foreground: '#d6d6da', cursor: '#c9c3ff', cursorAccent: '#000000', selectionBackground: 'rgba(201,195,255,0.3)',
      black: '#1c1c21', brightBlack: '#5c5c64', red: '#ff5c7a', brightRed: '#ff7a92', green: '#8fd8c0', brightGreen: '#a9e6d2',
      yellow: '#f2cf63', brightYellow: '#f7dc8a', blue: '#6fb2ff', brightBlue: '#94c6ff', magenta: '#c9c3ff', brightMagenta: '#ddd8ff',
      cyan: '#7fd3e8', brightCyan: '#a3e2f0', white: '#d6d6da', brightWhite: '#ffffff',
    },
  });
  const fit = new window.FitAddon.FitAddon();
  t.loadAddon(fit);
  t.open($('#termHost'));
  t.onData((d) => termSend(d));
  // Ctrl+C copies when text is selected, Ctrl+V pastes (like VS Code / Windows Terminal)
  t.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown' || !e.ctrlKey) return true;
    const k = e.key.toLowerCase();
    if (k === 'c' && t.hasSelection()) { navigator.clipboard.writeText(t.getSelection()); t.clearSelection(); return false; }
    if (k === 'v') { navigator.clipboard.readText().then((txt) => txt && termSend(txt)); return false; }
    if (e.code === 'Backquote') return false; // panel toggle, handled globally
    return true;
  });
  termState.xterm = t;
  termState.fit = fit;
  new ResizeObserver(() => termFit()).observe($('#termHost'));
  return t;
}
function termFit() {
  if (!termState.open || !termState.fit) return;
  try { termState.fit.fit(); } catch { return; }
  clearTimeout(termState.resizeTimer);
  termState.resizeTimer = setTimeout(() => {
    if (termState.id) api('/api/term/resize', { method: 'POST', body: { id: termState.id, cols: termState.xterm.cols, rows: termState.xterm.rows } }).catch(() => {});
  }, 120);
}
function termSend(data) {
  if (!termState.id) return;
  termState.queue += data;
  if (termState.flushTimer) return;
  termState.flushTimer = setTimeout(async () => {
    const chunk = termState.queue;
    termState.queue = '';
    termState.flushTimer = null;
    try { await api('/api/term/input', { method: 'POST', body: { id: termState.id, data: chunk } }); }
    catch { termState.xterm?.write('\r\n\x1b[90m[session terminée — clique + pour en ouvrir une autre]\x1b[0m\r\n'); termState.id = null; }
  }, 8);
}
function currentFolder() {
  if (state.scope && state.scope !== '~') return state.scope;
  return state.current?.data?.folder || '';
}
// trust: '' = the server warns first when the folder holds files Claude Code would obey (.claude/, .mcp.json,
// CLAUDE.md…, maybe written by someone else in a synced folder); 'open' = there all the same; 'neutral' = an
// empty folder of Cortex's own. Answers true once a shell runs, false otherwise (the warning shown, an error).
async function termStart(folder = '', trust = '') {
  const t = ensureXterm();
  if (!t) return false;
  if (termState.id) termKill();
  $('#termWarn').classList.add('hidden');
  termFit();
  t.reset();
  let r;
  try { r = await api('/api/term/start', { method: 'POST', body: { folder, cols: t.cols, rows: t.rows, ...(trust ? { trust } : {}) } }); }
  catch (e) { t.write('\x1b[31m' + e.message + '\x1b[0m\r\n'); return false; }
  if (r.warn) {
    $('#termCwd').textContent = r.cwd;
    $('#termCwd').title = r.cwd;
    $('#termWarnFiles').innerHTML = r.files.map((f) => `<li>${esc(f)}</li>`).join('');
    $('#termWarnOpen').onclick = () => termStart(folder, 'open');
    $('#termWarnNeutral').onclick = () => termStart(folder, 'neutral');
    $('#termWarn').classList.remove('hidden');
    $('#termWarnNeutral').focus();
    return false;
  }
  termState.id = r.id;
  $('#termCwd').textContent = r.cwd;
  $('#termCwd').title = r.cwd;
  termState.es?.close();
  const es = new EventSource(`/api/term/stream?id=${encodeURIComponent(r.id)}&token=${encodeURIComponent(state.termToken)}`);
  termState.es = es;
  es.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.t === 'o') t.write(m.d);
    else if (m.t === 'x') {
      t.write(`\r\n\x1b[90m[processus terminé (${m.code})]\x1b[0m\r\n`);
      if (termState.id === r.id) termState.id = null;
      es.close();
    }
  };
  es.onerror = () => es.close(); // no auto-reconnect: it would replay the backlog twice
  t.focus();
  return true;
}
function termKill() {
  if (termState.id) api('/api/term/kill', { method: 'POST', body: { id: termState.id } }).catch(() => {});
  termState.es?.close();
  termState.id = null;
}
async function toggleTerminal(on = !termState.open) {
  termState.open = on;
  $('#termPanel').classList.toggle('hidden', !on);
  $('.main').classList.toggle('term-open', on);
  $('#actTerm').classList.toggle('active', on);
  if (!on) return;
  if (!termState.id) await termStart(currentFolder());
  else { termFit(); termState.xterm?.focus(); }
}
// run a command in the terminal (opens it if needed)
async function termRun(cmd) {
  if (!termState.open) await toggleTerminal(true);
  if (!termState.id) await termStart(currentFolder());
  setTimeout(() => termSend(cmd + '\r'), 600); // let the shell prompt appear first
}
$('#actTerm').addEventListener('click', () => toggleTerminal());
$('#termHide').addEventListener('click', () => toggleTerminal(false));
$('#termNew').addEventListener('click', () => termStart(''));
$('#termHere').addEventListener('click', () => termStart(currentFolder()));
$('#termKill').addEventListener('click', () => { termKill(); toggleTerminal(false); });
// drag the top edge to resize
$('#termResize').addEventListener('mousedown', (e) => {
  e.preventDefault();
  const main = $('.main');
  const startY = e.clientY;
  const startH = $('#termPanel').getBoundingClientRect().height;
  $('#termResize').classList.add('drag');
  const move = (ev) => {
    const h = Math.max(120, Math.min(startH + (startY - ev.clientY), main.clientHeight - 120));
    main.style.setProperty('--term-h', h + 'px');
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    $('#termResize').classList.remove('drag');
    store.set('termH', main.style.getPropertyValue('--term-h'));
    termFit();
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
});
