#!/usr/bin/env node
// The lines of changelog/*.md (one file per pull request, so that two of them never touch the same line) put into
// CHANGELOG.md, at the top of [Non publié], then their files removed. Part of a release (CONTRIBUTING.md).
// Usage: node scripts/changelog.js
'use strict';
const fs = require('fs');
const path = require('path');

const HEAD = '## [Non publié]\n';
const lf = (s) => s.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

// [{ name, text }] of the waiting lines, by name: the same order on every PC
function waiting(root) {
  const dir = path.join(root, 'changelog');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md').sort()
    .map((name) => ({ name, text: lf(fs.readFileSync(path.join(dir, name), 'utf8')).trim() }));
}

// what is wrong in one of them, or null: list items only (a second line of an item is indented)
function problem({ name, text }) {
  if (!text) return `changelog/${name} est vide`;
  const bad = text.split('\n').find((l) => l && !/^(?:- \S| {2,}\S)/.test(l));
  return bad === undefined && text.startsWith('- ') ? null : `changelog/${name} : chaque nouveauté commence par « - » (${(bad ?? text).slice(0, 60)})`;
}

function gather(root) {
  const list = waiting(root);
  const wrong = list.map(problem).filter(Boolean);
  if (wrong.length) throw new Error(wrong.join('\n'));
  if (!list.length) return 0;
  const file = path.join(root, 'CHANGELOG.md');
  const text = lf(fs.readFileSync(file, 'utf8'));
  const at = text.indexOf(HEAD);
  if (at < 0) throw new Error('CHANGELOG.md : pas de section [Non publié]');
  const rest = text.slice(at + HEAD.length).replace(/^\n+/, '');
  const lines = list.map((f) => f.text).join('\n');
  fs.writeFileSync(file, text.slice(0, at) + HEAD + '\n' + lines + (rest.startsWith('- ') ? '\n' : '\n\n') + rest);
  for (const f of list) fs.unlinkSync(path.join(root, 'changelog', f.name)); // written first: nothing is ever lost
  return list.length;
}

module.exports = { gather, waiting, problem };
if (require.main === module) {
  try {
    const n = gather(path.join(__dirname, '..'));
    console.log(n ? `${n} fichier(s) mis dans CHANGELOG.md, section [Non publié].` : 'Rien n\'attend dans changelog/.');
  } catch (e) { console.error(e.message); process.exit(1); }
}
