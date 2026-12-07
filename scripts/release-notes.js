#!/usr/bin/env node
// Prints the CHANGELOG.md section of one version (the GitHub release notes, also the « Nouveautés » of the band
// of the installed copies). --signed: the exe are signed (release.yml, with a certificate), no SmartScreen warning.
// Usage: node scripts/release-notes.js 1.1.0 [--signed]
'use strict';
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const signed = args.includes('--signed');
const version = String(args.find((a) => !a.startsWith('--')) || '').replace(/^v/, '');
if (!/^\d+\.\d+\.\d+/.test(version)) { console.error('Usage: node scripts/release-notes.js X.Y.Z'); process.exit(2); }
const text = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
const head = new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\][^\\n]*\\n`, 'm');
const m = head.exec(text);
if (!m) { console.error(`Pas de section [${version}] dans CHANGELOG.md`); process.exit(1); }
const rest = text.slice(m.index + m[0].length);
const end = rest.search(/^## \[/m);
const body = (end < 0 ? rest : rest.slice(0, end)).trim();
const download = `### Télécharger
| Fichier | Pour qui |
|---|---|
| **Cortex-Setup-${version}.exe** | Installeur Windows (raccourcis Bureau + menu Démarrer), recommandé |
| **Cortex-portable-${version}.exe** | Version sans installation |` + (signed ? '' : `

> L'exe n'est pas signé : au premier lancement, Windows SmartScreen affiche « Informations complémentaires » → **Exécuter quand même**.`);
process.stdout.write(`## ✦ Cortex ${version}\n\n${body}\n\n${download}\n`);
