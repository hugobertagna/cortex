// Cortex sur téléphone : répondre à un mail, répondre à tous, transférer (POST /api/mail/reply, docs/refonte/API.md).
// Rien ne part sans le toucher sur « Envoyer », puis 5 s pour annuler. Une réponse a un numéro (once), gardé avec son
// texte jusqu'à ce qu'elle soit partie : renvoyée après une réponse perdue ou une page rechargée, elle ne part pas deux
// fois. « Peut-être parti » (unsure) est dit tel quel, et ne repart qu'au toucher, avec un nouveau numéro. Une adresse
// nouvelle se coche avant. Le texte est gardé sur ce téléphone tant qu'il n'est ni parti ni abandonné.
'use strict';
const replyBox = $('#replyBox');
const fileBox = $('#fileBox');
const rBody = $('#rBody');
const REPLIES = 'cortexReplies';
const KEPT = ['key', 'id', 'fwd', 'all', 'once', 'body', 'to', 'cc', 'subject', 'files', 'parts', 'tried', 'unsure', 'name', 'title', 'at'];
const live = new Map(); // key -> la réponse, telle qu'à l'écran
let re = null; // celle à l'écran

const readKept = () => { try { return JSON.parse(store.get(REPLIES)) || {}; } catch { return {}; } };
const keyOf = (id, fwd) => (fwd ? 'tr ' : 're ') + id;
const newOnce = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
// relu avant d'écrire : un autre onglet garde les siennes
function keepReply(r) {
  const all = readKept();
  if (r.gone || !r.body.trim()) delete all[r.key]; else all[r.key] = Object.fromEntries(KEPT.map((k) => [k, r[k]]));
  store.set(REPLIES, JSON.stringify(all));
}
const keptReplies = () => Object.values(readKept()).filter((r) => r && typeof r.body === 'string').sort((a, b) => b.at - a.at);
const keptReply = (id) => readKept()[keyOf(id, false)];
function dropReply(r) { r.gone = true; keepReply(r); live.delete(r.key); drawMails(); drawMailBar(); }

function openReply(id, { name = '', title = '', all = false, fwd = false } = {}) {
  const key = keyOf(id, fwd);
  let r = live.get(key);
  if (!r) {
    r = { key, id, fwd, all, once: newOnce(), body: '', to: '', cc: '', subject: fwd ? `Tr : ${title}`.slice(0, 200) : '', files: [], tried: null, unsure: false, name, title, at: Date.now(), ...readKept()[key] };
    Object.assign(r, { phase: null, checked: false, unknown: [], known: false, say: null, seq: 0, open: fwd, before: null, sure: false, note: '', piece: null });
    // transférer : les pièces du mail, toutes cochées sauf celles retirées (public/mail-forward.js)
    if (fwd && !r.tried) r.parts = CortexForward.parts(cur.id === id && cur.n ? cur.n.mail?.att : r.parts, r.parts);
    r.stuck = fwd && cur.id === id && curBox()?.type === 'outlookpc'; // l'Outlook d'un PC ne sait que répondre : dit ici
    if (r.stuck) r.say = { title: 'Pas de transfert depuis Cortex.', text: CortexForward.PC_ONLY };
    live.set(key, r);
  }
  if (all && !r.all) Object.assign(r, { all: true, to: '', cc: '' });
  re = r;
  fillReply();
  openPanel('reply', replyBox, closeReply, r.stuck || rBody.readOnly ? $('#replyTitle') : fwd && !r.to ? $('#rTo') : rBody);
  drawReply();
  if (!r.phase && !r.stuck) checkReply(r);
}
const openKept = (key) => { const r = readKept()[key]; if (r) openReply(r.id, r); };
// fermée : le compte à rebours s'arrête, l'assistant aussi ; le texte reste
function closeReply() {
  const r = re;
  if (r?.phase === 'count') { stopCount(r); toast('Pas envoyé. Ta réponse est gardée.', 4000); }
  if (r?.phase === 'write') r.ctrl.abort();
  if (rec && replyBox.contains(rec.btn)) stopMic();
  re = null;
  if (r) { keepReply(r); if (!r.body.trim() && !r.phase) live.delete(r.key); }
  closePanel('reply', replyBox);
  drawMails(); drawMailBar();
}

