// Ce que Cortex demande à l'utilisateur : une phrase, une cause, un bouton. Tiré du carnet de santé (lib/health.js), écrit
// ici une seule fois : l'accueil du PC, Aujourd'hui sur le téléphone, « Santé de Cortex » et la notification disent les
// mêmes mots. Fonctions pures. L'affichage est public/health-view.js, la route lib/routes/health.js.
'use strict';

// du plus grave au moins grave : ce qui peut faire perdre quelque chose, puis ce qui arrête Cortex, puis le reste
const ORDER = ['disk', 'backup', 'unsent', 'notes', 'bank-open', 'hand', 'claude', 'money', 'mount', 'accounts', 'relay', 'bank-read', 'bank-soon'];
const kindOf = (i) => String(i.cause || '').split(':')[0];
const day = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

// une ligne du carnet -> { sort, say, why, act, button, waits, again } ; null : rien à demander
// waits : peut se réparer seul, donc dit seulement si ça dure (lasts de needsOf) ; again : masqué, revient après un jour
function needOf(i) {
  const kind = kindOf(i);
  const need = (sort, say, act, button, more = {}) => ({ sort, say, why: '', act, button, waits: false, again: true, ...more });
  const name = `« ${i.label} »`;
  if (i.id.startsWith('account:')) {
    if (i.level !== 'bad') return null;
    const mine = { again: false }; // un compte laissé en panne exprès : masqué jusqu'à ce que sa panne change
    if (i.action === 'reconnect') return need('hand', `${name} attend que tu te reconnectes`, 'reconnect', 'Reconnecter', mine);
    if (i.action === 'renew') return need('hand', `${name} attend un nouveau ${i.link ? 'lien' : 'mot de passe'}`, 'renew', i.link ? 'Changer le lien' : 'Changer le mot de passe', mine);
    return need('accounts', `${name} ne se met plus à jour`, 'sync', 'Réessayer', { ...mine, why: i.why });
  }
  if (i.id.startsWith('relay:')) {
    if (i.level !== 'bad') return null;
    if (kind === 'unsent') return need('unsent', "Un mail écrit par Cortex n'est pas parti", 'pcs', 'Voir le mail', { why: i.why });
    return need('relay', `${name} ne se copie plus`, i.pc ? 'pcs' : 'see', 'Voir', { waits: true, why: i.why });
  }
  switch (`${i.id}:${kind}`) {
    case 'disk:bad': return need('disk', 'Le disque du serveur est presque plein', 'see', 'Voir', { why: i.text });
    case 'backup:error': return need('backup', 'La sauvegarde de Cortex échoue', 'retry', 'Réessayer', { waits: true, why: i.why });
    case 'backup:old': return need('backup', "La sauvegarde de la nuit n'a pas été faite", 'retry', 'Réessayer');
    case 'sync:error': return i.level === 'bad' ? need('notes', 'Tes notes ne se synchronisent plus', 'retry', 'Réessayer', { why: i.why }) : null;
    case 'claude:logged-out': return need('claude', "L'assistant attend que tu reconnectes Claude", 'claude', 'Reconnecter');
    case 'money:auth': case 'money:readonly': return need('money', 'Mes Dépenses refuse la clé de Cortex', 'money', 'Changer la clé');
    case 'mount:error': case 'mount:down': return need('mount', "Le serveur n'ouvre plus ton OneDrive", 'see', 'Voir', { waits: true, why: i.why });
    case 'bank:locked': return need('bank-open', 'Ta banque attend ton mot de passe Cortex', 'bank', 'Déverrouiller');
    case 'bank-password:password': return need('bank-open', 'Ta banque attend ton ancien mot de passe Cortex', 'bank', 'Mettre à jour');
    case 'bank:expired': return need('bank-open', "L'accord avec ta banque est fini", 'bank', 'Relier');
    case 'bank:down': return need('bank-read', 'Ta banque ne répond plus sur le serveur', 'bank', 'Voir', { waits: true });
    case 'bank:read': return need('bank-read', "Ta banque n'est plus lue", 'bank', 'Voir', { why: i.why });
    case 'bank-certificate:certificate': return need('bank-soon', `L'accès à ta banque finit le ${day(i.until)}`, 'bank', 'Voir');
    // à quatorze jours : la notification et l'écran Argent le disent ; ici, seulement les trois derniers
    case 'bank-end:last': return need('bank-soon', `L'accord avec ta banque finit le ${day(i.until)}`, 'bank', 'Renouveler');
    default: return null;
  }
}

