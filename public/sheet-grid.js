// La grille d'un classeur Excel dans Cortex : on clique une cellule, on tape, c'est écrit dans le fichier.
// Rien à installer : le serveur lit et écrit le .xlsx avec son propre moteur (GET / POST /api/office/grid),
// la page affiche une feuille, calcule ce qu'elle sait calculer (public/sheet-calc.js) et envoie chaque
// cellule validée. L'aperçu fidèle (PDF) et l'éditeur complet restent à un bouton, dans la barre du document.
(() => {
  const C = window.CortexSheet;
  const ROWS_STEP = 300; // lignes dessinées, puis « Afficher plus de lignes »
  const MAX_COLS = 80; // colonnes dessinées
  const MAX_ROW = 1048576, MAX_COL = 16384;
  const PASTE_MAX = 5000;
  const HEAD_W = 44;
  const STYLE_KEYS = ['bold', 'italic', 'color', 'fill', 'numFmt'];
  const st = {
    id: null, // le classeur montré
    gen: 0, loading: false, want: 0,
    data: null, sheet: null, mtime: 0,
    cells: new Map(), // ref -> cellule du fichier (et ce qui vient d'être tapé, en attendant le serveur)
    shown: new Map(), // ref -> { text, align, error, stale }
    merges: [], usedRows: 0, usedCols: 0, rows: 0, cols: 0, rowLimit: ROWS_STEP, minRows: 0, minCols: 0,
    cur: { r: 1, c: 1 }, anchor: null, drag: false,
    edit: null, // { r, c, initial, from: 'cell' | 'bar' }
    readonly: false, // Claude modifie le classeur
    pending: 0, // écritures envoyées, pas encore revenues
    dirty: false, // une valeur a changé ici depuis la lecture du fichier
    stale: false, // le fichier a changé sur le disque pendant une saisie
    undo: [], redo: [], clip: null,
  };
  let queue = Promise.resolve(); // les écritures partent une par une, même si on quitte le classeur entre-temps
  const box = () => $('#docSheet');
  const table = () => $('#sgTable');
  const input = () => $('#sgInput');
  const o = () => ({ date1904: !!st.data?.date1904 });
  const visible = () => !box().classList.contains('hidden');

  // ---------- ouvrir, relire ----------
  // note : le classeur ouvert. Montre la grille ; relit le fichier s'il a changé depuis la dernière lecture.
  function show(note) {
    box().classList.remove('hidden');
    if (st.id !== note.id) reset(note.id);
    else if (st.data && st.mtime === note.mtime) return; // ce qui est montré est à jour
    st.want = note.mtime;
    if (st.loading || st.pending) return; // la lecture ou l'écriture en cours rapporte l'état du fichier
    if (st.edit) { st.stale = true; return; } // en pleine saisie : relu quand la cellule est quittée
    if (st.data) { st.undo = []; st.redo = []; } // changé ailleurs : ce qu'on annulerait n'est plus là
    return load();
  }
  function reset(id) {
    endEdit();
    st.gen++;
    Object.assign(st, {
      id, loading: false, want: 0, data: null, sheet: null, mtime: 0, cells: new Map(), shown: new Map(), merges: [],
      rowLimit: ROWS_STEP, minRows: 0, minCols: 0, cur: { r: 1, c: 1 }, anchor: null, drag: false, edit: null,
      readonly: false, pending: 0, dirty: false, stale: false, undo: [], redo: [], clip: null,
    });
    box().classList.remove('readonly');
    $('#sgTabs').innerHTML = '';
    $('#sgNote').classList.add('hidden');
    message('');
    table().tBodies[0].innerHTML = '';
    table().tHead.innerHTML = '';
  }
  function message(text) {
    const el = $('#sgMsg');
    el.textContent = text;
    el.classList.toggle('hidden', !text);
    $('#sgScroll').classList.toggle('hidden', !!text);
    document.querySelector('#docSheet .sg-bar').classList.toggle('off', !!text);
  }
  async function load() {
    const gen = ++st.gen;
    const id = st.id;
    st.loading = true;
    st.stale = false;
    if (!st.data) message('Ouverture du classeur…');
    let data;
    try {
      data = await api('/api/office/grid?id=' + encodeURIComponent(id) + (st.sheet ? '&sheet=' + encodeURIComponent(st.sheet) : ''));
    } catch (e) {
      if (gen !== st.gen) return;
      st.loading = false;
      if (e.data?.pending) { message('Lecture du classeur en cours…'); return; } // son événement « change » le rouvre
      if (e.data?.cloud) { onCloud(); return; }
      st.data = null;
      message("Impossible d'ouvrir ce classeur dans la grille : " + e.message);
      return;
    }
    if (gen !== st.gen) return;
    st.loading = false;
    adopt(data);
    if (st.want && st.want !== st.mtime && !st.pending) { st.want = 0; load(); } // changé pendant la lecture : une fois de plus
  }
  // en ligne uniquement (ses attributs le disent) : la vue texte et « Lire ce fichier », rien n'est téléchargé
  function onCloud() {
    const note = state.current?.data;
    if (!note || note.id !== st.id) return;
    hide();
    pvState.mode = 'cloud';
    showDocText(docHtml({ ...note, textStatus: 'cloud' }), note);
  }
  // l'état du fichier, tel que le serveur vient de le lire
  function adopt(data) {
    st.data = data;
    st.sheet = data.sheet;
    st.mtime = data.mtime;
    st.dirty = false;
    st.cells = new Map(data.cells.map((c) => [c.ref, c]));
    st.merges = (data.merged || []).map(C.parseRange).filter(Boolean);
    let rows = 0, cols = 0;
    for (const c of data.cells) { const p = C.parseRef(c.ref); if (p) { rows = Math.max(rows, p.r); cols = Math.max(cols, p.c); } }
    for (const m of st.merges) { rows = Math.max(rows, m.r2); cols = Math.max(cols, m.c2); }
    st.usedRows = rows;
    st.usedCols = cols;
    message(data.chartSheet ? "Cette feuille est un graphique : il se voit dans l'aperçu." : '');
    renderTabs();
    renderNote();
    render();
  }

  // ---------- dessiner ----------
  function compute() {
    const calc = C.calc([...st.cells.values()], o());
    const old = st.dirty || !!st.data?.recalc; // des valeurs ont changé depuis le dernier calcul d'Excel
    st.shown = new Map();
    for (const cell of st.cells.values()) {
      let v = cell.value, stale = false, unknown = false;
      if (cell.formula) {
        const got = calc.get(cell.ref);
        if (got) v = got.value;
        else if (v == null || v === '') unknown = true; // ni calculée ici, ni par Excel
        else stale = old;
      }
      const d = unknown ? { text: '=' + C.toFrench(cell.formula), align: 'left' } : C.display(v, cell.type, cell.numFmt, o());
      st.shown.set(cell.ref, { ...d, stale, unknown });
    }
  }
  const masterOf = (r, c) => { const m = st.merges.find((x) => r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2); return m ? { r: m.r1, c: m.c1, m } : { r, c, m: null }; };
  function render() {
    compute();
    const data = st.data;
    st.rows = Math.min(Math.max(Math.min(Math.max(st.usedRows + 20, 40), st.rowLimit), st.minRows), MAX_ROW);
    st.cols = Math.min(Math.max(Math.min(Math.max(st.usedCols + 4, 12), MAX_COLS), st.minCols), MAX_COL);
    // largeurs : celles du fichier, sinon selon le contenu ; un nombre n'est jamais coupé
    const fileW = new Map();
    for (const col of data.cols || []) { if (col.width) for (let c = col.min; c <= Math.min(col.max, st.cols); c++) fileW.set(c, Math.max(24, Math.round(col.width * 7 + 5))); }
    const textLen = new Array(st.cols + 1).fill(0), numLen = new Array(st.cols + 1).fill(0);
    for (const [ref, s] of st.shown) {
      const p = C.parseRef(ref);
      if (!p || p.c > st.cols || p.r > st.rows || masterOf(p.r, p.c).m) continue;
      if (s.align === 'left') textLen[p.c] = Math.max(textLen[p.c], Math.min(s.text.length, 32));
      else numLen[p.c] = Math.max(numLen[p.c], s.text.length);
    }
    const widths = [];
    for (let c = 1; c <= st.cols; c++) {
      const fit = numLen[c] * 7.4 + 14;
      widths[c] = Math.round(fileW.has(c) ? Math.max(fileW.get(c), fit) : Math.min(Math.max(72, textLen[c] * 6.8 + 16, fit), 320));
    }
    const t = table();
    t.style.width = HEAD_W + widths.slice(1).reduce((a, b) => a + b, 0) + 'px';
    t.querySelector('colgroup').innerHTML = `<col style="width:${HEAD_W}px">` + widths.slice(1).map((w) => `<col style="width:${w}px">`).join('');
    let head = '<tr><th class="sg-corner"></th>';
    for (let c = 1; c <= st.cols; c++) head += `<th data-c="${c}" scope="col">${C.colName(c)}</th>`;
    t.tHead.innerHTML = head + '</tr>';
    const covered = new Set();
    for (const m of st.merges) for (let r = m.r1; r <= Math.min(m.r2, st.rows); r++) for (let c = m.c1; c <= Math.min(m.c2, st.cols); c++) if (r !== m.r1 || c !== m.c1) covered.add(r + ':' + c);
    const safe = (hex) => (/^[0-9A-Fa-f]{6}$/.test(hex || '') ? '#' + hex : null);
    let html = '';
    for (let r = 1; r <= st.rows; r++) {
      html += `<tr><th data-r="${r}" scope="row">${r}</th>`;
      for (let c = 1; c <= st.cols; c++) {
        if (covered.has(r + ':' + c)) continue;
        const ref = C.refName(r, c);
        const cell = st.cells.get(ref), s = st.shown.get(ref);
        const m = st.merges.find((x) => x.r1 === r && x.c1 === c);
        const span = m ? `${m.c2 > m.c1 ? ` colspan="${Math.min(m.c2, st.cols) - m.c1 + 1}"` : ''}${m.r2 > m.r1 ? ` rowspan="${Math.min(m.r2, st.rows) - m.r1 + 1}"` : ''}` : '';
        if (!s) { html += `<td data-c="${c}"${span}></td>`; continue; }
        const cls = [];
        if (s.align === 'right') cls.push('r'); else if (s.align === 'center') cls.push('c');
        if (cell.bold) cls.push('b');
        if (cell.italic) cls.push('i');
        if (s.error) cls.push('err');
        if (s.stale || s.unknown) cls.push('stale');
        if (s.align === 'left' && !m && !st.shown.has(C.refName(r, c + 1)) && !covered.has(r + ':' + (c + 1))) cls.push('spill');
        const color = safe(cell.color), fill = safe(cell.fill);
        const style = (color ? `color:${color};` : '') + (fill ? `background:${fill};` : '');
        const title = s.unknown ? "Cortex ne sait pas calculer cette formule : Excel affichera son résultat." : s.stale ? "Résultat gardé du fichier : Excel recalculera cette formule à l'ouverture." : '';
        html += `<td data-c="${c}"${span}${cls.length ? ` class="${cls.join(' ')}"` : ''}${style ? ` style="${style}"` : ''}${title ? ` title="${esc(title)}"` : ''}>${esc(s.text)}</td>`;
      }
      html += '</tr>';
    }
    t.tBodies[0].innerHTML = html;
    $('#sgMore').classList.toggle('hidden', st.usedRows + 20 <= st.rows);
    paintSel(false);
  }
  function renderTabs() {
    const tabs = (st.data.sheets || []).filter((s) => !s.hidden || s.name === st.sheet);
    $('#sgTabs').innerHTML = tabs.map((s) => `<button class="sg-tab" role="tab" aria-selected="${s.name === st.sheet}" data-sheet="${esc(s.name)}">${esc(s.name)}</button>`).join('');
  }
  function renderNote() {
    const d = st.data;
    const parts = [];
    if (d.truncated) parts.push(`Grande feuille : la grille s'arrête à la ligne ${st.usedRows}. La suite se voit dans Excel.`);
    if (st.usedCols > MAX_COLS) parts.push(`Les colonnes après ${C.colName(MAX_COLS)} ne sont pas affichées ici.`);
    if (d.charts) parts.push(d.charts > 1 ? `${d.charts} graphiques sur cette feuille : ils se voient dans l'aperçu.` : "Un graphique sur cette feuille : il se voit dans l'aperçu.");
    $('#sgNote').textContent = parts.join(' ');
    $('#sgNote').classList.toggle('hidden', !parts.length || !!d.chartSheet);
  }

  // ---------- sélection ----------
  const tdAt = (r, c) => table().tBodies[0].rows[r - 1]?.querySelector(`td[data-c="${c}"]`) || null;
  function selRange() {
    const a = st.anchor || st.cur, b = st.cur;
    const g = { r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) };
    for (let grown = true; grown;) { // une fusion touchée est prise en entier
      grown = false;
      for (const m of st.merges) {
        if (m.r2 < g.r1 || m.r1 > g.r2 || m.c2 < g.c1 || m.c1 > g.c2) continue;
        if (m.r1 < g.r1 || m.r2 > g.r2 || m.c1 < g.c1 || m.c2 > g.c2) { g.r1 = Math.min(g.r1, m.r1); g.r2 = Math.max(g.r2, m.r2); g.c1 = Math.min(g.c1, m.c1); g.c2 = Math.max(g.c2, m.c2); grown = true; }
      }
    }
    return g;
  }
  const rangeName = (g) => (g.r1 === g.r2 && g.c1 === g.c2 ? C.refName(g.r1, g.c1) : C.refName(g.r1, g.c1) + ':' + C.refName(g.r2, g.c2));
  function place(el, g) {
    const a = tdAt(g.r1, g.c1), z = tdAt(Math.min(g.r2, st.rows), Math.min(g.c2, st.cols)) || a;
    if (!a) { el.classList.add('hidden'); return; }
    const right = Math.max(a.offsetLeft + a.offsetWidth, z.offsetLeft + z.offsetWidth), bottom = Math.max(a.offsetTop + a.offsetHeight, z.offsetTop + z.offsetHeight);
    Object.assign(el.style, { left: a.offsetLeft - 1 + 'px', top: a.offsetTop - 1 + 'px', width: right - a.offsetLeft + 1 + 'px', height: bottom - a.offsetTop + 1 + 'px' });
    el.classList.remove('hidden');
  }
  function paintSel(reveal = true) {
    if (!st.data || st.data.chartSheet) return;
    const cur = st.cur;
    const g = selRange();
    const single = !st.anchor || (st.anchor.r === cur.r && st.anchor.c === cur.c);
    const mm = masterOf(cur.r, cur.c).m;
    place($('#sgCursor'), mm ? mm : { r1: cur.r, c1: cur.c, r2: cur.r, c2: cur.c });
    if (single) $('#sgRange').classList.add('hidden'); else place($('#sgRange'), g);
    $('#sgName').textContent = single ? C.refName(cur.r, cur.c) : rangeName(g);
    if (!st.edit) $('#sgFormula').value = C.editText(st.cells.get(C.refName(cur.r, cur.c)));
    for (const th of table().querySelectorAll('th.on')) th.classList.remove('on');
    table().tHead.querySelector(`th[data-c="${cur.c}"]`)?.classList.add('on');
    table().tBodies[0].rows[cur.r - 1]?.firstElementChild?.classList.add('on');
    if (reveal) revealCell(tdAt(cur.r, cur.c));
  }
  function revealCell(td) {
    if (!td) return;
    const sc = $('#sgScroll');
    const headH = table().tHead.offsetHeight, headW = HEAD_W;
    if (td.offsetTop - headH < sc.scrollTop) sc.scrollTop = td.offsetTop - headH;
    else if (td.offsetTop + td.offsetHeight > sc.scrollTop + sc.clientHeight) sc.scrollTop = td.offsetTop + td.offsetHeight - sc.clientHeight;
    if (td.offsetLeft - headW < sc.scrollLeft) sc.scrollLeft = td.offsetLeft - headW;
    else if (td.offsetLeft + td.offsetWidth > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = td.offsetLeft + td.offsetWidth - sc.clientWidth;
  }
  // (r, c) devient la cellule active ; extend : la plage part de l'ancienne
  function select(r, c, extend = false) {
    r = Math.min(Math.max(1, r), MAX_ROW);
    c = Math.min(Math.max(1, c), MAX_COL);
    if (!extend) st.anchor = null;
    else if (!st.anchor) st.anchor = { ...st.cur };
    const m = extend ? { r, c } : masterOf(r, c);
    st.cur = { r: m.r, c: m.c };
    if (r > st.rows || c > st.cols) { // au-delà de ce qui est dessiné : la grille s'allonge
      if (r > st.rows) { st.minRows = Math.min(r + 20, MAX_ROW); st.rowLimit = Math.max(st.rowLimit, st.minRows); }
      if (c > st.cols) st.minCols = Math.min(c + 4, MAX_COL);
      render();
    }
    paintSel();
  }
  function move(dr, dc, extend = false) {
    const { r, c } = st.cur;
    const m = extend ? null : masterOf(r, c).m;
    select(dr > 0 && m ? m.r2 + 1 : dr < 0 && m ? m.r1 - 1 : r + dr, dc > 0 && m ? m.c2 + 1 : dc < 0 && m ? m.c1 - 1 : c + dc, extend);
  }

  // ---------- saisie ----------
  function startEdit(text, from = 'cell') {
    if (!st.data || st.data.chartSheet) return false;
    if (st.readonly) { toast('Claude modifie le classeur : la saisie reprend dès qu’il a fini', 3000); return false; }
    if (st.edit) return true;
    const { r, c } = st.cur;
    st.anchor = null;
    const initial = C.editText(st.cells.get(C.refName(r, c)));
    st.edit = { r, c, initial, from };
    const value = text != null ? text : initial;
    if (from === 'cell') {
      const td = tdAt(r, c);
      if (!td) { st.edit = null; return false; }
      revealCell(td);
      const el = input();
      el.value = value;
      Object.assign(el.style, { left: td.offsetLeft - 1 + 'px', top: td.offsetTop - 1 + 'px', height: td.offsetHeight + 1 + 'px', minWidth: td.offsetWidth + 1 + 'px', width: td.offsetWidth + 1 + 'px' });
      el.classList.remove('hidden');
      el.focus();
      el.setSelectionRange(value.length, value.length);
      growInput();
    }
    $('#sgFormula').value = value;
    paintSel(false);
    return true;
  }
  function growInput() {
    const el = input();
    el.style.width = el.style.minWidth;
    el.style.width = Math.max(parseFloat(el.style.minWidth) || 0, el.scrollWidth + 6) + 'px';
  }
  function endEdit() {
    const e = st.edit;
    st.edit = null;
    input().classList.add('hidden');
    return e;
  }
  // ce qui est tapé devient la cellule ; (dr, dc) : où va la sélection ensuite
  function commit(dr = 0, dc = 0, refocus = true) {
    const e = st.edit;
    if (!e) return;
    const text = (e.from === 'bar' ? $('#sgFormula') : input()).value;
    endEdit();
    if (text !== e.initial) {
      const ref = C.refName(e.r, e.c);
      write([{ ref, ...C.parseInput(text, st.cells.get(ref)) }], { undo: true });
    }
    if (dr || dc) { st.cur = { r: e.r, c: e.c }; move(dr, dc); } else paintSel(false);
    if (refocus) $('#sgScroll').focus({ preventScroll: true });
    if (st.stale && !st.pending) load();
  }
  function cancel() {
    if (!st.edit) return;
    endEdit();
    paintSel(false);
    $('#sgScroll').focus({ preventScroll: true });
    if (st.stale && !st.pending) load();
  }

  // ---------- écrire ----------
  // la cellule telle qu'elle sera après l'écriture, en attendant ce que le serveur relira
  function applyLocal({ ref, value, numFmt }) {
    const old = st.cells.get(ref);
    const style = {};
    if (old) for (const k of STYLE_KEYS) if (old[k] != null) style[k] = old[k];
    if (numFmt) style.numFmt = numFmt;
    const dated = !!old && old.type === 'd';
    if (value == null || value === '') { st.cells.delete(ref); return; }
    let cell;
    if (typeof value === 'string' && value[0] === '=' && value.length > 1) cell = { value: null, formula: value.slice(1), type: dated ? 'd' : 'n' };
    else if (typeof value === 'object') cell = { value: value.date, type: 'd' };
    else if (typeof value === 'number') cell = dated ? { value: C.serialToIso(value, st.data.date1904), type: 'd' } : { value, type: 'n' };
    else if (typeof value === 'boolean') cell = { value, type: 'b' };
    else cell = { value: String(value), type: 's' };
    st.cells.set(ref, { ref, ...cell, ...style });
  }
  // edits : [{ ref, value, numFmt }] de la feuille montrée. Montré tout de suite, envoyé dans l'ordre, puis l'état relu par le serveur.
  function write(edits, opts = {}) {
    if (!edits.length || st.readonly || !st.data) return;
    const id = st.id, sheet = st.sheet;
    if (opts.undo) {
      st.undo.push({ back: edits.map((e) => ({ ref: e.ref, value: C.rawValue(st.cells.get(e.ref), o()) })), again: edits });
      if (st.undo.length > 200) st.undo.shift();
      st.redo = [];
    }
    for (const e of edits) applyLocal(e);
    st.dirty = true;
    window.keepTab?.(id); // modifié : l'onglet n'est plus un aperçu
    render();
    st.pending++;
    setDocSave('saving');
    queue = queue.then(async () => {
      let data = null, error = null;
      try { data = await api('/api/office/grid', { method: 'POST', body: { id, sheet, edits } }); } catch (e) { error = e; }
      if (st.id !== id) return; // un autre classeur est montré : c'est écrit, rien à redessiner
      st.pending--;
      if (error) {
        setDocSave('error');
        toast(error.status === 423 ? error.message : "Pas enregistré : " + error.message, 6500);
        st.undo = st.undo.filter((u) => u.again !== edits && u.back !== edits);
        if (!st.pending) load(); // ce que le fichier contient vraiment
        return;
      }
      if (st.pending) return; // d'autres écritures suivent : la dernière réponse dit l'état du fichier
      setDocSave('saved');
      if (state.current?.id === id && state.current.data) state.current.data.mtime = data.mtime; // l'événement « change » de cette écriture ne relit rien
      if (data.sheet === st.sheet && !st.edit) adopt(data); else { st.mtime = data.mtime; st.dirty = true; }
    });
  }
  function undo() {
    if (st.edit || st.readonly) return;
    const u = st.undo.pop();
    if (!u) { toast('Rien à annuler'); return; }
    st.redo.push(u);
    write(u.back);
    focusFirst(u.back);
  }
  function redo() {
    if (st.edit || st.readonly) return;
    const u = st.redo.pop();
    if (!u) return;
    st.undo.push(u);
    write(u.again);
    focusFirst(u.again);
  }
  function focusFirst(edits) { const p = C.parseRef(edits[0].ref); if (p) select(p.r, p.c); }
  function clearSel() {
    const g = selRange();
    const edits = [];
    for (const ref of st.cells.keys()) { const p = C.parseRef(ref); if (p && p.r >= g.r1 && p.r <= g.r2 && p.c >= g.c1 && p.c <= g.c2) edits.push({ ref, value: null }); }
    if (edits.length > PASTE_MAX) { toast(`Trop de cellules à vider d'un coup (${PASTE_MAX} au plus)`, 4000); return; }
    write(edits, { undo: true });
  }

  // ---------- copier, couper, coller ----------
  const sameText = (a, b) => a.replace(/\r/g, '').replace(/\n+$/, '') === b.replace(/\r/g, '').replace(/\n+$/, '');
  function copySel(e) {
    const g = selRange();
    g.r2 = Math.min(g.r2, Math.max(st.usedRows, g.r1));
    g.c2 = Math.min(g.c2, Math.max(st.usedCols, g.c1));
    if ((g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) > PASTE_MAX) { toast(`Sélection trop grande pour être copiée (${PASTE_MAX} cellules au plus)`, 4000); return false; }
    const lines = [], cells = [];
    for (let r = g.r1; r <= g.r2; r++) {
      const line = [], row = [];
      for (let c = g.c1; c <= g.c2; c++) {
        const ref = C.refName(r, c), cell = st.cells.get(ref);
        line.push((st.shown.get(ref)?.text || '').replace(/[\t\n]/g, ' '));
        row.push(cell ? { value: C.rawValue(cell, o()), numFmt: cell.numFmt && !/^format intégré/.test(cell.numFmt) ? cell.numFmt : cell.type === 'd' ? 'dd/mm/yyyy' : null } : null);
      }
      lines.push(line.join('\t'));
      cells.push(row);
    }
    const tsv = lines.join('\n');
    e.clipboardData.setData('text/plain', tsv);
    st.clip = { tsv, r1: g.r1, c1: g.c1, cells };
    return true;
  }
  function pasteText(text) {
    if (st.readonly) return;
    const own = st.clip && sameText(text, st.clip.tsv) ? st.clip : null; // copié ici : les formules et les formats suivent
    const rows = own ? own.cells : text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
    const h = rows.length, w = Math.max(...rows.map((r) => r.length));
    const g = selRange();
    // une seule cellule copiée remplit toute la sélection
    const fill = h === 1 && w === 1 && (g.r2 > g.r1 || g.c2 > g.c1);
    const H = fill ? g.r2 - g.r1 + 1 : h, W = fill ? g.c2 - g.c1 + 1 : w;
    if (H * W > PASTE_MAX) { toast(`Collage trop grand (${PASTE_MAX} cellules au plus)`, 4000); return; }
    const top = fill ? g.r1 : st.cur.r, left = fill ? g.c1 : st.cur.c;
    if (top + H - 1 > MAX_ROW || left + W - 1 > MAX_COL) { toast('Le collage dépasse la feuille', 3000); return; }
    const edits = [];
    for (let i = 0; i < H; i++) {
      for (let j = 0; j < W; j++) {
        const src = rows[fill ? 0 : i][fill ? 0 : j];
        const r = top + i, c = left + j;
        if (masterOf(r, c).r !== r || masterOf(r, c).c !== c) continue; // sous une fusion : rien à y écrire
        const ref = C.refName(r, c), cell = st.cells.get(ref);
        if (own) {
          if (!src) { if (cell) edits.push({ ref, value: null }); continue; }
          const from = { r: own.r1 + (fill ? 0 : i), c: own.c1 + (fill ? 0 : j) }; // la cellule copiée : ses adresses suivent le déplacement
          const value = typeof src.value === 'string' && src.value[0] === '=' ? '=' + C.shiftFormula(src.value.slice(1), r - from.r, c - from.c) : src.value;
          edits.push({ ref, value, ...(src.numFmt && src.numFmt !== cell?.numFmt ? { numFmt: src.numFmt } : {}) });
        } else {
          if (src == null || src === '') { if (cell) edits.push({ ref, value: null }); continue; }
          edits.push({ ref, ...C.parseInput(src, cell) });
        }
      }
    }
    if (!edits.length) return;
    write(edits, { undo: true });
    st.anchor = { r: top, c: left };
    select(top + H - 1, left + W - 1, true);
  }

  // ---------- souris, clavier ----------
  function cellOf(target) {
    const td = target.closest?.('#sgTable td');
    if (!td) return null;
    return { r: td.parentElement.rowIndex, c: Number(td.dataset.c) }; // rowIndex compte la ligne d'en-tête : la ligne 1 a l'index 1
  }
  function wire() {
    const sc = $('#sgScroll');
    sc.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target === input()) return;
      if (e.target.id === 'sgMore') return;
      const th = e.target.closest?.('#sgTable th');
      const cell = cellOf(e.target);
      if (!th && !cell) return;
      if (st.edit) commit(0, 0, false);
      e.preventDefault(); // pas de sélection de texte ; le focus est donné ci-dessous
      sc.focus({ preventScroll: true });
      if (th) {
        if (th.dataset.c) { st.anchor = { r: 1, c: Number(th.dataset.c) }; st.cur = { r: Math.max(st.usedRows, 1), c: Number(th.dataset.c) }; paintSel(false); } else if (th.dataset.r) { st.anchor = { r: Number(th.dataset.r), c: 1 }; st.cur = { r: Number(th.dataset.r), c: Math.max(st.usedCols, 1) }; paintSel(false); } else { st.anchor = { r: 1, c: 1 }; st.cur = { r: Math.max(st.usedRows, 1), c: Math.max(st.usedCols, 1) }; paintSel(false); }
        return;
      }
      select(cell.r, cell.c, e.shiftKey);
      st.drag = true;
    });
    sc.addEventListener('mousemove', (e) => {
      if (!st.drag || !(e.buttons & 1)) { st.drag = false; return; }
      const cell = cellOf(e.target);
      if (cell && (cell.r !== st.cur.r || cell.c !== st.cur.c)) select(cell.r, cell.c, true);
    });
    window.addEventListener('mouseup', () => { st.drag = false; });
    sc.addEventListener('dblclick', (e) => { if (cellOf(e.target)) startEdit(); });
    $('#sgMore').addEventListener('click', () => { st.rowLimit += ROWS_STEP * 2; render(); });

    sc.addEventListener('keydown', (e) => {
      if (!st.data || st.data.chartSheet) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.target === input()) { // dans la cellule en cours de saisie
        if (e.key === 'Enter') { e.preventDefault(); commit(e.shiftKey ? -1 : 1, 0); } else if (e.key === 'Tab') { e.preventDefault(); commit(0, e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        e.stopPropagation();
        return;
      }
      if (e.target !== sc) return;
      const page = Math.max(1, Math.floor(sc.clientHeight / 23) - 2);
      const keys = {
        ArrowUp: () => move(-1, 0, e.shiftKey), ArrowDown: () => move(1, 0, e.shiftKey), ArrowLeft: () => move(0, -1, e.shiftKey), ArrowRight: () => move(0, 1, e.shiftKey),
        Tab: () => move(0, e.shiftKey ? -1 : 1), PageUp: () => move(-page, 0, e.shiftKey), PageDown: () => move(page, 0, e.shiftKey),
        Home: () => (mod ? select(1, 1, e.shiftKey) : select(st.cur.r, 1, e.shiftKey)),
        End: () => (mod ? select(Math.max(st.usedRows, 1), Math.max(st.usedCols, 1), e.shiftKey) : select(st.cur.r, Math.max(st.usedCols, 1), e.shiftKey)),
        Enter: () => startEdit(), F2: () => startEdit(),
        Delete: () => clearSel(), Backspace: () => clearSel(),
        Escape: () => { st.anchor = null; paintSel(false); },
      };
      if (mod && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'z') { e.preventDefault(); e.stopPropagation(); if (e.shiftKey) redo(); else undo(); return; }
        if (k === 'y') { e.preventDefault(); e.stopPropagation(); redo(); return; }
        if (k === 'a') { e.preventDefault(); e.stopPropagation(); st.anchor = { r: 1, c: 1 }; st.cur = { r: Math.max(st.usedRows, 1), c: Math.max(st.usedCols, 1) }; paintSel(false); return; }
        if (k !== 'home' && k !== 'end') return; // Ctrl+C / X / V : les événements du presse-papiers ; le reste : les raccourcis de Cortex
      }
      if (keys[e.key]) { e.preventDefault(); e.stopPropagation(); keys[e.key](); return; }
      if (e.key.length === 1 && !mod && !e.altKey) { // un caractère : il commence la saisie, à la place du contenu
        e.stopPropagation();
        if (!startEdit('')) e.preventDefault();
      }
    });
    input().addEventListener('input', () => { growInput(); $('#sgFormula').value = input().value; });
    input().addEventListener('blur', () => { if (st.edit?.from === 'cell') commit(0, 0, false); });

    // la barre de formule : la même cellule, tapée plus au large
    const bar = $('#sgFormula');
    bar.addEventListener('focus', () => {
      if (st.edit?.from === 'cell') { const e = st.edit; e.from = 'bar'; input().classList.add('hidden'); return; }
      if (!startEdit(null, 'bar')) bar.blur();
    });
    bar.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(1, 0); } else if (e.key === 'Tab') { e.preventDefault(); commit(0, e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      e.stopPropagation();
    });
    bar.addEventListener('blur', () => { if (st.edit?.from === 'bar') commit(0, 0, false); });

    sc.addEventListener('copy', (e) => { if (e.target === input() || !st.data) return; if (copySel(e)) e.preventDefault(); });
    sc.addEventListener('cut', (e) => {
      if (e.target === input() || !st.data) return;
      if (st.readonly) { e.preventDefault(); return; }
      if (copySel(e)) { e.preventDefault(); clearSel(); }
    });
    sc.addEventListener('paste', (e) => {
      if (e.target === input() || !st.data || st.data.chartSheet) return;
      const text = e.clipboardData.getData('text/plain');
      e.preventDefault();
      if (text) pasteText(text);
    });

    $('#sgTabs').addEventListener('click', async (e) => {
      const tab = e.target.closest('.sg-tab');
      if (!tab || tab.dataset.sheet === st.sheet) return;
      if (st.edit) commit(0, 0, false);
      const id = st.id;
      await queue; // ce qui vient d'être tapé est écrit avant de changer de feuille
      if (st.id !== id) return;
      Object.assign(st, { sheet: tab.dataset.sheet, cur: { r: 1, c: 1 }, anchor: null, undo: [], redo: [], rowLimit: ROWS_STEP, minRows: 0, minCols: 0 });
      $('#sgScroll').scrollTo(0, 0);
      await load();
      $('#sgScroll').focus({ preventScroll: true });
    });
  }

  // ---------- ce que la page appelle ----------
  function hide() {
    if (st.edit) commit(0, 0, false);
    box().classList.add('hidden');
  }
  // le classeur est quitté : ce qui est tapé part encore, la grille se vide
  function close() {
    if (!st.id) { box().classList.add('hidden'); return; }
    hide();
    reset(null);
  }
  // Claude modifie le classeur : plus de saisie jusqu'à ce qu'il ait fini
  function readonly(on) {
    if (on && st.edit) commit(0, 0, false);
    st.readonly = !!on;
    box().classList.toggle('readonly', !!on);
  }
  // ce qui est tapé est validé et écrit (avant un export, avant que Claude lise le fichier)
  async function settle() {
    if (st.edit) commit(0, 0, false);
    await queue;
  }

  wire();
  window.SheetGrid = { show, hide, close, readonly, settle, isOpen: (id) => st.id === id && visible() };
})();
