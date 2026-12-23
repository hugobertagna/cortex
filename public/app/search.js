/* Cortex page — search, search by meaning, folder focus.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- search (syntax: lib/search.js) ----------------
let searchTimer;
$('#search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 120);
});
$('#search').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('#search').value = ''; runSearch(); }
  if (e.key === 'Enter') { const first = $('#searchResults .result'); if (first) openNote(first.dataset.id); }
});
function searchFor(q) { switchView('search'); $('#search').value = q; runSearch(); }
// « Mails » and « Plus récents d'abord », under the field: for the search by words only
const filters = { mails: false, recent: false };
function renderFilters() {
  $('#searchMails').setAttribute('aria-pressed', String(filters.mails));
  $('#searchRecent').setAttribute('aria-pressed', String(filters.recent));
  $('#searchTitle').textContent = screenState.name === 'mails' ? 'Mails' : 'Chercher dans le texte';
}
for (const [sel, key] of [['#searchMails', 'mails'], ['#searchRecent', 'recent']]) {
  $(sel).addEventListener('click', () => {
    filters[key] = !filters[key];
    if (filters[key] && sense.on) { sense.on = false; store.set('searchSense', false); }
    $('#search').focus(); runSearch();
  });
}
function renderSearchScope() {
  const s = filters.mails ? '' : state.scope; // no folder of the explorer holds a mail
  $('#searchScope').classList.toggle('hidden', !s);
  $('#searchScope').innerHTML = s ? `dans <b>${esc(scopeTitle(s))}</b><button id="searchAll" title="Chercher partout">✕</button>` : '';
}
$('#searchScope').addEventListener('click', (e) => { if (e.target.closest('#searchAll')) setScope(''); });
// ---------- search by meaning (local model, off until turned on) ----------
const sense = { on: store.get('searchSense', false), status: null };
async function senseStatus() { sense.status = await api('/api/semantic/status').catch(() => null); return sense.status; }
function renderSenseBtn() { $('#searchSense').setAttribute('aria-pressed', String(sense.on)); $('#search').placeholder = screenState.name === 'mails' ? 'Chercher un mail' : sense.on ? 'Décris ce que tu cherches…' : 'Mots, "phrase", #tag, dossier:…'; }
$('#searchSense').addEventListener('click', async () => {
  sense.on = !sense.on; store.set('searchSense', sense.on); renderSenseBtn();
  if (sense.on) { filters.mails = false; filters.recent = false; renderFilters(); }
  if (sense.on) await senseStatus();
  $('#search').focus(); runSearch();
});
function senseCard(st) {
  if (!st) return '<div class="sense-card">Recherche par le sens indisponible.</div>';
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  if (st.enabled && st.here === false) { // turned on from another PC of this notes folder: never downloaded here without a click
    return `<div class="sense-card"><b>Chercher par le sens</b>
      La recherche par le sens est activée sur un autre de tes PC. Pour t'en servir sur celui-ci, il faut d'abord y télécharger le modèle d'IA.
      <small>~${st.modelSizeMb} Mo, une seule fois, depuis Hugging Face ; ensuite tes notes sont analysées en arrière-plan, sur ce PC.</small>
      <button class="btn-primary" id="senseEnable">Activer ici</button></div>`;
  }
  if (!st.enabled || st.state === 'off') {
    return `<div class="sense-card"><b>Chercher par le sens</b>
      Retrouve une note par son sujet, même si elle utilise d'autres mots : « est-ce que j'ai déjà parlé de sauvegarde ? » trouve ta note sur restic et ton NAS.
      L'assistant s'en sert aussi pour répondre.<small>Tout reste sur ton PC : un modèle d'IA (~${st.modelSizeMb} Mo) est téléchargé une seule fois depuis Hugging Face, puis tes notes sont analysées en arrière-plan.</small>
      <button class="btn-primary" id="senseEnable">Activer</button></div>`;
  }
  if (st.state === 'error') return `<div class="sense-card"><b>Recherche par le sens en erreur</b>${esc(st.error || '')}<button class="btn-primary" id="senseEnable">Réessayer</button></div>`;
  if (st.state === 'loading') {
    const d = st.download;
    return `<div class="sense-card"><b>${d ? 'Téléchargement du modèle…' : 'Chargement du modèle…'}</b>${d ? `${Math.round(d.loaded / 1048576)} / ${Math.round(d.total / 1048576)} Mo` : 'Quelques secondes.'}
      <div class="sense-bar"><i style="width:${d ? pct(d.loaded, d.total) : 15}%"></i></div></div>`;
  }
  return '';
}
function senseStatusLine(st) {
  if (!st || st.state !== 'indexing') return `<div class="sense-status">Par le sens · ${st?.indexed ?? 0} notes analysées · <button class="link-btn" id="senseOff">désactiver</button></div>`;
  return `<div class="sense-status">Analyse de tes notes : ${st.indexed} / ${st.total} (les résultats s'améliorent pendant l'analyse)<div class="sense-bar"><i style="width:${st.total ? Math.round((st.indexed / st.total) * 100) : 0}%"></i></div></div>`;
}
async function runSenseSearch(q, box) {
  const st = sense.status || await senseStatus();
  const card = senseCard(st);
  if (card) { box.innerHTML = card; return; }
  if (!q) { box.innerHTML = senseStatusLine(st) + '<div class="empty">Décris ce que tu cherches, avec tes mots : « mes idées d\'appli mobile », « ce que je sais sur la sécurité OAuth »…</div>'; return; }
  const s = state.scope;
  const folder = s && s !== LOCAL ? '&folder=' + encodeURIComponent(s + '/') : '';
  let res;
  try { res = await api('/api/semantic/search?limit=40&q=' + encodeURIComponent(q) + folder); }
  catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if ($('#search').value.trim() !== q || !sense.on) return;
  if (s === LOCAL) res = res.filter((r) => isLocalId(r.id));
  res = res.slice(0, 25);
  // relevance bar: relative to the best hit (raw scores of this model sit in a narrow band)
  const hi = res[0]?.score || 1; const lo = res[res.length - 1]?.score || 0;
  const rel = (x) => Math.max(8, Math.round(((x - lo) / Math.max(hi - lo, 1e-6)) * 100));
  box.innerHTML = senseStatusLine(st) + (res.length
    ? res.map((r) => `<div class="result" data-id="${esc(r.id)}" title="${esc(r.id)}"><span class="r-title">${esc(r.id.split('/').pop())}${r.kind === 'pdf' ? `<span class="r-kind">PDF${r.page ? ' p.' + r.page : ''}</span>` : r.kind === 'doc' ? `<span class="r-kind">${esc(r.id.split('.').pop().toUpperCase())}</span>` : ''}</span><span class="r-score" title="Proximité de sens"><i style="width:${rel(r.score)}%"></i></span><span class="r-snip">${esc(r.excerpt)}</span></div>`).join('')
    : '<div class="empty">Rien d\'analysé pour l\'instant.</div>');
}
$('#searchResults').addEventListener('click', async (e) => {
  if (e.target.closest('#senseEnable')) { sense.status = await api('/api/semantic/enable', { method: 'POST' }).catch(() => sense.status); runSearch(); }
  if (e.target.closest('#senseOff')) {
    if (!confirm('Désactiver la recherche par le sens ?\n(L\'analyse déjà faite est gardée pour une prochaine activation.)')) return;
    sense.status = await api('/api/semantic/disable', { method: 'POST' }).catch(() => sense.status);
    sense.on = false; store.set('searchSense', false); renderSenseBtn(); runSearch();
  }
});
let senseRefresh = null;
// The assistant finds more with the search by meaning. Offered in its panel, with what it costs (one
// download) ; never switched on by Cortex itself, and « Plus tard » is remembered.
function renderAiSense() {
  const st = sense.status;
  const box = $('#aiSense');
  const off = st && (!st.enabled || st.state === 'off');
  const busy = sense.fromAi && st && st.enabled && ['loading', 'indexing', 'error'].includes(st.state);
  const ready = !$('#aiCompose').classList.contains('hidden'); // the assistant is connected and can be asked
  const offer = off && ready && !store.get('senseLater', false);
  box.classList.toggle('hidden', !(offer || busy));
  if (offer) {
    box.innerHTML = `<b>Mieux retrouver tes notes</b>Avec la recherche par le sens, l'assistant trouve une note par son sujet, même écrite avec d'autres mots.
      <small>Un modèle (~${st.modelSizeMb} Mo) est téléchargé une seule fois depuis Hugging Face. Ensuite tout reste sur ton PC.</small>
      <span class="ai-sense-acts"><button class="btn-primary" id="aiSenseOn">${st.enabled && st.here === false ? 'Activer ici' : 'Activer'}</button><button class="link-btn" id="aiSenseLater">Plus tard</button></span>`;
  } else if (busy && st.state === 'error') {
    box.innerHTML = `<b>La recherche par le sens n'a pas démarré</b>${esc(st.error || '')}<span class="ai-sense-acts"><button class="btn-primary" id="aiSenseOn">Réessayer</button></span>`;
  } else if (busy) {
    const d = st.download;
    const pct = st.state === 'indexing' ? (st.total ? Math.round((st.indexed / st.total) * 100) : 0) : d && d.total ? Math.round((d.loaded / d.total) * 100) : 15;
    const what = st.state === 'indexing' ? `Analyse de tes notes : ${st.indexed} / ${st.total}` : d ? `Téléchargement du modèle : ${Math.round(d.loaded / 1048576)} / ${Math.round(d.total / 1048576)} Mo` : 'Chargement du modèle…';
    box.innerHTML = `<b>${what}</b>Tu peux continuer à poser tes questions.<div class="sense-bar"><i style="width:${pct}%"></i></div>`;
  }
}
$('#aiSense').addEventListener('click', async (e) => {
  if (e.target.closest('#aiSenseLater')) { store.set('senseLater', true); renderAiSense(); return; }
  if (!e.target.closest('#aiSenseOn')) return;
  sense.fromAi = true;
  sense.status = await api('/api/semantic/enable', { method: 'POST' }).catch(() => sense.status);
  renderAiSense();
});
function onSemanticEvent(st) {
  sense.status = st;
  renderAiSense();
  if (!sense.on || $('#viewSearch').classList.contains('hidden')) return;
  // live progress (download / indexing), without hammering the search
  clearTimeout(senseRefresh);
  senseRefresh = setTimeout(() => { if (st.state !== 'ready' || !$('#search').value.trim()) runSearch(); }, 250);
}

async function runSearch() {
  const q = $('#search').value.trim();
  const box = $('#searchResults');
  renderSearchScope();
  renderSenseBtn();
  renderFilters();
  if (sense.on) return runSenseSearch(q, box);
  const { mails, recent } = filters;
  if (!q && !mails) { box.innerHTML = SEARCH_HELP; return; } // nothing typed with « Mails »: the last ones
  const s = mails ? '' : state.scope;
  const folder = s && s !== LOCAL ? '&folder=' + encodeURIComponent(s + '/') : '';
  let res = await api('/api/search?hits=1&limit=80&q=' + encodeURIComponent(q) + folder + (mails ? '&type=mail' : '') + (recent || !q ? '&sort=date' : ''));
  if ($('#search').value.trim() !== q || filters.mails !== mails || filters.recent !== recent || sense.on) return; // a newer search is on its way
  if (s === LOCAL) res = res.filter((r) => isLocalId(r.id));
  res = res.filter((r) => !r.id.startsWith('_templates/')).slice(0, 40);
  // highlight the matched terms (accent-insensitive) in the note name
  const hlName = (name, terms) => {
    const f = foldText(name);
    const ranges = [];
    for (const t of terms || []) for (let i = f.out.indexOf(t); i >= 0 && t; i = f.out.indexOf(t, i + t.length)) ranges.push([f.map[i], f.map[i + t.length]]);
    return markRanges(name, ranges);
  };
  const snip = (h) => h ? `<span class="r-snip">${markRanges(h.text, h.ranges)}</span>` : '';
  // the day of a mail: what tells apart two mails of the same subject
  const day = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(new Date(t).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  // only the note name; its location is a faint hint on the right (top folder) and the full path on hover
  const hint = (id) => {
    let parts = id.split('/').slice(0, -1);
    const base = s && s !== LOCAL ? s.split('/') : [];
    if (base.length && parts.slice(0, base.length).join('/') === s) {
      parts = parts.slice(base.length); // inside a space: show where in it, e.g. "clear · agents"
      return parts.slice(-2).join(' · ');
    }
    if (!parts.length) return '';
    const top = parts[0].startsWith('@') ? spaceName(parts[0]) : parts[0];
    return parts.length > 1 ? `${top} · ${parts[parts.length - 1]}` : top;
  };
  box.innerHTML = res.length
    ? res.map((r) => `<div class="result" data-id="${esc(r.id)}" title="${esc(r.id)}"><span class="r-title">${hlName(r.kind === 'mail' || r.kind === 'event' || r.kind === 'remote' || r.kind === 'drive' ? r.title : r.id.split('/').pop(), r.terms)}${r.kind === 'pdf' || r.kind === 'doc' ? `<span class="r-kind">${esc(r.id.split('.').pop().toUpperCase())}</span>` : r.kind === 'mail' ? '<span class="r-kind">MAIL</span>' : r.kind === 'event' ? '<span class="r-kind">AGENDA</span>' : r.kind === 'remote' ? '<span class="r-kind">AUTRE PC</span>' : r.kind === 'drive' ? '<span class="r-kind">DRIVE</span>' : ''}</span><span class="r-where">${esc(r.kind === 'mail' ? day(r.mtime) : hint(r.id))}</span>${snip(r.hits?.[0])}</div>`).join('')
    : mails && !q ? `<div class="empty">${hasBox() ? 'Pas encore de mail : la première lecture de ta boîte est en cours.' : 'Aucune boîte branchée.'}</div>`
    : '<div class="empty">Aucun résultat<br><small>Astuce : vérifie le dossier sélectionné, ou retire un filtre.</small></div>';
}
const SEARCH_HELP = `<div class="search-help"><b>Chercher dans tes notes</b><br>
  Accents, majuscules et petites fautes de frappe sont ignorés.<br>
  <code data-ex='"reverse proxy"'>"phrase exacte"</code> <code data-ex="docker -kubernetes">-exclure</code> <code data-ex="#cours">#tag</code>
  <code data-ex="titre:tp">titre:mot</code> <code data-ex="dossier:Projets">dossier:nom</code> <code data-ex="type:pdf">type:pdf</code>
  <code data-ex="type:agenda">type:agenda</code>
  <code data-ex="apres:2026-11-01">apres:2026-11-01</code> <code data-ex="avant:2026-06-30">avant:…</code></div>`;
// fold accents/case like the server, keeping a map back to the original characters
function foldText(s) {
  let out = '';
  const map = [];
  for (let i = 0; i < s.length; i++) { const f = s[i].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); for (let k = 0; k < f.length; k++) map.push(i); out += f; }
  map.push(s.length);
  return { out, map };
}
function markRanges(text, ranges) {
  const rs = [...(ranges || [])].sort((a, b) => a[0] - b[0]);
  let html = ''; let at = 0;
  for (const [a, b] of rs) { if (a < at) continue; html += esc(text.slice(at, a)) + '<mark>' + esc(text.slice(a, b)) + '</mark>'; at = b; }
  return html + esc(text.slice(at));
}
$('#searchResults').addEventListener('click', (e) => {
  const ex = e.target.closest('[data-ex]');
  if (ex) { $('#search').value = ex.dataset.ex; $('#search').focus(); runSearch(); }
});
function restoreSideTab() { /* kept for compatibility */ }

// ---------------- folder focus (scope) = the space / folder shown in the explorer ----------------
function setScope(path) {
  state.scope = path || '';
  store.set('scope', state.scope);
  renderTree();
  renderSearchScope();
  if ($('#search').value.trim()) runSearch();
  refreshGraph(true);
}
$('#tree').addEventListener('dblclick', (e) => {
  const file = e.target.closest('.file');
  if (file) return keepTab(file.dataset.id, { later: true }); // double-click: the tab is no longer a preview
  const row = e.target.closest('.folder > .row');
  if (row) setScope(row.parentElement.dataset.folder);
});
$('#searchResults').addEventListener('click', (e) => { const r = e.target.closest('.result'); if (r) openNote(r.dataset.id); });