// ---------- à l'écran ----------
// les champs, à l'ouverture ou quand Cortex les remplit : jamais sous le doigt qui écrit
function fillReply() {
  rBody.value = re.body;
  for (const [sel, k] of [['#rTo', 'to'], ['#rCc', 'cc'], ['#rSubject', 'subject']]) if (document.activeElement !== $(sel)) $(sel).value = re[k];
}
const canSend = (r) => !r.phase && r.checked && navigator.onLine && Boolean(r.body.trim()) && (!r.unknown.length || r.known);
function drawReply() {
  const r = re;
  if (!r) return;
  const off = !navigator.onLine;
  $('#replyTitle').textContent = r.fwd ? 'Transférer' : r.all ? 'Répondre à tous' : `Répondre à ${r.name}`;
  replyBox.classList.toggle('stuck', r.stuck);
  replyBox.classList.toggle('fwd', r.fwd);
  $('#rToLine').innerHTML = `<span class="mut">À</span><span class="grow c-cut">${r.to ? esc(r.to) : r.checked || r.fwd ? 'qui ?' : '…'}</span><small>${r.cc && !r.open ? 'et en copie' : 'Copie, objet'}</small>`;
  $('#rToLine').setAttribute('aria-expanded', String(r.open));
  $('#rFields').hidden = !r.open;
  const busy = Boolean(r.phase);
  for (const x of replyBox.querySelectorAll('#rFields input, #rBody, #rAsk')) x.readOnly = busy;
  for (const s of ['#rMic', '#rAttach', '#rAskMic', '#rWrite']) $(s).disabled = busy || (off && s !== '#rMic');
  $('#rWrite').hidden = !$('#rAsk').value.trim();
  // une adresse à qui l'utilisateur n'a jamais écrit : cochée avant, pas après le compte à rebours
  const who = r.unknown.join(', ');
  $('#rNew').hidden = !who;
  if ($('#rNew').dataset.who !== who) {
    $('#rNew').dataset.who = who;
    $('#rNew').innerHTML = who ? `<label class="c-say known"><input type="checkbox" class="c-ck" id="rKnown"><span><b>${esc(who)}</b><br>Première fois que tu lui écris. Vérifie l'adresse, puis coche.</span></label>` : '';
  }
  if (who) { replyBox.querySelector('#rKnown').checked = r.known; replyBox.querySelector('#rKnown').disabled = busy; }
  const say = r.say || (off && { title: 'Pas de réseau.', text: 'Ta réponse est gardée ici.' });
  const said1 = say ? mailSay(say.title, say.text, say.again ? ' <button type="button" class="c-b" data-recheck>Réessayer</button>' : '', !say.soft) : '';
  if (drawReply.say !== said1 || !$('#rSay').innerHTML) { drawReply.say = said1; $('#rSay').innerHTML = said1; }
  CortexForward.draw($('#rParts'), r.fwd && !r.stuck ? r.parts : [], { locked: busy, note: r.fwd && !r.stuck ? r.note : '', bad: r.piece });
  $('#rFiles').innerHTML = r.files.map((f, i) => `<button type="button" class="c-chip src" data-unfile="${i}" aria-label="Retirer ${esc(f.name)}"${busy ? ' disabled' : ''}>${MI('clip')}<span class="c-cut">${esc(f.name)}</span>${MI('x')}</button>`).join('');
  $('#rBefore').hidden = busy || r.before === null;
  $('#rDrop').hidden = busy || !r.body.trim();
  $('#rDrop').textContent = r.sure ? 'Toucher encore pour effacer' : 'Abandonner';
  $('#rCount').hidden = !busy;
  $('#rStop').hidden = r.phase !== 'count' && r.phase !== 'write';
  $('#rStop').textContent = r.phase === 'write' ? 'Arrêter' : 'Annuler';
  $('#rSend').hidden = $('#rDraft').hidden = busy;
  $('#rSend').disabled = !canSend(r);
  $('#rDraft').disabled = off || !r.body.trim() || (r.fwd && !r.to.trim());
  $('#rSendText').textContent = r.unsure ? 'Renvoyer quand même' : r.failed ? 'Réessayer' : 'Envoyer';
  // redessiné quand l'étape change seulement : le lecteur d'écran ne lit pas chaque seconde
  if ($('#rCount').dataset.phase !== (r.phase || '')) {
    $('#rCount').dataset.phase = r.phase || '';
    $('#rCount').innerHTML = busy ? `<i class="c-spin"></i>${{ count: '<span>Part dans <span class="c-num" aria-hidden="true"></span> s</span>', send: 'Envoi…', draft: 'Brouillon…', write: 'L\'assistant écrit…' }[r.phase]}` : '';
  }
  if (r.phase === 'count') $('#rCount .c-num').textContent = Math.max(1, Math.ceil((r.leaves - Date.now()) / 1000));
}
const touchReply = (r) => { r.at = Date.now(); r.sure = false; keepReply(r); };
rBody.addEventListener('input', () => { re.body = rBody.value; touchReply(re); drawReply(); });
$('#rAsk').addEventListener('input', () => drawReply());
$('#rToLine').addEventListener('click', () => { re.open = !re.open; drawReply(); if (re.open) $('#rTo').focus(); });
$('#rNew').addEventListener('change', (e) => { if (e.target.id === 'rKnown') { re.known = e.target.checked; drawReply(); } });
$('#rSay').addEventListener('click', (e) => { if (e.target.closest('[data-recheck]')) checkReply(re); });
$('#replyClose').addEventListener('click', closeReply);
$('#rDrop').addEventListener('click', () => {
  if (!re.sure) { re.sure = true; drawReply(); return; }
  const r = re;
  r.body = '';
  dropReply(r);
  closeReply();
});

