// L'ordre de chargement des scripts de la page (public/index.html, public/m.html) : des scripts classiques qui
// partagent leurs noms de premier niveau. Règle de CLAUDE.md et de la tête de public/app/core.js : ce qui
// s'exécute pendant le chargement d'un script (premier niveau, IIFE, rappel de map/forEach, fonction appelée
// tout de suite, écouteur passé par son nom) n'utilise que ce que ce script ou un script chargé avant déclare.
// Échoue sur un nom déclaré seulement par un script suivant (une function n'existe pas encore), et sur un
// const / let / class du même script utilisé avant sa ligne (TDZ). Dans un corps de fonction ou un rappel
// (exécuté plus tard), tout nom de la page est permis.
'use strict';
const assert = require('assert');
const { pageScripts } = require('./env');
let espree;
try { espree = require('espree'); } catch { throw new Error('espree absent (il vient avec eslint, devDependency) : npm install'); }

// callbacks run at once by the call they are given to (arr.map(fn), new Promise(fn)…)
const ITER = new Set(['map', 'filter', 'forEach', 'reduce', 'reduceRight', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'sort', 'flatMap', 'from', 'replace', 'replaceAll', 'toSorted']);
const GLOBAL_OBJECTS = new Set(['window', 'globalThis', 'self', 'root']);

function patternNames(p, out = []) {
  if (!p) return out;
  switch (p.type) {
    case 'Identifier': out.push(p.name); break;
    case 'ObjectPattern': for (const pr of p.properties) patternNames(pr.type === 'RestElement' ? pr.argument : pr.value, out); break;
    case 'ArrayPattern': for (const e of p.elements) patternNames(e, out); break;
    case 'RestElement': patternNames(p.argument, out); break;
    case 'AssignmentPattern': patternNames(p.left, out); break;
  }
  return out;
}

const children = (n, fn) => {
  for (const k of Object.keys(n)) {
    if (k === 'loc' || k === 'start' || k === 'end' || k === 'range' || k === 'parent') continue;
    const v = n[k];
    if (Array.isArray(v)) v.forEach((x) => x && typeof x.type === 'string' && fn(x, k)); else if (v && typeof v.type === 'string') fn(v, k);
  }
};

