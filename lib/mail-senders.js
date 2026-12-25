// Who sends a mail, and which mails never leave the inbox by a rule (lib/mail-rules.js). Pure: no mailbox, no disk.
// Every search is bounded: a mail is the text of a third party.
'use strict';
const { siteOf } = require('./calendar');
const { mailDomain, isWebmail, authenticated } = require('./deduce');

const SENT = /^(envoyés|sent|sent items|éléments envoyés|brouillons|drafts)$/i;

// ---------- the sender: a site, not an address ----------
// names under which anyone may have a site: « impots.gouv.fr » and « interieur.gouv.fr » are two senders
const PUBLIC = /(?:^|\.)(gouv\.fr|asso\.fr|notaires\.fr|cci\.fr|eu\.org|github\.io|gitlab\.io|web\.app|blogspot\.com|wordpress\.com|canalblog\.com)$/;
// services that write for many shops from one address: a rule there would tidy the mails of all of them
const RELAYS = new Set(['amazonses.com', 'brevosend.com', 'sendinblue.com', 'sendgrid.net', 'mailjet.com', 'mandrillapp.com', 'mailgun.org', 'mcsv.net', 'mcdlv.net', 'rsgsv.net',
  'mailchimpapp.net', 'shopifyemail.com', 'myshopify.com', 'privaterelay.appleid.com', 'substack.com', 'hubspotemail.net', 'klaviyomail.com', 'squarespace.info', 'wixemails.com', 'google-groups.com', 'googlegroups.com']);
// mail.com, mail.ru… are mailboxes of people; mail.sncf, mail.exemple.fr are not
const isPersonal = (site) => isWebmail(site) && !(site.startsWith('mail.') && !/^mail\.(com|ru|de|ee|be|ch|fr|bg|ua)$/.test(site));

function unitOf(domain) {
  const d = String(domain || '').toLowerCase();
  if (!d.includes('.')) return null;
  const pub = PUBLIC.exec(d);
  if (!pub) return siteOf(d);
  const left = d.slice(0, -pub[1].length - 1);
  return left ? `${left.split('.').pop()}.${pub[1]}` : null;
}
const senderOf = (it) => unitOf(mailDomain(it));
const isRelay = (unit) => RELAYS.has(unit);
const isSent = (it, own) => own.has(it.mail.fromAddress) || it.mail.labels.some((l) => SENT.test(l));

// an address a person answers at: not a robot's, nor the one-off address of a reply (reply+AB12@reply.github.com)
const human = (address) => {
  const local = String(address).split('@')[0];
  return local.length < 30 && !/[+=]/.test(local) && !/^(no-?reply|ne-?pas-?repondre|nepasrepondre|do-?not-?reply|notifications?|mailer-daemon|bounces?|unsubscribe|desabonnement)\b/i.test(local);
};

// ---------- its name, for a folder ----------
/** « GitHub » for github.com: as its own mails write it, else built from the domain. texts: senders' names, subjects. */
function nameOf(unit, texts = []) {
  const base = String(unit).split('.')[0];
  const seen = new Map();
  for (const t of texts.slice(0, 200)) {
    for (const w of String(t || '').slice(0, 300).split(/[^\p{L}\p{N}-]+/u)) if (w.toLowerCase() === base && w !== base) seen.set(w, (seen.get(w) || 0) + 1);
  }
  const best = [...seen].sort((a, b) => b[1] - a[1])[0];
  if (best) return best[0];
  return base.length <= 4 ? base.toUpperCase() : base[0].toUpperCase() + base.slice(1);
}
const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Is this folder the one of that sender? « SNCF » for sncf-connect.com, connect.sncf, mail.sncf. */
function sameName(folder, unit) {
  const name = plain(String(folder).split('/').pop()).replace(/[^a-z0-9]+/g, '');
  if (name.length < 3) return false;
  const words = String(unit).split(/[.-]/);
  return words.includes(name) || String(unit).split('.')[0].replace(/-/g, '') === name;
}

const keyOf = (s) => plain(s).replace(/[^a-z0-9]+/g, '');
/** Is « GitHub », « sncf connect », « connect.sncf » that sender? 2: its very name, 1: one of its words, 0: no */
function isNamed(name, unit) {
  const key = keyOf(name);
  if (key.length < 2 || /^(com|net|org|www|mail)$/.test(key)) return 0;
  if (plain(name) === unit || key === keyOf(unit.split('.')[0])) return 2;
  return key.length >= 3 && unit.split(/[.-]/).includes(key) ? 1 : 0;
}

