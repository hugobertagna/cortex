// The assistant's two Word tools (docx_outline, docx_edit), described once for the API engine (lib/ai.js)
// and for the MCP server the Claude account engine talks to (mcp.js).
'use strict';

const OP_SCHEMA = {
  type: 'object',
  properties: {
    op: { type: 'string', enum: ['replace_text', 'set_paragraph_text', 'insert_paragraph', 'delete_paragraph', 'format'] },
    ref: { type: 'string', description: 'Référence du paragraphe, telle que donnée par docx_outline, ex "word/document.xml#8"' },
    find: { type: 'string', description: 'replace_text : texte à remplacer (toutes ses occurrences dans le paragraphe) ; format : portion à mettre en forme (sinon tout le paragraphe)' },
    replace: { type: 'string', description: 'replace_text : texte de remplacement' },
    text: { type: 'string', description: 'set_paragraph_text / insert_paragraph : texte du paragraphe, sans saut de ligne' },
    position: { type: 'string', enum: ['before', 'after'], description: 'insert_paragraph : avant ou après le paragraphe ref' },
    like: { type: 'string', description: 'insert_paragraph : optionnel, référence d\'un paragraphe dont copier la mise en forme' },
    bold: { type: 'boolean' },
    italic: { type: 'boolean' },
    underline: { type: 'boolean' },
    color: { type: 'string', description: 'format : couleur RRGGBB, ex "C00000"' },
    size: { type: 'number', description: 'format : taille en points' },
    font: { type: 'string', description: 'format : nom de la police' },
    align: { type: 'string', enum: ['left', 'center', 'right', 'justify'] },
    style: { type: 'string', description: 'format : identifiant de style de paragraphe, ex "Heading1"' },
  },
  required: ['op', 'ref'],
};

const OUTLINE_DESCRIPTION = "Structure du document Word (.docx) ouvert dans cette conversation : chaque paragraphe avec sa référence (ref), son style, son texte et ses morceaux mis en forme. À appeler avant docx_edit pour obtenir les refs. La mise en forme montrée est la mise en forme directe seulement (pas celle qui vient des styles).";
const EDIT_DESCRIPTION = "Modifie le document Word (.docx) ouvert dans cette conversation (jamais un autre fichier). Opérations : replace_text {ref, find, replace}, set_paragraph_text {ref, text}, insert_paragraph {ref, position: before|after, text, like?}, delete_paragraph {ref}, format {ref, find?, bold?, italic?, underline?, color? (RRGGBB), size? (points), font?, align? (left|center|right|justify), style?}. `ref` vient de docx_outline. replace_text agit sur toutes les occurrences de `find` dans le paragraphe. Les modifications qui touchent un saut de page ou de colonne, une tabulation spéciale ou le résultat d'un champ (numéro de page, date, table des matières...) sont refusées : modifie le texte autour. delete_paragraph refuse un paragraphe qui contient une image, une zone de texte, un saut de section ou un champ coupé. Le texte ne peut pas contenir de saut de ligne : utilise insert_paragraph. Un appel = une version dans l'historique ; si une opération échoue, tout l'appel échoue et rien n'est écrit.";

module.exports = { OP_SCHEMA, OUTLINE_DESCRIPTION, EDIT_DESCRIPTION };
