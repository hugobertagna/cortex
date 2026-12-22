// OneDrive conflict copies. When the same note is changed on two PCs before OneDrive syncs, OneDrive
// keeps both files: "Note.md" and "Note-NOMDUPC.md" (sometimes "Note-NOMDUPC-2.md"). Cortex finds
// them and lets the user keep one version or merge them; nothing is lost (history + .trash).
'use strict';
const os = require('os');

// default Windows PC names, for PCs that never opened Cortex
const DEFAULT_PC = /-((?:DESKTOP|LAPTOP)-[A-Z0-9]{5,10})(?:-\d+)?$/i;
// the copies of the server's sync (rclone bisync, lib/onedrive-sync.js): "Note.conflict1.md", the older version
const RCLONE = /\.conflict\d+$/;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// the end of a name (without its extension) that says it is a copy: a match, [1] = whose; null if it is none
function copyMark(name, hostnames = []) {
  const r = RCLONE.exec(name);
  if (r) return Object.assign([r[0], 'synchro OneDrive'], { index: r.index });
  const hosts = [...new Set([os.hostname(), ...hostnames].filter(Boolean))];
  const hostRe = hosts.length ? new RegExp(`-(${hosts.map(escapeRe).join('|')})(?:-\\d+)?$`, 'i') : null;
  return (hostRe && hostRe.exec(name)) || DEFAULT_PC.exec(name);
}

function findConflicts(vault, hostnames = []) {
  const out = [];
  for (const n of vault.notes.values()) {
    if (n.id.startsWith('@') || (n.kind && n.kind !== 'md')) continue; // the vault's own notes
    const m = copyMark(n.id, hostnames);
    if (!m) continue;
    const original = n.id.slice(0, m.index);
    const o = vault.notes.get(original);
    if (!o) continue;
    out.push({ id: n.id, original, machine: m[1], mtime: n.mtime, originalMtime: o.mtime, same: o.content === n.content });
  }
  return out.sort((a, b) => a.original.localeCompare(b.original));
}

// keep: "original" (the copy goes to the history), "copy" (it replaces the original), "merged" (content)
function resolveConflict(vault, conflicts, { id, keep, content }) {
  const c = conflicts.find((x) => x.id === id);
  if (!c) throw new Error('Conflit introuvable (déjà réglé ?)');
  const copy = vault.notes.get(c.id);
  if (keep === 'original') vault.history.snapshot(c.original, copy.content, copy.mtime, { force: true, reason: 'conflict' });
  else if (keep === 'copy') vault.write(c.original, copy.content, { force: true, reason: 'conflict' });
  else if (keep === 'merged') vault.write(c.original, String(content ?? ''), { force: true, reason: 'conflict' });
  else throw new Error('Choix inconnu');
  vault.remove(c.id); // to <vault>/.trash, never deleted for good
  vault.notes.delete(c.id);
  return { original: c.original };
}

// a starting point for "merge": the original, then the lines only the copy has
function mergeDraft(a, b) {
  const have = new Set(a.split('\n').map((l) => l.trim()).filter(Boolean));
  const extra = b.split('\n').filter((l) => l.trim() && !have.has(l.trim()));
  return extra.length ? `${a.replace(/\s+$/, '')}\n\n${extra.join('\n')}\n` : a;
}

module.exports = { copyMark, findConflicts, resolveConflict, mergeDraft };
