/* Cortex page — ce qui est rangé tant que ça ne sert pas : la carte du cerveau, le terminal, les outils des rapports de
   sécurité. Rien n'est retiré : Réglages → Apparence → « Outils en plus » les rallume, et Ctrl+P les ouvre toujours.
   Choix de ce PC (localStorage, cortex.extras). La carte et le terminal sont éteints partout tant qu'on ne les allume pas,
   aussi là où Cortex a déjà servi ; ce qui est resté ouvert (l'onglet de la carte, le terminal) marche jusqu'à ce qu'on le
   ferme. Les rapports de sécurité : montrés d'office si le dossier de notes a leurs modèles.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const extras = store.get('extras', null) || (() => {
  const known = store.get('tabs', null) !== null || store.get('recent', null) !== null; // écrits dès qu'une page a servi
  return { since: known ? 0 : Date.now(), map: false, term: false }; // since : le premier jour ici, 0 pour qui n'est plus un débutant
})();
store.set('extras', extras);
const EXTRAS = {
  map: { name: 'Carte du cerveau', what: 'Tes notes en étoiles, reliées entre elles. Ctrl+G.', off: 'La carte du cerveau est éteinte.', open: () => Tabs.has(tabs, Tabs.GRAPH) },
  term: { name: 'Terminal', what: 'Une ligne de commande dans Cortex. Ctrl+².', off: 'Le terminal est éteint.', here: () => state.terminal, open: () => termState.open || termState.id },
  reports: { name: 'Rapports de sécurité', what: 'Encadrés de sévérité, « Copier pour HackerOne », quatre modèles de notes.' },
};
const REPORT_MODELS = { Finding: 'finding', Programme: 'programme', 'Rapport bug bounty': 'rapport-bug-bounty', Technique: 'technique' };
const hasReports = () => ['Finding', 'Rapport bug bounty'].some((n) => state.byId.has('_templates/' + n));
const extraOn = (k) => (k === 'reports' ? extras.reports ?? hasReports() : Boolean(extras[k]));
const settledHere = () => Date.now() - extras.since > 3 * 864e5; // plus dans ses premiers jours

// ce qui en parle dans la page : l'aide, la barre d'écriture
function drawExtras() {
  for (const el of $$('[data-extra]')) el.hidden = !extraOn(el.dataset.extra);
}
function setExtra(k, on) {
  extras[k] = on;
  store.set('extras', extras);
  drawExtras();
}
// demandé par son nom (Ctrl+P, le menu de l'application) : s'ouvre, et reste allumé
function useExtra(k, run) {
  if (!extraOn(k)) { setExtra(k, true); toast(`${EXTRAS[k].name} : allumé. Pour le ranger, Réglages, Apparence.`, 4000); }
  return run();
}
// un raccourci tapé, peut-être par erreur : il le dit d'abord (déjà ouvert : il fait ce qu'il a toujours fait)
function extraKey(k, run) {
  if (extraOn(k) || EXTRAS[k].open?.()) return run();
  toast(EXTRAS[k].off, 5000, { label: 'Allumer', run: () => { setExtra(k, true); run(); } });
}

// « Outils en plus », dans Apparence
function drawExtrasPrefs(section) {
  const rows = Object.entries(EXTRAS).filter(([, x]) => !x.here || x.here());
  section.innerHTML = `<h4>Outils en plus</h4>
    <p class="prefs-help">Rangés tant que tu n'en as pas besoin. Ctrl+P les trouve toujours.</p>
    ${rows.map(([k, x]) => `<label class="as-row"><span class="c-grow"><b>${x.name}</b><small>${x.what}</small></span><input type="checkbox" class="c-sw" role="switch" data-extra-set="${k}"${extraOn(k) ? ' checked' : ''}></label>`).join('')}
    ${extraOn('reports') && !hasReports() ? '<div><button type="button" class="c-b" data-extra-models>Ajouter les quatre modèles à mes notes</button></div>' : ''}`;
}
async function addReportModels() {
  for (const [name, file] of Object.entries(REPORT_MODELS)) {
    if (state.byId.has('_templates/' + name)) continue; // jamais par-dessus une note
    const r = await fetch(`/modeles/${file}.txt`);
    if (!r.ok) throw new Error('Modèle introuvable : ' + name);
    await api('/api/note', { method: 'POST', body: { id: '_templates/' + name, content: await r.text() } });
  }
  await loadNotes();
}
onPrefsOpen('#prefsExtras', async (section) => { await state.known; drawExtrasPrefs(section); });
$('#prefsExtras').addEventListener('change', (e) => {
  const k = e.target.dataset.extraSet;
  if (!k) return;
  setExtra(k, e.target.checked);
  if (k === 'reports') { drawExtrasPrefs($('#prefsExtras')); $('[data-extra-set="reports"]').focus(); }
});
$('#prefsExtras').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-extra-models]');
  if (!b) return;
  b.disabled = true;
  try { await addReportModels(); toast('Quatre modèles ajoutés : ils sont dans « Nouvelle note »', 4000); } catch (err) { toastError(err); }
  drawExtrasPrefs($('#prefsExtras'));
});
