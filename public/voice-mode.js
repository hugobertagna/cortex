// Cortex sur téléphone : la conversation à voix haute, sans rien savoir de la mise en page. `voiceOut` fait parler
// (la voix du serveur, sinon celle du téléphone), `voiceTalk` mène la conversation (écouter, transcrire, demander,
// dire, réécouter). La page (public/m/voice.js) donne de quoi afficher et de quoi poser la question.
// Règles : l'écran dit toujours la vérité (écoute, réflexion, parole, souci) ; un toucher suffit pour repartir ; rien
// de ce que tu as dit n'est perdu sur une coupure ; le micro n'est ouvert que mode vocal ouvert et écran allumé.
(function (root) {
  'use strict';
  const { speakable, pickVoice, speechCut, chunks, vad } = root.CortexVoice;
  // les attentes, en ms (raccourcies par les essais)
  const LIMITS = {
    TTS_MS: 20000, // une phrase fabriquée par le serveur ; au-delà, la voix du téléphone
    STALL_MS: 6000, // un lecteur qui n'avance plus
    RETRY_MS: 60000, // la voix du serveur en panne : réessayée après
    STT_MS: 45000, // la transcription
    NOBODY_MS: 20000, // personne ne parle
    LONG_MS: 60000, // la plus longue prise de parole
    PROBE_MS: 600, // le niveau reste à zéro : l'enregistrement est relu, lui dit la vérité
    SLOW_MS: 20000, // une réponse qui tarde : on le dit
    REC_QUIET_MS: 2500, // reconnaissance du téléphone : le silence après lequel on l'arrête nous-mêmes (la couper peut la rendre sourde ensuite)
    REC_FINAL_MS: 700, // … une fois sa phrase déclarée finie
    REC_STOP_MS: 2500, // … et l'attente de sa fin, que Safari n'annonce pas toujours
    APPLE_MS: 4500, // Apple n'a pas donné un mot : l'oreille du serveur continue, sans rien dire
    FREE_MS: 500, // … une fois Apple arrêtée, qui l'annonce : l'iPhone n'a qu'un micro
    OPEN_MS: 700, // un micro plus long à ouvrir : on le dit
    DEAD_MS: 1500, // un micro ouvert qui ne donne rien, pas même du souffle : rouvert
    CUE_MS: 3000, // une courte phrase, tout de suite, par la voix du téléphone
    FIX_MS: 1500, // les noms propres vérifiés par Cortex ; au-delà, le texte tel quel
    WAKE_MS: 1200, // le son du micro qui démarre (l'iPhone peut exiger un toucher)
  };
  const NO_VOICE = 'Je n\'ai pas de voix ici : lis ma réponse. Touche pour parler.';
  const MISSED = 'Je n\'ai pas eu le début. Répète.';
  const hidden = () => document.visibilityState === 'hidden';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // un son muet : l'iPhone ne laisse un lecteur parler tout seul qu'après une lecture lancée par un geste
  function silentWav() {
    const n = 800;
    const b = new DataView(new ArrayBuffer(44 + n));
    const w = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); b.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
    b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); w(36, 'data'); b.setUint32(40, n, true);
    for (let i = 0; i < n; i++) b.setUint8(44 + i, 128);
    return URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
  }

  // ---------- parler ----------
  // Une seule file, dans l'ordre : une phrase lue, la suivante préparée d'avance. Une phrase que le serveur ne donne pas
  // est dite par le téléphone. onStart (le son commence), onIdle (tout est dit), onTrouble('bloque' | 'muet').
  function voiceOut() {
    const audio = new Audio();
    const synth = 'speechSynthesis' in root ? root.speechSynthesis : null;
    const jobs = [];
    let gen = 0;
    let playing = false;
    let unlocked = false;
    let cut = null; // arrête la phrase en cours
    let down = 0; // la voix du serveur en panne depuis
    let checking = null;
    const out = { server: null, ears: null, phone: false, held: '', onStart: null, onIdle: null, onTrouble: null };

    async function ask(url) {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), 5000);
      try { const r = await fetch(url, { signal: c.signal }); return r.ok && (await r.json()).available === true; } catch { return null; } finally { clearTimeout(t); }
    }
    // la voix et l'oreille du serveur sont-elles là ? (la seconde : bien plus fiable que la reconnaissance du téléphone)
    out.check = () => (checking ||= (async () => {
      const [v, e] = await Promise.all([ask('/api/tts'), ask('/api/stt')]);
      // pas de réponse (réseau absent au réveil) : ce qu'on savait reste vrai
      if (v !== null || out.server === null) { out.server = v === true; down = Date.now(); }
      if (e !== null || out.ears === null) out.ears = e === true;
      checking = null;
      return out.server;
    })());

    function prepare(job) {
      if (job.wav) return;
      job.ctrl = new AbortController();
      const t = setTimeout(() => job.ctrl.abort(), LIMITS.TTS_MS);
      job.wav = fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ text: job.text }), signal: job.ctrl.signal })
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('voix ' + r.status)))).finally(() => clearTimeout(t));
      job.wav.catch(() => {}); // lue plus tard, dans pump
    }
    // rend 'fini', 'bloque' (le téléphone exige un geste) ou 'casse'
    function playWav(blob) {
      return new Promise((resolve) => {
        const url = URL.createObjectURL(blob);
        let last = -1;
        let since = Date.now();
        let watch = 0;
        const end = (how) => {
          if (!watch) return;
          clearInterval(watch);
          watch = 0;
          cut = audio.onended = audio.onerror = null;
          URL.revokeObjectURL(url);
          resolve(how);
        };
        // un appel, Siri ou l'écran verrouillé arrêtent le lecteur sans prévenir : relancé au retour
        watch = setInterval(() => {
          if (hidden() || audio.currentTime !== last) { last = audio.currentTime; since = Date.now(); return; }
          if (Date.now() - since > LIMITS.STALL_MS) { try { audio.pause(); } catch { /* déjà arrêté */ } end('casse'); }
        }, 100);
        cut = () => { try { audio.pause(); } catch { /* rien à couper */ } end('coupe'); };
        out.wake = () => { if (watch && audio.paused && !audio.ended) audio.play().catch(() => {}); };
        audio.onended = () => end('fini');
        audio.onerror = () => end('casse');
        audio.src = url;
        audio.play().then(() => { if (watch) out.onStart?.(); }, (e) => end(e?.name === 'NotAllowedError' ? 'bloque' : 'casse'));
      });
    }
    // la voix du téléphone ; sa fin n'est pas toujours signalée (Android) : regardée aussi à intervalles
    function phoneSay(text) {
      return new Promise((resolve) => {
        if (!synth) { resolve('muet'); return; }
        const u = new root.SpeechSynthesisUtterance(text);
        u.lang = 'fr-FR';
        const v = pickVoice(synth.getVoices());
        if (v) u.voice = v;
        u.rate = 1.05;
        const t0 = Date.now();
        let quiet = 0;
        let watch = 0;
        const end = (how) => {
          if (!watch) return;
          clearInterval(watch);
          watch = 0;
          cut = u.onend = u.onerror = null;
          resolve(how);
        };
        watch = setInterval(() => {
          quiet = synth.speaking || synth.pending ? 0 : quiet + 1;
          if (quiet > 5) end('fini');
          else if (!hidden() && Date.now() - t0 > 6000 + text.length * 120) { synth.cancel(); end('fini'); }
        }, 200);
        cut = () => { synth.cancel(); end('coupe'); };
        u.onend = () => end('fini');
        u.onerror = (e) => end(e?.error === 'not-allowed' ? 'bloque' : 'fini');
        synth.speak(u);
        out.onStart?.();
      });
    }
    async function pump() {
      if (playing || !jobs.length) return;
      const mine = gen;
      const job = jobs.shift();
      playing = true;
      let how = 'casse';
      out.phone = false;
      if (out.server === false && Date.now() - down >= LIMITS.RETRY_MS) out.server = null;
      if (out.server !== false) {
        prepare(job);
        if (jobs[0]) prepare(jobs[0]);
        job.live = true;
        out.live = job;
        try {
          const blob = await job.wav;
          if (mine !== gen) return;
          how = await playWav(blob);
        } catch { if (mine === gen) { out.server = false; down = Date.now(); } }
        if (mine !== gen) return;
      }
      if (how === 'casse') { out.phone = true; how = await phoneSay(job.text); }
      if (mine !== gen) return;
      playing = false;
      if (how === 'bloque' || how === 'muet') {
        const left = [job.text, ...jobs.map((j) => j.text)].join(' ');
        out.stop();
        out.held = how === 'bloque' ? left : '';
        out.onTrouble?.(how);
        return;
      }
      if (jobs.length) pump(); else out.onIdle?.();
    }
    out.say = (text) => {
      if (out.held) { out.held += ' ' + text; return; } // le son est bloqué : dit après le prochain toucher
      for (const t of chunks(text)) jobs.push({ text: t });
      if (playing && jobs.length && out.server !== false && out.live?.live) prepare(jobs[0]);
      pump();
    };
    // une courte phrase, tout de suite, par la voix du téléphone, hors de la file ; finie, ou CUE_MS au plus
    out.cue = (text) => new Promise((resolve) => {
      if (!synth) { resolve(); return; }
      const u = new root.SpeechSynthesisUtterance(text);
      u.lang = 'fr-FR';
      const v = pickVoice(synth.getVoices());
      if (v) u.voice = v;
      const t = setTimeout(() => { synth.cancel(); resolve(); }, LIMITS.CUE_MS);
      u.onend = u.onerror = () => { clearTimeout(t); resolve(); };
      try { synth.speak(u); } catch { clearTimeout(t); resolve(); }
    });
    out.talking = () => playing || jobs.length > 0;
    out.wake = () => {};
    out.stop = () => {
      gen++;
      playing = false;
      out.held = '';
      out.live?.ctrl?.abort();
      out.live = null;
      for (const j of jobs.splice(0)) j.ctrl?.abort();
      const c = cut;
      cut = null;
      c?.();
      try { if (synth?.speaking || synth?.pending) synth.cancel(); } catch { /* pas de synthèse */ }
    };
    // à appeler dans un geste ; retenté au geste suivant tant que le téléphone a refusé (page ouverte par Siri)
    out.unlock = () => {
      if (unlocked || playing) return;
      try { if (synth) synth.speak(new root.SpeechSynthesisUtterance('')); } catch { /* rien */ }
      try { audio.onended = audio.onerror = null; audio.src = silentWav(); audio.play().then(() => { unlocked = true; }, () => {}); } catch { /* rien */ }
    };
    return out;
  }

  // ---------- la conversation ----------
  // d.phase(nom, texte, souci) nom : 'idle' | 'listen' | 'think' | 'speak' ; d.heard(texte) ; d.answer(markdown) ;
  // d.level(0…1) ; d.waiting(n cartes à valider) ; d.cards() leur nombre ; d.hands() mains libres ; d.busy() une réponse
  // en cours ; d.abort() ; d.ask(texte, { retry, onText, onSay, onStep }) → { answer, error, again, offer } ou null ; d.money(vrai / faux) montre son bouton
  // « Allumer et répondre », et offer() → { text, retry, drop } ou { error } ;
  // d.transcribe(base64, signal) → { text, fixes } ; d.fix(texte, signal) → de même ; d.explain(erreur) en français ;
  // d.ear() qui écoute sur un iPhone : 'cortex' (jamais Apple) ou, s'il l'a choisie, 'apple' (après un toucher) ; '' ailleurs ;
  // d.who('apple' | 'cortex') : qui écoute là ; d.trace(écoute) : la trace d'une écoute (lib/voice-trace.js), jamais un mot
  function voiceTalk(d, out) {
    const Rec = root.SpeechRecognition || root.webkitSpeechRecognition;
    const mic = { stream: null, ctx: null, an: null, buf: null, opening: null, id: 0 };
    const st = { open: false, gen: 0, phase: 'idle', misses: 0, redo: null, cap: null, rec: null, spoken: 0, asking: false, silent: false, resume: false, away: false, lock: null, trace: null, timers: new Set() };
    const talk = { supported: () => Boolean(Rec || micOk() || (out.ears === null && canRecord())), isOpen: () => st.open };
    // Apple comprend très bien juste après un toucher ; ensuite l'iPhone la laisse souvent sourde, sans le dire (bugs.webkit.org
    // 321436), et rien ne la distingue d'un silence. Elle n'écoute donc que la phrase qui suit un toucher ; toutes les
    // autres sont pour l'oreille du serveur, dont le niveau du micro montre qu'elle entend.
    const wants = () => d.ear?.() || '';
    // iPhone, l'oreille du serveur : le micro s'ouvre dans le toucher et reste ouvert jusqu'à la fin de la conversation. Ouvert
    // sans toucher, il n'a donné que des zéros sur un vrai iPhone (trace du 24 décembre 2026) : on demande plutôt un toucher
    const keeps = () => wants() === 'cortex';
    const micTouch = () => { if (keeps() && canRecord() && !hidden()) micOpen().catch(() => {}); }; // à appeler dans le geste, avant toute attente ; un refus est dit par l'écoute
    const canRecord = () => Boolean(root.MediaRecorder && navigator.mediaDevices?.getUserMedia);
    const micOk = () => Boolean(out.ears && canRecord());

    function phase(p, text, trouble) { st.phase = p; d.phase(p, text || '', Boolean(trouble)); }
    const idle = (text) => { micClose(); phase('idle', text); };
    // ----- la trace : qui a écouté, combien de temps, ce que le téléphone a annoncé, le niveau ; pour ne plus deviner -----
    const jot = (t, name) => { if (t && t.events.length < 24) t.events.push([name, Date.now() - t.from]); };
    function traceNew(ear, touch) { traceEnd('quitte'); st.trace = { ear, touch: Boolean(touch), from: Date.now(), events: [], max: 0, bytes: 0, rec: null }; return st.trace; }
    // l'écoute est finie, son résultat vient ; l'état du micro à cet instant
    const traceTake = () => {
      const t = st.trace;
      st.trace = null;
      if (!t) return t;
      t.ms = Date.now() - t.from;
      const k = mic.stream?.getAudioTracks()[0];
      if (k && t.ear === 'cortex') t.mic = { muted: k.muted, ready: k.readyState, ctx: mic.ctx?.state };
      return t;
    };
    const traceGot = (t, got) => { if (t) d.trace?.({ ear: t.ear, touch: t.touch, ms: t.ms, events: t.events, max: t.max, bytes: t.bytes, rec: t.rec, ...t.mic, got }); };
    function traceEnd(got) { traceGot(traceTake(), got); }
    // un souci : dit à l'écran ; redo = ce que fait le prochain toucher (sinon : écouter)
    function trouble(text, redo) { micClose(); st.redo = redo || null; phase('idle', text, true); }
    function later(f, ms) { const t = setTimeout(() => { st.timers.delete(t); f(); }, ms); st.timers.add(t); return t; }
    function every(f, ms) { const t = setInterval(f, ms); st.timers.add(t); return t; }
    function calm() { for (const t of st.timers) { clearTimeout(t); clearInterval(t); } st.timers.clear(); d.level(0); }
    // une nouvelle étape : tout ce que l'ancienne attendait ne compte plus
    function turn() {
      traceEnd('quitte');
      calm();
      capDrop();
      recDrop();
      st.redo = null;
      st.asking = false;
      if (st.offer) { st.offer = null; d.money(false); }
      return ++st.gen;
    }
    const live = (gen) => st.open && gen === st.gen;

    // ----- le micro -----
    async function micOpen() {
      if (mic.stream?.active) { mic.ctx?.resume?.().catch?.(() => {}); return; }
      if (mic.opening) { await mic.opening; return; }
      const opening = (async () => {
        const id = mic.id;
        // le son d'abord, dans le même geste que le micro : après une attente, l'iPhone peut le laisser arrêté
        const ctx = new (root.AudioContext || root.webkitAudioContext)();
        ctx.resume?.().catch?.(() => {});
        let stream;
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch (e) { ctx.close?.().catch(() => {}); throw e; }
        if (id !== mic.id || !st.open || hidden()) { for (const t of stream.getTracks()) t.stop(); ctx.close?.().catch(() => {}); return; } // fermé pendant la demande
        mic.stream = stream;
        for (const t of stream.getTracks()) {
          t.addEventListener('ended', () => { if (mic.stream === stream) micLost(true); });
          t.addEventListener('mute', () => { if (mic.stream === stream) jot(st.trace, 'muted'); });
          t.addEventListener('unmute', () => { if (mic.stream === stream) jot(st.trace, 'unmuted'); });
        }
        ctx.addEventListener?.('statechange', () => { if (mic.ctx === ctx) jot(st.trace, 'ctx:' + ctx.state); });
        mic.ctx = ctx;
        mic.an = mic.ctx.createAnalyser();
        mic.an.fftSize = 1024;
        mic.ctx.createMediaStreamSource(stream).connect(mic.an);
        mic.buf = new Float32Array(mic.an.fftSize);
        mic.ctx.resume?.().catch?.(() => {});
      })();
      mic.opening = opening;
      try { await opening; } finally { if (mic.opening === opening) mic.opening = null; }
    }
    function micClose() {
      const { stream, ctx } = mic;
      Object.assign(mic, { stream: null, ctx: null, an: null, buf: null, opening: null, id: mic.id + 1 }); // une demande en route ne compte plus
      for (const t of stream?.getTracks() || []) t.stop();
      ctx?.close?.().catch(() => {});
    }
    function micLevel() {
      if (!mic.an) return 0;
      mic.an.getFloatTimeDomainData(mic.buf);
      let sum = 0;
      for (const v of mic.buf) sum += v * v;
      return Math.sqrt(sum / mic.buf.length);
    }
    // un appel, une autre appli, un micro muet : ce qui était déjà dit part ; sinon rouvert, et si rien n'y fait, dit
    function micLost(gone) {
      const c = st.cap;
      if (c?.speech) { capSend(); return; }
      if (st.phase !== 'listen') { micClose(); return; }
      if (!keeps() && c && c.again < 2 && (c.alive || !c.again) && !hidden()) {
        jot(st.trace, 'rouvert');
        calm();
        capDrop();
        micClose();
        listenMic(c.gen, { quiet: true, touch: c.touch, relay: c.relay, again: c.again + 1 });
        return;
      }
      traceEnd(gone ? 'coupe' : 'muet');
      turn();
      trouble(gone ? 'Le micro s\'est coupé (appel, autre appli). Touche pour reprendre.' : 'Je n\'entends rien du micro. Touche pour parler.');
    }
    function capDrop() { const c = st.cap; st.cap = null; if (c) { try { c.rec.stop(); } catch { /* déjà arrêté */ } } }
    function capSend(text) {
      const c = st.cap;
      if (!c) return;
      st.cap = null;
      calm();
      if (!c.speech) { capStopRec(c); traceEnd('silence'); if (wants() === 'apple') { turn(); idle(); } else miss("Je n'ai rien entendu. Touche pour parler."); return; }
      const trace = traceTake();
      phase('think', text || 'Je t\'ai entendu, je transcris…');
      let once = false;
      const go = () => { if (once) return; once = true; if (live(c.gen)) transcribe(new Blob(c.parts, { type: c.rec.mimeType || c.type || 'audio/webm' }), trace, c.cut); else traceGot(trace, 'quitte'); };
      c.rec.onstop = go;
      capStopRec(c);
      later(go, 1500); // la fin de l'enregistrement pas annoncée
    }
    const capStopRec = (c) => { try { c.rec.stop(); } catch { /* déjà arrêté */ } };
    function miss(text) {
      if (d.hands() && ++st.misses < 3) listen(); else { turn(); idle(text); }
    }

    // tu parlais déjà quand l'oreille du serveur a pris la suite d'Apple : une phrase sans son début peut dire le contraire
    // (« n'envoie pas »), elle ne part jamais
    async function sayAgain() {
      const gen = turn();
      phase('think', MISSED);
      await out.cue(MISSED);
      if (!live(gen)) return;
      if (hidden()) { pause(); return; }
      listenMic(gen, { quiet: true });
    }

    // o.touch : tu viens de toucher ; o.quiet : l'écran ne change pas pendant que le micro s'ouvre ; o.relay : à la suite
    // d'Apple, qui a pu perdre des mots ; o.again : combien de fois rouvert
    async function listenMic(gen, o = {}) {
      if (keeps() && !o.touch && !mic.stream?.active && !mic.opening) { idle('Touche la bulle pour parler.'); return; }
      const opening = () => phase('think', 'J\'ouvre le micro…');
      const trace = o.again ? st.trace : traceNew('cortex', o.touch);
      if (mic.stream?.active) jot(trace, 'garde');
      const slow = o.quiet ? later(opening, LIMITS.OPEN_MS) : opening();
      try { await micOpen(); } catch (e) {
        if (!live(gen)) return;
        clearTimeout(slow);
        traceEnd(e?.name === 'NotAllowedError' ? 'refus' : 'coupe');
        trouble(e?.name === 'NotAllowedError' ? 'Micro refusé. Autorise le micro pour Cortex dans les réglages du navigateur, puis touche la bulle.'
          : e?.name === 'NotFoundError' ? 'Aucun micro trouvé. Touche pour réessayer.'
            : 'Le micro est pris par une autre appli (un appel ?). Touche pour réessayer.');
        return;
      }
      if (!live(gen)) { if (!st.open) micClose(); return; }
      if (!mic.stream) { clearTimeout(slow); if (hidden()) pause(); return; }
      // sans geste (page ouverte par Siri), ou après la voix de Cortex, l'iPhone garde parfois le son arrêté : ne pas prétendre écouter
      for (let i = 0; mic.ctx?.state !== 'running' && i * 50 < LIMITS.WAKE_MS; i++) await sleep(50);
      if (!live(gen)) return;
      clearTimeout(slow);
      if (hidden()) { pause(); return; }
      if (mic.ctx?.state !== 'running') {
        if (!keeps() && !o.again && o.quiet) { jot(trace, 'rouvert'); micClose(); listenMic(gen, { ...o, again: 1 }); return; }
        traceEnd('muet');
        idle('Touche la bulle pour commencer.');
        return;
      }
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'].find((t) => root.MediaRecorder.isTypeSupported?.(t)) || '';
      let rec;
      try { rec = new MediaRecorder(mic.stream, type ? { mimeType: type } : undefined); } catch { trouble('Le téléphone refuse d\'enregistrer. Touche pour réessayer.'); return; }
      const cap = { rec, type, gen, parts: [], speech: false, cut: false, alive: false, again: o.again || 0, touch: o.touch, relay: o.relay };
      rec.ondataavailable = (e) => { if (!e.data?.size) return; cap.parts.push(e.data); if (trace) trace.bytes += e.data.size; };
      rec.onerror = () => { if (st.cap === cap) micLost(true); };
      try { rec.start(250); } catch { trouble('Le micro s\'est coupé. Touche pour reprendre.'); return; }
      st.cap = cap;
      d.heard('');
      phase('listen');
      d.who?.('cortex');
      const level = vad({ nobody: LIMITS.NOBODY_MS, long: LIMITS.LONG_MS });
      const from = Date.now();
      let sound = from;
      let zero = false;
      let probed = from;
      let probing = false;
      every(() => {
        if (st.cap !== cap) return;
        const now = Date.now();
        const lvl = micLevel();
        // un vrai micro a toujours un peu de souffle : zéro tout rond, ou le son interrompu par le téléphone, et rien ne viendrait plus.
        // (rouvert deux fois et vivant à chaque fois : ce téléphone rend le silence par des zéros, il écoute bien)
        if (mic.ctx?.state === 'running' && (lvl > 0 || (cap.alive && cap.again >= 2))) { sound = now; if (lvl > 0) cap.alive = true; }
        if (now - sound > LIMITS.DEAD_MS && !keeps()) { micLost(); return; }
        // gardé ouvert : l'iPhone filtre le bruit, un silence peut y valoir zéro. On le dit sans rien fermer ; la bulle envoie
        // l'enregistrement même si le niveau ne montre rien
        if (keeps() && now - sound > LIMITS.DEAD_MS !== zero) {
          zero = !zero;
          mic.ctx?.resume?.().catch?.(() => {});
          if (!cap.speech) phase('listen', zero ? 'Je n\'entends rien encore. Parle, puis touche la bulle.' : '');
        }
        if (keeps() && (zero || cap.file) && !probing && now - probed > LIMITS.PROBE_MS && (cap.file || !cap.speech)) {
          probing = true;
          recorded(cap).then((r) => {
            probing = false;
            probed = Date.now();
            if (st.cap !== cap || !r) return;
            cap.read = true;
            if (trace) trace.rec = Math.max(trace.rec || 0, r.max);
            if (r.start && !cap.speech) { cap.speech = cap.file = true; jot(trace, 'parle'); phase('listen', 'Je t\'écoute… (je réponds quand tu te tais)'); }
            if (r.end && cap.file) capSend();
          });
        }
        if (trace) trace.max = Math.max(trace.max, lvl);
        d.level(Math.min(1, lvl * 12));
        const e = level.push(lvl, now);
        if (e === 'start') { jot(trace, 'parle'); cap.cut = Boolean(cap.relay) && now - from < 500; }
        if (e === 'start') { cap.speech = true; phase('listen', 'Je t\'écoute… (je réponds quand tu te tais)'); }
        else if (e === 'end') capSend();
        else if (e === 'long') capSend('Une minute de parole : j\'envoie ce que tu as dit…');
        else if (e === 'none') {
          // pas relu, donc pas prouvé vide : il part, l'oreille du serveur dira
          if (keeps() && !cap.alive && !cap.speech && !cap.read && cap.parts.length) cap.speech = true;
          if (keeps() && !cap.alive && !cap.speech) micLost(); else capSend();
        }
      }, 50);
    }
    // le niveau mesuré en direct peut mentir (zéro alors que la voix s'enregistre) : relu dans l'enregistrement, avec la même
    // détection de voix. Des octets seuls ne prouvent rien, un silence en donne aussi. → { max, start, end }, ou null s'il ne se lit pas
    async function recorded(cap) {
      try {
        const OC = root.OfflineAudioContext || root.webkitOfflineAudioContext;
        const bytes = await new Blob(cap.parts, { type: cap.rec.mimeType || cap.type || 'audio/webm' }).arrayBuffer();
        const sound = (await new OC(1, 1, 16000).decodeAudioData(bytes)).getChannelData(0);
        const voice = vad({ nobody: Infinity, long: Infinity });
        const r = { max: 0, start: false, end: false };
        for (let i = 0; i + 800 <= sound.length && !r.end; i += 800) { // 50 ms
          let sum = 0;
          for (let j = i; j < i + 800; j++) sum += sound[j] * sound[j];
          const lvl = Math.sqrt(sum / 800);
          r.max = Math.max(r.max, lvl);
          const e = voice.push(lvl, 1 + i / 16);
          if (e === 'start') r.start = true; else if (e === 'end') r.end = true;
        }
        return r;
      } catch { return null; }
    }
    const b64 = (blob) => new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
    // l'enregistrement est gardé jusqu'à ce qu'il soit compris : une coupure du réseau ne fait rien répéter
    async function transcribe(blob, trace, cut) {
      const gen = turn();
      phase('think', 'Je t\'ai entendu, je transcris…');
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), LIMITS.STT_MS);
      let got = null;
      try { got = await d.transcribe(await b64(blob), c.signal); } catch (e) {
        traceGot(trace, 'panne');
        if (!live(gen)) return;
        if (e.status === 503 && Rec && wants() !== 'cortex') { out.ears = false; trouble('L\'oreille du serveur ne répond pas : je passe à celle du téléphone. Touche et répète.'); return; }
        const why = e.name === 'AbortError' ? 'La transcription est trop longue.' : d.explain(e);
        trouble(`${why} Touche pour renvoyer ce que tu as dit.`, () => transcribe(blob, null, cut));
        return;
      } finally { clearTimeout(t); }
      const text = String(got?.text || '').trim();
      traceGot(trace, !text ? 'vide' : cut ? 'debut' : 'mots');
      if (!live(gen)) return;
      if (!text) { miss('Je n\'ai pas compris. Touche pour répéter.'); return; }
      if (cut) { sayAgain(); return; }
      d.heard(text, got.fixes);
      ask(text);
    }

    // ----- la reconnaissance du téléphone : d'abord sur iPhone, ailleurs sans l'oreille du serveur -----
    function recDrop() { const r = st.rec; st.rec = null; if (r) { r.onend = r.onresult = r.onerror = null; try { r.abort(); } catch { /* déjà arrêtée */ } } }
    // Apple n'a pas donné un mot (silence, sourde, refusée, sans réseau : elle ne dit pas lequel) : l'oreille du serveur
    // continue la même écoute, sans rien dire ni changer à l'écran. Faux : elle n'est pas là
    function relay(got) {
      if (!micOk() && (out.ears !== null || !canRecord())) return false;
      const r = st.rec;
      const missed = Date.now() - (st.trace?.from || 0) > 500; // elle a eu le temps de perdre des mots
      traceEnd(got);
      const gen = turn();
      const go = async () => {
        if (out.ears === null) await out.check(); // refusée avant même que le serveur ait dit s'il a une oreille
        if (!live(gen)) return;
        if (micOk()) listenMic(gen, { quiet: true, relay: missed }); else idle('Touche la bulle pour parler.');
      };
      if (!r) { go(); return true; }
      const free = later(() => { r.onend = null; go(); }, LIMITS.FREE_MS);
      r.onend = () => { r.onend = null; clearTimeout(free); go(); };
      return true;
    }
    function listenRec(gen, touch) {
      micClose(); // les deux ensemble : l'iPhone rend l'un des deux muet
      const first = wants() === 'apple';
      const trace = traceNew(first ? 'apple' : 'tel', touch);
      const r = new Rec();
      st.rec = r;
      r.lang = 'fr-FR';
      r.interimResults = true;
      r.continuous = false;
      let heard = '';
      let quiet = 0;
      const end = async (over) => {
        if (!live(gen) || st.rec !== r) return;
        if (over) { r.onend = r.onresult = r.onerror = null; st.rec = null; } else recDrop(); // finie d'elle-même : ne pas la couper
        const said = heard.trim();
        if (!said) {
          if (!first) { traceEnd('rien'); miss("Je n'ai rien entendu. Touche pour parler."); } else if (!relay('rien')) { traceEnd('rien'); turn(); idle(); }
          return;
        }
        traceEnd('mots');
        calm();
        phase('think');
        const c = new AbortController();
        const t = setTimeout(() => c.abort(), LIMITS.FIX_MS);
        let got = null;
        try { got = await d.fix?.(said, c.signal); } catch { /* le texte tel qu'entendu */ } finally { clearTimeout(t); }
        if (!live(gen)) return;
        const text = String(got?.text || '').trim() || said;
        d.heard(text, got?.fixes);
        ask(text);
      };
      const stop = () => { try { r.stop(); } catch { /* déjà arrêtée */ } later(() => end(false), LIMITS.REC_STOP_MS); };
      r.finish = () => { jot(trace, 'touche'); stop(); };
      for (const n of ['start', 'audiostart', 'soundstart', 'speechend', 'soundend', 'audioend', 'nomatch']) r['on' + n] = () => jot(trace, n);
      r.onspeechstart = () => { r.speech = true; jot(trace, 'speechstart'); };
      const pass = first ? later(() => relay('attente'), LIMITS.APPLE_MS) : 0;
      const nobody = later(stop, LIMITS.NOBODY_MS);
      r.onresult = (e) => {
        if (!live(gen)) return;
        heard = Array.from(e.results).map((x) => x[0].transcript).join('');
        if (!heard.trim()) return;
        if (!r.words) jot(trace, 'result');
        r.words = true;
        clearTimeout(pass);
        r.speech = true;
        d.heard(heard);
        clearTimeout(nobody);
        clearTimeout(quiet);
        quiet = later(stop, e.results[e.results.length - 1].isFinal ? LIMITS.REC_FINAL_MS : LIMITS.REC_QUIET_MS);
      };
      r.onerror = (e) => {
        jot(trace, 'error:' + e.error);
        if (!live(gen)) return;
        const bad = { 'not-allowed': 'refus', 'service-not-allowed': 'refus', 'language-not-supported': 'refus', 'audio-capture': 'coupe', network: 'reseau' }[e.error];
        if (first && !heard && bad && relay(bad)) return; // un micro refusé, l'oreille du serveur le dira
        const why = { 'not-allowed': 'Touche la bulle pour parler (autorise le micro si le téléphone le demande).', 'service-not-allowed': 'La dictée du téléphone est coupée : active-la dans ses réglages (iPhone : Clavier, Dictée), puis touche la bulle.', network: 'La reconnaissance du téléphone a besoin d\'Internet. Touche pour réessayer.', 'audio-capture': 'Le micro est pris par une autre appli. Touche pour réessayer.' }[e.error];
        if (why) { traceEnd(bad); turn(); trouble(why); }
      };
      r.onend = () => { jot(trace, 'end'); end(true); };
      d.heard('');
      d.who?.(first ? 'apple' : '');
      phase('listen');
      try { r.start(); } catch { if (!first || !relay('refus')) { turn(); idle('Touche la bulle pour parler.'); } }
    }

    // touch : tu viens de toucher l'écran, la seule fois où Apple écoute vraiment
    function listen(touch) {
      if (!st.open) return;
      out.stop();
      const gen = turn();
      if (hidden()) { pause(); return; }
      if (Rec && wants() === 'apple' && touch) listenRec(gen, touch);
      else if (micOk()) listenMic(gen, { touch, quiet: !touch });
      else if (Rec && wants() === 'apple') {
        phase('think');
        out.check().then(() => { if (!live(gen)) return; if (micOk() && !hidden()) listenMic(gen, { quiet: true }); else idle('Touche la bulle pour parler.'); });
      }
      else if (Rec && wants() !== 'cortex') listenRec(gen, touch);
      else trouble('Je ne peux pas t\'entendre : l\'oreille du serveur ne répond pas. Touche pour réessayer, ou écris.', start);
    }

    // ----- demander, dire -----
    // ce que Cortex choisit de dire (lib/aloud.js) ; sans lui, la réponse lue pendant qu'elle arrive : chaque phrase
    // finie part dans la file
    function feed(answer, final) {
      if (st.told) return;
      const rest = answer.slice(st.spoken);
      const n = speechCut(rest, final);
      if (!n) return;
      st.spoken += n;
      const text = speakable(rest.slice(0, n), Infinity); // tout : elle est dite par morceaux
      if (text) out.say(text);
    }
    async function ask(text, retry = false) {
      const gen = turn();
      st.misses = 0;
      st.spoken = 0;
      st.told = false;
      st.away = false;
      st.silent = false;
      st.asking = true;
      const cards = d.cards();
      d.answer('');
      d.offer?.('');
      d.waiting(0);
      phase('think');
      for (let i = 0; d.busy() && i < 40; i++) await sleep(50); // la réponse d'avant, qu'on vient de couper
      if (!live(gen)) return;
      let slow = 0;
      const wait = () => { clearTimeout(slow); slow = later(() => { if (live(gen) && st.asking && st.phase === 'think') phase('think', 'C\'est plus long que d\'habitude… touche pour annuler'); }, LIMITS.SLOW_MS); };
      wait();
      const r = await d.ask(text, {
        retry,
        onText: (a) => { if (!live(gen)) return; wait(); d.answer(a); feed(a, false); },
        onSay: (t) => { if (!live(gen)) return; wait(); st.told = true; const say = speakable(t, Infinity); if (say) out.say(say); },
        onStep: (label) => { if (!live(gen)) return; wait(); if (!out.talking()) phase('think', label + '…'); },
      });
      if (!live(gen)) return;
      clearTimeout(slow);
      st.asking = false;
      if (!r) { trouble('Une réponse est déjà en cours. Touche pour l\'arrêter et parler.'); return; }
      if (r.answer) feed(r.answer, true);
      d.offer?.(r.error ? '' : r.say || ''); // des réponses à toucher, sous ce qu'il dit
      const again = r.again ? () => { r.again(); d.heard(text); ask(text, true); } : null;
      const tail = again ? ' Touche pour reposer la question.' : ' Touche pour parler.';
      if (r.error) st.after = () => trouble((st.away ? 'La réponse a été coupée pendant que tu étais ailleurs.' : r.error) + tail, again);
      else if (r.offer) {
        st.offer = r.offer;
        d.money(true);
        st.after = () => idle('Touche le bouton, ou la bulle pour parler'); // au doigt : le micro reste fermé
      } else if (!r.answer.trim()) st.after = () => trouble('Je n\'ai pas eu de réponse.' + tail, again);
      else if (st.silent) st.after = () => trouble(NO_VOICE);
      else {
        st.after = () => {
          const added = d.cards() - cards;
          if (added > 0) d.waiting(added); // lue à voix haute par Cortex : « ok » suffit, donc on réécoute
          if (hidden()) pause();
          else if (d.hands()) later(() => { if (live(gen)) listen(); }, 350); // le haut-parleur libéré d'abord
          else idle();
        };
      }
      settle();
    }
    // ce qui se finit tout seul (un mail parti) : dit, puis on réécoute ; jamais par-dessus ce qui est dit ou se cherche
    talk.tell = (text) => {
      if (!st.open || !text || st.asking || st.phase === 'think' || st.cap?.speech || st.rec?.speech || hidden()) return;
      if (st.phase === 'speak') { out.say(text); return; }
      const again = st.phase === 'listen';
      turn();
      if (!keeps()) micClose();
      d.answer(text);
      st.after = () => { if (again) listen(); else idle(); };
      out.say(text);
    };
    // « Allumer et répondre », touché : la même question repart, et sa réponse est dite
    talk.accept = async () => {
      const offer = st.offer;
      if (!st.open || !offer) return;
      out.unlock();
      micTouch();
      out.stop();
      st.after = null;
      const gen = turn();
      phase('think');
      const r = await offer();
      if (!live(gen)) return;
      if (r.error) { st.offer = offer; d.money(true); trouble(r.error + ' Touche pour réessayer.', talk.accept); return; }
      r.drop();
      d.heard(r.text);
      ask(r.text, r.retry);
    };
    function settle() {
      if (!st.open || st.asking || !st.after || out.talking() || out.held) return;
      const f = st.after;
      st.after = null;
      f();
    }
    talk.onStart = () => { if (st.open && st.phase !== 'listen') phase('speak', out.phone && out.server === false ? 'Je réponds avec la voix du téléphone… touche pour me couper' : ''); };
    talk.onIdle = () => { if (!st.open) return; if (st.asking) phase('think', 'Je continue…'); else settle(); };
    talk.onTrouble = (how) => {
      if (how === 'muet') { st.silent = true; if (!st.asking) st.after = null; trouble(NO_VOICE); return; }
      phase('idle', 'Le téléphone bloque le son. Touche la bulle pour m\'entendre.', true);
    };

    // ----- l'écran verrouillé, une autre appli -----
    function pause() { st.resume = true; idle('En pause. Touche pour reprendre.'); }
    talk.hide = () => {
      if (!st.open) return;
      if (st.phase === 'listen' || (mic.opening && !st.asking && st.phase !== 'speak') || (st.phase === 'think' && !st.asking && !d.busy() && st.cap)) { turn(); pause(); return; }
      if (st.asking) st.away = true;
      micClose();
    };
    talk.show = () => {
      if (!st.open) return;
      lock();
      out.check();
      out.wake();
      if (st.resume && st.phase === 'idle') { st.resume = false; if (d.hands()) listen(); }
    };
    function lock() { if (st.open && navigator.wakeLock && !hidden()) navigator.wakeLock.request('screen').then((l) => { if (st.open) st.lock = l; else l.release().catch(() => {}); }).catch(() => {}); }

    async function start() {
      const gen = turn();
      micTouch();
      if (d.busy()) {
        phase('think', 'Je finis la réponse en cours… touche pour l\'arrêter');
        const t = every(() => { if (!d.busy() && live(gen)) { clearInterval(t); listen(); } }, 200);
        return;
      }
      if (Rec && wants() === 'apple') out.check(); // pendant le geste : Safari peut l'exiger pour écouter
      else if (!out.ears) {
        const known = out.check();
        // sans réponse connue : l'attendre un peu (le geste reste valable), sinon l'autre reconnaissance
        if (out.ears === null || !Rec) { phase('think', 'Je me prépare…'); await Promise.race([known, sleep(3000)]); }
        if (!live(gen)) return;
      } else out.check();
      listen(true);
    }
    talk.open = () => {
      if (st.open) return;
      st.open = true;
      st.misses = 0;
      st.resume = false;
      out.unlock();
      d.heard('');
      d.answer('');
      d.waiting(0);
      lock();
      start();
    };
    talk.close = () => {
      if (!st.open) return;
      st.open = false;
      turn();
      st.after = null;
      micClose();
      out.stop();
      st.lock?.release().catch(() => {});
      st.lock = null;
    };
    // une réponse proposée, touchée : posée telle quelle, sans attendre la fin de ce qu'il dit
    talk.say = (text) => {
      if (!st.open || !text) return;
      if (d.busy()) d.abort();
      out.stop();
      out.unlock();
      if (keeps()) micTouch(); else micClose();
      st.after = null;
      d.heard(text);
      ask(text);
    };
    // « Corriger » : tout s'arrête, le temps de réécrire ; puis talk.say
    talk.hold = () => {
      if (!st.open) return;
      if (d.busy()) d.abort();
      out.stop();
      st.after = null;
      st.resume = false;
      turn();
      idle('Corrige, puis envoie.');
    };
    // « Répéter », ou un autre choix de qui écoute : la réponse en route s'arrête, et j'écoute
    talk.again = () => {
      if (!st.open) return;
      if (d.busy()) d.abort();
      out.unlock();
      st.after = null;
      st.misses = 0;
      st.resume = false;
      listen(true);
    };
    // la bulle touchée
    talk.tap = () => {
      if (!st.open) return;
      const held = out.held;
      if (held) { out.held = ''; out.unlock(); micTouch(); out.say(held); return; }
      out.unlock();
      micTouch();
      if (st.phase === 'listen') { // envoyé tel quel
        if (st.cap) { st.cap.speech = true; capSend(); } else st.rec?.finish();
        return;
      }
      const redo = st.redo;
      if (st.phase === 'idle' && redo) { st.redo = null; redo(); return; }
      if (d.busy()) d.abort();
      st.after = null;
      st.misses = 0;
      st.resume = false;
      listen(true);
    };
    return talk;
  }

  root.CortexTalk = { voiceOut, voiceTalk, LIMITS };
})(window);
