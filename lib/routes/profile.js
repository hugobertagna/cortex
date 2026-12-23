// « Moi »: the profile note, the facts the assistant proposes and the user accepts, the interview « Compléter mon
// profil » (lib/interview.js: the only chats that write the profile), and the facts learnt from the mails
// (lib/deduce.js, off by default).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { PROFILE_ID, SECTIONS } = require('../profile');

let checkBusy = false; // one « Vérifier mon profil » at a time

module.exports = async function profileRoutes(ctx) {
  const { req, res, p, m, NEXT, vault, profile, profileChanged, sorter, autoSort, deducer, deduceChanged, runDeduce, learner, learnChanged, interviews, checkProfile, expenses, send, readBody } = ctx;
  // « Mes dépenses récurrentes » (lib/expenses.js): computed from the mails on this PC
  if (p === '/api/expenses' && m === 'GET') return send(res, 200, expenses.list());
  if (p === '/api/expenses/read' && m === 'POST') {
    // the amounts only in the PDFs, fetched from the mailbox: the user's click
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur fait lire les pièces jointes de ses factures." });
    const r = await expenses.readAttachments();
    return send(res, 200, { ...r, ...expenses.list() });
  }
  if (p === '/api/profile' && m === 'GET') { profile._load(); return send(res, 200, { sorts: sorter.clicked(), sorting: sorter.sorting, id: PROFILE_ID, exists: Boolean(profile.note()), filled: Boolean(profile.promptText()), sections: SECTIONS, suggestions: profile.waiting(), fiches: profile.fiches() }); }
  if (p === '/api/profile/create' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur crée son profil." });
    profile.create();
    return send(res, 200, { ok: true, id: PROFILE_ID });
  }
  if (p === '/api/profile/suggest' && m === 'POST') { // from the MCP server (Claude account engine)
    const b = await readBody(req, 64 * 1024);
    try { return send(res, 200, vault.profileSuggest({ section: b.section, fact: b.fact, reason: b.reason, fiche: b.fiche, replaces: b.replaces })); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  // a proposal enters the profile, or is turned down, on the user's click only: the assistant's tools only suggest
  if (p === '/api/profile/accept' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose un changement du profil : c'est l'utilisateur qui l'accepte." });
    const { id, fact, section } = await readBody(req);
    try { const r = profile.accept(String(id || ''), { fact, section }); profileChanged(); return send(res, 200, r); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/profile/check' && m === 'POST') {
    // Claude rereads the profile for duplicates, contradictions and outdated lines: the user's click, on their subscription
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur lance la vérification de son profil." });
    if (checkBusy) return send(res, 409, { error: 'Vérification déjà en cours' });
    checkBusy = true;
    try { const r = await checkProfile(); profileChanged(); return send(res, 200, r); } catch (e) { return send(res, 502, { error: e.message }); } finally { checkBusy = false; }
  }
  // « Trier pour moi » (lib/profile-sort.js): the user's click only, one at a time, each thing done can be undone
  if (p === '/api/profile/sort' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur fait trier ses cartes." });
    try { return send(res, 200, { run: await autoSort.click(), sorts: sorter.clicked() }); } catch (e) { return send(res, e.code === 'busy' ? 409 : 502, { error: e.message }); }
  }
  if (p === '/api/profile/sort/undo' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur annule un tri." });
    const b = await readBody(req);
    try { const r = sorter.undo(String(b.run || ''), b.item ? String(b.item) : null); return send(res, 200, { ...r, sorts: sorter.clicked() }); } catch (e) { return send(res, 400, { error: e.message }); } finally { sorter.onChange(); }
  }
  if (p === '/api/profile/sort/close' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ferme un bilan." });
    const b = await readBody(req);
    sorter.close(String(b.run || '')); profileChanged();
    return send(res, 200, { sorts: sorter.clicked() });
  }
  // « Retirer plusieurs »: the lines of the profile in double, side by side; only the pairs shown and checked by the user
  if (p === '/api/profile/removals' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les lignes à retirer de son profil." });
    return send(res, 200, sorter.removals());
  }
  if (p === '/api/profile/remove' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur retire des lignes de son profil." });
    const b = await readBody(req, 512 * 1024);
    if (!/^[\w-]{8,40}$/.test(String(b.id || '')) || !Array.isArray(b.rows) || !b.rows.length || b.rows.length > 500) return send(res, 400, { error: 'Aucune ligne à retirer.' });
    await sorter.removeMany(b.id, b.rows);
    return send(res, 200, sorter.removals());
  }
  // facts written without a click (sure facts from mails, interview answers): list and undo
  if (p === '/api/profile/journal' && m === 'GET') return send(res, 200, { journal: profile.journal });
  if (p === '/api/deduce' && m === 'GET') return send(res, 200, { ...deducer.status(), overview: deducer.overview(), journal: profile.journal });
  if (p === '/api/deduce/read' && m === 'GET') return send(res, 200, deducer.readMails());
  if (p === '/api/profile/write' && m === 'POST') { // from the MCP server, during an interview only
    const b = await readBody(req, 64 * 1024);
    const r = interviews.write(String(req.headers['x-cortex-chat'] || ''), { fiche: b.fiche, section: b.section, fact: b.fact, source: b.source || null });
    if (r.status === 200) profileChanged();
    return send(res, r.status, r.body);
  }
  // the interview looks in the user's papers: read only, and its writes become proposals (lib/interview.js)
  if (p === '/api/interview/search' && m === 'POST') {
    const b = await readBody(req, 16 * 1024);
    const r = interviews.search(String(req.headers['x-cortex-chat'] || ''), b.query);
    return send(res, r.status, r.body);
  }
  if (p === '/api/interview/read' && m === 'POST') {
    const b = await readBody(req, 16 * 1024);
    const r = await interviews.read(String(req.headers['x-cortex-chat'] || ''), b.id);
    return send(res, r.status, r.body);
  }
  if (p === '/api/profile/edit' && m === 'POST') { // from the MCP server, during an interview only
    const b = await readBody(req, 64 * 1024);
    const r = interviews.edit(String(req.headers['x-cortex-chat'] || ''), { fiche: b.fiche, old: b.old, fact: b.fact, source: b.source || null });
    if (r.status === 200) profileChanged();
    return send(res, r.status, r.body);
  }
  if (p === '/api/deduce/enable' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit si Cortex apprend de ses mails." });
    const b = await readBody(req); deducer.setEnabled(b.enabled === true); deduceChanged(); return send(res, 200, deducer.status());
  }
  // the documents of the volumes (lib/learn-docs.js): each volume only once the user said yes
  if (p === '/api/learn' && m === 'GET') return send(res, 200, { ...learner.status(), volumes: learner.overview(), ask: learner.ask() });
  if (p === '/api/learn/read' && m === 'GET') return send(res, 200, learner.readDocs());
  if (p === '/api/learn/volume' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit les dossiers dont Cortex apprend." });
    const b = await readBody(req);
    try { learner.setVolume(String(b.name ?? ''), b.on === true); } catch (e) { return send(res, 400, { error: e.message }); }
    learnChanged();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/learn/cloud' && m === 'POST') {
    // download the files online only of the volumes read: the user's choice, after the size was shown to them
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit de télécharger les fichiers en ligne." });
    const b = await readBody(req);
    learner.setCloud(b.on === true);
    learnChanged();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/learn/run' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur lance la lecture de ses documents." });
    if (!learner.status().on) return send(res, 400, { error: "Choisis d'abord un dossier à lire." });
    learner.schedule(0);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/learn/stop' && m === 'POST') { learner.stop(); return send(res, 200, { ok: true }); }
  if (p === '/api/deduce/history' && m === 'POST') {
    // read every mail, not only the last 12 months: the user's choice
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit quels mails Cortex lit pour apprendre." });
    const b = await readBody(req); deducer.setAllHistory(b.all === true); deduceChanged(); return send(res, 200, deducer.status());
  }
  if (p === '/api/deduce/run' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur lance la lecture de ses mails." });
    if (!deducer.status().enabled) return send(res, 400, { error: "Active d'abord « Apprendre de mes mails »." });
    if (deducer.elsewhere()) return send(res, 400, { error: "C'est ton serveur qui lit tes mails : ce PC ne les lit pas en plus." });
    runDeduce({ untilDone: true });
    return send(res, 200, { ok: true });
  }
  if (p === '/api/deduce/stop' && m === 'POST') { deducer.stop(); return send(res, 200, { ok: true }); }
  if (p === '/api/deduce/trusted' && m === 'POST') {
    // a sure fact from a trusted sender is written without a click
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit les expéditeurs de confiance." });
    const b = await readBody(req, 64 * 1024); deducer.setTrusted(b.domains); deduceChanged(); return send(res, 200, deducer.status());
  }
  if (p === '/api/profile/undo' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur annule une ligne écrite dans son profil." });
    const { id } = await readBody(req);
    try { const r = profile.undo(String(id || '')); profileChanged(); return send(res, 200, r); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/profile/dismiss' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose un changement du profil : c'est l'utilisateur qui l'écarte." });
    const { id } = await readBody(req);
    profile.dismiss(String(id || '')); profileChanged();
    return send(res, 200, { ok: true });
  }
  return NEXT;
};
