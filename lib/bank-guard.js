// Lancé par Claude Code avant chaque navigation dans le Chrome du serveur (un « PreToolUse hook », `guardSettings` de
// lib/ai-claude.js) : l'appel arrive en JSON sur l'entrée standard. Le site d'une banque est refusé (code 2, la raison est lue
// par le modèle), et aussi ce qui ne se lit pas.
'use strict';
const { isBankSite, REFUSED } = require('./bank-sites');

function refusal(raw) {
  let call = null;
  try { call = JSON.parse(raw); } catch { return 'Appel illisible : navigation refusée.'; }
  const { url } = call?.tool_input || {};
  if (typeof url !== 'string') return 'Adresse illisible : navigation refusée.';
  return isBankSite(url) ? REFUSED : null;
}

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { raw += d; });
  process.stdin.on('end', () => { const no = refusal(raw); if (no) process.stderr.write(no); process.exitCode = no ? 2 : 0; });
}
module.exports = { refusal };
