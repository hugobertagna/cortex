// Cortex sur téléphone : outils de la page mobile (public/m/), sans dépendance au navigateur pour être
// testés par require(). Le flux de l'assistant (événements « data: {…} »), le texte lu à voix haute
// (le Markdown devient des phrases simples) et le choix d'une voix française.
(function (root) {
  'use strict';
  const MAX_SPEECH = 1500;
  const PLACEHOLDERS = new Set(['(code)', '(tableau)']);

  // morceaux reçus -> événements complets + reste à compléter par le morceau suivant
  function parseEvents(buf) {
    const events = [];
    let rest = String(buf || '');
    let i;
    while ((i = rest.indexOf('\n\n')) >= 0) {
      const chunk = rest.slice(0, i);
      rest = rest.slice(i + 2);
      if (!chunk.startsWith('data: ')) continue;
      try { events.push(JSON.parse(chunk.slice(6))); } catch { /* ligne illisible */ }
    }
    return { events, rest };
  }

  // Markdown -> texte à lire : liens, emphases et titres deviennent du texte, le code et les tableaux un mot
  function speakable(md, max = MAX_SPEECH) {
    let s = String(md || '')
      .replace(/```[\s\S]*?(```|$)/g, '\n(code)\n')
      .replace(/(^|\n)(\|[^\n]*\|[ \t]*(\n|$))+/g, '\n(tableau)\n')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, '(lien)')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/(\*|_)(\S(?:.*?\S)?)\1/g, '$2')
      .replace(/\*+/g, '') // une emphase coupée entre deux phrases
      .replace(/\s?(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200D|\uFE0F)+/gu, '');
    const lines = s.split('\n')
      .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/, '').trim())
      .filter(Boolean)
      .map((l) => (PLACEHOLDERS.has(l) || /[.!?…:;]$/.test(l) ? l : l + '.'));
    s = lines.join(' ');
    return s.length > max ? s.slice(0, max - 2).replace(/\s+\S*$/, '') + ' …' : s;
  }

  // une voix fr-FR, sinon une autre voix française, sinon aucune (la voix par défaut)
  function pickVoice(voices) {
    const list = Array.from(voices || []);
    return list.find((v) => /^fr[-_]FR/i.test(v.lang)) || list.find((v) => /^fr/i.test(v.lang)) || null;
  }

  // un point qui ne finit pas une phrase : une abréviation, une initiale, le numéro d'une ligne de liste
  const ABBR = /(?:^|[\s('’«])(?:M|MM|Mme|Mmes|Mlle|Dr|Pr|Me|St|Ste|art|chap|ex|env|fig|cf|p|pp|no|vol|tél|[A-Z])\.$|(?:^|\n)\s*\d+\.$/;

  // le mode vocal lit la réponse pendant qu'elle arrive : combien de caractères du reste non lu sont bons à dire
  // maintenant (jusqu'à la dernière phrase finie, jamais au milieu d'un bloc de code) ; à la fin, tout le reste
  function speechCut(rest, final) {
    rest = String(rest || '');
    if (final) return rest.length;
    const re = /[.!?…:;](?=\s)|\n/g;
    let end = 0;
    for (let m; (m = re.exec(rest));) if (m[0] !== '.' || !ABBR.test(rest.slice(Math.max(0, m.index - 12), m.index + 1))) end = m.index + 1;
    return (rest.slice(0, end).match(/```/g) || []).length % 2 ? 0 : end;
  }

  // un texte à dire en morceaux de quelques phrases (la voix du serveur commence vite, sans attendre tout le texte)
  // la première phrase part seule : le premier son vient plus tôt
  function chunks(text, max = 240) {
    const out = [];
    let cur = '';
    const parts = [];
    for (const part of String(text || '').split(/(?<=[.!?…;:])\s+/)) {
      if (!part) continue;
      if (parts.length && ABBR.test(parts[parts.length - 1])) parts[parts.length - 1] += ' ' + part; else parts.push(part);
    }
    for (const part of parts) {
      if (cur && ((cur + ' ' + part).length > max || (!out.length && cur.length > 40))) { out.push(cur); cur = part; } else cur = cur ? cur + ' ' + part : part;
      while (cur.length > max * 2) { const i = cur.lastIndexOf(' ', max) > 0 ? cur.lastIndexOf(' ', max) : max; out.push(cur.slice(0, i)); cur = cur.slice(i).trim(); }
    }
    if (cur) out.push(cur);
    return out;
  }

  // la fin de ta phrase, entendue au niveau du micro (push toutes les ~50 ms) : 'start' (tu parles), 'end' (tu t'es tu),
  // 'none' (personne), 'long' (trop long), sinon ''. Le bruit de fond = les moments les plus calmes des dernières
  // secondes ; au tout début il est supposé faible, sinon une voix qui commence aussitôt passerait pour du bruit.
  function vad({ nobody = 20000, long = 60000 } = {}) {
    const seen = [];
    let t0 = 0;
    let loud = 0;
    let first = 0;
    let last = 0;
    return {
      push(lvl, now) {
        if (!t0) t0 = now;
        seen.push(lvl);
        if (seen.length > 80) seen.shift();
        let floor = [...seen].sort((a, b) => a - b)[Math.floor(seen.length / 10)];
        if (now - t0 < 1500) floor = Math.min(floor, 0.02);
        // une fois la phrase commencée, une voix qui baisse compte encore
        const over = lvl > (first ? Math.max(0.009, floor * 1.8) : Math.max(0.012, floor * 2.6));
        loud = over ? loud + 1 : 0;
        if (!first) {
          if (loud >= 3) { first = last = now; return 'start'; }
          return now - t0 > nobody ? 'none' : '';
        }
        if (over) last = now;
        // après un début court (« Euh… »), un peu plus de patience
        if (now - last > (last - first < 1500 ? 1600 : 1200)) return 'end';
        return now - t0 > long ? 'long' : '';
      },
    };
  }

  // La reconnaissance d'Apple dans une page : elle comprend très bien, mais l'iPhone la laisse parfois sourde après une
  // écoute (elle dit écouter, rien ne vient, aucune erreur : bugs.webkit.org 321436). On la croit donc d'abord, à chaque
  // phrase, et on compte celles qu'elle a perdues de suite alors que l'oreille de Cortex, elle, entendait parler. Un silence
  // n'est jamais compté. step 'plain' : telle quelle ; 'cue' : une courte phrase de la voix du téléphone juste avant (ce qui
  // la réveille, d'après les essais publiés là). how : 'ok' (des mots sont venus), 'deaf' (sourde), 'refused' (Siri et la
  // dictée coupés). EAR_V : ce qu'une version d'avant avait retenu (un silence passait pour de la surdité) est oublié.
  const EAR_V = 2;
  const EAR_LOST = 2;
  function earNow(kept, ua) {
    const good = kept && kept.v === EAR_V && kept.ua === ua && ['plain', 'cue'].includes(kept.step) && kept.bad >= 0;
    return good ? kept : { v: EAR_V, ua, step: 'plain', bad: 0 }; // l'iPhone mis à jour : tout est à revoir
  }
  function earAfter(ear, how) {
    if (how === 'ok') return { ...ear, bad: 0 };
    const bad = ear.bad + 1;
    return { ...ear, step: how === 'deaf' && bad >= EAR_LOST ? 'cue' : ear.step, bad };
  }
  const earLost = (ear) => ear.bad >= EAR_LOST; // assez de preuves : dit à l'écran, et un seul raté suffit à passer la main

  const api = { parseEvents, speakable, pickVoice, speechCut, chunks, vad, earNow, earAfter, earLost };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexVoice = api;
})(typeof self !== 'undefined' ? self : this);
