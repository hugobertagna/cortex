// The fake LibreOffice of the tests: a Node script (a .cmd cannot be started without a shell). It records what it received
// and writes a small PDF in --outdir, as soffice --convert-to pdf does. Never a real LibreOffice.
'use strict';
const fs = require('fs');
const path = require('path');

function fakeSoffice(dir) {
  const log = path.join(dir, 'soffice-calls.json');
  const file = path.join(dir, 'soffice.js');
  const code = [
    "const fs = require('fs'), path = require('path'), url = require('url');",
    'const args = process.argv.slice(2);',
    "const out = args[args.indexOf('--outdir') + 1];",
    'const src = args[args.length - 1];',
    "const env = args.find((a) => a.startsWith('-env:UserInstallation=')).slice(22);",
    'const log = ' + JSON.stringify(log) + ';',
    "const calls = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : [];",
    'calls.push({ args, profileExists: fs.existsSync(url.fileURLToPath(env)), srcExists: fs.existsSync(src) });',
    'fs.writeFileSync(log, JSON.stringify(calls));',
    "fs.writeFileSync(path.join(out, path.basename(src).replace(/\\.[^.]*$/, '') + '.pdf'), '%PDF-1.4\\n%fake ' + calls.length + '\\n%' + '%EOF');",
  ].join('\n');
  fs.writeFileSync(file, code);
  return { file, calls: () => (fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : []) };
}

module.exports = { fakeSoffice };
