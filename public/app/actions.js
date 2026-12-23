/* Cortex page — what the assistant proposes: the profile « Moi », action cards.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------- "Moi": the user's profile note; the assistant proposes facts, the user decides ----------
const PROFILE_PROMPTS = {
  interview: "Complète mon profil : regarde ce que tu sais déjà de moi et pose-moi une question à la fois sur ce qui manque.",
  // everything Cortex knows, not only the notes: the mailboxes, calendars and Drive connected since the profile was written
  brain: "Complète mon profil avec tout ce que tu peux lire de moi, source par source : 1) mes notes et mes dossiers branchés (vue d'ensemble, recherches, lectures ciblées) ; 2) mes mails, boîte par boîte (list_mails, puis search_notes avec type:mail sur les sujets qui reviennent : inscriptions, abonnements, école, clubs, achats) ; 3) mon agenda (list_events sur les trois derniers mois et les trois prochains : ce qui revient chaque semaine, clubs, cours, engagements) ; 4) mon Google Drive s'il est connecté (search_drive sur mes études, mes projets, mes activités, puis read_drive_file avec query sur les documents utiles). Le profil joint te dit ce qui est déjà noté : ne propose rien en double. Propose avec propose_profile_update les faits durables que tu trouves (études et compétences, matériel et outils, projets en cours, objectifs, activités et clubs, logement, habitudes, préférences), chacun avec sa source dans reason ; quand une source récente contredit une ligne du profil, propose la correction avec replaces. Au plus 15 propositions, les plus sûres d'abord, rien sur d'autres personnes. Termine par un court résumé : ce que tu as proposé, d'où ça vient, et ce que tu n'as pas pu lire.",
};
const DEDUCE_TIP = "L'assistant relit tes notes, tes mails, ton agenda et ton Google Drive, et propose ce qu'il y apprend sur toi : tu acceptes ou non chaque ligne";
async function loadProfile() {
  const p = await api('/api/profile').catch(() => null);
  if (!p) return;
  Object.assign(profileState, { exists: p.exists, filled: p.filled, suggestions: p.suggestions || [], sorts: p.sorts || [], sorting: Boolean(p.sorting) });
  renderProfileSuggestions();
}
// « Trier pour moi »: Claude sorts the cards below at the user's click (lib/profile-sort.js); then what it did, each
// thing with « Annuler », and why the others stay
const SORT_KINDS = [['added', 'Ajouté à ton profil'], ['dropped', 'Écarté'], ['left', 'Laissé pour toi']];
const sortCount = (n, one, many) => `${n} ${n > 1 ? many : one}`;
function sortHtml(run, open) {
  // a card left then answered has nothing to do here any more
  const waits = (x) => (x.kind === 'tache' ? mailCards.pending : profileState.suggestions).some((c) => c.id === x.id);
  const items = run.items.filter((x) => x.did !== 'left' || waits(x));
  const n = (did) => items.filter((x) => x.did === did).length;
  const head = run.auto ? sortCount(n('dropped'), 'carte en double retirée', 'cartes en double retirées')
    : `Tri : ${sortCount(n('added'), 'ajoutée', 'ajoutées')}, ${sortCount(n('dropped'), 'écartée', 'écartées')}, ${sortCount(n('left'), 'laissée', 'laissées')}`;
  const line = (x) => `<li><span><b>${esc(x.text)}</b>${x.why ? `<small>${esc(x.why)}</small>` : ''}</span>${x.did === 'left' ? '' : `<button data-sort-undo="${esc(x.id)}" aria-label="Annuler : ${esc(x.text)}">Annuler</button>`}</li>`;
  return `<details class="psugg sort-run" data-run="${esc(run.id)}"${open ? ' open' : ''}><summary>${head}</summary>
    <div class="sort-items">${SORT_KINDS.filter(([did]) => n(did)).map(([did, label]) => `<h4>${label}</h4><ul>${items.filter((x) => x.did === did).map(line).join('')}</ul>`).join('')}</div>
    ${run.removals ? `<p class="sort-note">${run.removals > 1 ? `${run.removals} lignes de ton profil se répètent : leur retrait est proposé` : 'Une ligne de ton profil en répète une autre : son retrait est proposé'} plus bas.</p>` : ''}
    <div class="psugg-actions">${n('added') + n('dropped') ? '<button data-sort-all>Tout annuler</button>' : ''}<button data-sort-close>Fermer le bilan</button></div></details>`;
}
function renderSort() {
  window.drawPending?.(); // l'écran « À valider », s'il est ouvert
  const box = $('#aiSort');
  const cards = profileState.suggestions.length + mailCards.pending.filter((c) => c.type === 'task').length;
  const runs = profileState.sorts;
  const open = new Map([...box.querySelectorAll('.sort-run')].map((d) => [d.dataset.run, d.open]));
  box.classList.toggle('hidden', !cards && !runs.length);
  box.innerHTML = (cards ? `<div class="sort-bar"><span>${sortCount(cards, 'carte attend', 'cartes attendent')} ta réponse</span><button id="aiSortGo" class="btn-ghost"${profileState.sorting ? ' disabled' : ''} title="Claude ajoute les faits sûrs, écarte les doublons et les détails inutiles, et te laisse le reste. Tout s'annule.">${profileState.sorting ? 'Tri en cours…' : 'Trier pour moi'}</button></div>` : '')
    + runs.map((r) => sortHtml(r, open.get(r.id) ?? !r.auto)).join('');
}
$('#aiSort').addEventListener('click', onSortClick);
async function onSortClick(e) { // aussi celui de l'écran « À valider » (public/app/pending.js)
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const run = b.closest('.sort-run')?.dataset.run;
  b.disabled = true;
  try {
    if (b.matches('#aiSortGo, [data-sort-go]')) {
      if (profileState.sorting) return;
      profileState.sorting = true;
      renderSort();
      try {
        const r = await api('/api/profile/sort', { method: 'POST' });
        if (!r.run) toast('Rien à trier');
      } finally { profileState.sorting = false; await loadProfile(); await loadMailCards(); }
    } else if (b.hasAttribute('data-sort-close')) {
      profileState.sorts = (await api('/api/profile/sort/close', { method: 'POST', body: { run } })).sorts;
    } else {
      const r = await api('/api/profile/sort/undo', { method: 'POST', body: { run, item: b.dataset.sortUndo } });
      profileState.sorts = r.sorts;
      toast(r.gone ? `${sortCount(r.gone, 'ligne a changé', 'lignes ont changé')} dans ton profil depuis : laissée telle quelle` : r.undone ? 'Annulé : la carte est revenue' : 'Déjà annulé', 3500);
    }
  } catch (err) { toastError(err); }
  renderSort();
}
function renderProfileSuggestions() {
  renderSort();
  const box = $('#aiProfileSugg');
  const list = profileState.suggestions;
  box.classList.toggle('hidden', !list.length);
  box.innerHTML = list.map((s) => s.remove ? `<div class="psugg" data-sid="${esc(s.id)}">
    <div class="psugg-head"><span>Retirer de ton profil · ${s.fiche ? esc(s.fiche.slice(4)) : 'Moi'}</span></div>
    <div class="psugg-fact psugg-removed">${esc(s.fact)}</div>${s.reason ? `<div class="psugg-why">${esc(s.reason)}</div>` : ''}
    <div class="psugg-actions"><button data-pact="accept">Retirer</button><button data-pact="dismiss">Garder</button></div></div>` : `<div class="psugg" data-sid="${esc(s.id)}">
    <div class="psugg-head"><span>${s.replaces ? 'Mettre à jour' : 'Ajouter à'} ton profil · ${s.fiche ? esc(s.fiche.slice(4)) + ' · ' : ''}${esc(s.section)}</span></div>
    <div class="psugg-fact">${esc(s.fact)}</div>${s.replaces ? `<div class="psugg-why">Remplace la ligne : « ${esc(s.replaces)} »</div>` : ''}${s.reason ? `<div class="psugg-why">${esc(s.reason)}</div>` : ''}
    <div class="psugg-actions"><button data-pact="accept">${s.replaces ? 'Remplacer' : 'Ajouter'}</button><button data-pact="edit">Modifier</button><button data-pact="dismiss">Ignorer</button></div></div>`).join('');
}
// « Vérifier mon profil »: Claude rereads Moi and its sheets, each correction comes as a card above
async function checkMyProfile(btn) {
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Vérification…';
  try {
    const r = await api('/api/profile/check', { method: 'POST' });
    await loadProfile();
    toast(!r.checked ? 'Ton profil est encore vide' : r.proposed ? `${r.proposed} correction${r.proposed > 1 ? 's' : ''} proposée${r.proposed > 1 ? 's' : ''} : accepte ou ignore chacune` : 'Rien à corriger : ton profil est propre', 4000);
  } catch (err) { toastError(err); }
  btn.disabled = false;
  btn.textContent = label;
}
$('#aiProfileSugg').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-pact]');
  if (!b) return;
  const card = b.closest('.psugg');
  const id = card.dataset.sid;
  if (b.dataset.pact === 'edit') {
    const fact = card.querySelector('.psugg-fact');
    if (!fact.querySelector('input')) {
      fact.innerHTML = `<input value="${esc(fact.textContent)}" aria-label="Fait à ajouter">`;
      const inp = fact.querySelector('input');
      inp.focus(); inp.select();
      inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') card.querySelector('[data-pact="accept"]').click(); if (ev.key === 'Escape') renderProfileSuggestions(); });
    }
    return;
  }
  card.querySelectorAll('button').forEach((x) => { x.disabled = true; });
  try {
    if (b.dataset.pact === 'accept') {
      const edited = card.querySelector('.psugg-fact input')?.value.trim();
      const r = await api('/api/profile/accept', { method: 'POST', body: { id, fact: edited || undefined } });
      toast(r.removed ? 'Ligne retirée de ton profil' : r.status === 'gardé' ? 'Gardée : l\'autre ligne qui le disait n\'est plus là' : r.status === 'introuvable' ? 'Cette ligne n\'est plus dans ton profil' : r.added ? `Ajouté à ton profil (${r.section})` : 'Déjà dans ton profil');
      profileState.exists = profileState.filled = true;
      renderAiCtx();
    } else {
      await api('/api/profile/dismiss', { method: 'POST', body: { id } });
    }
  } catch (err) { toastError(err); }
  profileState.suggestions = profileState.suggestions.filter((s) => s.id !== id);
  renderProfileSuggestions();
});
$('#aiProfile').addEventListener('click', async () => {
  if (!profileState.exists) { await api('/api/profile/create', { method: 'POST' }); await loadNotes(); profileState.exists = true; }
  openNote('Moi');
});
// ---------- actions prepared by the assistant (a mail, mails to tidy, an agenda event, a note): the user decides ----------
let aiActions = [];
let aiAllBusy = false; // « Tout modifier » under way: the bar, redrawn meanwhile, stays disabled
const eventSent = new Set(); // cards already posted to /api/actions/event (released if it fails)
const SEND_DELAY = 5; // seconds to change one's mind after « Envoyer »
const TIDY_LABEL = { read: 'Marquer comme lus', archive: 'Archiver', trash: 'Mettre à la corbeille' };
const actWhen = (iso) => new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const actBlocked = (a) => (a.blocked ? `<div class="warn">${esc(a.blocked)}</div>` : '');
function actionCard(a) {
  const open = `<div class="psugg" data-aid="${esc(a.id)}">`;
  const ignore = '<button data-act="dismiss">Ignorer</button>';
  if (a.type === 'event') {
    return `${open}<div class="psugg-head"><span>Agenda · ${esc(actWhen(a.start))}</span></div>
      <div class="psugg-fact"><b>${esc(a.title)}</b>${a.place ? ` · ${esc(a.place)}` : ''}</div>${a.notes ? `<div class="psugg-why">${esc(a.notes)}</div>` : ''}
      <div class="psugg-actions">${(a.targets || []).map((t) => `<button data-act="cal" data-acct="${esc(t.id)}" class="go">Ajouter à ${esc(t.label)}</button>`).join('')}<button data-act="google">Google Agenda</button><button data-act="ics">Fichier .ics</button>${ignore}</div></div>`;
  }
  if (a.type === 'event_update' || a.type === 'event_delete') {
    const del = a.type === 'event_delete';
    const row = (label, from, to) => (to === undefined || to === from ? '' : `<div class="psugg-change"><span>${label}</span><s>${esc(from || '—')}</s> → <b>${esc(to || '—')}</b></div>`);
    const changes = del ? '' : row('Titre', a.current.title, a.title) + row('Début', actWhen(a.current.start), a.start && actWhen(a.start))
      + row('Fin', a.current.end ? actWhen(a.current.end) : '', a.end && actWhen(a.end)) + row('Lieu', a.current.place, a.place) + (a.notes !== undefined ? row('Notes', '…', a.notes) : '');
    return `${open}<div class="psugg-head"><span>${del ? 'Supprimer de l\'agenda' : 'Modifier l\'agenda'} · ${esc(a.current.calendar)}</span></div>
      <div class="psugg-fact"><b>${esc(a.current.title)}</b> · ${esc(actWhen(a.current.start))}</div>${changes}
      ${a.current.recurring && !a.blocked ? '<div class="psugg-why">Il se répète : seule cette fois change, pas les autres.</div>' : ''}${actBlocked(a)}
      <div class="psugg-actions">${a.blocked ? '' : `<button data-act="event" class="${del ? 'danger' : 'go'}">${del ? (a.current.recurring ? 'Supprimer cette fois' : 'Supprimer') : (a.current.recurring ? 'Modifier cette fois' : 'Modifier')}</button>`}${ignore}</div></div>`;
  }
  // le navigateur du serveur (Cortex sur la VM) : une réservation à valider, un site où te connecter toi-même
  if (a.type === 'web_booking') {
    return `${open}<div class="psugg-head"><span>Réservation · ${esc(a.site)}</span></div><b>${esc(a.what)}</b> · ${esc(new Date(a.when).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }))}
      ${a.details ? `<div class="psugg-why">${esc(a.details)}</div>` : ''}
      <div class="psugg-actions"><button data-act="web" class="go">Oui, réserve</button>${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Voir la page</a>` : ''}${ignore}</div></div>`;
  }
  if (a.type === 'site_login') {
    return `${open}<div class="psugg-head"><span>Connexion · ${esc(a.site)}</span></div><b>${esc(a.site)} : connecte-toi pour que je continue.</b>${a.reason ? `<div class="psugg-why">${esc(a.reason)}</div>` : ''}
      <div class="psugg-why">Je ne tape jamais tes mots de passe : connecte-toi dans le navigateur du serveur (Bitwarden peut remplir), puis clique « C'est fait ».</div>
      <div class="psugg-actions"><a class="go" href="/bureau${a.url ? '?url=' + encodeURIComponent(a.url) : ''}" target="_blank" rel="noopener">Ouvrir le navigateur du serveur</a><button data-act="web">C'est fait</button>${ignore}</div></div>`;
  }
  if (a.type === 'note') {
    const where = a.folder ? `${prettyPath(a.folder)}${a.newFolder ? ' (nouveau dossier)' : ''}` : 'dossier de notes';
    return `${open}<div class="psugg-head"><span>Note · ${esc(where)}</span></div>
      <input data-f="title" value="${esc(a.title)}" aria-label="Nom de la note" placeholder="Nom de la note">
      <input data-f="folder" value="${esc(a.folder)}" aria-label="Dossier de la note" placeholder="Dossier (vide : à la racine du dossier de notes)" style="margin-top:4px">
      <textarea data-f="body" class="psugg-note" aria-label="Texte de la note">${esc(a.body)}</textarea>
      ${a.renamed ? `<div class="psugg-why">Une note porte déjà ce nom : celle-ci s'appellera « ${esc(a.target.split('/').pop())} », l'autre ne change pas.</div>` : ''}
      <div class="psugg-actions"><button data-act="note" class="go">Enregistrer dans mes notes</button><button data-act="copy-note">Copier</button>${ignore}</div></div>`;
  }
  if (a.type === 'mail_tidy') {
    const who = (f) => String(f || '').replace(/<[^>]*>/, '').trim() || f;
    return `${open}<div class="psugg-head"><span>${TIDY_LABEL[a.op]} · ${a.items.length} mail${a.items.length > 1 ? 's' : ''}</span></div>
      <div class="psugg-list">${a.items.map((it) => `<label><input type="checkbox" data-mid="${esc(it.id)}" checked><span><b>${esc(who(it.from))}</b> ${esc(it.subject)}</span><time>${esc(new Date(it.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }))}</time></label>`).join('')}</div>
      ${a.op === 'trash' ? '<div class="psugg-why">La corbeille de ta boîte mail garde ces mails 30 jours.</div>' : ''}${actBlocked(a)}
      <div class="psugg-actions">${a.blocked ? '' : `<button data-act="tidy" class="${a.op === 'trash' ? 'danger' : 'go'}">${TIDY_LABEL[a.op]}</button>`}${ignore}</div></div>`;
  }
  return `${open}<div class="psugg-head"><span>${a.reply ? 'Réponse' : 'Mail'}${a.from ? ` · depuis ${esc(a.from)}` : ''}</span></div>
      ${a.reply ? `<div class="psugg-why">En réponse à ${esc(a.reply.from)} : « ${esc(a.reply.subject)} » (cité sous ton texte)</div>` : ''}
      <input data-f="to" value="${esc(a.to)}" aria-label="Destinataire" placeholder="Destinataire">
      ${a.cc ? `<input data-f="cc" value="${esc(a.cc)}" aria-label="Copie" placeholder="Copie" style="margin-top:4px">` : ''}
      <input data-f="subject" value="${esc(a.subject)}" aria-label="Objet" placeholder="Objet" style="margin-top:4px">
      <textarea data-f="body" aria-label="Texte">${esc(a.body)}</textarea>
      ${a.files?.length ? `<div class="psugg-files">${a.files.map((f) => `<span>Joint : ${esc(f.name)} · ${fmtSize(f.size)}</span>`).join('')}</div>` : ''}
      ${a.unknown?.length ? `<div class="warn">⚠ Tu n'as jamais écrit à ${esc(a.unknown.join(', '))}. Vérifie l'adresse.</div>` : ''}${actBlocked(a)}${a.autoAt ? `<div class="warn">Envoi demandé : il part dans <b data-left="${a.autoAt}">${Math.max(0, Math.ceil((a.autoAt - Date.now()) / 1000))}</b> s.</div>` : ''}${a.autoError ? `<div class="warn">L'envoi direct a échoué : ${esc(a.autoError)}</div>` : ''}
      <div class="psugg-actions">${a.autoAt ? '<button data-act="cancel-auto" class="go">Annuler l\'envoi</button>' : a.canSend ? '<button data-act="send" class="go">Envoyer</button><button data-act="draft">Brouillon</button>' : ''}<button data-act="copy">Copier</button>${ignore}</div></div>`;
}
// le compte à rebours d'un envoi direct (data-left = l'heure du départ)
setInterval(() => { for (const el of document.querySelectorAll('[data-left]')) el.textContent = String(Math.max(0, Math.ceil((Number(el.dataset.left) - Date.now()) / 1000))); }, 500);
function renderActions() {
  const box = $('#aiActions');
  // a card being edited or counting down before sending is never redrawn under the user's hands, nor one
  // they changed and left (a click on another card would put the assistant's text back)
  const touched = (c) => [...c.querySelectorAll('[data-f]')].some((f) => f.value !== f.defaultValue)
    || [...c.querySelectorAll('input[type=checkbox]')].some((x) => x.checked !== x.defaultChecked);
  const busy = new Set([...box.querySelectorAll('[data-aid]')].filter((c) => c.dataset.sending || c.contains(document.activeElement) || touched(c)).map((c) => c.dataset.aid));
  box.classList.toggle('hidden', !aiActions.length);
  const keep = new Map([...box.querySelectorAll('[data-aid]')].filter((c) => busy.has(c.dataset.aid) && aiActions.some((a) => a.id === c.dataset.aid)).map((c) => [c.dataset.aid, c]));
  const next = document.createElement('div');
  // several changes of the agenda (the times of a season's matches…): one click may validate them all
  const ready = aiActions.filter((a) => a.type === 'event_update' && !a.blocked);
  const allBar = ready.length > 1 || aiAllBusy ? `<div class="psugg"><div class="psugg-head"><span>Agenda · ${aiAllBusy ? 'modification en cours' : `${ready.length} changements prêts`}</span></div>
    <div class="psugg-why">Vérifie les cartes ci-dessous, puis valide-les une par une ou toutes d'un coup.</div>
    <div class="psugg-actions"><button data-act-all="event_update" class="go"${aiAllBusy ? ' disabled' : ''}>${aiAllBusy ? 'Modification…' : `Tout modifier (${ready.length})`}</button></div></div>` : '';
  next.innerHTML = allBar + aiActions.map(actionCard).join('');
  for (const card of [...next.children]) if (keep.has(card.dataset.aid)) card.replaceWith(keep.get(card.dataset.aid));
  // a card that goes away (another conversation, a new one, the card done elsewhere) never sends afterwards
  for (const card of box.querySelectorAll('[data-aid]')) if (![...keep.values()].includes(card)) stopSending(card);
  box.replaceChildren(...next.children);
}
function onActionsEvent(msg) { if (msg.chatId === aiState.chatId) { aiActions = msg.actions || []; renderActions(); } }
// a countdown stopped: nothing leaves
function stopSending(card) { clearInterval(card._tick); delete card.dataset.sending; }
// « Envoyer » leaves a few seconds to cancel, then sends; a recipient never written to asks for one more click.
// The mail leaves only while its card is still on screen: gone (another conversation opened, the panel closed),
// the countdown stops and nothing is sent.
function sendMailCard(card, a, b, confirmUnknown = false) {
  const field = (f) => card.querySelector(`[data-f="${f}"]`)?.value;
  const reset = () => { clearInterval(card._tick); delete card.dataset.sending; b.textContent = 'Envoyer'; b.classList.remove('wait'); };
  if (card.dataset.sending) { reset(); return; }
  let left = SEND_DELAY;
  card.dataset.sending = '1';
  b.classList.add('wait');
  const show = () => { b.textContent = `Annuler (${left} s)`; };
  show();
  card._tick = setInterval(async () => {
    if (!card.isConnected || !card.getClientRects().length) { reset(); return; }
    if (--left > 0) return show();
    clearInterval(card._tick);
    b.textContent = 'Envoi…';
    b.disabled = true;
    try {
      const r = await api('/api/actions/send', { method: 'POST', body: { id: a.id, to: field('to'), cc: field('cc'), subject: field('subject'), body: field('body'), confirmUnknown } });
      delete card.dataset.sending;
      toast(`Mail envoyé à ${r.to}`, 4000);
      renderActions();
    } catch (err) {
      b.disabled = false;
      reset();
      if (err.status === 409) { b.textContent = 'Confirmer l\'envoi'; b.dataset.confirm = '1'; }
      toastError(err);
    }
  }, 1000);
}
$('#aiActions').addEventListener('click', async (e) => {
  const all = e.target.closest('button[data-act-all]');
  if (all) {
    if (aiAllBusy) return;
    aiAllBusy = true;
    all.disabled = true;
    all.textContent = 'Modification…';
    let done = 0;
    const failed = [];
    try {
      for (const a of aiActions.filter((x) => x.type === 'event_update' && !x.blocked)) {
        if (eventSent.has(a.id)) continue; // already sent by its own button
        eventSent.add(a.id);
        try { await api('/api/actions/event', { method: 'POST', body: { id: a.id } }); done++; } catch (err) { eventSent.delete(a.id); failed.push(`« ${a.current.title} » : ${err.message}`); }
      }
    } finally { aiAllBusy = false; }
    toast(failed.length ? `${done} modifié${done > 1 ? 's' : ''}, ${failed.length} en échec. ${failed[0]}` : `${done} événement${done > 1 ? 's' : ''} modifié${done > 1 ? 's' : ''}`, failed.length ? 9000 : 3500);
    renderActions(); // what failed is still there, with the bar to try again
    return;
  }
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const card = b.closest('[data-aid]');
  const a = aiActions.find((x) => x.id === card.dataset.aid);
  if (!a) return;
  const field = (f) => card.querySelector(`[data-f="${f}"]`)?.value;
  const act = b.dataset.act;
  if (aiAllBusy && a.type === 'event_update') return; // « Tout modifier » is already writing it
  // « Brouillon » or « Ignorer » during the countdown: the mail must not leave afterwards
  if (card.dataset.sending && (act === 'draft' || act === 'dismiss')) { clearInterval(card._tick); delete card.dataset.sending; }
  try {
    if (act === 'google') window.open(a.google, '_blank', 'noopener');
    else if (act === 'ics') {
      const r = await api('/api/actions/ics?id=' + encodeURIComponent(a.id));
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([r.ics], { type: 'text/calendar' }));
      link.download = (r.name || 'evenement').replace(/[\\/:*?"<>|]/g, '').slice(0, 60) + '.ics';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    } else if (act === 'copy') {
      await navigator.clipboard.writeText(`À : ${field('to')}\nObjet : ${field('subject')}\n\n${field('body')}`);
      toast('Copié');
    } else if (act === 'send') sendMailCard(card, a, b, b.dataset.confirm === '1');
    else if (act === 'cancel-auto') { // l'envoi direct arrêté : la carte reste, à valider au doigt
      b.disabled = true;
      await api('/api/actions/cancel-send', { method: 'POST', body: { id: a.id } });
      toast('Envoi annulé : le mail attend sur la carte.');
    } else if (act === 'note') {
      b.disabled = true;
      const r = await api('/api/actions/note', { method: 'POST', body: { id: a.id, title: field('title'), folder: field('folder'), body: field('body') } });
      await loadNotes();
      const name = r.id.split('/').pop();
      toast(`Note « ${name} » enregistrée${r.renamed ? ' (sous ce nom : le sien était déjà pris)' : ''}.`, 7000, { label: 'Ouvrir', run: () => openNote(r.id, { pin: true }) });
    } else if (act === 'copy-note') {
      await navigator.clipboard.writeText(field('body'));
      toast('Copié');
    } else if (act === 'draft') {
      b.disabled = true;
      const r = await api('/api/actions/draft', { method: 'POST', body: { id: a.id, to: field('to'), cc: field('cc'), subject: field('subject'), body: field('body') } });
      toast(`Brouillon enregistré dans « ${r.box} » : il t'attend dans ta boîte mail`, 4500);
    } else if (act === 'tidy') {
      b.disabled = true;
      const only = [...card.querySelectorAll('input[data-mid]:checked')].map((i) => i.dataset.mid);
      const r = await api('/api/actions/tidy', { method: 'POST', body: { id: a.id, only } });
      toast(`${TIDY_LABEL[a.op]} : ${r.done} mail${r.done > 1 ? 's' : ''}`, 4000);
    } else if (act === 'cal' || act === 'event') {
      if (eventSent.has(a.id)) return;
      b.disabled = true;
      eventSent.add(a.id);
      await api('/api/actions/event', { method: 'POST', body: { id: a.id, accountId: b.dataset.acct } });
      toast(a.type === 'event' ? 'Ajouté à ton agenda' : a.type === 'event_delete' ? 'Événement supprimé' : 'Événement modifié', 3500);
    } else if (act === 'web') { // réservation validée, connexion faite : l'assistant reprend
      b.disabled = true;
      const r = await api('/api/actions/web', { method: 'POST', body: { id: a.id } });
      if (r.resume) askAssistant(r.resume);
    } else if (act === 'dismiss') {
      clearInterval(card._tick);
      delete card.dataset.sending;
      await api('/api/actions/dismiss', { method: 'POST', body: { id: a.id } });
    }
  } catch (err) { eventSent.delete(a.id); b.disabled = false; toastError(err); }
});

function onProfileEvent(suggestions, sorts, sorting) {
  if (sorting !== undefined) profileState.sorting = sorting;
  if (sorts) profileState.sorts = sorts;
  const before = profileState.suggestions.length;
  profileState.suggestions = suggestions || [];
  renderProfileSuggestions();
  if (profileState.suggestions.length > before && $('#rpAI').classList.contains('hidden') && screenState.name !== 'pending') toast("Claude propose d'ajouter quelque chose à ton profil", 6000, { label: 'Voir', run: () => goScreen('pending') });
}

// ---------- what the mails held besides facts (lib/mail-actions.js): appointments and tasks to add ----------
const mailCards = { pending: [], writable: [], chosen: null };
const localInput = (iso) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
function mailWhen(c) {
  if (c.type === 'task') return c.due ? 'avant le ' + new Date(c.due + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : 'sans date';
  if (c.allDay) return new Date(c.start + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) + " · pas d'heure dans le mail (9 h par défaut)";
  const s = new Date(c.start); const e = c.end ? new Date(c.end) : null;
  return s.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + (e ? ' → ' + e.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
}
function renderMailCards() {
  renderSort();
  mailFound(); // the line under the mail itself (public/app/mails.js)
  const box = $('#aiMailSugg');
  const list = mailCards.pending;
  box.classList.toggle('hidden', !list.length);
  box.innerHTML = list.map((c) => `<div class="psugg" data-mcid="${esc(c.id)}">
    <div class="psugg-head"><span>${c.type === 'task' ? 'Ajouter à tes tâches' : 'Ajouter à ton agenda'}${c.why ? ' · ' + esc(c.why) : ''}</span></div>
    <div class="psugg-fact"><b>${esc(c.title || c.text)}</b><br>${esc(mailWhen(c))}${c.place ? ' · ' + esc(c.place) : ''}</div>
    ${c.subject ? `<div class="psugg-why">tiré du mail « ${esc(c.subject)} »</div>` : ''}
    ${c.type === 'event' && !mailCards.chosen && mailCards.writable.length > 1 ? `<label class="psugg-why">Agenda : <select data-mcal>${mailCards.writable.map((w, i) => `<option value="${i}">${esc(w.label === w.of ? w.label : `${w.label} (${w.of})`)}</option>`).join('')}</select></label>` : ''}
    <div class="psugg-actions"><button data-mact="accept">Ajouter</button><button data-mact="edit">Modifier</button><button data-mact="dismiss">Ignorer</button></div></div>`).join('');
}
async function loadMailCards() {
  try { const r = await api('/api/mail-actions'); Object.assign(mailCards, { pending: r.pending || [], writable: r.writable || [], chosen: r.chosen || null }); renderMailCards(); } catch { /* older server */ }
}
async function onMailActionsEvent(msg) {
  const before = mailCards.pending.length;
  mailCards.pending = msg.pending || [];
  renderMailCards();
  if (msg.added && msg.added.length) {
    const { history } = await api('/api/mail-actions').catch(() => ({ history: [] }));
    for (const label of msg.added) {
      const d = (history || []).find((x) => x.label === label);
      toast(`Lu dans un mail : ${label}`, 8000, d && d.undo ? { label: 'Annuler', run: async () => { try { await api('/api/mail-actions/undo', { method: 'POST', body: { id: d.id } }); toast('Annulé', 2500); } catch (err) { toastError(err); } } } : null);
    }
  }
  if (mailCards.pending.length > before && $('#rpAI').classList.contains('hidden') && screenState.name !== 'pending') toast('Cortex a trouvé un rendez-vous ou une tâche dans tes mails', 6000, { label: 'Voir', run: () => goScreen('pending') });
}
$('#aiMailSugg').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-mact]');
  if (!b) return;
  const card = b.closest('.psugg');
  const c = mailCards.pending.find((x) => x.id === card.dataset.mcid);
  if (!c) return;
  if (b.dataset.mact === 'edit') {
    const box = card.querySelector('.psugg-fact');
    if (box.querySelector('input')) return;
    box.innerHTML = c.type === 'task'
      ? `<input data-f="text" value="${esc(c.text)}" aria-label="Tâche"><input data-f="due" type="date" value="${esc(c.due || '')}" aria-label="Échéance">`
      : `<input data-f="title" value="${esc(c.title)}" aria-label="Titre"><input data-f="start" type="datetime-local" value="${c.allDay ? c.start + 'T09:00' : localInput(c.start)}" aria-label="Début"><input data-f="end" type="datetime-local" value="${c.allDay ? c.start + 'T10:00' : c.end ? localInput(c.end) : ''}" aria-label="Fin"><input data-f="place" value="${esc(c.place || '')}" aria-label="Lieu" placeholder="Lieu">`;
    box.querySelector('input').focus();
    return;
  }
  b.disabled = true;
  try {
    if (b.dataset.mact === 'dismiss') { await api('/api/mail-actions/dismiss', { method: 'POST', body: { id: c.id } }); return; }
    const changes = {};
    card.querySelectorAll('[data-f]').forEach((i) => { changes[i.dataset.f] = i.value; });
    const pick = card.querySelector('[data-mcal]');
    const w = pick ? mailCards.writable[Number(pick.value)] : null;
    const r = await api('/api/mail-actions/accept', { method: 'POST', body: { id: c.id, changes, ...(w ? { accountId: w.account, calendarId: w.id } : {}) } });
    toast(r.done.label, 4000, r.done.undo ? { label: 'Annuler', run: () => api('/api/mail-actions/undo', { method: 'POST', body: { id: r.done.id } }).then(() => toast('Annulé', 2500), toastError) } : null);
  } catch (err) { b.disabled = false; toastError(err); }
});
setTimeout(loadMailCards, 0);