// every binding declared anywhere inside a node (shadowing, approximate: a name declared somewhere in a
// function counts as local to all of it)
function localNames(node) {
  const out = new Set();
  (function w(n) {
    if (n.type === 'VariableDeclarator') patternNames(n.id).forEach((x) => out.add(x));
    if ((n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration' || n.type === 'FunctionExpression' || n.type === 'ClassExpression') && n.id) out.add(n.id.name);
    if (/Function/.test(n.type)) for (const p of n.params) patternNames(p).forEach((x) => out.add(x));
    if (n.type === 'CatchClause' && n.param) patternNames(n.param).forEach((x) => out.add(x));
    children(n, w);
  })(node);
  return out;
}

// the X of window.X (globalThis.X…) that a test checks, outside a « ! »: if (window.X && …)
function guardsOf(test) {
  const out = [];
  (function w(n) {
    if (n.type === 'UnaryExpression' && n.operator === '!') return;
    if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && GLOBAL_OBJECTS.has(n.object.name)) out.push(n.property.name);
    if (/Function/.test(n.type)) return;
    children(n, w);
  })(test);
  return out;
}

// scripts: [{ file, text }] in load order (module scripts left out: they run last, in their own scope).
// Returns the faults, one line each.
function checkLoadOrder(scripts) {
  const parsed = scripts.map((s, i) => ({ f: s.file, i, ast: espree.parse(s.text, { ecmaVersion: 'latest', sourceType: 'script', loc: true, range: true }) }));
  // name → { fi: index of the script, kind, start, end, line, fn: the function to follow when it is called }
  const decls = new Map();
  for (const P of parsed) {
    for (const st of P.ast.body) {
      if (st.type === 'FunctionDeclaration') decls.set(st.id.name, { fi: P.i, kind: 'function', fn: st, start: st.start, end: st.end, line: st.loc.start.line });
      else if (st.type === 'ClassDeclaration') decls.set(st.id.name, { fi: P.i, kind: 'class', cls: st, start: st.start, end: st.end, line: st.loc.start.line });
      else if (st.type === 'VariableDeclaration') {
        for (const d of st.declarations) {
          const fn = d.init && /Function|Arrow/.test(d.init.type) ? d.init : null;
          for (const n of patternNames(d.id)) decls.set(n, { fi: P.i, kind: st.kind, fn, start: d.start, end: d.end, line: d.loc.start.line });
        }
      }
    }
    // window.X = … (or root.X = … in a shared file): a name the page gets from this script, once it has run
    (function w(n) {
      if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && !n.left.computed && n.left.object.type === 'Identifier'
        && GLOBAL_OBJECTS.has(n.left.object.name) && !decls.has(n.left.property.name)) {
        decls.set(n.left.property.name, { fi: P.i, kind: 'window', start: n.start, end: n.end, line: n.loc.start.line });
      }
      children(n, w);
    })(P.ast);
  }

  const faults = [];
  const followed = new Set();
  // node: what runs now, in script P, while script R (the one loading) runs its top-level statement at topStart
  function run(node, P, locals, chain, topStart, R, guarded = new Set()) {
    const ref = (name, n) => {
      if (locals.has(name) || guarded.has(name)) return;
      const d = decls.get(name);
      if (!d) return;
      const via = chain.length ? ' via ' + chain.join(' > ') : '';
      if (d.fi > R.i) faults.push(`${P.f}:${n.loc.start.line} ${name} : déclaré plus loin, dans ${parsed[d.fi].f}:${d.line} (au chargement de ${R.f}${via})`);
      else if (d.fi === R.i && (d.kind === 'const' || d.kind === 'let' || d.kind === 'class') && d.start > topStart
        && !(P.i === R.i && d.start <= n.start && n.start < d.end)) {
        faults.push(`${P.f}:${n.loc.start.line} ${name} : utilisé avant sa déclaration ligne ${d.line} de ${R.f} (TDZ${via})`);
      }
    };
    const defaults = (p) => {
      if (!p) return;
      if (p.type === 'AssignmentPattern') { defaults(p.left); w(p.right, p, 'right'); }
      else if (p.type === 'ObjectPattern') p.properties.forEach((pr) => { if (pr.type === 'RestElement') defaults(pr.argument); else { if (pr.computed) w(pr.key, pr, 'key'); defaults(pr.value); } });
      else if (p.type === 'ArrayPattern') p.elements.forEach(defaults);
      else if (p.type === 'RestElement') defaults(p.argument);
    };
    function w(n, parent, key) {
      switch (n.type) {
        case 'Identifier': ref(n.name, n); return;
        case 'FunctionDeclaration': return; // runs when called
        case 'FunctionExpression': case 'ArrowFunctionExpression': {
          const iife = parent && parent.type === 'CallExpression' && key === 'callee';
          const iter = parent && parent.type === 'CallExpression' && key === 'arguments' && parent.callee.type === 'MemberExpression'
            && !parent.callee.computed && ITER.has(parent.callee.property.name);
          const promise = parent && parent.type === 'NewExpression' && parent.callee.type === 'Identifier' && parent.callee.name === 'Promise';
          if (iife || iter || promise) { n.params.forEach(defaults); w(n.body, n, 'body'); }
          return;
        }
        case 'ClassDeclaration': case 'ClassExpression':
          if (n.superClass) w(n.superClass, n, 'superClass');
          for (const m of n.body.body) {
            if (m.computed) w(m.key, m, 'key');
            if (m.type === 'PropertyDefinition' && m.static && m.value) w(m.value, m, 'value');
            if (m.type === 'StaticBlock') m.body.forEach((x) => w(x, m, 'body'));
          }
          return;
        case 'MemberExpression':
          w(n.object, n, 'object');
          if (n.computed) w(n.property, n, 'property');
          return;
        case 'Property':
          if (n.computed) w(n.key, n, 'key');
          w(n.value, n, 'value');
          return;
        case 'MethodDefinition': case 'PropertyDefinition':
          if (n.computed) w(n.key, n, 'key');
          return;
        case 'VariableDeclarator':
          defaults(n.id);
          if (n.init) w(n.init, n, 'init');
          return;
        case 'IfStatement': case 'ConditionalExpression': case 'LogicalExpression': {
          // if (window.X) X.f(), window.X && X.f(), window.X ? X.f() : …: X is only used once it exists
          const test = n.type === 'LogicalExpression' ? n.left : n.test;
          const then = n.type === 'LogicalExpression' ? n.right : n.consequent;
          const guards = n.type === 'LogicalExpression' && n.operator !== '&&' ? [] : guardsOf(test);
          w(test, n, 'test');
          if (guards.length) {
            const save = guarded;
            guarded = new Set([...guarded, ...guards]);
            w(then, n, 'consequent');
            guarded = save;
          } else w(then, n, 'consequent');
          if (n.alternate) w(n.alternate, n, 'alternate');
          return;
        }
        case 'LabeledStatement': w(n.body, n, 'body'); return;
        case 'BreakStatement': case 'ContinueStatement': return;
        case 'UnaryExpression':
          // typeof x of a name not declared yet answers 'undefined' without throwing (but a TDZ name throws)
          if (n.operator === 'typeof' && n.argument.type === 'Identifier') {
            const d = decls.get(n.argument.name);
            if (d && d.fi > R.i) return;
          }
          break;
        case 'CallExpression': case 'NewExpression': {
          w(n.callee, n, 'callee');
          n.arguments.forEach((a) => w(a, n, 'arguments'));
          // a function of the page called now: what its body uses is needed now too
          if (n.callee.type === 'Identifier' && !locals.has(n.callee.name)) {
            const d = decls.get(n.callee.name);
            if (d && d.fi <= R.i && (d.fn || d.cls)) {
              const fnNode = d.fn || d.cls.body.body.find((m) => m.kind === 'constructor')?.value;
              const key2 = n.callee.name + '@' + R.i + '@' + topStart;
              if (fnNode && !chain.includes(n.callee.name) && !followed.has(key2)) {
                followed.add(key2);
                run(fnNode.body, parsed[d.fi], localNames(fnNode), [...chain, n.callee.name], topStart, R, guarded);
              }
            }
          }
          return;
        }
      }
      children(n, (c, k) => w(c, n, k));
    }
    w(node, null, null);
  }

  for (const P of parsed) {
    for (const st of P.ast.body) {
      if (st.type === 'FunctionDeclaration') continue;
      // names declared inside a statement that is not a declaration (an IIFE, a block…) are its own
      const locals = new Set();
      if (st.type !== 'VariableDeclaration' && st.type !== 'ClassDeclaration') {
        for (const x of localNames(st)) {
          const d = decls.get(x);
          if (!d || d.fi !== P.i || d.start < st.start || d.start > st.end) locals.add(x);
        }
      }
      run(st, P, locals, [], st.start, P);
    }
  }
  return [...new Set(faults)];
}

