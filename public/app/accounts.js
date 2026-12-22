/* Cortex page — connected accounts, the same accounts on all PCs, accounts that need the user.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- connected accounts: Gmail, Google / Outlook / iCloud calendars ----------------
const ACC_ICON = { gmail: icon('mail'), ics: icon('calendar'), caldav: icon('cloud'), outlook: icon('mail'), google: icon('folder'), gcal: icon('calendar') };
const ACC_FORMS = {
  gall: { type: 'google', html: `<div><b>Un seul passage sur la page Google</b> branche tout ton compte : tes <b>mails</b> (lus et envoyés sans mot de passe d'application), tes <b>agendas</b> (à jour à la minute, modifiés seulement après ton clic sur une carte) et ton <b>Google Drive</b> (lecture seule). Cortex ne voit jamais ton mot de passe Google.</div>
    <fieldset class="acc-parts" style="border:0;padding:0;margin:10px 0;display:flex;gap:16px;flex-wrap:wrap">
      <label class="check" style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" name="part" value="mail" checked style="width:auto">Mails</label>
      <label class="check" style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" name="part" value="calendar" checked style="width:auto">Agenda</label>
      <label class="check" style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" name="part" value="drive" checked style="width:auto">Google Drive</label></fieldset>
    <details id="gdGuide"><summary><b>Première fois : inscrire Cortex chez Google</b> (≈ 10 min, une seule fois, gratuit)</summary><ol>
      <li>Ouvre <a href="#" data-ext="https://console.cloud.google.com/projectcreate">console.cloud.google.com</a> et crée un projet nommé <code>Cortex</code> (déjà fait si ton Drive ou ton agenda est branché).</li>
      <li>Active <a href="#" data-ext="https://console.cloud.google.com/apis/library/drive.googleapis.com">Google Drive API</a> et <a href="#" data-ext="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">Google Calendar API</a> (bouton <b>Activer</b>). Les mails n'ont besoin d'aucune API.</li>
      <li><a href="#" data-ext="https://console.cloud.google.com/auth/overview">Google Auth Platform</a> : nom <code>Cortex</code>, ton adresse, type <b>Externe</b>.</li>
      <li><b>Clients → Créer un client</b> : <b>Application de bureau</b> sur le PC (ou <b>Application Web</b> depuis le téléphone, voir plus bas), puis <b>Télécharger au format JSON</b>.</li></ol></details>
    <div class="psugg-why">Sur la page Google : choisis ton compte ; « Google n'a pas validé cette application » → <b>Paramètres avancés → Accéder à Cortex</b> (normal : c'est ta propre inscription) ; <b>laisse toutes les cases cochées</b>. Une case décochée = cette partie n'est pas branchée.<br>Déjà branché par un mot de passe d'application ou un lien iCal ? La boîte Gmail devient la même ligne (ses mails gardés) ; l'agenda par lien iCal n'est plus montré qu'une fois, tu pourras retirer ce lien.</div>
    <label id="gdFileRow">Fichier téléchargé chez Google (JSON)<input name="clientFile" type="file" accept=".json,application/json"></label>
    <label class="check" style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="mine" style="width:auto">Drive : seulement mes fichiers (pas ceux qu'on m'a partagés)</label>`, submit: 'Se connecter avec Google' },
  gmail: { type: 'gmail', html: `<div class="psugg-why"><b>Conseillé : la <a href="#" data-acc-switch="gall">connexion Google</a></b> (mails, agenda et Drive en une fois, sans mot de passe d'application). Sinon, par mot de passe d'application :</div><ol>
      <li>Active la <b>validation en deux étapes</b> de ton compte Google (obligatoire pour l'étape suivante).</li>
      <li>Crée un <b>mot de passe d'application</b> nommé « Cortex » : <a href="#" data-ext="https://myaccount.google.com/apppasswords">myaccount.google.com/apppasswords</a></li>
      <li>Colle-le ci-dessous (16 lettres). Ce n'est pas ton mot de passe Google : tu peux le révoquer à tout moment.</li></ol>
    <label>Adresse Gmail<input name="user" type="email" required placeholder="prenom.nom@gmail.com"></label>
    <label>Mot de passe d'application<input name="password" type="password" required placeholder="abcd efgh ijkl mnop"></label>
    <label>Nom affiché<input name="label" value="Gmail"></label>
    <div class="warn">Toute la boîte est récupérée en arrière-plan, les plus récents d'abord (pièces jointes ignorées). Une grosse boîte peut prendre une heure ou plus la première fois.</div>` },
  google: { type: 'ics', html: `<div class="psugg-why"><b>Conseillé : la <a href="#" data-acc-switch="gcal">connexion officielle Google</a></b>. Par le lien iCal, Google montre tes nouveaux rendez-vous à Cortex avec <b>plusieurs heures de retard</b> : Cortex peut alors croire qu'un rendez-vous n'est pas encore dans ton agenda (et le mettre ailleurs).</div><ol>
      <li>Ouvre <a href="#" data-ext="https://calendar.google.com/calendar/r/settings">Google Agenda → Paramètres</a> sur ordinateur.</li>
      <li>À gauche, clique ton agenda, puis <b>Intégrer l'agenda</b>.</li>
      <li>Copie l'<b>adresse secrète au format iCal</b> (elle finit par <code>basic.ics</code>). Un lien par agenda.</li></ol>
    <label>Adresse secrète iCal<input name="url" required placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics"></label>
    <label>Nom affiché<input name="label" value="Google Agenda"></label>
    <div class="warn">Par ce lien, l'agenda est en lecture seule : l'assistant le lit mais ne peut rien y changer.</div>
    <div class="alt">Pour un agenda à jour tout de suite, et que l'assistant puisse aussi le <b>modifier</b> : <a href="#" data-acc-switch="gcal">connexion officielle Google</a>.</div>` },
  // Google Agenda with Google's own sign-in: read through the API, and changed when the user validates a card of the assistant
  gcal: { type: 'google', what: 'calendar', html: `<div>Tes agendas Google <b>à jour à la minute</b> (un rendez-vous que Gmail ajoute est vu tout de suite), par la connexion officielle : tu te connectes sur le site de Google, Cortex ne voit jamais ton mot de passe. L'assistant peut aussi y ajouter, déplacer ou supprimer un rendez-vous, toujours après ton clic sur une carte.</div>
    <details id="gdGuide"><summary><b>Étape 1, chez Google (une seule fois, ≈ 2 min)</b> : autoriser l'agenda dans ton projet « Cortex »</summary><ol>
      <li>Pas encore de projet Google pour Cortex ? Fais d'abord les étapes de <a href="#" data-acc-switch="gdrive">Google Drive</a> (projet, écran d'autorisation, client « Application de bureau »). Ton Google Drive est déjà branché : passe à la suite.</li>
      <li>Ouvre <a href="#" data-ext="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">la fiche « Google Calendar API »</a> et clique <b>Activer</b>. Si la page dit « API activée » ou montre « Désactiver l'API », c'est déjà fait.</li>
      <li>Ouvre <a href="#" data-ext="https://console.cloud.google.com/auth/audience">Google Auth Platform → Audience</a>, descends à <b>Utilisateurs tests</b> : l'adresse Gmail de chaque agenda à brancher doit y être (sinon <b>Add users</b>).</li></ol></details>
    <div class="psugg-why"><b>Étape 2, ici</b> : clique <b>« Se connecter avec Google »</b> tout en bas. Sur la page Google : choisis le compte de l'agenda ; « Google n'a pas validé cette application » → <b>Paramètres avancés → Accéder à Cortex</b> (normal : c'est ton projet, en test) ; <b>laisse toutes les cases cochées</b> ; Continuer.<br><b>Étape 3</b> : quand la ligne « Google Agenda » (sans « lien iCal ») montre ses événements, clique <b>Retirer</b> sur l'ancienne ligne « (lien iCal) » du même agenda.<br>En mode test, Google coupe l'accès au bout de 7 jours : un bouton <b>Reconnecter</b> apparaît alors sur la ligne.</div>
    <label id="gdFileRow">Fichier téléchargé chez Google (JSON)<input name="clientFile" type="file" accept=".json,application/json"></label>
    <label>Nom affiché<input name="label" value="Google Agenda"></label>
    <div class="psugg-why">Déjà branché par son lien iCal ? Cortex ne montrera ses événements qu'une fois, par la connexion Google ; tu pourras retirer l'ancien lien.</div>
    <div class="alt"><a href="#" data-acc-switch="google">← Lecture seule, sans connexion Google : par le lien iCal de l'agenda</a></div>`, submit: 'Se connecter avec Google' },
  gdrive: { type: 'google', html: `<div>Les fichiers de ton Google Drive, <b>y compris ceux qu'on t'a partagés</b>, avec la connexion officielle Google : tu te connectes sur le site de Google, Cortex ne voit jamais ton mot de passe. <b>Lecture seule</b> : Cortex ne modifie et ne supprime rien dans ton Drive.</div>
    <details id="gdGuide"><summary><b>Première fois : inscrire Cortex chez Google</b> (≈ 10 min, une seule fois, gratuit)</summary><ol>
      <li>Ouvre <a href="#" data-ext="https://console.cloud.google.com/projectcreate">console.cloud.google.com</a> avec ton compte Google et crée un projet nommé <code>Cortex</code>.</li>
      <li>Dans ce projet, ouvre <a href="#" data-ext="https://console.cloud.google.com/apis/library/drive.googleapis.com">la fiche « Google Drive API »</a> et clique <b>Activer</b>.</li>
      <li>Ouvre <a href="#" data-ext="https://console.cloud.google.com/auth/overview">Google Auth Platform</a> → <b>Premiers pas</b> : nom <code>Cortex</code>, ton adresse, type d'utilisateurs <b>Externe</b>. Puis, dans <b>Audience</b>, ajoute ta propre adresse aux <b>utilisateurs de test</b>.</li>
      <li>Dans <b>Clients</b> → <b>Créer un client</b> : type <b>Application de bureau</b>, nom au choix. Clique <b>Télécharger au format JSON</b> et garde ce fichier pour toi.</li>
      <li>Choisis ce fichier ci-dessous.</li></ol></details>
    <label id="gdFileRow">Fichier téléchargé chez Google (JSON)<input name="clientFile" type="file" accept=".json,application/json"></label>
    <label>Nom affiché<input name="label" value="Google Drive"></label>
    <label class="check"><input name="mine" type="checkbox"> Aussi mes propres fichiers (sans cette case : seulement ceux qu'on m'a partagés)</label>
    <div class="warn">Cortex garde la liste des fichiers (nom, propriétaire, date), pas leur contenu : un fichier n'est lu chez Google que quand tu cliques « Lire le contenu », ou quand l'assistant en a besoin pour te répondre.</div>`, submit: 'Se connecter avec Google' },
  outlook: { type: 'microsoft', html: `<div>Mails <b>et</b> calendriers Outlook.com / Hotmail / Live, avec la connexion officielle Microsoft : tu te connectes sur le site de Microsoft, Cortex ne voit jamais ton mot de passe.</div>
    <details id="msGuide"><summary><b>Première fois : inscrire Cortex chez Microsoft</b> (≈ 15 min, une seule fois, gratuit)</summary><ol>
      <li><b>Un annuaire Microsoft est nécessaire</b> (un compte Outlook seul ne peut pas inscrire d'application) : crée un <a href="#" data-ext="https://azure.microsoft.com/free">compte Azure gratuit</a> avec ton compte Outlook. Microsoft demande une carte bancaire pour vérifier ton identité, sans la débiter ; rien n'est payant ici.</li>
      <li>Ouvre <a href="#" data-ext="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade">entra.microsoft.com → Inscriptions d'applications</a> → <b>Nouvelle inscription</b>.</li>
      <li>Nom : <code>Cortex</code>. Types de comptes : <b>Comptes Microsoft personnels uniquement</b>. URI de redirection : plateforme <b>Client public/natif (mobile et bureau)</b>, valeur <code>https://login.microsoftonline.com/common/oauth2/nativeclient</code>. Clique <b>Inscrire</b>.</li>
      <li>Menu <b>Authentification</b> : « Autoriser les flux de clients publics » → <b>Oui</b> → Enregistrer.</li>
      <li>Menu <b>Autorisations d'API</b> → Ajouter → Microsoft Graph → Autorisations déléguées : <code>Mail.ReadWrite</code>, <code>Mail.Send</code>, <code>Calendars.ReadWrite</code>, <code>User.Read</code>, <code>offline_access</code> (lire, et, seulement quand tu valides une carte de l'assistant, envoyer un mail, ranger ta boîte ou modifier ton agenda).</li>
      <li>Menu <b>Vue d'ensemble</b> : copie l'<b>ID d'application (client)</b> et colle-le ci-dessous.</li></ol></details>
    <label>ID d'application (client)<input name="clientId" required placeholder="00000000-0000-0000-0000-000000000000" pattern="[0-9a-fA-F-]{36}"></label>
    <label>Nom affiché<input name="label" value="Outlook"></label>
    <div class="warn">Toute la boîte est récupérée en arrière-plan (sauf courrier indésirable et éléments supprimés), plus tous tes calendriers.</div>
    <div class="alt">Sans inscription : <a href="#" data-acc-switch="outlookIcs">brancher seulement le calendrier par son lien ICS</a>.</div>`, submit: 'Se connecter avec Microsoft' },
  outlookIcs: { type: 'ics', html: `<ol>
      <li>Ouvre <a href="#" data-ext="https://outlook.live.com/calendar/0/options/calendar/SharedCalendars">Outlook → Paramètres → Calendrier → Calendriers partagés</a>.</li>
      <li>Sous <b>Publier un calendrier</b>, choisis ton calendrier et « Peut afficher tous les détails », puis <b>Publier</b>.</li>
      <li>Copie le lien <b>ICS</b>.</li></ol>
    <label>Lien ICS<input name="url" required placeholder="https://outlook.live.com/owa/calendar/…/calendar.ics"></label>
    <label>Nom affiché<input name="label" value="Outlook"></label>
    <div class="alt"><a href="#" data-acc-switch="outlook">← Mails et calendriers avec la connexion Microsoft</a></div>` },
  // school: the holidays of a zone (the official calendar, public), the public holidays (computed by Cortex), a timetable
  school: { type: 'ics', html: `<div>Les <b>vacances scolaires</b> de ta zone, tirées du calendrier officiel de l'Éducation nationale : un fichier public, le même pour tous, Cortex n'envoie rien sur toi. Elles s'affichent sur l'accueil et l'assistant les connaît.</div>
    <label>Ta zone<select name="zone" required>${Object.entries(window.CortexSchool.ZONES).map(([z, l]) => `<option value="${z}">${esc(l)}</option>`).join('')}</select></label>
    <label>Jours fériés sur l'accueil<select id="accHolidays" aria-describedby="accHolidaysWhy">${Object.entries(window.CortexSchool.REGIONS).map(([r, l]) => `<option value="${r}">${esc(l)}</option>`).join('')}</select></label>
    <div class="psugg-why" id="accHolidaysWhy">Calculés par Cortex sur ce PC (Pâques, Ascension, Pentecôte…), sans rien demander à Internet. Ce choix s'enregistre tout de suite.</div>
    <div class="alt">Ton emploi du temps : <a href="#" data-acc-switch="pronote">Pronote, par son lien iCal</a></div>`, submit: 'Ajouter les vacances' },
  pronote: { type: 'ics', html: `<ol>
      <li>Ouvre Pronote sur ordinateur, puis ton <b>emploi du temps</b>.</li>
      <li>Clique l'icône d'<b>export iCal</b> (en haut de l'emploi du temps) et copie le lien proposé.</li>
      <li>Colle-le ci-dessous. Ce lien suffit : Cortex ne te demande jamais ton mot de passe Pronote ni celui de l'ENT.</li></ol>
    <label>Lien iCal de Pronote<input name="url" required placeholder="https://….index-education.net/pronote/ical/…"></label>
    <label>Nom affiché<input name="label" value="Pronote"></label>
    <input type="hidden" name="timetable" value="1">
    <div class="warn">Pas d'icône d'export ? Ton établissement ne l'a pas activé : Cortex ne peut alors pas lire ton emploi du temps. Tes cours apparaissent regroupés sur l'accueil (« 6 cours jusqu'à 16:30 ») ; un contrôle écrit dans l'emploi du temps (« DS Maths ») reste en vue.</div>
    <div class="alt"><a href="#" data-acc-switch="school">← Vacances scolaires et jours fériés</a></div>` },
  icloud: { type: 'caldav', html: `<ol>
      <li>Va sur <a href="#" data-ext="https://account.apple.com/account/manage">ton compte Apple</a> → <b>Connexion et sécurité</b> → <b>Mots de passe pour app</b>.</li>
      <li>Génère un mot de passe nommé « Cortex » et colle-le ci-dessous.</li></ol>
    <label>Identifiant Apple (e-mail)<input name="user" type="email" required placeholder="prenom@icloud.com"></label>
    <label>Mot de passe pour app<input name="password" type="password" required placeholder="abcd-efgh-ijkl-mnop"></label>
    <label>Nom affiché<input name="label" value="iCloud"></label>` },
};
const accState = { kind: 'gmail', list: [] };
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : new Date(ms).toLocaleDateString('fr-FR'); };
// the calendar where Cortex adds the appointments found in the mails (lib/mail-actions.js): asked again only when
// the accounts change, not at every sync progress
let favKey = null;
async function renderFavorite() {
  const key = accState.list.map((a) => a.id + (a.write ? '+' : '') + (a.calendars || []).map((c) => c.id + (c.write ? '+' : '')).join('|')).join(',');
  if (key === favKey) return;
  favKey = key;
  const box = $('#accFav');
  try {
    const { favorite, chosen, writable } = await api('/api/calendar/favorite');
    box.classList.remove('hidden');
    const name = (c) => (c.label === c.of ? c.label : `${c.label} (${c.of})`);
    box.classList.toggle('warn', !writable.length || (writable.length > 1 && !chosen));
    if (!writable.length) { box.textContent = 'Aucun agenda où écrire : branche iCloud, Google ou Outlook pour que Cortex y ajoute les rendez-vous trouvés dans tes mails.'; return; }
    if (writable.length === 1) { box.innerHTML = `Les rendez-vous trouvés dans tes mails vont dans « <b>${esc(name(writable[0]))}</b> ».`; return; }
    const same = (c, f) => f && c.account === f.account && (f.id ? c.id === f.id : c.calendar === f.calendar);
    box.innerHTML = `<label>${chosen ? '' : '⚠ À choisir : '}Les rendez-vous trouvés dans tes mails vont dans
      <select id="accFavSel">${chosen ? '' : '<option value="">Choisis un agenda…</option>'}${writable.map((c, i) => `<option value="${i}"${same(c, chosen || favorite) ? ' selected' : ''}>${esc(name(c))}</option>`).join('')}</select></label>`;
    $('#accFavSel').onchange = async (e) => {
      const c = writable[Number(e.target.value)];
      if (!c) return;
      try { await api('/api/calendar/favorite', { method: 'POST', body: { account: c.account, id: c.id, calendar: c.calendar } }); toast(`Les rendez-vous de tes mails iront dans « ${name(c)} »`, 3500); favKey = null; renderFavorite(); } catch (err) { toastError(err); }
    };
  } catch { box.classList.add('hidden'); favKey = null; }
}
// The accounts, as the user thinks of them: one card per Google address (its mails, agenda and Drive, each a part
// that is there ✓ or can be added ＋), one card per other account. One button in sight (the one that repairs, else
// Synchroniser); the rest in ⋯. A dot says the state: green up to date, orange working, red something to do.
const GPARTS = [['mail', 'gmail', 'Mails', "Ajouter les mails"], ['calendar', 'gcal', 'Agenda', "Ajouter l'agenda"], ['drive', 'google', 'Drive', 'Ajouter le Drive']];
const nb = (k, word) => `${(k || 0).toLocaleString('fr-FR')} ${word}${k > 1 ? 's' : ''}`;
function accCount(a) {
  if (a.type === 'gmail' || a.type === 'outlookpc') return nb(a.mails ?? a.count, 'mail');
  if (a.type === 'google') return `${nb(a.files ?? a.count, 'fichier')}${a.truncated ? ' (liste coupée)' : ''}`;
  if (a.type === 'outlook' && a.mails != null) return `${nb(a.mails, 'mail')}, ${nb(a.events, 'événement')}`;
  return nb(a.events ?? a.count, 'événement');
}
function accSyncText(s) {
  return s.total ? `Synchronisation… ${s.done.toLocaleString('fr-FR')} / ${s.total.toLocaleString('fr-FR')}` : s.done ? `Synchronisation… ${s.done.toLocaleString('fr-FR')} trouvés` : 'Connexion…';
}
// the state of a card from its accounts: err (something to do), busy (working), ok, wait (never synced yet)
function accState3(accs) {
  if (accs.some((a) => a.error && !a.syncing)) return 'err';
  if (accs.some((a) => a.syncing)) return 'busy';
  return accs.every((a) => a.lastSync) ? 'ok' : 'wait';
}
const btn = (act, label, { id = '', ids = '', part = '', go = false, title = '' } = {}) =>
  `<button data-aact="${act}"${id ? ` data-aid="${esc(id)}"` : ''}${ids ? ` data-ids="${esc(ids)}"` : ''}${part ? ` data-part="${part}"` : ''}${go ? ' class="go"' : ''}${title ? ` title="${esc(title)}"` : ''}>${label}</button>`;
const more = (items) => (items.length ? `<details class="acc-more"><summary title="Plus d'actions">⋯</summary><div class="acc-menu">${items.join('')}</div></details>` : '');
function accCardHead(ico, title, sub, state, line) {
  const dot = { ok: 'À jour', busy: 'En cours', err: 'À réparer', wait: 'En attente' }[state];
  return `<span class="ico">${ico}</span><div class="main"><div class="name">${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</div>
    <div class="st"><i class="dot ${state}" title="${dot}"></i>${line}</div>`;
}
function googleCard(user, accs) {
  const by = Object.fromEntries(accs.map((a) => [a.type, a]));
  const ids = accs.map((a) => a.id).join(',');
  const any = accs[0];
  const state = accState3(accs);
  const last = Math.max(0, ...accs.map((a) => a.lastSync || 0));
  const busy = accs.find((a) => a.syncing);
  const line = busy ? esc(accSyncText(busy.syncing)) : state === 'err' ? 'Une partie ne se met plus à jour' : last ? `À jour · ${ago(last)}` : 'Première synchronisation à venir';
  const chips = GPARTS.map(([part, type, name, add]) => {
    const a = by[type];
    if (!a) return btn('gadd', `＋ ${add}`, { id: any.id, part, title: `Brancher ${name.toLowerCase()} de ${user}, par la connexion Google` });
    const k = a.type === 'gmail' ? a.mails ?? a.count : a.type === 'gcal' ? a.events ?? a.count : a.files ?? a.count;
    return `<span class="acc-chip${a.error && !a.syncing ? ' err' : ''}" title="${esc(a.error || accCount(a))}">${a.error && !a.syncing ? '⚠' : '✓'} ${name} <b>${(k || 0).toLocaleString('fr-FR')}</b></span>`;
  }).join('');
  const relogin = accs.find((a) => a.relogin);
  const pw = by.gmail && !by.gmail.clientKind ? by.gmail : null; // the box still by its app password
  const errs = accs.filter((a) => a.error && !a.syncing).map((a) => `<div class="st err">⚠ ${esc(GPARTS.find((p) => p[1] === a.type)?.[2] || '')} : ${esc(a.error)}</div>`).join('');
  const action = relogin ? btn('reconnect', 'Reconnecter', { id: relogin.id, go: true })
    : pw?.renew ? btn('renew', 'Changer le mot de passe', { id: pw.id, go: true })
      : btn('syncall', 'Synchroniser', { ids, ...(busy ? {} : {}) });
  const menu = [
    ...(accs.some((a) => a.clientKind) && !relogin ? [btn('reconnect', 'Reconnecter le compte Google', { id: accs.find((a) => a.clientKind).id })] : []),
    ...GPARTS.filter(([, type]) => by[type]).map(([, type, name]) => btn('remove', `Retirer ${name === 'Mails' ? 'les mails' : name === 'Agenda' ? "l'agenda" : 'le Drive'}`, { id: by[type].id })),
    btn('removeall', 'Retirer ce compte', { ids }),
  ];
  return `<div class="acc-item acc-card" data-aid="${esc(any.id)}">${accCardHead('G', user, '', state, line)}
    <div class="acc-chips">${chips}</div>
    ${pw ? `<div class="acc-note">Mails par mot de passe d'application ${btn('gadd', 'Passer à la connexion Google', { id: pw.id, part: 'mail' })}</div>` : ''}${errs}
    ${busy?.syncing?.total ? `<div class="bar"><i style="width:${Math.round((busy.syncing.done / busy.syncing.total) * 100)}%"></i></div>` : ''}</div>
    <div class="acc-acts">${busy ? '' : action}${more(menu)}</div></div>`;
}
function otherCard(a) {
  const s = a.syncing;
  const state = accState3([a]);
  const line = s ? esc(accSyncText(s)) : a.shownBy ? `Aussi lu par la connexion Google (« ${esc(a.shownBy)} ») : montré une seule fois, tu peux retirer ce lien`
    : a.lastSync ? `${esc(accCount(a))} · ${ago(a.lastSync)}${a.type === 'outlook' && !a.write ? ' · lecture seule' : ''}` : 'Première synchronisation à venir';
  const action = a.relogin ? btn('reconnect', 'Reconnecter', { id: a.id, go: true })
    : a.renewable && a.error ? btn('renew', a.renewable === 'url' ? 'Changer le lien' : 'Changer le mot de passe', { id: a.id, go: true })
      : btn('sync', 'Synchroniser', { id: a.id });
  const menu = [
    ...(a.relogin === false ? [btn('reconnect', 'Reconnecter', { id: a.id })] : []),
    ...(a.renewable && !a.error ? [btn('renew', a.renewable === 'url' ? 'Changer le lien' : 'Changer le mot de passe', { id: a.id })] : []),
    btn('remove', 'Retirer', { id: a.id }),
  ];
  return `<div class="acc-item acc-card" data-aid="${esc(a.id)}">${accCardHead(ACC_ICON[a.type] || '•', a.label, `${a.typeLabel}${a.user && !a.label.includes(a.user) ? ' · ' + a.user : ''}`, state, line)}
    ${a.error && !s ? `<div class="st err">⚠ ${esc(a.error)}</div>` : ''}${s && s.total ? `<div class="bar"><i style="width:${Math.round((s.done / s.total) * 100)}%"></i></div>` : ''}</div>
    <div class="acc-acts">${s ? '' : action}${more(menu)}</div></div>`;
}
function renderAccounts() {
  const list = accState.list;
  const google = new Map(); // address -> its accounts (mails, agenda, Drive)
  const others = [];
  for (const a of list) {
    if (['gmail', 'gcal', 'google'].includes(a.type) && a.user) { const k = a.user.toLowerCase(); if (!google.has(k)) google.set(k, []); google.get(k).push(a); } else others.push(a);
  }
  $('#accList').innerHTML = list.length ? [...[...google.values()].map((accs) => googleCard(accs[0].user, accs)), ...others.map(otherCard)].join('')
    : '<div class="acc-empty">Aucun compte branché. Branche tes mails et tes agendas : l\'assistant pourra répondre à « qu\'est-ce que j\'ai demain ? » ou « est-ce que j\'ai reçu la facture de… ».</div>';
  $('#accAdd').classList.toggle('open', !list.length || $('#accAdd').classList.contains('open'));
  renderFavorite();
}
function renderAccForm() {
  const tab = { google: 'gall', gcal: 'gall', gdrive: 'gall', outlookIcs: 'outlook', pronote: 'school' }[accState.kind] || accState.kind;
  $$('#accTypes [data-acc]').forEach((b) => b.classList.toggle('active', b.dataset.acc === tab));
  const f = ACC_FORMS[accState.kind];
  $('#accForm').innerHTML = f.html + `<div class="row"><button class="btn-primary" type="submit">${f.submit || 'Vérifier et ajouter'}</button><span class="msg" id="accMsg"></span></div>`;
  if (accState.kind === 'school') {
    // the zones already added are not offered again; the public holidays: this PC's choice, saved at once
    const have = new Set(accState.list.map((a) => a.zone).filter(Boolean));
    $$('#accForm [name=zone] option').forEach((o) => { if (have.has(o.value)) { o.disabled = true; o.textContent += ' (déjà ajoutée)'; } });
    const free = $$('#accForm [name=zone] option').find((o) => !o.disabled);
    if (free) $('#accForm [name=zone]').value = free.value;
    else { $('#accForm [type=submit]').disabled = true; $('#accMsg').textContent = 'Toutes les zones sont déjà branchées.'; }
    api('/api/school').then((s) => { $('#accHolidays').value = s.holidays; }).catch(() => {});
    $('#accHolidays').addEventListener('change', async (e) => {
      try {
        await api('/api/school', { method: 'POST', body: { holidays: e.target.value } });
        toast(e.target.value === 'none' ? 'Les jours fériés ne s\'affichent plus sur l\'accueil' : `Jours fériés : ${window.CortexSchool.REGIONS[e.target.value]}`, 2500);
        window.Dashboard?.changed();
      } catch (err) { toastError(err); }
    });
  }
  if (accState.kind === 'outlook') {
    api('/api/accounts/settings').then((s) => {
      const inp = $('#accForm [name=clientId]');
      if (inp && s.msClientId && !inp.value) inp.value = s.msClientId; // registered once, reused
      if (!s.msClientId) $('#msGuide')?.setAttribute('open', '');
    }).catch(() => {});
  }
  const up = accState.kind === 'gall' && accState.upgrade ? accState.list.find((x) => x.id === accState.upgrade) : null;
  if (up) $('#accForm').insertAdjacentHTML('afterbegin', `<div class="ms-code" style="margin-bottom:10px"><b>Mettre à jour ${esc(up.user || up.label)}</b><small>Coche ce que tu veux pour cette adresse, puis choisis <b>ce compte-là</b> sur la page Google. Ce qui est déjà branché reste branché ; une boîte Gmail par mot de passe d'application passe sur la connexion Google, ses mails gardés.</small></div>`);
  if (accState.kind === 'gdrive' || accState.kind === 'gcal' || accState.kind === 'gall') {
    // already registered with Google: the file kept with the first account (Drive or Agenda) is used again
    const known = accState.list.some((a) => a.clientKind && a.clientKind === (accState.remote ? 'web' : 'desktop')); // clientKind: the accounts signed in on Google's page
    if (known) $('#gdFileRow').classList.add('hidden'); // the file of the account already connected is used again: nothing to choose
    if (accState.remote) { // depuis le téléphone : un identifiant « Application Web » qui renvoie à ce serveur
      const ret = `${location.origin}/oauth/google`;
      $('#gdFileRow').insertAdjacentHTML('beforebegin', `<div class="psugg-why"><b>Depuis le téléphone</b>, Google renvoie sa réponse à ton serveur. ${known ? "L'identifiant web déjà utilisé est repris : clique « Se connecter avec Google »." : `Une seule fois : dans ton projet Google, <a href="#" data-ext="https://console.cloud.google.com/auth/clients/create">Clients → Créer un client</a>, type <b>Application Web</b>, et dans <b>URI de redirection autorisés</b> colle exactement :<br><code style="user-select:all">${esc(ret)}</code><br>Crée, télécharge le fichier JSON, puis choisis-le ci-dessous.`}</div>`);
    }
    else $('#accForm [name=clientFile]').required = true;
    // the calendar needs one more step at Google the first time, even when the Drive is already connected
    if (!known || (accState.kind === 'gcal' && !accState.list.some((a) => a.type === 'gcal'))) $('#gdGuide').setAttribute('open', '');
  }
}
// Google Drive: the sign-in happens on Google's page, which answers to Cortex on this PC
// account: the one to sign in again (« Reconnecter »), with the client kept with it
// what: 'calendar' for a Google Agenda (read, and changed at the user's click), else the Drive (read only)
async function googleSignIn({ client, label, mine, account, what }) {
  const flow = await api('/api/accounts/google', { method: 'POST', body: { client, label, mine, account, what } });
  const agenda = what === 'calendar';
  const several = !agenda && what && what !== 'drive'; // the whole Google account (or a « Reconnecter » of it)
  accState.flow = flow.flowId;
  const open = () => (desktop ? desktop.openExternal(flow.url) : window.open(flow.url, '_blank', 'noopener'));
  $('#accForm').innerHTML = `<div class="ms-code"><b>Connecte-toi sur la page Google</b>
    <div class="row" style="margin-top:12px"><button type="button" class="btn-primary" id="gdOpen">Ouvrir la page Google</button><button type="button" class="link-btn" id="gdCancel">Annuler</button></div>
    <small>Choisis ton compte. Si Google affiche « Google n'a pas validé cette application », clique <b>Continuer</b> : c'est ta propre inscription. Puis ${agenda || several || account ? 'laisse toutes les cases cochées et autorise Cortex' : 'autorise Cortex à consulter ton Drive'}. Cette fenêtre se met à jour toute seule.</small></div>`;
  $('#gdOpen').onclick = open;
  $('#gdCancel').onclick = () => { api('/api/accounts/google/cancel', { method: 'POST', body: { flowId: flow.flowId } }).catch(() => {}); accState.flow = null; renderAccForm(); };
  open();
  while (accState.flow === flow.flowId) {
    await new Promise((r) => setTimeout(r, 2000));
    if (accState.flow !== flow.flowId) return;
    const st = await api('/api/accounts/google?flow=' + flow.flowId).catch(() => null);
    if (!st || st.status === 'waiting') continue;
    accState.flow = null;
    if (st.status === 'done') {
      accState.upgrade = null;
      $('#accForm').innerHTML = `<div class="ms-code"><b>Connecté${st.user ? ' : ' + esc(st.user) : ''}</b><small>${several || (st.accountIds || []).length > 1 ? `Cortex récupère ${(st.accountIds || []).length > 1 ? 'tes mails, ton agenda et ton Drive (ce que tu as laissé coché)' : 'ce que tu as laissé coché'}. Les anciennes lignes par lien iCal du même agenda peuvent être retirées.` : agenda ? 'Cortex récupère tes événements. S\'il était déjà branché par un lien iCal, ses événements ne seront montrés qu\'une fois : tu peux retirer l\'ancien lien.' : 'Cortex récupère la liste de tes fichiers Google Drive.'}</small></div>`;
      accState.list = await api('/api/accounts').catch(() => accState.list);
      renderAccounts();
      setTimeout(renderAccForm, agenda ? 12000 : 4000);
    } else {
      renderAccForm();
      if (st.status === 'error') { $('#accMsg').className = 'msg err'; $('#accMsg').textContent = st.error; }
    }
    return;
  }
}
// Outlook: show the code to type on Microsoft's page, then wait for the sign-in
async function microsoftSignIn(body) {
  const flow = await api('/api/accounts/microsoft', { method: 'POST', body: { clientId: body.clientId, label: body.label } });
  accState.flow = flow.flowId;
  const open = () => (desktop ? desktop.openExternal(flow.url) : window.open(flow.url, '_blank', 'noopener'));
  $('#accForm').innerHTML = `<div class="ms-code">Ouvre la page Microsoft et tape ce code :
    <div class="code">${esc(flow.userCode)}</div>
    <div class="row"><button type="button" class="btn-primary" id="msOpen">Ouvrir la page Microsoft</button><button type="button" class="btn-ghost small" id="msCopy">Copier le code</button><button type="button" class="link-btn" id="msCancel">Annuler</button></div>
    <small id="msWait">En attente de ta connexion sur ${esc(flow.url.replace(/^https?:\/\//, ''))}… (connecte-toi avec ton compte Outlook et accepte les autorisations)</small></div>`;
  $('#msOpen').onclick = open;
  $('#msCopy').onclick = () => navigator.clipboard.writeText(flow.userCode).then(() => toast('Code copié'));
  $('#msCancel').onclick = () => { api('/api/accounts/microsoft/cancel', { method: 'POST', body: { flowId: flow.flowId } }).catch(() => {}); accState.flow = null; renderAccForm(); };
  open();
  while (accState.flow === flow.flowId) {
    await new Promise((r) => setTimeout(r, 2000));
    if (accState.flow !== flow.flowId) return;
    const st = await api('/api/accounts/microsoft?flow=' + flow.flowId).catch(() => null);
    if (!st || st.status === 'waiting') continue;
    accState.flow = null;
    if (st.status === 'done') {
      $('#accForm').innerHTML = `<div class="ms-code"><b>Connecté${st.user ? ' : ' + esc(st.user) : ''}</b><small>Synchronisation des mails et calendriers en cours.</small></div>`;
      accState.list = await api('/api/accounts').catch(() => accState.list);
      renderAccounts();
      setTimeout(renderAccForm, 4000);
    } else if (st.status === 'error') {
      renderAccForm();
      $('#accMsg').className = 'msg err';
      $('#accMsg').textContent = st.error;
    }
    return;
  }
}
$('#accForm').addEventListener('click', (e) => {
  const sw = e.target.closest('[data-acc-switch]');
  if (sw) { e.preventDefault(); accState.kind = sw.dataset.accSwitch; accState.upgrade = null; renderAccForm(); }
});
// ---------- the same accounts on all the user's PCs (encrypted in the vault with a passphrase) ----------
async function renderShare() {
  const st = await api('/api/accounts/share').catch(() => null);
  const box = $('#accShare');
  if (!st) { box.innerHTML = ''; return; }
  secretsNote(st.encrypted !== false);
  const pass = (name, ph) => `<input type="password" name="${name}" placeholder="${ph}" autocomplete="new-password" required minlength="8">`;
  box.className = 'acc-share' + (st.unlocked ? ' ok' : st.enabled ? ' locked' : '');
  if (st.unlocked) {
    box.innerHTML = `✓ <b>Comptes partagés avec tes autres PC</b>, chiffrés par ton <b>mot de passe Cortex</b> (le même sert à ouvrir Cortex depuis ton téléphone). Ajouter ou retirer un compte ici le fait partout. <button class="link-btn" data-share="forget">Ne plus partager sur ce PC</button>`;
  } else if (st.enabled) {
    box.innerHTML = `<b>Tes comptes sont déjà configurés sur un autre PC.</b> Entre ton mot de passe Cortex pour les retrouver ici (chaque PC télécharge ensuite ses mails).
      <form data-share-form="unlock">${pass('p1', 'Mot de passe Cortex')}<button class="btn-primary small" type="submit">Retrouver mes comptes</button><span class="msg"></span></form>
      <button class="link-btn" data-share="reset">Mot de passe oublié ? Repartir des comptes de ce PC</button>`;
  } else {
    box.innerHTML = `<b>Plusieurs PC ?</b> Crée ton <b>compte Cortex</b> : un mot de passe pour retrouver ces comptes sur tes autres PC et ouvrir Cortex depuis ton téléphone. <button class="link-btn" data-share="start">Créer mon compte Cortex…</button>
      <div class="acc-share-have"><b>Tu as déjà un compte Cortex ?</b> Il est enregistré avec tes notes, et le dossier ouvert ici (« ${esc(baseName(state.vaultPath || ''))} ») n'en contient pas. Ouvre ton dossier de notes habituel : Cortex te demandera ton mot de passe. ${desktop ? '<button class="link-btn" data-share="vault">Ouvrir mon dossier de notes…</button>' : ''}</div>`;
  }
}
// what protects the passwords on this PC, said truly: Windows encrypts them; elsewhere (macOS, Linux) they are
// written unencrypted in the local data, readable by this user account only (lib/secrets.js)
function secretsNote(encrypted) {
  $('#accDataDir').textContent = encrypted ? '%USERPROFILE%\\.cortex\\data' : '~/.cortex/data';
  const el = $('#accSecrets');
  el.classList.toggle('warn', !encrypted);
  el.textContent = encrypted ? 'Mots de passe et liens privés chiffrés par Windows'
    : 'Attention : sur ce système, les mots de passe et liens privés ne sont pas chiffrés ; ils restent sur ce PC, lisibles seulement par ton compte utilisateur';
}
function shareForm(kind) {
  const box = $('#accShare');
  const pass = (name, ph) => `<input type="password" name="${name}" placeholder="${ph}" autocomplete="new-password" required minlength="12">`; // MIN_PASSPHRASE of lib/share.js
  box.innerHTML = `<b>${kind === 'reset' ? 'Nouveau mot de passe Cortex' : 'Choisis ton mot de passe Cortex'}</b> (12 caractères minimum, retiens-le : il n'est enregistré nulle part en clair). Tu le taperas une fois sur chaque PC, et pour ouvrir Cortex depuis ton téléphone.${kind === 'reset' ? ' Tes autres PC te le redemanderont.' : ''}
    <form data-share-form="${kind === 'reset' ? 'reset' : 'enable'}">${pass('p1', 'Mot de passe Cortex')}${pass('p2', 'Encore une fois')}<button class="btn-primary small" type="submit">Valider</button><button class="link-btn" type="button" data-share="cancel">Annuler</button><span class="msg"></span></form>`;
  box.querySelector('input').focus();
}
$('#accShare').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-share]');
  if (!b) return;
  const k = b.dataset.share;
  if (k === 'start') shareForm('enable');
  else if (k === 'vault') { $('#accModal').classList.add('hidden'); chooseVaultFolder(); }
  else if (k === 'reset') { if (confirm('Repartir des comptes de ce PC avec un nouveau mot de passe Cortex ?\nTes autres PC et ton téléphone te demanderont le nouveau.')) shareForm('reset'); }
  else if (k === 'cancel') renderShare();
  else if (k === 'forget' && confirm('Ne plus partager les comptes sur ce PC ?\nLes comptes restent ici ; ce PC ne suit plus les changements faits ailleurs.')) {
    await api('/api/accounts/share', { method: 'POST', body: { action: 'forget' } }).catch((err) => toastError(err));
    renderShare();
  }
});
$('#accShare').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target.closest('[data-share-form]');
  const action = f.dataset.shareForm;
  const msg = f.querySelector('.msg');
  const p1 = f.elements.p1.value;
  if (f.elements.p2 && f.elements.p2.value !== p1) { msg.className = 'msg err'; msg.textContent = 'Les deux mots de passe ne sont pas identiques'; return; }
  msg.className = 'msg';
  msg.textContent = action === 'unlock' ? 'Vérification…' : 'Chiffrement…';
  f.querySelectorAll('button, input').forEach((x) => { x.disabled = true; });
  try {
    await api('/api/accounts/share', { method: 'POST', body: { action, passphrase: p1 } });
    toast(action === 'unlock' ? 'Comptes retrouvés : synchronisation en cours' : 'Compte Cortex prêt : comptes partagés avec tes autres PC');
    accState.list = await api('/api/accounts').catch(() => accState.list);
    renderAccounts();
    renderShare();
  } catch (err) {
    f.querySelectorAll('button, input').forEach((x) => { x.disabled = false; });
    msg.className = 'msg err';
    msg.textContent = err.message;
  }
});

async function openAccounts() {
  $('#accModal').classList.remove('hidden');
  renderShare();
  // ouverte depuis un autre appareil (le téléphone, sur le serveur) : Google y renvoie au serveur (identifiant web)
  if (accState.remote === undefined) accState.remote = await api('/api/remote').then((r) => Boolean(r.remote)).catch(() => false);
  accState.list = await api('/api/accounts').catch(() => []);
  renderAccounts();
  renderAccForm();
}
$('#actAccounts').addEventListener('click', openAccounts);
$('#accAddOpen').addEventListener('click', () => { $('#accAdd').classList.add('open'); $('#accAdd').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
// le téléphone (« Ce que voit Cortex » → Ajouter ou reconnecter un compte) ouvre la page complète sur les comptes
if (location.hash === '#comptes') { history.replaceState(null, '', location.pathname); setTimeout(openAccounts, 300); }
$('#accTypes').addEventListener('click', (e) => { const b = e.target.closest('[data-acc]'); if (b) { accState.kind = b.dataset.acc; accState.upgrade = null; renderAccForm(); } });
$('#accForm').addEventListener('click', (e) => {
  const a = e.target.closest('[data-ext]');
  if (!a) return;
  e.preventDefault();
  if (desktop) desktop.openExternal(a.dataset.ext); else window.open(a.dataset.ext, '_blank', 'noopener');
});
$('#accForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData($('#accForm'));
  const body = { type: ACC_FORMS[accState.kind].type };
  for (const [k, v] of form) body[k] = String(v);
  const btn = $('#accForm [type=submit]');
  btn.disabled = true;
  $('#accMsg').className = 'msg';
  $('#accMsg').textContent = 'Vérification…';
  if (body.type === 'microsoft') {
    try { await microsoftSignIn(body); } catch (err) { btn.disabled = false; $('#accMsg').className = 'msg err'; $('#accMsg').textContent = err.message; }
    return;
  }
  if (body.type === 'google') {
    try {
      const file = form.get('clientFile'); // read here, sent once to Cortex on this PC, which keeps it encrypted
      if (file && file.size > 100 * 1024) throw new Error('Ce fichier est trop gros pour être celui de Google : choisis le JSON téléchargé à la création du client.');
      const what = accState.kind === 'gall' ? form.getAll('part').join(',') : ACC_FORMS[accState.kind].what;
      if (accState.kind === 'gall' && !what) throw new Error('Coche au moins une case : mails, agenda ou Drive.');
      const account = accState.kind === 'gall' && accState.upgrade ? accState.upgrade : undefined; // « Mettre à jour » : that address
      await googleSignIn({ client: file && file.size ? await file.text() : '', label: accState.kind === 'gall' ? undefined : body.label, mine: form.has('mine'), what, account });
    } catch (err) { btn.disabled = false; $('#accMsg').className = 'msg err'; $('#accMsg').textContent = err.message; }
    return;
  }
  try {
    await api('/api/accounts', { method: 'POST', body });
    $('#accMsg').className = 'msg ok';
    $('#accMsg').textContent = 'Ajouté ! Synchronisation en cours.';
    accState.list = await api('/api/accounts');
    renderAccounts();
    setTimeout(renderAccForm, 1500); // the password field is cleared
  } catch (err) {
    $('#accMsg').className = 'msg err';
    $('#accMsg').textContent = err.message;
  } finally { btn.disabled = false; }
});
$('#accList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-aact]');
  if (!b) return;
  b.closest('details')?.removeAttribute('open'); // the ⋯ menu closes
  const id = b.dataset.aid || b.closest('[data-aid]').dataset.aid;
  const a = accState.list.find((x) => x.id === id);
  const ids = (b.dataset.ids || '').split(',').filter(Boolean);
  if (b.dataset.aact === 'syncall') { for (const x of ids) await api('/api/accounts/sync', { method: 'POST', body: { id: x } }).catch((err) => toastError(err)); return; }
  if (b.dataset.aact === 'gadd') return upgradeAccount(id, b.dataset.part); // one part more for that Google address
  if (b.dataset.aact === 'removeall') {
    const who = accState.list.find((x) => ids.includes(x.id))?.user || '';
    if (!confirm(`Retirer ${who} de Cortex ?\nSes mails, son agenda et la liste de son Drive sont effacés de Cortex (rien n'est touché chez Google).`)) return;
    for (const x of ids) await api('/api/accounts?id=' + encodeURIComponent(x), { method: 'DELETE' }).catch((err) => toastError(err));
    accState.list = await api('/api/accounts').catch(() => []);
    return renderAccounts();
  }
  if (b.dataset.aact === 'sync') await api('/api/accounts/sync', { method: 'POST', body: { id } }).catch((err) => toastError(err));
  else if (b.dataset.aact === 'reconnect') reconnectAccount(id); // Google or Microsoft ended the access
  else if (b.dataset.aact === 'upgrade') upgradeAccount(id); // more parts of that Google address
  else if (b.dataset.aact === 'renew') renewAccount(id); // a new app password or link
  else if (confirm(a?.type === 'google' ? `Retirer « ${a.label} » ?\nLa liste de ses fichiers est effacée de Cortex (rien n'est touché dans Google Drive).`
    : `Retirer « ${a?.label} » ?\nSes mails / événements sont effacés de Cortex (rien n'est touché sur ${a?.type === 'gmail' ? 'Gmail' : 'l\'agenda'}).`)) {
    await api('/api/accounts?id=' + encodeURIComponent(id), { method: 'DELETE' }).catch((err) => toastError(err));
    accState.list = await api('/api/accounts').catch(() => []);
    renderAccounts();
  }
});
$('#accModal').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#accModal').classList.add('hidden'); });
$('#accModal').addEventListener('click', (e) => { if (e.target.id === 'accModal') $('#accModal').classList.add('hidden'); });
function onAccountsEvent(list) {
  accState.list = list || [];
  if (!$('#accModal').classList.contains('hidden')) renderAccounts();
  renderHealth();
  calEvents.at = 0; calSchool.at = 0; // new events (a test, the school holidays): the journal reloads its month
  if (!$('#viewJournal').classList.contains('hidden')) renderJournal();
}

// ---------- accounts that need the user (public/errors.js troubles): a dot on « Comptes », a line on the home page ----------
function renderHealth() {
  const list = CortexErrors.troubles(accState.list);
  const btn = $('#actAccounts');
  btn.classList.toggle('alert', list.length > 0);
  btn.title = list.length ? `Comptes : ${list.length > 1 ? `${list.length} comptes ont besoin de toi` : 'un compte a besoin de toi'}` : 'Comptes : mails et agendas';
  if (list.length) btn.setAttribute('aria-label', btn.title); else btn.removeAttribute('aria-label');
  window.Dashboard?.health(list);
}
// Google or Microsoft ended Cortex's access: the same sign-in again, in the Accounts window
// « Mettre à jour » on a Google address: the Google form, to add its mails, its agenda or its Drive in one sign-in
// part: the one asked (« ＋ Ajouter l'agenda ») : straight to Google's page when the Google client is already known
async function upgradeAccount(id, part) {
  if ($('#accModal').classList.contains('hidden')) await openAccounts();
  const a = accState.list.find((x) => x.id === id);
  if (!a) return;
  accState.kind = 'gall';
  accState.upgrade = id;
  $('#accAdd').classList.add('open');
  renderAccForm();
  if (part) $$('#accForm [name=part]').forEach((c) => { c.checked = c.value === part; });
  $('#accForm').scrollIntoView({ block: 'nearest' });
  if (part && $('#gdFileRow')?.classList.contains('hidden')) {
    googleSignIn({ account: id, what: part }).catch((err) => { renderAccForm(); $('#accMsg').className = 'msg err'; $('#accMsg').textContent = err.message; });
  }
}
async function reconnectAccount(id) {
  if ($('#accModal').classList.contains('hidden')) await openAccounts();
  $('#accAdd').classList.add('open'); // the sign-in shows there
  const a = accState.list.find((x) => x.id === id);
  if (!a) return;
  const failed = (err) => { renderAccForm(); $('#accMsg').className = 'msg err'; $('#accMsg').textContent = err.message; };
  if (a.type === 'outlook') {
    accState.kind = 'outlook';
    renderAccForm();
    $('#accForm').scrollIntoView({ block: 'nearest' });
    const s = await api('/api/accounts/settings').catch(() => ({}));
    if (s.msClientId) microsoftSignIn({ clientId: s.msClientId, label: a.label }).catch(failed); // else the form asks for the app id
    return;
  }
  // the file chosen the first time is kept with the account: not asked again
  // one sign-in brings back every part of that Google address (mails, agenda, Drive)
  accState.kind = 'gall';
  renderAccForm();
  $('#accForm').scrollIntoView({ block: 'nearest' });
  googleSignIn({ account: id, what: a.type === 'gcal' ? 'calendar' : a.type === 'gmail' ? 'mail' : undefined }).catch(failed);
}
// a new app password (Gmail, iCloud) or link (iCal) for an account whose old one is refused
async function renewAccount(id) {
  const a = accState.list.find((x) => x.id === id);
  if (!a || !a.renewable) return;
  const url = a.renewable === 'url';
  const value = await askText({
    title: url ? `Nouveau lien pour « ${a.label} »` : `Nouveau mot de passe pour « ${a.label} »`,
    label: url ? 'Lien de l\'agenda (iCal)' : a.type === 'gmail' ? `Mot de passe d'application de ${a.user || 'ce compte'}` : `Mot de passe pour app de ${a.user || 'ce compte'}`,
    hint: url ? 'Copie le lien secret au format iCal depuis les réglages de ton agenda.'
      : a.type === 'gmail' ? 'Crée-le sur ton compte Google → Sécurité → Mots de passe des applications (16 lettres). Pas ton mot de passe Google habituel.'
        : 'Crée-le sur ton compte Apple → Connexion et sécurité → Mots de passe pour app.',
    placeholder: url ? 'https://…/basic.ics' : a.type === 'gmail' ? 'abcd efgh ijkl mnop' : 'abcd-efgh-ijkl-mnop',
    ok: 'Vérifier et enregistrer', type: url ? 'url' : 'password',
  });
  if (!value) return;
  toast('Vérification…', 8000);
  try {
    await api('/api/accounts/renew', { method: 'POST', body: { id, value } });
    toast(`« ${a.label} » est réparé : synchronisation en cours.`, 4000);
  } catch (e) { toast(CortexErrors.explain(e, { where: 'page' }).message, 6000, { label: 'Recommencer', run: () => renewAccount(id) }); } // typed again
}
