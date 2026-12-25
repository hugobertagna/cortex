// Cortex sur téléphone : l'écran « Mails » (docs/refonte/DESIGN.md, routes : docs/refonte/API.md). La liste (GET
// /api/mails : ce que Cortex a déjà lu), un mail en page, archiver avec 5 s pour annuler, la corbeille confirmée, en
// faire une tâche, demander à l'assistant. La réponse est dans reply.js. Le texte d'un mail est celui d'un tiers : esc,
// ou CortexMail (public/mail-view.js). Une pièce jointe se lit au toucher : son texte seul.
'use strict';
const mailsEl = $('#mails');
const mlist = $('#mlist');
const mailBox = $('#mailBox');
const mailIn = $('#mailIn');
const moreMail = $('#moreMail');
const boxBox = $('#boxBox');
const MI = window.CortexIcons.icon;
const WAIT = 5000; // le temps d'annuler
const ml = { items: [], boxes: [], next: null, box: '', folder: '', seq: 0, more: false, error: '', loaded: false, at: null, undone: [] }; // undone : archivés ou jetés, mais la boîte a refusé quand cette page n'était plus là
const mailHidden = new Set(); // archivés ou jetés d'ici : partis de la liste, avant même la réponse de la boîte
const cur = { id: null, n: null, row: null, seq: 0 }; // le mail ouvert

const whoOf = (from) => { const p = CortexMail.person(from); return p.name || p.address || 'Expéditeur inconnu'; };
const boxOf = (id) => ml.boxes.find((b) => b.id === id);
const atPlace = () => (ml.box ? '&box=' + encodeURIComponent(ml.box) : '') + (ml.folder ? '&folder=' + encodeURIComponent(ml.folder) : ''); // une boîte, ou un de ses dossiers (lib/mail-rules.js)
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
      if (!e.data?.busy || i === 2) throw e;
      await new Promise((r) => { setTimeout(r, WAIT); });
    }
  }
}

