// The assistant: which engine answers (the Claude account or an API key), its sign-in, the web it may read,
// a question asked and answered as a stream, and the conversations kept on this PC (lib/chats.js), which only
// the user reads again or deletes (X-Cortex-Chat -> 403).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const ai = require('../ai'); // engine 2: Anthropic API key
const aiClaude = require('../ai-claude'); // engine 1 (preferred): the user's Claude sign-in via Claude Code
const models = require('../models'); // model + effort picker of the assistant
const { dataDir } = require('../items');
const webSites = require('../web-sites');
const { historyText } = require('../chats');
const { knownWords } = require('../assist'); // the names the dictation should know
const { screen, ownLines } = require('../ai-screen'); // what an engine says, before it reaches a screen
const { Shots } = require('../ai-shots'); // the captures of the server's browser an answer shows
const { restates } = require('../direct-run');
const { aloud } = require('../direct');
const { clean, peopleOf } = require('../assent');
const { listener } = require('../aloud'); // what is heard of an answer, in voice
const { accept, leavingOf } = require('./actions'); // what the button of a card does
const { LIMITS } = require('../actions');
const { leavesLine } = require('../send-seen');
const { ahead } = require('../ahead');
const { line: deskLine } = require('../../public/desk-link');
const office = require('../office');
const fs = require('fs');
const path = require('path');
const secrets = require('../secrets');
const tts = require('../tts'); // la voix de Cortex (narrateur ou Piper, sur le serveur)
const stt = require('../stt'); // son oreille, sur le serveur
const voiceTrace = require('../voice-trace');
const heard = require('../heard'); // les noms qu'il connaît, bien écrits

// Which engine answers: the Claude account when signed in, else an API key if one is set.
async function aiEngines() {
  const account = await aiClaude.status();
  const api = { configured: ai.isConfigured() };
  const engine = account.loggedIn ? 'account' : api.configured ? 'api' : null;
  return { engine, account, api, model: engine === 'api' ? ai.MODEL : null, models: models.MODELS, efforts: models.EFFORTS, defaults: { model: models.DEFAULT_MODEL, effort: models.DEFAULT_EFFORT } };
}

