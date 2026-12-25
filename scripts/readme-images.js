// Les trois images du README (docs/images/) : la vraie page de Cortex sur un dossier de notes inventé, sans aucun vrai
// compte. À refaire quand un de ces écrans change : node scripts/readme-images.js
/* global openNote, openChat */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const repo = path.join(__dirname, '..');
const out = path.join(repo, 'docs', 'images');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-images-'));
process.env.CORTEX_DATA_DIR = path.join(tmp, 'data');
const env = require(repo + '/test/env');
const pw = require(repo + '/test/browser');
const { dataDir } = require(repo + '/lib/items');
const { Chats } = require(repo + '/lib/chats');

const day = (n, h = 0, m = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m); };
const ymd = (n) => { const d = day(n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const NOTES = {
  'Courses': '# Courses\n\n- [ ] Pain\n- [ ] Café\n',
  'Tâches': `# Tâches\n\n- [ ] Rendre le livre à la bibliothèque 📅 ${ymd(0)}\n- [ ] Réserver le train de Lyon 📅 ${ymd(1)}\n- [ ] Rappeler le garage 📅 ${ymd(0)}\n`,
  'Devoirs': `# Devoirs\n\n- [ ] #devoir Maths : exercices 12 à 15 📅 ${ymd(2)}\n- [ ] #devoir Histoire : contrôle sur la guerre froide 📅 ${ymd(5)}\n`,
  'Voyage/Lyon en mai': '# Lyon en mai\n\nTrois jours avec [[Camille]], du vendredi au dimanche.\n\n## À voir\n\n- Le parc de la Tête d\'Or, le matin\n- Les traboules de la Croix-Rousse\n- Le musée des Confluences, gratuit le premier jeudi du mois\n\n## Où dormir\n\n| Adresse | Prix | Avis |\n|---|---|---|\n| Hôtel des Quais | 78 € | calme, loin du métro |\n| Studio Croix-Rousse | 64 € | petite cuisine, deux nuits au moins |\n\n> [!note] À décider\n> Le studio revient à 32 € chacun par nuit.\n\n- [x] Demander les dates à Camille\n- [ ] Réserver le train\n',
  'Camille': '# Camille\n\nAime la randonnée et le thé fumé. Anniversaire le 14 juin.\n',
  'Cuisine/Pâte à crêpes': '# Pâte à crêpes\n\n250 g de farine, 4 œufs, un demi-litre de lait.\n',
  'Cours/Guerre froide': '# Guerre froide\n\n1947 : doctrine Truman. 1961 : mur de Berlin. 1989 : sa chute.\n',
};

(async () => {
  const root = path.join(tmp, 'Mes notes');
  for (const [id, text] of Object.entries(NOTES)) { fs.mkdirSync(path.dirname(path.join(root, id)), { recursive: true }); fs.writeFileSync(path.join(root, id + '.md'), text); }
  const dir = dataDir(root);
  fs.mkdirSync(path.join(dir, 'calendar'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ id: 'c1', type: 'caldav', label: 'Perso', user: 'lea@exemple.fr', server: 'http://127.0.0.1:9/', secret: 'plain:' + Buffer.from('x').toString('base64') }]));
  const ev = (uid, n, h, m, long, summary, location = '') => ({ uid, start: day(n, h, m).toISOString(), end: day(n, h, m + long).toISOString(), summary, location, calendar: 'Perso' });
  const events = [ev('a', 0, 9, 30, 60, 'Dentiste', 'Rue Haute'), ev('b', 0, 18, 0, 90, 'Basket', 'Gymnase'), ev('c', 1, 12, 30, 60, 'Déjeuner avec Camille'), ev('d', 2, 15, 30, 45, 'Coiffeur'), ev('e', 4, 20, 0, 120, 'Concert')];
  fs.writeFileSync(path.join(dir, 'calendar', 'c1.json'), JSON.stringify({ synced: Date.now(), events }));
  const id = 'cexemple01';
  new Chats(dir).record(id, {
    q: 'On dort où à Lyon, et ça fait combien chacun ?',
    a: 'Le **studio à la Croix-Rousse** est le moins cher : 64 € la nuit, soit **32 € chacun**. Il faut y rester deux nuits au moins.\n\nL\'Hôtel des Quais est à 78 €, plus calme mais loin du métro.',
    sources: [{ kind: 'note', id: 'Voyage/Lyon en mai', label: 'Lyon en mai' }, { kind: 'note', id: 'Camille', label: 'Camille' }],
  });
  const ai = require(repo + '/lib/ai-claude');
  ai.status = async () => ({ loggedIn: true, installed: true });
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  srv.accounts.deps.calendar = { ...srv.accounts.deps.calendar, syncCalDav: async () => ({ events, calendars: ['Perso'] }) };
  const chrome = await pw.chromium.launch();
  const open = async (options, url, theme) => {
    const ctx = await chrome.newContext({ reducedMotion: 'reduce', colorScheme: theme, ...options });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((t) => { localStorage.setItem('cortexTheme', t); localStorage.setItem('cortex.mode', '"read"'); }, theme);
    const page = await ctx.newPage();
    await page.clock.setFixedTime(day(0, 8, 40)); // la même image à toute heure
    await page.goto(srv.url + url, { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    return page;
  };
  const shot = (page, name) => page.screenshot({ path: path.join(out, name + '.png') });
  fs.mkdirSync(out, { recursive: true });
  try {
    const wide = { viewport: { width: 1280, height: 760 } };
    const home = await open(wide, '/', 'light');
    if (await home.isVisible('#dashLearnNo')) { await home.click('#dashLearnNo'); await home.waitForTimeout(5500); } // la bande a sa réponse, son avis est passé
    await shot(home, 'aujourdhui');
    const page = await open(wide, '/', 'light');
    await page.evaluate(() => openNote('Voyage/Lyon en mai'));
    await page.keyboard.press('Control+Shift+A');
    await page.waitForTimeout(800);
    await page.evaluate((c) => openChat(c), id);
    await page.waitForTimeout(1200);
    await shot(page, 'note-et-assistant');
    await shot(await open({ ...pw.devices['iPhone 13'], deviceScaleFactor: 2 }, '/m.html', 'dark'), 'telephone');
    console.log('docs/images : ' + fs.readdirSync(out).join(', '));
  } finally { await chrome.close(); await srv.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