// ---------- la liste ----------
const mailSay = (title, text, more = '', bad = true) => `<div class="c-say${bad ? ' bad' : ''}">${MI('warn')}<div class="c-grow"><b>${esc(title)}</b> ${esc(text)}${more}</div></div>`;
const mailVoid = (title, text, btn = '') => `<div class="c-void"><b>${esc(title)}</b><p>${esc(text)}</p>${btn}</div>`;
const SKELETON = `<div class="c-page" aria-label="Chargement…">${'<div class="c-ln"><span class="w"></span><span class="t"><i class="c-sk"></i><i class="c-sk"></i></span></div>'.repeat(7)}</div>`;
function mailRow(it) {
  const { text } = mailWhen(it.date);
  return `<button type="button" class="c-ln ml" data-mid="${esc(it.id)}" tabindex="-1"><span class="w">${esc(text)}</span><span class="t"><b><span class="c-cut">${esc(whoOf(it.from))}</span>${it.att ? MI('clip') : ''}</b>`
    + `<span class="c-cut">${esc(it.subject)}</span><small class="c-cut">${esc(it.snippet)}</small></span></button>`;
}
function mailRows(items) {
  let group = '';
  return items.map((it) => { const g = mailWhen(it.date).group; const head = g === group ? '' : `<span class="c-sec">${g}</span>`; group = g; return head + mailRow(it); }).join('');
}
// une boîte à réparer : les mots et le bouton d'Aujourd'hui (needs, public/m/day.js) ; une panne qui passe seule ne se dit pas
function boxTroubles(boxes) {
  return [...new Set(boxes.map((b) => needs.about('account:' + b.id)).filter(Boolean))].map((n) => mailSay(`${n.say}.`, n.why, ' ' + window.CortexHealth.button(n))).join('');
}
const undoneRow = (u) => mailSay(`${u.op === 'trash' ? 'Pas mis à la corbeille' : 'Pas archivé'} : « ${u.subject} ».`, u.why, ` <button type="button" class="c-b" data-mtidy="${esc(u.id)}">Réessayer</button> <button type="button" class="c-b text" data-mseen="${esc(u.id)}">Fermer</button>`);
function drawMails() {
  const had = document.activeElement?.dataset?.mid;
  const items = ml.items.filter((x) => !mailHidden.has(x.id));
  ruleLine.list(items.length);
  $('#msay').innerHTML = (ml.error ? mailSay('Les mails ne se chargent pas.', ml.error, ' <button type="button" class="c-b" data-mretry>Réessayer</button>') : '')
    + ml.undone.map(undoneRow).join('') + boxTroubles(ml.boxes.filter((b) => !ml.box || b.id === ml.box));
  const kept = keptReplies();
  let html = '';
  if (kept.length) html += '<span class="c-sec">Réponses gardées</span>' + kept.map((r) => `<button type="button" class="c-ln ml kept" data-kept="${esc(r.key)}"><span class="w">${MI('pen')}</span><span class="t"><b><span class="c-cut">${esc(r.fwd ? 'Transfert' : 'À ' + r.name)}</span></b><span class="c-cut">${esc(r.title)}</span><small class="c-cut">${esc(r.body.slice(0, 160))}</small></span></button>`).join('');
  html += mailRows(items);
  if (html) html = `<div class="c-page">${html}</div>`;
  if (!items.length && !ml.error) {
    if (!ml.loaded) html = SKELETON;
    else if (!ml.boxes.length) html += mailVoid('Aucune boîte branchée', 'Branche Gmail ou Outlook : tes mails arrivent ici.', '<button type="button" class="c-b main" data-full>Brancher une boîte</button>');
    else if (ml.folder) html += mailVoid('Rien dans ce dossier', 'Les mails rangés ici arrivent à la prochaine lecture de ta boîte.');
    else if (!$('#msay').innerHTML) html += ml.boxes.some((b) => b.syncing) ? mailVoid('Cortex lit ta boîte', 'Les premiers mails arrivent dans un instant.') : mailVoid('Rien dans ta boîte de réception', 'Un mail archivé se retrouve par la loupe.');
  }
  if (ml.next && items.length) html += `<div class="mnext">${ml.more ? '<span class="c-spin"></span>' : '<button type="button" class="c-b" data-mnext>Voir la suite</button>'}</div>`;
  mlist.innerHTML = html;
  const rows = mailButtons();
  const back = had && rows.find((b) => b.dataset.mid === had);
  const stop = back || rows.find((b) => b.dataset.mid === ml.at) || rows[0];
  if (stop) stop.tabIndex = 0;
  if (back) back.focus({ preventScroll: true });
  $('#boxes').hidden = state.view !== 'mails' || (ml.boxes.length < 2 && !ml.boxes[0]?.folders?.length);
}
const mailButtons = () => [...mlist.querySelectorAll('.ml')];
// quiet : relue derrière l'écran (un mail arrivé) ; la suite déjà chargée reste
async function loadMails() {
  needs.fresh(60e3); // ce qui en sort redessine l'écran (changed, public/m/day.js)
  const seq = ++ml.seq;
  let r;
  try { r = await getJson('/api/mails?limit=50' + atPlace()); } catch (e) {
    if (seq !== ml.seq || e.name === 'AbortError') return;
    if (e.status === 404 && ml.box) { ml.box = ml.folder = ''; ml.items = []; drawFrame(); loadMails(); return; } // la boîte a été retirée
    ml.error = said(e).message; drawMails();
    return;
  }
  if (seq !== ml.seq) return;
  if (ml.folder && !r.boxes.find((b) => b.id === ml.box)?.folders?.some((f) => f.name === ml.folder)) { ml.folder = ''; ml.items = []; drawFrame(); loadMails(); return; } // vidé : ses mails sont revenus
  const last = r.items[r.items.length - 1];
  const ids = new Set(r.items.map((x) => x.id));
  const older = r.next && last ? ml.items.filter((x) => !ids.has(x.id) && new Date(x.date) <= new Date(last.date)) : [];
  if (!older.length || !ml.next) ml.next = r.next;
  Object.assign(ml, { items: [...r.items, ...older], boxes: r.boxes, undone: r.undone || [], error: '', loaded: true, more: false });
  for (const u of ml.undone) mailHidden.delete(u.id); // refusé après coup : de nouveau dans la liste
  drawMails();
  moreMails();
}
async function moreMails(asked = false) {
  if (!ml.next || ml.more || mailsEl.hidden) return;
  if (!asked && mailsEl.scrollHeight - mailsEl.scrollTop - mailsEl.clientHeight > 600) return;
  const { seq } = ml;
  ml.more = true;
  let r;
  try { r = await getJson(`/api/mails?limit=50&before=${encodeURIComponent(ml.next)}${atPlace()}`); } catch (e) {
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
registerScreen('mails', {
  el: mailsEl, title: () => esc(ml.folder || boxOf(ml.box)?.label || 'Mails'), search: () => goScreen('notes', { search: true, kind: 'mails' }), // la recherche de tout Cortex, sur « Mails »
  open: ({ from }) => { if (from !== 'mails') ruleLine.open(); drawMails(); loadMails(); },
  again: () => { mailsEl.scrollTop = 0; }, close: () => { $('#boxes').hidden = true; },
});
mailsEl.addEventListener('scroll', () => moreMails(), { passive: true });
mailsEl.addEventListener('click', (e) => {
  if (needs.click(e)) return;
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.mid) openMail(b.dataset.mid, ml.items.find((x) => x.id === b.dataset.mid));
  else if (b.dataset.kept) openKept(b.dataset.kept);
  else if ('full' in b.dataset) openFull();
  else if ('mretry' in b.dataset) loadMails();
  else if (b.dataset.mseen) { undoneSeen(b.dataset.mseen); drawMails(); $('#title').focus({ preventScroll: true }); } else if (b.dataset.mtidy) { const u = undoneSeen(b.dataset.mtidy); hideMail(u.id); tidyNow(u.id, u.op, u.subject); mundoSay(`<b>${u.op === 'trash' ? 'Mis à la corbeille' : 'Mail archivé'}.</b> ${esc(u.subject)}`, { ms: 4000 }); }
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
function mailsChanged() { clearTimeout(ml.live); ml.live = setTimeout(() => { if (state.view === 'mails') loadMails(); }, 800); }

// ---------- quelle boîte ----------
const closeBoxes = () => closePanel('boxes', boxBox);
$('#boxes').addEventListener('click', () => {
  const many = ml.boxes.length > 1;
  const row = (box, folder, label, small) => { const on = box === ml.box && folder === ml.folder; return `<button type="button" class="act" data-box="${esc(box)}" data-folder="${esc(folder)}"${on ? ' aria-current="true"' : ''}>${MI(on ? 'check' : folder ? 'folder' : 'mail')}<span>${esc(label)}${small ? `<small>${esc(small)}</small>` : ''}</span></button>`; };
  $('#boxList').innerHTML = row('', '', many ? 'Toutes les boîtes' : 'Boîte de réception') + ml.boxes.map((b) => (many ? row(b.id, '', b.label, b.user !== b.label && b.user) : '')
    + (b.folders || []).map((f) => row(b.id, f.name, f.name, [many && b.label, f.unseen && `${f.unseen} non lu${f.unseen > 1 ? 's' : ''}`].filter(Boolean).join(', '))).join('')).join('');
  openPanel('boxes', boxBox, closeBoxes);
});
$('#boxList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-box]');
  if (!b) return;
  closeBoxes();
  if (b.dataset.box === ml.box && b.dataset.folder === ml.folder) return;
  Object.assign(ml, { box: b.dataset.box, folder: b.dataset.folder, items: [], next: null, loaded: false, error: '' });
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
// ses pièces jointes : celles que Cortex sait lire s'ouvrent, les autres (photo, archive) sont nommées
const fileHtml = (a, n) => {
  const text = `${MI('clip')}<span class="grow"><b>${esc(a.name)}</b><small>${esc(CortexMail.attLine(a))}</small></span>`;
  return CortexMail.canReadAtt(a) ? `<li><button type="button" data-att="${n}" aria-haspopup="dialog">${text}${MI('right')}</button></li>` : `<li>${text}</li>`;
};
function mailHtml(n) {
  const att = n.mail?.att || [];
  return `<article class="mv mv-phone">${CortexMail.head(n.mail, n.content)}${att.length ? `<ul class="mv-files" aria-label="Pièces jointes">${att.map(fileHtml).join('')}</ul>` : ''}${CortexMail.body(n.content, { subject: n.mail?.subject })}</article>`;
}
// ce que sa boîte permet : une boîte en lecture seule n'a ni « Répondre » ni « Archiver »
const curBox = () => boxOf(cur.row?.box) || ml.boxes.find((b) => b.label === cur.n?.mail?.account);
function drawMailBar() {
  const b = curBox();
  const off = !navigator.onLine;
  $('#mReply').hidden = $('#mAll').hidden = $('#mFwd').hidden = !b?.reply;
  $('#mRead').hidden = $('#mTrash').hidden = !b?.tidy;
  $('#mArchive').hidden = !b?.tidy || Boolean(ml.folder && cur.row); // dans un dossier : déjà hors de la boîte de réception
  $('#mRule').hidden = !['gmail', 'outlook'].includes(b?.type);
  $('#mArchive').disabled = $('#mRead').disabled = $('#mTrash').disabled = off;
  $('#mReplyText').textContent = keptReply(cur.id) ? 'Reprendre ta réponse' : 'Répondre';
  $('#mMore').disabled = $('#mAsk').disabled = $('#mTask').disabled = !cur.n;
}
const curName = () => whoOf(cur.n?.mail?.from || cur.row?.from);
$('#mailBack').addEventListener('click', closeMail);
mailIn.addEventListener('click', (e) => {
  if (e.target.closest('[data-mread]')) readMail();
  const file = e.target.closest('[data-att]');
  if (!file || !attBox.hidden) return;
  file.focus({ preventScroll: true }); // Safari ne le donne pas au toucher : Retour y revient
  openAtt(cur.id, Number(file.dataset.att), cur.n.mail.att[file.dataset.att]);
});
$('#mReply').addEventListener('click', () => openReply(cur.id, { name: curName(), title: $('#mailTitle').textContent }));
$('#mArchive').addEventListener('click', () => { const { id } = cur; const title = $('#mailTitle').textContent; closeMail(); tidyLater(id, 'archive', title); });
$('#mTask').addEventListener('click', () => addOpen({ text: $('#mailTitle').textContent, kind: 'task', mail: cur.id }));
// la question se pose dans l'assistant ; Retour y revient au mail (un onglet touché, lui, laisse le mail derrière)
$('#mAsk').addEventListener('click', () => {
  const x = { id: cur.id, title: $('#mailTitle').textContent };
  const from = state.view;
  goScreen('chat');
  openLayer('asked', () => { if (layers.has('asked')) { dropLayer('asked'); return; } goScreen(from); openMail(x.id); });
  aboutMail(x);
  q.focus();
});

// ---------- une pièce jointe ----------
// Demandée à la boîte au toucher seulement (POST /api/mail/attachment/read, la route du PC) : son texte, jamais le
// fichier. Gardée en mémoire tant que la page est ouverte, jamais dans le téléphone ni dans les notes.
const attBox = $('#attBox');
const attText = $('#attText');
const attSays = $('#attSay');
const attKept = new Map(); // mail|rang -> ce que le serveur a lu
const attNow = { seq: 0, id: null, n: 0 };
function closeAtt() { attNow.seq++; closePanel('att', attBox); attText.textContent = attSays.innerHTML = ''; }
function openAtt(id, n, a) {
  Object.assign(attNow, { id, n });
  $('#attTitle').textContent = a.name;
  openPanel('att', attBox, closeAtt);
  attBox.querySelector('.scr').scrollTop = 0;
  readAtt();
}
// « --- page 2 --- » d'un PDF (lib/docs.js) : « Page 2 », rien quand il n'a qu'une page ou qu'il est scanné
function pagesText(r) {
  const text = String(r.text || '');
  if (CortexMail.attExt(r) !== '.pdf') return text;
  const bare = text.replace(/^--- page \d+ ---$/gm, '').trim();
  return bare && /^--- page 2 ---$/m.test(text) ? text.replace(/^--- page (\d+) ---$/gm, 'Page $1') : bare;
}
async function readAtt() {
  const seq = ++attNow.seq;
  const key = `${attNow.id}|${attNow.n}`;
  let r = attKept.get(key);
  attText.hidden = true;
  if (!r) {
    attSays.innerHTML = '<div class="mwait" aria-busy="true" aria-label="Lecture…"><i class="c-sk"></i><i class="c-sk"></i><i class="c-sk"></i></div>';
    try { r = await post('/api/mail/attachment/read', { id: attNow.id, n: attNow.n }); } catch (e) {
      if (seq !== attNow.seq || e.name === 'AbortError') return;
      attSays.innerHTML = mailSay('Cette pièce ne se lit pas.', said(e).message, ' <button type="button" class="c-b" data-attretry>Réessayer</button>');
      return;
    }
    attKept.set(key, r);
    if (attKept.size > 20) attKept.delete(attKept.keys().next().value);
    if (seq !== attNow.seq) return; // fermée, ou une autre ouverte depuis
  }
  attText.textContent = pagesText(r);
  attText.hidden = !attText.textContent;
  attSays.innerHTML = [r.note, r.truncated && 'Le texte est long : voici son début.'].filter(Boolean).map((t) => `<p class="dnote">${esc(t)}</p>`).join('');
}
$('#attBack').addEventListener('click', closeAtt);
attSays.addEventListener('click', (e) => { if (e.target.closest('[data-attretry]')) readAtt(); });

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
// la carte de « À valider », en page par-dessus le mail (public/mail-rules-view.js)
const ruleBox = $('#ruleBox');
// ouverte depuis la liste et répondue, sa ligne n'est plus là : le clavier va à la liste
const mailStop = () => (mlist.querySelector('.ml[tabindex="0"]') || $('#title')).focus({ preventScroll: true });
const closeRule = () => { closePanel('rule', ruleBox); const at = document.activeElement; if (mailBox.hidden && (at === document.body || ruleBox.contains(at))) mailStop(); };
// la même carte, proposée en une ligne en haut de la boîte de réception
const ruleLine = window.CortexMailRules.line($('#mRuleLine'), { get: getJson, post, say: (e) => said(e).message, toast, body: $('#ruleIn'), list: mlist, scroll: mailsEl,
  here: (c) => !ml.folder && (!ml.box || ml.box === c.box), focus: mailStop, open: () => openPanel('rule', ruleBox, closeRule), close: closeRule });
$('#mRule').addEventListener('click', () => { closeMoreMail(); openPanel('rule', ruleBox, closeRule); window.CortexMailRules.ask($('#ruleIn'), { ...autoSortHost, close: closeRule }, cur.id); });
$('#ruleBack').addEventListener('click', closeRule);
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
// dit à l'écran : le serveur ne le redira pas à la prochaine ouverture
function undoneSeen(id) {
  const u = ml.undone.find((x) => x.id === id);
  ml.undone = ml.undone.filter((x) => x !== u);
  post('/api/mail/tidy/seen', { id }, { keepalive: true }).catch(() => {});
  return u;
}
// la demande arrive même si la page est quittée juste après ; une boîte occupée : le serveur le fait dès qu'elle est libre
async function tidyNow(id, op, title) {
  try { await mailPost('/api/mail/tidy', { id, op }, { keepalive: true }); } catch (e) {
    if (e.data?.gone) return; // plus dans la boîte : la ligne reste partie
    undoneSeen(id);
    mailHidden.delete(id);
    drawMails();
    mundoSay(`<b>${op === 'trash' ? 'Pas mis à la corbeille' : 'Pas archivé'}.</b> ${esc(said(e).message)} « ${esc(title)} » est revenu dans la liste.`, { bad: true });
  }
}
function tidyLater(id, op, title) {
  if (waiting.has(id)) return;
  hideMail(id);
  const go = () => tidyNow(id, op, title);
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
