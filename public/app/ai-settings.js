/* Cortex page — right panel tabs, the assistant's state, login, learn from my mails, web, model picker.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- right panel + AI chat ----------------
const aiState = { chatId: newChatId(), mode: 'chat', busy: false, ctrl: null, useNote: true, useScope: true, useProfile: true, configured: null };
const chatsState = { open: false, timer: null, del: null }; // the list of the conversations kept
const profileState = { exists: false, filled: false, suggestions: [], sorts: [], sorting: false };
function newChatId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

function setRightTab(tab) {
  store.set('rpTab', tab);
  $('#rpLinks').classList.toggle('hidden', tab !== 'links');
  $('#rpAI').classList.toggle('hidden', tab !== 'ai');
  markPanel(); // public/app/screens.js
  if (tab === 'ai') return openAI();
  if (state.current) renderLocalGraph();
}

async function aiStatus() {
  const s = await api('/api/ai/status').catch(() => ({ engine: null, account: {}, api: {} }));
  aiState.configured = Boolean(s.engine);
  aiState.status = s;
  const plan = s.account?.plan ? ', formule ' + s.account.plan.charAt(0).toUpperCase() + s.account.plan.slice(1) : '';
  $('#aiEngine').textContent = s.engine === 'account' ? 'Il répond avec ton compte Claude' + plan : s.engine === 'api' ? 'Il répond avec ta clé API' : '';
  renderModelBtn();
  return s;
}
async function openAI() {
  await loadProfile();
  const s = await aiStatus();
  showAISetup(!s.engine);
  renderAiCtx();
  if (!$('#aiLog').children.length) {
    renderAiEmpty();
    if (s.engine) restoreLastChat();
  }
  if (s.engine) setTimeout(() => $('#aiInput').focus(), 0);
}
function renderAccountBox() {
  const a = aiState.status?.account || {};
  const el = $('#aiAccountState');
  if (!a.installed) {
    el.className = 'ai-account-state';
    el.innerHTML = '<i></i>Claude Code n\'est pas installé sur ce PC.';
    $('#aiLogin').textContent = 'Installer Claude Code';
    $('#aiLogin').dataset.mode = 'install';
  } else if (a.loggedIn) {
    el.className = 'ai-account-state ok';
    el.innerHTML = `<i></i>Connecté${a.email ? ' : ' + esc(a.email) : ''}${a.plan ? ' (' + esc(a.plan) + ')' : ''}`;
    $('#aiLogin').textContent = 'Utiliser l\'assistant';
    $('#aiLogin').dataset.mode = 'ready';
  } else {
    el.className = 'ai-account-state';
    el.innerHTML = '<i></i>Aucun compte Claude connecté à Cortex';
    $('#aiLogin').textContent = 'Se connecter avec Claude';
    $('#aiLogin').dataset.mode = 'login';
  }
  $('#aiLogin').classList.toggle('hidden', Boolean(a.loggedIn && aiState.configured)); // « Revenir à la conversation », in the header
  $('#aiLogout').classList.toggle('hidden', !a.loggedIn);
  $('#aiLoginHint').classList.toggle('hidden', Boolean(a.loggedIn) || !a.installed);
}
$('#aiLogout').addEventListener('click', async () => {
  if (!confirm('Déconnecter ce compte Claude de Cortex ?\n(Ça ne touche pas aux autres Claude Code de ce PC.)')) return;
  await api('/api/ai/logout', { method: 'POST' }).catch(() => {});
  aiState.chatId = newChatId();
  aiActions = []; renderActions();
  await aiStatus();
  showAISetup(true);
  toast('Compte Claude déconnecté de Cortex');
});
// on: its settings, or its set-up while no account is connected: the only thing to do here then
function showAISetup(on) {
  if (on) closeChats();
  const ready = Boolean(aiState.configured);
  $('#rpAI').classList.toggle('setting', on);
  $('#aiTitle').textContent = on && ready ? 'Réglages de l\'assistant' : 'Assistant';
  $('#aiSetupBack').classList.toggle('hidden', !on || !ready);
  for (const id of ['#aiConvs', '#aiNew']) $(id).classList.toggle('hidden', on);
  $('#aiIntro').classList.toggle('hidden', ready);
  $('#aiSetup').classList.toggle('hidden', !on);
  $('#aiCompose').classList.toggle('hidden', on);
  renderAiSense(); // offered once the assistant is connected, not during its set-up
  if (!on) { clearInterval(aiState.poll); return; }
  $('#aiSetupMsg').textContent = '';
  $('#aiSetupMsg').className = 'ai-setup-msg';
  renderAccountBox();
  renderProfileBox();
  const browserMode = !desktop;
  $('.ai-key-row').classList.toggle('hidden', browserMode);
  if (!browserMode) desktop.hasApiKey().then((has) => $('#aiKeyClear').classList.toggle('hidden', !has));
  loadWebSettings();
  loadDeduce();
  loadLearn();
}

// « Ton profil »: the note « Moi », the interview, what the assistant can deduce, its check; what they propose waits in « À valider »
function renderProfileBox() {
  $('#aiProfileActs').classList.toggle('hidden', !aiState.configured);
  $('#aiProfileCheck').hidden = !profileState.filled;
  const n = profileState.suggestions.length;
  $('#aiProfileWait').classList.toggle('hidden', !n);
  $('#aiProfileWait').textContent = n > 1 ? `${n} propositions à valider` : 'Une proposition à valider';
}
function closeSetup() {
  showAISetup(false);
  if (!$('#aiLog').children.length) renderAiEmpty();
  $('#aiInput').focus();
}
$('#aiSetupBack').addEventListener('click', closeSetup);
$('#aiProfile').addEventListener('click', () => { if (panelFloats()) setPanel(false); openProfile(); });
$('#aiProfileTalk').addEventListener('click', () => startInterview());
$('#aiProfileBrain').addEventListener('click', () => { closeSetup(); askAssistant(PROFILE_PROMPTS.brain); });
$('#aiProfileCheck').addEventListener('click', (e) => checkMyProfile(e.currentTarget));
$('#aiProfileWait').addEventListener('click', () => { if (panelFloats()) setPanel(false); goScreen('pending'); });

// ---------- learn from my mails (off by default, one PC): status, trusted senders, journal ----------
let deduceSt = { enabled: false, running: false, done: 0, total: 0, lastRun: 0, error: null, trusted: [], journal: [] };
async function loadDeduce() {
  const s = await api('/api/deduce').catch(() => null);
  if (s) { deduceSt = s; renderDeduce(); }
}
// what the last run did: « rien de nouveau » too, so that a click on « Lancer maintenant » always says something
function deduceDone(s) {
  const n = (k, one, many) => `${(k || 0).toLocaleString('fr-FR')} ${k > 1 ? many : one}`;
  const all = `${n(s.seen, 'mail utile lu', 'mails utiles lus')} en tout (${s.monthsBack ? `${s.monthsBack} derniers mois` : 'tout l\'historique'})`;
  const l = s.last;
  if (!l) return all;
  if (!l.read) return `rien de nouveau à lire, ${all}`;
  return `${n(l.read, 'mail lu', 'mails lus')}, ${n(l.written, 'fait ajouté', 'faits ajoutés')}, ${n(l.suggested, 'proposition', 'propositions')}`
    + (l.left ? ` · encore ${n(l.left, 'mail', 'mails')} à lire (200 par heure tout seul, ou tous d'un clic sur « Lancer maintenant »)` : ' · tout est lu');
}
// what there is to read, per mailbox: synced, sent to Claude, left, set aside (and why)
function deduceScope(o) {
  if (!o) return '';
  const f = (k) => (k || 0).toLocaleString('fr-FR');
  if (!o.mails) return '<p>Aucun mail sur ce PC : branche une boîte mail dans <b>Mails et agendas</b>.</p>';
  const aside = (b) => b.promos + b.other + b.older + (b.dupes || 0);
  const why = (b) => `${f(b.promos)} pubs et newsletters, ${f(b.other)} perso ou sans mot administratif${b.dupes ? `, ${f(b.dupes)} transferts d'un mail déjà compté` : ''}${b.older ? `, ${f(b.older)} de plus de ${o.monthsBack} mois` : ''}`;
  return `<p>Cortex lit seulement tes <b>mails</b> (pas les fichiers du Drive, de OneDrive ni tes notes). Sur ce PC : <b>${f(o.mails)}</b> mails dans ${o.boxes.length > 1 ? `${o.boxes.length} boîtes` : '1 boîte'}.
    <b>${f(o.read)}</b> déjà lus par Claude, <b>${f(o.left)}</b> encore à lire, ${f(aside(o))} jamais envoyés (${why(o)}).</p>
    <table><thead><tr><th>Boîte</th><th>Mails</th><th>Lus</th><th>À lire</th><th title="Jamais envoyés à Claude">Écartés</th></tr></thead><tbody>
    ${o.boxes.map((b) => `<tr><td>${esc(b.account)}</td><td>${f(b.mails)}</td><td>${f(b.read)}</td><td>${f(b.left)}</td><td title="${esc(why(b))}">${f(aside(b))}</td></tr>`).join('')}
    </tbody></table>`;
}
async function loadReadMails() {
  const box = $('#aiDeduceRead');
  try {
    const r = await api('/api/deduce/read');
    box.innerHTML = r.mails.map((m) => `<div class="ai-jline"><span class="ai-jwhen">${esc(new Date(m.date).toLocaleDateString('fr-FR'))}</span>
      <span class="ai-jfact"><a href="#" data-open="${esc(m.id)}">${esc(m.subject)}</a> · ${esc(m.from)}</span></div>`).join('')
      + (r.total > r.mails.length ? `<span class="ai-hint">… et ${(r.total - r.mails.length).toLocaleString('fr-FR')} plus anciens.</span>` : '')
      || '<span class="ai-hint">Aucun mail lu pour l\'instant.</span>';
  } catch (e) { box.innerHTML = `<span class="ai-hint">${esc(e.message)}</span>`; }
}
$('#aiDeduceReadBox').addEventListener('toggle', () => { if ($('#aiDeduceReadBox').open) loadReadMails(); });
$('#aiDeduceRead').addEventListener('click', (e) => {
  const o = e.target.closest('[data-open]');
  if (o) { e.preventDefault(); openNote(o.dataset.open); }
});
function renderDeduce() {
  const s = deduceSt;
  $('#aiDeduceOn').checked = s.enabled;
  $('#aiDeduceAll').checked = s.monthsBack === 0;
  $('#aiDeduceGo').disabled = !s.enabled || s.running || Boolean(s.elsewhere);
  $('#aiDeduceStop').classList.toggle('hidden', !s.running);
  if (!s.running) $('#aiDeduceScope').innerHTML = deduceScope(s.overview);
  $('#aiDeduceState').textContent = s.elsewhere ? "C'est ton serveur qui lit tes mails (il est toujours allumé) : ce PC ne les lit pas en plus, rien n'est ajouté deux fois."
    : s.running ? `Lecture en cours : ${s.done.toLocaleString('fr-FR')} / ${s.total.toLocaleString('fr-FR')} mails utiles…`
    : s.error ? `Dernier passage : ${s.error}`
      : s.lastRun ? `Dernier passage : ${new Date(s.lastRun).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · ${deduceDone(s)}` : (s.enabled ? 'Pas encore lancé' : 'Désactivé');
  $('#aiDeduceTrusted').innerHTML = s.trusted.map((d) => `<span class="ai-web-site">${esc(d)}<button type="button" data-dom="${esc(d)}" title="Retirer" aria-label="Retirer ${esc(d)}">${icon('x')}</button></span>`).join('') || '<span class="ai-hint">Aucun pour l\'instant.</span>';
  const j = s.journal || [];
  $('#aiDeduceJournal').innerHTML = j.slice(0, 50).map((e) => `<div class="ai-jline" data-jid="${esc(e.id)}">
    <span class="ai-jwhen">${esc(new Date(e.at).toLocaleDateString('fr-FR'))}</span>
    <span class="ai-jfact"><a href="#" data-open="${esc(e.target)}">${esc(e.target.replace(/^Moi\//, ''))}</a> · ${e.kind ? `<i>${esc(e.kind)}</i> ` : ''}${esc(e.fact)}${e.source ? ` <a href="#" data-open="${esc(e.source)}" title="Mail source">↗</a>` : ''}</span>
    <button data-undo="${esc(e.id)}" class="link-btn">Annuler</button></div>`).join('') || '<span class="ai-hint">Rien pour l\'instant.</span>';
}
function onDeduceEvent(st) {
  deduceSt = { ...deduceSt, ...st };
  if (st.running) return renderDeduce();
  loadDeduce();
  if ($('#aiDeduceReadBox').open) loadReadMails();
}
$('#aiDeduceOn').addEventListener('change', async () => {
  try { deduceSt = { ...deduceSt, ...(await api('/api/deduce/enable', { method: 'POST', body: { enabled: $('#aiDeduceOn').checked } })) }; renderDeduce(); } catch (e) { toastError(e); }
});
$('#aiDeduceAll').addEventListener('change', async () => {
  try { deduceSt = { ...deduceSt, ...(await api('/api/deduce/history', { method: 'POST', body: { all: $('#aiDeduceAll').checked } })) }; renderDeduce(); loadDeduce(); } catch (e) { toastError(e); }
});
$('#aiDeduceGo').addEventListener('click', async () => { try { await api('/api/deduce/run', { method: 'POST' }); } catch (e) { toastError(e); } });
$('#aiDeduceStop').addEventListener('click', () => api('/api/deduce/stop', { method: 'POST' }).catch(() => {}));
async function saveTrusted(domains) {
  try {
    const before = (deduceSt.trusted || []).length;
    deduceSt = { ...deduceSt, ...(await api('/api/deduce/trusted', { method: 'POST', body: { domains } })) };
    renderDeduce();
    if (domains.length > before && deduceSt.trusted.length <= before) toast('Une messagerie publique (gmail.com, outlook.fr…) ne peut pas être de confiance : tout le monde peut écrire depuis', 4500);
  } catch (e) { toastError(e); }
}
$('#aiDeduceTrusted').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-dom]');
  if (b) saveTrusted(deduceSt.trusted.filter((d) => d !== b.dataset.dom));
});
$('#aiDeduceAddBtn').addEventListener('click', async () => {
  const v = $('#aiDeduceAdd').value.trim();
  if (!v) return;
  const before = deduceSt.trusted.length;
  await saveTrusted([...deduceSt.trusted, v]);
  if (deduceSt.trusted.length === before) toast('Ce n\'est pas un nom de domaine valide (ex. maregie.fr), ou il est déjà dans la liste');
  else $('#aiDeduceAdd').value = '';
});
$('#aiDeduceAdd').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#aiDeduceAddBtn').click(); });
$('#aiDeduceJournal').addEventListener('click', async (e) => {
  const o = e.target.closest('[data-open]');
  if (o) { e.preventDefault(); openNote(o.dataset.open); return; }
  const u = e.target.closest('[data-undo]');
  if (!u) return;
  u.disabled = true;
  try { const r = await api('/api/profile/undo', { method: 'POST', body: { id: u.dataset.undo } }); toast(r.removed ? 'Retiré de ton profil' : 'Déjà retiré'); } catch (err) { toastError(err); }
  loadDeduce();
});

// ---------- learn from my documents (lib/learn-docs.js): the volumes, proposed on the home page, ticked here ----------
let learnSt = { running: false, done: 0, total: 0, error: null, last: null, lastRun: 0, on: false, volumes: [], ask: [] };
async function loadLearn() {
  const s = await api('/api/learn').catch(() => null);
  if (s) { learnSt = s; renderLearn(); }
}
// « 820 Mo », « 3,4 Go »: what downloading the files online only would take
const sizeText = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go` : `${Math.max(1, Math.round(b / 1024 ** 2)).toLocaleString('fr-FR')} Mo`);
// the button of the toast « … branché » : learn from that volume at once (it is also proposed on the home page)
const learnOffer = (name) => (name ? { label: 'Lire pour mon profil', run: () => setLearnVolume(name, true) } : null);
async function setLearnVolume(name, on) {
  try { await api('/api/learn/volume', { method: 'POST', body: { name, on } }); } catch (e) { toastError(e); }
  loadLearn();
}
function renderLearn() {
  const s = learnSt;
  const f = (k) => (k || 0).toLocaleString('fr-FR');
  const n = (k, one, many) => `${f(k)} ${k > 1 ? many : one}`;
  // the home page: the volumes never asked, one line each
  const ask = s.ask || [];
  // while a pass runs: its progress on the home page too, with a bar (« Tout lire » clicked, the rows are gone)
  const pct = s.total ? Math.min(100, Math.round((s.done / s.total) * 100)) : 0;
  $('#dashLearnBlock').classList.toggle('hidden', !ask.length && !s.running);
  // its band above the tiles of the home page: one line, « Voir » opens the block whole (#dashLearnModal)
  // never in the first days here: the question means nothing to someone who has not written a note yet (extras.js)
  $('#dashLearnBand').hidden = !s.running && !(ask.length && settledHere());
  if (!ask.length && !s.running) $('#dashLearnModal').classList.add('hidden'); // nothing left to ask: its window would stay open and empty
  $('#dashLearnLine').textContent = s.running ? `Lecture de tes documents : ${f(s.done)} / ${f(s.total)} (${pct} %)`
    : `Lire ${ask.length === 1 ? `« ${ask[0].label} » (${n(ask[0].docs, 'document', 'documents')})` : n(ask.length, 'dossier', 'dossiers')} pour compléter ton profil ?`;
  $('#dashLearnNo').hidden = Boolean(s.running);
  $('#dashLearnRun').classList.toggle('hidden', !s.running);
  $('#dashLearnRun').innerHTML = s.running ? `<div class="head"><span>Lecture de tes documents : <b>${f(s.done)}</b> / ${f(s.total)} (${pct} %)</span><button type="button" class="link-btn" data-learn-stop>Arrêter</button></div>
    <div class="learn-bar"><i style="width:${pct}%"></i></div>` : '';
  $('#dashLearnHint').classList.toggle('hidden', !ask.length);
  $('#aiLearnBar').classList.toggle('hidden', !s.running);
  $('#aiLearnBar i').style.width = pct + '%';
  $('#dashLearnCount').textContent = ask.length > 1 ? f(ask.length) : '';
  $('#dashLearnAll').classList.toggle('hidden', ask.length < 2);
  $('#dashLearn').innerHTML = ask.map((v) => `<div class="dash-learn-row"><span class="tx">${esc(v.label)}<small>${esc(n(v.docs, 'document', 'documents'))}</small></span>
    <button type="button" class="btn-ghost" data-learn-yes="${esc(v.name)}">Lire ce dossier</button><button type="button" class="link-btn" data-learn-no="${esc(v.name)}">Pas celui-là</button></div>`).join('');
  // the settings: every volume, ticked or not, and what there is to read
  const vols = s.volumes || [];
  $('#aiLearnVolumes').innerHTML = vols.length ? `<table><thead><tr><th>Dossier</th><th>Lire</th><th>Documents</th><th>Lus</th><th>À lire</th><th title="Fichiers « en ligne uniquement » : lus une fois gardés sur ce PC">Pas sur ce PC</th></tr></thead><tbody>
    ${vols.map((v) => `<tr><td>${esc(v.label)}</td><td>${v.elsewhere ? '<span title="Ton serveur lit déjà ce dossier : ce PC ne le lit pas en plus, rien n\'est proposé deux fois.">par ton serveur</span>' : `<input type="checkbox" data-learn-vol="${esc(v.name)}" ${v.on ? 'checked' : ''} aria-label="Lire ${esc(v.label)}">`}</td><td>${f(v.docs)}</td><td>${v.elsewhere ? '–' : f(v.read)}</td><td title="${v.pending ? esc(`dont ${f(v.pending)} dont le texte n'est pas encore extrait`) : ''}">${v.elsewhere ? '–' : f(v.left + v.pending)}</td><td>${f(v.cloud)}</td></tr>`).join('')}
    </tbody></table>` : '';
  // the files online only of the volumes read: how many, how heavy, and what is being downloaded
  const read = vols.filter((v) => v.on && !v.elsewhere);
  const byServer = !read.length && vols.some((v) => v.elsewhere); // nothing left to read here
  const cloudN = read.reduce((a, v) => a + v.cloud, 0);
  const pendingN = read.reduce((a, v) => a + v.pending, 0);
  const scanN = read.reduce((a, v) => a + (v.scan || 0), 0);
  $('#aiLearnScans').textContent = !scanN ? ''
    : s.ocr ? `${n(scanN, 'PDF scanné', 'PDF scannés')} : leur texte est reconnu sur ce PC, puis ils sont lus.`
      : `${n(scanN, 'PDF scanné', 'PDF scannés')} sans texte (carte grise, relevés…) : installe la reconnaissance du texte (Réglages → Reconnaissance du texte) pour qu'ils soient lus.`;
  $('#aiLearnCloud').checked = Boolean(s.cloud);
  $('#aiLearnCloudSize').textContent = s.cloud && pendingN ? `(${f(pendingN)} en cours de téléchargement ou de lecture)`
    : cloudN ? `(${n(cloudN, 'fichier', 'fichiers')}, ${sizeText(read.reduce((a, v) => a + v.cloudBytes, 0))}, qui restent ensuite sur ce PC)` : '';
  const l = s.last;
  $('#aiLearnGo').disabled = !s.on || s.running || byServer;
  $('#aiLearnStop').classList.toggle('hidden', !s.running);
  $('#aiLearnState').textContent = s.running ? `Lecture en cours : ${f(s.done)} / ${f(s.total)} documents…`
    : s.error ? `Dernier passage : ${s.error}`
      : byServer ? 'Ton serveur lit tes documents : ce PC ne les lit pas en plus.'
      : !s.on ? 'Coche un dossier pour commencer'
        : l ? `Dernier passage : ${new Date(s.lastRun).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · ${n(l.read, 'document lu', 'documents lus')}, ${n(l.written, 'fait ajouté', 'faits ajoutés')}, ${n(l.suggested, 'proposition', 'propositions')}${l.left ? ` · encore ${f(l.left)} à lire` : ''}`
          : 'En attente du premier passage';
}
function onLearnEvent(st) {
  learnSt = { ...learnSt, ...st };
  if (st.running) return renderLearn();
  loadLearn();
  if ($('#aiLearnReadBox').open) loadReadDocs();
}
async function loadReadDocs() {
  const box = $('#aiLearnRead');
  try {
    const r = await api('/api/learn/read');
    box.innerHTML = r.docs.map((d) => `<div class="ai-jline"><span class="ai-jwhen">${esc(new Date(d.date).toLocaleDateString('fr-FR'))}</span>
      <span class="ai-jfact"><a href="#" data-open="${esc(d.id)}">${esc(d.name)}</a> · ${esc(d.volume)}</span></div>`).join('')
      + (r.total > r.docs.length ? `<span class="ai-hint">… et ${(r.total - r.docs.length).toLocaleString('fr-FR')} plus anciens.</span>` : '')
      || '<span class="ai-hint">Aucun document lu pour l\'instant.</span>';
  } catch (e) { box.innerHTML = `<span class="ai-hint">${esc(e.message)}</span>`; }
}
$('#dashLearn').addEventListener('click', (e) => {
  const yes = e.target.closest('[data-learn-yes]');
  const no = e.target.closest('[data-learn-no]');
  if (yes) { yes.disabled = true; setLearnVolume(yes.dataset.learnYes, true).then(() => toast('Lecture lancée : suis-la dans Réglages de l\'assistant → Apprendre de mes documents', 4000)); }
  if (no) { no.disabled = true; setLearnVolume(no.dataset.learnNo, false); }
});
// refusé d'un clic : la bande ne revient pas chaque jour ; les cases des Réglages restent
$('#dashLearnNo').addEventListener('click', async () => {
  for (const v of learnSt.ask || []) await setLearnVolume(v.name, false);
  toast('Noté. Ça se change dans Réglages, Assistant.', 4000);
  $('#dashInput').focus();
});
$('#dashLearnOpen').addEventListener('click', () => { $('#dashLearnModal').classList.remove('hidden'); $('#dashLearnModal [data-close]').focus(); });
$('#dashLearnRun').addEventListener('click', (e) => { if (e.target.closest('[data-learn-stop]')) api('/api/learn/stop', { method: 'POST' }).catch(() => {}); });
$('#dashLearnAll').addEventListener('click', async () => {
  for (const v of learnSt.ask || []) await api('/api/learn/volume', { method: 'POST', body: { name: v.name, on: true } }).catch((e) => toastError(e));
  loadLearn();
  toast('Lecture lancée : suis-la dans Réglages de l\'assistant → Apprendre de mes documents', 4000);
});
$('#aiLearnVolumes').addEventListener('change', (e) => {
  const c = e.target.closest('[data-learn-vol]');
  if (c) setLearnVolume(c.dataset.learnVol, c.checked);
});
$('#aiLearnCloud').addEventListener('change', async () => {
  const box = $('#aiLearnCloud');
  const read = (learnSt.volumes || []).filter((v) => v.on && !v.elsewhere);
  const count = read.reduce((a, v) => a + v.cloud, 0);
  const bytes = read.reduce((a, v) => a + v.cloudBytes, 0);
  if (box.checked && count && !confirm(`Télécharger ${count.toLocaleString('fr-FR')} fichier${count > 1 ? 's' : ''} « en ligne uniquement » (${sizeText(bytes)}) pour que Cortex les lise ?\nIls restent ensuite sur ce PC : pour libérer la place plus tard, clic droit sur le dossier → « Libérer de l'espace ».`)) { box.checked = false; return; }
  try { await api('/api/learn/cloud', { method: 'POST', body: { on: box.checked } }); } catch (e) { toastError(e); }
  loadLearn();
});
$('#aiLearnGo').addEventListener('click', async () => { try { await api('/api/learn/run', { method: 'POST' }); } catch (e) { toastError(e); } });
$('#aiLearnStop').addEventListener('click', () => api('/api/learn/stop', { method: 'POST' }).catch(() => {}));
$('#aiLearnReadBox').addEventListener('toggle', () => { if ($('#aiLearnReadBox').open) loadReadDocs(); });
$('#aiLearnRead').addEventListener('click', (e) => {
  const o = e.target.closest('[data-open]');
  if (o) { e.preventDefault(); openNote(o.dataset.open); }
});

// ---------- the assistant on the web: on/off + sites it may read ----------
let webCfg = { enabled: true, sites: [] };
async function loadWebSettings() {
  webCfg = await api('/api/web').catch(() => webCfg);
  renderWebSettings();
}
function renderWebSettings() {
  $('#aiWebOn').checked = webCfg.enabled;
  $('#aiWebSites').innerHTML = webCfg.sites.map((s) => `<span class="ai-web-site">${esc(s)}<button type="button" data-site="${esc(s)}" title="Retirer ce site" aria-label="Retirer ${esc(s)}">${icon('x')}</button></span>`).join('') || '<span class="ai-hint">Aucun site : l\'assistant ne lira aucune page.</span>';
}
async function saveWebSettings(next) {
  try { webCfg = await api('/api/web', { method: 'POST', body: next }); renderWebSettings(); } catch (e) { toastError(e); }
}
$('#aiWebOn').addEventListener('change', () => saveWebSettings({ ...webCfg, enabled: $('#aiWebOn').checked }));
$('#aiWebSites').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-site]');
  if (b) saveWebSettings({ ...webCfg, sites: webCfg.sites.filter((s) => s !== b.dataset.site) });
});
$('#aiWebAddBtn').addEventListener('click', async () => {
  const v = $('#aiWebAdd').value.trim();
  if (!v) return;
  const before = webCfg.sites.length;
  await saveWebSettings({ ...webCfg, sites: [...webCfg.sites, v] });
  if (webCfg.sites.length === before) toast('Ce n\'est pas un nom de site valide (ex. exemple.fr), ou il est déjà dans la liste');
  else $('#aiWebAdd').value = '';
});
$('#aiWebAdd').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#aiWebAddBtn').click(); });
$('#aiLogin').addEventListener('click', async () => {
  const mode = $('#aiLogin').dataset.mode;
  // back to the conversation on screen (its id is kept: emptied, its next questions would go on in it unseen)
  if (mode === 'ready') { closeSetup(); return; }
  if (mode === 'install') {
    if (desktop) desktop.openExternal('https://claude.ai/download'); else window.open('https://claude.ai/download', '_blank', 'noopener');
    return;
  }
  let r;
  try { r = await api('/api/ai/login', { method: 'POST' }); } catch (e) { toastError(e); return; }
  await termRun(r.cmd); // sign-in runs in Cortex's terminal, saved in Cortex's own Claude config
  $('#aiAccountState').className = 'ai-account-state wait';
  $('#aiAccountState').innerHTML = '<i></i>Connexion en cours dans le terminal… (suis le lien dans le navigateur)';
  clearInterval(aiState.poll);
  let tries = 0;
  aiState.poll = setInterval(async () => {
    const s = await aiStatus();
    if (s.account?.loggedIn) { clearInterval(aiState.poll); showAISetup(false); if (!$('#aiLog .ai-msg')) renderAiEmpty(); toast('Connecté avec ton compte Claude'); }
    else if (++tries > 100) { clearInterval(aiState.poll); renderAccountBox(); }
  }, 3000);
});
$('#aiSettings').addEventListener('click', () => { showAISetup(true); $('#aiSetupBack').focus(); });
$('#aiConsole').addEventListener('click', (e) => {
  e.preventDefault();
  if (desktop) desktop.openExternal('https://console.anthropic.com/settings/keys');
  else window.open('https://console.anthropic.com/settings/keys', '_blank', 'noopener');
});
$('#aiKeySave').addEventListener('click', async () => {
  const key = $('#aiKey').value.trim();
  if (!key) return;
  const msg = $('#aiSetupMsg');
  const r = await desktop.setApiKey(key);
  $('#aiKey').value = '';
  msg.className = 'ai-setup-msg ' + (r.ok ? 'ok' : 'err');
  msg.textContent = r.ok ? 'Clé enregistrée (chiffrée). Redémarrage du cerveau…' : r.error;
});
$('#aiKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#aiKeySave').click(); });
$('#aiKeyClear').addEventListener('click', async () => {
  if (!confirm('Supprimer la clé API enregistrée sur ce PC ?')) return;
  await desktop.clearApiKey();
});

// ---------- model + effort picker (same feel as the Claude app) ----------
const aiPick = { model: store.get('aiModel', null), effort: store.get('aiEffort', null), effortOpen: false };
const aiModels = () => aiState.status?.models || [];
const aiEfforts = () => aiState.status?.efforts || [];
function aiCurrentModel() {
  const list = aiModels();
  return list.find((m) => m.id === aiPick.model) || list.find((m) => m.isDefault) || list[0] || null;
}
function aiCurrentEffort() {
  const list = aiEfforts();
  return list.find((e) => e.id === aiPick.effort) || list.find((e) => e.id === aiState.status?.defaults?.effort) || list[0] || null;
}
function renderModelBtn() {
  const m = aiCurrentModel();
  const e = aiCurrentEffort();
  $('#aiModelBtn').classList.toggle('hidden', !m);
  $('#aiModelName').textContent = m ? m.label : '';
  $('#aiEffortName').textContent = e ? e.label : '';
}
function renderModelMenu() {
  const cur = aiCurrentModel();
  const eff = aiCurrentEffort();
  const engine = aiState.status?.engine;
  const chev = '<svg class="mi-chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
  const models = aiModels().map((m, i) => {
    const badge = m.badge?.[engine];
    return `<button class="mi" role="menuitemradio" aria-checked="${m.id === cur?.id}" data-model="${esc(m.id)}">
      <span class="mi-main"><span>${esc(m.label)}${m.isDefault ? '<span class="mi-def">Par défaut</span>' : ''}</span>
      ${badge ? `<span class="mi-badge">ⓘ ${esc(badge)}</span>` : `<span class="mi-hint">${esc(m.hint || '')}</span>`}</span>
      <span class="mi-check">${m.id === cur?.id ? '✓' : ''}</span><span class="mi-key">${i + 1}</span></button>`;
  }).join('');
  const efforts = aiPick.effortOpen ? `<div class="mi-sub" role="group" aria-label="Effort">${aiEfforts().map((e) => `
      <button class="mi" role="menuitemradio" aria-checked="${e.id === eff?.id}" data-effort="${esc(e.id)}">
      <span class="mi-main">${esc(e.label)}</span><span class="mi-check">${e.id === eff?.id ? '✓' : ''}</span></button>`).join('')}</div>` : '';
  $('#aiModelMenu').innerHTML = `${models}<div class="mi-sep"></div>
    <button class="mi${aiPick.effortOpen ? ' open' : ''}" data-toggle="effort" aria-expanded="${aiPick.effortOpen}"><span class="mi-main">Effort</span><span class="mi-val">${esc(eff?.label || '')}</span>${chev}</button>${efforts}
    <div class="mi-sep"></div><div class="mi-hint" style="padding:4px 10px 2px">Plus d'effort : réponse plus réfléchie, plus lente et plus chère.</div>`;
}
function setModelMenu(open) {
  $('#aiModelMenu').classList.toggle('hidden', !open);
  $('#aiModelBtn').setAttribute('aria-expanded', String(open));
  if (open) { aiPick.effortOpen = false; renderModelMenu(); $('#aiModelMenu .mi[aria-checked="true"]')?.focus(); }
}
function pickModel(id) {
  aiPick.model = id; store.set('aiModel', id);
  renderModelBtn(); setModelMenu(false); $('#aiInput').focus();
}
$('#aiModelBtn').addEventListener('click', (e) => { e.stopPropagation(); setModelMenu($('#aiModelMenu').classList.contains('hidden')); });
$('#aiModelMenu').addEventListener('click', (e) => {
  e.stopPropagation();
  const b = e.target.closest('.mi');
  if (!b) return;
  if (b.dataset.model) pickModel(b.dataset.model);
  else if (b.dataset.toggle === 'effort') { aiPick.effortOpen = !aiPick.effortOpen; renderModelMenu(); $('#aiModelMenu [data-toggle="effort"]').focus(); }
  else if (b.dataset.effort) {
    aiPick.effort = b.dataset.effort; store.set('aiEffort', b.dataset.effort);
    renderModelBtn(); renderModelMenu(); $(`#aiModelMenu [data-effort="${b.dataset.effort}"]`)?.focus();
  }
});
$('#aiModelMenu').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); setModelMenu(false); $('#aiModelBtn').focus(); return; }
  const n = Number(e.key);
  if (n >= 1 && n <= aiModels().length && !e.ctrlKey && !e.altKey) { e.preventDefault(); pickModel(aiModels()[n - 1].id); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const items = $$('#aiModelMenu .mi');
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  }
});
document.addEventListener('click', () => { if (!$('#aiModelMenu').classList.contains('hidden')) setModelMenu(false); });
