// Cortex brain in 3D: each source is a galaxy, notes are glowing stars, links are light threads.
// three.js (ES module) for our own objects + bloom; 3d-force-graph (UMD global ForceGraph3D) for the graph.
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

// ---------- textures ----------
function radialTexture(stops, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const HALO = radialTexture([[0, 'rgba(255,255,255,1)'], [0.12, 'rgba(255,255,255,0.85)'], [0.3, 'rgba(255,255,255,0.25)'], [0.6, 'rgba(255,255,255,0.05)'], [1, 'rgba(255,255,255,0)']]);
const CORE = radialTexture([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.95)'], [0.6, 'rgba(255,255,255,0.2)'], [1, 'rgba(255,255,255,0)']], 64);
function cloudTexture(rgb) {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  for (let i = 0; i < 16; i++) { // a soft cloud made of overlapping blobs, all well inside the square
    const r = size * (0.12 + Math.random() * 0.2);
    const span = size / 2 - r - 4;
    const px = size / 2 + (Math.random() - 0.5) * 2 * span * 0.6;
    const py = size / 2 + (Math.random() - 0.5) * 2 * span * 0.6;
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, `rgba(${rgb},0.11)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    x.fillStyle = g;
    x.fillRect(0, 0, size, size);
  }
  // fade everything to zero toward the edges: no visible square
  x.globalCompositeOperation = 'destination-in';
  const mask = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  mask.addColorStop(0, 'rgba(0,0,0,1)');
  mask.addColorStop(0.65, 'rgba(0,0,0,0.6)');
  mask.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = mask;
  x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- background: deep star field + nebulae ----------
function starField(count = 7000, radius = 5000) {
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const tints = [[1, 1, 1], [0.75, 0.82, 1], [1, 0.9, 0.78], [0.85, 0.8, 1]];
  for (let i = 0; i < count; i++) {
    const u = Math.random() * 2 - 1;
    const th = Math.random() * Math.PI * 2;
    const r = radius * (0.55 + Math.random() * 0.45);
    const s = Math.sqrt(1 - u * u);
    pos.set([r * s * Math.cos(th), r * u, r * s * Math.sin(th)], i * 3);
    const t = tints[(Math.random() * tints.length) | 0];
    const b = 0.35 + Math.random() * 0.65;
    col.set([t[0] * b, t[1] * b, t[2] * b], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false });
  const pts = new THREE.Points(geo, mat);
  pts.renderOrder = -10;
  return pts;
}
function nebulae() {
  const group = new THREE.Group();
  const defs = [
    ['118,82,230', [-1400, 400, -3200], 4200],
    ['40,120,220', [1900, -700, -3400], 3800],
    ['200,70,150', [400, 1500, -3800], 3000],
    ['40,170,150', [-2300, -1300, -2600], 2800],
  ];
  for (const [rgb, p, s] of defs) {
    const m = new THREE.SpriteMaterial({ map: cloudTexture(rgb), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 });
    const sp = new THREE.Sprite(m);
    sp.position.set(...p);
    sp.scale.set(s, s, 1);
    group.add(sp);
  }
  return group;
}

// ---------- the graph ----------
function create(el, { colorOf, onOpen, onAsk }) {
  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.classList.add('b3-labels');
  const G = new window.ForceGraph3D(el, { controlType: 'orbit', extraRenderers: [labelRenderer] });
  const state = { hover: null, selected: null, neighbors: new Set(), linksOn: new Set(), filter: '', idleTimer: null, centers: new Map(), labeled: new Set(), haloOpacity: 0.55 };

  G.backgroundColor('#000004')
    .showNavInfo(false)
    .nodeId('id')
    .nodeRelSize(4)
    .nodeLabel((n) => `<div class="b3-tip"><b>${escapeHtml(n.title)}</b><span>${escapeHtml(n.sourceName || '')}${n.type === 'note' ? ' · ' + n.degree + ' liens' : ''}</span></div>`)
    .nodeThreeObject((n) => {
      const color = new THREE.Color(colorOf(n));
      const deg = n.degree || 0;
      const g = new THREE.Group();
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: HALO, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: state.haloOpacity }));
      const hs = (n.type === 'ghost' ? 7 : 11) + Math.sqrt(deg) * 3.2 + (n.isHub ? 8 : 0);
      halo.scale.set(hs, hs, 1);
      const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: CORE, color: n.type === 'ghost' ? 0x777788 : 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      const cs = 2.6 + Math.sqrt(deg) * 0.7 + (n.isHub ? 1.6 : 0);
      core.scale.set(cs, cs, 1);
      g.add(halo, core);
      n.__halo = halo;
      n.__core = core;
      n.__baseHalo = hs;
      if (state.labeled.has(n.id)) {
        const div = document.createElement('div');
        div.className = 'b3-label' + (n.isHub ? ' hub' : '');
        div.textContent = n.title.length > 30 ? n.title.slice(0, 28) + '…' : n.title;
        const lab = new CSS2DObject(div);
        lab.position.set(0, -(hs * 0.45 + 2), 0);
        g.add(lab);
        n.__label = div;
      }
      return g;
    })
    .linkColor((l) => (state.linksOn.has(l) ? '#e8e4ff' : l.color || '#6d6aa8'))
    .linkOpacity(0.1)
    .linkWidth((l) => (state.linksOn.has(l) ? 0.9 : 0))
    .linkCurvature(0.12)
    .linkDirectionalParticles((l) => (state.linksOn.has(l) ? 3 : 0))
    .linkDirectionalParticleWidth(1.6)
    .linkDirectionalParticleSpeed(0.008)
    .linkDirectionalParticleColor(() => '#ffffff')
    .enableNodeDrag(false)
    .cooldownTicks(160)
    .warmupTicks(40)
    .onNodeHover((n) => { setHover(n); el.style.cursor = n ? 'pointer' : 'grab'; })
    .onNodeClick((n) => select(n))
    .onBackgroundClick(() => select(null));

  // background
  const scene = G.scene();
  scene.add(starField(), nebulae());
  scene.fog = new THREE.FogExp2(0x000004, 0.00018);

  // glow
  const bloom = new UnrealBloomPass(new THREE.Vector2(el.clientWidth || 800, el.clientHeight || 600), 1.05, 0.6, 0.12);
  G.postProcessingComposer().addPass(bloom);

  // slow cinematic rotation, paused while the user moves around
  const controls = G.controls();
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.35;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  const pauseRotate = () => {
    controls.autoRotate = false;
    clearTimeout(state.idleTimer);
    state.idleTimer = setTimeout(() => { if (!state.selected) controls.autoRotate = true; }, 9000);
  };
  controls.addEventListener('start', pauseRotate);

  // galaxies: pull each source toward its own center on a wide ring
  G.d3Force('charge').strength(-30).distanceMax(380);
  G.d3Force('link').distance((l) => (l.cross ? 140 : 28)).strength((l) => (l.cross ? 0.03 : 0.5));
  let nodesRef = [];
  const galaxy = (alpha) => {
    for (const n of nodesRef) {
      const c = state.centers.get(n.source || '');
      if (!c) continue;
      const k = (n.isHub ? 0.12 : 0.08) * alpha;
      n.vx += (c.x - n.x) * k;
      n.vy += (c.y - n.y) * k;
      n.vz += (c.z - n.z) * k;
    }
  };
  galaxy.initialize = (nodes) => { nodesRef = nodes; };
  G.d3Force('galaxy', galaxy);

  let firstFit = true;
  G.onEngineStop(() => { if (firstFit) { firstFit = false; G.zoomToFit(1600, 60); } });

  function refreshStyles() {
    const any = state.hover || state.selected;
    const q = state.filter;
    for (const n of G.graphData().nodes) {
      if (!n.__halo) continue;
      const lit = !any || state.neighbors.has(n.id);
      const match = !q || n.__match;
      const o = lit && match ? 1 : 0.08;
      n.__halo.material.opacity = state.haloOpacity * o;
      n.__core.material.opacity = o;
      const boost = n === state.hover || n === state.selected ? 1.5 : 1;
      n.__halo.scale.set(n.__baseHalo * boost, n.__baseHalo * boost, 1);
      if (n.__label) n.__label.classList.toggle('dim', o < 1);
    }
    G.linkColor(G.linkColor()).linkWidth(G.linkWidth()).linkDirectionalParticles(G.linkDirectionalParticles());
  }
  function computeNeighbors(n) {
    state.neighbors = new Set();
    state.linksOn = new Set();
    if (!n) return;
    state.neighbors.add(n.id);
    for (const l of G.graphData().links) {
      const s = l.source.id ?? l.source;
      const t = l.target.id ?? l.target;
      if (s === n.id || t === n.id) { state.neighbors.add(s); state.neighbors.add(t); state.linksOn.add(l); }
    }
  }
  function setHover(n) {
    if (state.selected) return; // selection keeps its highlight
    state.hover = n;
    computeNeighbors(n);
    refreshStyles();
  }
  function select(n) {
    state.selected = n;
    state.hover = null;
    computeNeighbors(n);
    refreshStyles();
    const card = el.parentElement.querySelector('#brainCard');
    if (!n) { card?.classList.add('hidden'); return; }
    controls.autoRotate = false;
    clearTimeout(state.idleTimer);
    // fly to the star
    const d = 90 + Math.sqrt(n.degree || 0) * 12;
    const r = Math.hypot(n.x, n.y, n.z) || 1;
    const ratio = 1 + d / r;
    G.cameraPosition({ x: n.x * ratio, y: n.y * ratio, z: n.z * ratio }, n, 1400);
    if (card) {
      card.querySelector('.bc-title').textContent = n.title;
      card.querySelector('.bc-meta').textContent = [n.sourceName, n.type === 'note' ? `${n.degree} liens` : n.type === 'tag' ? 'tag' : 'note pas encore créée', n.kind === 'pdf' ? 'PDF' : ''].filter(Boolean).join(' · ');
      card.querySelector('.bc-tags').innerHTML = (n.tags || []).slice(0, 6).map((t) => `<span>#${escapeHtml(t)}</span>`).join('');
      card.querySelector('.bc-open').onclick = () => onOpen(n);
      card.querySelector('.bc-ask').onclick = () => onAsk(n);
      card.querySelector('.bc-ask').classList.toggle('hidden', n.type !== 'note');
      card.classList.remove('hidden');
    }
  }

  return {
    graph: G,
    setData({ nodes, links, labelIds = [] }) {
      let R = 0;
      // galaxy centers: sources spread on a ring (big sources further out so they have room)
      const sources = [...new Set(nodes.map((n) => n.source || ''))];
      const size = (s) => nodes.filter((n) => (n.source || '') === s).length;
      sources.sort((a, b) => size(b) - size(a));
      // big sources spread on a sphere (Fibonacci points), tiny ones stay near the core
      const big = sources.filter((x) => size(x) > 3);
      R = big.length <= 1 ? 0 : 380 + big.length * 45;
      const golden = Math.PI * (3 - Math.sqrt(5));
      state.centers = new Map();
      big.forEach((src, i) => {
        const y = big.length === 1 ? 0 : 1 - (i / (big.length - 1)) * 2;
        const r = Math.sqrt(1 - y * y);
        const th = golden * i;
        state.centers.set(src, { x: Math.cos(th) * r * R, y: y * R * 0.75, z: Math.sin(th) * r * R });
      });
      sources.filter((x) => size(x) <= 3).forEach((src, i) => {
        const a = i * 2.4;
        state.centers.set(src, { x: Math.cos(a) * R * 0.18, y: (i % 2 ? 1 : -1) * 40, z: Math.sin(a) * R * 0.18 });
      });
      state.labeled = new Set(labelIds);
      state.haloOpacity = nodes.length > 600 ? 0.7 : nodes.length > 250 ? 0.8 : 0.9;
      // links between two sources are "bridges": longer and fainter
      for (const l of links) l.cross = (l.sourceSrc || '') !== (l.targetSrc || '');
      firstFit = true;
      state.selected = null;
      el.parentElement.querySelector('#brainCard')?.classList.add('hidden');
      G.graphData({ nodes, links });
      // frame the galaxies (their centers are known in advance), arriving from far away
      firstFit = false;
      const D = (R + 320) * 2.3;
      G.cameraPosition({ x: D * 0.6, y: D * 1.1, z: D * 1.9 }, { x: 0, y: 0, z: 0 });
      clearTimeout(state.fitTimer);
      state.fitTimer = setTimeout(() => G.cameraPosition({ x: D * 0.32, y: D * 0.42, z: D * 0.85 }, { x: 0, y: 0, z: 0 }, 2600), 400);
    },
    filter(q) {
      state.filter = (q || '').trim().toLowerCase();
      for (const n of G.graphData().nodes) {
        n.__match = !state.filter || n.title.toLowerCase().includes(state.filter) || n.id.toLowerCase().includes(state.filter) || (n.tags || []).some((t) => t.includes(state.filter.replace(/^#/, '')));
      }
      refreshStyles();
    },
    fit() { G.zoomToFit(1200, 60); },
    resize(w, h) { G.width(w).height(h); bloom.setSize(w, h); },
    pause() { G.pauseAnimation(); },
    resume() { G.resumeAnimation(); },
    select(id) { const n = G.graphData().nodes.find((x) => x.id === id); if (n) select(n); },
  };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

window.Brain3D = { create, ready: true };
window.dispatchEvent(new Event('brain3d-ready'));
