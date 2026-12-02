# Étape 2 (Excel et PowerPoint) : mode Claude, aperçu fidèle, historique, export PDF — Plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** ouvrir un .xlsx ou un .pptx dans Cortex avec un aperçu fidèle, le faire modifier par Claude, garder toutes ses versions et l'exporter en PDF, en réutilisant les fondations de l'étape Word.

**Architecture :**
- **Moteurs de modification** : `lib/xlsx-edit.js` et `lib/pptx-edit.js`, sur le modèle de `lib/docx-edit.js`. Ils réécrivent seulement les parties touchées (`lib/ooxml.js` recopie les autres octet pour octet), avec le petit arbre XML à positions de `docx-edit.js`, sorti dans `lib/xml-tree.js`.
- **Droits, routes, historique** : `lib/office.js`, les routes `/api/office*`, `vault.writeOffice` et le suivi des versions acceptent `.xlsx` et `.pptx`.
- **Aperçu fidèle (spec 3b)** : `lib/office-preview.js` fait convertir le fichier en PDF (Excel/PowerPoint par COM, sinon LibreOffice), garde le PDF en cache propre au PC hors du vault, et l'interface l'affiche dans une iframe comme un PDF.
- **Éditeur intégré (spec 3a)** : un essai de ZetaOffice tourne à part. S'il est retenu, un plan complémentaire ajoutera l'éditeur. Rien ici n'en dépend.

**Tech Stack :** Node ≥ 20 (zlib), Electron, PowerShell + COM Excel/PowerPoint (Windows), LibreOffice `soffice --headless` s'il est installé. Aucune nouvelle dépendance npm.

**Spec :** `docs/superpowers/specs/2026-12-01-office-design.md`, sections 3b, 4 (Excel, PowerPoint, règles communes), 5 et 6. Lire la spec avec ce plan. Le plan Word `docs/superpowers/plans/2026-12-01-office-word.md` décrit les fondations réutilisées.

## Global Constraints

