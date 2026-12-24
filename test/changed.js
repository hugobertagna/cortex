// Which suites a change touches (npm test -- --changed), so that a PC shared by several conversations does not run them
// all: GitHub does, at every push. Nothing is declared by hand: a suite says itself what it is about, by the files it
// names. Rather too many than too few:
//   - a changed suite, and every suite that uses a changed helper of test/ ;
//   - the suites that name a changed file (require, path, or its name in a string) or, for a file none names, the
//     suites of the files that load it ;
//   - the suites that CLAUDE.md gives on the line that speaks of this file ;
//   - the suites that read a whole folder of the code (load order, words on screen, theme…).
// A file that most suites name (server.js, lib/vault.js, test/env.js) says nothing of where the risk is: only the suites
// closest to it are taken, those that read it as text among them (they compare its words, so any change may break them),
// and the others are named as left to GitHub.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const COMMON = 30; // named by more suites than this: a file of everybody
const SHORT = 5; // seconds
const CODE = /\.(?:js|mjs|cjs|jsx|html|css|json|webmanifest|sh|ps1|py|service|timer|yml)$/;
const FOLDERS = ['lib', 'public', 'electron', 'editor', 'scripts', 'test', '.github'];
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// everything the choice looks at, read once
function read(repo) {
  const text = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(repo, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if ((dir || FOLDERS.includes(e.name)) && !['node_modules', '.deps', 'vendor-built', 'onlyoffice'].includes(e.name)) walk(rel); }
      else if (CODE.test(e.name)) text[rel] = fs.readFileSync(path.join(repo, rel), 'utf8');
    }
  };
  walk('');
  const notes = path.join(repo, 'CLAUDE.md');
  return { text, notes: fs.existsSync(notes) ? fs.readFileSync(notes, 'utf8').split('\n') : [] };
}

// does this text name the file? 'groups.js' as a word, or its name without the extension alone in a string or at the
// end of a path: require('../lib/groups'), path.join(repo, 'lib', 'groups')
function namer(file) {
  const base = path.posix.basename(file);
  const stem = base.replace(/\.\w+$/, '');
  return new RegExp(`(?<![\\w-])${escaped(base)}(?![\\w-])|['"\`/]${escaped(stem)}['"\`]`);
}

