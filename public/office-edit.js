/* Cortex: Excel and PowerPoint files edited in ONLYOFFICE.
   The editor is not Cortex's code. It is downloaded once, when the user asks for it (lib/onlyoffice.js), and runs in a
   frame on another origin of this PC that sees neither the notes nor the network. This page gives it the bytes of the
   open file and takes them back to save: PUT /api/office keeps the versions and refuses a file changed on the disk.
   Uses the globals of the page (public/app/, loaded before): $, api, toast, state, pvState, bufToB64, fetchDocBytes, setDocSave, showDoc, hideDocPreviewFrame. */
(() => {
  const TAG = 'cortex-oo-1'; // the messages of editor/onlyoffice/cortex-oo.mjs
  const TYPES = ['xlsx', 'pptx'];
  const APP = { xlsx: 'Excel', pptx: 'PowerPoint' };
  const AUTOSAVE_MS = 30000;
  const st = {
    info: null, // GET /api/onlyoffice: { available, reason, installed, installing, percent, editorUrl, source }
    id: null, // the file in the editor
    ext: '',
    frame: null,
    origin: '', // the editor's origin: the only one whose messages are read
    gen: 0, // the latest opening: an older one that answers late is dropped
    ready: false, // the page of the frame is loaded
    loading: false, // the file is being opened
    opened: false,
    dirty: false, // edits not written yet
    edits: 0, // « modified » told by the editor: an edit made during a save keeps the file dirty
    saving: null, // the promise of the save in progress
    mtime: 0, // of the file as read or written by this page
    diskChanged: false, // changed on the disk while edits wait here: asked at the next save
    claudeBusy: false,
    seq: 0,
    waits: new Map(), // req -> { answer, resolve, reject, timer }
    onReady: null,
    timer: null, // autosave
    pending: null, // the file to open once the editor is installed
    lastAsk: 0, // the last save asked from inside the editor
  };
  const nameOf = (id) => String(id || '').split('/').pop();
  const fileName = (id, ext) => nameOf(id) + (nameOf(id).toLowerCase().endsWith('.' + ext) ? '' : '.' + ext);

  // ---------- the frame ----------
  const post = (msg, transfer = []) => { try { st.frame?.contentWindow?.postMessage({ cortexOO: TAG, ...msg }, st.origin, transfer); } catch { /* the frame is gone */ } };
  function ask(msg, answer, ms, transfer = []) {
    return new Promise((resolve, reject) => {
      const req = ++st.seq;
      const timer = setTimeout(() => { st.waits.delete(req); reject(new Error("l'éditeur ne répond pas")); }, ms);
      st.waits.set(req, { answer, resolve, reject, timer });
      post({ ...msg, req }, transfer);
    });
  }
  function failWaits(message) {
    for (const [req, w] of st.waits) { clearTimeout(w.timer); w.reject(new Error(message)); st.waits.delete(req); }
  }
  window.addEventListener('message', (ev) => {
    if (!st.frame || ev.origin !== st.origin || ev.source !== st.frame.contentWindow) return;
    const m = ev.data;
    if (!m || m.cortexOO !== TAG) return;
    if (m.type === 'ready') { st.ready = true; st.onReady?.(); return; }
    if (m.type === 'dirty') return onDirty(Boolean(m.dirty));
    if (m.type === 'save') { // Ctrl+S in the editor; at most one a second, whatever the frame sends
      const now = Date.now();
      if (st.opened && !st.claudeBusy && now - st.lastAsk > 1000) { st.lastAsk = now; save({ force: true }); }
      return;
    }
    if (m.type === 'blocked') { console.warn("Cortex : l'éditeur a demandé une adresse interdite", m.directive, m.uri); return; }
    if (m.type === 'log') return;
    const w = m.req != null ? st.waits.get(m.req) : null;
    if (m.type === 'error') {
      if (w) { clearTimeout(w.timer); st.waits.delete(m.req); w.reject(new Error(m.message || 'erreur')); } else if (st.loading) failWaits(m.message || 'erreur');
      return;
    }
    if (w && w.answer === m.type) { clearTimeout(w.timer); st.waits.delete(m.req); w.resolve(m); }
  });

  // ---------- what the bar shows ----------
  function toolbar(note = state.current?.data) {
    const here = Boolean(note && note.kind === 'doc' && TYPES.includes(note.docType));
    const editing = here && st.id === note.id;
    const edit = $('#docEdit');
    edit.classList.toggle('hidden', !here || editing || note.textStatus === 'cloud' || st.info?.available === false);
    // a workbook is already typed in, in its grid: this button is its full editor (charts, formatting)
    edit.textContent = st.info?.installing ? `Installation de l'éditeur… ${st.info.percent || 0} %` : here && note.docType === 'xlsx' ? 'Éditeur complet' : 'Modifier';
    edit.title = here && note.docType === 'xlsx' ? "Ouvrir ce classeur dans l'éditeur complet : graphiques, mise en forme, lignes et colonnes" : 'Modifier ce fichier dans Cortex';
    $('#docView').classList.toggle('hidden', !here || note.docType !== 'xlsx' || editing || note.textStatus === 'cloud');
    for (const sel of ['#docSaveNow', '#docEditDone', '#docEditAbout']) $(sel).classList.toggle('hidden', !editing);
    $('#docSaveNow').disabled = !editing || !st.opened || st.claudeBusy;
  }
  const wait = (text) => {
    const box = $('#docOffice');
    let el = box.querySelector('.oo-wait');
    if (!text) { el?.remove(); return; }
    if (!el) { el = document.createElement('div'); el.className = 'oo-wait'; el.setAttribute('role', 'status'); box.appendChild(el); }
    el.textContent = text;
  };

  // ---------- opening ----------
  const refresh = async () => { st.info = await api('/api/onlyoffice'); return st.info; };
  async function start(note = state.current?.data) {
    if (!note || st.id || st.loading) return;
    await window.SheetGrid?.settle(); // what was typed in the grid is in the file the editor opens
    let info;
    try { info = await refresh(); } catch (e) { toast("L'éditeur est indisponible : " + e.message, 4500); return; }
    toolbar();
    if (!info.available) { toast(info.reason || "L'éditeur est indisponible", 5000); return; }
    if (!info.installed) { st.pending = note.id; showModal(); return; }
    return mount(note, info);
  }
  async function mount(note, info) {
    const gen = ++st.gen;
    Object.assign(st, { id: note.id, ext: note.docType, origin: new URL(info.editorUrl).origin, ready: false, loading: true, opened: false, dirty: false, edits: 0, mtime: 0, diskChanged: false, claudeBusy: false, pending: null });
    hideDocPreviewFrame();
    window.SheetGrid?.hide();
    pvState.gen++; // the preview is made again when the editor closes
    Object.assign(pvState, { mtime: 0, mode: null, notice: '' });
    $('#docBody').classList.add('hidden');
    $('#docPreviewBanner').classList.add('hidden');
    $('#docEditor').classList.add('hidden');
    setDocSave('');
    const box = $('#docOffice');
    box.innerHTML = '';
    box.classList.remove('hidden');
    wait("Ouverture dans l'éditeur…");
    const f = document.createElement('iframe');
    f.className = 'oo-frame';
    f.title = 'Éditeur : ' + nameOf(note.id);
    // its own origin, and nothing more: no pop-up, no navigation of this page, no form sent anywhere
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-modals allow-downloads');
    f.setAttribute('allow', 'clipboard-read; clipboard-write');
    f.referrerPolicy = 'no-referrer';
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("l'éditeur ne démarre pas")), 30000);
      st.onReady = () => { clearTimeout(timer); resolve(); };
    });
    f.src = info.editorUrl + '/host.html?parent=' + encodeURIComponent(location.origin);
    box.appendChild(f);
    st.frame = f;
    toolbar();
    try {
      await ready;
      if (gen !== st.gen) return;
      await load(gen);
      if (gen !== st.gen) return;
      f.focus();
    } catch (e) {
      if (gen !== st.gen) return;
      drop();
      toast("Impossible d'ouvrir ce fichier dans l'éditeur : " + e.message, 5500);
      if (state.current?.id === note.id) showDoc(state.current.data);
    }
  }
  // the file of the disk goes into the editor (first opening, or changed elsewhere with nothing to lose here)
  async function load(gen) {
    const id = st.id;
    st.loading = true;
    toolbar();
    const file = await fetchDocBytes(id);
    if (gen !== st.gen) return;
    await ask({ type: 'open', name: fileName(id, st.ext), ext: st.ext, bytes: file.bytes }, 'opened', 120000, [file.bytes]);
    if (gen !== st.gen) return;
    clearTimeout(st.timer);
    Object.assign(st, { loading: false, opened: true, dirty: false, mtime: file.mtime, diskChanged: false });
    wait('');
    setDocSave('');
    if (st.claudeBusy) post({ type: 'readonly', on: true });
    toolbar();
  }

  // ---------- saving ----------
  function onDirty(dirty) {
    if (!st.opened || st.claudeBusy) return;
    if (!dirty) { if (!st.saving && !st.diskChanged) { st.dirty = false; setDocSave(''); } return; }
    st.dirty = true;
    window.keepTab?.(st.id); // edited: its tab is no longer a preview
    st.edits++;
    setDocSave('dirty');
    clearTimeout(st.timer);
    st.timer = setTimeout(() => save({ typing: true }), AUTOSAVE_MS);
  }
  // true when nothing is left to write. typing: an automatic save (it never decides a conflict by itself)
  function save(opts = {}) {
    const again = (written) => (written && st.dirty && st.opened ? save({ ...opts, force: false }) : written);
    if (st.saving) return st.saving.then(again);
    if (!st.id || !st.opened) return Promise.resolve(true);
    if (!st.dirty && !opts.force) return Promise.resolve(true);
    if (!st.dirty) { // asked by the user with nothing known to write: the editor may be about to say « modified »
      return new Promise((r) => setTimeout(r, 600)).then(() => { if (st.dirty) return save(opts); if (st.opened) setDocSave('saved'); return true; });
    }
    st.saving = write(opts).finally(() => { st.saving = null; toolbar(); });
    return st.saving.then(again); // edited during the save: written too
  }
  // true: written (what was edited meanwhile is still dirty); false: not written, and why is on the screen
  // data: the file already taken from the editor (a save refused for a conflict, tried again over the disk's version)
  async function write({ typing = false, base = st.mtime, data = null } = {}) {
    const id = st.id;
    const edits = st.edits;
    clearTimeout(st.timer);
    setDocSave('saving');
    try {
      if (!data) data = await bufToB64((await ask({ type: 'export' }, 'exported', 180000)).bytes);
      const r = await api('/api/office', { method: 'PUT', body: { id, data, typing, baseMtime: base } });
      if (st.id !== id) return true;
      Object.assign(st, { mtime: r.mtime, diskChanged: false });
      if (st.edits === edits) st.dirty = false; // else: edited during the save, still to write
      setDocSave(st.dirty ? 'dirty' : 'saved');
      return true;
    } catch (e) {
      if (st.id !== id) return false;
      st.dirty = true; // the editor thinks its export was a save: it was not written
      if (e.status === 409 && e.data?.conflict) {
        st.diskChanged = true;
        setDocSave('dirty');
        if (typing) { toast(`« ${nameOf(id)} » a changé sur le disque : enregistre pour choisir quelle version garder`, 6000); return false; }
        const mine = confirm(`« ${nameOf(id)} » a changé sur le disque (${APP[st.ext]}, OneDrive ou un autre PC) pendant que tu le modifiais.\n\nOK : enregistrer ta version. Celle du disque reste dans l'historique.\nAnnuler : ne rien écrire pour l'instant.`);
        if (mine && st.id === id) return write({ typing: false, base: e.data.mtime, data: st.edits === edits ? data : null });
        return false;
      }
      setDocSave('error');
      toast(e.status === 423 ? e.message : "Erreur d'enregistrement : " + e.message, 5000);
      return false;
    }
  }

  // ---------- leaving ----------
  // the frame goes, with what was not written (after leave(), or the file was deleted)
  function drop() {
    if (!st.id && !st.frame) return;
    st.gen++;
    clearTimeout(st.timer);
    post({ type: 'close' });
    failWaits('éditeur fermé');
    const box = $('#docOffice');
    box.innerHTML = '';
    box.classList.add('hidden');
    Object.assign(st, { id: null, ext: '', frame: null, origin: '', ready: false, loading: false, opened: false, dirty: false, saving: null, diskChanged: false, claudeBusy: false, onReady: null });
    setDocSave('');
    toolbar();
  }
  // before another note: edits are written first. false: not written and the user stays
  async function leave() {
    if (!st.id) return true;
    if (st.opened && (st.dirty || st.saving)) {
      const ok = await save();
      if (!ok && st.id && st.dirty && !confirm(`« ${nameOf(st.id)} » n'a pas pu être enregistré.\n\nQuitter sans enregistrer ? Tes dernières modifications seront perdues.\nAnnuler pour rester sur le fichier.`)) return false;
    }
    drop();
    return true;
  }
  // « Fermer l'éditeur »: back to the preview of the file as it is now
  async function done() {
    const id = st.id;
    if (!await leave()) return;
    if (state.current?.id !== id) return;
    try { state.current.data = await api('/api/note?id=' + encodeURIComponent(id)); } catch { /* shown as it was */ }
    showDoc(state.current.data);
  }

  // ---------- the file changes elsewhere (the assistant, Excel, a sync, a version restored) ----------
  async function onDiskChange(note) {
    if (!st.opened || note.id !== st.id) return;
    if (st.saving) await st.saving;
    if (!st.opened || note.id !== st.id || note.mtime === st.mtime) return; // written by this page
    if (note.textStatus === 'cloud' || note.textStatus === 'pending') return; // pending: another « change » follows
    if (st.dirty) { st.diskChanged = true; return; } // asked at the next save
    if (st.claudeBusy) return; // reloaded when the assistant is done
    try { await load(st.gen); toast('Fichier mis à jour depuis le disque'); } catch (e) { toast('Rechargement impossible : ' + e.message, 4000); }
  }
  // the assistant edits the file of the disk: what is here is written first, then the editor only shows
  async function claudeStart() {
    if (!st.opened) return false;
    if (st.dirty) await save();
    if (!st.opened) return false;
    st.claudeBusy = true;
    post({ type: 'readonly', on: true });
    $('#docBanner').classList.remove('hidden');
    toolbar();
    return true;
  }
  async function claudeEnd() {
    if (!st.claudeBusy) return;
    st.claudeBusy = false;
    $('#docBanner').classList.add('hidden');
    post({ type: 'readonly', on: false });
    toolbar();
    const id = st.id;
    let fresh;
    try { fresh = await api('/api/note?id=' + encodeURIComponent(id)); } catch { return; }
    if (st.id !== id) return;
    onDiskChange(fresh);
  }

  // ---------- the editor itself: asked once, removable ----------
  function showModal() {
    const info = st.info || {};
    const src = info.source || {};
    $('#ooSize').textContent = (src.downloadMb || 735) + ' Mo';
    $('#ooDisk').textContent = (src.diskMb || 545) + ' Mo';
    $('#ooSource').textContent = src.name || 'onlyoffice-web-comp';
    $('#ooLicense').textContent = src.license || 'AGPL-3.0';
    $('#ooPage').textContent = src.page || '';
    renderModal();
    $('#ooModal').classList.remove('hidden');
  }
  const STEPS = { download: 'Téléchargement', extract: 'Décompression', verify: 'Vérification des fichiers' };
  function renderModal(error = '') {
    const info = st.info || {};
    const busy = Boolean(info.installing);
    $('#ooHeading').textContent = info.installed ? "L'éditeur Excel et PowerPoint" : 'Modifier les Excel et PowerPoint dans Cortex';
    $('#ooIntro').classList.toggle('hidden', Boolean(info.installed));
    $('#ooProgress').classList.toggle('hidden', !busy);
    $('#ooProgress').setAttribute('aria-valuenow', String(info.percent || 0));
    $('#ooBar').style.width = (info.percent || 0) + '%';
    const step = $('#ooStep');
    step.className = 'oo-step' + (error ? ' error' : '');
    step.textContent = error || (busy ? `${STEPS[info.step] || 'Préparation'}… ${info.percent || 0} %` : info.installed ? 'Installé sur ce PC.' : '');
    const go = $('#ooGo');
    go.classList.toggle('hidden', busy || Boolean(info.installed));
    go.textContent = error ? 'Réessayer' : 'Télécharger et installer';
    $('#ooRemove').classList.toggle('hidden', !info.installed);
    $('#ooCancel').textContent = busy ? "Annuler l'installation" : info.installed ? 'Fermer' : 'Plus tard';
    $('#ooHide').classList.toggle('hidden', !busy);
  }
  async function install() {
    try {
      st.info = await api('/api/onlyoffice/install', { method: 'POST' });
      if (!st.info.installed) st.info = { ...st.info, installing: true };
    } catch (e) { renderModal('Installation impossible : ' + e.message); return; }
    renderModal();
    toolbar();
    if (st.info.installed) installed();
  }
  function installed() {
    $('#ooModal').classList.add('hidden');
    const id = st.pending;
    st.pending = null;
    const cur = state.current;
    if (id && cur?.id === id && !st.id) mount(cur.data, st.info); else toast("L'éditeur Excel et PowerPoint est installé");
  }
  // the server tells the progress of the download, its end, its failure
  function onEvent(msg) {
    const was = st.info || {};
    st.info = { ...was, ...msg };
    toolbar();
    if (msg.error) { renderModal(msg.error); return; }
    if (msg.cancelled) { renderModal(); return; }
    renderModal();
    if (msg.installed && !was.installed && msg.editorUrl) installed();
  }
  $('#docEdit').addEventListener('click', () => (st.info?.installing ? showModal() : start()));
  $('#docSaveNow').addEventListener('click', () => save({ force: true }));
  $('#docEditDone').addEventListener('click', done);
  $('#docEditAbout').addEventListener('click', async () => { try { await refresh(); } catch { /* shown as known */ } showModal(); });
  $('#ooGo').addEventListener('click', install);
  $('#ooHide').addEventListener('click', () => $('#ooModal').classList.add('hidden'));
  $('#ooCancel').addEventListener('click', async () => {
    if (st.info?.installing) { try { await api('/api/onlyoffice/cancel', { method: 'POST' }); } catch { /* the event says what happened */ } return; }
    st.pending = null;
    $('#ooModal').classList.add('hidden');
  });
  $('#ooRemove').addEventListener('click', async () => {
    if (!confirm("Supprimer l'éditeur Excel et PowerPoint de ce PC ?\n\nTes fichiers ne sont pas touchés. Tu pourras le télécharger de nouveau plus tard.")) return;
    const id = st.id;
    if (!await leave()) return;
    try { st.info = await api('/api/onlyoffice/remove', { method: 'POST' }); } catch (e) { toast('Suppression impossible : ' + e.message, 4500); return; }
    $('#ooModal').classList.add('hidden');
    toast("L'éditeur a été supprimé de ce PC");
    toolbar();
    if (id && state.current?.id === id) showDoc(state.current.data);
  });

  window.OfficeEdit = {
    isOpen: (id) => Boolean(st.id) && st.id === id,
    isDirty: () => Boolean(st.id) && (st.dirty || Boolean(st.saving)),
    isClaudeBusy: () => st.claudeBusy,
    current: () => st.id,
    toolbar, start, save, leave, drop, onDiskChange, claudeStart, claudeEnd, onEvent,
  };
  refresh().then(() => toolbar(), () => {});
  toolbar();
})();