// ---------- what stays in the inbox ----------
const WHAT = 'v[ée]rification|s[ée]curit[ée]|security|connexion|connecter|login|log in|sign[- ]?in|authentifi\\w{1,8}|authenticat\\w{1,5}|confirmation|validation|usage unique|one[- ]time|acc[èe]s|access|activation|launch|identit[ée]|identity|2fa|two[- ]factor';
const NEAR_CODE = [new RegExp(`\\b(?:codes?|otp|pin|passcode)\\b[^\\n]{0,60}(?:${WHAT})`, 'i'), new RegExp(`(?:${WHAT})[^\\n]{0,60}\\b(?:codes?|otp|pin|passcode)\\b`, 'i')];
const A_CODE = /(?:^|[^\w-])(?:\d[ -]?){3,9}\d(?![\w-])|(?:^|[\s:])(?=[A-Z0-9-]{6,12}(?:\s|$|\.))(?=[A-Z-]{0,11}\d)[A-Z0-9-]{6,12}(?=\s|$|\.)/m;
const ALERT = [
  /(?:alerte|avertissement)s? (?:de|du|à la) s[ée]curit[ée]|security (?:alert|notice|warning)|s[ée]curit[ée] (?:de|sur) (?:ton|votre) compte|account security/i,
  /(?:nouve(?:au|lle|l)|new|unusual|unrecognized|inhabituel(?:le)?|suspicious|suspecte?|inconnue?|unknown)[^\n]{0,40}(?:connexion|sign[- ]?in|login|appareil|device|activit[ée]|activity|navigateur|browser)/i,
  /(?:mot de passe|password|passkey|cl[ée] d'acc[èe]s)[^\n]{0,60}(?:r[ée]initialis|chang|modifi|oubli|reset|updated|expir|forgot|compromis)|(?:r[ée]initialis|chang|modifi|oubli|reset|forgot)[^\n]{0,60}(?:mot de passe|password|passkey)/i,
  /(?:verify|confirm|v[ée]rifie[rz]?|confirme[rz]?|valide[rz]?|activer?|activate)\b[^\n]{0,30}(?:e-?mail|adresse|address|device|appareil|compte|account|identit[éy]|identifi|inscription)/i,
  /two[- ]factor|\b2fa\b|double authentification|authentification (?:forte|[àa] deux facteurs)|codes? de (?:secours|r[ée]cup[ée]ration)|recovery codes?/i,
  /(?:compte|account)[^\n]{0,40}(?:bloqu|suspend|compromis|locked|disabled|pirat|hacked|d[ée]sactiv|supprim|delet)/i,
  /(?:ssh key|access token|oauth app\w{0,8}|cl[ée] ssh|cl[ée] api|api key|jeton)[^\n]{0,40}(?:added|ajout|created|cr[ée]|expire|leak|expos)/i,
];
const WEAK = /s[ée]curit[ée]|security|connexion|se connecter|\blog ?in\b|sign[- ]?in|\b(?:ton|votre|your) code\b(?! (?:promo|avantage|cadeau|de r[ée]duction|parrain))|identifiants?/i;

/** A login code, a security alert. list: the mail of a list, which may only talk of one (« Fix the login page »). */
function isSecurity(it, { list = false } = {}) {
  const subject = String(it.mail.subject || '').slice(0, 400);
  const text = it.content.slice(it.content.indexOf('\n\n') + 2).slice(0, list ? 300 : 1500);
  if (ALERT.some((re) => re.test(subject)) || (!list && WEAK.test(subject))) return true;
  return NEAR_CODE.some((re) => re.test(subject)) || (A_CODE.test(`${subject}\n${text}`) && NEAR_CODE.some((re) => re.test(text)));
}

// ---------- the headers read when a rule is applied (never kept) ----------
/** The headers as the mailbox gives them -> { name: [values], in their order }, unfolded. */
function readHeaders(buf) {
  const out = {};
  const lines = String(buf || '').slice(0, 65536).split(/\r?\n/);
  let last = null;
  for (const l of lines) {
    if (/^[ \t]/.test(l) && last) { last.push(last.pop() + ' ' + l.trim()); continue; }
    const at = l.indexOf(':');
    if (at < 1) { last = null; continue; }
    last = (out[l.slice(0, at).trim().toLowerCase()] ||= []);
    last.push(l.slice(at + 1).trim());
  }
  return out;
}
// what a sender may have put in it (an envelope address between quotes, a comment) says nothing
const bare = (s) => s.slice(0, 4000).replace(/"[^"]{0,1000}"/g, '""').replace(/\([^()]{0,1000}\)/g, ' ');
/** Is the shown sender proven by the server that received the mail? Only its own line counts: the first one, under its name. */
function proven(it, headers, ours) {
  const first = bare((headers['authentication-results'] || [])[0] || '');
  return ours.test(first) && authenticated({ mail: { from: it.mail.from, fromAddress: it.mail.fromAddress, authResults: first } });
}
const isBulk = (h) => Boolean(h['list-id'] || /bulk|list|junk/i.test((h.precedence || [])[0] || '') || /auto-/i.test((h['auto-submitted'] || [])[0] || ''));
/** Someone answered a mail of the user. mine: the ids of the mails they sent. */
function answers(headers, mine) {
  if (isBulk(headers)) return false;
  const refs = [...(headers['in-reply-to'] || []), ...(headers.references || [])].join(' ').slice(0, 20000).match(/<[^<>\s]{1,300}>/g) || [];
  return refs.some((r) => mine.has(r.toLowerCase()));
}

module.exports = { unitOf, senderOf, isPersonal, isRelay, isSent, human, nameOf, sameName, isNamed, keyOf, isSecurity, readHeaders, proven, isBulk, answers };
