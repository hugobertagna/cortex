// The routes of server.js, now in lib/routes/ by domain: what only the user does is still refused to the assistant.
// Its tools call the same routes with the header X-Cortex-Chat (mcp.js); each route below answers it 403, before
// reading anything, with its own sentence, and nothing is written. Over HTTP, on a started server. The list is also
// read from the code: a route that loses its guard, or a new guarded route left out of this list, fails here.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'routes-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_OCR_BASE = 'http://127.0.0.1:9'; // the user's own install below (no X-Cortex-Chat) never reaches GitHub
const root = path.join(base, 'vault');
fs.mkdirSync(root, { recursive: true });
fs.writeFileSync(path.join(root, 'Idées.md'), '# Idées\n');

// [method, path, body, the assistant's refusal]
const REFUSED = [
  ['GET', '/api/ai/chats', null, "L'assistant ne relit pas les conversations."],
  ['GET', '/api/ai/chat?id=c1', null, "L'assistant ne relit pas les conversations."],
  ['GET', '/api/ai/shot?chat=c1&id=x', null, "L'assistant ne relit pas les captures."],
  ['DELETE', '/api/ai/chat?id=c1', null, "Seul l'utilisateur supprime une conversation."],
  ['DELETE', '/api/note?id=' + encodeURIComponent('Idées'), null, "L'assistant ne supprime pas de note."],
  ['POST', '/api/phone-note/edit', { id: 'Idées' }, "L'assistant ne modifie pas une note par ici."],
  ['POST', '/api/phone-note/new', { id: 'Idées' }, "L'assistant propose une note sur une carte."],
  ['POST', '/api/phone-note/undo', { id: 'Idées' }, "Seul l'utilisateur annule ce qu'il a écrit."],
  ['POST', '/api/trash/delete', { all: true }, "Seul l'utilisateur supprime définitivement."],
  ['POST', '/api/trash/restore', { key: 'x' }, "Seul l'utilisateur remet un fichier de la corbeille."],
  ['GET', '/api/mail/rules', null, "Seul l'utilisateur regarde le rangement de ses mails."],
  ['GET', '/api/mail/rules/for?id=x', null, "Seul l'utilisateur range les mails d'un expéditeur."],
  ['POST', '/api/mail/rules', { box: 'x', domains: ['x.fr'], folder: 'X' }, "L'assistant ne crée pas de règle pour les mails : c'est l'utilisateur qui la demande."],
  ['POST', '/api/mail/rules/ignore', { box: 'x', domains: ['x.fr'] }, "Seul l'utilisateur répond à cette carte."],
  ['POST', '/api/mail/rules/change', { id: 'x', op: 'stop' }, "L'assistant ne change pas les règles des mails."],
  ['POST', '/api/calendar/event', { op: 'create', title: 'x' }, "L'assistant propose une carte (prepare_action) : c'est l'utilisateur qui valide."],
  ['POST', '/api/mail-actions/accept', { id: 'x' }, "Ces cartes se valident d'un clic, pas par l'assistant."],
  ['POST', '/api/calendar/favorite', { account: 'x' }, "Seul l'utilisateur choisit l'agenda où Cortex ajoute les rendez-vous."],
  ['POST', '/api/mail-actions/dismiss', { id: 'x' }, "Ces cartes se valident d'un clic, pas par l'assistant."],
  ['POST', '/api/mail-actions/undo', { id: 'x' }, "Ces cartes se valident d'un clic, pas par l'assistant."],
  ['POST', '/api/actions/note', { id: 'x' }, "L'assistant propose la note sur une carte : c'est l'utilisateur qui l'enregistre."],
  ['POST', '/api/actions/task', { id: 'x' }, "L'assistant propose la tâche sur une carte : c'est l'utilisateur qui l'ajoute."],
  ['POST', '/api/actions/send', { id: 'x' }, "L'assistant prépare un mail sur une carte : c'est l'utilisateur qui l'envoie."],
  ['POST', '/api/actions/draft', { id: 'x' }, "L'assistant prépare un mail sur une carte : c'est l'utilisateur qui le garde en brouillon."],
  ['POST', '/api/actions/cancel-send', { id: 'x' }, "Seul l'utilisateur arrête un envoi."],
  ['POST', '/api/actions/shown', { id: 'x' }, "Seule la page dit qu'un mail a été vu ou entendu."],
  ['POST', '/api/actions/tidy', { id: 'x' }, "L'assistant propose un rangement sur une carte : c'est l'utilisateur qui valide."],
  ['POST', '/api/actions/event', { id: 'x' }, "L'assistant propose l'événement sur une carte : c'est l'utilisateur qui valide."],
  ['POST', '/api/actions/web', { id: 'x' }, "L'assistant propose une action sur le web : c'est l'utilisateur qui l'accepte."],
  ['POST', '/api/actions/dismiss', { id: 'x' }, "Seul l'utilisateur ignore une carte."],
  ['POST', '/api/actions/undo', { id: 'x' }, "Seul l'utilisateur annule ce que Cortex vient de faire."],
  ['POST', '/api/actions/edit', { id: 'x' }, "Seul l'utilisateur retouche ce que Cortex vient de faire."],
  ['POST', '/api/ai/chat', { chatId: 'c1', text: 'ajoute dentiste demain à 10h', said: true }, "L'assistant ne pose pas de question à la place de l'utilisateur."],
  ['POST', '/api/accounts/google', { client: '' }, "Seul l'utilisateur branche un compte."],
  ['POST', '/api/accounts/renew', { id: 'x', value: 'y' }, "Seul l'utilisateur change le mot de passe ou le lien d'un compte."],
  ['POST', '/api/mail/attachment/save', { id: 'x', n: 0 }, "L'assistant ne range pas de fichier dans les notes : il le propose à l'utilisateur."],
  ['POST', '/api/school', { holidays: 'alsace' }, "Seul l'utilisateur choisit ses jours fériés."],
  ['POST', '/api/school/revisions', { key: 'x' }, "Les révisions se prévoient depuis l'accueil."],
  ['POST', '/api/reminders/shown', { id: 'x' }, 'Seule la page montre les rappels.'],
  ['POST', '/api/reminders/settings', { on: false }, "Seul l'utilisateur règle ses rappels."],
  ['POST', '/api/flashcards/review', { note: 'Idées', key: 'x', grade: 'easy' }, "Seul l'utilisateur révise ses fiches : l'assistant en prépare sur une carte « Note »."],
  ['POST', '/api/flashcards/aside', { deck: 'maths', aside: true }, "Seul l'utilisateur met un paquet de côté ou le reprend."],
  ['POST', '/api/daily', { date: '2026-12-25' }, "L'assistant ne crée pas de note du jour : il propose une note sur une carte."],
  ['POST', '/api/capture', { text: 'écrit par le modèle' }, "L'assistant n'écrit pas de note rapide : il propose une note sur une carte."],
  ['POST', '/api/capture/photo', { data: 'iVBORw0KGgo=' }, "L'assistant n'ajoute pas de photo au journal : seul l'utilisateur en prend une."],
  ['POST', '/api/read-later', { url: 'https://exemple.fr/' }, "L'assistant ne garde pas de page web dans les notes : seul l'utilisateur en enregistre une."],
  ['POST', '/api/weekly/card', { week: '2026-12-07' }, "L'assistant lit le bilan (weekly_review) et propose sa note sur une carte : c'est l'utilisateur qui l'enregistre."],
  ['POST', '/api/ocr/install', {}, "Seul l'utilisateur installe la reconnaissance du texte."],
  ['POST', '/api/ocr/cancel', {}, "Seul l'utilisateur arrête l'installation."],
  ['POST', '/api/ocr/remove', {}, "Seul l'utilisateur retire la reconnaissance du texte."],
  ['POST', '/api/ocr/settings', { auto: false }, "Seul l'utilisateur règle la reconnaissance du texte."],
  ['POST', '/api/ocr/recognize', { id: 'Idées' }, "L'assistant ne lance pas la reconnaissance : l'utilisateur la demande sur le fichier."],
  ['PUT', '/api/drawing', { id: 'Idées.excalidraw', scene: { type: 'excalidraw', elements: [] } }, "L'assistant ne dessine pas dans les schémas : c'est l'utilisateur qui les modifie."],
  ['POST', '/api/drawing/new', { name: 'Schéma' }, "L'assistant ne crée pas de schéma : c'est l'utilisateur qui le fait."],
  ['POST', '/api/learn/cloud', { on: true }, "Seul l'utilisateur choisit de télécharger les fichiers en ligne."],
  ['POST', '/api/profile/create', {}, "Seul l'utilisateur crée son profil."],
  ['POST', '/api/profile/accept', { id: 'x' }, "L'assistant propose un changement du profil : c'est l'utilisateur qui l'accepte."],
  ['POST', '/api/profile/dismiss', { id: 'x' }, "L'assistant propose un changement du profil : c'est l'utilisateur qui l'écarte."],
  ['POST', '/api/profile/undo', { id: 'x' }, "Seul l'utilisateur annule une ligne écrite dans son profil."],
  ['POST', '/api/deduce/enable', { enabled: true }, "Seul l'utilisateur choisit si Cortex apprend de ses mails."],
  ['POST', '/api/deduce/trusted', { domains: ['exemple.fr'] }, "Seul l'utilisateur choisit les expéditeurs de confiance."],
  ['POST', '/api/deduce/run', {}, "Seul l'utilisateur lance la lecture de ses mails."],
  ['POST', '/api/learn/run', {}, "Seul l'utilisateur lance la lecture de ses documents."],
  ['POST', '/api/profile/check', {}, "Seul l'utilisateur lance la vérification de son profil."],
  ['POST', '/api/profile/sort', {}, "Seul l'utilisateur fait trier ses cartes."],
  ['POST', '/api/profile/sort/undo', { run: 'x' }, "Seul l'utilisateur annule un tri."],
  ['GET', '/api/profile/removals', null, "Seul l'utilisateur regarde les lignes à retirer de son profil."],
  ['POST', '/api/profile/remove', { id: 'lot-aaaaaaaa', rows: [{ id: 'x' }] }, "Seul l'utilisateur retire des lignes de son profil."],
  ['POST', '/api/assistant-money', { on: true }, "Seul l'utilisateur choisit si l'assistant peut lire son argent."],
  ['GET', '/api/auto-sort', null, "Seul l'utilisateur regarde ce que Cortex a trié."],
  ['POST', '/api/auto-sort', { on: true }, "Seul l'utilisateur choisit si Cortex trie tout seul."],
  ['POST', '/api/auto-sort/undo', { all: true }, "Seul l'utilisateur annule un tri."],
  ['POST', '/api/auto-sort/close', {}, "Seul l'utilisateur ferme un bilan."],
  ['GET', '/api/auto-add', null, "Seul l'utilisateur regarde ce que Cortex a ajouté tout seul."],
  ['POST', '/api/auto-add', { on: true }, "Seul l'utilisateur choisit si Cortex ajoute tout seul."],
  ['POST', '/api/auto-add/undo', { key: 'x' }, "Seul l'utilisateur annule un ajout."],
  ['GET', '/api/auto-add/replay', null, "Seul l'utilisateur regarde ce que la règle aurait fait."],
  ['POST', '/api/profile/sort/close', { run: 'x' }, "Seul l'utilisateur ferme un bilan."],
  ['POST', '/api/expenses/read', {}, "Seul l'utilisateur fait lire les pièces jointes de ses factures."],
  ['POST', '/api/learn/volume', { name: '', on: true }, "Seul l'utilisateur choisit les dossiers dont Cortex apprend."],
  ['POST', '/api/deduce/history', { all: true }, "Seul l'utilisateur choisit quels mails Cortex lit pour apprendre."],
  ['POST', '/api/remote/passkey/options', { password: 'x' }, "Seul l'utilisateur ajoute une clé d'accès."],
  ['POST', '/api/remote/passkey', { response: {} }, "Seul l'utilisateur ajoute une clé d'accès."],
  ['GET', '/api/desktop', null, "Seul l'utilisateur ouvre le navigateur du serveur."],
  ['GET', '/api/tts', null, "Seul l'utilisateur fait parler Cortex."],
  ['POST', '/api/tts', { text: 'Bonjour.' }, "Seul l'utilisateur fait parler Cortex."],
  ['GET', '/api/stt', null, "Seul l'utilisateur parle à Cortex."],
  ['POST', '/api/stt', { audio: '' }, "Seul l'utilisateur parle à Cortex."],
  ['POST', '/api/stt/names', { text: 'Bonjour' }, "Seul l'utilisateur parle à Cortex."],
  ['POST', '/api/voice/trace', { ear: 'apple', got: 'mots' }, "Seul l'utilisateur parle à Cortex."],
  ['GET', '/api/voice', null, "Seul l'utilisateur choisit la voix de Cortex."],
  ['POST', '/api/voice', { key: '' }, "Seul l'utilisateur choisit la voix de Cortex."],
  ['GET', '/api/sources', null, "Seul l'utilisateur regarde l'état de Cortex."],
  ['GET', '/api/health', null, "Seul l'utilisateur regarde la santé de Cortex."],
  ['POST', '/api/health/tidy', {}, "Seul l'utilisateur range les anciennes copies."],
  ['POST', '/api/health/retry', {}, "Seul l'utilisateur relance la sauvegarde."],
  ['POST', '/api/relay/enroll', { id: 'pc1aaa' }, "Seul l'utilisateur gère les copies de ses PC."],
  ['POST', '/api/relay/revoke', { id: 'pc1aaa' }, "Seul l'utilisateur gère les copies de ses PC."],
  ['GET', '/api/relay/pcs', null, "Seul l'utilisateur gère les copies de ses PC."],
  ['POST', '/api/relay/stop', { id: 'pc1aaa' }, "Seul l'utilisateur gère les copies de ses PC."],
  ['POST', '/api/relay/forget', { id: 'pc1aaa' }, "Seul l'utilisateur gère les copies de ses PC."],
  ['POST', '/api/relay/onedrive/held', { id: 'pc1aaa', org: 'E', count: 1, remove: true }, "Seul l'utilisateur gère les copies de ses PC."],
  ['POST', '/api/relay/mail/retry', { id: 'pc1aaa' }, "Seul l'utilisateur gère les copies de ses PC."],
  ['POST', '/api/relay/mail/drop', { id: 'pc1aaa' }, "Seul l'utilisateur gère les copies de ses PC."],
  ['POST', '/api/relay/pass', { id: 'pc1aaa' }, "Seul un PC de l'utilisateur relaie ses fichiers et ses mails."],
  ['POST', '/api/relay/onedrive/plan', { id: 'pc1aaa' }, "Seul un PC de l'utilisateur relaie ses fichiers et ses mails."],
  ['PUT', '/api/relay/onedrive/file', { id: 'pc1aaa' }, "Seul un PC de l'utilisateur relaie ses fichiers et ses mails."],
  ['POST', '/api/relay/onedrive/done', { id: 'pc1aaa' }, "Seul un PC de l'utilisateur relaie ses fichiers et ses mails."],
  ['POST', '/api/relay/mail', { id: 'pc1aaa' }, "Seul un PC de l'utilisateur relaie ses fichiers et ses mails."],
  ['POST', '/api/relay/outbox/take', { id: 'pc1aaa' }, "Seul un PC de l'utilisateur relaie ses fichiers et ses mails."],
  ['POST', '/api/relay/outbox/done', { id: 'pc1aaa' }, "Seul un PC de l'utilisateur relaie ses fichiers et ses mails."],
  ['POST', '/api/relay/outlook/done', { id: 'pc1aaa' }, "Seul un PC de l'utilisateur relaie ses fichiers et ses mails."],
  ['POST', '/api/remote/keep', { on: true }, "Seul l'utilisateur choisit si son serveur reste déverrouillé."],
  ['GET', '/api/push', null, "Seul l'utilisateur règle les notifications."],
  ['POST', '/api/push/subscribe', {}, "Seul l'utilisateur règle les notifications."],
  ['POST', '/api/push/unsubscribe', {}, "Seul l'utilisateur règle les notifications."],
  ['POST', '/api/push/state', {}, "Seul l'utilisateur règle les notifications."],
  ['POST', '/api/push/pending', {}, "Seul l'utilisateur règle les notifications."],
  ['POST', '/api/push/test', {}, "Seul l'utilisateur règle les notifications."],
  ['GET', '/api/spending/account', null, "Seul l'utilisateur branche Mes Dépenses."],
  ['GET', '/api/spending/linked', null, "Seul l'utilisateur voit ce qui est relié à Argent."],
  ['POST', '/api/spending/account', { key: 'md_x' }, "Seul l'utilisateur branche Mes Dépenses."],
  ['DELETE', '/api/spending/account', null, "Seul l'utilisateur branche Mes Dépenses."],
  ['GET', '/api/spending', null, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/send', { key: 'mail:x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/undo', { undo: 'x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['GET', '/api/spending/form', null, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/add', { id: 'x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/photo', { id: 'x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/ignore', { key: 'mail:x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/unignore', { key: 'mail:x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/same', { key: 'mail:x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/unsame', { key: 'mail:x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/read', { key: 'mail:x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/rescan', {}, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['GET', '/api/spending/batch', null, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/batch', { id: 'x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/batch/stop', {}, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['GET', '/api/spending/lots', null, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/lots/apply', { id: 'x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/lots/undo', { id: 'x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/lots/stop', {}, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/lots/same', { id: 'x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/spending/lots/apart', { key: 'x' }, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['GET', '/api/money/month', null, "Seul l'utilisateur regarde et change ses dépenses."],
  ['GET', '/api/money/expenses', null, "Seul l'utilisateur regarde et change ses dépenses."],
  ['GET', '/api/money/photo?id=x', null, "Seul l'utilisateur regarde et change ses dépenses."],
  ['GET', '/api/money/csv', null, "Seul l'utilisateur regarde et change ses dépenses."],
  ['POST', '/api/money/edit', { id: 'x' }, "Seul l'utilisateur regarde et change ses dépenses."],
  ['POST', '/api/money/photo', { id: 'x', data: null }, "Seul l'utilisateur regarde et change ses dépenses."],
  ['POST', '/api/money/category', { name: 'x' }, "Seul l'utilisateur regarde et change ses dépenses."],
  ['POST', '/api/money/event', { name: 'x' }, "Seul l'utilisateur regarde et change ses dépenses."],
  ['GET', '/api/money/plan', null, "Seul l'utilisateur regarde et change ses dépenses."],
  ['POST', '/api/money/plan', { month: 'x' }, "Seul l'utilisateur regarde et change ses dépenses."],
  ['POST', '/api/money/remove', { id: 'x' }, "Seul l'utilisateur regarde et change ses dépenses."],
  ['POST', '/api/money/undo', { id: 'x' }, "Seul l'utilisateur regarde et change ses dépenses."],
  ['POST', '/api/money/seen', {}, "Seul l'utilisateur regarde et change ses dépenses."],
  ['POST', '/api/spending/batch/seen', {}, "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/mail/reply', { id: 'x' }, "L'assistant prépare un mail sur une carte (prepare_action) : c'est l'utilisateur qui l'envoie."],
  ['POST', '/api/mail/draft-text', { id: 'x', ask: 'y' }, "Seul l'utilisateur fait rédiger une réponse."],
  ['POST', '/api/mail/tidy', { id: 'x', op: 'trash' }, "L'assistant propose un rangement sur une carte (prepare_action) : c'est l'utilisateur qui valide."],
  ['POST', '/api/mail/tidy/seen', { id: 'x' }, "Seul l'utilisateur regarde ce qui n'a pas été rangé."],
  ['POST', '/api/tasks/edit', { note: 'Idées', line: 0, raw: '# Idées', text: 'x' }, "Seul l'utilisateur change le texte d'une tâche."],
  ['GET', '/api/pending', null, "Seul l'utilisateur regarde ce qui attend sa réponse."],
  ['GET', '/api/tricount', null, "Seul l'utilisateur regarde ses tricounts."],
  ['POST', '/api/tricount/add', { link: 'x' }, "Seul l'utilisateur branche un tricount."],
  ['POST', '/api/tricount/me', { id: 'x' }, "Seul l'utilisateur branche un tricount."],
  ['POST', '/api/tricount/remove', { all: true }, "Seul l'utilisateur branche un tricount."],
  ['POST', '/api/tricount/refresh', { id: 'x' }, "Seul l'utilisateur fait relire un tricount."],
  ['POST', '/api/tricount/send', { key: 'x' }, "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/tricount/part', { when: 'back' }, "Seul l'utilisateur choisit quand compter sa part."],
  ['POST', '/api/tricount/lost', { id: 'x', amount: 1 }, "Seul l'utilisateur choisit quand compter sa part."],
  ['POST', '/api/tricount/ignore', { key: 'x' }, "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/tricount/unignore', { key: 'x' }, "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/tricount/same', { key: 'x' }, "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/tricount/unsame', { key: 'x' }, "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses."],
  ['GET', '/api/tricount/write', null, "Seul l'utilisateur écrit dans ses tricounts."],
  ['POST', '/api/tricount/write', { id: 'x' }, "Seul l'utilisateur écrit dans ses tricounts."],
  ['POST', '/api/tricount/write/undo', { uuid: 'x' }, "Seul l'utilisateur écrit dans ses tricounts."],
  ['GET', '/api/tricount/auto', null, "Seul l'utilisateur règle ses ajouts automatiques."],
  ['POST', '/api/tricount/auto', { key: 'x', on: true }, "Seul l'utilisateur règle ses ajouts automatiques."],
  ['POST', '/api/tricount/skip', { key: 'x' }, "Seul l'utilisateur écrit dans ses tricounts."],
  ['POST', '/api/tricount/share', { key: 'x' }, "Seul l'utilisateur change ses dépenses."],
  ['POST', '/api/tricount/seen', { key: 'x' }, "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses."],
  ['GET', '/api/bank', null, "Seul l'utilisateur regarde et règle sa banque."],
  ['POST', '/api/bank/prepare', {}, "Seul l'utilisateur regarde et règle sa banque."],
  ['POST', '/api/bank/unlock', {}, "Seul l'utilisateur regarde et règle sa banque."],
  ['POST', '/api/bank/link', {}, "Seul l'utilisateur regarde et règle sa banque."],
  ['POST', '/api/bank/read', {}, "Seul l'utilisateur regarde et règle sa banque."],
  ['POST', '/api/bank/remove', {}, "Seul l'utilisateur regarde et règle sa banque."],
  ['GET', '/api/bank-cards', null, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['GET', '/api/bank-cards/mails?key=x', null, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['GET', '/api/bank-cards/incomes?key=x', null, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['POST', '/api/bank-cards/share', { key: 'x' }, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['POST', '/api/bank-cards/category', { key: 'x' }, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['POST', '/api/bank-cards/who', { key: 'x' }, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['POST', '/api/bank-cards/explain', { key: 'x', text: 'y' }, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['POST', '/api/bank-cards/send', { key: 'x' }, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['POST', '/api/bank-cards/same', { key: 'x' }, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['POST', '/api/bank-cards/ignore', { key: 'x' }, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['POST', '/api/bank-cards/unignore', { key: 'x' }, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['POST', '/api/bank-cards/again', { key: 'x' }, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['POST', '/api/bank-cards/mail', { key: 'x' }, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['POST', '/api/bank-cards/propose', { key: 'x' }, "Seul l'utilisateur regarde les opérations de sa banque."],
  ['GET', '/api/groups', null, "Seul l'utilisateur regarde et règle ses groupes."],
  ['GET', '/api/groups/one?id=x', null, "Seul l'utilisateur regarde et règle ses groupes."],
  ['GET', '/api/groups/lines?id=x&list=y', null, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/new', { name: '' }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['GET', '/api/groups/transfers', null, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/transfers', { undo: true }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['GET', '/api/groups/debits', null, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/link', { id: 'x' }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/settled', { id: 'x' }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/dismiss', { idea: 'x' }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/save', { id: 'x' }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/note', { id: 'x' }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/lines', { id: 'x' }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/answer', { id: 'x' }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/drop', { id: 'x' }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/remove', { id: 'x' }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/undo', { id: 'x' }, "Seul l'utilisateur regarde et règle ses groupes."],
  ['POST', '/api/groups/send', { id: 'x' }, "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses."],
  ['POST', '/api/groups/same', { id: 'x' }, "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses."],
  ['GET', '/api/subscriptions', null, "Seul l'utilisateur regarde ses abonnements."],
  ['POST', '/api/subscriptions/say', { key: 'x' }, "Seul l'utilisateur répond sur ses abonnements."],
  ['POST', '/api/subscriptions/seen', { ids: [] }, "Seul l'utilisateur répond sur ses abonnements."],
  ['POST', '/api/siri/ask', { text: 'x' }, "L'assistant ne pose pas de question à la place de l'utilisateur."],
  ['GET', '/api/siri', null, "Seul l'utilisateur règle Siri."],
  ['POST', '/api/siri/create', { name: 'x' }, "Seul l'utilisateur règle Siri."],
  ['POST', '/api/siri/set', { id: 'x' }, "Seul l'utilisateur règle Siri."],
  ['POST', '/api/siri/remove', { id: 'x' }, "Seul l'utilisateur règle Siri."],
  ['GET', '/api/money-week', null, "Seul l'utilisateur voit le point argent de sa semaine."],
];

// the guarded routes, as the code has them: `if (p === '…' && m === '…') {` then (after comments) the refusal
const code = env.serverText();
const guarded = [...code.matchAll(/if \(p === '([^']+)' && m === '([A-Z]+)'\) \{\n(?:\s*\/\/.*\n)*\s*if \(req\.headers\['x-cortex-chat'\]\) return send\(res, 403, \{ error: ("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*') \}\);/g)]
  .map((x) => `${x[2]} ${x[1]} ${eval(x[3])}`).sort(); // eslint-disable-line no-eval
const listed = REFUSED.map(([mm, p, , err]) => `${mm} ${p.split('?')[0]} ${err}`).filter((x, i, a) => a.indexOf(x) === i).sort();
assert.deepStrictEqual(guarded, listed, 'the routes refused to the assistant, in lib/routes/ and in this list');
assert.strictEqual((code.match(/x-cortex-chat'\]\) return send\(res, 403/g) || []).length, REFUSED.length, 'every refusal of the code is tested');

// every module of lib/routes/ is asked by server.js (lib/routes/index.js)
const asked = env.serverScripts().map((s) => s.file).filter((f) => f.startsWith('lib/routes/'));
const onDisk = fs.readdirSync(path.join(repo, 'lib', 'routes')).filter((f) => f !== 'index.js' && f.endsWith('.js')).map((f) => 'lib/routes/' + f);
assert.deepStrictEqual([...asked].sort(), onDisk.sort(), 'a module of lib/routes/ missing from lib/routes/index.js');

(async () => {
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  const call = async (method, p, body, headers = {}) => {
    const r = await fetch(srv.url + p, { method, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  try {
    const journal = () => fs.existsSync(path.join(root, 'Journal'));
    for (const [method, p, body, err] of REFUSED) {
      const r = await call(method, p, body, { 'X-Cortex-Chat': 'c1' });
      assert.deepStrictEqual([r.status, r.body], [403, { error: err }], `${method} ${p}`);
    }
    // nothing written: the note is still there, nothing in the trash, no journal, no reminder setting
    assert.ok(fs.existsSync(path.join(root, 'Idées.md')), 'the note was not deleted');
    assert.ok(!fs.existsSync(path.join(root, '.trash')), 'nothing in the trash');
    assert.ok(!journal(), 'no quick note');
    // the page itself (no X-Cortex-Chat) is not refused by these guards: what answers is the route
    for (const [method, p] of REFUSED) {
      if (p.startsWith('/api/note')) continue; // would really delete the note
      const r = await call(method, p, method === 'POST' ? {} : null);
      assert.notStrictEqual(r.status, 403, `${method} ${p} without X-Cortex-Chat`);
    }
    const del = await call('DELETE', '/api/note?id=' + encodeURIComponent('Idées'));
    assert.strictEqual(del.status, 200, 'the user deletes it');
    assert.ok(!fs.existsSync(path.join(root, 'Idées.md')));
    // the anti-CSRF header and the unknown routes, unchanged by the split
    assert.strictEqual((await fetch(srv.url + '/api/capture', { method: 'POST', body: '{}' })).status, 403, 'Missing X-Cortex header');
    const unknown = await call('GET', '/api/nothing-here');
    assert.deepStrictEqual([unknown.status, unknown.body], [404, { error: 'Unknown endpoint' }]);
  } finally {
    srv.close(); srv.server.closeAllConnections?.();
  }
  console.log('routes OK');
})().catch((e) => { console.error(e); process.exit(1); });
