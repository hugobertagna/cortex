// Asked again after a cut, « Annuler » whose answer is lost, « tous les mardis » (lib/direct-run.js): nothing twice, and
// what really happened is said. The real server, fake agendas, a scripted model (test/fakes/direct.js).
process.env.TZ = 'Europe/Paris';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { start, day } = require('./fakes/direct');
const { LIMITS } = require(repo + '/lib/direct-run');

const iso = (n, h, m) => day(n, h, m).toISOString();
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const wd = (n) => day(n).toLocaleDateString('fr-FR', { weekday: 'long' });

(async () => {
  const { F, M, srv, root, close } = await start(repo, scratch);
  Object.assign(LIMITS, { hour: 200, read: 0 });
  const post = async (p, body) => { const r = await fetch(srv.url + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const view = async (chat) => (await fetch(`${srv.url}/api/actions?chat=${chat}`)).json();
  const ask = async (chat, text, steps = [], extra = {}) => {
    M.script(steps);
    const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: chat, text, said: true, ...extra }) });
    const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    return { text: evs.filter((e) => e.type === 'text').map((e) => e.delta).join('').trim(), ...(await view(chat)), told: M.answers().map((b) => b.content).join('\n') };
  };
  const act = (input) => [{ name: 'prepare_action', input }];
  const task = (input) => [{ name: 'add_task', input }];
  const count = (re) => [...F.ics.values()].filter((r) => re.test(r.data)).length;
  const inNotes = (re) => [...srv.vault.notes.values()].reduce((n, x) => n + (x.content.match(re) || []).length, 0);
  const file = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const chatId = (() => { let i = 0; return () => 'cagain' + String(++i).padStart(3, '0'); })();
  const fails = [];
  const scene = async (name, fn) => { try { await fn(); } catch (e) { fails.push(`${name} : ${e.message.split('\n').slice(0, 12).join('\n')}`); } };
  const again = { retry: true };

  await scene('tâche redemandée', async () => {
    const c = chatId(); const q = 'ajoute la tâche appeler mamie demain'; const steps = () => [task({ text: 'Appeler mamie', due: ymd(day(1)) }), 'Ok.'];
    await ask(c, q, steps());
    let r = await ask(c, q, steps(), again);
    assert.strictEqual(inNotes(/Appeler mamie/g), 1, 'une seule tâche');
    assert.match(r.text, /^Déjà dans tes tâches : Appeler mamie, pour /);
    assert.deepStrictEqual([r.done.length, r.done[0].line], [1, r.text], '« Annuler » est toujours là');
    assert.strictEqual((await post('/api/actions/undo', { id: r.done[0].id })).status, 200);
    assert.strictEqual(inNotes(/Appeler mamie/g), 0);
    // undone, then asked for again: written
    r = await ask(c, q, steps()); assert.match(r.text, /^Tâche ajoutée/); assert.strictEqual(inNotes(/Appeler mamie/g), 1);
    // another day, another subject: another task
    r = await ask(c, 'ajoute la tâche appeler mamie après-demain', [task({ text: 'Appeler mamie', due: ymd(day(2)) }), 'Ok.']);
    assert.match(r.text, /^Tâche ajoutée/); assert.strictEqual(inNotes(/Appeler mamie/g), 2);
    for (const s of ['maths', 'physique']) await ask(c, `ajoute le devoir exercice 3 en ${s} pour demain`, [task({ text: 'Exercice 3', due: ymd(day(1)), kind: 'devoir', subject: s }), 'Ok.']);
    assert.strictEqual(inNotes(/Exercice 3/g), 2, 'deux matières');
  });

  await scene('tâche déjà là, cochée depuis', async () => {
    const c = chatId();
    await ask(c, 'ajoute la tâche sortir le chien', [task({ text: 'Sortir le chien' }), 'Ok.']);
    const n = [...srv.vault.notes.values()].find((x) => /Sortir le chien/.test(x.content));
    srv.vault.write(n.id, n.content.replace('- [ ] Sortir le chien', '- [x] Sortir le chien'));
    const r = await ask(c, 'ajoute la tâche sortir le chien', [task({ text: 'Sortir le chien' }), 'Ok.']);
    assert.match(r.text, /^Tâche ajoutée/); assert.strictEqual(inNotes(/Sortir le chien/g), 2);
  });

  await scene('note complétée, redemandée', async () => {
    const c = chatId(); const q = 'ajoute du pain à ma note Courses'; const steps = () => [act({ type: 'note_add', note: 'Courses', body: '- pain' }), 'Ok.'];
    await ask(c, q, steps());
    let r = await ask(c, q, steps(), again);
    assert.strictEqual(file('Courses.md'), '# Courses\n\n- Beurre\n- pain\n', 'une seule fois');
    assert.match(r.text, /^Déjà ajouté à la note : Courses/); assert.strictEqual(r.done.length, 1);
    // other words: a new request
    r = await ask(c, 'ajoute encore du pain à ma note Courses', steps());
    assert.match(r.text, /^Ajouté à la note/); assert.match(file('Courses.md'), /- pain\n- pain\n$/);
  });

  await scene('note complétée deux fois par une demande coupée au milieu', async () => {
    const c = chatId(); const q = 'ajoute du riz et du sel à ma note Consignes';
    await ask(c, q, [act({ type: 'note_add', note: 'Consignes', body: '- riz' }), 'Ok.']);
    await ask(c, q, [[...act({ type: 'note_add', note: 'Consignes', body: '- riz' }), ...act({ type: 'note_add', note: 'Consignes', body: '- sel' })], 'Ok.'], again);
    assert.match(file('Consignes.md'), /cours\.\n+- riz\n- sel\n$/, 'le reste est écrit, pas le début deux fois');
  });

  await scene('note créée, redemandée', async () => {
    const c = chatId(); const q = 'crée une note Idées avec : un livre'; const steps = () => [act({ type: 'note', title: 'Idées', body: '- un livre' }), 'Ok.'];
    await ask(c, q, steps());
    let r = await ask(c, q, steps(), again);
    assert.deepStrictEqual(fs.readdirSync(root).filter((f) => /^Idées/.test(f)), ['Idées.md']);
    assert.match(r.text, /^Note déjà créée : Idées/); assert.deepStrictEqual([r.done.length, r.done[0].note], [1, 'Idées']);
    // thrown away since: written again
    assert.strictEqual((await post('/api/actions/undo', { id: r.done[0].id })).status, 200);
    r = await ask(c, q, steps()); assert.match(r.text, /^Note créée : Idées/); assert.ok(fs.existsSync(path.join(root, 'Idées.md')));
  });

  await scene('rendez-vous redemandé : ses boutons reviennent', async () => {
    const c = chatId(); const q = 'ajoute escalade demain à 18h à mon agenda'; const steps = () => [act({ type: 'event', title: 'Escalade', start: iso(1, 18) }), 'Ok.'];
    await ask(c, q, steps());
    const r = await ask(c, q, steps(), again);
    assert.match(r.text, /^Déjà dans ton agenda : Escalade/); assert.strictEqual(count(/Escalade/), 1);
    assert.strictEqual(r.done.length, 1, '« Annuler » et « Modifier »'); assert.strictEqual(r.done[0].line, r.text);
    assert.strictEqual((await post('/api/actions/undo', { id: r.done[0].id })).status, 200); assert.strictEqual(count(/Escalade/), 0);
  });

  await scene('« Midi » redit après une coupure', async () => {
    const c = chatId();
    await ask(c, 'ajoute repas demain à mon agenda', [act({ type: 'event', title: 'Repas', start: iso(1, 12) }), 'Ok.']);
    const a = await ask(c, 'Midi');
    const r = await ask(c, 'Midi', [act({ type: 'event', title: 'Repas', start: iso(1, 12) }), 'Une carte est prête.'], again);
    assert.deepStrictEqual([r.text, r.actions.length, r.done.length, count(/SUMMARY:Repas/)], [a.text, 0, 1, 1]);
  });

  await scene('« Annuler » : ce qui a été annulé se relit', async () => {
    const c = chatId();
    let r = await ask(c, 'ajoute judo demain à 9h à mon agenda', [act({ type: 'event', title: 'Judo', start: iso(1, 9) }), 'Ok.']);
    const { id } = r.done[0];
    assert.deepStrictEqual((await view(c)).undone, []);
    await post('/api/actions/undo', { id });
    r = await view(c);
    assert.deepStrictEqual([r.done, r.undone], [[], [{ id, line: 'Annulé : Judo' }]]);
  });

  const n = [1, 2, 3, 4, 5, 6, 7].find((i) => day(i).getDay() === 2); // the next Tuesday
  await scene('« tous les mardis » : une seule fois, et c\'est dit', async () => {
    let r = await ask(chatId(), 'ajoute piscine chaque mardi à 18h à mon agenda', [act({ type: 'event', title: 'Piscine', start: iso(n, 18) }), 'Ok.']);
    assert.match(r.text, /^Ajouté : Piscine, mardi .* à 18 h, iCloud\. Une seule fois : Cortex ne répète pas les rendez-vous\.$/);
    assert.strictEqual(r.done[0].line, r.text); assert.match(r.told, /une seule fois/i);
    // after the question about its hour
    const c = chatId();
    r = await ask(c, 'ajoute solfège chaque mardi à mon agenda', [act({ type: 'event', title: 'Solfège', start: iso(n, 12) }), 'Ok.']);
    r = await ask(c, 'Midi'); assert.match(r.text, /^Ajouté : Solfège[^\n]*Une seule fois/);
    // a task
    r = await ask(chatId(), 'ajoute la tâche sortir les poubelles chaque mardi', [task({ text: 'Sortir les poubelles', due: ymd(day(n)) }), 'Ok.']);
    assert.match(r.text, /^Tâche ajoutée : Sortir les poubelles, pour mardi [^\n]*\. Une seule fois : Cortex ne répète pas les tâches\.$/);
    // one appointment of the message only repeats
    r = await ask(chatId(), `ajoute à mon agenda flûte chaque mardi à 17h et opticien ${wd(n + 1)} à 10h`, [[...act({ type: 'event', title: 'Flûte', start: iso(n, 17) }), ...act({ type: 'event', title: 'Opticien', start: iso(n + 1, 10) })], 'Ok.']);
    assert.match(r.text, /Flûte[^\n]*Une seule fois/); assert.ok(!/Opticien[^\n]*Une seule fois/.test(r.text), r.text);
    // on a card, the assistant is told to say it
    r = await ask(chatId(), 'ajoute yoga tous les mardis à 8h', [act({ type: 'event', title: 'Yoga', start: iso(n, 8) }), 'Une carte.']);
    assert.deepStrictEqual([r.actions.length, r.actions[0].once], [1, 'Une seule fois : Cortex ne répète pas les rendez-vous.']); assert.match(r.told, /une seule fois/i);
    r = await ask(chatId(), 'rappelle-moi de sortir le bac jaune tous les mardis', [task({ text: 'Sortir le bac jaune', due: ymd(day(n)) }), 'Une carte.']);
    assert.deepStrictEqual([r.actions.length, r.actions[0].once], [1, 'Une seule fois : Cortex ne répète pas les tâches.']); assert.match(r.told, /une seule fois/i);
    // nothing comes back: nothing said
    r = await ask(chatId(), 'ajoute bridge mardi à 20h à mon agenda', [act({ type: 'event', title: 'Bridge', start: iso(n, 20) }), 'Ok.']); assert.match(r.text, /iCloud$/);
  });

  await scene('le lieu et l\'heure de fin', async () => {
    let r = await ask(chatId(), 'ajoute réunion demain de 14h à 16h à Voiron à mon agenda', [act({ type: 'event', title: 'Réunion', start: iso(1, 14), end: iso(1, 16), place: 'Voiron' }), 'Ok.']);
    assert.match(r.text, /^Ajouté : Réunion, .* de 14 h à 16 h, Voiron, iCloud$/);
    r = await ask(chatId(), 'ajoute oral demain à 9h pendant 1h à mon agenda', [act({ type: 'event', title: 'Oral', start: iso(1, 9) }), 'Ok.']);
    assert.match(r.text, /^Ajouté : Oral, .* de 9 h à 10 h, iCloud$/, 'une heure, dite par lui');
    r = await ask(chatId(), 'ajoute coiffeur demain à 11h à mon agenda', [act({ type: 'event', title: 'Coiffeur', start: iso(1, 11) }), 'Ok.']);
    assert.match(r.text, /^Ajouté : Coiffeur, .* à 11 h, iCloud$/, 'pas de fin inventée');
    const u = await post('/api/actions/edit', { id: r.done[0].id, end: '11:30', place: 'Salon Lila' });
    assert.match(u.line, /^Ajouté : Coiffeur, .* de 11 h à 11 h 30, Salon Lila, iCloud$/);
  });

  if (fails.length) { console.error(fails.join('\n\n')); process.exitCode = 1; } else console.log('direct again OK');
  await close();
  setTimeout(() => process.exit(), 500).unref();
})();
