# Étape 1 (Word) : éditeur, mode Claude, historique, export PDF — Plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** ouvrir un .docx dans Cortex avec un vrai éditeur Word, le faire modifier par Claude, garder toutes les versions des .docx et des PDF, et exporter en PDF.

**Architecture :**
- **Bundle** : l'éditeur docx-editor (React) est compilé une fois par esbuild en un bundle servi par `/vendor/`. Il expose `window.CortexDocx` ; le reste de `public/` reste sans compilation.
- **Serveur** : il réécrit les .docx avec un zip maison (`lib/ooxml.js`, parties non touchées recopiées octet pour octet) et applique les opérations de Claude (`lib/docx-edit.js`).
- **Historique** : `lib/history.js` garde des versions binaires.
- **Droits de Claude** : un registre (`lib/office.js`) limite ses modifications au fichier ouvert dans la conversation.
- **Export** : `lib/office-pdf.js` exporte en PDF avec Word (COM via PowerShell), sinon avec LibreOffice en mode sans affichage, sinon par l'impression de l'éditeur.

**Tech Stack :** Node ≥ 20 (zlib), Electron 45, esbuild, React 19, `@docx-editor.dev/react` + `@docx-editor.dev/core` (Apache 2.0), PowerShell + COM Word (Windows), LibreOffice `soffice --headless` s'il est installé.

**Spec :** `docs/superpowers/specs/2026-12-01-office-design.md` (sections 1, 2, 4 pour Word, 5, 6). Lire la spec avec ce plan.

## Global Constraints

