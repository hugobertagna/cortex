// Les icônes dessinées de la refonte (docs/refonte/DESIGN.md) : trait 1,7, bouts ronds, 24 × 24. Partagées par la page
// (ICON_PATHS de public/app/core.js), la saisie rapide et les composants de la case d'ajout et de la pile, qui servent
// aussi sans core.js (téléphone, public/capture.html). .i est dessinée par base.css et m-base.css.
(function (root) {
  'use strict';
  const PATHS = {
    today: 'M6.5 3.5h11a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2zM9 3.5v17M12 9h4.5M12 13h3',
    coin: 'M3.5 7.5h15a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2zM3.5 7.5 15 4.5v3M16.5 13.5h.01',
    star: 'M12 2.5c.9 5.4 4.1 8.6 9.5 9.5-5.4.9-8.6 4.1-9.5 9.5-.9-5.4-4.1-8.6-9.5-9.5 5.4-.9 8.6-4.1 9.5-9.5z',
    plus: 'M12 5v14M5 12h14',
    search: 'M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5',
    gear: 'M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9M15 5v5M9 14v5',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    x: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
    reply: 'M10 6 4.5 11.5 10 17M4.5 11.5H14a5.5 5.5 0 0 1 5.5 5.5v1.5',
    replyall: 'M12 6l-5.5 5.5L12 17M7.5 6 2 11.5 7.5 17M7 11.5h8a5.5 5.5 0 0 1 5.5 5.5v1.5',
    archive: 'M4 5h16v4H4zM5.5 9v9.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9M10 13h4',
    mic: 'M12 3.5a2.8 2.8 0 0 1 2.8 2.8v5a2.8 2.8 0 0 1-5.6 0v-5A2.8 2.8 0 0 1 12 3.5zM6 11.5a6 6 0 0 0 12 0M12 17.5v3',
    cam: 'M4 8h3.5L9 5.5h6L16.5 8H20v11H4zM12 10.2a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    photo: 'M4 5h16v14H4zM4 16l4.5-4.5 4 4 3-3L20 17M15.5 8.5h.01',
    pile: 'M5 9.5h14v10H5zM7 6.5h10M9 3.5h6',
    clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.5l3 2',
    flag: 'M6 20.5V4M6 5h11l-2.5 3.5L17 12H6',
    cards: 'M8 7h11.5v13H8zM5 16.5V4h11',
    fold: 'M8 10l4-4 4 4M8 14l4 4 4-4',
    copy: 'M8.500 8.500h11v11h-11zM15.500 8.500v-4h-11v11h4',
    more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
    down: 'M6.5 9.5 12 15l5.5-5.5',
    right: 'M9.5 6.5 15 12l-5.5 5.5',
    left: 'M14.5 6.5 9 12l5.5 5.5',
    send: 'M12 19V5M6 11l6-6 6 6',
    stop: 'M7 7h10v10H7z',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1',
    cal: 'M5 5.5h14v14H5zM5 10h14M9 3.5v4M15 3.5v4',
    bell: 'M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5zM10.5 20.5h3',
    heart: 'M3.5 12h4l2.5-6 4 12 2.5-6h4',
    warn: 'M12 4.5 3.5 19h17zM12 10v4M12 16.5h.01',
    undo: 'M4 9h10.5a5 5 0 0 1 0 10H8M4 9l4-4M4 9l4 4',
    wave: 'M4 10.5v3M8 7.5v9M12 4.5v15M16 7.5v9M20 10.5v3',
    lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
    pen: 'M4.5 19.5l1.2-4.3L15.6 5.3a1.5 1.5 0 0 1 2.1 0l1 1a1.5 1.5 0 0 1 0 2.1l-9.9 9.9z',
    book: 'M5 5.5A2 2 0 0 1 7 3.5h12v14H7a2 2 0 0 0-2 2zM5 19.5a1.5 1.5 0 0 0 1.5 1.5H19v-3.5',
    help: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM9.8 9.5a2.3 2.3 0 1 1 3.2 2.1c-.7.3-1 .8-1 1.6M12 16.5h.01',
    map: 'M4.4 7a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0M15.4 5a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0M9.8 13a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0M3.6 18a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0-2.8 0M17.4 17a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0M7.3 8l3.3 3.6M15.9 6.3l-2.8 4.8M10.5 14.4 6.2 17.2M14 14.2l3.6 2',
    sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4',
    pin: 'M12 21s6.5-6 6.5-11a6.5 6.5 0 0 0-13 0c0 5 6.5 11 6.5 11zM12 7.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6z',
    term: 'M4 5h16v14H4zM7.5 9.5 10 12l-2.5 2.5M12.5 15h4',
    side: 'M4 5h16v14H4zM14.5 5v14',
    user: 'M12 4.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM5 20c.8-3.6 3.5-5.5 7-5.5s6.2 1.9 7 5.5',
    note: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5',
    folder: 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z',
    mail: 'M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17V7A1.5 1.5 0 0 1 5 5.5zM4 7l8 6 8-6',
    clip: 'M19.5 11.600l-7.4 7.400a4.6 4.6 0 0 1-6.5-6.500l7.8-7.800a3 3 0 0 1 4.3 4.300l-7.8 7.800a1.5 1.5 0 0 1-2.2-2.200l7.1-7.1',
    trash: 'M4.5 7h15M9.5 7V4.500h5V7M6.5 7l.8 12.500h9.400L17.5 7',
    globe: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M3 12h18M12 3c2.4 2.6 3.5 5.6 3.5 9s-1.1 6.4-3.5 9c-2.4-2.6-3.5-5.6-3.5-9s1.1-6.4 3.5-9z',
  };
  const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;
  const api = { PATHS, icon };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexIcons = api;
})(typeof window !== 'undefined' ? window : globalThis);
