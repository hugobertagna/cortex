/* Cortex page — « Lire plus tard » : a web page kept in the folder of notes (lib/read-later.js, POST /api/read-later).
   Asked from the quick switcher (Ctrl+P, « lire »), the link « Lire plus tard… » of the home page; the page is
   fetched by Cortex now, written to « Lire plus tard/<titre>.md » without its images, then opened in a tab.
   The quick capture window (public/capture.js) and the phone (public/m/notes.js) do the same with a pasted link.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
let readLaterBusy = false;
async function openReadLater() {
  if (readLaterBusy) { toast('Une page est déjà en cours de lecture.'); return; }
  const url = await askText({
    title: 'Lire plus tard',
    label: 'Lien de la page',
    ok: 'Garder la page',
    hint: 'Cortex lit la page maintenant et la garde dans le dossier « Lire plus tard » de tes notes, sans ses images : tu la retrouves par la recherche, et l\'assistant peut la lire.',
    placeholder: 'https://…',
    type: 'url',
  });
  const link = String(url || '').trim();
  if (!link) return;
  readLaterBusy = true;
  toast('Lecture de la page…', 15000);
  try {
    const r = await api('/api/read-later', { method: 'POST', body: { url: link } });
    toast(`Page gardée dans Lire plus tard : « ${r.title} »`, 3500);
    await loadNotes();
    openNote(r.id, { pin: true });
  } catch (e) {
    toastError(e);
  } finally {
    readLaterBusy = false;
  }
}
