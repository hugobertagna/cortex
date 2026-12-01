// Shared catalogue: what each PC has in its own sources (a disk, Téléchargements...), visible from the
// other PCs. Each PC writes its list in its card <vault>/_brain/machines/<id>.json: file paths, type,
// date and the first lines of text. The other PCs show them as "remote" items: searchable, and the
// assistant can say "this file is on PC fixe, in D:\Projets\…". The files themselves stay on their PC.
'use strict';
const path = require('path');

const MAX_FILES = 30000; // per PC
const EXCERPT = 200;
const KIND_LABEL = { md: 'note', pdf: 'PDF', doc: 'document', file: 'fichier' };

function excerpt(text) {
  return String(text || '').replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/[#>*_`|[\]]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, EXCERPT);
}

// this PC's catalogue: { count, sources: [{ name, label, path }], files: [[src, rel, kind, mtime, excerpt]] }
function buildCatalogue(vault) {
  const local = vault.mounts.filter((m) => m.local);
  const sources = local.map((m) => ({ name: m.name, label: m.label || m.name.replace(/^@/, ''), path: m.path.split(path.sep).join('/') }));
  const files = [];
  local.forEach((m, i) => {
    const prefix = m.name + '/';
    const seen = new Set();
    for (const n of vault.notes.values()) {
      if (!n.id.startsWith(prefix) || files.length >= MAX_FILES) continue;
      const rel = n.id.slice(prefix.length) + (n.kind === 'pdf' || n.kind === 'doc' ? '' : '.md');
      seen.add(rel.toLowerCase());
      files.push([i, rel, n.kind || 'md', Math.round(n.mtime || 0), n.textStatus && n.textStatus !== 'ok' ? '' : excerpt(n.content)]);
    }
    for (const rel of vault.mountFiles?.[m.name] || []) { // other files: names only
      if (files.length >= MAX_FILES) break;
      if (!seen.has(rel.toLowerCase())) files.push([i, rel, 'file', 0, '']);
    }
  });
  files.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
  return { count: files.length, truncated: files.length >= MAX_FILES, sources, files };
}

const safeSeg = (s) => String(s || '').replace(/[\\/\r\n\t[\]|#^]+/g, ' ').trim().slice(0, 40) || 'PC';

// the other PCs' catalogues as searchable items
function remoteItems(cards, meId) {
  const out = new Map();
  for (const card of Object.values(cards)) {
    if (card.id === meId || !card.catalogue?.files) continue;
    const pc = card.name || card.hostname || 'autre PC';
    const { sources, files } = card.catalogue;
    for (const [si, rel, kind, mtime, text] of files) {
      const src = sources[si];
      if (!src || typeof rel !== 'string') continue;
      const full = `${src.path.replace(/\/$/, '')}/${rel}`;
      const win = /^[A-Za-z]:/.test(full) ? full.replace(/\//g, '\\') : full;
      const name = rel.split('/').pop();
      const id = `PC/${safeSeg(pc)}/${safeSeg(src.label)}/${rel}`;
      const when = mtime ? new Date(mtime).toLocaleDateString('fr-FR', { dateStyle: 'long' }) : null;
      out.set(id, {
        id, kind: 'remote', source: 'pc:' + card.id, title: name, name, heading: null,
        folder: id.split('/').slice(0, -1).join('/'), tags: ['autre-pc'], links: [], embeds: [], frontmatter: {},
        content: [`Fichier sur l'autre PC « ${pc} » : ${win}`, `Type : ${KIND_LABEL[kind] || kind}`, when ? `Modifié le ${when}` : null, text ? '\n' + text : null].filter(Boolean).join('\n'),
        mtime: mtime || 0, words: 0,
        remote: { machine: pc, machineId: card.id, path: win, kind, seen: card.lastSeen || null },
      });
    }
  }
  return out;
}

module.exports = { buildCatalogue, remoteItems, excerpt };
