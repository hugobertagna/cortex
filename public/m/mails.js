// Cortex sur téléphone : l'écran « Mails » (docs/refonte/DESIGN.md, routes : docs/refonte/API.md). La liste (GET
// /api/mails : ce que Cortex a déjà lu), un mail en page, archiver avec 5 s pour annuler, la corbeille confirmée, en
// faire une tâche, demander à l'assistant. La réponse est dans reply.js. Le texte d'un mail est celui d'un tiers : esc,
// ou CortexMail (public/mail-view.js). Une pièce jointe se lit sur le PC.
'use strict';
const mailsEl = $('#mails');
const mlist = $('#mlist');
const mailBox = $('#mailBox');
const mailIn = $('#mailIn');
const moreMail = $('#moreMail');
const boxBox = $('#boxBox');
const MI = window.CortexIcons.icon;
const WAIT = 5000; // le temps d'annuler
const ml = { items: [], boxes: [], next: null, box: '', q: '', found: null, seq: 0, more: false, error: '', loaded: false, at: null };
const mailHidden = new Set(); // archivés ou jetés d'ici : partis de la liste, avant même la réponse de la boîte
const cur = { id: null, n: null, row: null, seq: 0 }; // le mail ouvert

const whoOf = (from) => { const p = CortexMail.person(from); return p.name || p.address || 'Expéditeur inconnu'; };
const boxOf = (id) => ml.boxes.find((b) => b.id === id);
const mailTime = (d) => d.getTime() || 0;
// à minuit près : aujourd'hui, hier, plus tôt, puis par année
function mailWhen(date, now = new Date()) {
  const d = new Date(date);
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12) - new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12)) / 864e5);
  if (!mailTime(d)) return { group: 'Sans date', text: '' };
  if (days <= 1) return { group: days <= 0 ? 'Aujourd\'hui' : 'Hier', text: hm(d).replace(/^0/, '') };
  return { group: d.getFullYear() === now.getFullYear() ? 'Plus tôt' : `En ${d.getFullYear()}`, text: d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) };
}
// une demande qui écrit ; « occupé » (une synchro en cours) : deux nouveaux essais, 5 s plus tard, puis on le dit
async function mailPost(url, body, opts) {
  for (let i = 0; ; i++) {
    try { return await post(url, body, opts); } catch (e) {
      if (e.status === 401) location.replace('/login.html');
      if (!e.data?.busy || i === 2) throw e;
      await new Promise((r) => { setTimeout(r, WAIT); });
    }
  }
}

