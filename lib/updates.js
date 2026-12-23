// Updates of the application (electron/main.js), from the GitHub releases of the public repository. Only the
// decisions live here, without Electron, so that they are tested (test/test_updates.js):
//   - which copy of Cortex this is (updateMode): installed (electron-updater, NSIS installer), portable (no
//     download: a link to the releases page, from the GitHub API), or run from the code (nothing);
//   - one state, changed by events (next): checking, available, download progress, downloaded, error, « Plus tard »;
//   - what the page shows (view): the band « Cortex X.Y.Z est disponible » and the line of Réglages, in French;
//   - semver comparison with pre-releases, release notes turned into short plain text (never HTML).
// One click does it all (GO): « Mettre à jour et redémarrer » downloads, then Cortex writes what is open, installs and
// starts again. Stopped on the way (a document not saved, « Rester », a failed download): nothing installed, said, with
// the button to try again (held).
// Nothing is downloaded without a click: electron-updater runs with autoDownload = false, and a check sends
// nothing about the user (UPDATER_HEADERS replaces the random id electron-updater would send).
'use strict';

const OWNER = 'hugobertagna';
const REPO = 'cortex';
const RELEASES_PAGE = `https://github.com/${OWNER}/${REPO}/releases`;
const LATEST_API = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`; // the portable copy only
const FIRST_CHECK_MS = 30e3; // after the start: the window and the notes first
const EVERY_MS = 6 * 3600e3;
// electron-updater sends, with each request, a random id kept in userData (.updaterId) for staged rollouts,
// which Cortex does not use: the same value for everyone instead, so no request tells one PC from another
const UPDATER_HEADERS = Object.freeze({ 'x-user-staging-id': '00000000-0000-0000-0000-000000000000' });
// the portable copy asks the API itself: a plain client name, nothing else
const API_HEADERS = Object.freeze({ Accept: 'application/vnd.github+json', 'User-Agent': 'Cortex' });

// ---------- versions ----------
const SEMVER = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
function parseVersion(v) {
  const m = SEMVER.exec(String(v ?? '').trim());
  if (!m) return null;
  return { main: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] };
}
// the version without its « v » and build part: what the page shows
function cleanVersion(v) {
  const p = parseVersion(v);
  return p ? p.main.join('.') + (p.pre.length ? '-' + p.pre.join('.') : '') : null;
}
// -1, 0, 1 as semver says (1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-beta < 1.0.0-rc.1 < 1.0.0); null: not a version
function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.main[i] !== y.main[i]) return x.main[i] < y.main[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1; // a release comes after its pre-releases
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) { if (Number(p) !== Number(q)) return Number(p) < Number(q) ? -1 : 1; continue; }
    if (pn !== qn) return pn ? -1 : 1; // numbers before words
    if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}
const isNewer = (latest, current) => compareVersions(latest, current) === 1;

// ---------- which copy of Cortex ----------
// packaged: app.isPackaged ; portableDir: process.env.PORTABLE_EXECUTABLE_DIR (set by the portable exe)
function updateMode({ packaged, portableDir, platform } = {}) {
  if (!packaged) return 'source'; // `npm run app`: updated with git pull
  if (portableDir) return 'portable'; // nowhere to install: a link to the releases page
  return platform === 'win32' ? 'installed' : 'portable'; // only the Windows installer is published
}
const MODE_LABEL = { installed: 'version installée', portable: 'version portable', source: 'lancée depuis le code' };
const MODE_HOW = {
  installed: 'Rien n\'est téléchargé sans ton clic sur « Mettre à jour et redémarrer » : Cortex enregistre alors ce qui est ouvert, s\'installe et redémarre tout seul.',
  portable: 'Version portable : Cortex te dit qu\'une nouvelle version est sortie, tu la télécharges toi-même depuis la page des versions.',
  source: '',
};

// ---------- release notes: short plain text, never HTML ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–' };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}
// From the HTML of GitHub's feed (electron-updater) or the Markdown of the API (portable): a few lines of text,
// shown by the page as text (never as HTML). Array: the notes of several versions (fullChangelog).
function notesText(raw, { maxLines = 6, maxChars = 420 } = {}) {
  let t = Array.isArray(raw) ? raw.map((n) => (n && typeof n === 'object' ? n.note : n) || '').join('\n') : String(raw ?? '');
  t = t.replace(/\r\n?/g, '\n')
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>|<\/(?:p|div|li|ul|ol|h[1-6]|tr|blockquote|pre)\s*>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '');
  t = decodeEntities(t);
  const lines = [];
  for (let line of t.split('\n')) {
    line = line.replace(/[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '')
      .replace(/^\s*#{1,6}\s+/, '') // a Markdown title
      .replace(/^\s*>\s?/, '')
      .replace(/^\s*[-*+]\s+/, '• ') // a list item
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // an image
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // a link: its text
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\s+/g, ' ').trim();
    if (line && line !== '•') lines.push(line);
  }
  let out = lines.slice(0, maxLines).join('\n');
  let cut = lines.length > maxLines;
  if (out.length > maxChars) { out = out.slice(0, maxChars).replace(/\s+\S*$/, ''); cut = true; }
  return cut ? out.replace(/[\s.,;:…]+$/, '') + '…' : out;
}

// ---------- errors: short, in French; the detail goes to the log of Cortex ----------
function errorText(err) {
  const m = String(err?.code || '') + ' ' + String(err?.message ?? err ?? '') + ' ' + String(err?.name || '') + ' ' + String(err?.statusCode || err?.status || '');
  if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK|ERR_CONNECTION|ERR_ADDRESS_UNREACHABLE|ERR_TIMED_OUT|ERR_PROXY|ERR_TUNNEL|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|TimeoutError|AbortError|fetch failed|socket hang up/i.test(m)) return 'Pas de connexion à GitHub (pas de réseau ?).';
  if (/rate limit|\b(403|429)\b/i.test(m)) return 'GitHub limite les vérifications pour l\'instant : réessaie dans une heure.';
  if (/sha512 checksum mismatch|checksum|ERR_CHECKSUM/i.test(m)) return 'Le fichier téléchargé ne correspond pas à la version publiée : il a été écarté.';
  if (/not signed|publisherNames|signature/i.test(m)) return 'La mise à jour n\'est pas signée par l\'éditeur attendu : elle a été écartée.';
  if (/ENOSPC/.test(m)) return 'Plus assez de place sur le disque.';
  if (/ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|ERR_UPDATER_LATEST_VERSION_NOT_FOUND|ERR_UPDATER_NO_PUBLISHED_VERSIONS|ERR_UPDATER_INVALID_RELEASE_FEED|\b404\b/i.test(m)) return 'La dernière version publiée n\'a pas de fichier de mise à jour.';
  return 'La vérification n\'a pas abouti (le détail est dans le journal de Cortex).';
}

// ---------- the portable copy: GitHub's API, releases/latest ----------
// json: the answer of LATEST_API. A newer published version: { version, notes, url }, else null
function portableRelease(json, current) {
  if (!json || typeof json !== 'object' || json.draft || json.prerelease) return null;
  const version = cleanVersion(json.tag_name);
  if (!version || !isNewer(version, current)) return null;
  const html = String(json.html_url || '');
  return { version, notes: json.body || '', url: html.startsWith(RELEASES_PAGE + '/') ? html : RELEASES_PAGE };
}

// ---------- the state ----------
const BUSY = new Set(['checking', 'downloading', 'downloaded']);
function initial({ mode = 'source', enabled = true, current = '0.0.0' } = {}) {
  return { mode, enabled: enabled !== false, current: cleanVersion(current) || String(current), phase: 'idle', latest: null, progress: 0, error: null, downloadFailed: false, checkedAt: null, later: null, go: false, restarting: false, held: null };
}
const GO = 'Mettre à jour et redémarrer';
// why a restart asked for did not happen: nothing is installed now
const HELD = {
  save: 'Un document ouvert n\'a pas pu être enregistré.',
  stay: 'Des modifications ne sont pas enregistrées, et tu as choisi de rester.',
};
// auto: the timer (only when enabled) ; else « Chercher maintenant ». Never twice at once, never once downloaded.
function shouldCheck(s, { manual = false } = {}) {
  return s.mode !== 'source' && (manual || s.enabled) && !BUSY.has(s.phase);
}
// ev: { type: 'enabled', on } | { type: 'checking', manual } | { type: 'available', version, notes, url } | { type: 'none' }
//   | { type: 'download' } | { type: 'progress', percent } | { type: 'downloaded', version } | { type: 'error', error } | { type: 'later' }
//   | { type: 'restart' } | { type: 'held', why: 'save' | 'stay' }
// go: the user's click on « Mettre à jour et redémarrer », kept until the restart: the download then installs by itself
function next(s, ev, now = Date.now()) {
  switch (ev?.type) {
    case 'enabled': return { ...s, enabled: Boolean(ev.on) };
    // « Chercher maintenant » (manual) shows again a version hidden by « Plus tard »: the way back after a change of mind
    case 'checking': return BUSY.has(s.phase) ? s : { ...s, phase: 'checking', later: ev.manual ? null : s.later };
    case 'available': {
      const version = cleanVersion(ev.version);
      if (!version || !isNewer(version, s.current)) return next(s, { type: 'none' }, now); // never an older one
      const url = String(ev.url || '').startsWith(RELEASES_PAGE) ? ev.url : RELEASES_PAGE;
      return { ...s, phase: 'available', latest: { version, notes: notesText(ev.notes), url }, progress: 0, error: null, downloadFailed: false, checkedAt: now, go: false, restarting: false, held: null };
    }
    case 'none': return s.phase === 'downloaded' ? s : { ...s, phase: 'uptodate', latest: null, error: null, downloadFailed: false, checkedAt: now, go: false, held: null };
    case 'download': return s.mode === 'installed' && s.latest && s.phase === 'available' ? { ...s, phase: 'downloading', progress: 0, error: null, downloadFailed: false, later: null, go: true, held: null } : s;
    case 'progress': {
      if (s.phase !== 'downloading') return s;
      const p = Math.max(0, Math.min(99, Math.floor(Number(ev.percent) || 0))); // 100 when it is really there
      return p === s.progress ? s : { ...s, progress: p };
    }
    case 'downloaded': {
      if (!s.latest) return s;
      return { ...s, phase: 'downloaded', progress: 100, error: null, downloadFailed: false };
    }
    case 'error': {
      const error = errorText(ev.error);
      if (s.phase === 'downloading') return { ...s, phase: 'available', progress: 0, error, downloadFailed: true, go: false };
      if (s.phase === 'downloaded') return { ...s, error, go: false, restarting: false };
      return { ...s, phase: s.latest ? 'available' : 'error', error, downloadFailed: false, checkedAt: now };
    }
    case 'restart': return canInstall(s) ? { ...s, go: false, restarting: true, held: null, error: null, later: null } : s;
    case 'held': return s.phase === 'downloaded' ? { ...s, go: false, restarting: false, held: HELD[ev.why] || HELD.save } : s;
    case 'later': return s.latest && s.phase !== 'downloading' && !s.restarting ? { ...s, later: s.latest.version } : s;
    default: return s;
  }
}

// « Mettre à jour » is taken: a version is known and nothing is downloading yet. During a check (every 6 h, the band
// stays as it was) electron/main.js waits for its end, then downloads what it found.
function canDownload(s) {
  return s.mode === 'installed' && Boolean(s.latest) && (s.phase === 'available' || s.phase === 'checking');
}

const canInstall = (s) => s.mode === 'installed' && s.phase === 'downloaded' && !s.restarting;
// just downloaded after the click: installed now, nothing else asked
const installsNow = (s) => canInstall(s) && s.go;
// the progress outside any page (the button of the taskbar, the tip of the icon near the clock): bar 0 to 1, 2 = busy
function progressOf(s) {
  if (s?.phase === 'downloading') return { bar: s.progress / 100, tip: `Cortex : mise à jour, ${s.progress} %` };
  if (s?.restarting) return { bar: 2, tip: 'Cortex redémarre pour s\'installer' };
  return { bar: -1, tip: 'Cortex' };
}

// ---------- what the page shows ----------
// the band above the notes: null = nothing to say (an error of a check never shows there: only in Réglages)
function bandOf(s) {
  if (!s.latest || s.mode === 'source') return null;
  const v = s.latest.version;
  if (s.phase === 'downloading') return { kind: 'downloading', text: `Téléchargement de Cortex ${v}… ${s.progress} %, puis redémarrage`, progress: s.progress, notes: '', actions: [] };
  if (s.restarting) return { kind: 'restarting', text: `Cortex redémarre pour installer la version ${v}…`, notes: '', actions: [] };
  if (s.later === v) return null; // « Plus tard »: not again for this version until Cortex starts again or « Chercher maintenant » (Réglages keeps its button)
  if (s.mode === 'portable') {
    return { kind: 'portable', text: `Une nouvelle version est disponible : Cortex ${v}`, notes: s.latest.notes, url: s.latest.url,
      actions: [{ act: 'open', label: 'Voir la page des versions' }, { act: 'later', label: 'Plus tard' }] };
  }
  if (s.phase === 'downloaded') {
    return { kind: 'downloaded', text: s.held ? `Cortex ${v} n'est pas encore installé. ${s.held}` : `Cortex ${v} est prêt : il s'installera au redémarrage`, notes: s.latest.notes,
      actions: [{ act: 'install', label: 'Redémarrer pour installer' }, { act: 'later', label: 'Plus tard' }] };
  }
  return { kind: 'available', text: `Cortex ${v} est disponible` + (s.downloadFailed ? ' · le téléchargement n\'a pas abouti' : ''), notes: s.latest.notes,
    actions: [{ act: 'download', label: s.downloadFailed ? 'Réessayer et redémarrer' : GO }, { act: 'later', label: 'Plus tard' }] };
}
// the button of Réglages → Mises à jour, there even when « Plus tard » hid the band: null = none
function prefsActionOf(s) {
  if (!s.latest || s.mode === 'source') return null;
  if (s.mode === 'portable') return { act: 'open', label: 'Voir la page des versions', url: s.latest.url };
  if (canInstall(s)) return { act: 'install', label: 'Redémarrer pour installer' };
  if (s.phase === 'available') return { act: 'download', label: s.downloadFailed ? 'Réessayer et redémarrer' : GO };
  return null;
}
// What the application itself offers, outside any page: the window may show the server's Cortex, whose page has no
// bridge to the application, so no band and no Réglages → Mises à jour.
// what the dialog of the application says under its button, before the click
const WHAT = 'Cortex la télécharge, enregistre ce qui est ouvert, l\'installe et redémarre tout seul.';
function askOf(s) {
  const go = prefsActionOf(s);
  const notes = go ? s.latest.notes : '';
  return { go, detail: go?.act === 'download' ? [notes, WHAT].filter(Boolean).join('\n\n') : notes };
}
// the line of the menu of the icon near the clock: null = none (« Plus tard » keeps it, like the button of Réglages)
function appItemOf(s) {
  if (!s || !s.latest || s.mode === 'source') return null;
  const v = s.latest.version;
  if (s.phase === 'downloading') return { act: null, label: `Téléchargement de Cortex ${v}… ${s.progress} %`, enabled: false };
  if (s.restarting) return { act: null, label: `Cortex redémarre pour installer la version ${v}…`, enabled: false };
  const a = prefsActionOf(s);
  if (!a) return null;
  const label = { download: `Mettre à jour vers Cortex ${v}…`, install: `Redémarrer pour installer Cortex ${v}…`, open: `Cortex ${v} est disponible…` }[a.act];
  return { act: a.act, label, enabled: true };
}
// the notification of Windows: null = nothing to say. key: the same thing is said once (electron/main.js keeps the last,
// until the next click). failed: what was asked for did not happen, said even when the window is only hidden
function noticeOf(s) {
  if (!s || !s.latest || s.mode === 'source' || s.later === s.latest.version) return null;
  const v = s.latest.version;
  if (s.phase === 'downloaded') {
    if (s.go || s.restarting) return null; // it installs by itself
    return { key: 'ready ' + v, failed: true, title: `Cortex ${v} n'est pas encore installé`, body: `${s.held || s.error || ''} Clique ici pour réessayer. Sinon, il s'installera quand tu quitteras Cortex.`.trim() };
  }
  if (s.phase !== 'available') return null;
  if (s.downloadFailed) return { key: 'failed ' + v, failed: true, title: `Cortex ${v} n'a pas pu être téléchargé`, body: `${s.error || ''} Clique ici pour réessayer.`.trim() };
  return { key: 'new ' + v, title: `Cortex ${v} est disponible`, body: 'Clique ici pour voir les nouveautés. Rien n\'est téléchargé sans ton accord.' };
}
const two = (n) => String(n).padStart(2, '0');
function whenText(t, now) {
  const d = new Date(t), n = new Date(now);
  const hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === n.toDateString() ? `à ${hm}` : `le ${d.getDate()}/${d.getMonth() + 1} à ${hm}`;
}
// the line of Réglages → Mises à jour (errors are said here, and only here)
function statusOf(s, now = Date.now()) {
  if (s.mode === 'source') return 'Cortex est lancé depuis son code : pas de mise à jour automatique (git pull, puis npm install).';
  const v = s.latest?.version;
  const err = s.error ? ' ' + s.error : '';
  switch (s.phase) {
    case 'checking': return 'Recherche d\'une nouvelle version…';
    case 'downloading': return `Téléchargement de Cortex ${v}… ${s.progress} %`;
    case 'downloaded': if (s.restarting) return 'Cortex enregistre ce qui est ouvert, puis redémarre pour s\'installer…';
      if (s.held) return `Cortex ${v} est téléchargé, mais pas encore installé. ${s.held} Réessaie, sinon il s'installera quand tu quitteras Cortex.`;
      return `Cortex ${v} est téléchargé : redémarre Cortex pour l'installer (sinon, il s'installera quand tu le quitteras).` + err;
    case 'available': return (s.mode === 'portable' ? `Cortex ${v} est disponible : télécharge-le depuis la page des versions.` : `Cortex ${v} est disponible.`) + (s.downloadFailed ? ' Le téléchargement n\'a pas abouti :' : '') + err;
    case 'uptodate': return `Cortex est à jour (vérifié ${whenText(s.checkedAt, now)}).`;
    case 'error': return `Dernière vérification impossible (${whenText(s.checkedAt, now)}) : ${s.error}`;
    default: return s.enabled ? 'Première vérification 30 secondes après le démarrage, puis toutes les 6 heures.' : 'Vérification automatique désactivée : « Chercher maintenant » vérifie une fois.';
  }
}
// everything the page receives (cortexApp.updates.state() and onChange)
function view(s, now = Date.now()) {
  return {
    mode: s.mode, modeLabel: MODE_LABEL[s.mode] || '', how: MODE_HOW[s.mode] || '', enabled: s.enabled, current: s.current, phase: s.phase, progress: s.progress,
    latest: s.latest ? { ...s.latest } : null, error: s.error, canCheck: s.mode !== 'source' && !BUSY.has(s.phase),
    band: bandOf(s), action: prefsActionOf(s), status: statusOf(s, now), releases: RELEASES_PAGE,
  };
}

module.exports = {
  OWNER, REPO, RELEASES_PAGE, LATEST_API, FIRST_CHECK_MS, EVERY_MS, UPDATER_HEADERS, API_HEADERS, MODE_LABEL,
  parseVersion, cleanVersion, compareVersions, isNewer, updateMode, notesText, errorText, portableRelease,
  initial, shouldCheck, next, canDownload, canInstall, installsNow, progressOf, bandOf, prefsActionOf, askOf, appItemOf, noticeOf, statusOf, view,
};
