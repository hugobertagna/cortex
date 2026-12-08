// Text anyone can put in front of Cortex (a synced note, a mail's HTML, a Google Drive .html) is read in linear time:
// the links of a note (lib/vault.js) and the text of an HTML body (htmlToText of lib/mail.js), same results as before.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'redos-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const { Vault } = require(repo + '/lib/vault');
const { htmlToText } = require(repo + '/lib/mail');
const docs = require(repo + '/lib/docs');

const ms = (fn) => { const t = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - t) / 1e6; };

// ---------- the links of a note ----------
const root = path.join(base, 'vault');
fs.mkdirSync(root, { recursive: true });
const v = new Vault(root);
const N = 60000;
for (const [label, text] of Object.entries({
  'la note du PoC (120 Ko de « [[ »)': '# note\n' + '[['.repeat(N),
  '[[a#': '[[a#'.repeat(N / 2), '[[a|': '[[a|'.repeat(N / 2), '[a](': '[a]('.repeat(N / 2), '[': '['.repeat(2 * N), '](': '[' + ']('.repeat(N),
})) {
  const took = ms(() => v._parse('x.md', text, 0));
  assert.ok(took < 100, `${label} : ${took.toFixed(0)} ms`);
}
// the same links as the patterns used before (compared on random texts and the repo's notes while writing this)
const p = v._parse('n.md', [
  '# Note', 'Voir [[Projet]], [[Dossier/Plan#Étape 2|le plan]] et ![[schéma.png]].', '[[ Espaces ]] [[Note|alias|avec barre]]',
  '[texte](Autre%20note.md) [web](https://ex.fr/a.md) [rel](./Sous/Fiche.md) [cent](50%.md)', '[[[Crochets]]] [[ouvert', '```', '[[DansLeCode]]', '```',
  '[[' + 'x'.repeat(400) + ']]',
].join('\n'), 0);
assert.deepStrictEqual(p.links, ['Projet', 'Dossier/Plan', 'Espaces', 'Note', '[Crochets', 'x'.repeat(400), 'Autre note.md', 'Sous/Fiche.md', '50%.md']);
assert.deepStrictEqual(p.embeds, ['schéma.png']);

// ---------- the text of an HTML mail ----------
const html = '<html><head><title>Promo</title><style>p{color:red}</style></head><body><!-- suivi --><p>Soldes d&eacute;but&eacute;s : &minus;30&nbsp;%</p>'
  + '<ul><li>Vélo</li><li class="x">Casque</li></ul>Ligne<br>suivante<BR />fin<p><a href="https://shop.fr/x">Voir</a> <a href="https://shop.fr/img"><img src="cid:1"></a></p>'
  + '<script>var a = "<p>";</script><table><tr><td>A</td><td>B</td></tr></table>&#233;&#x20AC; &#99999999; a &lt; b</body></html>';
assert.strictEqual(htmlToText(html), '  Soldes débutés : −30 %\n- Vélo\n- Casque\nLigne\nsuivante\nfinVoir https://shop.fr/img\n AB\n\né€ &#99999999; a < b'); // as before, and no crash on &#99999999;
assert.strictEqual(htmlToText('a <> b < c'), 'a <> b < c');
assert.strictEqual(htmlToText('<style>sans fin'), 'sans fin');
for (const [label, s] of [['400 Ko de « <!-- »', '<!--'.repeat(100000)], ['5 Mo de « <!-- »', '<!--'.repeat(1310720)], ['« <a href> » ouverts', '<a href="https://x/">'.repeat(100000)],
  ['« <style> » ouverts', '<style>'.repeat(100000)], ['« < » seuls', '<'.repeat(1e6)], ['« <li » sans fin', '<li'.repeat(100000)], ['« <!-- » puis « --> » au bout', '<!--'.repeat(100000) + '-->']]) {
  const took = ms(() => htmlToText(s));
  assert.ok(took < 200, `${label} : ${took.toFixed(0)} ms`);
}
// only the beginning of a huge body is read (a mail keeps 6 000 characters)
assert.ok(htmlToText('x'.repeat(3 * 1024 * 1024)).length <= 1024 * 1024);
// a Google Drive .html: read whole, in linear time too
(async () => {
  let t = Date.now();
  const r = await docs.bufferText(Buffer.from('<p>début</p>' + '<!--'.repeat(1000000) + '<p>fin</p>'), '.html');
  assert.ok(Date.now() - t < 500, 'Drive .html: ' + (Date.now() - t) + ' ms');
  assert.match(r.text, /début/);
  console.log('textes piégés lus en temps linéaire OK');
})().catch((e) => { console.error(e); process.exit(1); });
