/* The question « Demander à l'assistant » of the weekly review, the same on the PC (public/app/weekly.js) and the phone
   (public/m/week.js): the week and the counts of the review (the user's own figures), never an event's title. The
   assistant reads the details with weekly_review, where those titles are marked as data, and never writes. */
'use strict';
(function (root) {
  function question(r) {
    const n = (k, one, many) => (k ? `${k} ${k > 1 ? many : one}` : '');
    const sum = [
      n(r.done.tasks.length, 'tâche cochée', 'tâches cochées'), n(r.done.homework.length, 'devoir fait', 'devoirs faits'),
      n(r.open.late.length, 'tâche en retard', 'tâches en retard'), n(r.open.nextWeek.length, 'chose prévue la semaine suivante', 'choses prévues la semaine suivante'),
      n(r.next.exams.length, 'contrôle la semaine suivante', 'contrôles la semaine suivante'), n(r.flashcards.dueNow, 'fiche à revoir', 'fiches à revoir'),
    ].filter(Boolean).join(', ');
    return `Fais le point sur ma ${r.week.label} : lis-la avec weekly_review (week « ${r.week.start} »)${sum ? ` ; en bref : ${sum}` : ''}. `
      + 'Écris-moi un court commentaire encourageant (trois ou quatre phrases, vraies, sans en rajouter), puis au plus trois priorités pour la semaine suivante, tirées du bilan. '
      + `Propose le tout sur une carte « Note » nommée « ${r.title} », dans le dossier ${r.folder} : le bilan, puis ton commentaire et les priorités. C'est moi qui l'enregistrerai.`;
  }
  const api = { question };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexWeekly = api;
})(typeof self !== 'undefined' ? self : this);