module.exports = async function aiRoutes(ctx) {
  const { req, res, p, q, m, NEXT, VAULT_DIR, vault, profile, interviews, chats, chatGen, chatRuns, actions, broadcast, direct, spendSay, ruleSay, assents, bookings, giveWay, moneyAnswer, send, readBody } = ctx;
  // ---------- AI chat ("Demander au cerveau") ----------
  if (p === '/api/ai/status') return send(res, 200, await aiEngines());
  if (p === '/api/ai/login' && m === 'POST') {
    // the page runs this in its integrated terminal (CLAUDE_CONFIG_DIR there = Cortex's own sign-in)
    const cli = aiClaude.findClaude();
    if (!cli) return send(res, 400, { error: 'Claude Code introuvable sur ce PC' });
    const cmd = process.platform === 'win32' ? `& "${cli}" auth login` : `"${cli}" auth login`;
    return send(res, 200, { ok: true, cmd });
  }
  if (p === '/api/ai/update' && m === 'POST') {
    // run in the page's integrated terminal, like the sign-in, so the user sees the update happen
    const cli = aiClaude.findClaude();
    if (!cli) return send(res, 400, { error: 'Claude Code introuvable sur ce PC' });
    return send(res, 200, { ok: true, cmd: process.platform === 'win32' ? `& "${cli}" update` : `"${cli}" update` });
  }
  if (p === '/api/ai/logout' && m === 'POST') {
    await aiClaude.logout();
    return send(res, 200, { ok: true });
  }
  // the assistant on the web: on/off and the sites it may read (this PC's local data)
  if (p === '/api/web' && m === 'GET') return send(res, 200, webSites.loadWeb(dataDir(VAULT_DIR)));
  if (p === '/api/web' && m === 'POST') {
    const b = await readBody(req, 64 * 1024);
    return send(res, 200, webSites.saveWeb(dataDir(VAULT_DIR), { enabled: b.enabled, sites: b.sites }));
  }
  // la voix de Cortex : est-elle là, et un morceau de réponse dit à voix haute (WAV). Pour la page seulement, jamais
  // pour l'assistant (X-Cortex-Chat).
  // la voix choisie depuis le téléphone (menu ⋯ → Voix de Cortex) : la clé ElevenLabs, essayée puis gardée chiffrée
  const voiceFile = path.join(dataDir(VAULT_DIR), 'voice.json');
  if (!tts.loaded) {
    tts.loaded = true;
    try { const j = JSON.parse(fs.readFileSync(voiceFile, 'utf8')); if (j.key) tts.setKey(await secrets.unprotect(j.key)); } catch { tts.loaded = !fs.existsSync(voiceFile); } // serveur verrouillé : réessayé
  }
  if (p === '/api/voice' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit la voix de Cortex." });
    return send(res, 200, { voice: await tts.voiceName(), key: tts.elevenOn(), fromEnv: tts.keyFromEnv() });
  }
  if (p === '/api/voice' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit la voix de Cortex." });
    const b = await readBody(req, 4096);
    const key = String(b.key || '').trim();
    try {
      if (!key) { fs.rmSync(voiceFile, { force: true }); tts.setKey(''); return send(res, 200, { voice: await tts.voiceName() }); }
      if (!/^[\w-]{16,200}$/.test(key)) return send(res, 400, { error: "Ce n'est pas une clé ElevenLabs (une longue suite de lettres et de chiffres)." });
      await tts.tryKey(key);
      fs.writeFileSync(voiceFile, JSON.stringify({ key: await secrets.protect(key) }), { mode: 0o600 });
      tts.setKey(key);
      return send(res, 200, { voice: 'elevenlabs' });
    } catch (e) { return send(res, e.status || 500, { error: e.message }); }
  }
  if (p === '/api/tts' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur fait parler Cortex." });
    return send(res, 200, { available: await tts.anyVoice(), voice: await tts.voiceName() });
  }
  if (p === '/api/tts' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur fait parler Cortex." });
    const b = await readBody(req, 16 * 1024);
    giveWay.during(res); // l'index de la recherche par le sens attend (lib/give-way.js)
    // le téléphone coupe Cortex : la phrase en cours de fabrication s'arrête aussi
    const cut = new AbortController();
    res.on('close', () => { if (!res.writableEnded) cut.abort(); });
    let out;
    try { out = await tts.speak(b.text, { speed: b.speed, signal: cut.signal, home: moneyAnswer.recent() }); } catch (e) { return send(res, e.status || 500, { error: e.message }); }
    res.writeHead(200, { 'Content-Type': out.type, 'Content-Length': out.audio.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(out.audio);
  }
  // l'oreille de Cortex (lib/stt.js) : ce que tu as dit en mode vocal, en base64, devient du texte
  if (p === '/api/stt' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur parle à Cortex." });
    return send(res, 200, { available: await stt.available() });
  }
  if (p === '/api/stt' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur parle à Cortex." });
    const b = await readBody(req, Math.ceil(stt.MAX_AUDIO * 1.4));
    giveWay.during(res);
    try { return send(res, 200, heard.fix(await stt.transcribe(Buffer.from(String(b.audio || ''), 'base64'), { words: knownWords(vault) }), heard.knownNames(vault, ctx.accounts.list()))); } catch (e) { return send(res, e.status || 500, { error: e.message }); }
  }
  // ce que l'iPhone a compris lui-même : seulement les noms connus, comme ci-dessus
  if (p === '/api/stt/names' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur parle à Cortex." });
    return send(res, 200, heard.fix(String((await readBody(req, 64 * 1024)).text || ''), heard.knownNames(vault, ctx.accounts.list())));
  }
  // qui a écouté, combien de temps, et si des mots sont venus : jamais lesquels (lib/voice-trace.js)
  if (p === '/api/voice/trace' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur parle à Cortex." });
    return voiceTrace.add(dataDir(VAULT_DIR), await readBody(req, 8 * 1024)) ? send(res, 200, { ok: true }) : send(res, 400, { error: 'Trace illisible.' });
  }
  if (p === '/api/ai/reset' && m === 'POST') {
    const { chatId } = await readBody(req);
    ai.resetChat(String(chatId || ''));
    aiClaude.resetChat(String(chatId || ''));
    office.revoke(String(chatId || ''));
    interviews.stop(String(chatId || ''));
    return send(res, 200, { ok: true });
  }
  if (p === '/api/ai/chat' && m === 'POST') {
    // a question asked here is the user's own words, which may write at once (lib/direct-run.js): never the assistant's
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne pose pas de question à la place de l'utilisateur." });
    // said: true when the user typed or dictated this message (not a prompt written by the page)
    const { chatId, text, context, model, effort, useProfile, mode, retry, said, cards } = await readBody(req, 200 * 1024);
    if (!chatId || typeof text !== 'string' || !text.trim()) return send(res, 400, { error: 'chatId and text required' });
    giveWay.during(res); // the background work waits for the answer (lib/give-way.js)
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' });
    const ctrl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ctrl.abort(); });
    const id = String(chatId);
    // deleted while this answer is written (DELETE below): it is stopped and never brings the conversation back
    const gen = chatGen.get(id) || 0;
    if (!chatRuns.has(id)) chatRuns.set(id, new Set());
    chatRuns.get(id).add(ctrl);
    let open = null; // the question, kept while it is being answered (lib/chats-open.js)
    let after = ''; // a question of Cortex about its cards, said once the rest of his message is answered
    try {
      await chats.ready({ create: moneyAnswer.touched(id) });
      moneyAnswer.recall(id, chats.money(id)); // the money was read in it, before a restart of Cortex
      // the turn as the page shows it, kept with the conversation (lib/chats.js): the text (a new paragraph after a
      // step, like public/app/assistant.js), the steps, what was read, the error said in French
      const turn = { q: said === true ? text.slice(0, 20000) : moneyAnswer.masked(id, text.slice(0, 20000)), a: '', steps: [], sources: [], shots: [], error: null, stopped: false, wrote: false, said: said === true };
      let brk = false;
      let letters = 0; // said aloud
      const goes = new Set(); // the mails about to leave that this answer names aloud
      let used = false; // the answer comes from a tool, not only from what was said before
      const show = (ev) => {
        if (ev.type === 'text' && ev.delta) {
          if (brk && turn.a.trim()) turn.a = turn.a.replace(/\s*$/, '\n\n');
          brk = false;
          turn.a += ev.delta;
        } else if (ev.type === 'tool') {
          brk = true;
          used = true;
          if (ev.write) { turn.wrote = true; open?.wrote(); }
          if (moneyAnswer.touched(id)) open?.money();
          if (!ev.quiet) turn.steps.push({ label: ev.label, ...(ev.id ? { id: ev.id } : {}) });
        } else if (ev.type === 'tool_error') turn.steps.push({ label: ev.label, err: ev.message });
        else if (ev.type === 'sources') turn.sources = ev.items || (ev.ids || []).map((x) => ({ kind: 'note', id: x, label: String(x).split('/').pop() }));
        else if (ev.type === 'shot') turn.shots.push(ev.id);
        else if (ev.type === 'error') turn.error = ev.message;
        else if (ev.type === 'done' && ev.aborted) turn.stopped = true;
        else if (ev.type === 'say') letters += String(ev.text || '').length;
        if (!res.writableEnded) res.write(`data: ${JSON.stringify(ev)}\n\n`);
        return undefined;
      };
      const shots = new Shots(dataDir(VAULT_DIR));
      // encrypted in a conversation where the user's money was read: nothing of it goes in clear to the disk
      const keepShot = (bytes) => { shots.prune((c) => c === id || Boolean(chats.get(c))); return shots.save(id, bytes, moneyAnswer.touched(id) ? chats.seal : null); };
      // the engine's words, cleaned for a screen, then put behind what Cortex says itself (lib/ai-screen.js)
      const offers = () => { const v = direct.view(id); return Boolean(v.ask || v.done.some((e) => e.days)); };
      const voice = context?.voice === true;
      // the cards Cortex reads at the end of this answer (assents.read below): the model is not heard about them
      const toRead = () => (settled || interviews.has(id) || direct.view(id).ask ? [] : actions.list(id).filter((a) => a.turn === actions.asked.get(id)?.at && !a.blocked && !a.autoAt && a.type !== 'site_login'));
      // « envoie-le »: the mail that counts down; Cortex says to whom it goes, the voice screen hides its card
      const leaving = () => (settled || interviews.has(id) ? [] : actions.list(id).filter((a) => a.type === 'mail' && a.autoAt && a.turn === actions.asked.get(id)?.at));
      // a site waits for him: his button is on the voice screen (public/desk-link.js), and Cortex says so
      const signIn = () => (settled || interviews.has(id) ? [] : actions.list(id).filter((a) => a.type === 'site_login' && a.turn === actions.asked.get(id)?.at).slice(0, 1));
      const hear = voice ? listener({ out: show, ask: text, cards: () => [...toRead(), ...leaving(), ...signIn()], restates, writes: !interviews.has(id) && mode !== 'interview' }) : null;
      const own = ownLines({ out: hear || (({ own: _, ...ev }) => show(ev)), restates, offers });
      const tell = (line, o) => (voice ? own.say(aloud(line), { ...o, heard: assents.aloud(id, direct.heardAs(id, line)) }) : own.say(line, o));
      const screened = screen({ out: own.emit, ask: text, vault, shot: keepShot });
      // « third »: a mail, a document… was read. For Cortex only, and at once: it decides what the next step may write
      let settled = false; // this message was his yes or his no to the cards: they are not read to him again in the same breath
      const emit = (ev) => {
        if (ev.type === 'third') return direct.sawThird(id);
        // the voice screen hides the cards: Cortex reads them itself, and « ok » then answers (lib/assent-run.js)
        if (ev.type === 'done' && !ev.aborted && !settled && !interviews.has(id)) {
          for (const a of voice ? leaving() : []) { goes.add(a.id); own.say(leavesLine(clean(a.subject), peopleOf(a), LIMITS.autoSendVoice), { last: true }); }
          const open = bookings.left(id); // a cancellation the site has not confirmed
          if (open) own.say(open, { last: true, heard: open });
          const l = (voice && assents.read(id)) || after;
          if (l) own.say(l, { last: true, heard: voice ? assents.aloud(id, l) : l });
          after = '';
          for (const a of voice ? signIn() : []) own.say(deskLine(a, { screen: context.screen !== false }), { last: true });
        }
        const r = screened(ev);
        if (ev.type === 'done' && !ev.aborted && voice && goes.size) { // whoever hears it says so: only then does it count (lib/send-seen.js)
          for (const a of [...goes].map((x) => actions.get(x))) if (a) leavingOf(ctx).told(a, letters);
          show({ type: 'leaves', ids: [...goes] });
        }
        return r;
      };
      // about the user's money: encrypted (lib/chats.js); the other turns of the same conversation, as anywhere else
      const keep = async (o = {}, by = used) => {
        try {
          const hidden = o.own || moneyAnswer.about(id, turn, { used: by });
          if (hidden) await chats.ready({ create: true });
          if ((chatGen.get(id) || 0) === gen) chats.record(id, turn, { ...o, hidden });
        } catch (e) { console.error('[chats]', e.message); }
      };
      // « non attends »: a mail about to leave by itself stays on its card
      const held = said === true && Boolean(actions?.hold(id, text));
      if (held) broadcast({ type: 'actions', chatId: id, actions: actions.list(id), ...direct.view(id) });
      // « midi » after a question of Cortex, « annule » after a line of Cortex: done here, without the model
      // « midi » sent again (« Réessayer »): already done, its answer said again
      const replay = said === true && retry === true && mode !== 'interview' && !interviews.has(id) ? direct.replay(id, text) : null;
      if (replay) { tell(replay); emit({ type: 'done' }); res.end(); return; }
      const his = said === true && mode !== 'interview' && !interviews.has(id);
      // « ajoute 12 € de resto », « le resto d'hier, c'était 18 € »: an expense, by his own words, never by the model (lib/spend-say.js)
      let spend = his ? spendSay.take(id, text) : null;
      if (spend?.maybe && !await spend.maybe()) spend = null; // no expense of that name: his sentence is about something else
      if (mode !== 'interview' && !interviews.has(id)) open = chats.open.begin(id, { q: turn.q, said: turn.said, retry: retry === true, money: Boolean(spend) || moneyAnswer.about(id, { q: text }) });
      if (spend) {
        open.wrote(); // an expense cut in the middle may have left: never offered again
        // what was asked, shown or done before is no longer the last thing said: « ok » or « annule » is not about it any more
        assents.drop(id);
        actions?.noteAsked(id, '');
        direct.begin(id, { fresh: !chats.get(id) });
        const line = await spend();
        moneyAnswer.spoke();
        tell(line);
        emit({ type: 'done' });
        await keep({ own: true, retry: retry === true });
        res.end();
        return;
      }
      // said by Cortex alone. by: as for `about` (lib/money-answer.js); a yes to a card is told like an answer drawn from what was
      // said before, so encrypted where the money was read
      const alone = async (line, by) => {
        if (line) tell(line);
        emit({ type: 'done' });
        await keep({ session: chats.session(id), retry: retry === true }, by);
        res.end();
      };
      // « range les mails de GitHub à part »: his whole message, never the model's idea (lib/rule-say.js)
      const rule = his ? ruleSay.take(id, text) : null;
      if (rule) {
        open.wrote();
        assents.drop(id);
        actions?.noteAsked(id, '');
        direct.begin(id, { fresh: !chats.get(id) });
        await alone(await rule(), true);
        return;
      }
      const quick = his ? await direct.quick(id, text) : null;
      if (quick) { assents.drop(id); await alone(quick, true); return; }
      // « ok », « je valide »: worth his click on the card he was shown, by the card's own door. His words only, and never
      // while another answer of this conversation is still being written
      let asks = text; let mine = said === true; let cut = false;
      if (mine && mode !== 'interview' && !interviews.has(id) && chatRuns.get(id).size === 1) {
        const yes = await assents.take(id, text, { cards: Array.isArray(cards) ? cards.slice(0, 20) : [], last: chats.get(id)?.turns?.at(-1)?.a || '', voice, held, retry: retry === true,
          run: async (a, { known, anyway }) => { open?.wrote(); const r = await accept(ctx, a, { confirmUnknown: known, anyway }, { spoken: true, voice }); if (r.leaves) goes.add(r.leaves); return r.made ? { line: direct.adopt(id, r.made) } : r; } });
        if (yes && !yes.resume && !yes.rest) { settled = true; await alone(yes.say, false); return; }
        if (yes) { // the booking goes on in the browser: the page's words. « Oui. Au passage, … ? »: his own, without the yes
          if (yes.say) tell(yes.say);
          after = yes.after || '';
          asks = [yes.resume, yes.rest].filter(Boolean).join('\n'); mine = !yes.resume; cut = yes.did === true;
        }
      } else assents.drop(id);
      const ctxNote = typeof context?.note === 'string' ? vault.notes.get(context.note) : null;
      // the right to edit follows the file open in Cortex: the .docx, .xlsx or .pptx sent with this message, otherwise none
      if (ctxNote && ctxNote.kind === 'doc' && /\.(docx|xlsx|pptx)$/i.test(ctxNote.file)) office.grant(id, ctxNote.id);
      else office.revoke(id);
      const { engine } = await aiEngines();
      // an interview lasts as long as the page asks in its mode: a question sent as a plain chat (a kept conversation
      // reopened, the phone) only ever drops its rights, never gets them
      // ses mots à lui, tapés ou dits : « envoie-le » fait partir le mail qu'il demande (lib/send-asked.js)
      actions?.noteAsked(id, asks, { said: mine, open: typeof context?.note === 'string' ? context.note : null, voice });
      if (mode === 'interview') interviews.start(id);
      else interviews.stop(id);
      const chatMode = interviews.has(id) ? 'interview' : 'chat';
      // a conversation reopened (or Cortex restarted since): each engine gets it back from the disk; never the interview
      // the money switched off since it was read here: neither engine keeps its own memory of this conversation, which starts
      // again from the turns without it
      const shut = !await moneyAnswer.look() && moneyAnswer.touched(id);
      if (shut) { ai.resetChat(id); aiClaude.forgetSession(id); chats.leave(id); }
      let kept = chatMode === 'chat' ? chats.history(id, { money: !shut }) : [];
      // « Allumer et répondre »: the engine starts again without « je ne peux pas encore », which it would only repeat
      if (retry === true && chatMode === 'chat' && chats.offered(id, text)) { kept = kept.slice(0, -1); ai.resetChat(id); aiClaude.resetChat(id); chats.leave(id); }
      // its words are the only request there is: what they ask for may be written at once (lib/direct.js)
      const done = [direct.news(id), spendSay.news(id), ruleSay.news(id)].filter(Boolean).join(' ; ');
      const news = shut ? moneyAnswer.masked(id, done) : done;
      if (chatMode === 'chat') direct.begin(id, { text: asks, said: mine, open: ctxNote?.id || (typeof context?.note === 'string' ? context.note : null), shown: kept[kept.length - 1]?.a || '', fresh: !kept.length, say: tell, keep: cut });
      // the money of the user and the open web never in the same answer, unless they ask for the web (lib/money-answer.js)
      const webConf = webSites.loadWeb(dataDir(VAULT_DIR));
      const way = moneyAnswer.begin(id, text, { web: engine === 'account' && chatMode === 'chat' && (webConf.enabled || aiClaude.serverBrowser()) });
      // the first tool of an everyday question, already run (lib/ahead.js): his own words, and no conversation about his money
      const first = his && mine && !after && chatMode === 'chat' && engine && !moneyAnswer.touched(id) ? await ahead(vault, asks) : null;
      if (first) { used = true; if (first.third) direct.sawThird(id); }
      const args = { vault, chatId: id, text: asks.slice(0, 20000), context: { ...context, news, ahead: first?.text || '', ...(way.closed ? { webShut: true } : {}) }, emit, signal: ctrl.signal, model: models.getModel(model).id, effort: models.getEffort(effort), profile: useProfile === false ? null : profile.promptText() };
      if (engine === 'account') await aiClaude.ask({ ...args, web: way.closed ? null : webConf, browse: !way.closed, onMoney: () => moneyAnswer.shutWeb(id), hidden: moneyAnswer.touched(id), mode: chatMode, resume: chatMode === 'chat' ? chats.session(id) : null, history: historyText(kept) });
      else if (engine === 'api') await ai.ask({ ...args, history: kept, mode: chatMode });
      else emit({ type: 'error', code: 'login', message: 'Connecte-toi avec ton compte Claude pour utiliser l\'assistant.' });
      if ((chatGen.get(id) || 0) !== gen) { ai.resetChat(id); aiClaude.resetChat(id); } // deleted meanwhile: nothing comes back
      else if (engine && chatMode === 'chat') {
        // « Réessayer » (retry): the failed answer to the same question is replaced, as on the page
        await keep({ session: engine === 'account' && !moneyAnswer.touched(id) ? aiClaude.sessionOf(id) : null, retry: retry === true });
      }
    } finally {
      open?.end();
      if (after) assents.drop(id); // never said: no « oui » answers it
      direct.end(id);
      moneyAnswer.end(id);
      if (moneyAnswer.touched(id)) aiClaude.forgetSession(id); // the next question gets the exchange back from memory
      chatRuns.get(id)?.delete(ctrl);
      if (!chatRuns.get(id)?.size) chatRuns.delete(id);
    }
    res.end();
    return;
  }
  // is this conversation the interview « Compléter mon profil »? Asked by mcp.js (read_note then reads Moi only)
  if (p === '/api/ai/interview' && m === 'GET') return send(res, 200, { interview: interviews.has(String(req.headers['x-cortex-chat'] || '')) });
  // the conversations kept (lib/chats.js): listed, reopened, deleted by the user only
  if (p === '/api/ai/chats' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne relit pas les conversations." });
    await chats.ready();
    return send(res, 200, { chats: chats.list({ q: String(q.get('q') || '').slice(0, 200), limit: Number(q.get('limit')) || 60 }) });
  }
  if (p === '/api/ai/chat' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne relit pas les conversations." });
    await chats.ready();
    const c = chats.get(String(q.get('id') || ''));
    const running = chatRuns.has(String(q.get('id') || ''));
    if (!c && running) return send(res, 409, { error: 'La réponse est encore en cours.' });
    if (!c) return send(res, 404, { error: 'Conversation introuvable : elle a peut-être été supprimée.' });
    const { session, ...shown } = c; // the Claude session id stays on the server
    return send(res, 200, { ...shown, ...(running ? { running } : {}) });
  }
  if (p === '/api/ai/chat' && m === 'DELETE') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur supprime une conversation." });
    const id = String(q.get('id') || '');
    // an answer still being written for it stops, and is not kept when it ends (POST above)
    chatGen.set(id, (chatGen.get(id) || 0) + 1);
    for (const c of chatRuns.get(id) || []) c.abort();
    ai.resetChat(id); aiClaude.resetChat(id); office.revoke(id); interviews.stop(id); moneyAnswer.forget(id);
    new Shots(dataDir(VAULT_DIR)).remove(id);
    return send(res, 200, { ok: true, removed: chats.remove(id) });
  }
  // a capture of the browser shown under an answer: by its conversation and its number, never by a path
  if (p === '/api/ai/shot' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne relit pas les captures." });
    await chats.ready();
    const s = new Shots(dataDir(VAULT_DIR)).read(q.get('chat'), q.get('id'), chats.seal);
    if (!s) return send(res, 404, { error: 'Cette capture n\'est plus là.' });
    res.writeHead(200, { 'Content-Type': s.type, 'Content-Length': s.bytes.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    return res.end(s.bytes);
  }
  return NEXT;
};
