// L'outil read_my_money, le même pour les deux moteurs et mcp.js : sa description, les consignes, et ce que la page affiche
// pendant qu'il lit. Ce qu'il répond : lib/money-answer.js.
'use strict';

const PROPS = {
  about: { type: 'string', enum: ['spent', 'find', 'owed'], description: 'spent : totaux d\'une période (par catégorie, par marchand, budget restant, comparaison avec avant). find : une dépense ou un marchand (total, dernier paiement, quelques lignes). owed : ce que des amis lui doivent, ce qu\'il doit.' },
  month: { type: 'string', description: 'Un mois, AAAA-MM. Sans période : spent prend ce mois-ci, find cherche dans toutes les dates.' },
  from: { type: 'string', description: 'Début, AAAA-MM-JJ ou AAAA-MM (12 mois au plus)' },
  to: { type: 'string', description: 'Fin, AAAA-MM-JJ ou AAAA-MM' },
  category: { type: 'string', description: 'Une catégorie de dépenses, avec ses mots (ex. « restaurants »)' },
  query: { type: 'string', description: 'Le marchand, le nom de la dépense ou un montant' },
  sort: { type: 'string', enum: ['date', 'amount'], description: 'Pour find : les plus récentes (d\'office) ou les plus grosses d\'abord' },
};
const SCHEMA = { type: 'object', properties: PROPS, required: ['about'], additionalProperties: false };
const NAME = 'read_my_money';
const DESCRIPTION = 'Répond à une question sur l\'argent de l\'utilisateur, en lecture seule : combien il a dépensé (période, catégorie, marchand), ce qu\'il lui reste de budget, la comparaison avec le mois d\'avant, combien il a payé pour une chose et quand, ce que des amis lui doivent. Cortex fait les calculs : reprends ses chiffres tels quels. Le solde du compte n\'est pas lu.';
const DESCRIPTION_EN = 'Answers one question about the user\'s money, read only: how much they spent (period, category, shop), what is left of a budget, the comparison with the month before, how much something cost and when it was last paid, what friends owe them. Cortex does the sums: repeat its figures as they are. The account balance is not read. Only works inside a conversation of the Cortex app, when the user switched it on.';

const SYSTEM_MONEY = `Son argent :
- Une question d'argent (dépenses, « combien j'ai payé… », budget, abonnements, qui lui doit quoi) va tout de suite à read_my_money, une fois, sans chercher ailleurs avant. Ses chiffres sont calculés par Cortex : reprends-les tels quels, ne les additionne pas toi-même, et redis ce que dit son champ « say ».
- « Il me reste combien ? » pour un mois : un seul chiffre, celui de « left_to_spend », tel quel, avec ce que dit sa note. Ne soustrais jamais un budget du total : il ne vaut que pour ses catégories.
- Le solde du compte n'est pas lu. S'il le demande, dis-le en une phrase, avec ce que tu sais (dépensé ce mois-ci, ce qu'il lui reste à dépenser), et ne le cherche nulle part ailleurs.
- Jamais de montant dans une ligne « Choix » ou « Suite ».
- Outil éteint (« off ») : redis son « say », rien d'autre ; le bouton est sous ta réponse et repose sa question tout seul. Ne cherche pas ces montants ailleurs. Éteint à la question d'avant ne veut pas dire éteint maintenant : rappelle l'outil à chaque question d'argent.
- Jamais le site d'une banque, ni sur le web ni dans le navigateur. Ne propose jamais d'exporter un relevé ni de le mettre dans ses notes. Ne promets que ce que l'outil sait faire : il ne change, n'ajoute et n'envoie rien.
- Ajouter une dépense : jamais toi, et jamais dans ses notes à la place. Cortex le fait lui-même, avant toi, quand il le dit seul dans son message, avec le montant : « ajoute 12 € de resto ce midi ». Si une telle demande t'arrive, c'est que Cortex ne l'a pas prise : réponds au reste, et dis-lui en une phrase de la redire comme ça.
- Ces montants restent dans la conversation : jamais dans une recherche web, une page, un mail, une note ou une tâche, sauf s'il te le demande lui-même.`;

const moneyLabel = (a = {}) => (a.about === 'owed' ? 'Regarde qui te doit de l\'argent' : a.query ? `Cherche « ${String(a.query).slice(0, 60)} » dans tes dépenses` : 'Regarde tes dépenses');

module.exports = { NAME, SCHEMA, DESCRIPTION, DESCRIPTION_EN, SYSTEM_MONEY, moneyLabel };
