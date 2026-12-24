// Une réponse de l'assistant, mise en forme à l'affichage (PC, téléphone, voix), depuis le texte tel qu'il l'a écrit :
// l'essentiel d'abord et le reste plié, des boutons à la place d'une question ouverte, les sources en pastilles
// seulement, un tableau large qui tient dans un panneau étroit, jamais un chemin de fichier du serveur.
// Partagé par les pages, le serveur (lib/ai-screen.js) et les tests (require).
(function (root) {
  'use strict';
  const MAX_CHOICE = 60;
  const MARK = '[[capture]]'; // où l'assistant montre la dernière capture du navigateur (lib/ai-shots.js)
  const OWN = '\u2063'; // invisible, devant une ligne que Cortex dit lui-même après un pli : elle reste visible (lib/ai-screen.js)
  // un titre « Plus de détails », ou la même ligne en gras : ce qui suit est plié
  const FOLD = /^[ \t]*(?:#{1,6}[ \t]*\**|\*\*)Plus de détails\**[ \t]*:?\**[ \t]*$/im;
  // les lignes que Cortex montre autrement, écrites en fin de réponse
  const TAIL = /^[ \t]*(?:[-*][ \t]+)?\**(Choix|Suite|Sources?)\**[ \t]?:\**[ \t]*(.*)$/i;
  const LINKS = /\[\[([^[\]\n]{1,400})\]\]/g;
  // une image rangée sur le disque du serveur : personne ne peut l'ouvrir de là
  const FILE = '(?:file:\\/\\/)?(?:\\/(?:tmp|var|home|root|private|Users)\\/|[A-Za-z]:[\\\\/])[^\\s`)\\]"\'<>]{1,300}\\.(?:jpe?g|png|webp|gif)';
  const IMAGE = new RegExp(`!?\\[[^\\]\\n]{0,200}\\]\\(${FILE}\\)|\`${FILE}\`|${FILE}`, 'gi');
  // un bouton envoie ses mots : jamais ceux qui font partir un mail (sendAsked de lib/actions.js)
  const SENDS = /\b(?:envo[iy]|expédi|transme[tl]|transfèr|transfér|pa(?:ie|ye)|vir(?:e|er|ement)\b)/i;

  const bare = (s) => String(s || '').replace(LINKS, (m, x) => x.split('|').pop().split('/').pop()).replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();
  const option = (s) => {
    const t = bare(s).replace(/^[-•–]\s*/, '').replace(/[.;]$/, '');
    return t && t.length <= MAX_CHOICE && !SENDS.test(t) ? t : null;
  };
  const linksOf = (s) => [...String(s || '').matchAll(LINKS)].map((m) => m[1].split('|')[0].split('#')[0].trim()).filter(Boolean);
  // hors des blocs de code : un modèle de mail ou une fiche y garde ses lignes
  const codeOpen = (s) => (s.match(/^[ \t]*```/gm) || []).length % 2 === 1;

  /**
   * text -> { main, more, choices, next, cited, shot }
   * main : ce qui se lit d'abord ; more : le reste, plié ; choices : 2 à 4 réponses à toucher ; next : une suite
   * proposée ; cited : les ids de sa ligne « Sources » ; shot : la réponse montre une capture
   */
  function parse(text) {
    let s = String(text || '').replace(/\r\n/g, '\n');
    if (s.includes(OWN)) {
      const all = s.split(OWN).map(parse);
      const last = all[all.length - 1];
      const join = (k) => all.map((p) => p[k].trim()).filter(Boolean).join('\n\n');
      return { main: join('main'), more: join('more'), choices: last.choices, next: last.next, cited: [...new Set(all.flatMap((p) => p.cited))], shot: all.some((p) => p.shot) };
    }
    let shot = s.includes(MARK);
    // « https://site.fr/home/a.png » n'est pas un chemin du serveur : rien de collé devant
    const drop = (m, at, line) => { if (/[\w./:-]/.test(line[at - 1] || '')) return m; shot = true; return ''; };
    if (shot || /\.(?:jpe?g|png|webp|gif)/i.test(s)) {
      s = s.split('\n').map((l) => {
        const without = l.split(MARK).join('').replace(IMAGE, drop);
        // « Capture : » toute seule n'annonce plus rien
        return without !== l && !/[\p{L}\d]/u.test(without.replace(/capture(?: d['’]écran)?|image|la voici|voici|ici|fichier/giu, '')) ? '' : without;
      }).join('\n');
    }
    const cited = [];
    let choices = [];
    let next = '';
    // la fin de la réponse et celle de la partie visible portent ces lignes
    const tail = (part) => {
      const lines = part.replace(/\s+$/, '').split('\n');
      while (lines.length) {
        const l = lines[lines.length - 1];
        if (!l.trim() || /^[ \t]*(?:---+|\*\*\*+)[ \t]*$/.test(l)) { lines.pop(); continue; }
        const m = TAIL.exec(l);
        if (!m || codeOpen(lines.join('\n'))) break;
        const what = m[1].toLowerCase();
        if (what.startsWith('source')) {
          const ids = linksOf(m[2]);
          // une source qui n'est pas un lien (une page, un site) reste lisible
          if (m[2].trim() && !ids.length) break;
          cited.unshift(...ids);
        } else if (what === 'choix') {
          const list = m[2].split(/\s*\|\s*/).map(option).filter(Boolean);
          if (list.length >= 2) choices = [...new Set(list)].slice(0, 4); else if (m[2].trim() && !SENDS.test(m[2])) break;
        } else next = option(m[2].split(/\s*\|\s*/)[0]) || next;
        lines.pop();
      }
      return lines.join('\n').replace(/\s+$/, '');
    };
    s = tail(s);
    const f = FOLD.exec(s);
    let main = s;
    let more = '';
    if (f && !codeOpen(s.slice(0, f.index)) && s.slice(0, f.index).trim()) {
      main = tail(s.slice(0, f.index));
      more = s.slice(f.index + f[0].length).trim();
    }
    // une parenthèse qui ne tient que des sources est déjà en pastilles
    const noRefs = (part) => part.replace(/[ \t]*\((?:sources?|vu dans|voir|d['’]après)?[ \t]*:?[ \t]*((?:\[\[[^[\]\n]{1,400}\]\][ \t]*(?:,|;|et)?[ \t]*)+)\)/gi, (m, l) => { cited.push(...linksOf(l)); return ''; });
    return { main: noRefs(main), more: noRefs(more), choices: choices.length ? choices : [], next: choices.length ? '' : next, cited: [...new Set(cited)], shot };
  }

  // ce qui se dit à voix haute pendant que la réponse arrive : le début du texte tel quel, arrêté à la première ligne
  // que Cortex montre autrement (toujours un début, pour ne rien redire)
  function spoken(text) {
    const s = String(text || '');
    if (s.includes(OWN)) return s.split(OWN).map(spoken).join('');
    const m = /^[ \t]*(?:[-*][ \t]+)?(?:#{1,6}[ \t]*\**|\*\*)?[ \t]*(?:Plus de détails\b|(?:\**)(?:Choix|Suite|Sources?)\**[ \t]?:)/im.exec(s);
    return m ? s.slice(0, m.index) : s;
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // les boutons sous la réponse : chacun envoie exactement ce qu'il écrit
  function sayHtml(p) {
    const b = (t) => `<button type="button" class="c-b ans-say" data-say="${esc(t)}">${esc(t)}</button>`;
    const list = p.choices.length ? p.choices : p.next ? [p.next] : [];
    return list.length ? `<div class="ans-acts" role="group" aria-label="${p.choices.length ? 'Réponses proposées' : 'Suite proposée'}">${list.map(b).join('')}</div>` : '';
  }
  // body : où va la réponse ; html(markdown) : le rendu nettoyé de la page. Le pli ouvert le reste pendant qu'elle arrive.
  function fill(body, text, html) {
    const p = parse(text);
    const open = body.querySelector('.ans-more')?.open;
    body.innerHTML = html(p.main) + (p.more ? `<details class="ans-more"${open ? ' open' : ''}><summary>Plus de détails</summary><div>${html(p.more)}</div></details>` : '');
    fitTables(body);
    return p;
  }
  // un tableau de plus de deux colonnes porte l'intitulé de chaque case : dans un panneau étroit, chaque ligne devient
  // un petit bloc (public/css/answer.css)
  function fitTables(el) {
    for (const t of el.querySelectorAll('table')) {
      const heads = [...t.querySelectorAll('thead th')].map((h) => h.textContent.trim());
      if (heads.length < 3) continue;
      t.classList.add('ans-wide');
      for (const r of t.querySelectorAll('tbody tr')) [...r.children].forEach((c, i) => { if (heads[i]) c.setAttribute('data-th', heads[i]); });
    }
  }
  const shotUrl = (chat, id) => `/api/ai/shot?chat=${encodeURIComponent(chat)}&id=${encodeURIComponent(id)}`;
  const shotHtml = (chat, id) => `<button type="button" class="ans-shot" aria-label="Agrandir la capture du navigateur" aria-expanded="false"><img src="${esc(shotUrl(chat, id))}" alt="Capture de la page ouverte par Cortex"></button>`;

  const api = { parse, spoken, fill, sayHtml, shotHtml, fitTables, MARK, OWN };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexAnswer = api;
})(typeof self !== 'undefined' ? self : this);