- Branche `feature/office-editor` (partie de `develop`). Commits en Conventional Commits, avec la ligne `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Une ligne dans `CHANGELOG.md` section [Non publié] par fonctionnalité visible.
- Licences compatibles MIT uniquement. Interdits : `@docx-editor.dev/editor-api`, `@docx-editor.dev/pro`, `@docx-editor.dev/docx-to-pdf` (licence EigenPal Pro), toute dépendance AGPL.
- Ne jamais télécharger un fichier « en ligne uniquement » sans clic de l'utilisateur. `vault.cloud.isCloudOnly(file)` / `note.textStatus === 'cloud'` font foi.
- Ce qui est écrit dans le vault est identique d'un PC à l'autre : pas de chemin de PC dans `_brain/history`. Les caches propres au PC vont dans `CORTEX_DATA_DIR` (`~/.cortex/data`).
- Versions binaires : 30 par fichier (`KEEP_BINARY = 30`), au plus une nouvelle version de frappe toutes les 10 min (`THROTTLE_MS`), limite `MAX_DOC_BYTES` (40 Mo, `lib/docs.js`).
- Textes de l'interface en français, ceux de la spec mot pour mot :
  - « Le document est ouvert dans Word : ferme-le pour enregistrer depuis Cortex »
  - « Claude modifie le document… »
  - « Garder ma version / Prendre celle du disque »
  - « Enregistré / Enregistrement… / Erreur »
- `npm test` passe sous Windows et Linux, sans vrai service. COM Word, `printToPDF` et l'éditeur dans Electron ne se testent pas automatiquement : le dire dans la PR.
- Une sortie de compilation (le bundle) n'est jamais modifiée à la main et n'est pas versionnée.

## Review Focus

1. **.docx « en ligne uniquement » (OneDrive)** ouvert dans Cortex : rien n'est téléchargé, ni par l'éditeur, ni par le suivi d'historique, ni par la création de la copie « état actuel ». Seul « Lire ce fichier » le fait. Test dans la tâche 3.
2. **Word a le fichier ouvert** pendant un enregistrement Cortex ou une modification de Claude : `EBUSY`/`EPERM` donne une erreur claire (`code: 'locked'`), aucune version fantôme, le fichier reste intact. Test dans la tâche 3, avec une écriture simulée qui lève `EBUSY`.
3. **Opération Claude dont la cible n'existe pas** (repère périmé, texte introuvable), au milieu d'une liste valide : rien n'est écrit, aucune version, le message nomme l'opération fautive. Test dans la tâche 4.
4. **Texte avec caractères XML spéciaux** (`<`, `&`, guillemets, emoji) écrit par Claude : le .docx reste valide et le texte se relit à l'identique par `extractDoc`. Test dans la tâche 4.
5. **Claude vise un autre .docx que celui ouvert** (même conversation, autre id) : refusé par le serveur, par les deux moteurs. Test dans la tâche 6.

---

### Task 1 : Bundle de l'éditeur et validation sur le vrai CV

**Files:**
- Create: `scripts/build-editor.js`, `editor/cortex-docx.jsx`
- Modify: `package.json` (devDependencies, scripts `postinstall` et `build:editor`, `build.files`), `.gitignore`, `server.js:33-41` (table `VENDOR`), `scripts/check.js`

**Interfaces:**
- Produces : le fichier `public/vendor-built/docx-editor.js` (IIFE) et `public/vendor-built/docx-editor.css`, servis à `/vendor/docx-editor.js` et `/vendor/docx-editor.css`, avec :
  ```js
  window.CortexDocx.mount(el: HTMLElement, bytes: ArrayBuffer, opts: { readOnly?: boolean, onChange?: () => void }) => {
    save(): Promise<ArrayBuffer>, load(bytes: ArrayBuffer): void, setReadOnly(b: boolean): void, destroy(): void
  }
  ```

- [ ] **Step 1 :** Ajouter en devDependencies `esbuild`, `react`, `react-dom`, `@docx-editor.dev/react`, `@docx-editor.dev/core` (versions exactes du moment, 2.x pour docx-editor). Vérifier dans le `LICENSE` de chaque paquet installé : Apache-2.0 ou MIT.
- [ ] **Step 2 :** Écrire `editor/cortex-docx.jsx`. Il monte `<DocxEditor document={new Uint8Array(bytes)} />` avec `createRoot`, relie `save()` au `ref.save()` de l'éditeur, importe `@docx-editor.dev/core/styles/editor.css` et expose `window.CortexDocx`.
- [ ] **Step 3 :** Écrire `scripts/build-editor.js` (esbuild, `bundle: true`, `format: 'iife'`, `minify: true`, sortie `public/vendor-built/`). Ajouter `"build:editor": "node scripts/build-editor.js"` et `"postinstall": "node scripts/build-editor.js"`. Le script ne fait rien et sort avec 0 si esbuild est absent (installation sans devDependencies). Ajouter `public/vendor-built/` dans `.gitignore`, et dans `build.files` (déjà couvert par `public/**`, à vérifier). Le workflow de release fait `npm ci`, qui lance `postinstall` : rien à changer dans `.github/workflows/release.yml`.
- [ ] **Step 4 :** Dans `server.js`, servir `docx-editor.js` / `docx-editor.css` depuis `public/vendor-built/`. Dans `scripts/check.js`, échouer si `/vendor/docx-editor.js` ne répond pas 200.
- [ ] **Step 5 :** Vérifier : `npm run build:editor`, puis `npm run check`. Attendu : « syntaxe OK », serveur OK, bundle servi.
- [ ] **Step 6 (point d'arrêt utilisateur) :** Page jetable `public/docx-try.html`, non commitée, qui monte l'éditeur sur un fichier choisi. Demander à l'utilisateur le chemin de son CV. Vérifier avec lui :
  - l'affichage (colonnes, barre latérale, polices, photo) ;
  - une retouche de texte et de mise en forme ;
  - le `save()`, puis l'ouverture du fichier enregistré dans Word, sans message de réparation.

  **Si le CV casse, s'arrêter** et revenir vers l'utilisateur (repli B de la spec). Supprimer la page jetable.
- [ ] **Step 7 : Commit** — `build(editor): bundle docx-editor for the Word editor`

### Task 2 : Zip Office partagé (lecture et réécriture)

**Files:**
- Create: `lib/ooxml.js`
- Modify: `lib/docs.js` (son `readZip` part dans `lib/ooxml.js` ; `docs.js` le réimporte, comportement identique)
- Test: `test/test_ooxml.js`

**Interfaces:**
- Produces :
  - `readZip(buf: Buffer) => { names: string[], read(name): string|null, readRaw(name): Buffer|null }` (même contrat qu'avant + `readRaw` pour les binaires) ;
  - `patchZip(buf: Buffer, changes: Map<string, string|Buffer|null>) => Buffer` : `null` supprime une partie, une nouvelle clé l'ajoute ;
  - `escXml(s: string) => string`.

- [ ] **Step 1 : Écrire le test qui échoue**, `test/test_ooxml.js` :
  ```js
  const [repo] = require('./env').args;
  const { readZip, patchZip, escXml } = require(repo + '/lib/ooxml');
  const src = fs.readFileSync(path.join(__dirname, 'fixtures/docs/Contrat.docx'));
  // no change = every entry byte-identical
  const same = readZip(patchZip(src, new Map()));
  for (const n of readZip(src).names) assert.ok(same.readRaw(n).equals(readZip(src).readRaw(n)), n);
  // one part changed, the others untouched, text re-read by extractDoc
  const xml = readZip(src).read('word/document.xml').replace('Lyon', 'Lyon &amp; Villeurbanne');
  const out = patchZip(src, new Map([['word/document.xml', xml]]));
  assert.strictEqual(readZip(out).read('word/document.xml'), xml);
  assert.ok(readZip(out).readRaw('[Content_Types].xml').equals(readZip(src).readRaw('[Content_Types].xml')));
  // written to disk, extractDoc reads it
  assert.match(extractDoc(tmpFile(out, 'x.docx')).text, /Lyon & Villeurbanne/);
  assert.strictEqual(escXml('a<b>&"c\'😀'), 'a&lt;b&gt;&amp;&quot;c&apos;😀');
  console.log('ooxml tests OK');
  ```
- [ ] **Step 2 :** `npm test -- ooxml`. Attendu : ÉCHEC (module introuvable).
- [ ] **Step 3 :** Implémenter `lib/ooxml.js`. Les entrées non modifiées sont recopiées avec leur en-tête local et leurs données compressées telles quelles. Une entrée modifiée est réécrite en deflate (`zlib.deflateRawSync`). Le CRC-32 est une table maison, puisque `zlib.crc32` n'existe pas sous Node 20. L'ordre des entrées est conservé, puis le répertoire central et l'EOCD sont reconstruits. Déplacer `readZip` depuis `lib/docs.js`.
- [ ] **Step 4 :** `npm test -- ooxml docs`. Attendu : PASS pour les deux suites (`test_docs_vault` ne doit pas régresser).
- [ ] **Step 5 : Commit** — `feat(office): zip writer that keeps untouched parts byte for byte`

### Task 3 : Historique binaire et écriture des fichiers Office par le vault

**Files:**
- Modify: `lib/history.js`, `lib/vault.js` (`write` refuse toujours les .docx ; nouvelles méthodes), `server.js:115-140` (watcher)
- Test: `test/test_history_binary.js`

**Interfaces:**
- Produces, dans `History` :
  - `snapshotFile(id, file, { reason = 'edit', typing = false }) => boolean`. Copie l'état actuel du fichier dans `_brain/history/<key>/<mtime>.<ext>`. Pas de doublon si les octets sont identiques à la dernière version. Avec `typing: true`, la dernière version est remplacée sur place si c'est une version `edit` de moins de `THROTTLE_MS`. Garde `KEEP_BINARY = 30` versions.
  - `list(id)` renvoie aussi `ext` (`'md'`, `'docx'`, `'pdf'`…) et `hash` (sha1 des octets pour les binaires).
  - `getFilePath(id, ts) => string|null`.
- Produces, dans `Vault` :
  - `trackFile(id) => void` : pour un .docx ou un .pdf, marque le fichier suivi (ensemble persistant dans `_brain/history/tracked.json`, ids seulement) et prend la copie « état actuel ». **Rien** si `textStatus === 'cloud'` ou si le fichier dépasse `MAX_DOC_BYTES`.
  - `isTracked(id) => boolean`.
  - `writeOffice(id, buf: Buffer, { reason, typing }) => note`. Il refuse :
    - un type autre que .docx (les autres formats viendront à l'étape 2) ;
    - `textStatus` `cloud` ou `pending` ;
    - une taille > `MAX_DOC_BYTES`.

    Il garde l'état actuel s'il n'est pas déjà dans l'historique, écrit dans un fichier temporaire puis le renomme par-dessus, prend la copie du nouvel état avec `reason`, et recharge la note. En cas d'`EBUSY`/`EPERM`, il lève une `Error` avec `code = 'locked'`, sans laisser de version ni de fichier temporaire.
  - `replaceFile(id, buf, { reason, allowCloud = false })` : même chose pour un PDF (utilisé par la tâche 8). Avec `allowCloud: true` (clic de l'utilisateur), l'ancien fichier en ligne est lu avant d'être remplacé.
- Le watcher de `server.js` appelle `vault.history.snapshotFile(id, f, { reason: 'external' })` pour un .docx ou .pdf suivi qui change sur le disque.

- [ ] **Step 1 : Écrire les tests qui échouent** (`test/test_history_binary.js`, à partir de `fixtures/docs/Contrat.docx` copié dans un vault temporaire) :
  - **Suivi** : `trackFile` crée 1 version (raison `edit`) ; un deuxième `trackFile` sans changement en crée 0.
  - **Écriture** : `writeOffice(id, b2, { reason: 'ai' })` donne 2 versions. La dernière a `reason === 'ai'` et des octets égaux à `b2`. La précédente est le fichier d'origine.
  - **Frappe** : deux `writeOffice(..., { typing: true })` de suite donnent une seule version de plus (remplacée sur place). Un `writeOffice(..., { reason: 'ai' })` ajoute toujours une version.
  - **Plafond** : 35 écritures `reason: 'ai'` aux contenus différents laissent `list().length === 30`.
  - **Cloud** : `v.cloud = { isCloudOnly: async () => true }` et note `textStatus = 'cloud'` → `trackFile` ne lit pas le fichier (espion sur `fs.readFileSync` pour ce chemin : 0 appel) et `writeOffice` lève une erreur.
  - **Verrou** : `fs.renameSync` remplacé le temps du test par une fonction qui lève `Object.assign(new Error('busy'), { code: 'EBUSY' })` → `writeOffice` lève une erreur avec `code === 'locked'`, le fichier est inchangé, aucune nouvelle version, aucun fichier `*.tmp` dans le dossier.
  - **Hors de Cortex** : réécrire le fichier sur le disque puis appeler `snapshotFile(id, f, { reason: 'external' })` crée une version `external`, et l'état précédent est déjà dans la liste.
  - **Notes .md** : `test_history.js` passe toujours, inchangé.
- [ ] **Step 2 :** `npm test -- history`. Attendu : ÉCHEC pour `history_binary`.
- [ ] **Step 3 :** Implémenter dans `lib/history.js` et `lib/vault.js` selon les interfaces ci-dessus. `FILE_RE` accepte les extensions binaires, et `get(id, ts)` (texte) ne lit que les `.md`. Brancher le watcher dans `server.js`.
- [ ] **Step 4 :** `npm test -- history`. Attendu : PASS pour `history` et `history_binary`.
- [ ] **Step 5 : Commit** — `feat(history): versions of Word and PDF files`

### Task 4 : Moteur de modification Word

**Files:**
- Create: `lib/docx-edit.js`
- Test: `test/test_docx_edit.js`

**Interfaces:**
- Consumes : `readZip`, `patchZip`, `escXml` (tâche 2).
- Produces :
  - `docxOutline(buf: Buffer) => { paragraphs: Para[], headers: Para[], footers: Para[] }`, avec `Para = { ref: string, part: string, style: string|null, text: string, runs: { text, bold?, italic?, underline?, color?, size?, font? }[], inTable?: true, inTextBox?: true }`. `ref` vaut `"<part>#<index>"`, par exemple `"word/document.xml#12"` : l'index de `<w:p>` dans la partie, stable tant que le fichier ne change pas.
  - `docxEdit(buf: Buffer, ops: Op[]) => Buffer`, avec `Op` parmi :
    - `{ op: 'replace_text', ref, find, replace }` ;
    - `{ op: 'set_paragraph_text', ref, text }` ;
    - `{ op: 'insert_paragraph', ref, position: 'before'|'after', text, like?: ref }` ;
    - `{ op: 'delete_paragraph', ref }` ;
    - `{ op: 'format', ref, find?, bold?, italic?, underline?, color?: 'RRGGBB', size?: number /* pt */, font?, align?: 'left'|'center'|'right'|'justify', style? }`.

    Les opérations sont résolues **contre l'état d'origine** (les refs ne bougent pas pendant l'appel), puis appliquées de la dernière à la première par partie. Une cible introuvable lève `Error("opération N (<op>) : <raison>")` et rien n'est produit.

- [ ] **Step 1 : Écrire les tests qui échouent** (`test/test_docx_edit.js` sur `Contrat.docx`) :
  - `docxOutline` trouve le paragraphe « Le prestataire s’engage… » avec un `ref`, ainsi que la cellule `ACME <SAS>` avec `inTable: true`.
  - `replace_text` de `15 janvier 2027` par `20 février 2027` : `extractDoc` relit le nouveau texte, et les `w:rPr` du passage sont conservés (même `<w:rPr>` avant et après dans le XML).
  - `insert_paragraph` après « Forfait audit », `like` = ce paragraphe, texte `Option <SSL> & "TLS" 🔒` : `extractDoc` contient `- Option <SSL> & "TLS" 🔒` (puce copiée), et la nouvelle partie se reparse (`readZip(out).read('word/document.xml')` contient `&lt;SSL&gt; &amp;`).
  - `delete_paragraph` du titre « Tarifs » : le texte n'apparaît plus.
  - `format` avec `{ bold: true, color: '808080' }` sur `find: '4 500 €'` : le run qui contient `4 500 €` a `<w:b/>` et `<w:color w:val="808080"/>`, et le reste du paragraphe est inchangé.
  - Liste `[op valide, { op: 'replace_text', ref, find: 'introuvable' }]` : lève une erreur dont le message contient `opération 2`, et `docxEdit` ne renvoie rien (l'appel lève).
  - Toutes les parties autres que `word/document.xml` sont identiques octet pour octet après une modification du corps.
- [ ] **Step 2 :** `npm test -- docx_edit`. Attendu : ÉCHEC.
- [ ] **Step 3 :** Implémenter `lib/docx-edit.js`. Le passage visé par `find` peut couvrir plusieurs `<w:r>` : on découpe les runs aux bornes du passage. Le texte remplacé prend le `w:rPr` du premier run touché. `xml:space="preserve"` quand le texte commence ou finit par une espace. `insert_paragraph` clone le `<w:pPr>` et le premier `<w:rPr>` du paragraphe `like` (par défaut, celui de `ref`).
- [ ] **Step 4 :** `npm test -- docx_edit`. Attendu : PASS.
- [ ] **Step 5 :** Contrôle manuel sous Windows, à décrire dans la PR : ouvrir dans Word un fichier modifié par chaque opération, sans message de réparation.
- [ ] **Step 6 : Commit** — `feat(office): Word edit engine for the assistant`

### Task 5 : Routes du serveur et droits de modification

**Files:**
- Create: `lib/office.js`
- Modify: `server.js` (routes ; `/api/ai/chat` inscrit le droit ; `/api/history*` pour les binaires)
- Test: `test/test_office_api.js`

**Interfaces:**
- Consumes : `vault.writeOffice`, `vault.trackFile`, `history.getFilePath` (tâche 3), `docxOutline`, `docxEdit` (tâche 4).
- Produces :
  - `lib/office.js` :
    - `grant(chatId, id)` ;
    - `allowed(chatId, id) => boolean` ;
    - `outline(vault, id)` ;
    - `edit(vault, chatId, id, ops) => { ok, id, changed: number }`. Il vérifie `allowed`, puis `.docx`, la présence sur le PC et la taille, et passe par `vault.writeOffice(id, out, { reason: 'ai' })`.
  - Routes (en-tête `X-Cortex` comme les autres POST/PUT) :
    - `GET /api/office?id=` : octets du .docx (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`), et appel de `vault.trackFile(id)` ; 409 `{ error, cloud: true }` si en ligne seulement ;
    - `PUT /api/office` `{ id, data: base64, typing: true }` : renvoie `{ ok, mtime }`, ou 423 `{ error: 'Le document est ouvert dans Word : ferme-le pour enregistrer depuis Cortex', code: 'locked' }` ;
    - `GET /api/office/outline?id=&chatId=` ;
    - `POST /api/office/edit` `{ chatId, id, ops }` : 403 si non autorisé.
  - Historique :
    - `/api/history` renvoie `ext` ;
    - nouvelle route `GET /api/history/file?id=&ts=` (octets) ;
    - `/api/history/restore` gère les binaires : `writeOffice` ou `replaceFile` avec `reason: 'restore'`, après garde de l'état actuel.
  - `/api/ai/chat` : si `context.note` est un `.docx` du cerveau, `office.grant(chatId, context.note)`.
  - `GET /api/note` d'un PDF (présent sur le PC) appelle `vault.trackFile(id)` : un PDF ouvert dans Cortex est suivi, donc un PDF regénéré hors de Cortex avec le même nom garde ses versions (spec, section 5). Test dans `test_office_api.js` : ouvrir un PDF, le réécrire sur disque, attendre l'événement du watcher, 2 versions.

