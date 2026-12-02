// The assistant's six Office tools (docx_, xlsx_, pptx_ outline and edit), described once for the API engine
// (lib/ai.js) and for the MCP server the Claude account engine talks to (mcp.js).
'use strict';

// ---------- Word ----------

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

// ---------- Excel (lib/xlsx-edit.js) ----------
const XLSX_OP_SCHEMA = {
  type: 'object',
  properties: {
    op: { type: 'string', enum: ['set_cells', 'clear', 'format', 'column_width', 'rename_sheet'] },
    sheet: { type: 'string', description: 'Nom de la feuille, tel que donné par xlsx_outline, ex "Ventes 2026"' },
    ref: { type: 'string', description: 'set_cells / clear / format : une cellule "B3" ou une plage "B3:D5"' },
    values: {
      type: 'array',
      items: { type: 'array', items: {} },
      description: 'set_cells : une ligne par ligne de la plage, chacune avec une valeur par colonne. Valeur : nombre, booléen, texte, "=formule" (en anglais, avec des virgules), { "date": "AAAA-MM-JJ" } ou null (vide la cellule)',
    },
    bold: { type: 'boolean' },
    italic: { type: 'boolean' },
    color: { type: 'string', description: 'format : couleur du texte RRGGBB, ex "C00000"' },
    fill: { type: ['string', 'null'], description: 'format : couleur de fond RRGGBB, ou null pour l\'enlever' },
    numFmt: { type: 'string', description: 'format : format de nombre Excel, ex "0.00", "#,##0", "dd/mm/yyyy"' },
    align: { type: 'string', enum: ['left', 'center', 'right'] },
    border: { type: 'string', enum: ['thin', 'none'] },
    cols: { type: 'string', description: 'column_width : une colonne "B" ou une suite "B:D"' },
    width: { type: 'number', description: 'column_width : largeur en caractères, ex 15' },
    name: { type: 'string', description: 'rename_sheet : nouveau nom de la feuille' },
  },
  required: ['op', 'sheet'],
};

const XLSX_OUTLINE_DESCRIPTION = "Structure du classeur Excel (.xlsx) ouvert dans cette conversation : toutes ses feuilles (nom, plage utilisée « used », cellules fusionnées, tableaux, nombre de graphiques, feuille masquée), et les cellules non vides d'une seule feuille : `sheet` si elle est donnée, sinon la première feuille visible. Chaque cellule a sa référence (ref, ex B3), sa valeur, sa formule s'il y en a une, son type et sa mise en forme visible ; une date est donnée en AAAA-MM-JJ. `range` (ex \"A1:F40\") limite les cellules lues. Au plus 500 cellules par appel : quand la feuille en a plus, la feuille porte `truncated.next`, la plage qui reste, à repasser dans `range` pour lire la suite. Les résultats de formules montrés sont ceux du dernier calcul d'Excel. À appeler avant xlsx_edit.";
const XLSX_EDIT_DESCRIPTION = "Modifie le classeur Excel (.xlsx) ouvert dans cette conversation (jamais un autre fichier). Chaque opération nomme sa feuille (`sheet`, le nom donné par xlsx_outline). Opérations : set_cells {sheet, ref, values} écrit une cellule ou une plage (ref \"B3\" ou \"B3:D5\" ; values : un tableau de lignes, chacune un tableau de valeurs, exactement à la taille de la plage ; une valeur est un nombre, un booléen, un texte, \"=formule\", {\"date\": \"AAAA-MM-JJ\"} ou null pour vider la cellule) ; clear {sheet, ref} vide les cellules d'une plage ; format {sheet, ref, bold?, italic?, color? (RRGGBB), fill? (RRGGBB, ou null pour enlever le fond), numFmt? (ex \"0.00\", \"#,##0\", \"dd/mm/yyyy\"), align? (left|center|right), border? (thin|none)} ; column_width {sheet, cols (\"B\" ou \"B:D\"), width (en caractères)} ; rename_sheet {sheet, name} (les formules qui citent la feuille suivent). Formules : écris-les en anglais avec des virgules, ex \"=SUM(B2,B3)\", \"=IF(A1>0,B1,0)\", jamais avec « ; » ni avec des noms français (SOMME, SI, RECHERCHEV...) : elles sont refusées. Les fonctions matricielles dynamiques (FILTER, SORT, UNIQUE, SEQUENCE, LET, LAMBDA, VSTACK...) sont refusées : écris le résultat, ou une formule classique. Après un changement de valeur, les résultats des formules qui en dépendent sont recalculés quand Excel ouvre le fichier : xlsx_outline peut encore montrer les anciens résultats. Refusé : insérer ou supprimer des lignes ou des colonnes (aucune opération ne le fait : l'utilisateur le fait dans Excel) ; écrire dans la cellule qui porte une formule partagée reprise par d'autres cellules (écris toute la plage) ou dans une partie d'une formule matricielle ; une cellule fusionnée autre que celle en haut à gauche ; un titre de colonne d'un tableau Excel ; plus de 10 000 cellules par appel. Un appel = une version dans l'historique ; si une opération échoue, tout l'appel échoue et rien n'est écrit.";

