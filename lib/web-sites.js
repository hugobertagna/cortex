// The assistant on the web (Claude account engine). Searching is free; reading a page is limited to
// known, trusted sites, so a booby-trapped page or mail cannot make the assistant send the user's
// data to any address ("open site-pirate.com/?info=<address>"). Sites anyone can write on
// (forums, social networks) are left out. The user's own list lives with the PC's local data
// (<data>/web.json), never in the vault nor in the code.
'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULT_SITES = [
  'service-public.fr', 'gouv.fr', 'caf.fr', 'ameli.fr', 'impots.gouv.fr', 'urssaf.fr', 'francetravail.fr',
  'legifrance.gouv.fr', 'mesdroitssociaux.gouv.fr', 'etudiant.gouv.fr', 'lescrous.fr',
  'doctolib.fr', 'sncf-connect.com', 'wikipedia.org',
];

const file = (dir) => path.join(dir, 'web.json');

// "https://www.Site.fr/x?y" -> "site.fr"; null when it is not a domain name
function normalizeSite(s) {
  let d = String(s || '').trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/^www\./, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : null;
}

function cleanSites(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    const d = normalizeSite(s);
    if (d && !out.includes(d)) out.push(d);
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