- [ ] **Step 1 : Écrire les tests qui échouent.** `test/test_office_api.js` démarre le serveur en process avec `require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} })`, sur un vault temporaire qui contient `Contrat.docx`, et appelle les routes avec `fetch` :
  - `GET /api/office` renvoie les octets du fichier, et `GET /api/history` en a 1 version.
  - `PUT /api/office` avec des octets modifiés : le fichier sur disque change.
  - `POST /api/office/edit` sans droit : 403.
  - Après `office.grant('c1', 'Contrat.docx')`, appliqué via un `POST /api/ai/chat` impossible sans moteur, donc directement par le module chargé dans le même process : 200, et `extractDoc` voit le changement.
  - `POST /api/office/edit` avec `chatId: 'c1'` et `id: 'Autre.docx'` : 403.
  - `GET /api/history/file` sur la première version : égale aux octets d'origine.
  - Restauration : le fichier revient à l'origine, et la liste gagne une version `restore`.
- [ ] **Step 2 :** `npm test -- office_api`. Attendu : ÉCHEC.
- [ ] **Step 3 :** Implémenter `lib/office.js` et les routes.
- [ ] **Step 4 :** `npm test -- office_api history`. Attendu : PASS.
- [ ] **Step 5 : Commit** — `feat(office): server routes for the Word editor and its history`

