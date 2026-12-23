// La lecture d'un mail (public/mail-view.js), à partir du texte déjà en cache : en-tête, liens montrés par leur libellé
// avec leur vrai site, adresses de suivi jamais étalées, blocs répétés, citations et signature repliées, texte d'origine ;
// un mail piégé (HTML, faux liens, pixels), le temps de lecture d'un texte fait pour ralentir, et dans Chromium le PC
// (onglet, vue d'à côté) et le téléphone, en clair et en sombre : rien ne sort du serveur d'essai.
/* global window, document, getComputedStyle, state, openNote, openSide, openNoteView, goScreen -- dans page.evaluate, côté page */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const Mail = require(repo + '/public/mail-view');
const mails = require('./fixtures/mails');
const { mailItem, dataDir } = require(repo + '/lib/items');
const { tidy, htmlToText } = require(repo + '/lib/mail');

const text = (h) => h.replace(/<[^>]*>/g, '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const count = (h, re) => (h.match(re) || []).length;
const item = (r) => mailItem({ ...r, text: tidy(r.text) }, { id: 'g1', label: 'Gmail essai' });
const show = (r) => { const it = item(r); return Mail.body(it.content, { subject: it.mail.subject }); };

// ---------- a shop's letter ----------
{
  const h = show(mails.shop);
  const t = text(h);
  assert.ok(!t.includes('gAAAAAB') && !t.includes('utm_') && !t.includes(']('), 'aucune adresse de suivi étalée : ' + t);
  assert.ok(h.includes(`href="https://manage.lettres-suivi.example/subscriptions/web-view?${mails.CODES.replace(/&/g, '&amp;')}"`), 'le lien garde son adresse entière');
  assert.match(h, /<span class="mv-l">Voir en ligne<\/span> <span class="mv-site">manage\.lettres-suivi\.example<\/span>/);
  assert.strictEqual(count(h, /mv-aside/g), 2, 'voir en ligne, se désabonner : discrets');
  assert.strictEqual(count(h, /VOIR MES AVANTAGES/g), 1, 'le bloc écrit deux fois, une fois');
  assert.ok(h.includes('<p class="mv-bits"><span>STATUT</span> <span>POINTS30</span></p>'), 'les mots isolés sur une ligne');
  assert.strictEqual(count(h, /<li>/g), 3);
  assert.ok(h.includes('<p class="mv-h">TA COMMANDE N° 20417</p>') && h.includes('<b>42,90 €</b>'));
  assert.match(h, /<span class="mv-l">lebonballon\.example\/aide\/livraison…<\/span><\/a>\./, 'une adresse seule : son site et sa page, le point reste dehors');
  assert.match(h, /mv-many">(?:<a [^>]*>.*?<\/a> ?){4}<\/p>/, 'le menu du bas ensemble');
}
// ---------- an answer ----------
{
  const h = show(mails.reply);
  assert.ok(h.includes('à 9 h, et on prend le train de 9 h 24. Pense à prendre de bonnes chaussures, le chemin est encore humide.</p>'), 'les lignes coupées par le programme se suivent');
  assert.ok(h.includes('12 rue des Lilas<br>69000 Lyon') && h.includes('À samedi,<br>Jeanne</p>'), 'une adresse, une signature gardent leurs lignes');
  assert.match(h, /<details class="mv-fold"><summary>Signature<\/summary>.*Les Marcheurs/);
  assert.match(h, /<details class="mv-fold"><summary>Message précédent<\/summary>.*Camille Martin &lt;camille\.martin@exemple\.fr&gt; a écrit :.*Toujours d&#39;accord/);
  assert.strictEqual(count(h, /<details class="mv-fold"/g), 3, 'le message d\'avant celui d\'avant, replié dedans');
  assert.strictEqual(count(h, /<details/g), count(h, /<\/details>/g));
  assert.ok(!/&gt; ?(?:Bonjour|Une sortie)/.test(h), 'plus de « > »');
}
// ---------- Outlook ----------
{
  const h = show(mails.outlook);
  assert.ok(!text(h).includes('cid:') && !text(h).includes('xxxx') && !text(h).includes('logo.png'), text(h));
  assert.match(h, /<span class="mv-l">Lien de la réunion :<\/span> <span class="mv-site">reunion\.example<\/span>/);
  assert.match(h, /Le plan est sur le site <a [^>]*><span class="mv-l">ecole\.example\/plan<\/span><\/a> de l&#39;école\./);
  assert.match(h, /<details class="mv-fold"><summary>Message précédent<\/summary><div class="mv-in"><p class="mv-p mv-dim">De : Camille.*Objet : Réunion de rentrée<\/p><p class="mv-p">Bonjour, à quelle heure est la réunion \?<\/p><\/div><\/details>/);
  assert.ok(h.includes('<p class="mv-p mv-dim">Envoyé de mon iPhone</p>'));
  assert.ok(!h.includes('____') && !h.includes('mv-hr'));
}
// ---------- what stays visible ----------
assert.match(Mail.html('---------- Forwarded message ---------\nDe : A <a@b.fr>\nDate: lundi\nSubject: x\nTo: b@c.fr\n\nLe contenu', { subject: 'Fwd: x' }), /<details class="mv-fold" open>/, 'un mail transféré est ouvert');
assert.match(Mail.html('Voir dessous\n\nLe 3 déc. 2026, Jo <a@b.fr> a écrit :\nLe contenu', { subject: 'TR: x' }), /<details class="mv-fold" open>/);
assert.match(Mail.html('> tout est cité\n> 1\n> 2\n> 3\n> 4'), /mv-fold" open/, 'rien au-dessus : ouvert');
assert.match(Mail.html('Ta question :\n\n> on part à 9 h ?\n\nOui !'), /<blockquote class="mv-q"><p class="mv-p">on part à 9 h \?<\/p><\/blockquote><p class="mv-p">Oui !<\/p>/);
assert.ok(!Mail.html('Le 3 décembre, on part à 9 h :\nprends un sac').includes('details'), 'une phrase n\'est pas une citation');
assert.ok(!Mail.html('De : Lyon\nÀ : Paris\nDépart 9 h').includes('details'), 'un billet de train non plus');
assert.strictEqual(Mail.html('Ton code :\n\n482913'), '<p class="mv-p">Ton code :</p><p class="mv-p">482913</p>');
assert.strictEqual(Mail.html('Même phrase.\n\nMême phrase.'), '<p class="mv-p">Même phrase.</p><p class="mv-p">Même phrase.</p>', 'un texte répété sans lien reste');
assert.strictEqual(Mail.html('\u034f \u200c \u034f \u200c\n\n\n\nBonjour\u00ad'), '<p class="mv-p">Bonjour</p>', 'le remplissage invisible');
assert.strictEqual(Mail.html('2 * 3 * 4 et a*b*c'), '<p class="mv-p">2 * 3 * 4 et a*b*c</p>');
assert.match(Mail.html('a [voir [ici]](https://x.example/a_(b)) fin'), /a <a [^>]*href="https:\/\/x\.example\/a_\(b\)"[^>]*><span class="mv-l">voir \[ici\]<\/span>.*<\/a> fin/);
assert.match(Mail.html('[Fin coupée](https://x.example/' + 'a'.repeat(300)), /^<p class="mv-btns"><a [^>]*><span class="mv-l">Fin coupée<\/span>/, 'un texte coupé par le cache au milieu d\'une adresse');
assert.match(Mail.html('[\nUn libellé\nsur deux lignes\n](https://x.example/)'), /<span class="mv-l">Un libellé sur deux lignes<\/span>/);
assert.match(Mail.html('(voir https://x.example/a).'), /\(voir <a [^>]*href="https:\/\/x\.example\/a"[^>]*>.*<\/a>\)\./);
assert.match(Mail.html('http:// et https://'), /http:\/\/ et https:\/\//);
assert.ok(Mail.body('De : a\n\n').includes('(pas de texte)'));
assert.ok(Mail.body('De : a\n\n[https://x.example/a.png]').includes('que des images'));
// a mail that came as HTML only (htmlToText): nothing lost
assert.match(Mail.html(tidy(htmlToText('<p>Bonjour</p><p><a href="https://x.example/p?u=1"><img src="i.png"></a></p>'))), /Bonjour.*x\.example\/p…/s);
// each word of the text is still there, seen or folded
for (const r of [mails.shop, mails.reply]) {
  const t = text(show(r));
  for (const w of r.text.replace(/\(?<?https?:\/\/[^\s)>]*[)>]?/g, ' ').split(/[\s>[\]*]+/)) if (/[\p{L}\p{N}]/u.test(w)) assert.ok(t.includes(w.replace(/[<>*]/g, '')), 'mot perdu : ' + w);
}

// ---------- the head ----------
{
  const it = item(mails.reply);
  const h = Mail.head(it.mail, it.content);
  assert.match(h, /mv-av mv-t\d" aria-hidden="true">J</);
  assert.ok(h.includes('<b class="mv-name">Jeanne Dubois</b> <span class="mv-addr">jeanne.dubois@exemple.org</span>'));
  assert.match(h, /lundi 14 décembre 2026<span> à \d\d:12<\/span>/);
  assert.match(h, /À<\/span> Camille Martin et 2 autres<\/summary>/);
  assert.match(h, /Cc<\/span> Nadia Petit &lt;nadia@exemple\.org&gt;/);
  assert.match(h, /<span>Association<\/span>/);
  assert.match(Mail.head({ from: 'support@ma-banque.example <x@pirate.example>' }), /mv-addr">x@pirate\.example/, 'la vraie adresse est toujours écrite');
  assert.ok(Mail.head({}).includes('Expéditeur inconnu') && Mail.head(undefined, undefined));
}

// its style: only the variables of the two palettes (as test_theme asks of public/css/), nothing loaded
assert.ok(!/#[0-9a-f]{3,8}\b|\brgba?\(|url\(|@import/i.test(fs.readFileSync(path.join(repo, 'public', 'mail-view.css'), 'utf8')), 'mail-view.css : couleurs des palettes seulement');

// ---------- a trap ----------
{
  const it = item(mails.trap);
  const h = Mail.head(it.mail, it.content) + show(mails.trap);
  // only the tags and attributes this file writes; each value in quotes, without a quote inside
  const tags = [...h.matchAll(/<\/?([a-z0-9]+)((?:\s[^<>]*)?)>/gi)];
  assert.strictEqual(tags.length, count(h, /</g), 'pas un « < » du mail ne reste');
  for (const [, name, attrs] of tags) {
    assert.ok(['header', 'span', 'div', 'b', 'time', 'p', 'a', 'br', 'details', 'summary', 'pre', 'ul', 'li', 'hr', 'blockquote'].includes(name), name);
    assert.ok(/^(?:\s(?:class|href|target|rel|title|datetime|aria-label|aria-hidden)="[^"]*"|\sopen)*$/.test(attrs), name + attrs);
  }
  const hrefs = [...h.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 5 && hrefs.every((u) => /^https:\/\/[^/]/.test(u)), hrefs.join('\n'));
  assert.strictEqual(count(h, /mv-lie">mène à pirate\.example/g), 3, 'les trois libellés qui mentent sont dits : ' + h);
  assert.ok(h.includes('xn--') && !/аррӏе/.test(h), 'un nom qui imite des lettres latines est montré tel qu\'il est');
  assert.ok(!/[\u202a-\u202e\ue000-\ue003]/.test(h), 'ni marque de retournement, ni marque interne');
  assert.ok(!h.includes('pixel.png'));
}
const lie = (label, url) => Mail.html(`[${label}](${url})`).includes('mv-lie');
assert.ok(!lie('www.banque.example', 'https://clients.banque.example/x') && lie('www.banque.example.pirate.example', 'https://banque.example'));
assert.ok(!lie('facture.pdf', 'https://x.example/') && !lie('impots.gouv.fr', 'https://cfspart.impots.gouv.fr/') && lie('impots.gouv.fr', 'https://pirate.gouv.fr.example/'));

// ---------- read in linear time ----------
for (const [label, s] of Object.entries({
  '[': '['.repeat(20000), ']': ']'.repeat(20000), '](https://': '](https://a'.repeat(2000), '[a](https://a': '[a](https://a'.repeat(1500), '<https://': 'x <https://a> '.repeat(1400),
  'https://(((': 'https://' + '('.repeat(19000), 'https:// seuls': 'https://'.repeat(2500), '>': '>'.repeat(20000), '> par ligne': '>\n'.repeat(10000), '>>> imbriqués': Array.from({ length: 150 }, (_, i) => '>'.repeat(i)).join('\n'),
  '*': '*a '.repeat(6600), '**': '*'.repeat(20000), 'Le 1': 'Le 1 a écrit\n'.repeat(1500), 'De :': 'De : x\nDate : y\n'.repeat(1200), '--': '--\n'.repeat(6600), '--\\na': '--\na\n'.repeat(4000), blancs: ' \u200c'.repeat(10000), '- ': '- a\n'.repeat(5000), blocs: '[a](https://a.fr)\n\n'.repeat(1000), 'a.': 'a.'.repeat(10000), '[a.a.](u)': `[${'a.'.repeat(190)}](https://a.fr)\n`.repeat(45), '\uE000': '\uE0001\uE001'.repeat(6000),
})) {
  const t0 = process.hrtime.bigint();
  Mail.html(s);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 2000, `${label} : ${ms.toFixed(0)} ms`); // 35 s before the bounds; well under 0.1 s on a quiet PC
}

// ---------- in Chromium ----------
const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('lecture d\'un mail : OK (navigateur sauté : ' + why + ')');
};
(async () => {
  let pw;
  try { pw = require('playwright'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'mv-'));
  fs.writeFileSync(path.join(vaultDir, 'Bienvenue.md'), '# Bienvenue\n');
  const dir = dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'mail'), { recursive: true });
  // a cache written before this version: nothing is synced again (the account has no password, nothing is asked of a server)
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ id: 'g1', type: 'gmail', label: 'Gmail essai', user: 'camille.martin@exemple.fr', paused: true }]));
  fs.writeFileSync(path.join(dir, 'mail', 'g1.jsonl'), mails.all.map((r) => JSON.stringify({ ...r, text: tidy(r.text) })).join('\n') + '\n');
  const { startServer } = require(repo + '/server');
  const { browserTrust } = require('./env');
  const srv = await startServer({ vaultDir, port: 0, log: () => {} });
  const origin = `http://127.0.0.1:${srv.port}`;
  const ids = Object.fromEntries(['shop', 'reply', 'outlook', 'trap'].map((k) => [k, item(mails[k]).id]));
  const bad = [];
  const contrast = () => { // every text of the mail against the first filled background behind it: 4.5 at least
    const cv = document.createElement('canvas'); cv.width = cv.height = 1;
    const g = cv.getContext('2d', { willReadFrequently: true });
    const over = (colors) => { g.clearRect(0, 0, 1, 1); for (const c of colors) { g.fillStyle = c; g.fillRect(0, 0, 1, 1); } return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const lum = (c) => { const [r, v, b] = c.map((x) => { const y = x / 255; return y <= 0.03928 ? y / 12.92 : ((y + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * v + 0.0722 * b; };
    const low = [];
    for (const e of document.querySelectorAll('.mv *')) {
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) || !e.getClientRects().length) continue;
      const stack = [];
      for (let p = e; p; p = p.parentElement) stack.unshift(getComputedStyle(p).backgroundColor);
      const a = lum(over(stack));
      const b = lum(over([...stack, getComputedStyle(e).color]));
      const r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (r < 4.5) low.push(`${e.className} ${r.toFixed(2)}`);
    }
    return low;
  };
  const wide = () => [...document.querySelectorAll('.mv *')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > e.closest('.mv').getBoundingClientRect().right + 1).map((e) => e.className);
  // the theme changed in the page, as Réglages (PC) or the system (telephone) does: one load for the two
  try {
    await Promise.all([false, true].map(async (phone) => {
      const at = phone ? 'téléphone' : 'PC';
      const ctx = await chrome.newContext({ ...(phone ? pw.devices['iPhone 13'] : { viewport: { width: 1440, height: 900 } }), deviceScaleFactor: 1, colorScheme: 'dark' });
      await browserTrust(ctx, srv);
      await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.origin === origin || ['data:', 'blob:'].includes(u.protocol)) return r.continue(); bad.push(`${at} : ${u.href}`); return r.abort(); });
      await ctx.addInitScript((ph) => { try { if (!ph) localStorage.setItem('cortexTheme', 'dark'); localStorage.setItem('cortex.graph3d', 'false'); } catch { /* */ } }, phone); // the phone: « Comme le système »
      const page = await ctx.newPage();
      page.setDefaultTimeout(20000);
      page.on('pageerror', (e) => bad.push(`${at} : ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') bad.push(`${at} : ${m.text()}`); });
      await page.goto(origin + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
      if (phone) await page.evaluate(() => goScreen('notes')); else await page.waitForFunction(() => state.notes?.length && state.vaultPath);
      const root = phone ? '#mailIn' : '#docBody';
      const open = async (k) => {
        await page.evaluate(([id, ph]) => (ph ? openNoteView(id) : openNote(id)), [ids[k], phone]);
        await page.waitForFunction(([s, who]) => document.querySelector(`${s} .mv .mv-name`)?.textContent === who, [root, mails[k].from.name]);
      };
      for (const k of ['shop', 'reply', 'outlook', 'trap']) {
        await open(k);
        await page.evaluate(() => document.querySelectorAll('.mv details:not(.mv-raw)').forEach((d) => { d.open = true; }));
        for (const theme of ['light', 'dark']) {
          if (phone) await page.emulateMedia({ colorScheme: theme }); else await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
          assert.deepStrictEqual(await page.evaluate(contrast), [], `${at} ${k} ${theme} : contraste`);
        }
        assert.deepStrictEqual(await page.evaluate(wide), [], `${at} ${k} : rien ne dépasse`);
      }
      assert.strictEqual(await page.evaluate(() => window.PWNED), undefined, at + ' : rien du mail piégé ne tourne');
      assert.strictEqual(await page.locator('.mv :is(img, script, iframe, style, [onclick], [onerror], [onmouseover])').count(), 0);
      await open('shop');
      assert.ok((await page.textContent(root)).includes('Facture 20417.pdf'), at + ' : la pièce jointe');
      const link = page.locator('.mv-btn', { hasText: 'Suivre mon colis' });
      assert.strictEqual(await link.getAttribute('rel'), 'noopener noreferrer');
      if (phone) assert.ok((await link.boundingBox()).height >= 44, 'un lien fait pour le doigt');
      await page.locator('.mv-raw summary').click();
      await page.waitForFunction(() => document.querySelector('.mv-raw pre').textContent.includes('[Voir en ligne](https://manage'));
      if (!phone) {
        assert.ok(await page.locator('#mailActs [data-ma="ask"]').isVisible(), '« Demander »');
        assert.strictEqual(await page.locator('.mv [data-att-read], .mv [data-att-save]').count(), 2);
        await page.evaluate((id) => openSide(id), ids.reply);
        assert.strictEqual(await page.evaluate(() => document.querySelector('#preview').innerHTML), '', 'un mail n\'est pas lu comme une note, même caché');
        await page.waitForSelector('#sideBody .mv .mv-fold');
        assert.deepStrictEqual(await page.evaluate(wide), []);
      }
      await ctx.close();
    }));
    assert.deepStrictEqual(bad, [], 'ni erreur, ni requête hors du serveur');
    console.log('lecture d\'un mail : OK');
  } finally { await chrome.close(); await srv.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
