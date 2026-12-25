// Un lien symbolique (ou une jonction sous Windows) posé dans le dossier de notes ne fait pas servir par /file/ un
// fichier d'ailleurs ; un fichier importé sous un nom que Windows refuse (« CON.pdf », U+202E) reçoit un nom sûr.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args; // env: fetch() porte le secret local du serveur lancé ici

(async () => {
  const vaultDir = path.join(scratch, 'links-vault');
  const outside = path.join(scratch, 'links-outside');
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Accueil.md'), '# Accueil\n');
  fs.writeFileSync(path.join(vaultDir, 'ici.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  fs.writeFileSync(path.join(outside, 'secret.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  let linked = true;
  try { fs.symlinkSync(outside, path.join(vaultDir, 'Ailleurs'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { linked = false; }
  const { startServer } = require(path.join(repo, 'server'));
  const srv = await startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  try {
    assert.strictEqual((await fetch(`${base}/file/ici.png`)).status, 200, 'un fichier du dossier est servi');
    if (linked) assert.strictEqual((await fetch(`${base}/file/Ailleurs/secret.png`)).status, 404, 'pas à travers un lien');

    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64');
    const imp = async (name) => (await fetch(`${base}/api/import`, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ name, data: pdf }) })).json();
    const con = await imp('CON.pdf');
    assert.strictEqual(path.basename(con.path), '_CON.pdf', JSON.stringify(con));
    const bidi = await imp('facture‮fdp.pdf');
    assert.ok(!/‮/.test(bidi.path), bidi.path);
    if (linked) {
      const r = await fetch(`${base}/api/import`, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ folder: 'Ailleurs', name: 'x.pdf', data: pdf }) });
      assert.strictEqual(r.status, 400, 'pas d\'import à travers un lien');
      assert.ok(!fs.existsSync(path.join(outside, 'x.pdf')));
    }
    console.log('file links: OK' + (linked ? '' : ' (lien symbolique impossible ici : sauté)'));
  } finally {
    await srv.close?.();
  }
  // no exit inside the finally: a failed check ended with code 0 there. Left to end by itself (an exit while a
  // socket is closing aborts Node on Windows), forced only if something still holds it
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 1500).unref());
