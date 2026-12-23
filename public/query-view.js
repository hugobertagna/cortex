// Listes automatiques (blocs ```dataview et ```tasks d'une note, calculés par lib/query.js) : le résultat en HTML,
// pour l'aperçu du PC (public/app/markdown.js) et la note lue sur le téléphone (public/m/notes.js). Tout texte venu des
// notes est échappé ici ; aucun HTML d'une note n'est jamais injecté. Une tâche porte son rang (data-qtask) : la page
// retrouve sa note, sa ligne et son texte dans le résultat qu'elle garde. Partagé par les pages et les tests (require).
(function (root) {
  'use strict';
  const T = typeof module === 'object' && module.exports ? require('./task-parse.js') : root.CortexTasks;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

  // « Liste automatique · 12 résultats »
  function headText(r) {
    if (!r) return 'Liste automatique · chargement…';
    if (!r.ok) return 'Liste automatique · erreur';
    const shown = (r.items || (r.groups || []).flatMap((g) => g.items)).length;
    return `Liste automatique · ${r.truncated ? `${shown} premiers sur ${r.count}` : plural(r.count, 'résultat', 'résultats')}`;
  }
  const noteLink = (id, title, cls = 'qlink') => `<a href="#" class="${cls}" data-qnote="${esc(id)}" title="${esc(id)}">${esc(title || String(id).split('/').pop())}</a>`;
  // une valeur d'une colonne : texte, nombre, date (déjà écrite en français par le serveur), lien, liste
  function value(v) {
    if (v === null || v === undefined) return '<span class="qnone">—</span>';
    if (Array.isArray(v)) return v.map(value).join(', ');
    if (typeof v === 'object') return v.link ? noteLink(v.link, v.text) : esc(v.text ?? '');
    if (typeof v === 'boolean') return v ? 'oui' : 'non';
    return esc(v);
  }
  function task(t, i, { tick, today }) {
    const late = t.due && !t.done && today && t.due < today;
    const due = t.due ? `<span class="qdue${late ? ' late' : ''}">${esc(late ? 'en retard · ' : '')}${esc(T.dueLabel(t.due, today ? T.fromYmd(today) : new Date()))}</span>` : '';
    const box = `<input type="checkbox" data-qtask="${i}"${t.done ? ' checked' : ''}${tick ? '' : ' disabled'} aria-label="${esc(t.text || 'Tâche')}">`;
    return `<li class="qtask${t.done ? ' done' : ''}"><label class="qtick">${box}<span class="qtext">${esc(t.text)}</span></label>${t.important ? '<span class="qprio" title="Priorité haute">haute</span>' : ''}${due}${noteLink(t.note, t.title, 'qlink qfrom')}</li>`;
  }
  // les éléments d'une liste, d'une table ou de tâches ; at : le rang de la première tâche
  function items(r, list, at, opts) {
    if (!list.length) return '';
    if (r.kind === 'task') return `<ul class="qtasks">${list.map((t, i) => task(t, at + i, opts)).join('')}</ul>`;
    if (r.kind === 'table') {
      const head = (r.withoutId ? [] : ['Note']).concat(r.columns || []);
      const rows = list.map((it) => `<tr>${r.withoutId ? '' : `<td>${noteLink(it.id, it.title)}</td>`}${(it.cells || []).map((c) => `<td>${value(c)}</td>`).join('')}</tr>`).join('');
      return `<div class="qscroll"><table class="qtable"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
    }
    return `<ul class="qlist">${list.map((it) => `<li>${r.withoutId && 'value' in it ? value(it.value) : noteLink(it.id, it.title)}${!r.withoutId && 'value' in it ? ` <span class="qval">${value(it.value)}</span>` : ''}</li>`).join('')}</ul>`;
  }
  /**
   * Le bloc dessiné. r : la réponse de POST /api/query (null : en cours) ; opts.tick : les cases se cochent ici ;
   * opts.today : AAAA-MM-JJ (les retards). Les tâches, groupes compris, sont numérotées dans l'ordre (tasksOf).
   */
  function html(r, opts = {}) {
    const head = `<div class="qhead">${esc(headText(r))}</div>`;
    if (!r) return head;
    if (!r.ok) return `${head}<div class="qerr">${esc(r.message)}</div>`;
    let body = '';
    if (r.groups) {
      let at = 0;
      for (const g of r.groups) {
        body += `<div class="qgroup">${value(g.key)}</div>${items(r, g.items, at, opts)}`;
        at += g.items.length;
      }
    } else body = items(r, r.items || [], 0, opts);
    return head + (body || '<div class="qempty">Aucun résultat.</div>');
  }
  // les tâches du résultat, dans l'ordre de data-qtask
  const tasksOf = (r) => (r && r.ok && r.kind === 'task' ? (r.groups ? r.groups.flatMap((g) => g.items) : r.items || []) : []);
  const LANGS = ['dataview', 'tasks', 'dataviewjs'];

  const api = { html, headText, tasksOf, LANGS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexQuery = api;
})(typeof window !== 'undefined' ? window : globalThis);