// ---------- PowerPoint (lib/pptx-edit.js) ----------
const PPTX_OP_SCHEMA = {
  type: 'object',
  properties: {
    op: { type: 'string', enum: ['replace_text', 'set_paragraph_text', 'insert_paragraph', 'delete_paragraph', 'format', 'set_notes', 'duplicate_slide', 'delete_slide', 'move_slide'] },
    ref: { type: 'string', description: 'Repère donné par pptx_outline : un paragraphe "slide3:5:0", une cellule de tableau "slide3:7:r1c2" ou "slide3:7:r1c2:0", une forme entière "slide3:5"' },
    slide: { type: 'string', description: 'set_notes / duplicate_slide / delete_slide / move_slide : nom de la diapo donné par pptx_outline, ex "slide3" (pas sa position)' },
    find: { type: 'string', description: 'replace_text : texte à remplacer (toutes ses occurrences) ; format : portion à mettre en forme (sinon tout le texte visé)' },
    replace: { type: 'string', description: 'replace_text : texte de remplacement' },
    text: { type: 'string', description: 'set_paragraph_text / insert_paragraph : texte du paragraphe, sans saut de ligne ; set_notes : notes de l\'orateur, une ligne par paragraphe' },
    position: { type: 'string', enum: ['before', 'after'], description: 'insert_paragraph : avant ou après le paragraphe ref' },
    to: { type: 'integer', description: 'move_slide : nouvelle position de la diapo, à partir de 1' },
    bold: { type: 'boolean' },
    italic: { type: 'boolean' },
    underline: { type: 'boolean' },
    color: { type: 'string', description: 'format : couleur RRGGBB, ex "C00000"' },
    size: { type: 'number', description: 'format : taille en points' },
    font: { type: 'string', description: 'format : nom de la police' },
    align: { type: 'string', enum: ['left', 'center', 'right', 'justify'] },
  },
  required: ['op'],
};

const PPTX_OUTLINE_DESCRIPTION = "Structure de la présentation PowerPoint (.pptx) ouverte dans cette conversation : les diapos dans l'ordre de la présentation, chacune avec son nom (slide, ex \"slide3\", qui ne change pas quand les diapos bougent), sa position (index), sa section, ses formes (ref, nom, type) et leurs paragraphes (ref, texte, niveau, puce, morceaux mis en forme), et ses notes de l'orateur. La mise en forme montrée est la mise en forme directe seulement. À appeler avant pptx_edit pour obtenir les refs.";
const PPTX_EDIT_DESCRIPTION = "Modifie la présentation PowerPoint (.pptx) ouverte dans cette conversation (jamais un autre fichier). Les diapos se désignent par leur nom donné par pptx_outline (ex \"slide3\"), jamais par leur position ; `ref` vient aussi de pptx_outline. Opérations : replace_text {ref, find, replace} (toutes les occurrences, dans un paragraphe, une cellule ou une forme entière) ; set_paragraph_text {ref, text} ; insert_paragraph {ref, position: before|after, text} ; delete_paragraph {ref} ; format {ref, find?, bold?, italic?, underline?, color? (RRGGBB), size? (points), font?, align? (left|center|right|justify)} ; set_notes {slide, text} remplace les notes de l'orateur (une ligne par paragraphe) ; duplicate_slide {slide} place la copie juste après ; delete_slide {slide} ; move_slide {slide, to} où `to` est la nouvelle position, à partir de 1. Le texte ne peut pas contenir de saut de ligne (sauf set_notes) : utilise insert_paragraph. Un passage qui couvre un champ (numéro de diapo, date) ou un saut de ligne est refusé : modifie le texte autour. Refusé : dupliquer une diapo qui contient un graphique, un média (son, vidéo), un objet OLE ou un SmartArt ; supprimer une diapo vers laquelle une autre diapo a un lien, ou la dernière diapo ; supprimer le dernier paragraphe d'une forme ; modifier le texte d'une diapo supprimée dans le même appel. Les opérations de texte s'appliquent d'abord, puis celles sur les diapos, dans l'ordre de la liste. Un appel = une version dans l'historique ; si une opération échoue, tout l'appel échoue et rien n'est écrit.";

