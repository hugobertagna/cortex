// Onglets de la zone centrale : ce qui est ouvert, dans quel ordre, lequel est à l'écran, et lequel
// n'est qu'un aperçu (titre en italique : le prochain clic le remplace tant qu'on ne l'a ni modifié ni
// gardé). Le tableau de bord n'est pas un onglet : c'est ce qu'on voit quand aucun n'est à l'écran.
// Sans dépendance au navigateur : partagé par la page (public/app/tabs-view.js) et les tests (require).
(function (root) {
  'use strict';
  const GRAPH = ':carte'; // la carte du cerveau ; « : » ne peut figurer dans aucun nom de fichier

  const KEPT = 20; // onglets fermés dont on se souvient, pour les rouvrir
  const create = () => ({ list: [], active: null, closed: [] });
  const forget = (t, id) => { t.closed = (t.closed || []).filter((x) => x !== id); };
  const recall = (t, id) => { forget(t, id); t.closed.push(id); if (t.closed.length > KEPT) t.closed.shift(); };
  const at = (t, id) => t.list.findIndex((x) => x.id === id);
  const find = (t, id) => t.list[at(t, id)] || null;
  const has = (t, id) => at(t, id) >= 0;

  // ouvre (ou retrouve) l'onglet et le met à l'écran. Sans `pin`, il prend la place de l'aperçu en
  // cours ; sinon il se range à droite de l'onglet affiché.
  function open(t, id, { pin = false, title } = {}) {
    let tab = find(t, id);
    forget(t, id);
    if (tab) { if (pin) tab.preview = false; }
    else {
      tab = { id, preview: !pin };
      const seat = pin ? -1 : t.list.findIndex((x) => x.preview);
      if (seat >= 0) t.list[seat] = tab;
      else { const a = at(t, t.active); t.list.splice(a < 0 ? t.list.length : a + 1, 0, tab); }
    }
    if (title) tab.title = title;
    t.active = id;
    return tab;
  }
  // l'aperçu devient un onglet qui reste ; vrai si quelque chose a changé
  function pin(t, id) {
    const tab = find(t, id);
    if (!tab || !tab.preview) return false;
    tab.preview = false;
    return true;
  }
  // retire l'onglet et rend celui à afficher : le voisin de droite, sinon celui de gauche, sinon null
  // (plus rien d'ouvert : le tableau de bord). Fermer un onglet qui n'est pas à l'écran ne change pas
  // ce qu'on regarde.
  function close(t, id, { gone = false } = {}) { // gone : la note n'existe plus, rien à rouvrir
    const i = at(t, id);
    if (i < 0) return t.active;
    t.list.splice(i, 1);
    if (gone) forget(t, id); else recall(t, id);
    if (t.active === id) t.active = (t.list[i] || t.list[i - 1] || { id: null }).id;
    return t.active;
  }
  function closeOthers(t, id) {
    for (const x of t.list) if (x.id !== id) recall(t, x.id);
    t.list = t.list.filter((x) => x.id === id);
    if (t.active !== id) t.active = null;
  }
  function closeAll(t) { for (const x of t.list) recall(t, x.id); t.list = []; t.active = null; }
  // le dernier onglet fermé qui n'est pas rouvert depuis (null : aucun) ; il sort de la mémoire
  function reopen(t) {
    while ((t.closed || []).length) { const id = t.closed.pop(); if (!has(t, id)) return id; }
    return null;
  }
  // glisser un onglet : il se pose avant `before` (null : au bout) ; vrai si l'ordre a changé
  function move(t, id, before = null) {
    const from = at(t, id);
    if (from < 0 || before === id) return false;
    const order = t.list.map((x) => x.id).join('\n');
    const [tab] = t.list.splice(from, 1);
    const to = before == null ? -1 : at(t, before);
    t.list.splice(to < 0 ? t.list.length : to, 0, tab);
    return t.list.map((x) => x.id).join('\n') !== order;
  }
  // une note ou un dossier renommé : les onglets suivent (une note renommée sur une note déjà ouverte
  // ne laisse qu'un onglet)
  function rename(t, from, to) {
    const move = (id) => (id === from ? to : typeof id === 'string' && id.startsWith(from + '/') ? to + id.slice(from.length) : id);
    let changed = false;
    const seen = new Set();
    const list = [];
    for (const tab of t.list) {
      const id = move(tab.id);
      if (id !== tab.id) { changed = true; tab.id = id; delete tab.title; }
      forget(t, id);
      if (seen.has(id)) continue;
      seen.add(id);
      list.push(tab);
    }
    t.list = list;
    t.closed = (t.closed || []).map(move);
    t.active = move(t.active);
    return changed;
  }
  // l'onglet suivant (dir = 1) ou précédent (dir = -1), en boucle ; null sans onglet
  function next(t, dir = 1) {
    const n = t.list.length;
    if (!n) return null;
    const i = at(t, t.active);
    if (i < 0) return t.list[dir > 0 ? 0 : n - 1].id;
    return t.list[(i + (dir > 0 ? 1 : -1) + n) % n].id;
  }

  // ce que la bande affiche : le nom du fichier, et son dossier quand deux onglets portent le même nom
  function labels(t) {
    const name = (tab) => tab.title || (tab.id === GRAPH ? 'Carte' : tab.id.split('/').pop());
    const count = new Map();
    for (const tab of t.list) count.set(name(tab), (count.get(name(tab)) || 0) + 1);
    return t.list.map((tab) => {
      const text = name(tab);
      const parts = tab.id.split('/');
      const hint = count.get(text) > 1 && !tab.title && parts.length > 1 ? parts[parts.length - 2] : '';
      return { id: tab.id, text, hint, preview: !!tab.preview, active: tab.id === t.active };
    });
  }

  // d'une session à l'autre : la liste seulement (on rouvre sur le tableau de bord)
  const serialize = (t) => t.list.map((tab) => ({ id: tab.id, preview: !!tab.preview }));
  function restore(saved, keep = () => true) {
    const t = create();
    const seen = new Set();
    for (const x of Array.isArray(saved) ? saved : []) {
      if (!x || typeof x.id !== 'string' || !x.id || seen.has(x.id)) continue;
      if (x.id !== GRAPH && !keep(x.id)) continue;
      const preview = x.id !== GRAPH && !!x.preview; // la carte n'est jamais un aperçu
      if (preview && t.list.some((y) => y.preview)) continue; // jamais deux aperçus
      seen.add(x.id);
      t.list.push({ id: x.id, preview });
    }
    return t;
  }

  const api = { GRAPH, create, find, has, open, pin, close, closeOthers, closeAll, reopen, move, rename, next, labels, serialize, restore };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexTabs = api;
})(typeof self !== 'undefined' ? self : this);