// ---------- la liste ----------
const mailSay = (title, text, more = '', bad = true) => `<div class="c-say${bad ? ' bad' : ''}">${MI('warn')}<div class="c-grow"><b>${esc(title)}</b> ${esc(text)}${more}</div></div>`;
const mailVoid = (title, text) => `<div class="c-void"><b>${esc(title)}</b><p>${esc(text)}</p></div>`;
const SKELETON = `<div class="c-page" aria-label="Chargement…">${'<div class="c-ln"><span class="w"></span><span class="t"><i class="c-sk"></i><i class="c-sk"></i></span></div>'.repeat(7)}</div>`;
function mailRow(it, found) {
  const { text } = mailWhen(it.date);
  return `<button type="button" class="c-ln ml" data-mid="${esc(it.id)}" tabindex="-1"><span class="w">${esc(text)}</span><span class="t"><b><span class="c-cut">${esc(found ? it.subject : whoOf(it.from))}</span>${it.att ? MI('clip') : ''}</b>`
    + `${found ? '' : `<span class="c-cut">${esc(it.subject)}</span>`}<small class="${found ? 'found' : 'c-cut'}">${found ? it.hits.slice(0, 2).map(hiHtml).join(' ') : esc(it.snippet)}</small></span></button>`;
}
function mailRows(items, found) {
  let group = '';
  return items.map((it) => { const g = mailWhen(it.date).group; const head = g === group ? '' : `<span class="c-sec">${g}</span>`; group = g; return head + mailRow(it, found); }).join('');
}
function boxTrouble(b) {
  if (!b.error) return '';
  if (/reconnect|expir|mot de passe/i.test(b.error)) return mailSay(`${b.label} demande de te reconnecter.`, 'Fais-le sur ton PC, dans Réglages.');
  return mailSay(`${b.label} ne se met plus à jour.`, `${b.error} Si ça dure, regarde sur ton PC, dans Réglages.`);
}
function drawMails() {
  const had = document.activeElement?.dataset?.mid;
  const found = ml.q ? ml.found : null;
  const items = (ml.q ? found || [] : ml.items).filter((x) => !mailHidden.has(x.id));
  $('#msay').innerHTML = (ml.error ? mailSay('Les mails ne se chargent pas.', ml.error, ' <button type="button" class="c-b" data-mretry>Réessayer</button>') : '')
    + (ml.q ? '' : ml.boxes.filter((b) => !ml.box || b.id === ml.box).map(boxTrouble).join(''));
  const kept = ml.q ? [] : keptReplies();
  let html = '';
  if (kept.length) html += '<span class="c-sec">Réponses gardées</span>' + kept.map((r) => `<button type="button" class="c-ln ml kept" data-kept="${esc(r.key)}"><span class="w">${MI('pen')}</span><span class="t"><b><span class="c-cut">${esc(r.fwd ? 'Transfert' : 'À ' + r.name)}</span></b><span class="c-cut">${esc(r.title)}</span><small class="c-cut">${esc(r.body.slice(0, 160))}</small></span></button>`).join('');
  html += mailRows(items, Boolean(ml.q));
  if (html) html = `<div class="c-page">${html}</div>`;
  if (!items.length && !ml.error) {
    if (ml.q) html = found ? mailVoid('Aucun mail ne contient ces mots', 'Essaie un autre mot, ou le nom de la personne.') : SKELETON;
    else if (!ml.loaded) html = SKELETON;
    else if (!ml.boxes.length) html += mailVoid('Aucune boîte branchée', 'Branche Gmail, Outlook ou iCloud depuis ton PC, dans Réglages. Tes mails arriveront ici.');
    else if (!$('#msay').innerHTML) html += ml.boxes.some((b) => b.syncing) ? mailVoid('Cortex lit ta boîte', 'Les premiers mails arrivent dans un instant.') : mailVoid('Rien dans ta boîte de réception', 'Un mail archivé se retrouve par la loupe.');
  }
  if (!ml.q && ml.next && items.length) html += `<div class="mnext">${ml.more ? '<span class="c-spin"></span>' : '<button type="button" class="c-b" data-mnext>Voir la suite</button>'}</div>`;
  mlist.innerHTML = html;
  const rows = mailButtons();
  const back = had && rows.find((b) => b.dataset.mid === had);
  const stop = back || rows.find((b) => b.dataset.mid === ml.at) || rows[0];
  if (stop) stop.tabIndex = 0;
  if (back) back.focus({ preventScroll: true });
  $('#boxes').hidden = state.view !== 'mails' || ml.boxes.length < 2;
}
const mailButtons = () => [...mlist.querySelectorAll('.ml')];
// quiet : relue derrière l'écran (un mail arrivé) ; la suite déjà chargée reste
async function loadMails() {
  const seq = ++ml.seq;
  let r;
  try { r = await getJson('/api/mails?limit=50' + (ml.box ? '&box=' + encodeURIComponent(ml.box) : '')); } catch (e) {
    if (seq !== ml.seq || e.name === 'AbortError') return;
    if (e.status === 404 && ml.box) { ml.box = ''; ml.items = []; drawFrame(); loadMails(); return; } // la boîte a été retirée
    ml.error = said(e).message; drawMails();
    return;
  }
  if (seq !== ml.seq) return;
  const last = r.items[r.items.length - 1];
  const ids = new Set(r.items.map((x) => x.id));
  const older = r.next && last ? ml.items.filter((x) => !ids.has(x.id) && new Date(x.date) <= new Date(last.date)) : [];
  if (!older.length || !ml.next) ml.next = r.next;
  Object.assign(ml, { items: [...r.items, ...older], boxes: r.boxes, error: '', loaded: true, more: false });
  drawMails();
  moreMails();
}
async function moreMails(asked = false) {
  if (!ml.next || ml.more || ml.q || mailsEl.hidden) return;
  if (!asked && mailsEl.scrollHeight - mailsEl.scrollTop - mailsEl.clientHeight > 600) return;
  const { seq } = ml;
  ml.more = true;
  let r;
  try { r = await getJson(`/api/mails?limit=50&before=${encodeURIComponent(ml.next)}${ml.box ? '&box=' + encodeURIComponent(ml.box) : ''}`); } catch (e) {
    if (seq !== ml.seq || e.name === 'AbortError') return;
    ml.more = false; drawMails(); // « Voir la suite » reste
    if (asked) toast(said(e).message, 5000);
    return;
  }
  if (seq !== ml.seq) return;
  const known = new Set(ml.items.map((x) => x.id));
  ml.items.push(...r.items.filter((x) => !known.has(x.id)));
  ml.next = r.next; ml.more = false;
  drawMails();
}
async function findMails() {
  const text = $('#mq').value.trim();
  const seq = ++ml.seq;
  ml.q = text; ml.found = null; ml.more = false; ml.error = '';
  if (!text) { drawMails(); loadMails(); return; }
  drawMails();
  try {
    const found = await getJson('/api/search?hits=1&limit=30&type=mail&q=' + encodeURIComponent(text));
    if (seq !== ml.seq) return;
    ml.found = found.map((x) => ({ id: x.id, subject: x.title, date: x.mtime, hits: x.hits || [] })).sort((a, b) => b.date - a.date);
  } catch (e) { if (seq !== ml.seq || e.name === 'AbortError') return; ml.error = said(e).message; }
  drawMails();
}
function searchMails(on = $('#msearch').hidden) {
  $('#msearch').hidden = !on;
  $('#find').setAttribute('aria-expanded', String(on));
  if (on) { mailsEl.scrollTop = 0; $('#mq').focus(); } else if (ml.q) { $('#mq').value = ''; findMails(); }
}
registerScreen('mails', {
  el: mailsEl, title: () => esc(boxOf(ml.box)?.label || 'Mails'), search: () => searchMails(),
  open: ({ search = false } = {}) => { drawMails(); if (search) searchMails(true); if (!ml.q) loadMails(); },
  again: () => { mailsEl.scrollTop = 0; }, close: () => { $('#boxes').hidden = true; },
});
$('#mq').addEventListener('input', () => { clearTimeout(ml.timer); ml.timer = setTimeout(findMails, 250); });
$('#mq').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(ml.timer); findMails(); $('#mq').blur(); } });
mailsEl.addEventListener('scroll', () => moreMails(), { passive: true });
mailsEl.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.mid) { const list = ml.q ? ml.found || [] : ml.items; openMail(b.dataset.mid, list.find((x) => x.id === b.dataset.mid)); }
  else if (b.dataset.kept) openKept(b.dataset.kept);
  else if ('mretry' in b.dataset) { if (ml.q) findMails(); else loadMails(); }
  else if ('mnext' in b.dataset) moreMails(true);
});
// un seul arrêt de tabulation ; les flèches passent d'un mail à l'autre
mlist.addEventListener('keydown', (e) => {
  const rows = mailButtons();
  const i = rows.indexOf(document.activeElement);
  const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 }[e.key];
  if (i < 0 || to === undefined || !rows[to]) return;
  e.preventDefault();
  rows[to].focus();
});
mlist.addEventListener('focusin', (e) => { const b = e.target.closest('.ml'); if (b) { ml.at = b.dataset.mid; for (const x of mailButtons()) x.tabIndex = x === b ? 0 : -1; } });
// une synchro finie (listen, public/m/review.js) : la liste suit, sans bouger sous le doigt
function mailsChanged() { clearTimeout(ml.live); ml.live = setTimeout(() => { if (state.view === 'mails' && !ml.q) loadMails(); }, 800); }