### Task 6 : Outils Claude dans les deux moteurs

**Files:**
- Modify: `lib/ai.js` (outils, `runTool(vault, name, input, { chatId })`, `describe`, `SYSTEM`), `lib/ai-claude.js` (`READ_TOOLS`, `describe`, `SYSTEM`, `mcpConfig(vaultDir, chatId)` avec `CORTEX_CHAT_ID` dans `env`, fichier de config par conversation), `mcp.js` (outils `docx_outline` / `docx_edit` qui appellent `GET /api/office/outline` et `POST /api/office/edit` avec `process.env.CORTEX_CHAT_ID`)
- Test: `test/test_ai_docx.js`

**Interfaces:**
- Consumes : `office.outline`, `office.edit`, `office.allowed` (tâche 5).
- Produces :
  - outils `docx_outline { id }` et `docx_edit { id, operations: Op[] }`, avec le schéma `Op` de la tâche 4, dans les deux moteurs ;
  - libellés d'activité « Lit la structure de <nom> » et « Modifie <nom> (N changements) ».

- [ ] **Step 1 : Écrire les tests qui échouent** (`test/test_ai_docx.js`, faux serveur API sur le modèle de `test_ai_tool_loop.js`). Vrai `Vault` avec `Contrat.docx`, et `office.grant('d1', 'Contrat.docx')`.
  - **Modification autorisée** : le faux modèle appelle `docx_edit` (une opération `replace_text` `Lyon` → `Lille`). Le `tool_result` n'est pas en erreur, le fichier contient `Lille`, et l'historique a une version `ai`.
  - **Autre document** : une deuxième conversation `d2` appelle `docx_edit` sur `Contrat.docx` sans droit. Le `tool_result` a `is_error: true`, et le fichier est inchangé.
  - **Consigne** : `requests[0].system` mentionne `docx_edit`, et `requests[0].tools` contient `docx_outline` et `docx_edit`.
  - **Moteur compte Claude** : `mcpConfig(root, 'd1')` écrit un JSON dont `mcpServers.cortex.env.CORTEX_CHAT_ID === 'd1'`.
  - **`mcp.js`** : lancé en sous-process avec `CORTEX_API_URL` (pointé vers un faux serveur HTTP local) et `CORTEX_CHAT_ID=d1`. Un `tools/call` `docx_edit` envoie `chatId: 'd1'` au faux serveur.
