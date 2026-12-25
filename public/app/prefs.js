/* L'écran Réglages (#prefsView, docs/refonte/DESIGN.md, « Réglages ») : dix rubriques dans une seule vue. L'engrenage,
   Ctrl+, et chaque ancien point d'entrée (openAccounts, openHealth, toggleHelp, openVolumes, openVaultManager,
   openRemote) y mènent ; Échap revient à l'écran d'où l'on vient.
   Une section d'une rubrique appartient à un script chargé avant boot.js, qui donne de quoi la dessiner :
   onPrefsOpen('#prefsReminders', async (section) => { … }), à chaque ouverture de sa rubrique ; une section qui n'a
   rien dessiné (pas pour ce Cortex) reste cachée. A classic script of public/index.html (see public/app/core.js). */
'use strict';
const prefsSections = [];
function onPrefsOpen(sel, draw) { prefsSections.push({ sel, draw }); }
const prefsState = { rub: null, from: 'today', drawing: null, more: false };
// more : pas l'essentiel, rangée sous « Plus de réglages » ; dès qu'elle sert, elle remonte avec les autres
const RUBRICS = [
  { id: 'look', icon: 'sun', name: 'Apparence' },
  { id: 'mail', icon: 'mail', name: 'Mails et agendas', draw: () => drawAccounts() },
  { id: 'school', icon: 'book', name: 'École', more: () => !accState.list.some(isSchool), draw: () => drawSchool() },
  { id: 'money', icon: 'coin', name: 'Mes Dépenses, Tricount', more: () => !spendOn() && !bankOn() && !triState.data?.account?.connected, draw: () => Promise.all([renderSpendAccount(), renderTricounts(), bankScreen.refresh()]) },
  { id: 'folders', icon: 'folder', name: 'Dossiers de notes', draw: () => drawFolders() },
  { id: 'ai', icon: 'star', name: 'Assistant' },
  { id: 'reminders', icon: 'bell', name: 'Rappels' },
  { id: 'pc', icon: 'pc', name: 'Ce PC', more: () => true, draw: () => drawRemote() },
  { id: 'health', icon: 'heart', name: 'Santé de Cortex', more: () => true, draw: () => loadHealth() },
  { id: 'help', icon: 'help', name: 'Aide et raccourcis' },
];
const prefsPage = (id) => $(`#prefsBody [data-rub="${id}"]`);
const prefsShown = (id) => screenState.name === 'prefs' && prefsState.rub === id;

// ce qui est à réparer : la rubrique le porte, l'engrenage aussi (markSettings, public/app/screens.js)
const isSchool = (a) => Boolean(a && (a.zone || a.timetable));
function rubricAlerts() {
  const ill = CortexErrors.troubles(accState.list).map((t) => accState.list.find((a) => a.id === t.id));
  return { mail: ill.some((a) => !isSchool(a)), school: ill.some(isSchool), health: alertState.health > 0, folders: cfState.list.length > 0 };
}
function drawRubrics() {
  const bad = rubricAlerts();
  const focused = $('#prefsNav').contains(document.activeElement);
  const away = RUBRICS.filter((r) => r.more?.() && !bad[r.id]); // à réparer : jamais rangée
  if (away.some((r) => r.id === prefsState.rub)) prefsState.more = true;
  const line = (r) => `<button type="button" data-rub="${r.id}"${r.id === prefsState.rub ? ' aria-current="page"' : ' tabindex="-1"'}>${icon(r.icon)}<span>${r.name}</span>${bad[r.id] ? '<i class="prefs-dot" role="img" aria-label="à réparer"></i>' : ''}</button>`;
  const onMore = focused && document.activeElement.id === 'prefsMore';
  $('#prefsNav').innerHTML = RUBRICS.filter((r) => !away.includes(r)).map(line).join('')
    + `<button type="button" id="prefsMore" aria-expanded="${prefsState.more}">${icon(prefsState.more ? 'down' : 'right')}<span>Plus de réglages</span></button>`
    + (prefsState.more ? away.map(line).join('') : '');
  if (focused) $(onMore ? '#prefsMore' : '#prefsNav [aria-current]')?.focus({ preventScroll: true });
}
// sans rubrique demandée : celle où quelque chose est à réparer, sinon la dernière vue
function firstRubric() {
  const bad = rubricAlerts();
  return ['mail', 'school', 'health'].find((r) => bad[r]) || prefsState.rub || 'mail';
}
// un mot de passe ou une clé tapés ne restent jamais dans un champ qu'on quitte
function clearSecrets() { for (const i of $$('#prefsView input[type="password"]')) i.value = ''; siriScreen.clear(); }