// does this suite read the file as text? Its name with the extension in a string, which is not only what it requires or
// starts: read('lib/ai.js'), path.join(repo, 'lib', 'ai.js'), ['public/m/chat.js', …]
function readsText(suite, file) {
  if (!/\breadFileSync\(/.test(suite)) return false;
  const code = suite.replace(/^\s*\/\/.*$/gm, '');
  const base = escaped(path.posix.basename(file));
  const dir = path.posix.dirname(file).split('/').pop();
  const whole = new RegExp(`['"\`](?:[\\w./-]*/)?${base}['"\`]`, 'g');
  return [...code.matchAll(whole)].some((m) => {
    const before = code.slice(Math.max(0, m.index - 60), m.index);
    if (/(?:require|spawn\w*|fork|execFile\w*)\([^)]*$/.test(before) && !/readFileSync\([^)]*$/.test(before)) return false;
    const said = m[0].slice(1, -1);
    if (said.includes('/')) return file.endsWith(said) || said.endsWith('/' + file);
    return !file.includes('/') || new RegExp(`['"\`/]${escaped(dir)}['"\`/]`).test(before);
  });
}

// does this suite open Chromium, itself or by a helper of test/fakes/?
function opensPage(name, { text }) {
  const seen = new Set();
  const opens = (file) => {
    if (seen.has(file) || text[file] === undefined) return false;
    seen.add(file);
    if (file === 'test/browser.js') return true;
    return [...text[file].matchAll(/require\('(\.{1,2}\/[\w./-]+)'\)/g)].some((m) => {
      const to = path.posix.join(path.posix.dirname(file), m[1]);
      return to.startsWith('test/') && opens(to.endsWith('.js') ? to : to + '.js');
    });
  };
  return opens(`test/test_${name}.js`);
}

// files: relative to the repo, with / → { run: Map(suite → why), left: [suites], common: [files] }. run: the short suites
// first (they cost nothing and see most), then the closest. Close = it names many of the changed files, and files that few suites name (one that thirty name says little).
function touched(files, repo, world = read(repo), seconds = () => 1) {
  const { text, notes } = world;
  const suites = Object.keys(text).map((f) => /^test\/test_(\w+)\.js$/.exec(f)?.[1]).filter(Boolean).sort();
  const of = (name) => text[`test/test_${name}.js`];
  const run = new Map();
  const common = [];
  const near = {};
  const take = (names, why, weight = 1) => {
    const list = [...new Set(names)].filter((n) => suites.includes(n));
    for (const n of list) { near[n] = (near[n] || 0) + weight / list.length; if (!run.has(n)) run.set(n, why); }
  };
  const naming = (file) => { const re = namer(file); return suites.filter((n) => re.test(of(n))); };
  const wide = (n) => !opensPage(n, world);
  const told = (file) => {
    const base = path.posix.basename(file);
    return notes.filter((l) => l.includes(file) || l.includes('`' + base + '`')).flatMap((l) => [...l.matchAll(/\btest_(\w+)/g)].map((m) => m[1]));
  };

  for (const file of files) {
    const own = /^test\/test_(\w+)\.js$/.exec(file)?.[1];
    if (own) { take([own], 'elle-même', 100); continue; }
    const close = told(file);
    let named = naming(file);
    let via = '';
    if (!named.length && !close.length && text[file] !== undefined) {
      const re = namer(file);
      const loaders = Object.keys(text).filter((f) => !f.startsWith('test/') && f !== file && re.test(text[f]));
      named = [...new Set(loaders.flatMap((f) => { const n = naming(f); return n.length > COMMON ? [] : n; }))];
      via = ' (par ce qui le charge)';
    }
    if (named.length > COMMON) {
      common.push(file);
      const stem = path.posix.basename(file).replace(/\.\w+$/, '').replace(/-/g, '_');
      named = named.filter((n) => n.split('_').includes(stem) || n.startsWith(stem) || (wide(n) && readsText(of(n), file)));
    }
    take(named, file + via);
    take(close, file + ' (CLAUDE.md)');
  }
  // the suites that read whole folders: any file there may break them, a new one too. Not those that open a page.
  for (const n of suites.filter(wide)) {
    for (const [, dirs] of of(n).matchAll(/readdirSync\(path\.join\(repo((?:, '[\w.-]+')+)\)/g)) {
      const dir = [...dirs.matchAll(/'([\w.-]+)'/g)].map((m) => m[1]).join('/') + '/';
      if (files.some((f) => f.startsWith(dir))) take([n], 'lit tout ' + dir, 0);
    }
  }
  if (files.some((f) => /^public\/.*\.(?:js|html|css)$/.test(f))) take(suites.filter((n) => wide(n) && /\b(?:pageScripts|pageText|phoneText|cssText)\(/.test(of(n))), 'lit toute la page', 0);
  if (files.some((f) => /^(?:server\.js|lib\/routes\/)/.test(f))) take(suites.filter((n) => wide(n) && /\bserver(?:Text|Scripts)\(/.test(of(n))), 'lit toutes les routes', 0);
  const order = [...run.keys()].sort((a, b) => (seconds(a) > SHORT) - (seconds(b) > SHORT) || near[b] - near[a]);
  return { run: new Map(order.map((n) => [n, run.get(n)])), left: suites.filter((n) => !run.has(n)), common };
}

// what this branch changes: since it left develop (or the branch given), what is not committed yet and new files too
function changedFiles(repo, from) {
  const git = (...a) => execFileSync('git', ['-c', 'core.quotepath=off', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split('\n').filter(Boolean);
  const [base] = git('merge-base', 'HEAD', from);
  return [...new Set([...git('diff', '--name-only', '--no-renames', base), ...git('ls-files', '--others', '--exclude-standard')])].sort();
}

module.exports = { touched, changedFiles, opensPage, readsText, read };
