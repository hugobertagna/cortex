/* Cortex page — the brain: starfield graph, the panel of the selected star, the local graph.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- brain: starfield graph ----------------
// Notes are stars, links are constellation lines, the background is a twinkling sky.
// The colors come from the palette of the theme (public/css/tokens.css): a folder has one of the ten --tint-N, written
// var(--tint-N) in the page, read as a color for the canvas (mapPalette). The 3D map stays dark (#graph3d is .keep-dark).
const TINTS = 10;
const tintOf = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % TINTS; };
const hashColor = (s) => `var(--tint-${tintOf(s)})`;
const mapPalettes = new Map(); // element → its colors, read again when the theme changes
function mapPalette(el) {
  let p = mapPalettes.get(el);
  if (!p) {
    const cs = getComputedStyle(el);
    const v = (name) => cs.getPropertyValue('--' + name).trim();
    p = {
      bg: v('map-bg'), sky: v('map-sky'), skyA: Number(v('map-sky-a')) || 1, core: v('map-core'), label: v('map-label'),
      ghost: v('map-ghost'), ghostCore: v('map-ghost-core'), plain: v('map-plain'), pdf: v('map-pdf'), doc: v('map-doc'),
      tag: v('tag'), fg: v('fg'), link: v('map-link'), linkTag: v('map-link-tag'), linkOn: v('map-link-on'), linkOff: v('map-link-off'),
      tints: Array.from({ length: TINTS }, (_, i) => v('tint-' + i)),
    };
    mapPalettes.set(el, p);
  }
  return p;
}
window.addEventListener('cortex-theme', () => mapPalettes.clear()); // the canvas draws every frame: the next one has the new colors
const hexA = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const sourceKey = (n) => (n.id.startsWith('Hubs/') ? n.id.split('/')[1] || 'Hubs' : n.id.startsWith('Thèmes/') ? 'Thèmes' : (n.folder || '').split('/')[0]);

function starColor(n, pal) {
  if (n.type === 'ghost') return pal.ghost;
  if (n.type === 'tag') return pal.tag;
  if (n.id.startsWith('Thèmes/')) return pal.plain;
  if (n.kind === 'pdf') return pal.pdf; // PDFs: warm stars
  if (n.kind === 'doc') return pal.doc; // documents: cool blue stars
  const key = sourceKey(n);
  return key ? pal.tints[tintOf(key)] : pal.fg;
}

const glowCache = new Map();
function glowSprite(color) {
  if (glowCache.has(color)) return glowCache.get(color);
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, hexA(color, 1));
  gr.addColorStop(0.1, hexA(color, 0.9));
  gr.addColorStop(0.28, hexA(color, 0.28));
  gr.addColorStop(0.6, hexA(color, 0.06));
  gr.addColorStop(1, hexA(color, 0));
  x.fillStyle = gr;
  x.fillRect(0, 0, s, s);
  glowCache.set(color, c);
  return c;
}

function makeSky(count) {
  return Array.from({ length: count }, () => ({
    x: Math.random(), y: Math.random(),
    r: Math.random() < 0.06 ? 1.3 + Math.random() * 0.8 : 0.25 + Math.random() * 0.8,
    a: 0.15 + Math.random() * 0.6, ph: Math.random() * Math.PI * 2, sp: 0.4 + Math.random() * 1.6,
    depth: 0.05 + Math.random() * 0.25,
  }));
}

function drawSky(g, ctx, sky, t, nebula, pal) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const dpr = window.devicePixelRatio || 1;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, w, h);
  if (nebula) { // faint colored clouds: the same on the dark sky and on the light one
    const neb = (cx, cy, rad, col) => {
      const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      gr.addColorStop(0, col);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, w, h);
    };
    const m = Math.max(w, h);
    neb(w * 0.22, h * 0.28, m * 0.5, 'rgba(76,52,150,0.12)');
    neb(w * 0.82, h * 0.78, m * 0.45, 'rgba(28,78,150,0.10)');
    neb(w * 0.6, h * 0.15, m * 0.3, 'rgba(150,60,120,0.05)');
  }
  const c = g._center || { x: 0, y: 0 };
  ctx.fillStyle = pal.sky;
  for (const s of sky) {
    const px = (((s.x * w - c.x * s.depth * dpr) % w) + w) % w;
    const py = (((s.y * h - c.y * s.depth * dpr) % h) + h) % h;
    ctx.globalAlpha = pal.skyA * s.a * (0.6 + 0.4 * Math.sin(t * 0.001 * s.sp + s.ph));
    ctx.beginPath();
    ctx.arc(px, py, s.r * dpr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function makeGraph(el, { onClick, small = false, getHighlightCenter = () => null }) {
  const g = new ForceGraph(el);
  const sky = makeSky(small ? 70 : 420);
  let hover = null;
  let neighbors = new Set();
  let linksOn = new Set();
  let now = 0;
  const pal = () => mapPalette(el);
  const computeHighlight = (node) => {
    neighbors = new Set();
    linksOn = new Set();
    if (!node) return;
    neighbors.add(node.id);
    for (const l of g.graphData().links) {
      const s = l.source.id ?? l.source;
      const t = l.target.id ?? l.target;
      if (s === node.id || t === node.id) { neighbors.add(s); neighbors.add(t); linksOn.add(l); }
    }
  };
  g.backgroundColor('rgba(0,0,0,0)')
    .autoPauseRedraw(false) // keep the sky twinkling
    .nodeId('id')
    .nodeLabel((n) => `${esc(n.title)}${n.type === 'note' ? ` <span style="opacity:.5">· ${n.degree}</span>` : ''}`)
    .linkColor((l) => { const p = pal(); return hover ? (linksOn.has(l) ? p.linkOn : p.linkOff) : l.kind === 'tag' ? p.linkTag : p.link; })
    .linkWidth((l) => (linksOn.has(l) ? 1.1 : 0.5))
    .linkDirectionalParticles((l) => (linksOn.has(l) ? 2 : 0))
    .linkDirectionalParticleWidth(1.6)
    .linkDirectionalParticleColor(() => pal().core)
    .linkDirectionalParticleSpeed(0.006)
    .cooldownTicks(small ? 80 : 140)
    .minZoom(0.15)
    .maxZoom(small ? 3 : 6)
    .onRenderFramePre((ctx) => { now = performance.now(); g._center = g.centerAt(); drawSky(g, ctx, sky, now, !small, pal()); })
    .onEngineStop(() => { if (g._fitPending) { g._fitPending = false; g.zoomToFit(500, small ? 20 : 80); } })
    .onNodeHover((n) => { hover = n; computeHighlight(n); el.style.cursor = n ? 'pointer' : 'grab'; })
    .onNodeClick((n) => onClick(n))
    .nodeCanvasObject((n, ctx, scale) => {
      const deg = n.degree || 0;
      if (n._ph === undefined) n._ph = Math.random() * Math.PI * 2;
      const core = n.type === 'ghost' ? 1 : 1.2 + Math.sqrt(deg) * 0.55;
      const dim = (hover && !neighbors.has(n.id)) || (g._filter && !n._match);
      const twinkle = 0.82 + 0.18 * Math.sin(now * 0.0018 + n._ph);
      ctx.globalAlpha = (dim ? 0.1 : 1) * twinkle;
      const p = pal();
      const color = starColor(n, p);
      const glow = core * (n.type === 'ghost' ? 3 : 5.5 + Math.min(deg, 60) * 0.06) * (hover === n ? 1.6 : 1);
      ctx.drawImage(glowSprite(color), n.x - glow, n.y - glow, glow * 2, glow * 2);
      ctx.fillStyle = n.type === 'ghost' ? p.ghostCore : p.core;
      ctx.beginPath();
      ctx.arc(n.x, n.y, core * 0.5, 0, Math.PI * 2);
      ctx.fill();
      if (n.id === getHighlightCenter() || n.id === state.current?.id) {
        ctx.globalAlpha = 0.7;
        ctx.strokeStyle = p.core;
        ctx.lineWidth = 0.8 / scale;
        ctx.beginPath();
        ctx.arc(n.x, n.y, core * 2.6, 0, Math.PI * 2);
        ctx.stroke();
      }
      const showLabel = (small && deg > 0) || scale > 2.4 || hover === n || (hover && neighbors.has(n.id)) || deg >= (g._labelDegree || 8) || (g._filter && n._match);
      if (showLabel && !dim) {
        ctx.globalAlpha = hover && hover !== n && !neighbors.has(n.id) ? 0.15 : hover === n ? 1 : 0.7;
        ctx.font = `${(small ? 9.5 : 11) / scale}px Inter, Segoe UI, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = p.label;
        const t = n.title.length > 34 ? n.title.slice(0, 32) + '…' : n.title;
        ctx.fillText(t, n.x, n.y + core * 1.6 + 2 / scale);
      }
      ctx.globalAlpha = 1;
    })
    .nodePointerAreaPaint((n, color, ctx) => {
      const r = Math.max(3.5, 1.2 + Math.sqrt(n.degree || 0) * 0.55) * 2.2;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      ctx.fill();
    });
  g.d3Force('charge').strength(small ? -35 : -48).distanceMax(small ? 200 : 420);
  g.d3Force('link').distance(small ? 26 : 34);
  el.style.cursor = 'grab';
  return g;
}

let webglSupport;
function webglOk() {
  if (webglSupport === undefined) {
    try { const c = document.createElement('canvas'); webglSupport = Boolean(c.getContext('webgl2') || c.getContext('webgl')); } catch { webglSupport = false; }
  }
  return webglSupport;
}
const use3d = () => $('#g3d').checked && Boolean(window.Brain3D) && webglOk();
const sourceLabel = (k) => (!k ? 'Mes notes' : k.startsWith('@') ? spaceName(k) : k);

async function openGraph() { // the map is a tab like the others (never a preview)
  rememberScroll();
  Tabs.open(tabs, Tabs.GRAPH, { pin: true });
  showView('graph');
  renderTabs();
  setTitle('Carte');
  await refreshGraph(true);
}

function ensure2d() {
  const el = $('#graphCanvas');
  if (!state.graph) {
    state.graph = makeGraph(el, {
      onClick: (n) => {
        if (n.type === 'note') openNote(n.id);
        else if (n.type === 'tag') searchFor(n.title);
        else if (n.type === 'ghost' && confirm(`Créer la note « ${n.title} » ?`)) createNote(n.title);
      },
    });
    new ResizeObserver(() => state.graph.width(el.clientWidth).height(el.clientHeight)).observe(el);
  }
  state.graph.resumeAnimation?.();
  state.graph.width(el.clientWidth).height(el.clientHeight);
  return state.graph;
}

// ---------- note panel of the selected star: read and navigate without leaving the brain ----------
let brainNoteSeq = 0;
async function brainNote(n) {
  const box = $('#brainNote');
  state.brainSel = n ? n.id : null;
  if (!n) { box.classList.add('hidden'); return; }
  const seq = ++brainNoteSeq;
  box.classList.remove('hidden');
  const parts = (n.folder || '').split('/').filter(Boolean);
  if (parts[0]?.startsWith('@')) parts[0] = spaceName(parts[0]);
  $('.bn-src', box).textContent = parts.join(' / ') || (n.type === 'tag' ? 'tag' : n.type === 'ghost' ? 'note pas encore créée' : 'Mes notes');
  $('.bn-title', box).textContent = n.type === 'note' ? n.id.split('/').pop().replace(/\.pdf$/i, '') : n.title;
  const body = $('.bn-body', box);
  const links = $('.bn-links', box);
  const isNote = n.type === 'note';
  $('.bn-open', box).textContent = isNote ? 'Ouvrir la note' : n.type === 'tag' ? 'Chercher ce tag' : 'Créer la note';
  $('.bn-open', box).onclick = () => { if (isNote) openNote(n.id); else if (n.type === 'tag') searchFor(n.title); else createNote(n.title); };
  $('.bn-ask', box).classList.toggle('hidden', !isNote);
  $('.bn-ask', box).onclick = async () => { await openNote(n.id); setPanel(true); setRightTab('ai'); };
  if (!isNote) { links.innerHTML = ''; body.innerHTML = `<div class="bn-empty">${n.type === 'tag' ? 'Les notes qui portent ce tag sont reliées à cette étoile.' : 'Cette note est citée mais n\'existe pas encore.'}</div>`; return; }
  body.innerHTML = '<div class="bn-empty">Chargement…</div>';
  links.innerHTML = '';
  let note;
  try { note = await api('/api/note?id=' + encodeURIComponent(n.id)); } catch { body.innerHTML = '<div class="bn-empty">Note introuvable.</div>'; return; }
  if (seq !== brainNoteSeq) return; // another star was selected meanwhile
  const chip = (id, dir) => `<span class="lk ${dir}" data-id="${esc(id)}" title="${esc(prettyPath(id))}">${esc(id.split('/').pop().replace(/\.pdf$/i, ''))}</span>`;
  const outs = [...new Set((note.outgoing || []).map((l) => l.id).filter(Boolean))];
  const ins = (note.backlinks || []).map((b) => b.id);
  links.innerHTML = [...ins.slice(0, 20).map((id) => chip(id, 'in')), ...outs.slice(0, 20).map((id) => chip(id, 'out'))].join('');
  if (note.kind === 'pdf') {
    // online only: no address to load (the server never sends it), opened in a tab to be read
    body.innerHTML = note.fileUrl ? `<iframe src="${esc(note.fileUrl)}#view=FitH&toolbar=0" title="PDF"></iframe>` : '<div class="bn-empty">PDF « en ligne uniquement » : ouvre-le pour le lire.</div>';
  } else if (note.kind === 'doc') {
    body.innerHTML = docHtml(note);
  } else {
    const draw = () => {
      body.innerHTML = renderMarkdown(note.content || '', { note: note.id }) || '<div class="bn-empty">Note vide.</div>';
      fixLocalRefs(body, note.id);
      fillQueries(body, note.id, { readOnly: true });
    };
    draw();
    onWebImagesShown(body, () => { if (seq === brainNoteSeq) draw(); });
  }
  body.scrollTop = 0;
}
// links inside the panel fly to the linked star (or open the note if it's not in the brain)
function brainGoTo(id) {
  if (state.graph3d && state.graph3d.select(id, { fly: true })) return;
  openNote(id); // in its own tab: the map stays open beside it
}
$('#brainNote').addEventListener('click', (e) => {
  if (e.target.closest('.bn-close')) { state.graph3d?.select(null); return; }
  const lk = e.target.closest('.lk[data-id]');
  if (lk) { brainGoTo(lk.dataset.id); return; }
  const wl = e.target.closest('.wikilink');
  if (wl) {
    e.preventDefault();
    const id = state.byId.has(wl.dataset.target) ? wl.dataset.target : resolve(wl.dataset.target);
    if (id) brainGoTo(id);
    return;
  }
  const tag = e.target.closest('.tag');
  if (tag) searchFor('#' + tag.dataset.tag);
});

// "✦" in a note's header: show that note in the brain
$('#btnBrain').addEventListener('click', async () => {
  const id = state.current?.id;
  if (!id) return;
  if (!inScope(id, state.scope)) { state.scope = ''; store.set('scope', ''); renderTree(); } // make sure the note is in the brain view
  state.pendingBrainId = id;
  await openGraph();
});

function ensure3d() {
  const el = $('#graph3d');
  if (!state.graph3d) {
    state.graph3d = window.Brain3D.create(el, {
      colorOf: (n) => starColor(n, mapPalette(el)), // #graph3d is .keep-dark: the dark palette in both themes
      onOpen: (n) => {
        if (n.type === 'note') openNote(n.id);
        else if (n.type === 'tag') searchFor(n.title);
        else if (n.type === 'ghost' && confirm(`Créer la note « ${n.title} » ?`)) createNote(n.title);
      },
      onSelect: (n) => brainNote(n),
    });
    new ResizeObserver(() => state.graph3d.resize(el.clientWidth, el.clientHeight)).observe(el);
  }
  state.graph3d.resume();
  state.graph3d.resize(el.clientWidth, el.clientHeight);
  return state.graph3d;
}

function inScope(id, scope) {
  if (scope === LOCAL) return isLocalId(id);
  return !scope || id === scope || id.startsWith(scope + '/') || id === 'Hubs/' + scope || id.startsWith('Hubs/' + scope + '/');
}

async function refreshGraph(fit = false) {
  if ($('#graphView').classList.contains('hidden')) return;
  const three = use3d();
  $('#graphCanvas').classList.toggle('hidden', three);
  $('#graph3d').classList.toggle('hidden', !three);
  if (!three) $('#brainCard').classList.add('hidden');
  // the 3D map is a dark sky in both themes: its controls and legend take the dark palette with it
  $('#graphView').classList.toggle('keep-dark', three);
  mapPalettes.clear();
  if (three) state.graph?.pauseAnimation?.(); else state.graph3d?.pause();

  const data = await api(`/api/graph?tags=${$('#gTags').checked ? 1 : 0}&ghosts=${$('#gGhosts').checked ? 1 : 0}`);
  const scope = state.scope;
  let nodes = data.nodes.filter((n) => n.type !== 'note' || inScope(n.id, scope));
  if (!$('#gHubs').checked) nodes = nodes.filter((n) => !n.id.startsWith('Hubs/'));
  let keep = new Set(nodes.map((n) => n.id));
  let links = data.links.filter((l) => keep.has(l.source) && keep.has(l.target));
  // degree inside the current view (so a folder view isn't sized by outside links)
  const deg = new Map();
  for (const l of links) { deg.set(l.source, (deg.get(l.source) || 0) + 1); deg.set(l.target, (deg.get(l.target) || 0) + 1); }
  // tags / ghosts only when attached to a visible note
  nodes = nodes.filter((n) => n.type === 'note' || deg.get(n.id));
  if (!$('#gOrphans').checked) nodes = nodes.filter((n) => deg.get(n.id));
  keep = new Set(nodes.map((n) => n.id));
  links = links.filter((l) => keep.has(l.source) && keep.has(l.target));
  $('#graphScope').innerHTML = (scope ? `<b>${esc(scopeTitle(scope))}</b> · ` : '') + `${nodes.length} étoiles · ${links.length} liens`;
  renderLegend(nodes);

  if (three) {
    const g3 = ensure3d();
    // galaxies = sources, or sub-folders when a folder is focused
    const galaxyOf = (n) => {
      if (n.type !== 'note') return 'Hubs';
      if (!scope) return sourceKey(n) || '';
      const rel = scope === LOCAL ? n.folder : n.folder.slice(scope.length + 1);
      return rel.split('/')[0] || '·';
    };
    const sig = [scope, nodes.length, links.length, $('#gTags').checked, $('#gGhosts').checked, $('#gOrphans').checked, $('#gHubs').checked].join('|');
    if (fit || sig !== state.g3sig) { // a live refresh with the same data keeps the camera where it is
      state.g3sig = sig;
      const n3 = nodes.map((n) => {
        const g = galaxyOf(n);
        return { ...n, degree: deg.get(n.id) || 0, source: g, sourceName: scope ? g : sourceLabel(g), isHub: n.id.startsWith('Hubs/') || n.id.startsWith('Thèmes/') };
      });
      const byId = new Map(n3.map((n) => [n.id, n]));
      // threads: inside a galaxy = its color, dimmed; between galaxies = faint violet bridges
      const dim = (hex, f) => {
        const v = parseInt(String(hex).replace('#', '').padEnd(6, 'f').slice(0, 6), 16);
        const c = (sh) => Math.round(((v >> sh) & 255) * f).toString(16).padStart(2, '0');
        return '#' + c(16) + c(8) + c(0);
      };
      const l3 = links.map((l) => {
        const a = byId.get(l.source);
        const b = byId.get(l.target);
        const cross = (a?.source || '') !== (b?.source || '');
        return {
          source: l.source, target: l.target, kind: l.kind,
          sourceSrc: a?.source, targetSrc: b?.source,
          color: cross || a?.isHub || b?.isHub ? '#2c2858' : dim(starColor(a || {}, mapPalette($('#graph3d'))), 0.55),
        };
      });
      // permanent labels: one per galaxy only (its "✦" core when it has one, else its brightest star);
      // small galaxies (<= 3 stars) and themes stay unlabeled, everything else shows its name on hover
      const sizeOf = new Map();
      for (const n of n3) sizeOf.set(n.source, (sizeOf.get(n.source) || 0) + 1);
      const perGalaxy = new Map();
      for (const n of [...n3].sort((a, b) => (/^Hubs\/@[^/]+$/.test(b.id) - /^Hubs\/@[^/]+$/.test(a.id)) || b.degree - a.degree)) {
        if (n.type !== 'note' || n.id.startsWith('Thèmes/') || sizeOf.get(n.source) <= 3 || perGalaxy.has(n.source)) continue;
        perGalaxy.set(n.source, n.id);
      }
      const labelIds = [...perGalaxy.values()];
      for (const n of n3) if (/^Hubs\/@[^/]+$/.test(n.id)) n.title = '✦ ' + spaceName(n.id.slice(5)); // galaxy cores
      g3.setData({ nodes: n3, links: l3, labelIds });
      state.g3fresh = true;
    } else state.g3fresh = false;
    applyGraphFilter();
    if (state.pendingBrainId) { // "✦" from a note: fly to it once the galaxies are in place
      const id = state.pendingBrainId;
      state.pendingBrainId = null;
      setTimeout(() => { if (!g3.select(id, { fly: true })) toast('Cette note n\'est pas affichée sur la carte en ce moment'); }, state.g3fresh ? 2500 : 60);
    }
    return;
  }

  const g2 = ensure2d();
  // keep positions of existing nodes so a live refresh doesn't explode the layout
  const prev = new Map(g2.graphData().nodes.map((n) => [n.id, n]));
  nodes = nodes.map((n) => {
    const fresh = { ...n, degree: deg.get(n.id) || 0 };
    const p = prev.get(n.id);
    return p ? Object.assign(p, fresh) : fresh;
  });
  g2._labelDegree = nodes.length > 400 ? 22 : nodes.length > 150 ? 12 : 5;
  g2.graphData({ nodes, links });
  applyGraphFilter();
  if (fit) { g2._fitPending = true; setTimeout(() => g2.zoomToFit(400, 80), 400); }
}

function applyGraphFilter() {
  const q = $('#graphFilter').value.trim().toLowerCase();
  if (use3d() && state.graph3d) { state.graph3d.filter(q); return; }
  if (!state.graph) return;
  state.graph._filter = q || null;
  for (const n of state.graph.graphData().nodes) {
    n._match = !q || n.title.toLowerCase().includes(q) || n.id.toLowerCase().includes(q) || (n.tags || []).some((t) => t.includes(q.replace(/^#/, '')));
  }
}

function renderLegend(nodes) {
  const keys = new Map();
  for (const n of nodes) {
    if (n.type !== 'note' || n.id.startsWith('Hubs/') || n.id.startsWith('Thèmes/')) continue;
    const s = state.scope;
    const rel = !s ? null : s === LOCAL ? n.folder : n.folder.slice(s.length + 1);
    const k = s ? rel.split('/')[0] || '·' : sourceKey(n) || '·';
    keys.set(k, (keys.get(k) || 0) + 1);
  }
  $('#graphLegend').innerHTML = [...keys].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, c]) => {
    const s = state.scope;
    const folder = k === '·' ? '' : !s || s === LOCAL ? k : s + '/' + k;
    const color = s ? 'var(--accent)' : k === '·' ? 'var(--fg)' : hashColor(k);
    const label = k === '·' ? '(racine)' : k.startsWith('@') ? spaceName(k) : k;
    return `<div data-scope="${esc(folder)}" title="Ne voir que ce dossier"><i style="background:${color};box-shadow:0 0 6px ${color}"></i>${esc(label)} <span>${c}</span></div>`;
  }).join('');
}
$('#graphLegend').addEventListener('click', (e) => {
  const d = e.target.closest('[data-scope]');
  if (d && d.dataset.scope) setScope(d.dataset.scope);
});
$('#graphFilter').addEventListener('input', applyGraphFilter);
// the folded filters: Escape or a click elsewhere folds them, the map stays
$('#gFilters').addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#gFilters').open) { e.stopPropagation(); $('#gFilters').open = false; $('#gFilters summary').focus(); } });
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#gFilters')) $('#gFilters').open = false; });
['#gTags', '#gGhosts', '#gOrphans', '#gHubs'].forEach((s) => $(s).addEventListener('change', () => refreshGraph()));
$('#g3d').checked = store.get('graph3d', true);
$('#g3d').addEventListener('change', () => { store.set('graph3d', $('#g3d').checked); refreshGraph(true); });
window.addEventListener('brain3d-ready', () => { if (!$('#graphView').classList.contains('hidden')) refreshGraph(true); });
$('#gFit').addEventListener('click', () => (use3d() ? state.graph3d?.fit() : state.graph?.zoomToFit(500, 80)));
$('#gClose').addEventListener('click', closeGraph);
function closeGraph() { return closeTab(Tabs.GRAPH); }
function pauseGraph() { // the map is no longer on screen: it stops moving
  state.graph?.pauseAnimation?.();
  state.graph3d?.pause();
  $('#brainCard').classList.add('hidden');
  $('#brainNote').classList.add('hidden');
}

async function renderLocalGraph() {
  if (!state.current || !state.panel) return;
  const el = $('#localGraph');
  if (!state.localGraph) {
    state.localGraph = makeGraph(el, { small: true, onClick: (n) => n.type === 'note' && openNote(n.id), getHighlightCenter: () => state.current?.id });
    new ResizeObserver(() => state.localGraph.width(el.clientWidth).height(el.clientHeight)).observe(el);
  }
  state.localGraph.width(el.clientWidth).height(el.clientHeight);
  const data = await api(`/api/neighbors?id=${encodeURIComponent(state.current.id)}&depth=${$('#localDepth').value}`);
  state.localGraph._fitPending = true;
  state.localGraph.graphData({ nodes: data.nodes, links: data.links });
  setTimeout(() => state.localGraph.zoomToFit(300, 20), 350);
}
$('#localDepth').addEventListener('change', renderLocalGraph);
