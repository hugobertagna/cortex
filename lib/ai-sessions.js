// Les fichiers où Claude Code garde une conversation (`projects/<dossier>/<session>.jsonl` de sa configuration), en clair :
// questions, réponses et résultats des outils. Une conversation où l'argent de l'utilisateur a été lu n'y reste pas : elle est
// effacée dès que la réponse est finie, et Cortex redonne l'échange à la question suivante (`history` de lib/chats.js, en
// mémoire). Son numéro est noté avant la première lecture : si Cortex s'arrête en pleine réponse, c'est effacé au démarrage.
'use strict';
const fs = require('fs');
const path = require('path');

const ID = /^[0-9a-f][0-9a-f-]{7,63}$/i; // jamais un chemin
const noted = (dir) => path.join(dir, 'cortex-forget.json');
const read = (dir) => { try { const l = JSON.parse(fs.readFileSync(noted(dir), 'utf8')); return Array.isArray(l) ? l.filter((x) => ID.test(x)) : []; } catch { return []; } };
const write = (dir, list) => {
  if (!list.length) { fs.rmSync(noted(dir), { force: true }); return; }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(noted(dir), JSON.stringify(list), { mode: 0o600 });
};

/** Cette session est à effacer, quoi qu'il arrive */
function mark(dir, id) { if (ID.test(String(id || ''))) write(dir, [...new Set([...read(dir), id])]); }

/** Efface une session et ce que Claude Code a rangé à côté (longs résultats d'outils). → true si plus rien n'en reste */
function forget(dir, id) {
  if (!ID.test(String(id || ''))) return false;
  let projects = [];
  try { projects = fs.readdirSync(path.join(dir, 'projects')); } catch { /* aucune conversation gardée */ }
  let gone = true;
  for (const p of projects) {
    for (const f of [id + '.jsonl', id]) { try { fs.rmSync(path.join(dir, 'projects', p, f), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { gone = false; } }
  }
  if (gone) write(dir, read(dir).filter((x) => x !== id));
  return gone;
}
const sweep = (dir) => { for (const id of read(dir)) forget(dir, id); };

module.exports = { mark, forget, sweep };