// ---------- vérifier : les adresses, l'objet, les fichiers ; rien n'est envoyé ----------
for (const [sel, k] of [['#rTo', 'to'], ['#rCc', 'cc'], ['#rSubject', 'subject']]) {
  $(sel).addEventListener('input', () => {
    const r = re;
    r[k] = $(sel).value;
    touchReply(r);
    if (k !== 'subject') { r.seq++; r.checked = false; clearTimeout(r.timer); r.timer = setTimeout(() => checkReply(r), 700); }
    drawReply();
  });
}
const signOf = (r) => JSON.stringify([r.body, r.to, r.cc, r.subject, r.files.map((f) => f.id), ...(r.fwd ? CortexForward.picked(r.parts) : [])]); // ce qui part sous un numéro
const replyAsk = (r) => ({ id: r.id, to: r.to, cc: r.cc, all: r.all, subject: r.subject, files: r.files.map((f) => f.id), ...(r.fwd ? { forward: true, mailFiles: CortexForward.picked(r.parts) } : {}) });
// les pièces du mail, telles que le serveur les connaît ; vrai si la liste affichée n'était pas celle-là
function replyParts(r, c) {
  if (!r.fwd || !c?.mailFiles) return false;
  r.note = c.mailNote || '';
  if (CortexForward.same(r.parts, c.mailFiles)) return false;
  r.parts = CortexForward.parts(c.mailFiles, r.parts);
  return true;
}
async function checkReply(r) {
  clearTimeout(r.timer);
  const seq = ++r.seq;
  r.checked = false;
  if (r.fwd && !r.to.trim()) { r.unknown = []; drawReply(); return; } // sans adresse, Cortex répondrait à l'expéditeur
  drawReply(); // « Envoyer » attend la réponse
  let c;
  try { c = await mailPost('/api/mail/reply', { ...replyAsk(r), check: true }); } catch (e) {
    if (seq !== r.seq) return;
    if (replyParts(r, e.data)) { checkReply(r); return; } // montrées, puis revérifiées
    r.piece = e.data?.piece ?? null;
    r.say = e.data?.gone ? { title: 'Ce mail n\'est plus là.', text: 'Ta réponse est gardée ici : copie-la si tu en as besoin.' } : { title: 'Pas prête à partir.', text: `${said(e).message} Ta réponse est gardée ici.`, again: true, check: true };
    drawReply();
    return;
  }
  if (seq !== r.seq) return;
  if (replyParts(r, c)) { checkReply(r); return; }
  if (r.say?.check) r.say = null;
  if (c.unknown.join() !== r.unknown.join()) r.known = false;
  Object.assign(r, { checked: true, to: c.to, cc: c.cc, subject: c.subject, files: c.files.map((f) => ({ id: f.id, name: f.name })), unknown: c.unknown });
  keepReply(r);
  if (re === r) { fillReply(); drawReply(); }
}

