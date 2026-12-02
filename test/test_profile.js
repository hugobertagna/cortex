const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');

const root = fs.mkdtempSync(path.join(scratch, 'pv-'));
const v = new Vault(root).scan();
const p = new Profile(v);
assert.strictEqual(p.note(), null);
assert.strictEqual(p.promptText(), null, 'no profile yet');
p.create();
assert.ok(p.note() && /## Compétences/.test(p.note().content));
assert.strictEqual(p.promptText(), null, 'empty sections are not sent to the AI');

// facts go to the end of their section, in order; unknown sections fall back to "À retenir"
assert.deepStrictEqual(p.addFact('Matériel et outils', 'Raspberry Pi 5 avec Docker'), { added: true, section: 'Matériel et outils', target: 'Moi' });
p.addFact('materiel', '- NAS Synology'); // accent-free / prefix section name, leading dash removed
p.addFact('Compétences', 'Python, Bash, pentest web');
p.addFact('n\'importe quoi', 'Aime le café serré');
const c = p.note().content;
const sec = (name) => c.split(`## ${name}\n`)[1].split('\n## ')[0];
assert.match(sec('Matériel et outils'), /^- Raspberry Pi 5 avec Docker\n- NAS Synology\n/);
assert.match(sec('Compétences'), /^- Python, Bash, pentest web\n/);
assert.match(sec('À retenir'), /- Aime le café serré/);
assert.strictEqual(p.addFact('Compétences', 'python, bash,  pentest web').added, false, 'duplicate (case/space/accents)');
// what the AI reads: filled sections only
const t = p.promptText();
assert.match(t, /## Matériel et outils\n- Raspberry Pi 5/);
assert.ok(!/## Objectifs/.test(t), 'empty section left out');
// every change is undoable through the version history
assert.ok(v.history.list('Moi').length >= 3);
assert.strictEqual(v.history.list('Moi')[0].reason, 'ai');

// proposals: stored, deduplicated, accepted (with an edit) or dismissed, persisted
const a = p.suggest({ section: 'Objectifs', fact: 'Passer la certification OSCP en 2027', reason: 'mentionné dans la conversation' });
assert.strictEqual(a.status, 'proposé');
assert.strictEqual(p.suggest({ section: 'Objectifs', fact: 'passer la certification OSCP en 2027' }).status, 'déjà proposé, en attente de réponse');
assert.strictEqual(p.suggest({ section: 'Matériel', fact: 'NAS Synology' }).status, 'déjà dans le profil');
const b = p.suggest({ section: 'Préférences', fact: 'Préfère les réponses courtes' }).suggestion;
assert.strictEqual(new Profile(v).suggestions.length, 2, 'proposals survive a restart');
p.accept(a.suggestion.id, { fact: 'Passer l\'OSCP avant fin 2027' });
p.dismiss(b.id);
assert.strictEqual(p.suggestions.length, 0);
assert.match(p.note().content, /## Objectifs\n- Passer l'OSCP avant fin 2027/);
assert.ok(!/réponses courtes/.test(p.note().content));
console.log('profile tests OK');