// (lignes du carnet, lasts) -> ce qu'il faut dire maintenant, le plus grave d'abord : { id, items, say, why, act, button,
// ids, keys, again, last }. keys : la panne de chaque ligne ({ id: clé }), pour le « × » de l'écran ; elle change avec la
// panne. lasts(ligne) : cette panne dure-t-elle ? (AlertMemory de lib/health.js ; sans mémoire : oui, une panne montrée
// trop tôt vaut mieux qu'une panne cachée)
function needsOf(items, lasts = () => true) {
  const list = [];
  for (const i of items) {
    const n = needOf(i);
    if (!n || (n.waits && !lasts(i))) continue;
    const account = i.id.startsWith('account:');
    list.push({ ...n, id: i.id, items: [i.id], ids: account ? [i.id.slice(8)] : [], keys: account ? { [i.id.slice(8)]: i.cause.slice(kindOf(i).length + 1) } : { [i.id]: kindOf(i) }, last: i.last, google: account && i.action === 'reconnect' ? i.google : null, label: i.label });
  }
  // une cause, un message : une seule connexion remet en route les mails, l'agenda et le Drive d'une même adresse Google ;
  // plusieurs comptes qui ne se mettent plus à jour se réessaient ensemble
  const out = [];
  const join = (first, n) => { for (const k of ['items', 'ids']) first[k].push(...n[k]); Object.assign(first.keys, n.keys); };
  for (const n of list) {
    const twin = out.find((x) => (n.google && x.google === n.google) || (n.sort === 'accounts' && x.sort === 'accounts'));
    if (!twin) { out.push(n); continue; }
    join(twin, n);
    if (n.google) { twin.say = `« ${n.google} » attend que tu te reconnectes`; twin.ids.length = 1; continue; }
    twin.labels = [...(twin.labels || [twin.label]), n.label];
    twin.say = `${twin.labels.length} comptes ne se mettent plus à jour`;
    twin.why = twin.labels.join(', ');
  }
  return out.sort((a, b) => ORDER.indexOf(a.sort) - ORDER.indexOf(b.sort))
    .map(({ id, items: of, say, why, act, button, ids, keys, again, last }) => ({ id, items: of, say, why: why || '', act, button, ids, keys, again, last }));
}

// une ligne du carnet telle que Santé la montre : la phrase, le bouton et l'ordre de l'accueil
function dressed(i) {
  const n = needOf(i);
  return n ? { ...i, say: n.say, why: n.why || '', action: n.act, button: n.button, rank: ORDER.indexOf(n.sort) } : i;
}

// la notification : une seule à la fois, la phrase du plus grave de ce qui vient d'être dit ; le reste est compté. Une étiquette
// par panne : deux notifications pas encore lues par le téléphone ne se remplacent pas (lib/push.js)
function noticeOf(fresh, needs) {
  if (!fresh.length) return null;
  const ids = new Set(fresh.map((i) => i.id));
  const top = needs.find((n) => n.items.some((id) => ids.has(id)));
  const others = needs.filter((n) => n !== top).length;
  const i = fresh[0];
  const say = top ? top.say : `${i.label} : ${i.text}`; // dit d'avance (fin de l'accord dans deux semaines) : pas encore un message de l'accueil
  return { title: 'Cortex a besoin de toi', body: say + (others ? `. Et ${others} autre${others > 1 ? 's' : ''} chose${others > 1 ? 's' : ''} à réparer` : ''), url: '/m.html#sante', tag: 'health:' + (top || i).id };
}

module.exports = { needOf, needsOf, dressed, noticeOf };