// ---------- the six tools ----------
const FORMATS = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint' };
const idProp = (ext, example) => ({ type: 'string', description: `Id du fichier ${FORMATS[ext]} ouvert, ex "${example}"` });
const outlineTool = (ext, example, description, extra = {}) => ({
  name: `${ext}_outline`, description, input_schema: { type: 'object', properties: { id: idProp(ext, example), ...extra }, required: ['id'] },
});
const editTool = (ext, example, description, items) => ({
  name: `${ext}_edit`,
  description,
  input_schema: {
    type: 'object',
    properties: { id: idProp(ext, example), operations: { type: 'array', items, description: "Les opérations, appliquées dans l'ordre" } },
    required: ['id', 'operations'],
  },
});
const TOOLS = [
  outlineTool('docx', 'Contrat.docx', OUTLINE_DESCRIPTION),
  editTool('docx', 'Contrat.docx', EDIT_DESCRIPTION, OP_SCHEMA),
  outlineTool('xlsx', 'Ventes.xlsx', XLSX_OUTLINE_DESCRIPTION, {
    sheet: { type: 'string', description: 'Optionnel : la feuille dont lire les cellules (sinon la première feuille visible)' },
    range: { type: 'string', description: 'Optionnel : la plage à lire, ex "A1:F40", ou le truncated.next de l\'appel précédent' },
  }),
  editTool('xlsx', 'Ventes.xlsx', XLSX_EDIT_DESCRIPTION, XLSX_OP_SCHEMA),
  outlineTool('pptx', 'Bilan.pptx', PPTX_OUTLINE_DESCRIPTION),
  editTool('pptx', 'Bilan.pptx', PPTX_EDIT_DESCRIPTION, PPTX_OP_SCHEMA),
];
const TOOL_NAMES = TOOLS.map((t) => t.name);

// a tool used on a file of another format -> the reason (the tool to use instead), otherwise null
function wrongFormat(name, id) {
  const want = String(name).slice(0, 4);
  const ext = (/\.(docx|xlsx|pptx)$/i.exec(String(id || '')) || [])[1];
  if (!ext) return `${name} ne s'applique qu'au fichier ${FORMATS[want]} (.${want}) ouvert dans cette conversation`;
  const got = ext.toLowerCase();
  return got === want ? null : `${id} est un fichier ${FORMATS[got]} : utilise ${got}${String(name).slice(4)}`;
}

// the activity line shown in the chat for one of the six tools, otherwise null
function describeTool(name, input = {}) {
  if (!TOOL_NAMES.includes(name)) return null;
  const base = String(input.id || '').split(/[\\/]/).pop();
  if (name.endsWith('_outline')) return { icon: 'read', label: `Lit la structure de ${base}`, id: input.id };
  const n = Array.isArray(input.operations) ? input.operations.length : 0;
  return { icon: 'edit', label: `Modifie ${base} (${n} changement${n > 1 ? 's' : ''})`, id: input.id };
}

module.exports = {
  OP_SCHEMA, OUTLINE_DESCRIPTION, EDIT_DESCRIPTION,
  XLSX_OP_SCHEMA, XLSX_OUTLINE_DESCRIPTION, XLSX_EDIT_DESCRIPTION,
  PPTX_OP_SCHEMA, PPTX_OUTLINE_DESCRIPTION, PPTX_EDIT_DESCRIPTION,
  TOOLS, TOOL_NAMES, wrongFormat, describeTool,
};
