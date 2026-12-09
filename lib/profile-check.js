// « Vérifier mon profil »: one pass of Claude over the profile note Moi and its sheets, looking for the lines that
// say the same thing twice, contradict each other, or are no longer true (a date gone by, « je suis en 2e année »
// a year later). Nothing is changed: each correction is proposed (lib/profile.js suggest, with replaces), the user
// accepts or ignores it, one by one, next to the assistant. Asked by the user's click only (lib/routes/profile.js).
'use strict';
const { parseJsonArray } = require('./deduce');

const MAX = 15; // corrections proposed in one check (the proposals keep 30 at most)

const CHECK_SYSTEM = `Tu relis le profil d'un utilisateur de Cortex : sa note « Moi » (le résumé) et ses fiches détaillées « Moi/… ». Chaque fait est une ligne commençant par « - ».
Trouve les lignes à corriger :
- doublon : deux lignes (dans la même note ou deux notes) disent la même chose. Garde la plus complète ou la mieux placée ; propose de retirer l'autre.
- contradiction : deux lignes se contredisent (deux opérateurs, deux adresses, deux montants). Si l'une est clairement plus récente ou plus précise, propose de remplacer l'autre ; sinon, propose une phrase qui dit le doute (« … à vérifier »).
- dépassé : une ligne n'est plus vraie à la date du jour (une échéance passée, une année d'études finie, « bientôt » d'il y a longtemps). Propose la phrase corrigée, ou de la retirer.
- vague : une supposition (« probablement », « peut-être ») sans source : propose de la retirer.
N'invente aucun fait nouveau. Ne touche pas à une ligne juste et unique.

Réponds UNIQUEMENT par un tableau JSON, sans texte autour, au plus ${MAX} éléments, les plus utiles d'abord :
[{"kind": "doublon|contradiction|dépassé|vague", "note": "Moi" ou "Moi/<fiche>", "line": "un extrait EXACT et distinctif (8 lettres ou plus) de la ligne à corriger, recopié tel quel", "fact": "la nouvelle phrase, à la première personne, ou \\"\\" pour retirer la ligne", "reason": "pourquoi, en quelques mots (citer l'autre ligne s'il y en a une)"}]
Tableau vide [] si tout est propre.`;

// -> { proposed, skipped, checked }: the corrections Claude found, each proposed when its line is found once
async function checkProfile(profile, complete, { signal, now = Date.now } = {}) {
  const summary = profile.promptText();
  if (!summary && !profile.fiches().length) return { proposed: 0, skipped: 0, checked: false };
  const today = new Date(now()).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const prompt = `Date du jour : ${today}\n\nNote Moi :\n${summary || '(vide)'}\n\nFiches :\n${profile.fichesText(40000) || '(aucune)'}`;
  const raw = await complete({ system: CHECK_SYSTEM, prompt, signal });
  const list = parseJsonArray(raw);
  if (!list) throw new Error('Réponse de Claude illisible : relance la vérification.');
  let proposed = 0;
  let skipped = 0;
  for (const c of list.slice(0, MAX)) {
    const note = String(c?.note || 'Moi').trim();
    const fiche = note === 'Moi' ? null : note.replace(/^Moi\//, '');
    const line = String(c?.line || '').trim();
    const fact = String(c?.fact || '').trim();
    const reason = `${c?.kind ? c.kind + ' : ' : ''}${String(c?.reason || '').trim()}`.slice(0, 200);
    const found = line && profile.findLine({ fiche, old: line });
    if (!found || found.status !== 'trouvé' || (fact && fact === found.text)) { skipped++; continue; }
    try {
      const r = profile.suggest({ section: 'Vérification', fact: fact || found.text, reason, fiche, replaces: line, remove: !fact });
      if (r.status === 'proposé') proposed++; else skipped++;
    } catch { skipped++; }
  }
  return { proposed, skipped, checked: true };
}

module.exports = { checkProfile, CHECK_SYSTEM };