- Branche `feature/office-excel-ppt` (partie de `develop`). Commits en Conventional Commits, avec la ligne `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Une ligne dans `CHANGELOG.md` section [Non publié] par fonctionnalité visible.
- Aucune nouvelle dépendance. Rien d'AGPL.
- Ne jamais télécharger un fichier « en ligne uniquement » sans clic de l'utilisateur. `vault.cloud.isCloudOnly(file)` et `note.textStatus === 'cloud'` font foi. Cela vaut aussi pour l'aperçu : pas de conversion d'un fichier en ligne seulement.
- Ce qui est écrit dans le vault est identique d'un PC à l'autre. Le cache des aperçus est propre au PC : `<CORTEX_DATA_DIR ou ~/.cortex/data>/previews/`, jamais dans le vault.
- Versions binaires : 30 par fichier (`KEEP_BINARY`), au plus une version de frappe toutes les 10 min, limite `MAX_DOC_BYTES` (40 Mo). `BINARY_EXT` de `lib/history.js` contient déjà `xlsx` et `pptx`.
- Un fichier modifié par Cortex s'ouvre dans Excel/PowerPoint **sans message de réparation**. Ce que Cortex ne comprend pas est conservé. Toute opération échouée fait échouer tout l'appel, et rien n'est écrit.
- Excel par Claude : **pas d'insertion ni de suppression de lignes ou de colonnes** (spec, « Hors du projet »).
- Textes de l'interface en français, ceux de la spec mot pour mot :
  - « Le fichier est ouvert dans Excel/PowerPoint/Word : ferme-le pour que Claude le modifie » : le nom de l'application qui correspond au fichier ;
  - « Mise à jour de l'aperçu… » ;
  - « Aperçu fidèle : nécessite Microsoft Office ou LibreOffice sur ce PC » ;
  - « Nécessite Microsoft Office ou LibreOffice sur ce PC » (export sans convertisseur) ;
  - « Claude modifie le document… ».
- Les deux `SYSTEM` (`lib/ai.js`, `lib/ai-claude.js`) disent : « Tu ne peux pas modifier les notes : propose le texte et l'utilisateur le collera. Seule exception : le fichier Word, Excel ou PowerPoint ouvert dans Cortex, que tu modifies quand l'utilisateur le demande, avec docx_outline/xlsx_outline/pptx_outline puis docx_edit/xlsx_edit/pptx_edit. Ne modifie jamais un autre fichier. Après une modification, résume en une ligne ce que tu as changé. »
- `npm test` passe sous Windows et Linux, sans vrai service. COM Excel/PowerPoint et l'interface dans Electron ne se testent pas automatiquement : le dire dans la PR.

## Review Focus

1. **Classeur avec formules partagées, matrices, cellules fusionnées ou tableaux (`xl/tables`)** : écrire dans une cellule maîtresse de formule partagée, dans une matrice, hors du coin d'une fusion ou dans l'en-tête d'un tableau est **refusé** avec un message clair, sans abîmer le fichier (sinon Excel répare). Tests dans la tâche 2.
2. **`calcChain.xml` présent quand Claude écrit ou efface une formule** : la chaîne est retirée proprement (partie, relation, type de contenu), et le classeur est marqué `fullCalcOnLoad="1"`. Sinon, Excel affiche un message de réparation. Test dans la tâche 2.
3. **Présentation avec sections (`p14:sectionLst`), notes et liens entre diapos** : dupliquer, supprimer ou déplacer une diapo garde les sections cohérentes avec l'ordre des diapos. Supprimer une diapo visée par un lien d'une autre diapo est refusé. Tests dans la tâche 3.
4. **Excel ou PowerPoint de l'utilisateur déjà ouvert** pendant un aperçu ou un export : Cortex ne ferme, ne cache ni ne tue jamais l'instance de l'utilisateur. Il ferme seulement le classeur ou la présentation qu'il a ouvert. Test par le script (contenu vérifié) dans la tâche 5. Contrôle manuel sous Windows.
5. **Fichier modifié pendant que son aperçu se convertit** (Claude, Excel) : l'aperçu servi correspond à la dernière version, pas à l'ancienne. La clé du cache contient mtime et taille, et une conversion qui finit pour une clé périmée n'est pas servie comme actuelle. Test dans la tâche 6.

---

### Task 1 : Arbre XML partagé

**Files:**
- Create: `lib/xml-tree.js`
- Modify: `lib/docx-edit.js` (importe les fonctions au lieu de les définir)
- Test: `test/test_docx_edit.js` (inchangé, doit rester vert), `test/test_xml_tree.js`

**Interfaces:**
- Produces : `lib/xml-tree.js` exporte, sans changer leur comportement, `parseXml(xml, what?)`, `raw`, `openTag`, `child`, `descendants`, `ancestor`, `attrOf`, `decodeText`, `escText`, `splice`, `rankOf`, `setChildren`, tirés de `lib/docx-edit.js`. `parseXml` prend un second argument facultatif, le nom du format pour le message d'erreur : `'XML illisible dans le document ' + (what || 'Word')`.

- [ ] **Step 1 :** écrire `test/test_xml_tree.js`. `parseXml('<a><b x="1"/><c>t</c></a>')` donne un nœud `a` à deux enfants `b` (auto-fermant) et `c`. `attrOf(openTag(xml, b), 'x') === '1'`. `splice('abcdef', [{ start: 1, end: 3, text: 'X' }]) === 'aXdef'`. Un XML mal formé lève `XML illisible dans le document Excel` avec `what = 'Excel'`.
- [ ] **Step 2 :** `npm test -- xml_tree`. Attendu : ÉCHEC (module absent).
- [ ] **Step 3 :** sortir ces fonctions dans `lib/xml-tree.js`, et les importer dans `docx-edit.js`.
- [ ] **Step 4 :** `npm test -- xml_tree docx_edit`. Attendu : PASS, `test_docx_edit.js` sans aucune modification.
- [ ] **Step 5 : Commit** — `refactor(office): share the small XML tree of the Word engine`

### Task 2 : Moteur de modification Excel

**Files:**
- Create: `lib/xlsx-edit.js`, `test/fixtures/docs/Ventes.xlsx` (produit par un script de test, voir Step 1)
- Test: `test/test_xlsx_edit.js`

**Interfaces:**
- Consumes : `readZip`, `patchZip`, `escXml` (`lib/ooxml.js`) ; `lib/xml-tree.js` (tâche 1).
- Produces :
  - `xlsxOutline(buf: Buffer, { sheet?: string, range?: string } = {}) => { sheets: Sheet[] }` :
    - `Sheet = { name, used: 'A1:F40'|null, hidden?: true, merged: string[], tables: { name, ref }[], charts: number, cells?: Cell[], truncated?: { next: string } }` ;
    - `Cell = { ref: 'B3', value: string|number|boolean|null, formula?: string, type: 's'|'n'|'b'|'d'|'e', bold?, italic?, color?, fill?, numFmt? }`.

    Sans `sheet`, toutes les feuilles sont listées, mais seule la première visible a ses `cells`. Avec `sheet`, ses cellules sont listées, limitées à `range` si on le donne. Au plus **500 cellules non vides** par appel. Au-delà, `truncated.next` donne la plage suivante, par lignes entières (par exemple `"A201:F400"`).
  - `xlsxEdit(buf: Buffer, ops: Op[]) => Buffer`, avec `Op` parmi (`sheet` = nom de la feuille, adresses en A1) :
    - `{ op: 'set_cells', sheet, ref: 'B3'|'B3:D5', values: any[][] }` : un tableau de lignes de la taille de la plage. Chaque valeur est :
      - un nombre, un booléen ou une chaîne ;
      - une chaîne qui commence par `=` : une formule ;
      - `{ date: 'YYYY-MM-DD' }` : une date ;
      - `null` : vide la cellule ;
    - `{ op: 'clear', sheet, ref }` : vide valeurs et formules, garde la mise en forme ;
    - `{ op: 'format', sheet, ref, bold?, italic?, color?: 'RRGGBB', fill?: 'RRGGBB'|null, numFmt?: string, align?: 'left'|'center'|'right', border?: 'thin'|'none' }` ;
    - `{ op: 'column_width', sheet, cols: 'B'|'B:D', width: number /* caractères */ }` ;
    - `{ op: 'rename_sheet', sheet, name }`.

    Erreur : `Error("opération N (<op>) : <raison>")`, et rien n'est produit.
- Règles d'écriture (décisions, pas dans la spec) :
  - le texte est écrit en **chaîne en ligne** (`t="inlineStr"`, `<is><t>`), pour ne jamais réécrire `sharedStrings.xml` ;
  - les cellules et les lignes créées sont insérées **dans l'ordre** des colonnes et des lignes, et l'attribut `spans` des lignes touchées est retiré ;
  - `<dimension ref>` est mis à jour ;
  - une date = numéro de série Excel (calendrier 1900, ou 1904 si `date1904="1"` dans `workbook.xml`) ; si la cellule n'a pas de format de date, le format 14 est appliqué ;
  - la mise en forme ajoute un `xf` dans `cellXfs`, en copiant celui de la cellule, plus police, remplissage, bordure ou `numFmt` neufs. Un `xf` identique déjà présent est réutilisé. Les attributs `count` sont mis à jour ;
  - dès qu'une formule est écrite, remplacée ou vidée :
    - `xl/calcChain.xml` est retiré, avec sa relation dans `xl/_rels/workbook.xml.rels` et son `Override` dans `[Content_Types].xml` ;
    - `<calcPr fullCalcOnLoad="1">` est posé dans `workbook.xml` ;
    - une formule écrite n'a pas de `<v>` ;
  - `rename_sheet` réécrit les références à l'ancien nom (`'Ancien nom'!` ou `Ancien!`) dans :
    - les `<f>` de toutes les feuilles ;
    - les `definedName` ;
    - les `<c:f>` des graphiques `xl/charts/*.xml` ;
    - `worksheetSource sheet=` des caches de tableaux croisés ;
    - `docProps/app.xml` (`TitlesOfParts`).

    Le nouveau nom est vérifié : au plus 31 caractères, pas de `: \ / ? * [ ]`, et unique sans tenir compte de la casse.
- Refus, avec un message qui dit quoi faire :
  - écrire ou vider une cellule maîtresse de formule partagée (`<f t="shared" ref=…>`) ou une cellule d'une formule matricielle (`t="array"`) ;
  - écrire dans une cellule fusionnée autre que le coin haut gauche ;
  - écrire dans la ligne d'en-tête d'un tableau (`xl/tables/*.xml`) ;
  - une feuille introuvable ;
  - une adresse invalide ;
  - `values` de la mauvaise taille ;
  - une plage de plus de 10 000 cellules dans un appel.

- [ ] **Step 1 : Écrire les tests qui échouent.** Ajouter le classeur de test : `test/fixtures/docs/Ventes.xlsx`, produit une fois par un script `test/fixtures/make-ventes.js` (commité). Le script écrit les parties XML à la main et construit le zip par `patchZip(EMPTY, new Map([[nom, contenu], …]))`, où `EMPTY` est le zip vide de 22 octets (seulement l'enregistrement de fin `PK\x05\x06` suivi de zéros). Le classeur contient :
  - feuille `Ventes 2026` : textes en `sharedStrings`, nombres, `D2 = B2*C2` en formule partagée sur `D2:D4`, `calcChain.xml`, fusion `A6:B6`, un tableau `xl/tables/table1.xml` sur `A1:D4` ;
  - feuille `Résumé` : `=SUM('Ventes 2026'!D2:D4)` ;
  - un `definedName` `Total='Ventes 2026'!$D$5` ;
  - un graphique `xl/charts/chart1.xml` avec `<c:f>'Ventes 2026'!$D$2:$D$4</c:f>`.

  Tests dans `test/test_xlsx_edit.js` :
  - `xlsxOutline` liste les deux feuilles, `used` de `Ventes 2026`, `merged: ['A6:B6']`, le tableau, `charts: 1`, et `D3` avec `formula: 'B3*C3'` (formule partagée développée).
  - `set_cells` `B3:C3` = `[[12, 'Stylo <bleu> & "rouge"']]` : `extractDoc` relit `Stylo <bleu> & "rouge"`, et `xl/sharedStrings.xml` est identique octet pour octet.
  - `set_cells` `F2` = `[['=B2+1']]` : `calcChain.xml` est absent du zip, de `workbook.xml.rels` et de `[Content_Types].xml` ; `workbook.xml` contient `fullCalcOnLoad="1"` ; la cellule `F2` a `<f>B2+1</f>` sans `<v>`.
  - `set_cells` `A9` = `[[{ date: '2027-01-15' }]]` : valeur `46402`, avec un `xf` dont le `numFmtId` est 14.
  - `format` `A1:D1` `{ bold: true, fill: 'FFFF00' }` : les cellules ont un nouveau `s`, `cellXfs count` est augmenté de 1, et un second `format` identique sur `A2` réutilise ce même `xf`.
  - `rename_sheet` `Ventes 2026` → `Ventes` : la formule de `Résumé`, le `definedName` et `<c:f>` du graphique disent `Ventes!` ; `app.xml` aussi.
  - **Refus** :
    - `set_cells` `D2` (maîtresse de formule partagée) ;
    - `B6` (dans la fusion) ;
    - `A1` (en-tête du tableau) ;
    - feuille `Inconnue`.

    Chaque refus lève une erreur `opération 1 (set_cells) : …`.
  - Liste `[op valide, op sur feuille inconnue]` : lève avec `opération 2`.
  - Après un `set_cells` sur `Ventes 2026`, toutes les parties sauf la feuille (et `workbook.xml`, `calcChain`, ses rels et `[Content_Types].xml` s'il y a une formule) sont identiques octet pour octet.
- [ ] **Step 2 :** `npm test -- xlsx_edit`. Attendu : ÉCHEC.
- [ ] **Step 3 :** implémenter `lib/xlsx-edit.js`. La feuille d'un nom se trouve par `workbook.xml` (`<sheet name r:id>`) puis `xl/_rels/workbook.xml.rels`, jamais par le numéro du fichier.
- [ ] **Step 4 :** `npm test -- xlsx_edit`. Attendu : PASS.
- [ ] **Step 5 :** contrôle manuel sous Windows, à faire en tâche 8 sur les copies des vrais fichiers. Ouvrir dans Excel un fichier modifié par chaque opération : aucun message de réparation.
- [ ] **Step 6 : Commit** — `feat(office): Excel edit engine for the assistant`

### Task 3 : Moteur de modification PowerPoint

**Files:**
- Create: `lib/pptx-edit.js`, `test/fixtures/make-deck.js` + `test/fixtures/docs/Deck.pptx` (produit par le script, commité)
- Test: `test/test_pptx_edit.js`

**Interfaces:**
- Consumes : `lib/ooxml.js`, `lib/xml-tree.js`.
- Produces :
  - `pptxOutline(buf) => { slides: Slide[] }` :
    - `Slide = { slide: 'slide3', index: 2 /* position, depuis 1 */, hidden?: true, section?: string, shapes: Shape[], notes: string|null }` ;
    - `Shape = { ref: 'slide3:5', name, kind: 'title'|'body'|'text'|'table'|'other', paragraphs: Para[] }` ;
    - `Para = { ref: 'slide3:5:0' | 'slide3:7:r1c2:0', text, level, bullet?: true, runs: { text, bold?, italic?, underline?, color?, size?, font? }[] }`.

    Repères : `slide3` = nom de la partie `ppt/slides/slide3.xml` (stable si on réordonne), `5` = `cNvPr id` de la forme, puis la position du paragraphe (cellule de tableau : `r<ligne>c<colonne>` depuis 0). L'ordre des diapos suit `p:sldIdLst` de `presentation.xml`, pas le numéro du fichier.
  - `pptxEdit(buf, ops) => Buffer`, avec `Op` parmi :
    - `{ op: 'replace_text', ref /* paragraphe ou forme */, find, replace }` ;
    - `{ op: 'set_paragraph_text', ref, text }` ;
    - `{ op: 'insert_paragraph', ref, position: 'before'|'after', text }` : copie `a:pPr` (niveau, puce) et le premier `a:rPr` du paragraphe `ref` ;
    - `{ op: 'delete_paragraph', ref }` : refusé si c'est le dernier paragraphe de la forme ;
    - `{ op: 'format', ref, find?, bold?, italic?, underline?, color?, size?, font?, align?: 'left'|'center'|'right'|'justify' }` ;
    - `{ op: 'set_notes', slide, text }` : les lignes deviennent des paragraphes. Si la diapo n'a pas de page de notes, elle est créée depuis `notesMaster`. Sans `notesMaster`, c'est refusé ;
    - `{ op: 'duplicate_slide', slide }` : la copie est placée juste après ;
    - `{ op: 'delete_slide', slide }` ;
    - `{ op: 'move_slide', slide, to: number /* position finale, depuis 1 */ }`.

    Les repères de texte se résolvent contre l'état d'origine. Les opérations sur les diapos s'appliquent dans l'ordre de la liste, après les opérations de texte. Une opération de texte sur une diapo supprimée dans le même appel est refusée.
- Règles :
  - le texte (`a:t`) suit les mêmes principes que Word :
    - découpe des `a:r` aux bornes du passage ;
    - le passage remplacé prend le `a:rPr` du premier run touché ;
    - un passage qui couvre un `a:fld` (numéro de diapo, date) ou un `a:br` est refusé ;
    - pas de saut de ligne dans `text`, sauf `set_notes` ;
  - `duplicate_slide` :
    - crée `ppt/slides/slide<N+1 libre>.xml` et ses rels, avec la même mise en page et les mêmes images (même cible) ;
    - copie sa page de notes en une nouvelle partie qui pointe vers la nouvelle diapo ;
    - ajoute l'`Override` du type de contenu, la relation dans `presentation.xml.rels` et un `p:sldId` (id = max + 1, au moins 256) ;
    - ajoute la nouvelle diapo dans la même section que l'originale ;
    - **refuse** une diapo qui contient un graphique, un objet OLE, un SmartArt (`dgm`) ou un média (son, vidéo), avec le message « duplique cette diapo dans PowerPoint » ;
  - `delete_slide` :
    - retire `p:sldId`, la relation, la partie et ses rels, sa page de notes, ses `Override` ;
    - retire son id des sections (`p14:sectionLst`) et des diaporamas personnalisés (`p:custShowLst`) ;
    - laisse les médias orphelins en place ;
    - **refuse** si une autre diapo a un lien vers elle (relation de type `slide`) ;
    - **refuse** de supprimer la dernière diapo ;
  - `move_slide` réordonne `p:sldIdLst`. S'il y a des sections, la diapo déplacée rejoint la section de la diapo qui la précède à sa nouvelle place, ou celle de la suivante si elle devient première. Une section vidée est gardée vide.

- [ ] **Step 1 : Écrire les tests qui échouent.** `test/fixtures/make-deck.js` écrit `Deck.pptx` à la main, de la même façon que `make-ventes.js`. Il doit s'ouvrir dans PowerPoint sans réparation : à vérifier en tâche 8. Contenu :
  - 4 diapos, avec des fichiers dans le désordre : `slide1.xml` en position 1, `slide3.xml` en position 2, `slide2.xml` en position 3, `slide4.xml` en position 4 ;
  - un titre et un corps à puces sur deux niveaux ;
  - un tableau 2×2 sur la diapo de position 2 ;
  - un champ numéro de diapo ;
  - des notes sur la position 1, un `notesMaster` ;
  - deux sections (`Intro` : positions 1-2, `Suite` : 3-4) ;
  - sur la position 4, un lien vers la diapo de position 3 et un graphique (une partie `ppt/charts/chart1.xml` suffit).

  Tests dans `test/test_pptx_edit.js` :
  - `pptxOutline` donne les diapos dans l'ordre `slide1, slide3, slide2, slide4`, les sections, la cellule de tableau `slide3:<id>:r1c0:0`, les notes de la position 1, et `level: 1` pour la puce de second niveau.
  - `replace_text` dans un titre, avec un texte à caractères spéciaux `Q4 <2027> & "plus"` : `extractDoc` relit le texte, et le `a:rPr` est conservé.
  - `insert_paragraph` après une puce de niveau 1 : le nouveau paragraphe a le même `lvl`.
  - `format` `{ bold: true, color: 'C00000' }` sur un `find` : seul le passage change.
  - `set_notes` sur la position 2 (sans notes) : une partie `ppt/notesSlides/notesSlideN.xml` est créée, avec la relation diapo ↔ notes et l'`Override`, et l'outline relit le texte.
  - `duplicate_slide` sur la position 1 : 5 diapos, la copie est en position 2 dans la section `Intro`, avec ses notes copiées.
  - `move_slide` `slide1` vers `to: 4` : l'ordre devient `slide3, slide2, slide4, slide1`, et la section `Suite` contient l'id de `slide1`.
  - `delete_slide` `slide3` : la partie, ses rels et son `Override` ont disparu, et l'id est retiré de `Intro`.
  - **Refus** :
    - `delete_slide` de la position 3 (visée par un lien) ;
    - `duplicate_slide` de la position 4 (graphique) ;
    - un `replace_text` qui couvre le champ numéro de diapo ;
    - `delete_paragraph` du seul paragraphe d'un titre.

    Chacun lève `opération 1 (…) : …`.
  - Liste `[op valide, op invalide]` : lève avec `opération 2`.
  - Toutes les parties non touchées restent identiques octet pour octet.
- [ ] **Step 2 :** `npm test -- pptx_edit`. Attendu : ÉCHEC.
- [ ] **Step 3 :** implémenter `lib/pptx-edit.js`.
- [ ] **Step 4 :** `npm test -- pptx_edit`. Attendu : PASS.
- [ ] **Step 5 : Commit** — `feat(office): PowerPoint edit engine for the assistant`

### Task 4 : Droits, routes, historique et outils Claude pour Excel et PowerPoint

**Files:**
- Modify :
  - `lib/office.js` : `allowed` accepte `.docx|.xlsx|.pptx` ; `outline(vault, id, opts)` et `edit` choisissent le moteur selon l'extension ; message de verrou par application ;
  - `lib/vault.js` : `_versionable` et `writeOffice` acceptent `.xlsx`/`.pptx` ;
  - `server.js` :
    - le watcher garde les versions des `.xlsx`/`.pptx` suivis ;
    - `/api/ai/chat` donne le droit pour les trois formats ;
    - `/api/office/outline` passe `sheet` et `range` ;
    - `/api/history/file` envoie le bon type de contenu ;
    - `/api/history/restore` passe par `writeOffice` pour les trois formats ;
  - `lib/docx-tools.js` → renommé `lib/office-tools.js`, qui exporte les schémas et descriptions des six outils ;
  - `lib/ai.js`, `lib/ai-claude.js`, `mcp.js` : outils, `READ_TOOLS`, `describe`, `SYSTEM` (texte exact dans Global Constraints).
- Test: `test/test_office_api.js`, `test/test_ai_docx.js` (renommé `test/test_ai_office.js`), `test/test_history_binary.js`

**Interfaces:**
- Consumes : `xlsxOutline`/`xlsxEdit` (tâche 2), `pptxOutline`/`pptxEdit` (tâche 3).
- Produces :
  - `office.outline(vault, id, { sheet?, range? } = {})` ;
  - `office.edit(vault, chatId, id, ops)`, inchangé pour Word ;
  - `GET /api/office/outline?id=&chatId=&sheet=&range=` ;
  - outils, dans les deux moteurs :
    - `xlsx_outline { id, sheet?, range? }` ;
    - `xlsx_edit { id, operations }` ;
    - `pptx_outline { id }` ;
    - `pptx_edit { id, operations }`.

    Les schémas d'opération reprennent les `Op` des tâches 2 et 3. Les descriptions disent les refus (pas d'insertion ni de suppression de lignes ou colonnes, formules partagées, fusions, en-têtes de tableau ; diapos avec graphique ou média non dupliquées) et la pagination de `xlsx_outline` (`truncated.next`) ;
  - libellés d'activité :
    - « Lit la structure de <nom> » ;
    - « Modifie <nom> (1 changement) » ou « (N changements) » : l'accord au singulier corrige aussi Word.

- [ ] **Step 1 : Écrire les tests qui échouent :**
  - `test_office_api.js` : avec `Ventes.xlsx` et `Deck.pptx` dans le vault, `office.grant('c1', 'Ventes.xlsx')`.
    - `GET /api/office/outline?id=Ventes.xlsx&chatId=c1&sheet=Résumé` liste seulement `Résumé` avec ses cellules.
    - `POST /api/office/edit` `set_cells` : 200, `extractDoc` voit la valeur, et `/api/history` a les versions `open` puis `ai`.
    - Le même appel avec `id: 'Deck.pptx'` : 403.
    - Restaurer la première version de `Ventes.xlsx` : les octets d'origine reviennent.
    - Un `.pptx` qui lève `EBUSY` à l'écriture (simulé comme dans la suite Word) : 423, avec le message « Le fichier est ouvert dans PowerPoint : ferme-le pour que Claude le modifie ».
  - `test_history_binary.js` : un `.xlsx` suivi, réécrit sur le disque hors de Cortex, gagne une version `external` (même mécanisme que `.docx`). Un `.pptx` en ligne seulement n'est jamais lu.
  - `test_ai_office.js` (anciens tests Word gardés) :
    - le faux modèle appelle `xlsx_edit` sur le fichier autorisé : succès, et le fichier est modifié ;
    - `pptx_edit` depuis une autre conversation : `is_error: true` ;
    - `requests[0].tools` contient les six outils, et `system` contient `xlsx_edit` ;
    - `mcp.js` transmet `sheet` et `range` de `xlsx_outline` au faux serveur.
- [ ] **Step 2 :** `npm test -- office_api ai_office history`. Attendu : ÉCHEC.
- [ ] **Step 3 :** implémenter.
- [ ] **Step 4 :** `npm test`. Attendu : tout PASS.
- [ ] **Step 5 : Commit** — `feat(ai): the assistant edits the open Excel or PowerPoint file`

### Task 5 : Conversion en PDF par Excel et PowerPoint

**Files:**
- Modify: `lib/office-pdf.js`
- Test: `test/test_office_pdf.js`

**Interfaces:**
- Produces :
  - `hasApp(kind: 'word'|'excel'|'powerpoint') => Promise<boolean>` : `reg query HKCR\Word.Application\CLSID`, `Excel.Application` ou `PowerPoint.Application`, mis en cache par application. `hasWord()` reste, comme alias de `hasApp('word')` ;
  - `officeToPdf(src, destPdf, { timeoutMs = 180000 } = {})` : l'application est choisie selon l'extension (`.docx` → Word, `.xlsx` → Excel, `.pptx` → PowerPoint). Même file d'attente, même PID enregistré, même règle qu'aujourd'hui : on ne quitte, ne cache ni ne tue jamais une instance que Cortex n'a pas créée, et on ferme seulement son propre classeur ou sa propre présentation. `wordToPdf` reste, comme alias ;
  - `appScript(kind)` (testable), avec :
    - Excel : `Workbooks.Open($src, 0, $true)`, puis `ExportAsFixedFormat(0, $dest)`, `Close($false)` ;
    - PowerPoint : `Presentations.Open($src, -1, 0, 0)` (lecture seule, sans fenêtre), puis `SaveAs($dest, 32)`, `Close()`. PowerPoint ne se rend pas invisible : `Visible` n'est pas touché ;
  - **Imprimante par défaut injoignable** (constaté sur le PC de l'utilisateur : une imprimante réseau Epson) : Excel met la page en forme avec l'imprimante par défaut. `ExportAsFixedFormat` se bloque alors derrière une fenêtre visible « Attente de la connexion de l'imprimante… ». Le script Excel :
    - fait passer **son instance** sur « Microsoft Print to PDF » (`$excel.ActivePrinter`, avec le port lu dans `HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Devices`) quand ce pilote existe, avant d'ouvrir le classeur ;
    - ne change **jamais** l'imprimante par défaut de Windows : vérifier avant et après sous Windows, et ne pas le faire si Excel la modifie ;
    - s'en remet au délai et à la fin de l'instance créée par Cortex si le blocage persiste.

    Même précaution pour PowerPoint si l'essai sous Windows montre le même blocage.
  - `toPdf(src, destPdf) => Promise<'word'|'excel'|'powerpoint'|'libreoffice'>` : l'application Office du format si elle est installée, sinon LibreOffice, sinon `Error` avec `code: 'noconverter'`.
- [ ] **Step 1 :** tests :
  - `appScript('excel')` contient `Excel.Application`, `ExportAsFixedFormat`, `$env:CORTEX_SRC`, et aucun chemin en dur ;
  - `appScript('powerpoint')` contient `Presentations.Open` et `SaveAs`, mais pas `.Visible = $false` ;
  - sur les trois scripts, `Quit` n'apparaît que sous la condition `$own` ;
  - `toPdf` avec `hasApp` → faux et le faux `soffice` existant des tests convertit un `.xlsx` et renvoie `'libreoffice'` ;
  - sans convertisseur, `toPdf` lève avec `code === 'noconverter'`.
- [ ] **Step 2 :** `npm test -- office_pdf`. Attendu : ÉCHEC.
- [ ] **Step 3 :** implémenter.
- [ ] **Step 4 :** `npm test -- office_pdf`. Attendu : PASS.
- [ ] **Step 5 :** sous Windows, avec Excel et PowerPoint installés, et seulement s'ils ne sont pas déjà ouverts : convertir une copie de `resultats.xlsx` et une de `présentationdirection.pptx`, et vérifier qu'il ne reste aucun processus `EXCEL`/`POWERPNT` créé par Cortex. Noter le résultat dans la PR.
- [ ] **Step 6 : Commit** — `feat(office): convert Excel and PowerPoint files to PDF`

### Task 6 : Aperçu fidèle et export PDF pour Excel et PowerPoint (serveur)

**Files:**
- Create: `lib/office-preview.js`
- Modify: `server.js` (`GET /api/office/preview`, `/api/office/export-pdf` pour les trois formats)
- Test: `test/test_office_preview.js`, `test/test_office_api.js`

**Interfaces:**
- Consumes : `toPdf` (tâche 5), `history.getFilePath` et `history.list` (versions et `hash`).
- Produces :
  - `new PreviewCache({ dir, convert = toPdf, maxFiles = 60, maxBytes = 500 * 1024 * 1024 })` :
    - `.get(file: string, key: string) => Promise<{ pdf: string /* chemin */, method }>` ;
    - `key` vaut `sha1(chemin + '|' + mtimeMs + '|' + size)` pour le fichier courant, et le `hash` de la version pour une version de l'historique ;
    - le fichier est copié dans un dossier temporaire avant conversion ;
    - deux demandes de la même clé partagent la même conversion ;
    - les plus anciens fichiers sont retirés au-delà des plafonds ;
    - le dossier vaut `path.join(dataDir, 'previews')`, avec `dataDir = process.env.CORTEX_DATA_DIR || ~/.cortex/data`, comme `lib/items.js` ;
  - `GET /api/office/preview?id=[&ts=]` :
    - renvoie les octets du PDF (`application/pdf`, `X-Preview-Method`) ;
    - 409 `{ cloud: true }` si le fichier est en ligne seulement ;
    - 501 `{ error: 'Aperçu fidèle : nécessite Microsoft Office ou LibreOffice sur ce PC', fallback: 'text' }` sans convertisseur ;
    - avec `ts`, aperçu de cette version (`.xlsx`/`.pptx` seulement) ;
    - appelle `vault.trackFile(id)` (sans `ts`) : un fichier prévisualisé est suivi ;
    - si le fichier a changé (mtime ou taille) pendant la conversion, une seule nouvelle tentative, puis l'aperçu obtenu ;
  - `/api/office/export-pdf` accepte `.xlsx`/`.pptx` (`pdfIdOf` remplace l'extension) et répond `method: 'word'|'excel'|'powerpoint'|'libreoffice'`. Sans convertisseur :
    - `.docx` → 501 `fallback: 'print'`, comme aujourd'hui ;
    - `.xlsx`/`.pptx` → 501 `{ error: 'Nécessite Microsoft Office ou LibreOffice sur ce PC' }`, sans `fallback`.
- [ ] **Step 1 :** tests, avec un `convert` factice qui écrit un PDF minimal et compte ses appels :
  - deux `get` simultanés de la même clé → 1 conversion ;
  - une clé changée → nouvelle conversion ;
  - `maxFiles: 2` puis trois clés → il reste 2 fichiers ;
  - le cache est sous `CORTEX_DATA_DIR`, jamais sous le vault.

  Route (dans `test_office_api.js`, avec le faux `soffice`) :
  - `GET /api/office/preview?id=Ventes.xlsx` → 200 `application/pdf`, et le fichier est suivi (une version `open`) ;
  - un `.pptx` marqué `textStatus: 'cloud'` → 409, sans lecture ;
  - sans convertisseur → 501, avec le texte exact ;
  - export d'un `.pptx` → le `.pdf` voisin existe, avec `method: 'libreoffice'`.
- [ ] **Step 2 :** `npm test -- office_preview office_api`. Attendu : ÉCHEC.
- [ ] **Step 3 :** implémenter.
- [ ] **Step 4 :** `npm test`. Attendu : tout PASS.
- [ ] **Step 5 : Commit** — `feat(office): faithful preview of Excel and PowerPoint files`

### Task 7 : Interface Excel et PowerPoint

**Files:**
- Modify: `public/app.js`, `public/index.html`, `public/style.css`

**Interfaces:**
- Consumes : `/api/office/preview`, `/api/office/export-pdf`, `/api/history*`, l'événement `change` existant, `docClaudeStart`/`docClaudeEnd` (à généraliser).
- Produces (comportement) :
  - `showDoc` pour `xlsx`/`pptx` présents sur le PC : une iframe `#docPreview` affiche `/api/office/preview?id=…&v=<mtime>#view=FitH`. Le bandeau « Mise à jour de l'aperçu… » reste affiché pendant le chargement. Sur 501 `fallback: 'text'`, la vue texte s'affiche avec en tête la mention « Aperçu fidèle : nécessite Microsoft Office ou LibreOffice sur ce PC ». Un fichier en ligne seulement garde la vue « Lire ce fichier » ;
  - barre : **Historique**, **Exporter en PDF**, **Ouvrir dans Excel / PowerPoint**, **Demander à Claude**, **Afficher dans l'Explorateur**. `#docHistory` et `#docExport` sont visibles pour les trois formats ;
  - un événement `change` sur le fichier ouvert (Claude, Excel, PowerPoint) recharge l'aperçu avec le nouveau `mtime` ;
  - mode Claude : pendant la réponse, le bandeau « Claude modifie le document… » s'affiche, et l'aperçu se recharge à la fin (`docClaudeStart`/`docClaudeEnd` généralisés : rien à enregistrer pour Excel/PowerPoint). Le `placeholder` du champ :
    - Excel : « Ex : mets la colonne C en euros, ajoute un total en bas… » ;
    - PowerPoint : « Ex : résume la diapo 3 en trois puces, corrige les fautes… » ;
  - historique (`openHistory`) : `bin` vaut `'xlsx'` ou `'pptx'`. Une version s'affiche dans une iframe `/api/office/preview?id=&ts=`, avec repli sur un message si l'aperçu est impossible. **Restaurer** fonctionne comme pour Word ;
  - export : `EXPORT_HOW` gagne « PDF créé avec Excel » et « PDF créé avec PowerPoint ». Le libellé d'attente devient « Conversion en PDF… (jusqu’à une minute) » pour les trois formats (corrige le libellé « par Word » montré à tort pour LibreOffice). Sans convertisseur, le message du serveur s'affiche.
