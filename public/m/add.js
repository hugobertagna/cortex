// Cortex sur téléphone : ＋, la case unique de Cortex (public/add-box.js) sur une feuille d'encre, avec le micro et la photo.
// Chaque ajout passe par la route de la page (CortexAddParse.request), au toucher seulement ; une dépense ne part que par
// son bouton. Pas ajouté : la phrase reste dans la case, même feuille fermée.
'use strict';
const addBox = $('#addBox');
// ce qui vient d'être ajouté, au-dessus des onglets, avec « Annuler » (public/added.js)
const added = window.CortexAdded.mount($('#dadded'), { say: (t) => toast(t, 6000) });

// Le numéro d'une phrase, le même jusqu'à ce qu'elle soit ajoutée : renvoyée après une réponse perdue, le serveur ne
// l'écrit pas deux fois (lib/once.js, lib/spending.js). Oublié après 12 h : les mêmes mots sont alors une autre ligne.
const addIds = new Map();
function addId(key) {
  const known = addIds.get(key);
  if (known && Date.now() - known.at < 12 * 3600e3) return known.id;
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  addIds.set(key, { id, at: Date.now() });
  return id;
}
// une tâche faite d'un mail (mails.js) : son texte mène au mail, [[Mail/…|texte]], montré comme un simple texte
let addMail = null;
async function addWrite(kind, v) {
  if (addMail && (kind === 'task' || kind === 'devoir')) v = { ...v, title: `[[${addMail}|${v.title.replace(/[[\]|]/g, ' ').slice(0, 160).trim()}]]` };
  const key = kind + ' ' + v.raw;
  const id = addId(key);
  const asked = window.CortexAddParse.request(kind, v, id); // dit tout de suite ce qui n'a pas de sens (une fin avant son début)
  let out;
  try { out = await post(asked.path, asked.body); } catch (e) {
    throw Object.assign(new Error(said(e).message), { maybe: e.data?.maybe });
  }
  if (kind === 'spend' && v.photo) {
    // la dépense est partie : seul le reçu repart au prochain essai (même numéro)
    try { await post('/api/spending/photo', { id, data: await dataUrl(await shrinkPhoto(v.photo)) }); } catch (e) {
      throw new Error(`La dépense est dans Mes Dépenses, mais pas sa photo : ${said(e).message} Réessaie, elle ne partira pas deux fois.`);
    }
  }
  addIds.delete(key);
  addMail = null;
  return out;
}
// → [ce qui est dit, « Annuler » ou rien]
function addTold(kind, v, r) {
  const A = window.CortexAdded;
  if (kind === 'event') {
    const { start, end } = window.CortexAddParse.request(kind, v).body;
    return [A.event({ title: r.title || v.title, start, end, calendar: v.calendar.label }), r.undo && (() => post('/api/calendar/event', { op: 'undo', undo: r.undo }))];
  }
  if (kind === 'spend') return [{ head: r.already ? 'Déjà dans Mes Dépenses' : 'Dépense envoyée', title: v.title, lines: [v.amount.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }), v.photo ? 'avec sa photo' : ''].filter(Boolean) }];
  if (kind === 'link' && v.keep) return [{ head: 'Page gardée', title: r.title, lines: ['Dans « Lire plus tard »'] }];
  if (kind === 'note' || kind === 'link') return [{ head: kind === 'note' ? 'Note ajoutée' : 'Lien noté', title: '', lines: [`Dans ton journal du jour${r.time ? `, à ${r.time}` : ''}`] }];
  const t = r.task;
  return [A.task(t), async () => {
    try { await post('/api/tasks/remove', { note: t.note, line: t.line, raw: t.raw }); } catch (e) {
      throw Object.assign(new Error(e.status === 409 ? 'La tâche a changé entre-temps : elle reste dans ta liste.' : said(e).message), { status: e.status });
    }
  }];
}
const addRefresh = () => { if (state.view === 'day') loadDay(); };
async function addSubmit(kind, v) {
  let r;
  try { r = await addWrite(kind, v); } catch (e) { if (addBox.hidden) toast(e.message, 8000); throw e; } // fermée entre-temps : dit quand même
  addClose();
  const [what, undo] = addTold(kind, v, r);
  if (r.task) dayFresh = { note: r.task.note, line: r.task.line, raw: r.task.raw, until: Date.now() + 30000 };
  added.done(what, undo ? async () => { await undo(); addRefresh(); } : null);
  navigator.vibrate?.(18);
  addRefresh();
  if (kind === 'event') setTimeout(addRefresh, 2500); // l'agenda est relu après l'écriture
  if (r.id && kind === 'note') journalWritten(r.id);
  else if (r.journal) journalWritten(r.journal);
}