- [ ] **Step 2 :** `npm test -- ai_docx`. Attendu : ÉCHEC.
- [ ] **Step 3 :** Implémenter. Dans les deux `SYSTEM`, remplacer « Tu ne peux pas modifier les notes : propose le texte et l'utilisateur le collera. » par : « Tu ne peux pas modifier les notes : propose le texte et l'utilisateur le collera. Seule exception : le document Word (.docx) ouvert dans Cortex, que tu modifies quand l'utilisateur le demande, avec docx_outline puis docx_edit. Ne modifie jamais un autre fichier. Après une modification, résume en une ligne ce que tu as changé. » Dans `ai-claude.js`, ajouter `docx_outline` et `docx_edit` à `READ_TOOLS` (liste des outils permis), et passer le `chatId` à `mcpConfig`.
- [ ] **Step 4 :** `npm test -- ai_`. Attendu : PASS pour toutes les suites `ai_*`.
- [ ] **Step 5 : Commit** — `feat(ai): the assistant edits the open Word document`

### Task 7 : Interface Word (éditeur, enregistrement, Claude, historique)

**Files:**
- Modify: `public/index.html` (`#docPane` : boutons Historique, Exporter en PDF ; zone `#docEditor` ; bandeau `#docBanner` ; état `#docSave` ; chargement de `/vendor/docx-editor.js` et `.css`), `public/app.js` (`showDoc`, `openHistory`/`renderHistList`/`selectVersion`/restauration pour les binaires, `aiAsk`, `connectEvents`), `public/style.css`

