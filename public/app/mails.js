/* Cortex page — l'écran Mails (docs/refonte/DESIGN.md, « Mails » ; routes : docs/refonte/API.md) : la liste à gauche, le
   mail à droite (rendu par showItem de mail-attachments.js, dans un onglet comme une note), sa réponse dessous.
   Une réponse ne part qu'au clic, cinq secondes après, et une seule fois : son id `once` est gardé avec le texte dans le
   localStorage de ce PC. Une demande restée sans réponse verrouille le texte et repart avec le même `once` ; un doute du
   serveur (`unsure`) est montré tel quel et ne repart que d'un clic, avec un nouveau `once`.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const MAIL_WAIT = { tick: 1000, archive: 5000, busy: 5000, lost: 2000 }; // les essais les raccourcissent
const MAIL_MAX = 20000; // MAX_BODY de lib/actions.js : au-delà le serveur refuse
const ml = {
  items: [], boxes: [], box: '', folder: '', next: null, // folder : un dossier de cette boîte (lib/mail-rules.js), sinon la boîte de réception
  loaded: false, loading: false, error: null, stale: false, seq: 0, timer: null,
  out: new Map(), // mails qui quittent la liste : id → { op, asking } ; revenus si la boîte refuse
  arch: { ids: [], timer: null, opened: null }, // archivés depuis moins de cinq secondes
  undone: [], // archivés ou jetés, mais la boîte a refusé quand plus aucune page n'était là pour le dire : { id, op, why, subject }
  shown: null, drafts: null, live: new Map(),
};
const mailWait = (ms) => new Promise((r) => setTimeout(r, ms));
const mailMsg = (e) => CortexErrors.explain(e, { where: 'page' }).message.replace(/[.\s]+$/, '');
const mailOnce = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
// « Claire Durand <claire@ecole.fr> » → « Claire Durand »
function mailName(from) {
  const s = String(from || '');
  const at = s.lastIndexOf('<');
  return (at > 0 ? s.slice(0, at) : s).trim().replace(/^"(.*)"$/, '$1') || s;
}
const mailRow = (id) => ml.items.find((x) => x.id === id);
const mailOpen = () => (screenState.name === 'mails' && $('#layout').dataset.main === 'note' && state.current?.data?.kind === 'mail' ? state.current.data : null);
// la boîte d'un mail : par la liste, sinon (ouvert par une recherche) par le nom du compte
function mailBox(id) {
  const row = mailRow(id);
  const label = state.current?.id === id ? state.current.data.mail?.account : null;
  return ml.boxes.find((b) => (row ? b.id === row.box : b.label === label)) || null;
}

// ---------- la liste ----------
// `quiet` : relue sans que l'utilisateur l'ait demandé, une erreur affichée le reste jusqu'au résultat (son bouton ne part pas sous la souris)
async function loadMails({ more = false, quiet = false } = {}) {
  if (more && (ml.loading || !ml.next)) return;
  const seq = ++ml.seq;
  const keep = more ? ml.items : [];
  const want = more ? 1 : ml.items.length; // relue : autant de lignes qu'à l'écran
  ml.loading = true; ml.stale = false;
  if (!quiet) ml.error = null;
  if (!ml.items.length) drawMails();
  try {
    let list = [];
    let next = more ? ml.next : null;
    let boxes;
    let undone;
    do {
      const q = new URLSearchParams({ limit: String(more ? 50 : Math.min(100, Math.max(50, want - list.length))) });
      if (ml.box) q.set('box', ml.box);
      if (ml.folder) q.set('folder', ml.folder);
      if (next) q.set('before', next);
      const r = await api('/api/mails?' + q);
      if (seq !== ml.seq) return;
      list = list.concat(r.items || []);
      next = r.next || null;
      boxes = r.boxes || [];
      undone = r.undone || [];
    } while (next && list.length < want);
    const seen = new Set(keep.map((x) => x.id));
    Object.assign(ml, { items: keep.concat(list.filter((x) => !seen.has(x.id))), next, boxes, undone, loaded: true, error: null });
    if (ml.folder && !boxes.find((b) => b.id === ml.box)?.folders?.some((f) => f.name === ml.folder)) { ml.folder = ''; ml.items = []; ml.loading = false; return loadMails(); } // vidé : ses mails sont revenus
  } catch (e) {
    if (seq !== ml.seq) return;
    if (e.status === 404 && ml.box) { ml.box = ml.folder = ''; ml.items = []; ml.loading = false; return loadMails(); } // boîte retirée depuis
    ml.error = mailMsg(e);
  }
  ml.loading = false;
  drawMails();
  paintActs();
}
// un compte relu, branché ou retiré : la liste suit, tout de suite si elle est à l'écran
function mailsChanged() {
  ml.stale = true;
  if (screenState.name !== 'mails') return;
  drawMailSay();
  clearTimeout(ml.timer);
  ml.timer = setTimeout(() => { if (screenState.name === 'mails') loadMails({ quiet: true }); }, 600);
}
function mailWhenShort(d, now) {
  const y = new Date(now); y.setDate(y.getDate() - 1);
  if (d.toDateString() === now.toDateString() || d.toDateString() === y.toDateString()) return d.toLocaleTimeString('fr-FR', { hour: 'numeric', minute: '2-digit' });
  return d.getFullYear() === now.getFullYear() ? d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}
function mailGroup(d, now) {
  const y = new Date(now); y.setDate(y.getDate() - 1);
  return d >= now || d.toDateString() === now.toDateString() ? 'Aujourd\'hui' : d.toDateString() === y.toDateString() ? 'Hier' : 'Plus tôt';
}
function drawMails() {
  const box = $('#mlList');
  const mine = ml.items.filter((x) => !ml.out.has(x.id));
  ruleLine.list(mine.length);
  // ce qui est regardé ne bouge pas quand la liste est relue : la première ligne visible reste à sa place
  const top = box.scrollTop;
  const first = top > 0 ? $$('.ml', box).find((r) => r.offsetTop + r.offsetHeight > top) : null;
  const anchor = first && { id: first.dataset.id, at: first.offsetTop - top };
  const focused = box.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  const now = new Date();
  let group = '';
  let html = '';
  for (const x of mine) {
    const d = new Date(x.date);
    const g = mailGroup(d, now);
    if (g !== group) { group = g; html += `<span class="c-sec">${esc(g)}</span>`; }
    html += `<button type="button" class="c-ln ml" data-id="${esc(x.id)}" tabindex="-1"><time class="w" datetime="${esc(x.date)}">${esc(mailWhenShort(d, now))}</time>`
      + `<span class="t"><span class="ml-f"><b class="c-cut">${esc(mailName(x.from))}</b>${x.att ? `<span class="ml-clip">${icon('clip')}<span class="c-sr">${x.att} pièce${x.att > 1 ? 's' : ''} jointe${x.att > 1 ? 's' : ''}</span></span>` : ''}</span>`
      + `<span class="c-cut ml-s">${esc(x.subject)}</span><small class="c-cut">${hasDraft(x.id) ? '<i class="ml-d">Réponse commencée</i> ' : ''}${esc(x.snippet)}</small></span></button>`;
  }
  if (mine.length) html += ml.next ? '<button type="button" class="c-b text ml-more" data-ml="more">Mails plus anciens</button>' : '';
  else if (ml.loading) html = `<span class="c-sr">Lecture de tes mails…</span>${'<span class="ml-sk" aria-hidden="true"><i class="c-sk"></i><i class="c-sk"></i><i class="c-sk"></i></span>'.repeat(7)}`;
  else if (ml.loaded && !ml.boxes.length) html = `<div class="c-void">${icon('mail')}<b>Aucune boîte branchée</b><p>Branche Gmail ou Outlook : tes mails arrivent ici, et tu réponds sans quitter Cortex.</p><button type="button" class="c-b main" data-ml="accounts">Brancher une boîte</button></div>`;
  else if (ml.loaded && ml.folder) html = `<div class="c-void">${icon('folder')}<b>Rien dans ce dossier</b><p>Les mails rangés ici arrivent à la prochaine lecture de ta boîte.</p></div>`;
  else if (ml.loaded) html = `<div class="c-void">${icon('mail')}<b>Pas de mail ici</b><p>${ml.boxes.some((b) => b.syncing) ? 'La première lecture de ta boîte est en cours.' : 'Un mail reçu arrive ici tout seul.'}</p></div>`;
  box.innerHTML = html;
  box.classList.toggle('c-page', mine.length > 0);
  if (anchor) { const r = $$('.ml', box).find((x) => x.dataset.id === anchor.id); box.scrollTop = r ? r.offsetTop - anchor.at : top; }
  markMail(focused);
  const b = ml.boxes.find((x) => x.id === ml.box);
  $('#mlBox').hidden = ml.boxes.length < 2 && !ml.boxes[0]?.folders?.length;
  $('#mlBox span').textContent = ml.folder || (b ? b.user || b.label : ml.boxes.length > 1 ? 'Toutes les boîtes' : 'Boîte de réception');
  drawMailSay();
  if (screenState.name === 'mails') drawVoid(); // « … s'ouvre ici », dès qu'il y a une boîte
}
// la ligne du mail ouvert, et l'arrêt de tabulation : une seule ligne dans l'ordre du clavier
function markMail(focused = null) {
  const rows = $$('#mlList .ml');
  const open = mailOpen()?.id;
  let stop = null;
  for (const r of rows) {
    const on = r.dataset.id === open;
    r.classList.toggle('sel', on);
    if (on) r.setAttribute('aria-current', 'true'); else r.removeAttribute('aria-current');
    r.tabIndex = -1;
    if (r.dataset.id === focused || (on && !stop)) stop = r;
  }
  stop = stop || rows[0];
  if (stop) stop.tabIndex = 0;
  if (focused && stop) stop.focus({ preventScroll: stop.dataset.id === focused });
}
// une boîte à réparer, ou la liste qui ne se lit pas
function drawMailSay() {
  const bad = CortexErrors.troubles(accState.list).filter((t) => ml.boxes.some((b) => b.id === t.id));
  const row = (text, act, label, id = '', more = '') => `<div class="c-say bad">${icon('warn')}<div class="c-grow">${text}</div><button type="button" class="c-b" data-ml="${act}" data-id="${esc(id)}">${label}</button>${more}</div>`;
  const html = (ml.error ? row(`<b>Liste pas à jour.</b> ${esc(ml.error)}.`, 'retry', 'Réessayer') : '')
    + ml.undone.filter((u) => !ml.out.has(u.id)).map((u) => row(`<b>${u.op === 'archive' ? 'Pas archivé' : 'Pas mis à la corbeille'} : « ${esc(u.subject)} ».</b> ${esc(u.why)}`, 'tidy', 'Réessayer', u.id, `<button type="button" class="c-b text" data-ml="seen" data-id="${esc(u.id)}">Fermer</button>`)).join('')
    + bad.map((t) => [t, cortexNeeds.about('account:' + t.id)]).filter(([, n], i, all) => !n || all.findIndex(([, x]) => x === n) === i) // les mots de l'accueil, une cause une fois
      .map(([t, n]) => row(n ? `<b>${esc(n.say)}.</b> ${esc(n.why)}` : `<b>${esc(t.label)}</b> ${esc(t.text)}`, t.action, n?.button || { reconnect: 'Reconnecter', renew: 'Changer le mot de passe', sync: 'Réessayer' }[t.action], t.id)).join('');
  if (html !== ml.said) $('#mlSay').innerHTML = ml.said = html; // inchangé : rien n'est redessiné, un clic en cours et le focus restent
}
$('#viewMails').addEventListener('click', async (e) => {
  const row = e.target.closest('.ml');
  if (row) return e.ctrlKey || e.metaKey ? openSide(row.dataset.id) : openNote(row.dataset.id);
  const b = e.target.closest('[data-ml]');
  if (!b) return;
  const { ml: act, id } = b.dataset;
  if (act === 'more') loadMails({ more: true });
  else if (act === 'retry') loadMails();
  else if (act === 'accounts') openAccounts();
  else if (act === 'reconnect') reconnectAccount(id);
  else if (act === 'renew') renewAccount(id);
  else if (act === 'tidy') { const { op } = undoneSeen(id); await hideMail(id, op); await tidyMail(id, op); } else if (act === 'seen') { undoneSeen(id); drawMailSay(); $('#mailsTitle').focus(); }
  else if (act === 'sync') cortexNeeds.repair('sync', cortexNeeds.about('account:' + id)?.id || 'account:' + id, b); else if (act === 'find') openSwitcher({ kind: 'mails' });
});
$('#mlList').addEventListener('dblclick', (e) => { const row = e.target.closest('.ml'); if (row) keepTab(row.dataset.id, { later: true }); });
$('#mlList').addEventListener('scroll', (e) => { const l = e.target; if (ml.next && l.scrollTop + l.clientHeight > l.scrollHeight - 400) loadMails({ more: true }); });
$('#mlList').addEventListener('keydown', (e) => {
  const row = e.target.closest('.ml');
  if (!row || e.ctrlKey || e.metaKey || e.altKey || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const rows = $$('#mlList .ml');
  const i = rows.indexOf(row);
  const to = rows[{ ArrowDown: Math.min(i + 1, rows.length - 1), ArrowUp: Math.max(i - 1, 0), Home: 0, End: rows.length - 1 }[e.key]];
  row.tabIndex = -1; to.tabIndex = 0; to.focus();
  if (to === rows.at(-1)) loadMails({ more: true });
});
// une boîte, puis ses dossiers : ceux d'une règle, et les siens d'avant
function mailPlaces() {
  const all = { box: '', folder: '', label: ml.boxes.length > 1 ? 'Toutes les boîtes' : 'Boîte de réception' };
  return [all, ...ml.boxes.flatMap((b) => [
    ...(ml.boxes.length > 1 ? [{ box: b.id, folder: '', label: b.user || b.label, sub: b.user && b.label !== b.user ? b.label : '' }] : []),
    ...(b.folders || []).map((f) => ({ box: b.id, folder: f.name, label: f.name, sub: [ml.boxes.length > 1 && b.label, f.unseen && `${f.unseen} non lu${f.unseen > 1 ? 's' : ''}`].filter(Boolean).join(', ') })),
  ])];
}
menuButton('#mlBox', () => openFrameMenu($('#mlBox'), 'Boîtes et dossiers', mailPlaces().map((p) => ({
  icon: p.box === ml.box && p.folder === ml.folder ? 'check' : p.folder ? 'folder' : 'mail', label: p.label, sub: p.sub || '',
  run: () => { ml.box = p.box; ml.folder = p.folder; ml.items = []; ml.next = null; $('#mlList').scrollTop = 0; loadMails(); $('#mlBox').focus(); },
}))));

registerScreen('mails', {
  title: () => '#mailsTitle',
  open({ id } = {}) {
    const from = screenState.name;
    markScreen('mails');
    sideView('mails');
    if (from !== 'mails') ruleLine.open();
    if (!ml.loaded || ml.stale) loadMails(); else drawMails();
    if (id) return openNote(id);
    if (from === 'mails') return true;
    return reopen(lastOpen(true), 'mails');
  },
});

// ---------- le mail ouvert : ses gestes, ce que Cortex y a trouvé, sa réponse ----------
// appelé par showItem (mail-attachments.js), chaque fois qu'un mail est dessiné
function mailShown(note) {
  if (ml.shown && ml.shown !== note.id && ml.live.has(ml.shown)) Object.assign(ml.live.get(ml.shown), { done: null, only: false });
  ml.shown = note.id;
  const body = $('#docBody');
  body.tabIndex = 0;
  body.insertAdjacentHTML('beforeend', '<div id="mailFound"></div><section id="mailReply" aria-label="Ta réponse"></section>');
  if (!ml.loaded && !ml.loading) loadMails();
  markMail();
  paintActs();
  mailFound();
  drawReply(note.id);
}
function paintActs() {
  const note = mailOpen();
  if (!note) return;
  const b = mailBox(note.id);
  $('#mailActs [data-ma="archive"]').hidden = Boolean((b && !b.tidy) || ml.folder); // dans un dossier : déjà hors de la boîte de réception
  $('#mailActs [data-ma="reply"]').classList.toggle('main', !$('#mrText')); // un seul bouton plein : Envoyer quand la réponse est ouverte
}
function mailFound() {
  const box = $('#mailFound');
  const note = mailOpen();
  if (!box || !note) return;
  const choose = !mailCards.chosen && mailCards.writable.length > 1; // quel agenda : se choisit sur la carte
  box.innerHTML = mailCards.pending.filter((c) => c.mailId === note.id).map((c) => `<div class="c-say">${icon(c.type === 'task' ? 'check' : 'calendar')}<div class="c-grow"><b>${esc(c.title || c.text)}</b> ${esc(mailWhen(c))}</div>`
    + `${c.type === 'event' && choose ? '' : `<button type="button" class="c-b" data-found="accept" data-id="${esc(c.id)}">${c.type === 'task' ? 'Ajouter à tes tâches' : 'Ajouter à ton agenda'}</button>`}<button type="button" class="c-b text" data-found="see" data-id="${esc(c.id)}">Voir</button></div>`).join('');
}
// ajouté tel quel ; pour le corriger d'abord, « Voir » mène à sa carte
async function addFound(b) {
  b.disabled = true;
  try {
    const { done } = await api('/api/mail-actions/accept', { method: 'POST', body: { id: b.dataset.id, changes: {} } });
    toast(done.label, 6000, done.undo ? { label: 'Annuler', run: () => api('/api/mail-actions/undo', { method: 'POST', body: { id: done.id } }).then(() => toast('Annulé', 2500), toastError) } : null);
    loadMailCards();
  } catch (e) { b.disabled = false; toastError(e); }
}
const mailMenu = () => {
  const { id } = mailOpen();
  const b = mailBox(id);
  // l'Outlook d'un PC répond par sa propre commande « Répondre » : ni autre destinataire, ni autre objet (lib/win/outlook-relay.ps1)
  const free = b?.type !== 'outlookpc' && b?.reply !== false;
  const tidy = !b || b.tidy;
  openFrameMenu($('#mailActs [data-ma="more"]'), 'Ce mail', [
    free && { icon: 'replyall', label: 'Répondre à tous', run: () => openReply(id, 'all') },
    b?.reply !== false && { icon: 'send', label: 'Transférer', run: () => openReply(id, 'fwd') },
    tidy && { icon: 'check', label: 'Marquer lu', sub: 'Dans ta boîte', run: () => readMail(id) },
    { icon: 'side', label: 'Ouvrir à côté', run: () => openSide(id) },
    { icon: 'note', label: 'Voir le texte d\'origine', run: () => { const d = $('#docBody .mv-raw'); if (!d) return; if (!d.open) d.querySelector('summary').click(); d.scrollIntoView({ block: 'start' }); d.querySelector('summary').focus(); } },
    ['gmail', 'outlook'].includes(b?.type) && { icon: 'folder', label: 'Ranger les mails de cet expéditeur', sub: 'Dans un dossier, les prochains aussi', run: () => askMailRule(id) },
    tidy && { icon: 'trash', label: 'Mettre à la corbeille', sub: 'Celle de ta boîte', run: () => trashMail(id) },
  ].filter(Boolean));
};
menuButton('#mailActs [data-ma="more"]', mailMenu);
// « Ranger les mails de cet expéditeur » : la carte de « À valider », dans une petite fenêtre (public/mail-rules-view.js)
const ruleHost = { ...autoSortHost, toast: (t) => toast(t, 6000), say: (e) => CortexErrors.explain(e, { where: 'page' }).message,
  close() { $('#mailRuleModal').classList.add('hidden'); $('#mailActs [data-ma="more"]').focus({ preventScroll: true }); } };
function askMailRule(id) {
  $('#mailRuleModal').classList.remove('hidden');
  window.CortexMailRules.ask($('#mailRuleBody'), ruleHost, id);
  $('#mailRuleModal [data-close]').focus();
}
// la même carte, proposée en une ligne en haut de la boîte de réception ; répondue, le clavier revient dans la liste
const mailStop = () => $('#mlList .ml[tabindex="0"]') || $('#mailsTitle');
$('#mailRuleModal').back = mailStop;
const ruleLine = window.CortexMailRules.line($('#mlRule'), { ...ruleHost, body: $('#mailRuleBody'), list: $('#mlList'), scroll: $('#mlList'),
  here: (c) => !ml.folder && (!ml.box || ml.box === c.box), focus: () => mailStop().focus({ preventScroll: true }),
  open() { $('#mailRuleModal').classList.remove('hidden'); $('#mailRuleModal [data-close]').focus(); }, close() { $('#mailRuleModal').classList.add('hidden'); } });
onPrefsOpen('#prefsMailRules', (section) => { section.hidden = false; return window.CortexMailRules.mount(section, ruleHost); });
const MAIL_DO = {
  reply: (id) => openReply(id),
  archive: (id) => (ml.folder ? null : archiveMail(id)),
  // l'objet vient d'un tiers : rien qui serait une image, un lien ou une étiquette dans la note des tâches
  async task(id) {
    const m = mailRow(id) || state.current?.data.mail;
    const text = `${m.subject} (mail de ${mailName(m.from)})`.replace(/[[\]<>#`|]/g, ' ').replace(/\s+/g, ' ').trim();
    return goScreen('add', { kind: 'task', text });
  },
  async ask(id) {
    if (state.current?.id !== id) await openNote(id);
    aiState.useNote = true;
    await goScreen('assistant');
    renderAiCtx();
    $('#aiInput').placeholder = 'Ex : résume ce mail, qu\'est-ce que je dois faire, et pour quand…';
    $('#aiInput').focus();
  },
  back: () => { sideView('mails'); return showVoid('mails').then(() => $('#mailsTitle').focus()); },
};
$('#mailActs').addEventListener('click', (e) => { const b = e.target.closest('[data-ma]'); const note = mailOpen(); if (b && note) MAIL_DO[b.dataset.ma]?.(note.id); });
// R, E, T, A : seulement depuis la liste ou le mail, jamais depuis un champ
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || screenState.name !== 'mails') return;
  const run = { r: 'reply', e: 'archive', t: 'task', a: 'ask' }[e.key.toLowerCase()];
  if (!run || e.target.closest('input, textarea, select, [contenteditable]')) return;
  const id = e.target.closest('#mlList .ml')?.dataset.id || (e.target.closest('#docBody, #mailActs') ? mailOpen()?.id : null);
  if (!id) return;
  e.preventDefault();
  MAIL_DO[run](id);
});

// ---------- ranger : archiver (cinq secondes pour annuler), corbeille, lu ----------
// une boîte en cours de synchronisation : le serveur archive ou jette dès qu'elle est libre (lib/tidy-later.js) ; sinon deux
// nouveaux essais, puis l'erreur. La demande arrive même si la page se ferme juste après
async function askTidy(id, op) {
  for (let busy = 0; ; busy++) {
    try { return await api('/api/mail/tidy', { method: 'POST', body: { id, op }, keepalive: true }); } catch (e) {
      if (!e.data?.busy || busy >= 2) throw e;
      await mailWait(MAIL_WAIT.busy);
    }
  }
}
function canTidy(id) {
  const b = mailBox(id);
  if (!b || b.tidy) return true;
  toast(b.type === 'outlook' ? `Cortex ne sait pas ranger ${b.label} : reconnecte ce compte pour l'autoriser.` : 'Cortex ne sait pas ranger cette boîte : range ce mail depuis Outlook.', 5000);
  return false;
}
// dit à l'écran : le serveur ne le redira pas à la prochaine ouverture
function undoneSeen(id) {
  const u = ml.undone.find((x) => x.id === id);
  ml.undone = ml.undone.filter((x) => x !== u);
  api('/api/mail/tidy/seen', { method: 'POST', body: { id }, keepalive: true }).catch(() => {});
  return u;
}
async function readMail(id) {
  try { await askTidy(id, 'read'); toast('Marqué lu dans ta boîte'); } catch (e) { toast(`Pas marqué lu : ${mailMsg(e)}.`, 5000); }
}
// la ligne part ; le mail d'après prend la place de celui qui était ouvert
async function hideMail(id, op) {
  const rows = ml.items.filter((x) => !ml.out.has(x.id) || x.id === id);
  const i = rows.findIndex((x) => x.id === id);
  const next = i < 0 ? null : (rows[i + 1] || rows[i - 1])?.id;
  const inList = document.activeElement?.dataset?.id === id;
  const open = state.current?.id === id;
  ml.out.set(id, { op, asking: false });
  drawMails();
  if (inList) markMail(next);
  if (!open) return;
  if (next) await openNote(next, { push: false });
  if (state.current?.id === id || Tabs.has(tabs, id)) await dropTab(id);
}
function showMail(ids) { for (const id of ids) ml.out.delete(id); drawMails(); }
async function archiveMail(id) {
  if (ml.out.has(id) || !canTidy(id)) return;
  clearTimeout(ml.arch.timer);
  ml.arch.ids.push(id);
  ml.arch.opened = state.current?.id === id ? id : null;
  ml.arch.timer = setTimeout(sendArchived, MAIL_WAIT.archive);
  drawUndo();
  await hideMail(id, 'archive');
}
function drawUndo() {
  const n = ml.arch.ids.length;
  $('#mailUndo').hidden = !n;
  $('#mailUndoText').textContent = n ? (n > 1 ? `${n} mails archivés` : 'Mail archivé') : '';
}
function takeArchived() {
  const { ids } = ml.arch;
  clearTimeout(ml.arch.timer);
  ml.arch.ids = [];
  if ($('#mailUndo').contains(document.activeElement)) $('#mailsTitle').focus(); // le bouton disparaît sous le focus
  drawUndo();
  return ids;
}
$('#mailUndo button').addEventListener('click', () => {
  const back = ml.arch.opened;
  showMail(takeArchived());
  if (back) openNote(back);
});
function sendArchived() { for (const id of takeArchived()) tidyMail(id, 'archive'); }
async function tidyMail(id, op) {
  const o = ml.out.get(id);
  if (o) o.asking = true;
  try { await askTidy(id, op); } catch (e) {
    if (!e.data?.gone) {
      undoneSeen(id);
      showMail([id]);
      toast(`${op === 'archive' ? 'Pas archivé' : 'Pas mis à la corbeille'} : ${mailMsg(e)}. Le mail est revenu dans la liste.`, 7000);
      return;
    }
  }
  ml.items = ml.items.filter((x) => x.id !== id);
  ml.out.delete(id);
  if (ml.loading) loadMails(); // une liste demandée avant l'archivage le montrerait encore
}
async function trashMail(id) {
  const m = mailRow(id) || state.current.data.mail;
  if (!canTidy(id) || mailLive(id).phase) return;
  if (!confirm(`Mettre « ${m.subject} » à la corbeille de ta boîte ?${hasDraft(id) ? '\nTa réponse commencée sera effacée.' : ''}`)) return;
  await hideMail(id, 'trash');
  await tidyMail(id, 'trash');
  if (!mailRow(id)) dropDraft(id);
}
// la page se ferme avant les cinq secondes : ce qui attendait est demandé tout de suite
addEventListener('pagehide', () => {
  clearTimeout(ml.arch.timer);
  for (const [id, o] of ml.out) if (!o.asking) fetch('/api/mail/tidy', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ id, op: o.op }) }).catch(() => {});
});

// ---------- les réponses commencées, gardées sur ce PC : une entrée par mail ----------
// { once, kind: reply | all | fwd, body, to, cc, subject (null : ce que propose Cortex), files, knownFor, more,
//   parts (transfert : les pièces du mail, cochées ou non, public/mail-forward.js),
//   tried: 'send' | 'draft' (demandé, sans réponse sûre), unsure: ce que le serveur a dit }
const draftKey = (id) => `cortex.mailDrafts|${state.vaultPath || ''}|${id}`;
function mailDrafts() {
  if (ml.drafts && ml.vault === state.vaultPath) return ml.drafts;
  ml.drafts = new Map(); ml.vault = state.vaultPath; // relu si le dossier de notes n'était pas encore connu
  try {
    const start = draftKey('');
    for (const k of Object.keys(localStorage)) if (k.startsWith(start)) { const d = JSON.parse(localStorage.getItem(k)); if (d?.once) ml.drafts.set(k.slice(start.length), d); }
  } catch { /* navigation privée : gardées tant que la page est ouverte */ }
  return ml.drafts;
}
const draftFull = (d) => Boolean(d && (d.body.trim() || d.files.length || d.tried || d.unsure));
const hasDraft = (id) => draftFull(mailDrafts().get(id));
function keepDraft(id) {
  const d = mailDrafts().get(id);
  try { if (draftFull(d)) localStorage.setItem(draftKey(id), JSON.stringify(d)); else localStorage.removeItem(draftKey(id)); } catch { /* idem */ }
}
function dropDraft(id) { mailLive(id).ctrl?.abort(); mailDrafts().delete(id); keepDraft(id); ml.live.delete(id); }
addEventListener('storage', (e) => { // la même réponse, dans une autre fenêtre : envoyée, abandonnée ou modifiée là-bas
  const start = draftKey('');
  if (!ml.drafts || !e.key?.startsWith(start)) return;
  const id = e.key.slice(start.length);
  if (mailLive(id).phase || (mailOpen()?.id === id && $('#mailReply')?.contains(document.activeElement) && document.hasFocus())) return;
  try { if (e.newValue) ml.drafts.set(id, JSON.parse(e.newValue)); else ml.drafts.delete(id); } catch { return; }
  if (mailOpen()?.id === id) drawReply(id);
});
// ce qui ne se garde pas : l'étape de l'envoi, la dernière vérification, l'erreur dite
function mailLive(id) {
  if (!ml.live.has(id)) ml.live.set(id, { phase: null, n: 0, timer: null, at: 0, told: false, check: null, last: null, checking: false, checkError: null, seq: 0, checkTimer: null, error: null, setup: false, ctrl: null, back: null, ask: '', done: null, only: false, note: '', piece: null });
  return ml.live.get(id);
}