// la session finie : la phrase, son type, ce qui a été corrigé, le mail d'où elle vient et son numéro (kept.js)
registerKept('add', {
  save() {
    const v = adder.save();
    return v && { ...v, mail: addMail, ids: [...addIds].filter(([k]) => k.endsWith(' ' + v.text)), open: !addBox.hidden };
  },
  restore(v) {
    addMail = v.mail;
    for (const [k, x] of v.ids) addIds.set(k, x);
    adder.restore(v);
    if (v.open) addOpen();
    return v.photo && 'La photo du ticket n\'est pas gardée : reprends-la.';
  },
});

const addField = () => addBox.querySelector('textarea');
let shotKind = 'note'; // le type au moment où l'appareil photo s'ouvre
const adder = window.CortexAdd.mount($('#addIn'), {
  id: 'addInput', photo: true, hint: '', submit: addSubmit,
  placeholder: 'Écris comme tu parles',
  mic: () => dictate($('#addBox [data-mic]'), adder.text(), (t) => { const i = addField(); i.value = t; i.dispatchEvent(new Event('input', { bubbles: true })); }, () => addField().focus()), // relu avant d'ajouter
  cam: (kind) => { shotKind = kind; $('#addCamIn').click(); },
});
$('#addGal').addEventListener('click', () => { shotKind = adder.kind(); $('#addGalIn').click(); });
// une photo : le reçu d'une dépense, sinon le journal du jour (le texte de la case devient sa légende)
for (const id of ['#addCamIn', '#addGalIn']) {
  $(id).addEventListener('change', (e) => {
    const { files } = e.target;
    if (shotKind === 'spend' && files[0]) adder.photo(files[0]);
    else if (addPhotos(files, adder.text().trim(), (t) => { if (!adder.text().trim()) adder.set(t); })) { adder.clear(); addClose(); }
    e.target.value = '';
  });
}

// ce que la case doit savoir (matières, projets, agendas, Mes Dépenses), relu si ＋ est rouvert plus d'une minute après
let addRead = 0;
async function addLearn() {
  if (Date.now() - addRead < 60e3) return;
  addRead = Date.now();
  const asked = window.CortexAddParse.context((p) => getJson(p, { headers: { 'X-Cortex': '1' } }));
  adder.context(asked);
  const ctx = await asked;
  if (ctx.canEvent === null) addRead = 0; // pas de réponse : redemandé la prochaine fois
}
// on : le jour touché dans le calendrier, pris tant que la phrase n'en dit pas un autre
function addOpen({ text = null, kind = null, mail = null, on = null } = {}) {
  added.close();
  openPanel('add', addBox, addClose, addField());
  if (!adder.busy()) adder.on(on);
  if (!adder.busy()) adder.usual(state.view === 'account' ? 'spend' : null); // ouvert depuis Argent : une dépense
  if (text !== null) { addMail = mail; adder.set(text, kind); } else if (!adder.busy() && kind) adder.set(adder.text(), kind);
  else if (!adder.busy() && !adder.failed()) adder.refresh(); // le même jour, nommé comme il l'est maintenant
  addLearn();
}
function addClose() { if (rec?.btn.closest('#addBox')) stopMic(); closePanel('add', addBox); }
addBox.addEventListener('input', () => { if (!adder.text().trim()) addMail = null; });
$('#plus').addEventListener('click', () => addOpen());
$('#addClose').addEventListener('click', addClose);
