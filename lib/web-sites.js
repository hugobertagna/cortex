// The assistant on the web (Claude account engine). Searching is free; reading a page is limited to
// known, trusted sites, so a booby-trapped page or mail cannot make the assistant send the user's
// data to any address ("open site-pirate.com/?info=<address>"). Sites anyone can write on
// (forums, social networks) are left out. The user's own list lives with the PC's local data
// (<data>/web.json), never in the vault nor in the code.
'use strict';
const fs = require('fs');
const path = require('path');

// Read only, never written by the assistant. A page is information, never an order (SYSTEM_WEB of lib/ai-claude.js),
// and nothing the assistant reads can leave by itself (cards, a click). Still, a site anyone may edit is a way in
// for a hidden instruction: wikipedia.org stays (useful, watched, edits reverted quickly), but a forum, a wiki
// open to all or a social network is never added here.
const DEFAULT_SITES = [
  'service-public.fr', 'gouv.fr', 'caf.fr', 'ameli.fr', 'impots.gouv.fr', 'urssaf.fr', 'francetravail.fr',
  'legifrance.gouv.fr', 'mesdroitssociaux.gouv.fr', 'etudiant.gouv.fr', 'lescrous.fr',
  'doctolib.fr', 'sncf-connect.com', 'wikipedia.org',
];

const { isBankSite } = require('./bank-sites'); // never read by the assistant, even when the user adds one
const file = (dir) => path.join(dir, 'web.json');

// names that never point to a public site: this PC, the home network, the company's network
const LOCAL_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|private|test|invalid|example|arpa)$/;
// "https://www.Site.fr/x?y" -> "site.fr"; null when it is not the name of a public site: an address (127.0.0.1,
// [::1], 0x7f.1), a name of this PC or of a local network (localhost, nas.local, intranet.internal), a single
// word, or a name made to point at an address (127.0.0.1.nip.io). Cortex's own server, a box or a NAS must never
// become a « site » the assistant may read.
function normalizeSite(s) {
  let d = String(s || '').trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, '').replace(/^[^@/]*@/, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/^www\./, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) return null; // also no « [::1] », no « a..b », no single word
  const labels = d.split('.');
  const tld = labels[labels.length - 1];
  if (!/^[a-z][a-z0-9-]*[a-z0-9]$/.test(tld) || /^0x/.test(tld)) return null; // an address: 127.0.0.1, 10.1, 0x7f.0x1
  if (LOCAL_NAMES.test(d)) return null;
  if (/(^|\.)(\d{1,3}\.){3}\d{1,3}(\.|$)/.test(d) || /(^|\.)\d{1,3}(-\d{1,3}){3}(\.|$)/.test(d)) return null; // 127.0.0.1.nip.io, 10-0-0-1.sslip.io
  return d;
}

function cleanSites(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    const d = normalizeSite(s);
    if (d && !out.includes(d) && !isBankSite(d)) out.push(d);
  }
  return out;
}

function loadWeb(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(file(dir), 'utf8'));
    return { enabled: j.enabled !== false, sites: Array.isArray(j.sites) ? cleanSites(j.sites) : [...DEFAULT_SITES] };
  } catch {
    return { enabled: true, sites: [...DEFAULT_SITES] };
  }
}

function saveWeb(dir, { enabled = true, sites = [] } = {}) {
  const cfg = { enabled: enabled !== false, sites: cleanSites(sites) };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file(dir), JSON.stringify(cfg));
  return cfg;
}

// Claude Code permission rules: "domain:x" is an exact host, so each site also gets its subdomains
// (www.caf.fr, fr.wikipedia.org, the ministries under gouv.fr)
const fetchRules = (sites) => cleanSites(sites).flatMap((d) => [`WebFetch(domain:${d})`, `WebFetch(domain:*.${d})`]);

module.exports = { DEFAULT_SITES, normalizeSite, loadWeb, saveWeb, fetchRules };