// ---------- la réponse ----------
async function openReply(id, kind = null) {
  if (state.current?.id !== id) { await openNote(id); if (state.current?.id !== id) return; }
  if (mailBox(id)?.reply === false) { // une boîte qui ne sait pas écrire : la raison, que le serveur connaît
    const why = await api('/api/mail/reply', { method: 'POST', body: { id, check: true } }).then(() => 'Cortex ne peut pas répondre depuis cette boîte', mailMsg);
    return toast(why + '.', 6000, { label: 'Mails et agendas', run: () => openAccounts() });
  }
  const L = mailLive(id);
  L.done = null;
  L.only = kind === 'fwd' && mailBox(id)?.type === 'outlookpc'; // dit pourquoi, au lieu d'échouer
  if (L.only) {
    drawReply(id);
    mailSaid(CortexForward.PC_ONLY);
    $('#mrOnly').focus({ preventScroll: true });
    return $('#mrOnly').scrollIntoView({ block: 'nearest' });
  }
  let d = mailDrafts().get(id);
  if (!d) { d = { once: mailOnce(), kind: 'reply', body: '', to: null, cc: null, subject: null, files: [], knownFor: '', more: false, tried: null, unsure: null }; mailDrafts().set(id, d); }
  if (kind && !L.phase && !d.tried) { // le texte déjà écrit reste, les adresses sont celles du nouveau geste
    const subject = state.current.data.mail.subject;
    Object.assign(d, { kind, to: kind === 'fwd' ? '' : null, cc: null, subject: kind === 'fwd' ? (/^\s*(?:tr|fwd?)\s*:/i.test(subject) ? subject : 'Tr: ' + subject) : null, knownFor: '', more: true });
    L.check = L.last = L.error = L.piece = null;
    keepDraft(id);
  }
  drawReply(id);
  $(kind === 'fwd' && !d.to ? '#mrTo' : '#mrText').focus();
  $('#mailReply').scrollIntoView({ block: 'nearest' });
}
function drawReply(id) {
  const box = $('#mailReply');
  if (!box || state.current?.id !== id) return;
  const d = mailDrafts().get(id);
  const L = mailLive(id);
  box.dataset.id = id;
  const only = L.only ? `<div class="c-say" id="mrOnly" tabindex="-1">${icon('warn')}<div class="c-grow">${esc(CortexForward.PC_ONLY)}</div></div>` : '';
  if (!d) {
    box.className = '';
    box.innerHTML = only + (L.done ? `<div class="c-say ok">${icon('check')}<div class="c-grow" id="mrSay">${esc(L.done)}</div></div>` : '');
    paintActs();
    return;
  }
  if (d.kind === 'fwd' && !d.tried) d.parts = CortexForward.parts(state.current.data.mail.att, d.parts);
  const pc = mailBox(id)?.type === 'outlookpc';
  const field = (f, label, hint = '') => `<label class="c-fld">${label}<input class="c-in" id="mr${f}" data-f="${f.toLowerCase()}" autocomplete="off" spellcheck="false"${hint ? ` placeholder="${hint}"` : ''}></label>`;
  box.className = 'mr';
  box.innerHTML = `${only}<div class="mr-hd"><span class="c-grow c-cut" id="mrTo2"></span><button type="button" class="c-b text" id="mrMore" aria-expanded="false" aria-controls="mrFields">${pc ? 'Copie' : 'Copie, objet'}</button></div>
    <div class="mr-fields" id="mrFields">${pc ? '' : field('To', 'À')}${field('Cc', 'Copie', 'Une adresse, ou plusieurs séparées par une virgule')}${pc ? '' : field('Subject', 'Objet')}</div>
    <textarea id="mrText" rows="6" aria-label="Ta réponse" placeholder="Écris ta réponse"></textarea>
    <div class="mr-parts" id="mrParts" hidden></div>
    <div class="mr-files" id="mrFiles"></div>
    <div class="mr-pick" id="mrPick" hidden><input class="c-in" id="mrPickIn" placeholder="Un fichier ou une note de Cortex" aria-label="Chercher un fichier à joindre" autocomplete="off"><div id="mrPickList"></div></div>
    <div class="mr-help">${icon('star')}<input class="c-in" id="mrAsk" maxlength="2000" autocomplete="off" aria-label="Dis à l'assistant quoi écrire ou changer" placeholder="Dis à l'assistant quoi écrire ou changer"><button type="button" class="c-b" id="mrWrite">Rédiger</button></div>
    <button type="button" class="c-b text" id="mrBack" hidden>Reprendre mon texte</button>
    <label class="mr-new" hidden><input type="checkbox" class="c-ck" id="mrKnown"><span></span></label>
    <div class="c-say bad" id="mrBad" hidden>${icon('warn')}<div class="c-grow" id="mrSay"></div><button type="button" class="c-b" id="mrSetup" hidden>Connecter l'assistant</button></div>
    <div class="mr-ft"><button type="button" class="c-b main" id="mrSend">Envoyer</button><span class="c-b main mr-wait" id="mrWaiting" hidden><i class="c-spin"></i><span></span></span><button type="button" class="c-b" id="mrCancel" hidden>Annuler</button>
      <button type="button" class="c-b text" id="mrDraft">Brouillon</button>${pc ? '' : `<button type="button" class="c-ib" id="mrAttach" aria-label="Joindre un fichier" title="Joindre un fichier" aria-expanded="false">${icon('clip')}</button>`}<span class="c-grow"></span><button type="button" class="c-b danger" id="mrDrop">Abandonner</button></div>`;
  $('#mrText').value = d.body;
  $('#mrAsk').value = L.ask;
  paintReply(id);
  paintActs();
  if (!L.check && !L.checking && !d.tried) checkReply(id);
}
const replyAsk = (id, d) => ({ id, body: d.body, all: d.kind === 'all', to: d.to ?? undefined, cc: d.cc ?? undefined, subject: d.subject ?? undefined, files: d.files.map((f) => f.id), ...(d.kind === 'fwd' ? { forward: true, mailFiles: CortexForward.picked(d.parts) } : {}) });
const replyNew = (L) => L.check?.unknown || [];
const replyKnown = (d, L) => !replyNew(L).length || d.knownFor === replyNew(L).join(', ');
const replyReady = (d, L) => Boolean(d.body.trim() && d.body.length <= MAIL_MAX && L.check && !L.checking && !L.phase && !L.ctrl && d.to?.trim() !== '');
// l'état sur ce qui est dessiné : le champ où l'on tape n'est jamais récrit
function paintReply(id) {
  if (state.current?.id !== id || $('#mailReply')?.dataset.id !== id || !$('#mrText')) return; // on regarde ailleurs : rien à redessiner
  const d = mailDrafts().get(id);
  const L = mailLive(id);
  const locked = Boolean(L.phase || d.tried);
  const c = L.check;
  const was = c || L.last; // pendant une vérification, ce que disait la précédente
  const set = (sel, typed, v) => { const el = $(sel); if (el && (typed == null || document.activeElement !== el) && el.value !== (typed ?? v ?? '')) el.value = typed ?? v ?? ''; };
  $('#mrTo2').textContent = `${d.kind === 'fwd' ? 'Transférer à' : 'À'} ${d.to ?? was?.to ?? '…'}`;
  $('#mrMore').setAttribute('aria-expanded', String(d.more));
  $('#mrFields').hidden = !d.more;
  set('#mrTo', d.to, was?.to); set('#mrCc', d.cc, was?.cc); set('#mrSubject', d.subject, was?.subject);
  for (const el of $$('#mrFields input, #mrText')) el.readOnly = locked || Boolean(L.ctrl);
  $('#mrText').toggleAttribute('aria-busy', Boolean(L.ctrl));
  $('#mrFiles').innerHTML = d.files.map((f, n) => { const size = c?.files?.find((x) => x.id === f.id)?.size; return `<span class="c-fact fixed">${icon('clip')}<span>${esc(f.name)}${size ? ` <small>${fmtSize(size)}</small>` : ''}</span>${locked ? '' : `<button type="button" class="mr-x" data-off="${n}" aria-label="Retirer ${esc(f.name)}">${icon('x')}</button>`}</span>`; }).join('');
  CortexForward.draw($('#mrParts'), d.kind === 'fwd' ? d.parts : [], { locked, note: d.kind === 'fwd' ? L.note : '', bad: L.piece });
  const fresh = replyNew(L);
  $('#mailReply .mr-new').hidden = !fresh.length || locked;
  $('#mailReply .mr-new span').innerHTML = `${fresh.length > 1 ? 'Première fois que tu leur écris. Vérifie les adresses' : 'Première fois que tu lui écris. Vérifie l\'adresse'}, puis coche : <b>${esc(fresh.join(', '))}</b>`;
  $('#mrKnown').checked = replyKnown(d, L);
  $('#mrWrite').textContent = L.ctrl ? 'Arrêter' : 'Rédiger';
  $('#mailReply .mr-help').hidden = locked;
  $('#mrBack').hidden = L.back == null || locked || Boolean(L.ctrl);
  const lost = d.tried && !L.phase;
  const bad = lost ? 'Cortex n\'a pas répondu : ta réponse est peut-être partie. Réessaie : elle ne partira pas deux fois.'
    : d.unsure || L.error || L.checkError || (d.body.length > MAIL_MAX ? `Texte trop long : ${d.body.length.toLocaleString('fr-FR')} caractères, 20 000 au plus.` : '');
  $('#mrBad').hidden = !bad || Boolean(L.phase);
  $('#mrSay').textContent = bad;
  $('#mrSetup').hidden = !L.setup;
  const send = $('#mrSend');
  const waiting = Boolean(L.phase);
  const had = document.activeElement;
  send.textContent = lost ? 'Réessayer' : d.unsure ? 'Renvoyer quand même' : L.error?.startsWith('Pas envoyé') ? 'Réessayer' : 'Envoyer';
  send.disabled = !lost && !(replyReady(d, L) && replyKnown(d, L));
  send.hidden = waiting;
  $('#mrWaiting').hidden = !waiting;
  $('#mrWaiting span').textContent = L.phase === 'count' ? `Part dans ${L.n} s` : L.phase === 'busy' ? 'Boîte occupée, nouvel essai…' : d.tried === 'draft' ? 'Brouillon en cours…' : 'Envoi…';
  $('#mrCancel').hidden = L.phase !== 'count';
  $('#mrDraft').hidden = waiting || Boolean(d.tried) || Boolean(d.unsure);
  $('#mrDraft').disabled = !replyReady(d, L);
  if ($('#mrAttach')) $('#mrAttach').hidden = locked;
  $('#mrDrop').hidden = waiting;
  if (locked) $('#mrPick').hidden = true;
  if (had === send && waiting) (L.phase === 'count' ? $('#mrCancel') : $('#mrText')).focus(); // le bouton disparaît sous le focus
  else if (had === $('#mrCancel') && L.phase !== 'count') (waiting || send.disabled ? $('#mrText') : send).focus();
}
function mailSaid(text) { $('#mailSaid').textContent = text; } // pour un lecteur d'écran

