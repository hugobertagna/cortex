/* Cortex page — search by meaning (local model), folder focus. The search itself is one window: public/app/switcher.js.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const { fold: foldText } = window.CortexSearch; // accents and case folded like the server (public/search-view.js)
// ---------- search by meaning (local model, off until turned on) ----------
// « Rechercher » offers it when few results are found, once it is on; it is turned on and off in « Chercher plus précisément »
const sense = { status: null };
async function senseStatus() { sense.status = await api('/api/semantic/status').catch(() => null); return sense.status; }
const senseReady = () => Boolean(sense.status?.enabled && sense.status.here !== false && ['ready', 'indexing'].includes(sense.status.state));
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
  return `<div class="sense-status">Analyse de tes notes : ${st.indexed} / ${st.total} (${st.paused ? 'en pause pendant que Cortex parle ou répond' : 'les résultats s\'améliorent pendant l\'analyse'})<div class="sense-bar"><i style="width:${st.total ? Math.round((st.indexed / st.total) * 100) : 0}%"></i></div></div>`;
}
async function senseTurn(on) {
  if (!on && !confirm('Désactiver la recherche par le sens ?\n(L\'analyse déjà faite est gardée pour une prochaine activation.)')) return;
  try { sense.status = await api(on ? '/api/semantic/enable' : '/api/semantic/disable', { method: 'POST' }); } catch (e) { toastError(e); }
  renderTips();
}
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
    const what = st.state === 'indexing' ? `Analyse de tes notes : ${st.indexed} / ${st.total}${st.paused ? ', en pause' : ''}` : d ? `Téléchargement du modèle : ${Math.round(d.loaded / 1048576)} / ${Math.round(d.total / 1048576)} Mo` : 'Chargement du modèle…';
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
  renderTips(); // the download, the reading of the notes
}

// ---------------- folder focus (scope) = the space / folder shown in the explorer ----------------
function setScope(path) {
  state.scope = path || '';
  store.set('scope', state.scope);
  renderTree();
  refreshGraph(true);
}
$('#tree').addEventListener('dblclick', (e) => {
  const file = e.target.closest('.file');
  if (file) return keepTab(file.dataset.id, { later: true }); // double-click: the tab is no longer a preview
  const row = e.target.closest('.folder > .row');
  if (row) setScope(row.parentElement.dataset.folder);
});