// ---------- the checker itself finds what it must (else this test could pass on anything) ----------
const bad = checkLoadOrder([
  { file: 'a.js', text: [
    "'use strict';",
    "document.addEventListener('x', onLater);", // a listener given by name, declared by the next script
    'const v = useB();', // a function of this script, called now, that uses a const of the next script
    'function useB() { return B_CONST; }',
    'console.log(early);', // TDZ
    'const early = 1;',
    '(() => fnLater())();', // an IIFE calling a function of the next script
    "[1].forEach(() => B_CONST);", // a callback run at once
    'new Klass();', // a class used before its line
    'class Klass {}',
    // what runs later is fine
    'function cb() { return B_CONST + fnLater(); }',
    "document.addEventListener('y', () => fnLater());",
    "setTimeout(() => B_CONST);",
    'const ok = () => B_CONST;',
    "if (typeof Later === 'undefined') console.log(v);", // typeof of a name not declared yet: no error
    'if (window.Later) Later.go();', // used only once it exists
    'Later.go();', // used before b.js has put it on window
  ].join('\n') },
  { file: 'b.js', text: "const B_CONST = 1;\nfunction onLater() {}\nfunction fnLater() { return a1; }\nwindow.Later = {};\nconst a1 = useB();" },
]);
const expect = [
  /^a\.js:2 onLater : déclaré plus loin, dans b\.js:2/,
  /^a\.js:4 B_CONST : déclaré plus loin, dans b\.js:1 \(au chargement de a\.js via useB\)/,
  /^a\.js:5 early : utilisé avant sa déclaration ligne 6/,
  /^a\.js:7 fnLater : déclaré plus loin/,
  /^a\.js:8 B_CONST : déclaré plus loin/,
  /^a\.js:9 Klass : utilisé avant sa déclaration ligne 10/,
  /^a\.js:17 Later : déclaré plus loin, dans b\.js:4/,
];
for (const re of expect) assert.ok(bad.some((f) => re.test(f)), `le vérificateur doit trouver ${re} :\n${bad.join('\n')}`);
assert.strictEqual(bad.length, expect.length, 'rien de plus (ce qui tourne plus tard est permis) :\n' + bad.join('\n'));
// b.js runs after a.js: all of it is there (useB, B_CONST)
assert.ok(!bad.some((f) => f.startsWith('b.js')), bad.join('\n'));

// ---------- the real pages ----------
let checked = 0;
for (const page of ['index.html', 'm.html']) {
  const scripts = pageScripts('/', page).filter((s) => !s.module);
  checked += scripts.length;
  const faults = checkLoadOrder(scripts);
  // two scripts of a page declaring the same top-level name: the last one silently replaces the other's function
  const seen = new Map();
  for (const s of scripts) for (const [, name] of s.text.matchAll(/^(?:async )?(?:function\*?|const|let|class) ([\w$]+)/gm)) {
    assert.ok(!seen.has(name) || seen.get(name) === s.file, `public/${page} : « ${name} » déclaré dans ${seen.get(name)} et dans ${s.file}`);
    seen.set(name, s.file);
  }
  assert.deepStrictEqual(faults, [], `public/${page} : nom utilisé au chargement avant d'exister :\n  ${faults.join('\n  ')}`);
}

console.log(`load order: OK (${checked} scripts de index.html et m.html, ${bad.length} fautes trouvées dans l'essai)`);