// à qui, sous quel objet, avec quoi, et quelles adresses sont nouvelles : demandé au serveur, rien ne part
function checkReply(id, wait = 0) {
  const L = mailLive(id);
  clearTimeout(L.checkTimer);
  const seq = ++L.seq;
  L.checking = true; L.checkError = null;
  L.checkTimer = setTimeout(async () => {
    const d = mailDrafts().get(id);
    if (!d || seq !== L.seq) return;
    if (d.to?.trim() === '') { L.checking = false; L.check = null; return paintReply(id); } // à qui : pas encore dit
    try {
      const r = await api('/api/mail/reply', { method: 'POST', body: { ...replyAsk(id, d), body: '', check: true } });
      if (seq !== L.seq) return;
      if (replyParts(d, L, r)) return checkReply(id); // d'autres pièces que celles affichées : montrées, puis revérifiées
      L.check = L.last = r;
    } catch (e) {
      if (seq !== L.seq) return;
      if (replyParts(d, L, e.data)) return checkReply(id);
      L.check = null;
      L.piece = e.data?.piece ?? null;
      L.checkError = `Pas prêt à partir : ${mailMsg(e)}.`;
      if (!e.status) checkReplySoon(id); // Cortex redémarre : redemandé
    }
    L.checking = false;
    paintReply(id);
  }, wait);
}
// les pièces du mail, telles que le serveur les connaît ; vrai si la liste affichée n'était pas celle-là
function replyParts(d, L, r) {
  if (d.kind !== 'fwd' || !r?.mailFiles) return false;
  L.note = r.mailNote || '';
  if (CortexForward.same(d.parts, r.mailFiles)) return false;
  d.parts = CortexForward.parts(r.mailFiles, d.parts);
  return true;
}
function checkReplySoon(id) { setTimeout(() => { if (mailDrafts().has(id) && mailOpen()?.id === id && !mailLive(id).check && !mailLive(id).checking) checkReply(id); }, 4000); }

