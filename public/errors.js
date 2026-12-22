// Erreurs de Cortex dites en français : « fetch failed », « Overloaded » ou « ECONNRESET » deviennent une
// phrase que l'on comprend, avec ce qu'il faut faire. Et la liste des comptes qui ont besoin de
// l'utilisateur (pastille de l'accueil). Sans dépendance au navigateur : partagé par le serveur
// (server.js, lib/accounts.js, lib/ai.js, lib/ai-claude.js), les pages et les tests (require).
(function (root) {
  'use strict';

  const MONTHS = { jan: 'janv.', feb: 'févr.', mar: 'mars', apr: 'avr.', may: 'mai', jun: 'juin', jul: 'juil.', aug: 'août', sep: 'sept.', oct: 'oct.', nov: 'nov.', dec: 'déc.' };
  const hour = (h, m) => `${h} h${m ? ' ' + m : ''}`;

  // when a usage limit of the Claude account comes back, as Claude Code says it:
  // « usage limit reached|1734567890 » (seconds), « resets 3pm », « resets 3:30pm (Europe/Paris) », « resets Dec 9, 5pm »
  function resetTime(text) {
    const epoch = /limit reached\|(\d{9,11})\b/i.exec(text);
    if (epoch) {
      const d = new Date(Number(epoch[1]) * 1000);
      const today = new Date();
      const at = hour(d.getHours(), d.getMinutes() ? String(d.getMinutes()).padStart(2, '0') : '');
      return d.toDateString() === today.toDateString() ? `à ${at}` : `le ${d.getDate()} ${Object.values(MONTHS)[d.getMonth()]} à ${at}`;
    }
    const m = /resets?\s+(?:at\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
    if (!m) return '';
    let h = Number(m[3]);
    if (m[5]) { const pm = m[5].toLowerCase() === 'pm'; if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
    if (h > 23) return '';
    const at = hour(h, m[4] && m[4] !== '00' ? m[4] : '');
    const mon = m[1] && MONTHS[m[1].toLowerCase()];
    return mon ? `le ${Number(m[2])} ${mon} à ${at}` : `à ${at}`;
  }

  // [kind, test, message, retry]: the first that matches wins. A message is a string or a function of the text.
  // Each test looks for a technical signature (an errno code, an English error of Node or of a service), never for
  // a bare word or number: Cortex's own French messages quote note names, folders and document text, which must
  // not trigger a rule (a note « Facture 429 », a folder « Certificates »).

  // the model's own failures: only for the assistant's errors (explain(e, { claude: true }) in lib/ai.js, lib/ai-claude.js)
  const CLAUDE_RULES = [
    ['toolong', /prompt is too long|context (?:length|window)|maximum context|too many tokens|input is too long/i,
      'La conversation est devenue trop longue pour Claude : commence une nouvelle conversation.', false],
    ['subscription', /can't use your Claude subscription|payment is past due/i,
      "Ton abonnement Claude a un paiement en retard : règle-le sur claude.ai (Réglages → Facturation), puis réessaie.", false],
    ['credit', /credit balance|insufficient (?:credit|fund)|billing/i,
      "Plus de crédit sur la clé API Anthropic : recharge-la sur console.anthropic.com, ou utilise ton compte Claude dans les réglages de l'assistant.", false],
    ['overloaded', /overloaded|\b529\b/i,
      'Claude est surchargé en ce moment (trop de demandes chez Anthropic). Réessaie dans une minute.', true],
    ['limit', /usage limit|limit reached|hit your (?:usage )?limit|out of (?:extra )?usage|rate[ _-]?limit|too many requests|\b429\b/i,
      (t) => { const at = resetTime(t); return `Limite d'utilisation de ton compte Claude atteinte${at ? ` : elle revient ${at}` : ' : réessaie un peu plus tard'}.`; }, false],
  ];

  const either = (...res) => ({ test: (t) => res.some((re) => re.test(t)) });

  // a file on the disk: tested first, an errno code says best what happened
  const DISK_RULES = [
    ['disk-full', /\bENOSPC\b|no space left on device/i, 'Le disque est plein : libère de la place, puis réessaie.', false],
    ['busy', /\bEBUSY\b|resource busy or locked/i,
      'Ce fichier est utilisé par un autre programme (Word, OneDrive…) : ferme-le ou attends un instant, puis réessaie.', true],
    ['denied', /\bEACCES\b|\bEPERM\b|operation not permitted|permission denied/i,
      "Windows refuse l'accès à ce fichier (il est protégé ou ouvert ailleurs).", true],
    ['gone', /\bENOENT\b|no such file or directory/i, 'Fichier introuvable : il a peut-être été déplacé ou supprimé.', false],
  ];

  const RULES = [
    ...DISK_RULES,
    ['throttled', /(?:status|code|HTTP(?:\/[\d.]+)?|error)\W{0,3}429\b|\(429\)|\b429 Too Many|too many requests|rate[ _-]?limit(?:ed|_exceeded| exceeded)/i,
      'Le service reçoit trop de demandes : réessaie un peu plus tard.', true],
    ['timeout', /\bETIMEDOUT\b|timed out|TimeoutError|aborted due to timeout|UND_ERR_(?:CONNECT|HEADERS|BODY)_TIMEOUT|timeout of \d+ ?ms/i,
      'Le service met trop de temps à répondre. Réessaie dans un instant.', true],
    // the codes of Node and OpenSSL in capitals only: « cert_scolarite.pdf » is a file
    ['certificate', either(/self[ -]signed certificate|unable to verify the first certificate|unable to get local issuer certificate|certificate has expired|SSL routines/i,
      /\bCERT_[A-Z_]+|SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT|ERR_TLS_[A-Z_]+/),
      "La connexion sécurisée a été refusée (certificat). Un antivirus ou le réseau du lycée la bloque peut-être : essaie un autre réseau.", false],
    // no name found, no route: the only failures that accuse the Internet connection
    ['network', /\bENOTFOUND\b|\bEAI_AGAIN\b|\bEHOSTUNREACH\b|\bENETUNREACH\b|\bENETDOWN\b|getaddrinfo/i,
      'Pas de connexion à Internet, ou le service ne répond pas. Réessaie dans un instant.', true],
    ['network', /fetch failed|\bECONNREFUSED\b|\bECONNRESET\b|socket hang up|network ?error|connection (?:error|closed|reset|refused)|other side closed|UND_ERR_SOCKET|Client network socket disconnected/i,
      "Le service n'a pas répondu à Cortex. Réessaie dans un instant.", true],
    ['server', /internal server error|\bapi_error\b|bad gateway|service unavailable|gateway time-?out|(?:status|code|HTTP(?:\/[\d.]+)?|error)\W{0,3}50[0234]\b/i,
      'Le service a eu un problème de son côté. Réessaie dans un instant.', true],
    ['toobig', /body too large|payload too large|request entity too large/i,
      "C'est trop gros pour être envoyé à Cortex en une fois.", false],
    ['pdf-password', /PasswordException|No password given|Incorrect Password/i, 'Ce PDF est protégé par un mot de passe.', false],
    ['pdf-broken', /Invalid PDF structure|bad XRef|InvalidPDFException|FormatError/i, 'Ce PDF est abîmé ou incomplet.', false],
    ['unreadable', /Unexpected token|Unexpected end of JSON|is not valid JSON|JSON at position/i,
      'Réponse illisible du service. Réessaie dans un instant.', true],
  ];

  // what the rules look at: the text without what it quotes (a note name, a document's text) nor its paths
  // (« open 'C:\…\Facture 429.pdf' »), led by the error's code when it has one (ENOENT, ECONNRESET…).
  // A quote opens after a space or a bracket: the apostrophe of « l'agenda » is not one. A quote left open (a message
  // cut short) runs to the end. What follows « introuvable : » or « inconnu : » is a name (« Note introuvable : Réseau -
  // connection refused »), up to the end of its line.
  const probeOf = (text, code) => (typeof code === 'string' && /^[A-Z][A-Z0-9_]{2,}$/.test(code) ? code + ' ' : '') + text
    .replace(/«[^»]*(?:»|$)|“[^”]*(?:”|$)|"[^"\n]*"/g, '""')
    .replace(/(^|[\s([{,=:])'[^'\n]*'(?![A-Za-zÀ-ÿ])/g, "$1''")
    .replace(/\b(?:introuvables?|inconnue?s?)\s*:[^\n]*/gi, '')
    .replace(/(^|[\s(])[A-Za-z]:[\\/][^\s,;)]*/g, '$1');

  // the page's own call to Cortex failed: the application is closed, or the phone has no network
  const PAGE_DOWN = /^(?:TypeError: )?(?:Failed to fetch|NetworkError when attempting to fetch resource\.?|Load failed|network error|The network connection was lost\.?|The Internet connection appears to be offline\.?)$/i;

  // the codes of a failed call: its own, its cause's (« fetch failed » says nothing else), and those of each address
  // tried. family: « ETIMEDOUT IPv4 ». Codes only: never an address nor a text.
  const CODE = /^(?:E[A-Z_]{3,}|UND_ERR_[A-Z_]+)$/;
  function causeCodes(err, { family = false } = {}) {
    const out = [];
    const read = (e, depth) => {
      if (!e || typeof e !== 'object' || depth > 4) return;
      if (Array.isArray(e.errors) && e.errors.length) { for (const x of e.errors) read(x, depth + 1); return; }
      if (e.cause && typeof e.cause === 'object') { read(e.cause, depth + 1); if (out.length) return; }
      if (typeof e.code === 'string' && CODE.test(e.code)) out.push(e.code + (family && e.address ? (String(e.address).includes(':') ? ' IPv6' : ' IPv4') : ''));
    };
    read(err, 0);
    return out;
  }

  // text or Error -> { message, retry, kind }. where: 'server' (default), 'page' (the PC), 'phone'.
  // claude: the error is the assistant's call to the model (its usage limit, its credit, Anthropic overloaded).
  // A text no rule knows is kept as it is (Cortex's own messages are already in French).
  function explain(err, { where = 'server', claude = false } = {}) {
    const text = String((err && typeof err === 'object' ? err.message || err.error : err) || '').trim();
    if (where !== 'server' && PAGE_DOWN.test(text)) {
      return {
        kind: 'cortex-down', retry: true,
        message: where === 'phone' ? 'Cortex ne répond pas : vérifie ta connexion Internet et que ton PC est allumé, puis réessaie.'
          : "Cortex ne répond pas : l'application est peut-être en train de redémarrer. Réessaie dans un instant.",
      };
    }
    // an address without a route (IPv6) says nothing when another one was tried
    const codes = causeCodes(err);
    const code = err && typeof err === 'object' ? err.code || codes.find((c) => c !== 'ENETUNREACH') || codes[0] : null;
    // the model's errors come from Anthropic's API, often as JSON (« "message":"prompt is too long…" »): nothing to strip
    const probe = claude ? (typeof code === 'string' ? code + ' ' : '') + text : probeOf(text, code);
    for (const [kind, re, msg, retry] of claude ? [...CLAUDE_RULES, ...RULES] : RULES) {
      if (re.test(probe)) return { kind, retry, message: typeof msg === 'function' ? msg(text) : msg };
    }
    return { kind: null, retry: false, message: text.slice(0, 400) || 'Erreur inconnue.' };
  }

  // ---------- accounts that need the user (the home page's dot and line) ----------
  const STALE = 2 * 3600e3; // a passing failure (network, a busy server) is told after 2 h without a good sync
  const since = (ms, now) => {
    const h = Math.round((now - ms) / 3600e3);
    if (h < 1) return '';
    if (h < 48) return ` depuis ${h} h`;
    return ` depuis le ${new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
  };

  // accounts list (GET /api/accounts) -> [{ id, label, type, text, action, key }], the most urgent first; text follows the
  // account's name (« Gmail » ne se met plus à jour depuis 5 h : …)
  // action: 'reconnect' (a new sign-in on Google's or Microsoft's page), 'renew' (a new password or link),
  // 'sync' (try again now). key: the same while the problem is the same (« × » hides it until it changes); it holds
  // the last good sync, so the same failure coming back after a repair is a new one, shown again
  function troubles(list, now = Date.now()) {
    const out = [];
    for (const a of list || []) {
      if (!a || a.shownBy) continue; // an iCal link hidden behind the Google connection: nothing is shown from it
      const episode = '|' + (a.lastSync || 0);
      if (a.relogin) {
        out.push({ id: a.id, label: a.label, type: a.type, action: 'reconnect', rank: 0, key: 'reconnect' + episode,
          text: `ne se met plus à jour${a.lastSync ? since(a.lastSync, now) : ''} : ${a.type === 'outlook' ? 'Microsoft' : 'Google'} a mis fin à l'accès de Cortex. Reconnecte-le.` });
        continue;
      }
      if (!a.error || a.syncing) continue;
      const renew = a.renew && !a.retry; // a password or a link refused: retrying changes nothing
      if (!renew && a.retry && a.lastSync && now - a.lastSync < STALE) continue;
      out.push({ id: a.id, label: a.label, type: a.type, action: renew ? 'renew' : 'sync', rank: renew ? 1 : 2, key: a.error + episode,
        text: `${a.lastSync ? `ne se met plus à jour${since(a.lastSync, now)}` : "ne s'est encore jamais synchronisé"} : ${a.error}` });
    }
    return out.sort((x, y) => x.rank - y.rank).map(({ rank, ...t }) => t);
  }

  // an answer of the assistant failed after a tool wrote (a task added, a card prepared): « Réessayer » would do it twice
  const WROTE = "Ce qui a déjà été fait pendant cette réponse (tâche ajoutée, carte préparée, document modifié) est gardé : vérifie-le avant de reposer la question.";

  const api = { explain, causeCodes, troubles, resetTime, STALE, WROTE };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexErrors = api;
})(typeof self !== 'undefined' ? self : this);
