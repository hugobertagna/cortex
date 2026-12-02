// "Compléter mon profil": an interview where the assistant writes the user's own answers into the profile.
// Only a chat started as an interview may write (write_profile, mcp.js), and only under Moi / Moi/…:
// whatever the model asks, a normal chat can never write a note.
'use strict';
const { ficheId } = require('./profile');

class Interviews {
  constructor(profile) {
    this.profile = profile;
    this.chats = new Set();
  }

  start(chatId) { if (chatId) this.chats.add(String(chatId)); }
  stop(chatId) { this.chats.delete(String(chatId)); }
  has(chatId) { return this.chats.has(String(chatId)); }

  // -> { status, body } for the HTTP route
  write(chatId, { fiche = null, section, fact } = {}) {
    if (!this.has(chatId)) return { status: 403, body: { error: 'Seul l\'entretien « Compléter mon profil » peut écrire dans le profil.' } };
    if (fiche !== null && fiche !== undefined && !ficheId(fiche)) return { status: 400, body: { error: 'Nom de fiche invalide' } };
    try {
      return { status: 200, body: this.profile.writeFact({ fiche: fiche || null, section, fact, origin: 'entretien' }) };
    } catch (e) {
      return { status: 400, body: { error: e.message } };
    }
  }
}

// a correction during the interview: replace (fact) or delete (empty fact) one line of the profile
Interviews.prototype.edit = function edit(chatId, { fiche = null, old, fact = '' } = {}) {
  if (!this.has(chatId)) return { status: 403, body: { error: 'Seul l\'entretien « Compléter mon profil » peut modifier le profil.' } };
  if (fiche !== null && fiche !== undefined && !ficheId(fiche)) return { status: 400, body: { error: 'Nom de fiche invalide' } };
  try {
    return { status: 200, body: this.profile.editFact({ fiche: fiche || null, old, fact, origin: 'entretien' }) };
  } catch (e) {
    return { status: 400, body: { error: e.message } };
  }
};

module.exports = { Interviews };
