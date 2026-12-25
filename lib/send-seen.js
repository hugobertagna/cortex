// A mail the user asked Cortex to send (« envoie-le », « je valide ») leaves by itself only once he could stop it:
//   seen: a page says that the card is on its screen, « Annuler l'envoi » included (public/send-seen.js). It then leaves
//         after LIMITS.autoSend, if the card stayed under his eyes at least three seconds (the page says that too):
//         a phone locked after that changes nothing, a page lost before it stops everything;
//   said: the voice or Siri told him to whom it goes, once that answer was delivered: LIMITS.autoSendVoice after it.
// Neither within LIMITS.seen: it never leaves by itself any more, the card waits for his click and says why.
// On the card: autoAt (when it leaves; while autoWait, when Cortex gives up), autoWait, autoLate.
'use strict';
const { LIMITS } = require('./actions');

const asked = new WeakMap(); // card -> { end, kept, voice, ms }: of this countdown only, a new « je valide » starts another
const later = (f, ms) => { setTimeout(f, ms).unref?.(); };

/** on: { actions, show(chatId), send(id) } */
function sendSeen({ actions, show, send }) {
  const live = (a) => Boolean(a && a.autoAt && !a.busy && asked.has(a) && actions.get(a.id) === a);
  function giveUp(a, s) {
    if (!live(a) || asked.get(a) !== s || !a.autoWait || Date.now() < s.end - 100) return;
    Object.assign(a, { autoAt: null, autoWait: false, autoLate: true });
    show(a.chatId);
  }
  function wait(a, s) {
    Object.assign(a, { autoAt: s.end, autoWait: true });
    later(() => giveUp(a, s), Math.max(0, s.end - Date.now()));
  }
  function count(a, ms) {
    Object.assign(a, { autoAt: Date.now() + ms, autoWait: false });
    later(() => send(a.id), ms);
    show(a.chatId);
  }
  return {
    /** He asked for it: the card waits to be seen or said. voice: he is listening, not looking. */
    ask(a, { to, voice = false, known }) {
      const s = { end: Date.now() + LIMITS.seen, kept: false, voice, ms: LIMITS.autoSendVoice };
      asked.set(a, s);
      Object.assign(a, { autoTo: to, autoError: null, autoLate: false, ...(known === undefined ? {} : { known }) });
      wait(a, s);
    },
    /** The answer that names him is written (letters: all it says, not taken from his time to stop it): still to be delivered. */
    told(a, letters) {
      if (!live(a)) return;
      const s = asked.get(a);
      Object.assign(s, { end: Date.now() + LIMITS.seen, ms: LIMITS.autoSendVoice + letters * LIMITS.letter });
      if (a.autoWait) wait(a, s);
    },
    /** That answer was delivered; delivered again, he has all his time again. */
    said(a) {
      const s = asked.get(a);
      if (!live(a) || !s.voice) return;
      s.kept = true;
      count(a, s.ms);
    },
    /** A page shows the card (kept: for three seconds already). answering: the answer is still being written. Two pages count as one. */
    shown(a, { kept = false, answering = false } = {}) {
      if (!live(a)) return;
      const s = asked.get(a);
      if (a.autoWait) {
        if (s.voice && answering) return; // Cortex is about to say it: the page tells again
        s.kept = false;
        count(a, s.voice ? LIMITS.autoSendVoice : LIMITS.autoSend);
      }
      if (kept) s.kept = true;
    },
    /** The countdown is over: may it leave? Not if the page was lost: it waits to be seen again, or gives up. */
    may(a) {
      if (a.autoWait) return false;
      const s = asked.get(a);
      if (!s || s.kept) return Boolean(s);
      if (Date.now() < s.end) { wait(a, s); show(a.chatId); } else { a.autoWait = true; giveUp(a, s); }
      return false;
    },
  };
}

// said the same way by the answer and by « je valide »
const leavesLine = (subject, to, ms) => `Le mail « ${subject} » part à ${to} dans ${Math.max(1, Math.round(ms / 1000))} secondes. Dis « attends » pour l'arrêter.`;

module.exports = { sendSeen, leavesLine };
