const assert = require('assert');
const [repo] = require('./env').args;
const { parseXml, openTag, attrOf, splice, raw, child, descendants, escText, decodeText, setChildren, rankOf } = require(repo + '/lib/xml-tree');

const xml = '<a><b x="1"/><c>t</c></a>';
const a = parseXml(xml).children[0];
assert.strictEqual(a.name, 'a');
assert.deepStrictEqual(a.children.map((k) => k.name), ['b', 'c']);
const [b, c] = a.children;
assert.ok(b.self);
assert.strictEqual(openTag(xml, b), '<b x="1">');
assert.strictEqual(attrOf(openTag(xml, b), 'x'), '1');
assert.strictEqual(raw(xml, c), '<c>t</c>');
assert.strictEqual(child(a, 'c'), c);
assert.strictEqual(descendants(a, 'b').length, 1);
assert.strictEqual(decodeText(escText('a<b>&')), 'a<b>&');

// same edit form as the Word engine: [start, end, text]
assert.strictEqual(splice('abcdef', [[1, 3, 'X']]), 'aXdef');
assert.throws(() => splice('abcdef', [[1, 4, 'X'], [2, 3, 'Y']]), /structure imbriquée/);

assert.throws(() => parseXml('<a><b></a>', 'Excel'), /XML illisible dans le document Excel/);
assert.throws(() => parseXml('<a>'), /XML illisible dans le document Word/);
// setChildren: its errors name the format of the file being edited (Word by default)
const rank = rankOf(['x:b', 'x:c'], []);
assert.strictEqual(setChildren('<x:a><x:c/></x:a>', [['x:b', '<x:b/>']], rank), '<x:a><x:b/><x:c/></x:a>');
assert.throws(() => setChildren('<x:a><x:c></x:a>', [['x:b', '<x:b/>']], rank), /XML illisible dans le document Word/);
assert.throws(() => setChildren('<x:a><x:c></x:a>', [['x:b', '<x:b/>']], rank, 'Excel'), /XML illisible dans le document Excel/);
assert.throws(() => setChildren('<x:a><x:c></x:a>', [['x:b', '<x:b/>']], rank, 'PowerPoint'), /XML illisible dans le document PowerPoint/);
console.log('xml-tree tests OK');