function sendReply(id, draft = false) {
  const d = mailDrafts().get(id);
  const L = mailLive(id);
  if (!d || L.phase) return;
  if (d.tried) return postReply(id); // sans réponse la première fois : la même demande, le même once
  if (!replyReady(d, L) || (!draft && !replyKnown(d, L))) return;
  if (d.unsure) { d.unsure = null; d.once = mailOnce(); }
  L.error = null; L.piece = null; L.setup = false; L.back = null;
  if (draft) return postReply(id, true);
  Object.assign(L, { phase: 'count', n: 5, told: false, at: Date.now() });
  L.timer = setInterval(() => {
    L.n--;
    if (L.n <= 0) { clearInterval(L.timer); return postReply(id); }
    paintReply(id);
    if (!L.told && mailOpen()?.id !== id) { // on regarde ailleurs : l'annuler reste possible
      L.told = true;
      toast('Ta réponse part dans quelques secondes', L.n * 1000, { label: 'Annuler', run: () => cancelReply(id) });
    }
  }, MAIL_WAIT.tick);
  paintReply(id);
  mailSaid('Part dans 5 secondes. Annuler est possible.');
}
function cancelReply(id) {
  const L = mailLive(id);
  if (L.phase !== 'count' || Date.now() - L.at < 400) return; // le second clic d'un double clic n'annule pas
  clearInterval(L.timer);
  L.phase = null;
  paintReply(id);
  mailSaid('Annulé. Ta réponse est gardée.');
}
// sans réponse lisible, rien ne dit si elle est partie
const replyLost = (e) => !e.status || (e.status >= 500 && !e.data?.error);
async function postReply(id, draft = false) {
  const d = mailDrafts().get(id);
  const L = mailLive(id);
  let doubt = Boolean(d.tried); // une demande d'avant est restée sans réponse
  if (!d.tried) d.tried = draft ? 'draft' : 'send';
  const what = d.tried;
  L.phase = 'send';
  keepDraft(id); // avant de partir : une page fermée pendant l'envoi s'en souvient
  paintReply(id);
  for (let lost = 0, busy = 0; ;) {
    try {
      const r = await api('/api/mail/reply', { method: 'POST', body: { ...replyAsk(id, d), once: d.once, known: d.knownFor !== '', draft: what === 'draft' } });
      if (!r.ok) throw Object.assign(new Error('réponse illisible'), { status: 0 });
      if (r.again && !doubt) { // partie d'une autre fenêtre, avec son texte à elle : celui d'ici n'est pas jeté
        L.phase = null; d.tried = null;
        d.unsure = 'Une réponse à ce mail est déjà partie depuis une autre fenêtre de Cortex. Ton texte est gardé ici.';
        return replyFailed(id, d.unsure);
      }
      return replyDone(id, r);
    } catch (e) {
      if (replyLost(e)) {
        doubt = true;
        if (lost++ < 2) { await mailWait(MAIL_WAIT.lost); continue; }
        L.phase = null;
        return replyFailed(id, 'Cortex n\'a pas répondu : ta réponse est peut-être partie.');
      }
      if (e.data?.busy && busy++ < 2) { L.phase = 'busy'; paintReply(id); await mailWait(MAIL_WAIT.busy); continue; }
      L.phase = null;
      if (e.data?.busy && doubt) return replyFailed(id, 'Cortex n\'a pas répondu : ta réponse est peut-être partie.');
      d.tried = null;
      L.piece = e.data?.piece ?? null;
      if (e.data?.unsure) d.unsure = e.message;
      else if (e.data?.unknown) { d.knownFor = ''; L.check = { ...L.check, unknown: e.data.unknown }; } else L.error = `${what === 'draft' ? 'Brouillon pas gardé dans ta boîte' : 'Pas envoyé'} : ${mailMsg(e)}. Ta réponse est gardée ici.`;
      return replyFailed(id, d.unsure || L.error || 'Pas envoyé : une adresse est nouvelle, vérifie-la.');
    }
  }
}
function replyFailed(id, text) {
  keepDraft(id);
  paintReply(id);
  mailSaid(text);
  if (mailOpen()?.id === id) $('#mailReply .mr-ft')?.scrollIntoView({ block: 'nearest' }); // la cause et le geste, visibles
  else toast(text, 9000, { label: 'Voir', run: () => goScreen('mails', { id }) });
}
function replyDone(id, r) {
  const text = r.draft ? `Brouillon gardé dans ${r.box ? `« ${r.box.replace(/^\[Gmail\]\//, '')} » de ta boîte` : 'ta boîte'}.` : r.queued ? 'Partira quand ton PC sera allumé, avec Outlook ouvert.' : `${mailDrafts().get(id)?.kind === 'fwd' ? 'Mail transféré' : 'Réponse envoyée'} à ${r.to}.`;
  const inside = $('#mailReply')?.contains(document.activeElement);
  dropDraft(id);
  mailSaid(text);
  if (mailOpen()?.id === id) { mailLive(id).done = text; drawReply(id); if (inside) $('#docBody').focus({ preventScroll: true }); } else toast(text, 5000);
  drawMails();
}

// « Dis à l'assistant quoi écrire » : son texte prend la place, à relire ; rien n'est envoyé
async function writeReply(id) {
  const d = mailDrafts().get(id);
  const L = mailLive(id);
  if (L.ctrl) return L.ctrl.abort();
  if (!L.ask.trim()) return $('#mrAsk').focus();
  if (L.phase || d.tried) return;
  const ctrl = new AbortController();
  Object.assign(L, { ctrl, error: null, setup: false });
  paintReply(id);
  mailSaid('L\'assistant écrit…');
  try {
    const res = await fetch('/api/mail/draft-text', { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ id, ask: L.ask, body: d.body }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || typeof data.text !== 'string') throw Object.assign(new Error(data.error || res.statusText || 'réponse illisible'), { data });
    if (ctrl.signal.aborted || mailDrafts().get(id) !== d) return;
    L.back = d.body.trim() ? d.body : null;
    d.body = data.text;
    L.ask = '';
    keepDraft(id);
    if ($('#mailReply')?.dataset.id === id && $('#mrText')) { $('#mrText').value = d.body; $('#mrAsk').value = ''; }
    mailSaid('Texte écrit. Relis-le avant d\'envoyer.');
  } catch (e) {
    if (ctrl.signal.aborted) return;
    L.error = `Pas rédigé : ${mailMsg(e)}.`;
    L.setup = e.data?.code === 'no-ai';
    mailSaid(L.error);
  } finally { if (L.ctrl === ctrl) L.ctrl = null; if (mailDrafts().get(id) === d) paintReply(id); }
}

// joindre : un fichier déjà dans Cortex (dossier de notes, dossier branché)
function pickFiles(on) {
  $('#mrPick').hidden = !on;
  $('#mrAttach').setAttribute('aria-expanded', String(on));
  if (!on) return $('#mrAttach').focus();
  $('#mrPickIn').value = '';
  listPick();
  $('#mrPickIn').focus();
}
function listPick() {
  const words = foldText($('#mrPickIn').value).out.split(/\s+/).filter(Boolean);
  const have = mailDrafts().get(ml.shown).files.map((f) => f.id);
  const hits = state.notes.filter((n) => !have.includes(n.id) && !n.id.startsWith('_') && words.every((w) => foldText(n.id).out.includes(w)))
    .sort((a, b) => (a.kind === 'md') - (b.kind === 'md') || (b.mtime || 0) - (a.mtime || 0)).slice(0, 6);
  $('#mrPickList').innerHTML = hits.map((n) => `<button type="button" class="c-b text" data-pick="${esc(n.id)}">${icon(n.kind === 'pdf' || n.kind === 'doc' ? 'clip' : 'note')}<span class="c-cut">${esc(n.id.split('/').pop())}</span></button>`).join('') || '<small class="mr-hint">Aucun fichier de ce nom dans Cortex.</small>';
}
function pickFile(id, file) {
  const d = mailDrafts().get(id);
  if (d.files.length >= 10) return toast('Pas plus de 10 pièces jointes par mail.');
  d.files.push({ id: file, name: file.split('/').pop() });
  keepDraft(id);
  pickFiles(false);
  checkReply(id);
  paintReply(id);
}

// ---------- ce qui se passe dans le mail ouvert (#docBody est redessiné : écouté d'ici) ----------
$('#docBody').addEventListener('input', (e) => {
  const id = $('#mailReply')?.dataset.id;
  const d = id && mailDrafts().get(id);
  if (!d || !e.target.closest('#mailReply')) return;
  const L = mailLive(id);
  if (e.target.dataset.part) { // une pièce du mail transféré, cochée ou non
    d.parts.find((x) => x.n === Number(e.target.dataset.part)).on = e.target.checked;
    L.error = L.piece = null;
    checkReply(id);
  } else if (e.target.id === 'mrText') { d.body = e.target.value; L.back = null; if (!d.unsure) L.error = null; } else if (e.target.id === 'mrAsk') { L.ask = e.target.value; return; } else if (e.target.id === 'mrPickIn') return listPick();
  else if (e.target.dataset.f) { d[e.target.dataset.f] = e.target.value; L.error = null; checkReply(id, 450); } else if (e.target.id === 'mrKnown') d.knownFor = e.target.checked ? replyNew(L).join(', ') : '';
  keepDraft(id);
  paintReply(id);
});
$('#docBody').addEventListener('click', (e) => {
  const found = e.target.closest('[data-found]');
  if (found) {
    if (found.dataset.found === 'see') return goScreen('pending', { key: 'f:' + found.dataset.id });
    return addFound(found);
  }
  const b = e.target.closest('#mailReply button');
  const id = $('#mailReply')?.dataset.id;
  const d = id && mailDrafts().get(id);
  if (!b || !d) return;
  if (b.dataset.pick) return pickFile(id, b.dataset.pick);
  if (b.dataset.off) { d.files.splice(Number(b.dataset.off), 1); keepDraft(id); checkReply(id); paintReply(id); return $('#mrText').focus(); }
  switch (b.id) {
    case 'mrSend': return sendReply(id);
    case 'mrCancel': return cancelReply(id);
    case 'mrDraft': return sendReply(id, true);
    case 'mrMore': d.more = !d.more; keepDraft(id); return paintReply(id);
    case 'mrAttach': return pickFiles($('#mrPick').hidden);
    case 'mrWrite': return writeReply(id);
    case 'mrBack': d.body = mailLive(id).back; mailLive(id).back = null; $('#mrText').value = d.body; keepDraft(id); paintReply(id); return $('#mrText').focus();
    case 'mrSetup': return goScreen('assistant').then(() => showAISetup(true));
    case 'mrDrop':
      dropDraft(id);
      drawReply(id);
      $('#docBody').focus({ preventScroll: true });
      drawMails();
      if (draftFull(d)) toast('Réponse abandonnée', 6000, { label: 'Reprendre', run: () => { if (mailDrafts().has(id)) return; mailDrafts().set(id, d); keepDraft(id); drawMails(); drawReply(id); } });
      return undefined;
    default: return undefined;
  }
});
$('#docBody').addEventListener('keydown', (e) => {
  const id = $('#mailReply')?.dataset.id;
  if (!id || !e.target.closest('#mailReply')) return;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.id === 'mrText') { e.preventDefault(); if (!e.repeat) sendReply(id); return; }
  if (e.target.id === 'mrAsk' && e.key === 'Enter') { e.preventDefault(); if (!mailLive(id).ctrl) writeReply(id); return; }
  if (!e.target.closest('#mrPick')) return;
  const all = [$('#mrPickIn'), ...$$('#mrPickList button')];
  const i = all.indexOf(e.target);
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pickFiles(false); } else if (e.key === 'Enter' && i === 0) { e.preventDefault(); all[1]?.click(); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus(); }
});
