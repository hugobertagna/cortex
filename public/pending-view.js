// « À valider » (docs/refonte/DESIGN.md) : ce que l'assistant a préparé (mail, rangement, agenda, note), ce que Cortex a
// trouvé dans les mails, et ce qu'il propose de retenir. Une carte à la fois (public/pile.js), la même sur l'écran du PC
// (public/app/pending.js), la page du téléphone (public/m/spend.js) et la conversation de l'assistant sur le PC
// (public/app/actions.js, avec ses réservations et ses connexions) ; partagée avec les tests par require. Rien ne part,
// ne change ni ne s'écrit sans le clic de sa carte ; un mail laisse cinq secondes pour se raviser. Tout est échappé.
(function (root) {
  'use strict';
  const { icon } = typeof module === 'object' && module.exports ? require('./icons') : root.CortexIcons;
  const SendSeen = typeof module === 'object' && module.exports ? require('./send-seen') : root.CortexSendSeen;
  const Desk = typeof module === 'object' && module.exports ? require('./desk-link') : root.CortexDesk;
  const LIMITS = { send: 5, tick: 1000, rule: 6000 }; // secondes pour annuler un mail ; rule : ms données à la boîte pour ranger, avant de rendre la main
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TIDY = { read: 'Marquer comme lus', archive: 'Archiver', trash: 'Mettre à la corbeille' };
  const nameOf = (from) => String(from || '').replace(/<[^>]*>/, '').replace(/"/g, '').trim() || String(from || '');
  const day = (iso, o) => new Date(iso).toLocaleDateString('fr-FR', o);
  const whenOf = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '');
  const size = (n) => (n >= 1048576 ? `${(n / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo` : `${Math.max(1, Math.round((n || 0) / 1024))} Ko`);
  const localInput = (iso) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
  const foundWhen = (c) => {
    const long = { weekday: 'long', day: 'numeric', month: 'long' };
    if (c.type === 'task') return c.due ? 'avant le ' + day(c.due + 'T12:00:00', long) : 'sans date';
    if (c.allDay) return day(c.start + 'T12:00:00', long) + ', pas d\'heure dans le mail (9 h par défaut)';
    return whenOf(c.start) + (c.end ? ' à ' + new Date(c.end).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
  };

  // ---------- ce qui attend, dans l'ordre : mails, agenda, notes, profil ----------
  const GROUPS = { mail: 'Mails', agenda: 'Agenda', note: 'Notes', profile: 'Profil' };
  const KIND = {
    mail: ['mail', 'mail', 'Mail'], mail_tidy: ['mail', 'archive', 'Rangement de ta boîte'], event: ['agenda', 'cal', 'Rendez-vous'],
    event_update: ['agenda', 'cal', 'Rendez-vous à modifier'], event_delete: ['agenda', 'cal', 'Rendez-vous à supprimer'], note: ['note', 'note', 'Note'],
    note_add: ['note', 'note', 'Ajout à une note'], task: ['agenda', 'check', 'Tâche'],
  };
  const WEB = { web_booking: ['web', 'globe', 'Réservation'], web_cancel: ['web', 'globe', 'Réservation à annuler'], site_login: ['web', 'lock', 'Connexion'] };
  // chat : les cartes d'une conversation, dans son ordre, un mail qui part tout seul d'abord
  // rule : un expéditeur à ranger à part (lib/mail-rules.js) ; rule.asked : demandé depuis un mail, donc rien à ignorer
  function items({ actions = [], found = [], writable = [], chosen = null, profile = [], rule = null, chat = false }) {
    const out = [];
    for (const a of actions) {
      if (!KIND[a.type] && !(chat && WEB[a.type])) continue; // une réservation, un site : dans leur conversation seulement
      const [group, ic, kind] = KIND[a.type] || WEB[a.type];
      const label = a.type === 'mail_tidy' ? `${TIDY[a.op]} : ${a.items.length} mail${a.items.length > 1 ? 's' : ''}` : a.subject || a.title || a.current?.title || a.what || a.site || kind;
      out.push({ key: 'a:' + a.id, group, icon: ic, label, sub: a.type === 'mail' && a.reply ? 'Réponse' : kind, a });
    }
    if (rule) out.push({ key: `r:${rule.box}:${rule.domains.join()}`, group: 'mail', icon: 'folder', label: `${rule.who} : ranger à part ?`, sub: `${rule.count} mail${rule.count > 1 ? 's' : ''} en un mois`, r: rule });
    for (const c of found) out.push({ key: 'f:' + c.id, group: 'agenda', icon: c.type === 'task' ? 'check' : 'cal', label: c.title || c.text, sub: c.type === 'task' ? 'Tâche trouvée dans un mail' : 'Rendez-vous trouvé dans un mail', c, writable: c.type === 'event' && !chosen && writable.length > 1 ? writable : [] });
    for (const s of profile) out.push({ key: 'p:' + s.id, group: 'profile', icon: 'user', label: s.fact, sub: s.remove ? 'À retirer de ton profil' : s.replaces ? 'À corriger dans ton profil' : 'À retenir sur toi', s });
    if (chat) return out.sort((x, y) => Boolean(y.a.autoAt) - Boolean(x.a.autoAt));
    const order = Object.keys(GROUPS);
    return out.sort((x, y) => order.indexOf(x.group) - order.indexOf(y.group)); // tri stable : l'ordre reçu, dans chaque groupe
  }

  /** Les questions sur l'argent d'après GET /api/pending (lib/pending.js), celles qu'on ne peut plus relire comprises : le même nombre partout */
  const money = (d) => ['spending', 'tricount', 'bank', 'lots', 'held'].reduce((n, k) => n + (d?.[k] || 0), 0);
  /** Une source de l'argent ne se lit pas (down) : pourquoi, et le bouton qui répare (data-pv-fix : money, bank ou retry) */
  const downHtml = (d) => (d?.down ? `<div class="c-say bad" role="alert">${icon('warn')}<div class="c-grow">${esc(d.down.text)}</div><button type="button" class="c-b" data-pv-fix="${esc(d.down.act)}">${esc(d.down.label)}</button></div>` : '');
  /** À la place de la carte, quand rien ne peut être répondu */
  const downEmpty = (d) => `<div class="c-void">${icon('warn')}<b>${money(d) ? `${money(d)} question${money(d) > 1 ? 's' : ''} sur ton argent ${money(d) > 1 ? 'attendent' : 'attend'}` : 'Tes questions sur ton argent ne se lisent pas'}</b><p>Rien n'est perdu : tout revient dès que Cortex peut relire.</p></div>`;

  // ---------- les cartes ----------
  const say = (html, cls = '') => `<div class="c-say${cls}" role="note">${icon('warn')}<div class="c-grow">${html}</div></div>`;
  const head = (title, sub, more = '') => `<div class="pv-head"><div class="c-grow"><b class="pv-name">${esc(title)}</b><div class="pv-sub">${sub}</div></div>${more}</div>`;
  const field = (label, name, value, attrs = '') => `<label class="c-fld">${label}<input class="c-in" name="${name}" value="${esc(value ?? '')}" ${attrs}></label>`;
  const EDIT = '<button type="button" class="c-b" data-pv="edit" aria-expanded="false">Modifier</button>';
  const COPY = '<button type="button" class="c-b" data-pv="copy">Copier</button>';
  const main = (text, cls = 'main', attrs = '') => `<button type="button" class="c-b ${cls}" data-main ${attrs}>${text}</button>`;
  // en bas : Ignorer à gauche, le geste principal à droite ; tout le reste derrière « Plus » (more)
  const foot = (rest, skip = 'Ignorer', more = '') => `<div data-pile-say></div>${more ? `<div class="pv-more" hidden>${more}</div>` : ''}<div class="pv-acts"><button type="button" class="c-b text" data-skip>${skip}</button><span class="c-grow"></span>${more ? '<button type="button" class="c-b text" data-pv="more" aria-expanded="false">Plus</button>' : ''}${rest}</div>`;
  const form = (it, inside) => `<form class="pv-card" data-pv-kind="${it.a ? it.a.type : it.c ? 'found' : it.r ? 'rule' : 'profile'}" autocomplete="off">${inside}</form>`;
  const unknownBox = (list) => `<label class="c-say pv-known" data-unknown>${icon('warn')}<span class="c-grow"><b>Première fois que tu écris à ${esc(list.join(', '))}.</b> Vérifie l'adresse, puis coche.</span><input type="checkbox" class="c-ck" name="known" aria-label="Adresse vérifiée"></label>`;

  function mailCard(a, chat) {
    const who = `${a.reply ? 'Réponse à' : 'À'} <span data-show="to">${esc(a.to)}</span>${a.cc ? `, copie à <span data-show="cc">${esc(a.cc)}</span>` : ''}${a.from ? `, depuis ${esc(a.from)}` : ''}`;
    const unknown = a.unknown || [];
    return `${head(a.subject || 'Sans objet', who, chat)}
      ${a.reply ? `<p class="pv-why">En réponse à ${esc(a.reply.from)}, « ${esc(a.reply.subject)} » (cité sous ton texte)</p>` : ''}
      ${unknown.length ? unknownBox(unknown) : ''}${a.blocked ? say(esc(a.blocked), ' bad') : ''}${a.autoError ? say(`<b>L'envoi a échoué.</b> ${esc(a.autoError)}`, ' bad') : ''}${a.autoAt ? say(SendSeen.leavesHtml(a)) : a.autoLate ? say(SendSeen.LATE) : ''}
      <div class="c-quote" data-view>${esc(a.body)}</div>
      <div class="pv-edit" hidden>${field('À', 'to', a.to, 'inputmode="email"')}${a.cc ? field('Copie', 'cc', a.cc, 'inputmode="email"') : ''}${field('Objet', 'subject', a.subject)}
        <label class="c-fld">Texte<textarea class="c-in" name="body" rows="8">${esc(a.body)}</textarea></label></div>
      ${a.files?.length ? `<div class="c-facts">${a.files.map((f) => `<span class="c-fact fixed">${icon('clip')}<span>${esc(f.name)}, ${size(f.size)}</span></span>`).join('')}</div>` : ''}
      ${a.autoAt ? foot(`<button type="button" class="c-b main" data-pv="hold" data-mail="${esc(a.id)}">Annuler l'envoi</button>`)
    : foot(a.canSend ? main('Envoyer', 'main', unknown.length ? 'disabled' : '') : '<button type="button" class="c-b main" data-pv="copy">Copier</button>', 'Ignorer', `${EDIT}${a.canSend ? `<button type="button" class="c-b" data-pile-act="draft">Brouillon</button>${COPY}` : ''}`)}`;
  }
  // la page de Google, préremplie : rien à voir avec un agenda branché, son nom le dit
  const WEBCAL = (a, cls) => (a.google ? `<a class="${cls}" href="${esc(a.google)}" target="_blank" rel="noopener">Ouvrir Google Agenda sur le web</a>` : '');
  const eventWhen = (a) => (a.allDay ? `${day(a.start, { weekday: 'long', day: 'numeric', month: 'long' })}${new Date(a.end) - new Date(a.start) > 90e6 ? ` au ${day(new Date(new Date(a.end) - 6e4), { weekday: 'long', day: 'numeric', month: 'long' })}` : ''}, toute la journée` : whenOf(a.start));
  // « tous les mardis » : Cortex n'écrit qu'une fois, la carte le dit
  const once = (a) => (a.once ? `<p class="pv-why">${esc(a.once)}</p>` : '');
  function eventCard(a, chat) {
    const [first, ...others] = a.targets || [];
    const to = (t) => `data-acct="${esc(t.id)}" data-cal="${esc(t.calendarId || '')}"`;
    return `${head(a.title, esc(eventWhen(a)), chat)}${a.place || a.notes ? `<p class="pv-text">${[a.place, a.notes].filter(Boolean).map(esc).join('<br>')}</p>` : ''}${once(a)}
      ${first ? '' : say('<b>Aucun agenda où écrire.</b> Ajoute-le par Google Agenda ou par le fichier .ics.')}
      ${foot(first ? main(`Ajouter à ${esc(first.label)}`, 'main', to(first)) : WEBCAL(a, 'c-b main'), 'Ignorer', `${others.map((t) => `<button type="button" class="c-b" data-pile-act="cal" ${to(t)}>Ajouter à ${esc(t.label)}</button>`).join('')}${first ? WEBCAL(a, 'c-b') : ''}<button type="button" class="c-b" data-pv="ics">Fichier .ics</button>`)}`;
  }
  // tout ce qui change, l'ancien et le nouveau
  function changes(a) {
    const now = a.current;
    const row = (label, from, to) => (to === undefined || to === from ? '' : `<div class="pv-change"><span>${label}</span><s class="c-old">${esc(from || 'rien')}</s><b>${esc(to || 'rien')}</b></div>`);
    return row('Titre', now.title, a.title) + row('Début', whenOf(now.start), a.start && whenOf(a.start)) + row('Fin', whenOf(now.end), a.end && whenOf(a.end))
      + row('Lieu', now.place, a.place) + (a.notes !== undefined ? row('Notes', 'celles d\'avant', a.notes) : '');
  }
  function changeCard(a, chat) {
    const del = a.type === 'event_delete';
    const now = a.current;
    const once = now.recurring && !a.blocked;
    return `${head(now.title, `${esc(whenOf(now.start))}${now.calendar ? `, agenda « ${esc(now.calendar)} »` : ''}`, chat)}${del ? '' : changes(a)}
      ${once ? '<p class="pv-why">Il se répète : seule cette fois change, pas les autres.</p>' : ''}${a.blocked ? say(esc(a.blocked), ' bad') : ''}
      ${foot(a.blocked ? '' : main(`${del ? 'Supprimer' : 'Modifier'}${once ? ' cette fois' : ''}`, del ? 'danger' : 'main'))}`;
  }
  function noteCard(a, chat) {
    const where = a.folder ? `dans ${esc(a.folder.split('/').join(', '))}${a.newFolder ? ' (nouveau dossier)' : ''}` : 'dans ton dossier de notes';
    return `${head(a.title, `Note ${where}`, chat)}
      <div class="c-quote pv-note" data-view tabindex="0" aria-label="Texte de la note">${esc(a.body)}</div>
      <div class="pv-edit" hidden>${field('Nom de la note', 'title', a.title)}${field('Dossier', 'folder', a.folder, 'placeholder="Vide : à la racine du dossier de notes"')}
        <label class="c-fld">Texte<textarea class="c-in" name="body" rows="9">${esc(a.body)}</textarea></label></div>
      ${a.renamed ? `<p class="pv-why">Une note porte déjà ce nom : celle-ci s'appellera « ${esc(a.target.split('/').pop())} », l'autre ne change pas.</p>` : ''}
      ${foot(main('Enregistrer'), 'Ignorer', `${EDIT}${COPY}`)}`;
  }
  // un ajout à la fin d'une note, une tâche : ce que l'assistant n'a pas osé écrire sans ton oui (lib/direct.js)
  function addCard(a, chat) {
    return `${head(a.title, 'Ajouter à la fin de cette note', chat)}<div class="c-quote pv-note" data-view tabindex="0" aria-label="Texte à ajouter">${esc(a.body)}</div>
      <div class="pv-edit" hidden><label class="c-fld">Texte<textarea class="c-in" name="body" rows="6">${esc(a.body)}</textarea></label></div>${foot(main('Ajouter'), 'Ignorer', `${EDIT}${COPY}`)}`;
  }
  function taskCard(a, chat) {
    return `${head(a.text, `Tâche${a.due ? `, pour ${esc(day(a.due + 'T12:00:00', { weekday: 'long', day: 'numeric', month: 'long' }))}` : ''}`, chat)}${once(a)}
      <div class="pv-edit" hidden>${field('Tâche', 'text', a.text)}${field('Pour quand', 'due', a.due, 'type="date"')}</div>${foot(main('Ajouter'), 'Ignorer', EDIT)}`;
  }
  function tidyCard(a, chat) {
    return `${head(`${TIDY[a.op]} : ${a.items.length} mail${a.items.length > 1 ? 's' : ''}`, 'Décoche ceux à laisser', chat)}
      <div class="pv-list">${a.items.map((it) => `<label><input type="checkbox" class="c-ck" data-mid="${esc(it.id)}" checked><span class="c-grow"><b>${esc(nameOf(it.from))}</b> ${esc(it.subject)}</span><time>${esc(day(it.date, { day: 'numeric', month: 'short' }))}</time></label>`).join('')}</div>
      ${a.op === 'trash' ? '<p class="pv-why">La corbeille de ta boîte mail garde ces mails 30 jours.</p>' : ''}${a.blocked ? say(esc(a.blocked), ' bad') : ''}
      ${foot(a.blocked ? '' : main(TIDY[a.op], a.op === 'trash' ? 'danger' : 'main'))}`;
  }
  // le navigateur du serveur : une réservation à valider, un site où te connecter toi-même ; ensuite l'assistant reprend
  function bookingCard(a) {
    const off = a.type === 'web_cancel';
    return `${head(a.what, `${off ? 'Annuler la réservation' : 'Réservation'}, ${esc(a.site)}, ${esc(whenOf(a.when))}`)}${a.details ? `<div class="c-quote">${esc(a.details)}</div>` : ''}${a.fee ? say(`Frais d'annulation : <b>${esc(String(a.fee).replace('.', ','))} €</b>`) : ''}${a.event ? `<p class="pv-why">« ${esc(a.event.title)} » s'en va aussi de ton agenda.</p>` : ''}${off ? '' : '<p class="pv-why">Confirmée, elle ira aussi dans ton agenda.</p>'}
      ${a.url ? `<div class="c-facts"><a class="c-fact" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${icon('link')}<span>Voir la page</span></a></div>` : ''}
      ${foot(off ? main('Oui, annule', 'danger') : main('Oui, réserve'))}`;
  }
  function loginCard(a) {
    const what = { code: 'tape le code reçu', look: 'regarde l\'écran' }[a.need] || 'connecte-toi';
    return `${head(`${a.site} : ${what} pour que je continue`, [a.reason, Desk.host(a)].filter(Boolean).map(esc).join(', ') || 'Connexion à un site')}
      <p class="pv-why">Je ne tape jamais tes mots de passe. Sur l'écran du serveur, clique « C'est fait » quand tu as fini : je reprends tout seul.</p>
      ${foot(`${main('C\'est fait', '')}<a class="c-b main" data-desk href="${esc(Desk.href(a, '', { pc: true }))}">${esc(Desk.label(a))}</a>`)}`;
  }
  function foundCard({ c, writable }) {
    const start = c.type === 'event' && (c.allDay ? c.start + 'T09:00' : localInput(c.start));
    const end = c.type === 'event' && (c.allDay ? c.start + 'T10:00' : c.end ? localInput(c.end) : '');
    return `${head(c.title || c.text, `${esc(foundWhen(c))}${c.place ? `, ${esc(c.place)}` : ''}`, c.mailId ? `<button type="button" class="c-b text" data-note="${esc(c.mailId)}">Voir le mail</button>` : '')}
      ${c.subject ? `<p class="pv-why">Trouvé dans le mail « ${esc(c.subject)} »</p>` : ''}${c.why ? say(esc(c.why)) : ''}
      <div class="pv-edit" hidden>${c.type === 'task' ? field('Tâche', 'text', c.text) + field('Pour quand', 'due', c.due, 'type="date"')
    : field('Titre', 'title', c.title) + field('Début', 'start', start, 'type="datetime-local"') + field('Fin', 'end', end, 'type="datetime-local"') + field('Lieu', 'place', c.place)}</div>
      ${writable.length ? `<label class="c-fld">Agenda<select class="c-in" name="calendar">${writable.map((w, i) => `<option value="${i}">${esc(w.label === w.of ? w.label : `${w.label} (${w.of})`)}</option>`).join('')}</select></label>` : ''}
      ${foot(`${EDIT}${main(c.type === 'task' ? 'Ajouter à mes tâches' : 'Ajouter à mon agenda')}`)}`;
  }
  function profileCard({ s }) {
    const where = `${s.fiche ? `fiche ${esc(s.fiche.slice(4))}` : 'ton profil'}${s.section ? `, ${esc(s.section)}` : ''}`;
    if (s.remove) return `${head('Retirer cette ligne ?', where)}<div class="c-quote c-old">${esc(s.fact)}</div>${s.reason ? `<p class="pv-why">${esc(s.reason)}</p>` : ''}${foot(main('Retirer'), 'Garder')}`;
    return `${head(s.fact, `${s.replaces ? 'Correction pour' : 'À ajouter à'} ${where}`)}${s.replaces ? `<div class="pv-change"><span>Remplace</span><s class="c-old">${esc(s.replaces)}</s></div>` : ''}
      ${s.reason ? `<p class="pv-why">${esc(s.reason)}</p>` : ''}<div class="pv-edit" hidden>${field('À retenir', 'fact', s.fact)}</div>
      ${foot(`${EDIT}${main(s.replaces ? 'Remplacer' : 'Ajouter')}`)}`;
  }
  // les mails d'un expéditeur, et les prochains, dans un dossier de sa boîte ; ce qui n'y ira pas est dit
  const ruleTitle = (r) => (r.asked || r.count < 2 ? `Ranger à part les mails de ${r.who} ?` : `${r.who} t'a écrit ${r.count} fois ce mois-ci. ${r.exists ? 'Tout ranger au même endroit ?' : 'Les ranger à part ?'}`);
  function ruleCard({ r }) {
    const n = (x) => `${x} mail${x > 1 ? 's' : ''}`;
    const them = r.domains.length > 1 ? `${r.domains.slice(0, -1).join(', ')} et ${r.domains.at(-1)}` : r.domains[0];
    return `${head(ruleTitle(r), `${esc(them)}, dans ${esc(r.boxLabel)}`)}
      ${field(r.exists ? 'Dossier (tu l\'as déjà)' : 'Nom du dossier', 'folder', r.folder, 'maxlength="40"')}
      <div class="pv-ex"><p>${r.here ? `<b>${n(r.here)} déjà là</b>${r.examples.length ? ', par exemple :' : ''}` : 'Aucun mail à déplacer : seuls les prochains iront dans ce dossier.'}</p>${r.here && r.examples.length ? `<ul>${r.examples.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>
      <p class="pv-why">Restent dans ta boîte de réception : les codes de connexion, les alertes de sécurité, les réponses à tes mails, ceux dont une carte attend ton accord, et tout mail dont l'expéditeur n'est pas prouvé. Rien n'est supprimé ni marqué comme lu.</p>
      ${foot(main('Ranger, et les prochains aussi'), r.asked ? 'Fermer' : 'Ignorer')}`;
  }
  // opts.chat : « La conversation »
  function cardHtml(it, opts = {}) {
    if (it.c) return form(it, foundCard(it));
    if (it.s) return form(it, profileCard(it));
    if (it.r) return form(it, ruleCard(it));
    const chat = opts.chat ? '<button type="button" class="c-b text" data-pv="chat">La conversation</button>' : '';
    const make = { mail: mailCard, mail_tidy: tidyCard, event: eventCard, event_update: changeCard, event_delete: changeCard, note: noteCard, note_add: addCard, task: taskCard, web_booking: bookingCard, web_cancel: bookingCard, site_login: loginCard }[it.a.type];
    return form(it, make(it.a, chat));
  }

  // ---------- les gestes ----------
  // h : { post(chemin, corps), get(chemin), say(erreur), hint, empty, onShow(it), onDone(it, dit | null), reload(),
  //   openChat(a), changed(quoi, réponse), resume(texte) : l'assistant reprend, close() : la fenêtre d'une carte demandée }
  function pile(box, h) {
    let now = null;
    let keys = new Set(); // ce qui attend encore : un mail dont la carte n'y est plus ne part pas
    const val = (el, n) => el.querySelector(`[name="${n}"]`)?.value;
    const tell = async (run) => { try { return await run(); } catch (e) { if (e.status === 404) h.reload?.(); throw Object.assign(new Error(h.say(e)), { status: e.status, data: e.data }); } };
    const done = (it, said, line, undo) => { h.onDone?.(it, line); h.reload?.(); return { said, undo }; };

    // « Part dans 4 s » : rien ne part si on annule, ou si la carte n'est plus à l'écran
    function countdown(el, b, key) {
      return new Promise((resolve) => {
        let left = LIMITS.send;
        const stop = root.document.createElement('button');
        stop.type = 'button'; stop.className = 'c-b'; stop.textContent = 'Annuler'; stop.dataset.pvStop = '';
        const had = el.contains(root.document.activeElement);
        b.before(stop);
        el.querySelector('.pv-acts').classList.add('wait'); // le reste revient si on annule
        if (had) stop.focus();
        const end = (go) => { clearInterval(timer); stop.remove(); el.querySelector('.pv-acts').classList.remove('wait'); b.textContent = go ? 'Envoi…' : 'Envoyer'; resolve(go); };
        const show = () => { b.textContent = `Part dans ${left} s`; };
        const timer = setInterval(() => {
          if (!el.isConnected || !el.getClientRects().length || !keys.has(key)) return end(false);
          if (--left <= 0) return end(true);
          show();
        }, LIMITS.tick);
        stop.addEventListener('click', () => end(false));
        show();
      });
    }
    async function sendMail(it, el, b) {
      const body = { id: it.a.id, to: val(el, 'to'), cc: val(el, 'cc'), subject: val(el, 'subject'), body: val(el, 'body'), confirmUnknown: Boolean(el.querySelector('[name="known"]')?.checked) };
      if (!await countdown(el, b, it.key)) return false;
      try {
        const r = await tell(() => h.post('/api/actions/send', body));
        return done(it, `Mail envoyé à ${r.to}`, 'Envoyé');
      } catch (e) {
        b.textContent = 'Réessayer';
        if (e.data?.unknown?.length) { el.querySelector('[data-unknown]')?.remove(); el.querySelector('.pv-head').insertAdjacentHTML('afterend', unknownBox(e.data.unknown)); b.textContent = 'Envoyer'; }
        throw e;
      }
    }
    const event = async (it, b) => {
      try {
        await tell(() => h.post('/api/actions/event', { id: it.a.id, accountId: b.dataset.acct, calendarId: b.dataset.cal || undefined, anyway: b.pvAnyway }));
      } catch (e) {
        const dup = e.data?.dup; // déjà dans un agenda : la carte dit lequel, le même bouton l'ajoute quand même
        if (dup) { b.pvAnyway = { uid: dup.uid, start: dup.start }; b.textContent = 'Ajouter quand même'; }
        throw e;
      }
      const line = { event: 'Ajouté', event_update: 'Modifié', event_delete: 'Supprimé' }[it.a.type];
      return done(it, `« ${it.label} » : ${{ event: 'dans ton agenda', event_update: 'modifié', event_delete: 'supprimé de ton agenda' }[it.a.type]}`, line);
    };
    async function run(it, { el, button }) {
      const b = button || el.querySelector('[data-main]');
      if (it.c) {
        const inputs = [...el.querySelectorAll('.pv-edit input')];
        // tout ou rien : un début changé part avec sa fin, telles qu'elles sont montrées
        const changes = !el.querySelector('.pv-edit').hidden || inputs.some((i) => i.value !== i.defaultValue) ? Object.fromEntries(inputs.map((i) => [i.name, i.value])) : {};
        const w = it.writable[Number(val(el, 'calendar'))];
        const { done: d } = await tell(() => h.post('/api/mail-actions/accept', { id: it.c.id, changes, ...(w ? { accountId: w.account, calendarId: w.id } : {}) }));
        return done(it, d.label, 'Ajouté', d.undo && (async () => { await tell(() => h.post('/api/mail-actions/undo', { id: d.id })); h.onDone?.(it, null); h.reload?.(); }));
      }
      if (it.s) {
        const fact = val(el, 'fact')?.trim();
        const r = await tell(() => h.post('/api/profile/accept', { id: it.s.id, fact: fact && fact !== it.s.fact ? fact : undefined }));
        h.changed?.('profile', r);
        const said = r.removed ? 'Ligne retirée de ton profil' : r.status === 'gardé' ? 'Gardée : l\'autre ligne qui le disait n\'est plus là' : r.status === 'introuvable' ? 'Cette ligne n\'est plus dans ton profil'
          : r.added ? `Ajouté à ton profil (${r.section})` : 'Déjà dans ton profil';
        return done(it, said, r.removed ? 'Retirée' : 'Ajouté');
      }
      if (it.r) {
        const { rule } = await tell(() => h.post('/api/mail/rules', { box: it.r.box, domains: it.r.domains, folder: val(el, 'folder') }));
        b.textContent = 'Rangement…';
        return done(it, await ruled(rule, it.r), 'Rangés', async () => { await tell(() => h.post('/api/mail/rules/change', { id: rule.id, op: 'undo' })); h.onDone?.(it, null); h.reload?.(); });
      }
      const a = it.a;
      if (a.type === 'mail') return sendMail(it, el, b);
      if (a.type === 'mail_tidy') {
        const only = [...el.querySelectorAll('[data-mid]:checked')].map((i) => i.dataset.mid);
        const r = await tell(() => h.post('/api/actions/tidy', { id: a.id, only }));
        return done(it, `${TIDY[a.op]} : ${r.done} mail${r.done > 1 ? 's' : ''}`, 'Fait');
      }
      if (a.type === 'note_add') {
        const r = await tell(() => h.post('/api/actions/note', { id: a.id, body: val(el, 'body') }));
        h.changed?.('note', r);
        return done(it, `Ajouté à la note « ${a.title} »`, 'Ajouté');
      }
      if (a.type === 'note') {
        const r = await tell(() => h.post('/api/actions/note', { id: a.id, title: val(el, 'title'), folder: val(el, 'folder'), body: val(el, 'body') }));
        h.changed?.('note', r);
        return done(it, `Note « ${r.id.split('/').pop()} » enregistrée${r.renamed ? ' (ce nom était déjà pris)' : ''}`, 'Enregistrée');
      }
      if (WEB[a.type]) { // validée ou connecté : l'assistant reprend la conversation
        const r = await tell(() => h.post('/api/actions/web', { id: a.id }));
        if (r.resume) h.resume?.(r.resume);
        return done(it, a.type === 'web_booking' ? 'Réservation validée' : a.type === 'web_cancel' ? 'Annulation demandée' : `Connecté à ${a.site}`, 'Fait');
      }
      if (a.type === 'task') {
        const r = await tell(() => h.post('/api/actions/task', { id: a.id, text: val(el, 'text'), due: val(el, 'due') }));
        return done(it, `« ${r.text} » : dans tes tâches`, 'Ajoutée');
      }
      return event(it, b);
    }
    // combien de mails sont vraiment rangés : c'est la boîte qui le fait ; trop longue, on dit seulement ce qui est demandé
    async function ruled({ id, folder }, r) {
      for (const end = Date.now() + LIMITS.rule; Date.now() < end;) {
        const now = await h.get('/api/mail/rules').then((x) => x.rules.find((y) => y.id === id), () => null);
        if (now?.error) return `Pas encore rangés dans « ${folder} » : ${now.error}`;
        if (now?.done) return now.moved ? `${now.moved} mail${now.moved > 1 ? 's' : ''} de ${r.who} rangé${now.moved > 1 ? 's' : ''} dans « ${folder} »` : `Les prochains mails de ${r.who} iront dans « ${folder} »`;
        await new Promise((ok) => setTimeout(ok, 250));
      }
      return `Rangement en cours : les mails de ${r.who} vont dans « ${folder} »`;
    }
    async function skip(it) {
      if (it.r?.asked) { h.close(); return false; }
      if (it.r) { await tell(() => h.post('/api/mail/rules/ignore', { box: it.r.box, domains: it.r.domains })); return done(it, `${it.r.who} : je ne le proposerai plus`, 'Ignoré'); }
      const [path, id] = it.c ? ['/api/mail-actions/dismiss', it.c.id] : it.s ? ['/api/profile/dismiss', it.s.id] : ['/api/actions/dismiss', it.a.id];
      await tell(() => h.post(path, { id }));
      return done(it, it.s?.remove ? 'Gardée dans ton profil' : `« ${it.label} » : ignoré`, it.s?.remove ? 'Gardée' : 'Ignoré');
    }
    const acts = {
      cal: (it, { button }) => event(it, button),
      draft: async (it, { el }) => {
        const r = await tell(() => h.post('/api/actions/draft', { id: it.a.id, to: val(el, 'to'), cc: val(el, 'cc'), subject: val(el, 'subject'), body: val(el, 'body') }));
        return done(it, `Brouillon enregistré dans « ${r.box} », il t'attend dans ta boîte mail`, 'Brouillon');
      },
    };
    const p = root.CortexPile.mount(box, { key: (it) => it.key, card: (it) => cardHtml(it, { chat: Boolean(h.openChat) }), main: run, skip, acts, hint: h.hint, empty: h.empty, onShow: (it) => { now = it; h.onShow?.(it); } });

    const note = (el, text) => { const x = el.querySelector('[data-pile-say]'); x.setAttribute('role', 'status'); x.textContent = text; };
    async function ics(a) {
      const r = await h.get('/api/actions/ics?id=' + encodeURIComponent(a.id));
      const link = root.document.createElement('a');
      link.href = URL.createObjectURL(new Blob([r.ics], { type: 'text/calendar' }));
      link.download = (r.name || 'evenement').replace(/[\\/:*?"<>|]/g, '').slice(0, 60) + '.ics';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    }
    box.addEventListener('submit', (e) => e.preventDefault()); // rien ne part par Entrée
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-pv]');
      if (!b || !now) return;
      const el = b.closest('.pv-card');
      if (b.dataset.pv === 'more') {
        const on = b.getAttribute('aria-expanded') !== 'true';
        b.setAttribute('aria-expanded', String(on)); b.textContent = on ? 'Moins' : 'Plus';
        el.querySelector('.pv-more').hidden = !on;
        if (on) el.querySelector('.pv-more').firstElementChild.focus();
        return;
      }
      if (b.dataset.pv === 'edit') {
        const on = b.getAttribute('aria-expanded') !== 'true';
        b.setAttribute('aria-expanded', String(on));
        b.textContent = on ? 'Refermer' : 'Modifier';
        el.querySelector('.pv-edit').hidden = !on;
        const view = el.querySelector('[data-view]');
        if (view) { view.hidden = on; view.textContent = val(el, 'body'); }
        if (on) (el.querySelector(now.a?.type === 'mail' || now.a?.type === 'note_add' ? '[name="body"]' : '.pv-edit input')).focus();
        return;
      }
      try {
        if (b.dataset.pv === 'chat') return h.openChat(now.a);
        if (b.dataset.pv === 'ics') return await ics(now.a);
        if (b.dataset.pv === 'hold') { // l'envoi direct arrêté : la carte reste, à valider au clic
          b.disabled = true;
          try { await h.post('/api/actions/cancel-send', { id: now.a.id }); note(el, 'Envoi annulé : le mail attend sur la carte.'); h.reload?.(); } catch (err) { b.disabled = false; throw err; }
          return;
        }
        await navigator.clipboard.writeText(now.a.type !== 'mail' ? val(el, 'body') : `À : ${val(el, 'to')}\nObjet : ${val(el, 'subject')}\n\n${val(el, 'body')}`);
        note(el, 'Copié');
      } catch (err) { note(el, h.say(err)); }
    });
    box.addEventListener('input', (e) => {
      const el = e.target.closest('.pv-card');
      if (!el) return;
      const b = el.querySelector('[data-main]');
      const n = e.target.name;
      if (n === 'known' && b) b.disabled = !e.target.checked;
      if (now?.a?.type !== 'mail') { if (now?.a?.type === 'mail_tidy' && b) b.disabled = !el.querySelector('[data-mid]:checked'); return; }
      const shown = el.querySelector(`[data-show="${n}"]`);
      if (shown) shown.textContent = e.target.value;
      if (n === 'subject') el.querySelector('.pv-name').textContent = e.target.value || 'Sans objet';
      // l'adresse a changé : ce qui était coché valait pour l'autre ; le serveur dira si celle-ci est nouvelle
      if ((n === 'to' || n === 'cc') && el.querySelector('[data-unknown]')) { el.querySelector('[data-unknown]').remove(); if (b) b.disabled = false; }
    });
    // is something of the card on screen written over, and not saved yet? -> its key
    const other = (x) => (/^(?:checkbox|radio)$/.test(x.type) ? x.checked !== x.defaultChecked : x.options ? x.selectedIndex !== Math.max(0, [...x.options].findIndex((o) => o.defaultSelected)) : x.value !== x.defaultValue);
    const edited = () => (now && [...box.querySelectorAll('.pv-card [name]')].some(other) ? now.key : null);
    return { ...p, edited, set(list) { keys = new Set(list.map((it) => it.key)); p.set(list); } };
  }

  const api = { items, money, downHtml, downEmpty, cardHtml, ruleTitle, changes, pile, GROUPS, LIMITS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexPending = api;
})(typeof window !== 'undefined' ? window : globalThis);
