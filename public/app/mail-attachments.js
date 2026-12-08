/* Cortex page — a mail's attachments, a mail or an event shown.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------- a mail's attachments: listed by the sync, fetched from the mailbox at the click ----------
const ATT_MIME = {
  'application/pdf': '.pdf', 'text/plain': '.txt', 'text/csv': '.csv', 'text/html': '.html', 'text/markdown': '.md',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx', 'application/vnd.oasis.opendocument.text': '.odt',
  'application/vnd.oasis.opendocument.spreadsheet': '.ods', 'application/vnd.oasis.opendocument.presentation': '.odp', 'application/json': '.json',
};
const ATT_KNOWN = /^\.(pdf|docx|xlsx|pptx|odt|ods|odp|txt|csv|md|json|html?)$/; // as lib/docs.js READABLE_EXT
// the same rule as lib/docs.js attachmentExt: the end of the name when Cortex knows it, else the MIME type
const attExt = (a) => {
  const e = ((/\.[^./\\]+$/.exec(a.name) || [])[0] || '').toLowerCase();
  return ATT_KNOWN.test(e) ? e : ATT_MIME[String(a.type || '').toLowerCase()] || e;
};
const ATT_KINDS = { '.pdf': 'PDF', '.docx': 'Word', '.xlsx': 'Excel', '.pptx': 'PowerPoint', '.odt': 'LibreOffice', '.ods': 'LibreOffice', '.odp': 'LibreOffice', '.txt': 'Texte', '.csv': 'CSV', '.md': 'Markdown', '.zip': 'Archive', '.ics': 'Invitation' };
const attKind = (a) => ATT_KINDS[attExt(a)] || (/^image\//.test(a.type) ? 'Image' : /^\.[a-z0-9]{1,6}$/.test(attExt(a)) ? attExt(a).slice(1).toUpperCase() : 'Fichier');
const canReadAtt = (a) => ATT_KNOWN.test(attExt(a)) || /^text\//.test(a.type);
const canKeepAtt = (a) => /^\.(pdf|docx|xlsx|pptx|odt|ods|odp|txt|csv|md)$/.test(attExt(a)); // as lib/accounts.js attachmentSave
const attTexts = new Map(); // « mail id|n » → what « Lire » returned, for this session only (never on the disk)
function wireAttachments(note) {
  const list = $('#docBody .mail-att');
  const out = $('#attText');
  const here = () => state.current?.id === note.id && out.isConnected;
  const show = (n, r) => {
    out.classList.remove('hidden');
    out.innerHTML = `<div class="mail-att-title">${icon('clip')}<b>${esc(r.name)}</b><button type="button" class="btn-ghost small" data-att-close>Fermer</button></div>`
      + (r.note ? `<i>${esc(r.note)}</i>\n\n` : '') + esc(r.text || '') + (r.truncated ? '\n\n<i>Texte coupé ici : la fin est trop longue pour être affichée.</i>' : '');
    list.querySelectorAll('.mail-att-row').forEach((row) => row.classList.toggle('on', row.dataset.n === String(n)));
  };
  out.addEventListener('click', (e) => {
    if (!e.target.closest('[data-att-close]')) return;
    out.classList.add('hidden');
    list.querySelectorAll('.mail-att-row.on').forEach((row) => row.classList.remove('on'));
  });
  list.addEventListener('click', async (e) => {
    const row = e.target.closest('.mail-att-row');
    const btn = e.target.closest('button');
    if (!row || !btn || btn.disabled) return;
    const n = Number(row.dataset.n);
    const att = note.mail.att[n];
    const label = btn.innerHTML;
    if (btn.matches('[data-att-read]')) {
      const key = note.id + '|' + n;
      if (attTexts.has(key)) return show(n, attTexts.get(key));
      btn.disabled = true;
      btn.textContent = 'Lecture…';
      try {
        const r = await api('/api/mail/attachment/read', { method: 'POST', body: { id: note.id, n } });
        attTexts.set(key, r);
        if (attTexts.size > 20) attTexts.delete(attTexts.keys().next().value);
        if (here()) show(n, r);
      } catch (err) {
        if (here()) show(n, { name: att.name, note: err.message });
      } finally { btn.disabled = false; btn.innerHTML = label; }
    } else if (btn.matches('[data-att-save]')) {
      btn.disabled = true;
      btn.textContent = 'Rangement…';
      try {
        const r = await api('/api/mail/attachment/save', { method: 'POST', body: { id: note.id, n } });
        await loadNotes();
        const name = r.id.split('/').pop();
        toast(`« ${name} » est rangée dans ${r.folder}${r.renamed ? ' (sous ce nom : le sien était déjà pris)' : ''}.`, 7000, { label: 'Ouvrir', run: () => openNote(r.id, { pin: true }) });
        btn.textContent = 'Rangée dans tes notes';
      } catch (err) {
        toastError(err, null, 'Pas rangée : ');
        btn.disabled = false; btn.innerHTML = label;
      }
    }
  });
}
function showItem(note) {
  $('#docPane').classList.remove('hidden');
  $('#docHistory').classList.add('hidden');
  $('#docExport').classList.add('hidden');
  $('#docEditor').classList.add('hidden');
  $('#docBanner').classList.add('hidden');
  $('#docBody').classList.remove('hidden');
  $('#docOpen').classList.add('hidden');
  $('#docReveal').classList.add('hidden');
  const body = $('#docBody');
  body.className = 'doc-body';
  const row = (k, v) => (v ? `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>` : '');
  if (note.kind === 'remote') {
    const r = note.remote || {};
    $('#docInfo').innerHTML = `<b>Sur un autre PC</b> · ${esc(r.machine || '')}`;
    const text = note.content.split('\n\n').slice(1).join('\n\n');
    body.innerHTML = `<dl class="mail-head">${row('PC', r.machine)}${row('Chemin', r.path)}${row('Modifié', note.mtime ? new Date(note.mtime).toLocaleDateString('fr-FR', { dateStyle: 'long' }) : '')}${row('Liste publiée', r.seen ? new Date(r.seen).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '')}</dl>
      <div class="mail-body">${text ? esc(text) + '…' : `<i>Ce fichier n'est pas sur ce PC. Ouvre-le depuis « ${esc(r.machine || 'l\'autre PC')} ».</i>`}</div>`;
  } else if (note.kind === 'drive') {
    const d = { ...note.drive };
    if (!/^https:\/\/(drive|docs)\.google\.com\//.test(d.link || '')) d.link = '';
    $('#docInfo').innerHTML = `<b>Google Drive</b> · ${esc(d.account || '')}${d.shared ? ' · partagé avec toi' : ''}`;
    body.innerHTML = `<dl class="mail-head">${row('Type', d.type)}${row('Propriétaire', d.owner)}${row('Partagé par', d.shared ? d.sharedBy : '')}${row('Dossier', d.folder)}${row('Modifié', d.modified ? new Date(d.modified).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' }) : '')}${row('Taille', d.size ? fmtSize(d.size) : '')}</dl>
      <div class="drive-act"><button type="button" class="btn-primary" id="driveRead">Lire le contenu</button>${d.link ? '<button type="button" class="btn-ghost" id="driveOpen">Ouvrir dans Google Drive</button>' : ''}</div>
      <div class="mail-body" id="driveText"><i>Le contenu de ce fichier n'est pas dans Cortex : il se lit chez Google, quand tu le demandes.</i></div>`;
    const show = (r) => {
      $('#driveText').innerHTML = (r.note ? `<i>${esc(r.note)}</i>\n\n` : '') + (esc(r.text) || (r.note ? '' : '<i>(aucun texte dans ce fichier)</i>')) + (r.truncated ? '\n\n<i>Texte coupé : la suite se lit dans Google Drive.</i>' : '');
      $('#driveRead').textContent = 'Relire';
    };
    if (driveTexts.has(note.id)) show(driveTexts.get(note.id)); // read earlier in this session: kept in memory only
    if (d.link) $('#driveOpen').onclick = () => (desktop ? desktop.openExternal(d.link) : window.open(d.link, '_blank', 'noopener'));
    $('#driveRead').onclick = async () => {
      const btn = $('#driveRead');
      btn.disabled = true;
      btn.textContent = 'Lecture…';
      try {
        const r = await api('/api/drive/read', { method: 'POST', body: { id: note.id } });
        driveTexts.set(note.id, r);
        if (driveTexts.size > 20) driveTexts.delete(driveTexts.keys().next().value);
        if (state.current?.id === note.id && $('#driveText')) show(r);
      } catch (err) {
        if (state.current?.id === note.id && $('#driveText')) { $('#driveText').innerHTML = `<i>${esc(err.message)}</i>`; btn.textContent = 'Lire le contenu'; }
      } finally { btn.disabled = false; }
    };
  } else if (note.kind === 'mail') {
    const m = note.mail || {};
    $('#docInfo').innerHTML = `<b>Mail</b> · ${esc(m.account || '')} · ${esc(new Date(m.date).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }))}`;
    const text = note.content.split('\n\n').slice(1).join('\n\n'); // after the header lines
    const att = m.att || [];
    body.innerHTML = `<dl class="mail-head">${row('De', m.from)}${row('À', m.to)}${row('Date', new Date(m.date).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' }))}${row('Libellés', (m.labels || []).join(', '))}</dl>
      ${att.length ? `<div class="mail-att" aria-label="Pièces jointes">${att.map((a, n) => `<div class="mail-att-row" data-n="${n}">${icon('clip')}<div class="mail-att-text"><b title="${esc(a.name)}">${esc(a.name)}</b><small>${esc(attKind(a))} · ${fmtSize(a.size || 0)}</small></div>
        ${canReadAtt(a) ? '<button type="button" class="btn-ghost small" data-att-read>Lire</button>' : ''}${canKeepAtt(a) ? `<button type="button" class="btn-ghost small" data-att-save>${icon('note')}Ranger dans mes notes</button>` : ''}</div>`).join('')}</div>
      <div class="mail-body mail-att-body hidden" id="attText"></div>` : ''}
      <div class="mail-body">${esc(text) || '<i>(pas de texte)</i>'}</div>`;
    if (att.length) wireAttachments(note);
  } else {
    const ev = note.event || {};
    $('#docInfo').innerHTML = `<b>Événement</b> · ${esc(ev.calendar || '')}`;
    const s = new Date(ev.start);
    const when = ev.allDay ? s.toLocaleDateString('fr-FR', { dateStyle: 'full' }) + ' (journée)' : s.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' }) + (ev.end ? ' → ' + new Date(ev.end).toLocaleTimeString('fr-FR', { timeStyle: 'short' }) : '');
    const desc = note.content.split('\n\n').slice(1).join('\n\n');
    body.innerHTML = `<dl class="mail-head">${row('Quand', when)}${row('Où', ev.location)}${row('Agenda', ev.calendar)}</dl><div class="mail-body">${esc(desc)}</div>`;
  }
  body.scrollTop = 0;
  $('#sbWords').textContent = '';
}