// ---------- quelle boîte ----------
const closeBoxes = () => closePanel('boxes', boxBox);
$('#boxes').addEventListener('click', () => {
  $('#boxList').innerHTML = [{ id: '', label: 'Toutes les boîtes', user: '' }, ...ml.boxes].map((b) => `<button type="button" class="act" data-box="${esc(b.id)}"${b.id === ml.box ? ' aria-current="true"' : ''}>${MI(b.id === ml.box ? 'check' : 'folder')}<span>${esc(b.label)}${b.user && b.user !== b.label ? `<small>${esc(b.user)}</small>` : ''}</span></button>`).join('');
  openPanel('boxes', boxBox, closeBoxes);
});
$('#boxList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-box]');
  if (!b) return;
  closeBoxes();
  if (b.dataset.box === ml.box) return;
  Object.assign(ml, { box: b.dataset.box, items: [], next: null, loaded: false, error: '' });
  drawFrame(); drawMails(); loadMails();
});

// ---------- un mail ----------
function closeMail() { cur.seq++; closePanel('mail', mailBox); }
// row : sa ligne, montrée tout de suite ; ouvert aussi depuis Notes, l'assistant ou une tâche (openNoteView)
function openMail(id, row = null) {
  cur.id = id; cur.n = null; cur.row = row;
  $('#mailTitle').textContent = row?.subject || '…';
  mailIn.innerHTML = '<div class="mwait" aria-label="Chargement…"><i class="c-sk"></i><i class="c-sk"></i><i class="c-sk"></i></div>';
  drawMailBar();
  if (mailBox.hidden) openPanel('mail', mailBox, closeMail); else $('#mailTitle').focus({ preventScroll: true });
  mailBox.querySelector('.scr').scrollTop = 0;
  readMail();
}
async function readMail() {
  const seq = ++cur.seq;
  const { id } = cur;
  try {
    const [n] = await Promise.all([getJson('/api/note?text=1&id=' + encodeURIComponent(id)), ml.loaded ? null : getJson('/api/mails?limit=1').then((r) => { if (!ml.loaded) ml.boxes = r.boxes; })]);
    if (seq !== cur.seq) return;
    cur.n = n;
  } catch (e) {
    if (seq !== cur.seq || e.name === 'AbortError') return;
    mailIn.innerHTML = e.status === 404 ? mailSay('Ce mail n\'est plus là.', 'Il a été supprimé ou déplacé.') : mailSay('Ce mail ne se charge pas.', said(e).message, ' <button type="button" class="c-b" data-mread>Réessayer</button>');
    return;
  }
  const { n } = cur;
  $('#mailTitle').textContent = n.mail?.subject || n.title || 'Sans objet';
  mailIn.innerHTML = mailHtml(n) + (n.truncated ? '<p class="dnote">Le texte est long : la suite est dans Cortex sur le PC.</p>' : '');
  CortexMail.wire(mailIn, n.content);
  drawMailBar();
}
// ses pièces jointes, par leur nom : elles se lisent sur le PC
function mailHtml(n) {
  const att = n.mail?.att || [];
  return `<article class="mv mv-phone">${CortexMail.head(n.mail, n.content)}${att.length ? `<ul class="mv-files" aria-label="Pièces jointes, à ouvrir sur le PC">${att.map((a) => `<li>${MI('clip')}${esc(a.name)}</li>`).join('')}</ul>` : ''}${CortexMail.body(n.content, { subject: n.mail?.subject })}</article>`;
}
// ce que sa boîte permet : une boîte en lecture seule n'a ni « Répondre » ni « Archiver »
const curBox = () => boxOf(cur.row?.box) || ml.boxes.find((b) => b.label === cur.n?.mail?.account);
function drawMailBar() {
  const b = curBox();
  const off = !navigator.onLine;
  $('#mReply').hidden = $('#mAll').hidden = $('#mFwd').hidden = !b?.reply;
  $('#mArchive').hidden = $('#mRead').hidden = $('#mTrash').hidden = !b?.tidy;
  $('#mArchive').disabled = $('#mRead').disabled = $('#mTrash').disabled = off;
  $('#mReplyText').textContent = keptReply(cur.id) ? 'Reprendre ta réponse' : 'Répondre';
  $('#mMore').disabled = $('#mAsk').disabled = $('#mTask').disabled = !cur.n;
}
const curName = () => whoOf(cur.n?.mail?.from || cur.row?.from);
$('#mailBack').addEventListener('click', closeMail);
mailIn.addEventListener('click', (e) => { if (e.target.closest('[data-mread]')) readMail(); });
$('#mReply').addEventListener('click', () => openReply(cur.id, { name: curName(), title: $('#mailTitle').textContent }));
$('#mArchive').addEventListener('click', () => { const { id } = cur; const title = $('#mailTitle').textContent; closeMail(); tidyLater(id, 'archive', title); });
$('#mTask').addEventListener('click', () => addOpen({ text: $('#mailTitle').textContent, kind: 'task', mail: cur.id }));
$('#mAsk').addEventListener('click', () => { const x = { id: cur.id, title: $('#mailTitle').textContent }; goScreen('chat'); aboutMail(x); q.focus(); });

