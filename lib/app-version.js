// The version shown in the window's title (/api/info): the number of package.json and, when Cortex runs from its code
// (a git clone), the commit, since two copies of the code carry the same number until a release (« 1.8.0 » before and
// after a feature). The installed application has no .git: its number alone. Read once, from the disk only.
'use strict';
const fs = require('fs');
const path = require('path');

// the short commit of the clone at root, or null (no .git, a detached or unreadable HEAD)
function commitOf(root) {
  try {
    const git = path.join(root, '.git');
    if (!fs.statSync(git).isDirectory()) return null; // a worktree's .git file: no number rather than a guess
    const head = fs.readFileSync(path.join(git, 'HEAD'), 'utf8').trim();
    let hash = head;
    const m = /^ref:\s*(refs\/[\w./-]+)$/.exec(head);
    if (m) {
      const ref = m[1];
      if (ref.split('/').includes('..')) return null;
      try { hash = fs.readFileSync(path.join(git, ref), 'utf8').trim(); } catch {
        // a ref packed by git gc: « <hash> refs/heads/… » in packed-refs
        const line = fs.readFileSync(path.join(git, 'packed-refs'), 'utf8').split(/\r?\n/).find((l) => l.endsWith(' ' + ref));
        hash = line ? line.split(' ')[0] : '';
      }
    }
    return /^[0-9a-f]{40}$/.test(hash) ? hash.slice(0, 7) : null;
  } catch { return null; }
}

function appVersion(root) {
  let version = '';
  try { version = String(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || ''); } catch { /* no number */ }
  return { version, commit: commitOf(root) };
}

// « Cortex 1.8.0 (ad1c445) », « Cortex 1.8.0 », « Cortex »
function appTitle({ version, commit } = {}) {
  return ['Cortex', version, commit ? `(${commit})` : ''].filter(Boolean).join(' ');
}

module.exports = { appVersion, appTitle, commitOf };