**Interfaces:**
- Consumes : `window.CortexDocx` (tâche 1) et les routes de la tâche 5.
- Produces : `docState = { id, handle, dirty, saving, claudeBusy }` dans `app.js`, et `flushDocSave(): Promise<void>` (utilisé par la tâche 8).

- [ ] **Step 1 :** `showDoc`, pour `docType === 'docx'` et `textStatus !== 'cloud'` :
  - `GET /api/office` puis `CortexDocx.mount(#docEditor, bytes, { onChange })` ;
  - la vue texte reste pour le cloud (bouton « Lire ce fichier » inchangé) et pour les autres formats ;
  - quitter le document fait `flushDocSave()` puis `destroy()`.
- [ ] **Step 2 :** Enregistrement automatique 1 s après `onChange` : `save()` puis `PUT /api/office` avec `typing: true`. `#docSave` affiche « Enregistrement… », puis « Enregistré » ou « Erreur ». Sur 423, toast avec le message du serveur, `dirty` reste vrai, et on réessaie au prochain `onChange` ou toutes les 10 s.
- [ ] **Step 3 :** Changement venu du disque (`connectEvents`, id ouvert) :
  - sans `dirty`, `handle.load()` des nouveaux octets ;
  - avec `dirty`, une boîte « Garder ma version / Prendre celle du disque ». « Garder » refait un `PUT` (la version du disque est déjà dans l'historique par le watcher). « Prendre » fait un `load()`, et la version écartée est envoyée avant par `PUT` avec `typing: false` pour qu'elle reste dans l'historique.
- [ ] **Step 4 :** Mode Claude dans `aiAsk` : si le document ouvert est un .docx, `await flushDocSave()` avant l'envoi, `setReadOnly(true)` et le bandeau « Claude modifie le document… », puis à l'événement `done` ou `error`, `setReadOnly(false)` et rechargement. `#docAsk` garde son rôle actuel, et le placeholder devient « Ex : raccourcis mon expérience chez X, mets les dates en gris… ».
- [ ] **Step 5 :** Historique pour un .docx :
  - `openHistory` ne sort plus pour `kind === 'doc'` (docx) ni pour `kind === 'pdf'` ;
  - la liste affiche date, raison (`HIST_WHY` complété avec « modifié dans Cortex », « modifié par Claude », « modifié hors de Cortex », « avant restauration », « avant export PDF »), taille, et « version actuelle » quand `hash` égale celui du fichier ;
  - l'aperçu est une instance `CortexDocx.mount(..., { readOnly: true })` pour un docx, et `/api/history/file` dans l'iframe pdf.js pour un PDF ;
  - « Restaurer » appelle la route existante.
- [ ] **Step 6 :** Vérifier dans le navigateur (`preview_start` sur `npm run serve`, vault de test avec `Contrat.docx`) :
  - l'éditeur s'affiche ;
  - une frappe donne « Enregistré » ;
  - l'historique liste 2 versions ;
  - restaurer remet le texte.

  Faire une capture d'écran. Le mode Claude se vérifie à la main avec un vrai compte, à décrire dans la PR.
- [ ] **Step 7 : Commit** — `feat(office): Word editor in Cortex with autosave and history`

### Task 8 : Exporter en PDF

**Files:**
- Create: `lib/office-pdf.js`, `public/print-docx.html`
- Modify: `server.js` (`POST /api/office/export-pdf`), `electron/main.js` + `electron/preload.js` (`cortex:print-docx`), `public/app.js` (bouton), `public/index.html`
- Test: `test/test_office_pdf.js`

**Interfaces:**
- Consumes : `vault.replaceFile` (tâche 3), `flushDocSave` (tâche 7).
- Produces :
  - `hasWord() => Promise<boolean>` ;
  - `wordToPdf(srcDocx, destPdf, { timeoutMs = 90000 }) => Promise<void>` : PowerShell `-NoProfile -NonInteractive`, `New-Object -ComObject Word.Application`, `Visible = $false`, `Documents.Open(src, ReadOnly=$true)`, `ExportAsFixedFormat(dest, 17)`, `Close`, `Quit` dans un `finally`. Une conversion à la fois (file d'attente). Les chemins passent en variables d'environnement, jamais interpolés dans le script.
  - `findSoffice() => string|null` : `soffice.exe` dans `%ProgramFiles%\LibreOffice\program\`, `%ProgramFiles(x86)%\LibreOffice\program\`, puis dans le `PATH` (`soffice` hors Windows). Résultat mis en cache.
  - `libreToPdf(src, destPdf, { timeoutMs = 120000 }) => Promise<void>` : `execFile(soffice, ['--headless', '--norestore', '-env:UserInstallation=' + fileUrl(<dossier temporaire neuf>), '--convert-to', 'pdf', '--outdir', <dossier temporaire>, src])`, sans shell. Le PDF produit (`<nom>.pdf` dans `--outdir`) est déplacé vers `destPdf`, et le profil temporaire est supprimé. Même file d'attente que `wordToPdf`.
  - `POST /api/office/export-pdf { id }` → `{ ok, pdfId, method: 'word' | 'libreoffice' }`. Ordre : Word si `hasWord()`, sinon LibreOffice si `findSoffice()`. Si aucun des deux : 501 `{ error, fallback: 'print' }`. Le PDF est converti dans un dossier temporaire, puis posé par `vault.replaceFile(pdfId, buf, { reason: 'export', allowCloud: true })` : l'ancien PDF est gardé avant, même s'il est en ligne seulement, car c'est le clic de l'utilisateur.
  - Repli :
    - Electron : `cortexApp.printDocx(id) => Promise<{ ok, pdfId }>`. Une fenêtre cachée charge `/print-docx.html?id=`, qui monte l'éditeur en lecture seule. `webContents.printToPDF({ printBackground: true, pageSize: 'A4' })` produit les octets, envoyés en `PUT /api/office/pdf { id, data }`, qui passe par `replaceFile` comme ci-dessus.
    - Mode `serve` : `window.open('/print-docx.html?id=…&print=1')`, qui appelle `window.print()`.

- [ ] **Step 1 : Écrire le test qui échoue** (`test/test_office_pdf.js`) :
  - le script PowerShell généré contient `ExportAsFixedFormat` et ne contient pas les chemins en clair (ils passent par `env`) ;
  - `replaceFile` sur un PDF existant garde l'ancien (2 versions, la plus récente `reason: 'export'`) ;
  - sur un PDF « en ligne uniquement » avec `allowCloud: true`, l'ancien est lu et gardé ; sans `allowCloud`, erreur ;
  - `libreToPdf` avec `findSoffice` pointé vers un **faux `soffice`** : un script Node rendu exécutable dans le dossier de test (et un `.cmd` sous Windows), qui écrit un PDF minimal dans `--outdir`. Il reçoit les arguments en tableau, sans shell (un nom de fichier `CV & "moi".docx` arrive intact au faux soffice). Le PDF arrive à `destPdf`, et le profil temporaire est supprimé ;
  - choix du moyen : Word absent + faux soffice présent donne `method: 'libreoffice'` ; ni l'un ni l'autre donne 501 avec `fallback: 'print'`.

  Hors Windows, `hasWord()` vaut `false` sans lancer PowerShell. Sous Windows sans Word, il vaut aussi `false` : le test n'appelle `wordToPdf` réellement que si `CORTEX_TEST_WORD=1`, et le vrai LibreOffice que si `CORTEX_TEST_SOFFICE=1`.
- [ ] **Step 2 :** `npm test -- office_pdf`. Attendu : ÉCHEC.
- [ ] **Step 3 :** Implémenter `lib/office-pdf.js`, la route, l'IPC, la page d'impression et le bouton. L'interface dit « PDF créé avec Word », « PDF créé avec LibreOffice » ou « PDF créé depuis l'aperçu de Cortex ».
- [ ] **Step 4 :** `npm test -- office_pdf`. Attendu : PASS. Puis à la main sous Windows avec Word : exporter `Contrat.docx`, réexporter, et l'historique du PDF a 2 versions. Le décrire dans la PR.
- [ ] **Step 5 : Commit** — `feat(office): export Word documents to PDF and keep the previous PDF`

### Task 9 : Documentation et vérification finale

**Files:**
- Modify: `CHANGELOG.md` ([Non publié]), `CLAUDE.md` (Repères : `lib/ooxml.js`, `lib/docx-edit.js`, `lib/office.js`, `lib/office-pdf.js`, `editor/` et `npm run build:editor` ; Vérifier : COM Word non testable hors Windows), `README.md` (une phrase si la liste des fonctions s'y trouve)

- [ ] **Step 1 :** Écrire les entrées du CHANGELOG (éditeur Word, Claude modifie le Word ouvert, historique des Word et PDF, export PDF) et les repères de `CLAUDE.md`.
- [ ] **Step 2 :** `npm test` et `npm run check`. Attendu : toutes les suites OK, « syntaxe OK », serveur OK.
- [ ] **Step 3 : Commit** — `docs: Word editor, assistant edits and file history`