- [ ] **Step 1 :** implémenter.
- [ ] **Step 2 :** `npm run check`. Attendu : OK.
- [ ] **Step 3 :** vérifier dans le navigateur intégré (`npm run serve` sur un vault de test qui contient `Ventes.xlsx` et `Deck.pptx`, `.claude/launch.json`) :
  - aperçu ;
  - bandeau ;
  - historique avec deux versions et restauration ;
  - export ;
  - vue texte avec la mention quand aucun convertisseur n'est trouvé : à simuler en mettant `PATH` sans LibreOffice, sur un PC où Office est absent, ou en le disant si on ne peut pas.

  Captures dans la PR.
- [ ] **Step 4 : Commit** — `feat(office): Excel and PowerPoint in Cortex: preview, Claude, history, PDF`

### Task 8 : Validation sur les vrais fichiers, documentation

**Files:**
- Modify: `CHANGELOG.md`, `CLAUDE.md` (repères : `lib/xlsx-edit.js`, `lib/pptx-edit.js`, `lib/xml-tree.js`, `lib/office-preview.js`, `lib/office-tools.js`), `README.md` (si la partie documents en parle)

- [ ] **Step 1 :** sur des **copies** des quatre fichiers de l'utilisateur (`scratchpad/officefiles` : `suivi_alternance.xlsx`, `resultats.xlsx`, `Supply and Demand.pptx`, `présentationdirection.pptx`), appliquer par `xlsxEdit`/`pptxEdit` une opération de chaque sorte qui a un sens pour le fichier :
  - Excel : écrire une valeur, une formule, une mise en forme, une largeur, renommer une feuille utilisée par un graphique ;
  - PowerPoint : remplacer du texte, insérer une puce, notes, dupliquer, déplacer et supprimer une diapo sans média.

  Faire de même pour les fichiers de test `Ventes.xlsx` et `Deck.pptx`, tels quels et modifiés. Ouvrir chaque résultat dans Excel/PowerPoint par COM (instance créée par le script, seulement si l'utilisateur n'a pas l'application ouverte) et l'exporter en PDF : aucune erreur ni réparation. Comparer les PDF avant et après. Montrer à l'utilisateur les PDF avant et après des passages modifiés.
- [ ] **Step 2 :** `npm test` et `npm run check`. Attendu : tout PASS.
- [ ] **Step 3 :** CHANGELOG [Non publié] : une ligne par fonctionnalité visible (aperçu fidèle Excel/PowerPoint, Claude modifie Excel/PowerPoint, historique et export PDF pour Excel/PowerPoint).
- [ ] **Step 4 : Commit** — `docs(office): Excel and PowerPoint in the changelog and project notes`