// ---------- ⋯ ----------
const closeMoreMail = () => closePanel('moreMail', moreMail);
const sure = (on) => { $('#mSure').hidden = !on; $('#mActs').hidden = on; };
$('#mMore').addEventListener('click', () => { $('#moreMailTitle').textContent = $('#mailTitle').textContent; sure(false); openPanel('moreMail', moreMail, closeMoreMail); });
const replyAs = (more) => { closeMoreMail(); openReply(cur.id, { name: curName(), title: $('#mailTitle').textContent, ...more }); };
$('#mAll').addEventListener('click', () => replyAs({ all: true }));
$('#mFwd').addEventListener('click', () => replyAs({ fwd: true }));
$('#mRaw').addEventListener('click', () => { closeMoreMail(); const d = mailIn.querySelector('.mv-raw'); if (d) { d.open = true; d.scrollIntoView({ block: 'start' }); d.querySelector('summary').focus({ preventScroll: true }); } });
$('#mRead').addEventListener('click', async () => {
  closeMoreMail();
  try { await mailPost('/api/mail/tidy', { id: cur.id, op: 'read' }); toast('Marqué comme lu dans ta boîte.'); } catch (e) { toast(`Pas marqué comme lu : ${said(e).message}`, 6000); }
});
$('#mTrash').addEventListener('click', () => { $('#mSureText').textContent = `Le mail ira dans la corbeille de ${curBox()?.label || 'ta boîte'}. Tu pourras l'y reprendre.`; sure(true); $('#mTrashNo').focus(); });
$('#mTrashNo').addEventListener('click', closeMoreMail);
$('#mTrashYes').addEventListener('click', () => { const { id } = cur; const title = $('#mailTitle').textContent; closeMoreMail(); closeMail(); tidyLater(id, 'trash', title); });

