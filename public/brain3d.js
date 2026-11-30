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
    const m = new THREE.SpriteMaterial({ map: cloudTexture(rgb), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.38 });
    const sp = new THREE.Sprite(m);
    sp.position.set(...p);
    sp.scale.set(s, s, 1);
    group.add(sp);
  }
  return group;
}

// ---------- the graph ----------
const RING = (() => {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d');
  x.strokeStyle = 'rgba(255,255,255,0.9)';
  x.lineWidth = 3;
  x.beginPath();
  x.arc(s / 2, s / 2, s / 2 - 6, 0, Math.PI * 2);
  x.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

const LINK_BASE = 0.16; // resting brightness of a thread (additive)
const LINK_BRIDGE = 0.06; // threads between two galaxies
const LINK_DIM = 0.02; // other threads while a star is focused

// All stars in ONE draw call: a point cloud with a glow shader (core + halo), per-star color/size/alpha.
const STAR_VERT = `
  attribute vec3 color;
  attribute float size;
  attribute float alpha;
  uniform float uScale;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = color;
    vAlpha = alpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(size * uScale / -mv.z, 1.5, 220.0);
    gl_Position = projectionMatrix * mv;
  }`;
const STAR_FRAG = `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    float core = smoothstep(0.11, 0.0, d);
    float halo = exp(-d * d * 22.0) * 0.85 + exp(-d * d * 6.0) * 0.18;
    vec3 c = vColor * halo + vec3(1.0) * core;
    gl_FragColor = vec4(c * vAlpha, 1.0);
  }`;

function create(el, { colorOf, onOpen, onSelect }) {
  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.classList.add('b3-labels');
  const G = new window.ForceGraph3D(el, { controlType: 'orbit', extraRenderers: [labelRenderer] });
  const state = {
    hover: null, selected: null, neighbors: new Set(), linksOn: new Set(), filter: '', idleTimer: null,
    centers: new Map(), labeled: new Set(), lastClick: { id: null, at: 0 }, syncFrames: 0, particles: [],
  };
  const scene = G.scene();
  const renderer = G.renderer();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

  // ---------- batched stars ----------
  const starMat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 400 } },
    vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  let stars = null;
  // ---------- batched threads ----------
  const linkMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  let threads = null;
  // ---------- particles along the selected star's threads ----------
  const partGeo = new THREE.BufferGeometry();
  partGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(160 * 3), 3));
  partGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(160 * 3).fill(1), 3));
  partGeo.setAttribute('size', new THREE.BufferAttribute(new Float32Array(160).fill(6), 1));
  partGeo.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(160).fill(0), 1));
  const partPts = new THREE.Points(partGeo, starMat);
  partPts.frustumCulled = false;
  scene.add(partPts);

  // invisible spheres: only used to pick stars with the mouse (no draw call)
  const pickGeo = new THREE.SphereGeometry(1, 6, 4);
  const pickMat = new THREE.MeshBasicMaterial({ visible: false });

  // one floating label + a ring for the focused star
  const hoverDiv = document.createElement('div');
  hoverDiv.className = 'b3-label live';
  const hoverLabel = new CSS2DObject(hoverDiv);
  const ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: RING, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.8 }));

  G.backgroundColor('#000004')
    .showNavInfo(false)
    .nodeId('id')
    .nodeLabel(() => '')
    .nodeThreeObject((n) => {
      const g = new THREE.Group();
      const m = new THREE.Mesh(pickGeo, pickMat);
      const r = Math.max(4, n.__size * 0.32);
      m.scale.set(r, r, r);
      g.add(m);
      n.__group = g;
      if (state.labeled.has(n.id)) {
        const div = document.createElement('div');
        div.className = 'b3-label' + (n.isHub ? ' hub' : '');
        div.textContent = n.title.length > 30 ? n.title.slice(0, 28) + '…' : n.title;
        const lab = new CSS2DObject(div);
        lab.position.set(0, -(n.__size * 0.22 + 3), 0);
        g.add(lab);
        n.__label = div;
      }
      return g;
    })
    .linkVisibility(false) // threads are drawn by our own batched geometry
    .enableNodeDrag(false)
    .warmupTicks(140)
    .cooldownTicks(60)
    .onEngineTick(() => { state.syncFrames = Math.max(state.syncFrames, 1); })
    .onEngineStop(() => { state.syncFrames = Math.max(state.syncFrames, 2); })
    .onNodeHover((n) => { setHover(n); el.style.cursor = n ? 'pointer' : 'grab'; })
    .onNodeClick((n) => {
      const now = performance.now();
      if (state.lastClick.id === n.id && now - state.lastClick.at < 380) { onOpen(n); return; } // double-click: open
      state.lastClick = { id: n.id, at: now };
      select(n, { fly: true });
    })
    .onBackgroundClick(() => select(null));

  scene.add(starField(), nebulae());

  const bloom = new UnrealBloomPass(new THREE.Vector2((el.clientWidth || 800) / 2, (el.clientHeight || 600) / 2), 0.95, 0.55, 0.16);
  G.postProcessingComposer().addPass(bloom);

  const controls = G.controls();
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.3;
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.rotateSpeed = 0.7;
  controls.zoomSpeed = 0.9;
  const pauseRotate = () => {
    controls.autoRotate = false;
    clearTimeout(state.idleTimer);
    state.idleTimer = setTimeout(() => { if (!state.selected) controls.autoRotate = true; }, 9000);
  };
  controls.addEventListener('start', pauseRotate);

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

  // ---------- buffers ----------
  function buildBuffers(nodes, links) {
    if (stars) { scene.remove(stars); stars.geometry.dispose(); }
    if (threads) { scene.remove(threads); threads.geometry.dispose(); }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nodes.length * 3), 3));
    const col = new Float32Array(nodes.length * 3);
    nodes.forEach((n, i) => {
      n.__i = i;
      const c = new THREE.Color(colorOf(n));
      n.__color = c;
      col.set([c.r, c.g, c.b], i * 3);
    });
    sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    sg.setAttribute('size', new THREE.BufferAttribute(new Float32Array(nodes.map((n) => n.__size)), 1));
    sg.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(nodes.length).fill(1), 1));
    stars = new THREE.Points(sg, starMat);
    stars.frustumCulled = false;
    scene.add(stars);

    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(links.length * 6), 3));
    lg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(links.length * 6), 3));
    threads = new THREE.LineSegments(lg, linkMat);
    threads.frustumCulled = false;
    scene.add(threads);
    links.forEach((l, i) => { l.__i = i; l.__base = new THREE.Color(l.color || '#6d6aa8'); });
  }
  function syncPositions() {
    if (!stars) return;
    const { nodes, links } = G.graphData();
    const p = stars.geometry.attributes.position.array;
    for (const n of nodes) { const i = n.__i * 3; p[i] = n.x || 0; p[i + 1] = n.y || 0; p[i + 2] = n.z || 0; }
    stars.geometry.attributes.position.needsUpdate = true;
    const lp = threads.geometry.attributes.position.array;
    for (const l of links) {
      const s = l.source; const t = l.target;
      if (typeof s !== 'object' || typeof t !== 'object') continue;
      const i = l.__i * 6;
      lp[i] = s.x; lp[i + 1] = s.y; lp[i + 2] = s.z; lp[i + 3] = t.x; lp[i + 4] = t.y; lp[i + 5] = t.z;
    }
    threads.geometry.attributes.position.needsUpdate = true;
  }

  // per-frame work: positions while the layout moves, particles while a star is selected
  const tick = () => {
    requestAnimationFrame(tick);
    if (!el.offsetParent || document.hidden) return;
    starMat.uniforms.uScale.value = renderer.domElement.height * 0.5;
    if (state.syncFrames > 0) { syncPositions(); state.syncFrames--; }
    animateParticles();
  };
  requestAnimationFrame(tick);

  // ---------- highlight ----------
  const linkEnds = (l) => [l.source.id ?? l.source, l.target.id ?? l.target];
  function computeNeighbors(n) {
    state.neighbors = new Set();
    state.linksOn = new Set();
    if (!n) return;
    state.neighbors.add(n.id);
    for (const l of G.graphData().links) {
      const [s, t] = linkEnds(l);
      if (s === n.id || t === n.id) { state.neighbors.add(s); state.neighbors.add(t); state.linksOn.add(l); }
    }
  }
  function refreshStyles() {
    if (!stars) return;
    const focus = state.selected || state.hover;
    const q = state.filter;
    const { nodes, links } = G.graphData();
    const a = stars.geometry.attributes.alpha.array;
    const sz = stars.geometry.attributes.size.array;
    for (const n of nodes) {
      const lit = !focus || state.neighbors.has(n.id);
      const match = !q || n.__match;
      a[n.__i] = lit && match ? 1 : 0.07;
      sz[n.__i] = n.__size * (n === focus ? 1.6 : 1);
      if (n.__label) n.__label.classList.toggle('dim', a[n.__i] < 1);
    }
    stars.geometry.attributes.alpha.needsUpdate = true;
    stars.geometry.attributes.size.needsUpdate = true;
    const c = threads.geometry.attributes.color.array;
    for (const l of links) {
      let r; let g; let b;
      if (focus && state.linksOn.has(l)) { r = 0.9; g = 0.88; b = 1; }
      else {
        const k = focus || q ? LINK_DIM : l.cross ? LINK_BRIDGE : LINK_BASE;
        r = l.__base.r * k; g = l.__base.g * k; b = l.__base.b * k;
      }
      const i = l.__i * 6;
      c[i] = r; c[i + 1] = g; c[i + 2] = b; c[i + 3] = r; c[i + 4] = g; c[i + 5] = b;
    }
    threads.geometry.attributes.color.needsUpdate = true;
    hoverLabel.removeFromParent();
    ring.removeFromParent();
    if (focus && focus.__group) {
      hoverDiv.textContent = focus.title;
      hoverLabel.position.set(0, -(focus.__size * 0.3 + 4), 0);
      focus.__group.add(hoverLabel);
      if (focus === state.selected) {
        const rs = focus.__size * 0.75;
        ring.scale.set(rs, rs, 1);
        focus.__group.add(ring);
      }
    }
  }
  function setHover(n) {
    if (state.selected) return;
    state.hover = n;
    computeNeighbors(n);
    refreshStyles();
  }

  // light particles flowing out of the selected star along its threads
  function startParticles() {
    state.particles = [...state.linksOn].slice(0, 160).map((l, i) => ({ l, t: (i * 0.137) % 1 }));
  }
  function animateParticles() {
    const pa = partGeo.attributes.position.array;
    const al = partGeo.attributes.alpha.array;
    const sel = state.selected;
    for (let i = 0; i < 160; i++) {
      const p = state.particles[i];
      if (!p || !sel) { al[i] = 0; continue; }
      p.t = (p.t + 0.006) % 1;
      const outward = (p.l.source.id ?? p.l.source) === sel.id;
      const a = outward ? p.l.source : p.l.target;
      const b = outward ? p.l.target : p.l.source;
      pa[i * 3] = a.x + (b.x - a.x) * p.t;
      pa[i * 3 + 1] = a.y + (b.y - a.y) * p.t;
      pa[i * 3 + 2] = a.z + (b.z - a.z) * p.t;
      al[i] = 0.9 * Math.sin(p.t * Math.PI);
    }
    partGeo.attributes.position.needsUpdate = true;
    partGeo.attributes.alpha.needsUpdate = true;
  }

  function select(n, { fly = true } = {}) {
    state.selected = n || null;
    state.hover = null;
    computeNeighbors(n);
    refreshStyles();
    startParticles();
    onSelect && onSelect(n || null);
    if (!n) return;
    controls.autoRotate = false;
    clearTimeout(state.idleTimer);
    if (!fly) return;
    const d = 80 + Math.sqrt(n.degree || 0) * 10;
    const r = Math.hypot(n.x, n.y, n.z) || 1;
    const ratio = 1 + d / r;
    G.cameraPosition({ x: n.x * ratio, y: n.y * ratio, z: n.z * ratio }, n, 1200);
  }

  return {
    graph: G,
    setData({ nodes, links, labelIds = [] }) {
      // Old labels are CSS2DObjects inside each star's group: when the graph drops the group,
      // three.js only fires 'removed' on the group, so their <div>s would stay frozen on screen.
      for (const n of G.graphData().nodes) {
        if (n.__label) { n.__label.remove(); n.__label = null; }
      }
      let R = 0;
      const count = new Map();
      for (const n of nodes) count.set(n.source || '', (count.get(n.source || '') || 0) + 1);
      const sources = [...count.keys()].sort((a, b) => count.get(b) - count.get(a));
      const big = sources.filter((x) => count.get(x) > 3);
      R = big.length <= 1 ? 0 : 380 + big.length * 45;
      const golden = Math.PI * (3 - Math.sqrt(5));
      state.centers = new Map();
      big.forEach((src, i) => {
        const y = big.length === 1 ? 0 : 1 - (i / (big.length - 1)) * 2;
        const r = Math.sqrt(1 - y * y);
        const th = golden * i;
        state.centers.set(src, { x: Math.cos(th) * r * R, y: y * R * 0.75, z: Math.sin(th) * r * R });
      });
      sources.filter((x) => count.get(x) <= 3).forEach((src, i) => {
        const a = i * 2.4;
        state.centers.set(src, { x: Math.cos(a) * R * 0.18, y: (i % 2 ? 1 : -1) * 40, z: Math.sin(a) * R * 0.18 });
      });
      for (const n of nodes) {
        const c = state.centers.get(n.source || '') || { x: 0, y: 0, z: 0 };
        if (n.x === undefined) { n.x = c.x + (Math.random() - 0.5) * 120; n.y = c.y + (Math.random() - 0.5) * 120; n.z = c.z + (Math.random() - 0.5) * 120; }
        const deg = n.degree || 0;
        n.__size = (n.type === 'ghost' ? 9 : 14) + Math.sqrt(deg) * 4.2 + (n.isHub ? 12 : 0); // star diameter, world units
      }
      state.labeled = new Set(labelIds);
      for (const l of links) l.cross = (l.sourceSrc || '') !== (l.targetSrc || '');
      state.selected = null;
      state.hover = null;
      state.particles = [];
      onSelect && onSelect(null);
      buildBuffers(nodes, links);
      G.graphData({ nodes, links });
      state.syncFrames = 30; // warm-up already placed the stars: copy positions for the first frames
      refreshStyles();
      const D = (R + 320) * 2.3;
      G.cameraPosition({ x: D * 0.6, y: D * 1.1, z: D * 1.9 }, { x: 0, y: 0, z: 0 });
      clearTimeout(state.fitTimer);
      state.fitTimer = setTimeout(() => G.cameraPosition({ x: D * 0.32, y: D * 0.42, z: D * 0.85 }, { x: 0, y: 0, z: 0 }, 2200), 300);
    },
    filter(q) {
      state.filter = (q || '').trim().toLowerCase();
      for (const n of G.graphData().nodes) {
        n.__match = !state.filter || n.title.toLowerCase().includes(state.filter) || n.id.toLowerCase().includes(state.filter) || (n.tags || []).some((t) => t.includes(state.filter.replace(/^#/, '')));
      }
      refreshStyles();
    },
    fit() { G.zoomToFit(1200, 60); },
    resize(w, h) { G.width(w).height(h); bloom.setSize(w / 2, h / 2); },
    pause() { G.pauseAnimation(); },
    resume() { G.resumeAnimation(); },
    has(id) { return G.graphData().nodes.some((x) => x.id === id); },
    select(id, opts) { const n = id ? G.graphData().nodes.find((x) => x.id === id) : null; select(n, opts); return Boolean(n); },
    selected() { return state.selected; },
  };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

window.Brain3D = { create, ready: true };
window.dispatchEvent(new Event('brain3d-ready'));
