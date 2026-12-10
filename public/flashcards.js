/* Cortex: the flashcards' review, what the PC page (public/app/flashcards.js, public/dashboard.js) and the phone
   (public/m.js) say the same way. The cards, their planning and the algorithm are in lib/flashcards.js. Shared with the
   tests by require, like school.js. */
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // the four answers, keys 1 to 4 (the order of the plugin and of Anki)
  const GRADES = [
    { id: 'again', label: 'À revoir', key: '1' },
    { id: 'hard', label: 'Difficile', key: '2' },
    { id: 'good', label: 'Bien', key: '3' },
    { id: 'easy', label: 'Facile', key: '4' },
  ];
  // when a card comes back, said shortly under its button
  function inDays(n) {
    n = Math.max(1, Math.round(Number(n) || 1));
    if (n === 1) return 'demain';
    if (n < 31) return `dans ${n} j`;
    if (n < 365) return `dans ${Math.round(n / 30.44)} mois`;
    const y = Math.round(n / 365.25);
    return `dans ${y} an${y > 1 ? 's' : ''}`;
  }
  const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
  // the line of the home page: what is waiting today (the due ones and the new ones of the day)
  const countText = (n) => (n ? `${plural(n, 'fiche')} à revoir aujourd'hui` : "Rien à revoir aujourd'hui");
  // (new cards left for tomorrow: the day's limit of new cards is reached)
  function deckLine(d) {
    const parts = [];
    if (d.due) parts.push(`${d.due} à revoir`);
    if (d.fresh) parts.push(plural(d.fresh, 'nouvelle'));
    if (!d.fresh && d.unseen) parts.push(`${plural(d.unseen, 'nouvelle')} dès demain`);
    if (!parts.length) parts.push("rien aujourd'hui");
    parts.push(`${plural(d.total, 'fiche')} en tout`);
    return parts.join(' · ');
  }
  // the end of a review: { again, hard, good, easy } counted → « 12 fiches revues : 8 Bien, 1 À revoir »
  function summary(counts) {
    const total = GRADES.reduce((s, g) => s + (counts[g.id] || 0), 0);
    if (!total) return 'Aucune fiche revue.';
    const parts = GRADES.slice().reverse().filter((g) => counts[g.id]).map((g) => `${counts[g.id]} ${g.label}`);
    return `${plural(total, 'fiche revue', 'fiches revues')} : ${parts.join(', ')}.`;
  }
  // a side of a card, in Markdown, made safe: no script, nothing loaded from the internet (safe-html.js), the
  // [[links]] and ==highlights== of Obsidian as text; without marked (the tests) the text only. A card may come from a
  // shared folder of notes, or from a « Note » card the assistant prepared out of a trapped document: HTML only (no
  // SVG nor MathML, whose <image href> would load), no style, no picture nor media.
  function toHtml(md) {
    // a formula ($…$) is set aside before Markdown reads it (math.js), and drawn by KaTeX once the card is shown
    const math = root.CortexMath;
    const text = (math ? math.protect(md) : String(md || ''))
      .replace(/!\[\[[^\]]*\]\]/g, '')
      .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2').replace(/\[\[([^\]]*)\]\]/g, '$1')
      .replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
    if (!root.marked || !root.DOMPurify || !root.neutralizeRemote) return esc(math ? math.restore(text) : text).replace(/\n/g, '<br>');
    // no picture nor media: a relative one would be asked from Cortex's own server, a remote one would leave the PC
    const html = root.DOMPurify.sanitize(root.marked.parse(text, { breaks: true }), {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['img', 'picture', 'source', 'video', 'audio', 'track', 'iframe', 'object', 'embed', 'style', 'link', 'input', 'svg', 'math'],
      FORBID_ATTR: ['style', 'background', 'poster', 'srcset'],
    });
    return math ? math.markHtml(root.neutralizeRemote(html)) : root.neutralizeRemote(html);
  }
  const api = { GRADES, inDays, countText, deckLine, summary, toHtml };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexFlash = api;
})(typeof window !== 'undefined' ? window : globalThis);