function showRubric(id, { to = null } = {}) {
  if (prefsState.rub !== id) clearSecrets();
  prefsState.rub = id;
  for (const p of $$('#prefsBody [data-rub]')) p.hidden = p.dataset.rub !== id;
  $('#prefsBody').scrollTop = 0;
  drawRubrics();
  $('#prefsNav [aria-current]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  setTitle(RUBRICS.find((r) => r.id === id).name);
  prefsState.drawing = drawRubric(id).then(() => { if (to && prefsShown(id)) { const el = $(to); el?.closest('details')?.setAttribute('open', ''); el?.scrollIntoView({ block: 'nearest' }); } });
  return prefsState.drawing;
}
async function drawRubric(id) {
  const page = prefsPage(id);
  await Promise.all([
    ...prefsSections.filter(({ sel }) => page.querySelector(sel)).map(async ({ sel, draw }) => {
      const el = $(sel);
      try { await draw(el); } catch (e) { el.innerHTML = `<p class="prefs-help">${esc(e.message)}</p>`; }
      el.hidden = !el.firstChild;
    }),
    RUBRICS.find((r) => r.id === id).draw?.(),
  ]);
  const rest = page.querySelector('.prefs-rest'); // un iPhone relié à Siri, la reconnaissance installée : ce qui sert se voit
  if (rest?.querySelector('.siri-dev, [data-ocr="remove"]')) rest.open = true;
}
// l'écran (registerScreen('prefs') de public/app/screens.js) : ouvert tout de suite, ses rubriques se remplissent après
async function showPrefs({ rub, to } = {}) {
  const from = screenState.name;
  const was = prefsState.rub;
  if (!await showFull('prefs', 'Réglages')) return false;
  if (from !== 'prefs') { prefsState.from = from; clearSecrets(); }
  showRubric(RUBRICS.some((r) => r.id === rub) ? rub : from === 'prefs' ? was : firstRubric(), { to });
  return true;
}
// rend la main une fois la rubrique remplie
async function openPrefs(rub, { to } = {}) {
  if (!await goScreen('prefs', { rub, to })) return false;
  await prefsState.drawing;
  return true;
}
function closePrefs() { clearSecrets(); return goScreen(prefsState.from); }

$('#prefsNav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rub]');
  if (b) { showRubric(b.dataset.rub); return; }
  if (!e.target.closest('#prefsMore')) return;
  prefsState.more = !prefsState.more;
  if (!prefsState.more && RUBRICS.find((r) => r.id === prefsState.rub).more?.()) showRubric('look'); else drawRubrics(); // repliée : ce qui est ouvert ne reste pas caché
});
$('#prefsNav').addEventListener('keydown', (e) => {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, Home: -99, End: 99 }[e.key];
  if (!step || e.target.id === 'prefsMore' || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  const shown = $$('#prefsNav [data-rub]').map((b) => b.dataset.rub);
  showRubric(shown[Math.max(0, Math.min(shown.indexOf(prefsState.rub) + step, shown.length - 1))]);
});
$('#prefsClose').addEventListener('click', closePrefs);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || screenState.name !== 'prefs') return;
  if ($$('.modal').some((m) => !m.classList.contains('hidden')) || $('#frameMenu').matches(':popover-open')) return; // ce qui est par-dessus se ferme d'abord
  if (e.target !== document.body && !e.target.closest?.('#prefsView, .activity')) return;
  const menu = $('#prefsView .acc-more[open]');
  if (menu) { menu.removeAttribute('open'); menu.querySelector('summary').focus(); return; }
  closePrefs();
});
// un menu ⋯ se ferme quand on va ailleurs
$('#prefsView').addEventListener('focusout', (e) => { const m = e.target.closest('.acc-more[open]'); if (m && e.relatedTarget && !m.contains(e.relatedTarget)) m.removeAttribute('open'); });
document.addEventListener('mousedown', (e) => { for (const m of $$('.acc-more[open]')) if (!m.contains(e.target)) m.removeAttribute('open'); });

// ---------- ce que les rubriques ouvrent par-dessus elles ----------
$('#prefsAi').addEventListener('click', async () => { await goScreen('assistant'); showAISetup(true); });
$('#prefsTrash').addEventListener('click', () => openTrash());
$('#prefsConflicts').addEventListener('click', () => $('#conflictBar').click());
$('#prefsSelfUpdate').addEventListener('click', () => openSelfUpdate());