// ---------- archiver, jeter : la ligne part tout de suite ----------
// Archiver attend 5 s (« Annuler » remet la ligne) ; la page quittée l'envoie avant. La corbeille a été confirmée : elle
// part sans attendre. Refusé : la ligne revient, avec la cause.
const waiting = new Map(); // id -> { timer, go, back }
const mundo = $('#mundo');
let mundoId = null;
function mundoSay(html, { id = null, ms = 0, bad = false } = {}) {
  clearTimeout(mundoSay.timer);
  added.close();
  mundoId = id;
  mundo.hidden = false;
  mundo.classList.toggle('bad', bad);
  $('#mundoText').innerHTML = html;
  $('#mundoBack').textContent = id ? 'Annuler' : 'Fermer';
  if (ms) mundoSay.timer = setTimeout(mundoClose, ms);
}
function mundoClose() {
  const had = mundo.contains(document.activeElement);
  clearTimeout(mundoSay.timer);
  mundo.hidden = true; mundoId = null; $('#mundoText').textContent = '';
  if (had) (state.view === 'mails' && mlist.querySelector('.ml[tabindex="0"]') || $('#title')).focus({ preventScroll: true });
}
// la ligne retirée : le focus passe à la suivante
function hideMail(id) {
  const rows = mailButtons();
  const i = rows.findIndex((b) => b.dataset.mid === id);
  const had = i >= 0 && rows[i] === document.activeElement;
  if (i >= 0) ml.at = (rows[i + 1] || rows[i - 1])?.dataset.mid || null;
  mailHidden.add(id);
  drawMails();
  if (had) (mlist.querySelector('.ml[tabindex="0"]') || $('#title')).focus({ preventScroll: true });
}
// go(opts) part après WAIT, ou tout de suite si la page est quittée ; « Annuler » appelle back() (aussi une tâche supprimée,
// day-sheet.js)
function later(id, { html, back, go }) {
  const run = (opts) => {
    clearTimeout(waiting.get(id)?.timer);
    waiting.delete(id);
    if (mundoId === id) mundoClose();
    return go(opts);
  };
  waiting.set(id, { go: run, back, timer: setTimeout(run, WAIT) });
  mundoSay(html, { id });
}
function tidyLater(id, op, title) {
  if (waiting.has(id)) return;
  hideMail(id);
  const go = async (opts) => {
    try { await mailPost('/api/mail/tidy', { id, op }, opts); } catch (e) {
      if (e.data?.gone) return; // plus dans la boîte : la ligne reste partie
      mailHidden.delete(id);
      drawMails();
      mundoSay(`<b>${op === 'trash' ? 'Pas mis à la corbeille' : 'Pas archivé'}.</b> ${esc(said(e).message)} « ${esc(title)} » est revenu dans la liste.`, { bad: true });
    }
  };
  if (op === 'trash') { mundoSay(`<b>Mis à la corbeille.</b> ${esc(title)}`, { ms: 4000 }); go(); return; }
  later(id, { html: `<b>Mail archivé.</b> ${esc(title)}`, go, back: () => { mailHidden.delete(id); ml.at = id; drawMails(); } });
}
$('#mundoBack').addEventListener('click', () => {
  const w = mundoId && waiting.get(mundoId);
  if (w) { clearTimeout(w.timer); waiting.delete(mundoId); w.back(); }
  mundoClose();
});
const leaving = () => { for (const w of [...waiting.values()]) w.go({ keepalive: true }); replyLeaving(); };
window.addEventListener('pagehide', leaving);
document.addEventListener('visibilitychange', () => { if (document.hidden) leaving(); });
for (const ev of ['online', 'offline']) window.addEventListener(ev, () => { drawMailBar(); drawReply(); });
