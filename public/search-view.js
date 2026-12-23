/* Rechercher : ce que la fenêtre du PC (public/app/switcher.js) et le plein écran du téléphone (public/m/notes.js) ont en
   commun (docs/refonte/DESIGN.md, « Recherche, une seule ») : les filtres, la demande à /api/search, l'ordre des groupes,
   une ligne. Pur, partagé par require avec les tests ; tout texte trouvé passe par esc.
   Style : la ligne à marge de components.css (.c-ln). */
(function (root) {
  'use strict';
  const KINDS = [['all', 'Tout'], ['notes', 'Notes'], ['mails', 'Mails'], ['events', 'Rendez-vous'], ['files', 'Fichiers']];
  const TYPE = { notes: 'md', mails: 'mail', events: 'event', files: 'files' }; // lib/search.js
  const LABEL = { mails: 'Mails', notes: 'Notes et fichiers', when: 'Tâches et rendez-vous' };
  const MOST = 6; // mails ou rendez-vous d'un coup, dans « Tout » : la suite par leur filtre
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plain = (s) => (String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).join(' ');
  // le titre est exactement ce qui est cherché (« Re: » mis à part), comme lib/search.js
  const exact = (title, q) => { const w = plain(q); return Boolean(w) && plain(title).replace(/^(?:(?:re|rep|fw|fwd|tr) )+(?=.)/, '') === w; };

  function url(q, { kind = 'all', recent = false, limit = 80, folder = '' } = {}) {
    return `/api/search?hits=1&limit=${limit}&q=${encodeURIComponent(q)}${folder ? '&folder=' + encodeURIComponent(folder) : ''}${TYPE[kind] ? '&type=' + TYPE[kind] : ''}${recent || !q ? '&sort=date' : ''}`;
  }
  const groupOf = (kind) => (kind === 'mail' ? 'mails' : kind === 'event' || kind === 'task' ? 'when' : 'notes');
  // ce qui est trouvé, dans son ordre, en groupes : celui du meilleur résultat d'abord, les tâches à la fin du leur
  function arrange(found, tasks = []) {
    const groups = new Map();
    for (const r of [...found, ...tasks]) {
      if (r.id.startsWith('_templates/')) continue;
      const key = groupOf(r.kind);
      if (!groups.has(key)) groups.set(key, { key, label: LABEL[key], items: [] });
      groups.get(key).items.push(r);
    }
    return [...groups.values()];
  }
  // les tâches de GET /api/tasks, comme des résultats
  const fromTasks = (list) => (list || []).map((t) => ({ id: t.id, kind: 'task', title: t.text, note: t.note, due: t.due, terms: [] }));

  const noon = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
  function when(t, now = new Date()) {
    const d = new Date(t);
    if (!t || Number.isNaN(d.getTime())) return '';
    const days = Math.round((noon(now) - noon(d)) / 864e5);
    if (days === 0) return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (days === 1) return 'hier';
    if (days === -1) return 'demain';
    const year = d.getFullYear() === now.getFullYear() ? '' : ' ' + String(d.getFullYear()).slice(2);
    return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) + year;
  }

  // sans accents ni majuscules, avec la place de chaque lettre dans le texte d'origine
  function fold(s) {
    let out = '';
    const map = [];
    for (let i = 0; i < s.length; i++) { const f = s[i].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); for (let k = 0; k < f.length; k++) map.push(i); out += f; }
    map.push(s.length);
    return { out, map };
  }
  function mark(text, ranges) {
    let html = '';
    let at = 0;
    for (const [a, b] of [...(ranges || [])].sort((x, y) => x[0] - y[0])) { if (a < at || b > text.length) continue; html += esc(text.slice(at, a)) + '<mark class="c-found">' + esc(text.slice(a, b)) + '</mark>'; at = b; }
    return html + esc(text.slice(at));
  }
  // un extrait se lit sans les signes du Markdown (**gras**, [[lien]], « - [ ] », « ## »), le surlignage suit
  const SIGNS = /\*\*|==|``?`?|\[\[|\]\]|\$\$|📅\uFE0F? ?|(^…?|\s)(?:#{1,6} |[-*>] (?=\[)|(?<=^…?)[-*>] |\[[ xX]\] ?|\[![a-z]{1,20}\][-+]? ?)+/g;
  function unmark(text, ranges = []) {
    let out = ''; let at = 0; const cuts = [];
    for (const m of text.matchAll(SIGNS)) { const a = m.index + (m[1] || '').length; out += text.slice(at, a); at = m.index + m[0].length; cuts.push([a, at]); }
    const moved = (i) => i - cuts.reduce((n, [a, b]) => n + Math.max(0, Math.min(i, b) - a), 0);
    return { text: out + text.slice(at), ranges: ranges.map(([a, b]) => [moved(a), moved(b)]).filter(([a, b]) => b > a) };
  }
  function markTerms(text, terms) {
    const f = fold(text);
    const ranges = [];
    for (const t of terms || []) for (let i = t ? f.out.indexOf(t) : -1; i >= 0; i = f.out.indexOf(t, i + t.length)) ranges.push([f.map[i], f.map[i + t.length]]);
    return mark(text, ranges);
  }

  const TITLED = new Set(['mail', 'event', 'remote', 'drive', 'task']); // les autres portent le nom de leur fichier
  const nameOf = (r) => (TITLED.has(r.kind) && r.title) || r.id.split('/').pop();
  const ICON = { mail: 'mail', event: 'cal', task: 'check', pdf: 'clip', doc: 'clip', drive: 'clip', remote: 'folder', folder: 'folder' };
  const iconOf = (kind) => ICON[kind] || 'note';
  // « samedi à 14:05 · Lycée » : un rendez-vous se reconnaît à son moment et à son agenda
  function moment(r) {
    const d = new Date(r.mtime);
    const hour = d.getHours() || d.getMinutes() ? ` à ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` : '';
    return `${d.toLocaleDateString('fr-FR', { weekday: 'long' })}${hour}${r.id.split('/').length > 2 ? ' · ' + r.id.split('/')[1] : ''}`;
  }
  const FROM = { drive: 'Google Drive', remote: 'Sur ton autre PC', task: 'Tâche' };
  const sender = (from) => String(from || '').replace(/\s*<[^<>]*>\s*$/, '').replace(/^"|"$/g, '');
  // where : le dossier, dit par chaque page à sa façon ; hits : combien d'extraits
  function line(r, { where = '', hits = 1, now } = {}) {
    const event = r.kind === 'event' && r.mtime;
    const text = event ? '' : (r.hits || []).slice(0, hits).map((h) => { const x = r.kind === 'mail' ? h : unmark(h.text, h.ranges); return mark(x.text, x.ranges); }).join(' ');
    const said = event ? moment(r) : r.kind === 'mail' ? sender(r.from) : FROM[r.kind] || where;
    const small = [said && esc(said), text].filter(Boolean).join(r.kind === 'mail' ? ' : ' : ' · ');
    const date = r.kind === 'task' ? r.due && when(r.due + 'T12:00:00', now).replace(/^12:00$/, 'auj.') : r.day ? when(r.mtime, now).replace(/^12:00$/, 'auj.') : when(r.mtime, now);
    return `<span class="w">${esc(date || '')}</span><span class="t"><b>${markTerms(nameOf(r), r.terms)}</b>${small ? `<small>${small}</small>` : ''}</span>${root.CortexIcons ? root.CortexIcons.icon(iconOf(r.kind)) : ''}`;
  }
  const api = { KINDS, LABEL, MOST, url, arrange, fromTasks, when, exact, fold, nameOf, iconOf, unmark, line };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexSearch = api;
})(typeof window === 'undefined' ? globalThis : window);
