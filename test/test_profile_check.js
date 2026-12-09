// « Vérifier mon profil » (lib/profile-check.js): Claude's corrections are proposed one by one, never written;
// a line not found (or found twice) is skipped; accepting a removal takes the line out (journaled, undoable).
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');
const { checkProfile, CHECK_SYSTEM } = require(repo + '/lib/profile-check');

const root = fs.mkdtempSync(path.join(scratch, 'pcheck-'));
fs.mkdirSync(path.join(root, 'Moi'));
fs.writeFileSync(path.join(root, 'Moi.md'), '# Moi\n\n## Identité\n- Je m\'appelle Mathéo.\n- Je suis en 2e année de BTS (2024-2025).\n');
fs.writeFileSync(path.join(root, 'Moi', 'Santé.md'), '# Santé\n\n## Soins\n- Je vais chez un ostéopathe à Lyon.\n- Je consulte un ostéopathe à Lyon.\n- Je chausse probablement du 46.\n');
const v = new Vault(root).scan();
const profile = new Profile(v);

(async () => {
  assert.match(CHECK_SYSTEM, /doublon/);
  let prompt = '';
  const answer = JSON.stringify([
    { kind: 'doublon', note: 'Moi/Santé', line: 'Je consulte un ostéopathe', fact: '', reason: 'même chose que « Je vais chez un ostéopathe à Lyon »' },
    { kind: 'dépassé', note: 'Moi', line: '2e année de BTS', fact: 'J\'ai fini mon BTS en 2025.', reason: 'l\'année 2024-2025 est passée' },
    { kind: 'vague', note: 'Moi/Santé', line: 'chausse probablement', fact: '', reason: 'supposition sans source' },
    { kind: 'doublon', note: 'Moi/Santé', line: 'ostéopathe à Lyon', fact: '', reason: 'deux lignes : ambigu' },
    { kind: 'dépassé', note: 'Moi', line: 'ligne qui n\'existe pas', fact: 'x', reason: 'inventé' },
  ]);
  const r = await checkProfile(profile, async (o) => { prompt = o.prompt; return 'Voici :\n' + answer; }, { now: () => Date.parse('2026-12-09') });
  assert.match(prompt, /Date du jour : 9 décembre 2026/);
  assert.match(prompt, /Je chausse probablement du 46/, 'the sheets are sent');
  assert.deepStrictEqual(r, { proposed: 3, skipped: 2, checked: true });
  // nothing written
  assert.match(fs.readFileSync(path.join(root, 'Moi', 'Santé.md'), 'utf8'), /Je consulte un ostéopathe/);
  const rm = profile.suggestions.find((s) => s.remove && /consulte/.test(s.fact));
  assert.ok(rm && rm.fiche === 'Moi/Santé' && /doublon/.test(rm.reason));
  const upd = profile.suggestions.find((s) => s.replaces === '2e année de BTS');
  assert.strictEqual(upd.fact, 'J\'ai fini mon BTS en 2025.');
  // the same check again: nothing proposed twice
  const again = await checkProfile(profile, async () => answer, { now: () => Date.parse('2026-12-09') });
  assert.strictEqual(again.proposed, 0);
  // accepted: the duplicate goes, the update replaces its line
  const a1 = profile.accept(rm.id);
  assert.ok(a1.removed);
  v.scan();
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'Moi', 'Santé.md'), 'utf8'), /Je consulte un ostéopathe/);
  assert.match(fs.readFileSync(path.join(root, 'Moi', 'Santé.md'), 'utf8'), /Je vais chez un ostéopathe/);
  assert.ok(profile.journal.some((e) => e.kind === 'supprimé' && e.origin === 'vérification'), 'journaled: undoable');
  assert.ok(profile.accept(upd.id).added);
  v.scan();
  assert.match(fs.readFileSync(path.join(root, 'Moi.md'), 'utf8'), /J'ai fini mon BTS en 2025\./);
  // a removal whose line is gone meanwhile: nothing done
  const vague = profile.suggestions.find((s) => s.remove && /chausse/.test(s.fact));
  fs.writeFileSync(path.join(root, 'Moi', 'Santé.md'), '# Santé\n\n## Soins\n- Je vais chez un ostéopathe à Lyon.\n');
  v.scan();
  assert.strictEqual(profile.accept(vague.id).removed, false);
  // an unreadable answer: an error, nothing proposed
  await assert.rejects(checkProfile(profile, async () => 'Désolé.'), /illisible/);
  console.log('profile check: OK');
})().catch((e) => { console.error(e); process.exit(1); });