// ---------- envoyer ----------
function stopCount(r) { clearInterval(r.tick); r.phase = null; drawReply(); }
$('#rSend').addEventListener('click', () => {
  const r = re;
  if (!r || !canSend(r)) return;
  stopMic();
  if (r.unsure) { r.once = newOnce(); r.unsure = false; r.tried = null; } // l'utilisateur a regardé, et le veut
  Object.assign(r, { phase: 'count', say: null, piece: null, sure: false, leaves: Date.now() + WAIT });
  touchReply(r);
  r.tick = setInterval(() => { if (Date.now() >= r.leaves) leaveReply(r, 'send'); else if (re === r) drawReply(); }, 250);
  drawReply();
  $('#rStop').focus({ preventScroll: true });
});
$('#rStop').addEventListener('click', () => {
  const r = re;
  if (r.phase === 'write') r.ctrl.abort(); else if (r.phase === 'count') stopCount(r);
  (r.phase ? $('#replyTitle') : $('#rSend')).focus({ preventScroll: true });
});
$('#rDraft').addEventListener('click', () => { stopMic(); re.say = null; leaveReply(re, 'draft'); });
// la page quittée pendant le compte : « Envoyer » a été touché, elle part tout de suite (et une seule fois : once)
const replyLeaving = () => { for (const r of live.values()) if (r.phase === 'count') leaveReply(r, 'send', { keepalive: true }); };
async function leaveReply(r, phase, opts) {
  clearInterval(r.tick);
  const draft = phase === 'draft';
  const { body } = r;
  r.phase = phase;
  if (!draft) r.tried ??= signOf(r); // ce que porte ce numéro, si la réponse de Cortex se perd
  keepReply(r);
  if (re === r) drawReply();
  let out;
  try { out = await mailPost('/api/mail/reply', { ...replyAsk(r), once: r.once, body, known: r.known, draft }, opts); } catch (e) {
    const d = e.data || {};
    r.phase = null;
    r.failed = !draft;
    r.piece = d.piece ?? null;
    const lost = !e.status || (e.status >= 500 && !d.error); // pas de réponse : peut-être faite, le même numéro le dira
    if (!lost && !d.unsure && !draft) r.tried = null;
    const kept = 'Ta réponse est gardée ici.';
    if (d.unsure) { r.unsure = !draft; r.say = { title: draft ? 'Brouillon peut-être déjà rangé.' : 'Peut-être déjà parti.', text: `${e.message} ${kept}` }; if (draft) r.once = newOnce(); }
    else if (d.unknown) { Object.assign(r, { unknown: d.unknown, known: false, failed: false, say: { title: 'Rien n\'est parti.', text: 'Vérifie d\'abord l\'adresse, puis coche la case.' } }); }
    else if (lost) r.say = { title: 'Cortex n\'a pas répondu.', text: `${kept} Réessaie : elle ne partira pas deux fois.` };
    else r.say = { title: draft ? 'Brouillon pas rangé.' : 'Pas envoyé.', text: `${said(e).message} ${kept}` };
    keepReply(r);
    if (re === r) { drawReply(); $('#rSend').focus({ preventScroll: true }); } else toast(`${r.say.title} ${r.say.text}`, 9000);
    return;
  }
  r.phase = null;
  // déjà partie avant (réponse perdue), avec un autre texte que celui-ci : dit, et le texte reste
  if (out.again && !draft && r.tried !== signOf(r)) {
    Object.assign(r, { once: newOnce(), tried: null, failed: false, say: { title: 'Ta réponse était déjà partie, sans tes derniers changements.', text: 'Ton texte est gardé ici. « Envoyer » ferait partir un second mail.' } });
    keepReply(r);
    if (re === r) drawReply(); else toast(r.say.title, 9000);
    return;
  }
  r.body = '';
  dropReply(r);
  if (re === r) closeReply();
  const who = r.fwd ? out.to : r.name;
  toast(draft ? 'Brouillon rangé dans ta boîte.' : out.queued ? 'Ta réponse partira quand ton PC sera allumé.' : r.fwd ? `Mail transféré à ${who}.` : r.all ? 'Réponse envoyée à tous.' : `Réponse envoyée à ${who}.`, 5000);
  navigator.vibrate?.(18);
}

