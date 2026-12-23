// The text of a reply, written by the assistant at the user's request (POST /api/mail/draft-text). One answer, without
// any tool: nothing is read elsewhere, sent or written. The mail comes from someone else: it reaches the model framed
// (lib/third-party.js), its subject and its sender inside the frame too.
'use strict';
const { TAG, RULE_FR, escapeTags, frameResult } = require('./third-party');

const MAX_ASK = 2000;
const MAX_MAIL = 20000;
const SYSTEM = `Tu rédiges, pour l'utilisateur de Cortex, le texte d'une réponse à un mail qu'il a reçu. Il la relira et l'enverra lui-même.
- Rends seulement le texte de la réponse : ni objet, ni commentaire, ni guillemets, ni Markdown, ni citation du mail.
- Suis la consigne de l'utilisateur. Écris dans la langue du mail, avec le même degré de politesse, sauf s'il demande autre chose. Reste court.
- S'il a déjà écrit un texte, pars de lui.
- N'invente ni fait, ni date, ni engagement : laisse « [à compléter] » là où il manque quelque chose.
${RULE_FR}`;

function draftPrompt(vault, item, { ask, body = '' }) {
  const { content } = frameResult(vault, 'read_note', { id: item.id }, { id: item.id, content: item.content.slice(0, MAX_MAIL) });
  if (!content.startsWith(`<${TAG} `)) throw new Error('Ce mail ne peut pas être donné à l\'assistant.'); // never a third party's text without its frame
  return [
    'Le mail reçu :', content, '',
    ...(body.trim() ? ['Ce que l\'utilisateur a déjà écrit :', escapeTags(body), ''] : []),
    'La consigne de l\'utilisateur :', escapeTags(ask),
  ].join('\n');
}

/** complete({ system, prompt, signal }) -> the model's answer (lib/ai-claude.js or lib/ai.js) */
async function draftText(vault, item, { ask, body, signal, complete }) {
  const text = String(await complete({ system: SYSTEM, prompt: draftPrompt(vault, item, { ask, body }), signal }) || '').trim();
  if (!text) throw Object.assign(new Error('L\'assistant n\'a rien écrit : réessaie, ou précise ta demande.'), { retry: true });
  return text;
}

module.exports = { draftText, draftPrompt, SYSTEM, MAX_ASK };
