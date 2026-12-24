// Cortex sur téléphone : la conversation à voix haute, sans rien savoir de la mise en page. `voiceOut` fait parler
// (la voix du serveur, sinon celle du téléphone), `voiceTalk` mène la conversation (écouter, transcrire, demander,
// dire, réécouter). La page (public/m/voice.js) donne de quoi afficher et de quoi poser la question.
// Règles : l'écran dit toujours la vérité (écoute, réflexion, parole, souci) ; un toucher suffit pour repartir ; rien
// de ce que tu as dit n'est perdu sur une coupure ; le micro n'est ouvert que mode vocal ouvert et écran allumé.
(function (root) {
  'use strict';
  const { speakable, pickVoice, speechCut, chunks, vad, earNow, earAfter, earLost } = root.CortexVoice;
  // les attentes, en ms (raccourcies par les essais)
  const LIMITS = {
    TTS_MS: 20000, // une phrase fabriquée par le serveur ; au-delà, la voix du téléphone
    STALL_MS: 6000, // un lecteur qui n'avance plus
    RETRY_MS: 60000, // la voix du serveur en panne : réessayée après
    STT_MS: 45000, // la transcription
    NOBODY_MS: 20000, // personne ne parle
    LONG_MS: 60000, // la plus longue prise de parole
    SLOW_MS: 20000, // une réponse qui tarde : on le dit
    REC_QUIET_MS: 2500, // reconnaissance du téléphone : le silence après lequel on l'arrête nous-mêmes (la couper peut la rendre sourde ensuite)
    REC_FINAL_MS: 700, // … une fois sa phrase déclarée finie
    REC_STOP_MS: 2500, // … et l'attente de sa fin, que Safari n'annonce pas toujours
    REC_AGAIN_MS: 500, // elle a fini sans un mot : la pause avant de la relancer, plus longue à chaque fois (jamais de boucle rapide)
    CUE_MS: 3000, // la courte phrase du téléphone avant de l'écouter
    FIX_MS: 1500, // les noms propres vérifiés par Cortex ; au-delà, le texte tel quel
    WAKE_MS: 1200, // le son du micro qui démarre (l'iPhone peut exiger un toucher)
  };
  const NO_VOICE = 'Je n\'ai pas de voix ici : lis ma réponse. Touche pour parler.';
  const REPEAT = 'Répète, je t\'écoute.';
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
  // d.ear() qui écoute sur un iPhone : 'apple' (essayée d'abord) ou 'cortex' (jamais Apple) ; '' ailleurs ;
  // d.kept(état ?) ce que la reconnaissance d'Apple a donné ici, lu ou gardé ; d.who('apple' | 'cortex', perdue ?) : qui écoute là,
  // et si Apple a perdu plusieurs phrases de suite
  function voiceTalk(d, out) {
    const Rec = root.SpeechRecognition || root.webkitSpeechRecognition;
    const mic = { stream: null, ctx: null, an: null, buf: null, opening: null };
    const st = { open: false, gen: 0, phase: 'idle', misses: 0, redo: null, cap: null, rec: null, spoken: 0, asking: false, silent: false, resume: false, away: false, lock: null, doubt: '', relay: false, sign: '', signs: 0, tries: 0, timers: new Set() };
    const talk = { supported: () => Boolean(Rec || micOk() || (out.ears === null && canRecord())), isOpen: () => st.open };
    // ----- la reconnaissance d'Apple : essayée d'abord, jamais crue sur parole -----
    const wants = () => d.ear?.() || '';
    const ear = () => earNow(d.kept?.(), navigator.userAgent);
    const learn = (how) => { st.doubt = ''; if (wants() === 'apple') d.kept?.(earAfter(ear(), how)); };
    const canRecord = () => Boolean(root.MediaRecorder && navigator.mediaDevices?.getUserMedia);
    const micOk = () => Boolean(out.ears && canRecord());

    function phase(p, text, trouble) { st.phase = p; d.phase(p, text || '', Boolean(trouble)); }
    const idle = (text) => { micClose(); phase('idle', text); };
    // un souci : dit à l'écran ; redo = ce que fait le prochain toucher (sinon : écouter)
    function trouble(text, redo) { micClose(); st.redo = redo || null; phase('idle', text, true); }
    function later(f, ms) { const t = setTimeout(() => { st.timers.delete(t); f(); }, ms); st.timers.add(t); return t; }
    function every(f, ms) { const t = setInterval(f, ms); st.timers.add(t); return t; }
    function calm() { for (const t of st.timers) { clearTimeout(t); clearInterval(t); } st.timers.clear(); d.level(0); }
    // une nouvelle étape : tout ce que l'ancienne attendait ne compte plus
    function turn() {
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
      mic.opening = (async () => {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        if (!st.open || hidden()) { for (const t of stream.getTracks()) t.stop(); return; } // fermé pendant la demande
        mic.stream = stream;
        for (const t of stream.getTracks()) t.addEventListener('ended', () => { if (mic.stream === stream) micLost(); });
        const AC = root.AudioContext || root.webkitAudioContext;
        mic.ctx = new AC();
        mic.an = mic.ctx.createAnalyser();
        mic.an.fftSize = 1024;
        mic.ctx.createMediaStreamSource(stream).connect(mic.an);
        mic.buf = new Float32Array(mic.an.fftSize);
        mic.ctx.resume?.().catch?.(() => {});
      })();
      try { await mic.opening; } finally { mic.opening = null; }
    }
    function micClose() {
      const { stream, ctx } = mic;
      Object.assign(mic, { stream: null, ctx: null, an: null, buf: null });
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
    // un appel, une autre appli : ce qui était déjà dit part, sinon on le dit
    function micLost() {
      if (st.cap?.speech) { capSend(); return; }
      const was = st.phase === 'listen';
      if (was) { turn(); trouble('Le micro s\'est coupé (appel, autre appli). Touche pour reprendre.'); } else micClose();
    }
    function capDrop() { const c = st.cap; st.cap = null; if (c) { try { c.rec.stop(); } catch { /* déjà arrêté */ } } }
    function capSend(text) {
      const c = st.cap;
      if (!c) return;
      st.cap = null;
      calm();
      if (!c.speech) { capStopRec(c); if (st.relay) { turn(); idle(); } else miss("Je n'ai rien entendu. Touche pour parler."); return; }
      phase('think', text || 'Je t\'ai entendu, je transcris…');
      let once = false;
      const go = () => { if (once) return; once = true; if (live(c.gen)) transcribe(new Blob(c.parts, { type: c.rec.mimeType || c.type || 'audio/webm' })); };
      c.rec.onstop = go;
      capStopRec(c);
      later(go, 1500); // la fin de l'enregistrement pas annoncée
    }
    const capStopRec = (c) => { try { c.rec.stop(); } catch { /* déjà arrêté */ } };
    function miss(text) {
      if (d.hands() && ++st.misses < 3) listen(); else { turn(); idle(text); }
    }

    async function listenMic(gen, text) {
      phase('think', text || 'J\'ouvre le micro…');
      try { await micOpen(); } catch (e) {
        if (!live(gen)) return;
        trouble(e?.name === 'NotAllowedError' ? 'Micro refusé. Autorise le micro pour Cortex dans les réglages du navigateur, puis touche la bulle.'
          : e?.name === 'NotFoundError' ? 'Aucun micro trouvé. Touche pour réessayer.'
            : 'Le micro est pris par une autre appli (un appel ?). Touche pour réessayer.');
        return;
      }
      if (!live(gen)) { if (!st.open) micClose(); return; }
      if (!mic.stream) return;
      // sans geste (page ouverte par Siri), l'iPhone garde le son arrêté : ne pas prétendre écouter
      for (let i = 0; mic.ctx?.state !== 'running' && i * 50 < LIMITS.WAKE_MS; i++) await sleep(50);
      if (!live(gen)) return;
      if (mic.ctx?.state !== 'running') { phase('idle', 'Touche la bulle pour commencer.'); return; }
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'].find((t) => root.MediaRecorder.isTypeSupported?.(t)) || '';
      let rec;
      try { rec = new MediaRecorder(mic.stream, type ? { mimeType: type } : undefined); } catch { trouble('Le téléphone refuse d\'enregistrer. Touche pour réessayer.'); return; }
      const cap = { rec, type, gen, parts: [], speech: false };
      rec.ondataavailable = (e) => { if (e.data?.size) cap.parts.push(e.data); };
      rec.onerror = () => { if (st.cap === cap) micLost(); };
      try { rec.start(250); } catch { trouble('Le micro s\'est coupé. Touche pour reprendre.'); return; }
      st.cap = cap;
      d.heard('');
      phase('listen', text);
      const shown = () => d.who?.('cortex', earLost(ear()));
      shown();
      const level = vad({ nobody: LIMITS.NOBODY_MS, long: LIMITS.LONG_MS });
      let dead = 0;
      every(() => {
        if (st.cap !== cap) return;
        // le son interrompu par le téléphone : aucun niveau ne viendrait plus
        dead = mic.ctx?.state === 'running' ? 0 : dead + 1;
        if (dead > 30) { micLost(); return; }
        const lvl = micLevel();
        d.level(Math.min(1, lvl * 12));
        const e = level.push(lvl, Date.now());
        if (e === 'start' && st.doubt) { learn(st.doubt); shown(); } // tu parles bien, et Apple n'avait rien entendu
        if (e === 'start') { cap.speech = true; phase('listen', 'Je t\'écoute… (je réponds quand tu te tais)'); }
        else if (e === 'end') capSend();
        else if (e === 'long') capSend('Une minute de parole : j\'envoie ce que tu as dit…');
        else if (e === 'none') capSend();
      }, 50);
    }
    const b64 = (blob) => new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
    // l'enregistrement est gardé jusqu'à ce qu'il soit compris : une coupure du réseau ne fait rien répéter
    async function transcribe(blob) {
      const gen = turn();
      phase('think', 'Je t\'ai entendu, je transcris…');
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), LIMITS.STT_MS);
      let got = null;
      try { got = await d.transcribe(await b64(blob), c.signal); } catch (e) {
        if (!live(gen)) return;
        if (e.status === 503 && Rec && wants() !== 'cortex') { out.ears = false; trouble('L\'oreille du serveur ne répond pas : je passe à celle du téléphone. Touche et répète.'); return; }
        const why = e.name === 'AbortError' ? 'La transcription est trop longue.' : d.explain(e);
        trouble(`${why} Touche pour renvoyer ce que tu as dit.`, () => transcribe(blob));
        return;
      } finally { clearTimeout(t); }
      if (!live(gen)) return;
      const text = String(got?.text || '').trim();
      if (!text) { miss('Je n\'ai pas compris. Touche pour répéter.'); return; }
      d.heard(text, got.fixes);
      ask(text);
    }

    // ----- la reconnaissance du téléphone : d'abord sur iPhone, ailleurs sans l'oreille du serveur -----
    function recDrop() { const r = st.rec; st.rec = null; if (r) { r.onend = r.onresult = r.onerror = null; try { r.abort(); } catch { /* déjà arrêtée */ } } }
    // Apple a perdu ta phrase, preuves à l'appui : l'oreille du serveur la prend, celle-là seulement, et dira si tu parlais
    // bien (st.doubt). « Répète » seulement si tu avais pu parler : refusée, Apple n'a jamais écouté
    async function handOver(why) {
      const gen = turn();
      const text = why === 'refused' ? '' : REPEAT;
      if (text) {
        phase('think', text);
        await out.cue(text);
        if (!live(gen)) return;
        if (hidden()) { pause(); return; }
      }
      st.doubt = why === 'network' ? '' : why;
      st.relay = true;
      listenMic(gen, text);
    }
    // une preuve qu'Apple n'entend pas (why : 'deaf', 'refused', 'network') : deux de suite, et Cortex prend la phrase ; une
    // seule, on la relance. Faux : personne pour prendre la suite
    function lost(gen, why, until) {
      st.signs = st.sign === why ? st.signs + 1 : 1;
      st.sign = why;
      if (st.signs < (earLost(ear()) ? 1 : 2)) recAgain(gen, until);
      else if (micOk()) handOver(why);
      else return false;
      return true;
    }
    // elle a fini sans un mot, et ce n'est pas une panne : on la relance après une pause, sans rien changer à l'écran
    function recAgain(gen, until) {
      calm();
      recDrop();
      const wait = LIMITS.REC_AGAIN_MS * Math.min(++st.tries, 4);
      if (until - Date.now() < wait * 2) { turn(); idle(); return; }
      st.rec = { finish: () => { if (!lost(gen, 'deaf', Date.now() + LIMITS.NOBODY_MS)) recAgain(gen, Date.now() + LIMITS.NOBODY_MS); }, abort() {} }; // touchée pendant la pause
      later(() => { if (live(gen)) listenRec(gen, until); }, wait);
    }
    // until : une écoute relancée, et l'heure où l'on s'arrête si personne n'a parlé (le temps se compte en tout)
    async function listenRec(gen, until) {
      micClose(); // les deux ensemble : l'iPhone rend l'un des deux muet
      const first = wants() === 'apple';
      if (first && !until && ear().step !== 'plain') {
        phase('think', 'À toi dans un instant…');
        await out.cue('À toi, je t\'écoute.');
        if (!live(gen)) return;
        if (hidden()) { pause(); return; }
      }
      if (!until) until = Date.now() + LIMITS.NOBODY_MS;
      const r = new Rec();
      st.rec = r;
      r.lang = 'fr-FR';
      r.interimResults = true;
      r.continuous = false;
      let heard = '';
      let quiet = 0;
      let tapped = false;
      const end = async (over) => {
        if (!live(gen) || st.rec !== r) return;
        if (over) { r.onend = r.onresult = r.onerror = null; st.rec = null; } else recDrop(); // finie d'elle-même : ne pas la couper
        const said = heard.trim();
        if (!said) {
          if (!first) { miss("Je n'ai rien entendu. Touche pour parler."); return; }
          // tu parlais (elle l'a senti, ou tu dis avoir fini) et rien n'est venu : une preuve ; sinon, un silence
          const more = Date.now() + LIMITS.NOBODY_MS;
          if (tapped || r.speech) { if (!lost(gen, 'deaf', more)) recAgain(gen, more); return; }
          if (st.sign !== 'deaf') st.sign = '';
          recAgain(gen, until);
          return;
        }
        learn('ok');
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
      r.finish = () => { tapped = true; stop(); };
      r.onspeechstart = () => { r.speech = true; };
      const nobody = later(stop, Math.max(0, until - Date.now()));
      r.onresult = (e) => {
        if (!live(gen)) return;
        heard = Array.from(e.results).map((x) => x[0].transcript).join('');
        if (!heard.trim()) return;
        r.speech = true;
        d.heard(heard);
        clearTimeout(nobody);
        clearTimeout(quiet);
        quiet = later(stop, e.results[e.results.length - 1].isFinal ? LIMITS.REC_FINAL_MS : LIMITS.REC_QUIET_MS);
      };
      r.onerror = (e) => {
        if (!live(gen)) return;
        // refusée, sans réseau : deux fois de suite, l'oreille du serveur n'en a pas besoin (un micro refusé, elle le dira)
        const bad = { 'not-allowed': 'refused', 'service-not-allowed': 'refused', 'language-not-supported': 'refused', network: 'network' }[e.error];
        if (first && !heard && bad && lost(gen, bad, until)) return;
        const why = { 'not-allowed': 'Touche la bulle pour parler (autorise le micro si le téléphone le demande).', 'service-not-allowed': 'La dictée du téléphone est coupée : active-la dans ses réglages (iPhone : Clavier, Dictée), puis touche la bulle.', network: 'La reconnaissance du téléphone a besoin d\'Internet. Touche pour réessayer.', 'audio-capture': 'Le micro est pris par une autre appli. Touche pour réessayer.' }[e.error];
        if (why) { turn(); trouble(why); }
      };
      r.onend = () => end(true);
      d.heard('');
      d.who?.(first ? 'apple' : '');
      phase('listen');
      try { r.start(); } catch { if (!first || !lost(gen, 'refused', until)) { turn(); idle('Touche la bulle pour parler.'); } }
    }

    function listen() {
      if (!st.open) return;
      out.stop();
      const gen = turn();
      if (hidden()) { pause(); return; }
      Object.assign(st, { doubt: '', relay: false, sign: '', signs: 0, tries: 0 });
      if (Rec && wants() === 'apple') listenRec(gen);
      else if (micOk()) listenMic(gen);
      else if (Rec && wants() !== 'cortex') listenRec(gen);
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
      micClose();
      d.answer(text);
      st.after = () => { if (again) listen(); else idle(); };
      out.say(text);
    };
    // « Allumer et répondre », touché : la même question repart, et sa réponse est dite
    talk.accept = async () => {
      const offer = st.offer;
      if (!st.open || !offer) return;
      out.unlock();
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
      if (st.phase === 'listen' || mic.opening || (st.phase === 'think' && !st.asking && !d.busy() && st.cap)) { turn(); pause(); return; }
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
      listen();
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
      micClose();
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
      listen();
    };
    // la bulle touchée
    talk.tap = () => {
      if (!st.open) return;
      const held = out.held;
      if (held) { out.held = ''; out.unlock(); out.say(held); return; }
      out.unlock();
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
      listen();
    };
    return talk;
  }

  root.CortexTalk = { voiceOut, voiceTalk, LIMITS };
})(window);