// ---------- rédiger avec l'assistant : il remplit la case, il n'envoie rien ----------
$('#rAskForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = re;
  const ask = $('#rAsk').value.trim();
  if (!ask || r.phase || !navigator.onLine) return;
  stopMic();
  r.ctrl = new AbortController();
  Object.assign(r, { phase: 'write', say: null });
  drawReply();
  const { body } = r;
  try {
    const out = await mailPost('/api/mail/draft-text', { id: r.id, ask, body }, { signal: r.ctrl.signal });
    if (r.ctrl.signal.aborted) return;
    Object.assign(r, { phase: null, before: body.trim() ? body : null, body: out.text });
    touchReply(r);
    if (re === r) { $('#rAsk').value = ''; fillReply(); rBody.scrollTop = 0; $('#rSay').textContent = ''; rBody.focus({ preventScroll: true }); }
  } catch (x) {
    r.phase = null;
    if (!r.ctrl.signal.aborted) r.say = { title: 'L\'assistant n\'a rien écrit.', text: `${said(x).message} Ton texte n'a pas changé.` };
  } finally { if (r.phase === 'write') r.phase = null; if (re === r) drawReply(); }
});
$('#rBefore').addEventListener('click', () => { re.body = re.before; re.before = null; touchReply(re); fillReply(); drawReply(); rBody.focus({ preventScroll: true }); });
$('#rMic').addEventListener('click', () => { const r = re; dictate($('#rMic'), r.body, (t) => { if (re !== r) return; rBody.value = r.body = t; touchReply(r); drawReply(); }, () => {}); });
$('#rAskMic').addEventListener('click', () => dictate($('#rAskMic'), $('#rAsk').value, (t) => { $('#rAsk').value = t; if (re) drawReply(); }, () => {}));

// la session finie : le texte est déjà gardé (keepReply) ; la feuille, les adresses et la consigne reviennent (kept.js)
registerKept('reply', {
  save() {
    if (!re) return null;
    const { id, name, title, all, fwd, to, cc, subject, files, parts, phase } = re;
    if (phase === 'count') stopCount(re); // elle ne part pas pendant que la page se ferme
    return { id, name, title, all, fwd, to, cc, subject, files, parts, phase, ask: $('#rAsk').value, mail: !mailBox.hidden };
  },
  restore(v) {
    if (v.mail) openMail(v.id);
    openReply(v.id, v);
    if (!re.body.trim()) Object.assign(re, { to: v.to, cc: v.cc, subject: v.subject || re.subject, files: v.files, parts: v.parts }); // une pièce décochée le reste
    $('#rAsk').value = v.ask;
    if (v.phase === 'count' || v.phase === 'send') re.say = { title: v.phase === 'count' ? 'Pas envoyé.' : 'Envoi interrompu.', text: 'Ta session s\'est terminée. Touche « Envoyer » : ta réponse ne partira pas deux fois.' };
    fillReply();
    drawReply();
    checkReply(re);
  },
});

// ---------- joindre un PDF ou un document du cerveau ----------
const closeFiles = () => closePanel('files', fileBox);
const FILE_HINT = '<p>Tape quelques lettres : tes PDF et tes documents apparaissent ici.</p>';
$('#rAttach').addEventListener('click', () => { $('#fq').value = ''; $('#flist').innerHTML = FILE_HINT; openPanel('files', fileBox, closeFiles, $('#fq')); });
let fileSeq = 0;
$('#fq').addEventListener('input', () => {
  const seq = ++fileSeq;
  const text = $('#fq').value.trim();
  if (!text) { $('#flist').innerHTML = FILE_HINT; return; }
  setTimeout(async () => {
    if (seq !== fileSeq) return;
    let html;
    try {
      const hits = (await getJson('/api/search?hits=1&limit=60&q=' + encodeURIComponent(text))).filter((x) => x.kind === 'pdf' || x.kind === 'doc').slice(0, 12);
      html = hits.map((x) => `<button type="button" class="act" data-file="${esc(x.id)}">${MI('note')}<span>${esc(x.id.split('/').pop())}<small>${esc(folderOf(x.id) || 'dossier de notes')}</small></span></button>`).join('') || '<p>Aucun PDF ni document de ce nom.</p>';
    } catch (e) { html = `<p>${esc(said(e).message)}</p>`; }
    if (seq === fileSeq) $('#flist').innerHTML = html;
  }, 250);
});
$('#flist').addEventListener('click', (e) => {
  const b = e.target.closest('[data-file]');
  if (!b) return;
  const id = b.dataset.file;
  closeFiles();
  if (re.files.some((f) => f.id === id)) return;
  re.files.push({ id, name: id.split('/').pop() });
  touchReply(re); drawReply(); checkReply(re);
});
$('#rParts').addEventListener('change', (e) => {
  const r = re;
  r.parts.find((x) => x.n === Number(e.target.dataset.part)).on = e.target.checked;
  r.piece = null; r.say = null; r.failed = false;
  touchReply(r); drawReply(); checkReply(r);
});
$('#rFiles').addEventListener('click', (e) => { const b = e.target.closest('[data-unfile]'); if (b) { re.files.splice(Number(b.dataset.unfile), 1); touchReply(re); drawReply(); checkReply(re); } });
