// « demain » said between midnight and 5 h is the day that begins: one rule (lib/night.js), for what the model is told
// (lib/assist.js), for what Cortex writes at once (lib/direct.js) and for the answer to its question (lib/direct-run.js).
// Paris time, everything invented.
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { start, day } = require('./fakes/direct');
const N = require(repo + '/lib/night');
const D = require(repo + '/lib/direct');
const P = require(repo + '/public/task-parse');
const { nightHint } = require(repo + '/lib/assist');

const at = (y, mo, d, h = 0, m = 0) => new Date(y, mo - 1, d, h, m);
const CAL = { account: 'ic', calendar: 'Maison', id: '', label: 'Maison', of: 'iCloud', type: 'caldav' };
const ev = (start, title = 'Dentiste') => ({ type: 'event', title, start: start.toISOString(), end: new Date(+start + 36e5).toISOString(), place: '', notes: '', calendar: '' });
const go = (now, said, a, ctx = {}, turn = {}) => D.decide(a, { said, ...turn }, { now, calendars: [CAL], favorite: CAL, events: [], ...ctx });
const dayOf = (r) => (r.action ? P.ymd(new Date(r.action.start)) : r.why);
const list = (text, now) => [...D.days(text, now)];

(async () => {
  let close = async () => {};
  try {
    // ---------- the hour it stops, the four words ----------
    const thu = (h, m) => at(2026, 12, 24, h, m); // the night from Wednesday 23 to Thursday 24
    for (const [now, tomorrow, after] of [
      [thu(0, 0), '2026-12-24', '2026-12-25'], [thu(0, 30), '2026-12-24', '2026-12-25'], [thu(4, 59), '2026-12-24', '2026-12-25'],
      [thu(5, 0), '2026-12-25', '2026-12-26'], [thu(23, 59), '2026-12-25', '2026-12-26'],
      [at(2026, 12, 1, 0, 30), '2026-12-01', '2026-12-02'], [at(2026, 11, 30, 23, 59), '2026-12-01', '2026-12-02'], // a month ends
      [at(2027, 1, 1, 0, 30), '2027-01-01', '2027-01-02'], [at(2026, 12, 31, 0, 30), '2026-12-31', '2027-01-01'], // a year ends
      [at(2026, 3, 29, 0, 30), '2026-03-29', '2026-03-30'], [at(2026, 3, 29, 4, 59), '2026-03-29', '2026-03-30'], // the clocks change
      [at(2026, 10, 25, 4, 59), '2026-10-25', '2026-10-26'],
    ]) {
      const w = now.toString();
      assert.deepStrictEqual(list('dentiste demain à 14h', now), [tomorrow], w);
      assert.deepStrictEqual(list('dentiste après-demain à 14h', now), [after], w);
      // to add something, today and tonight are never the evening already over
      for (const t of ["aujourd'hui", 'ce soir', 'ce matin', 'cet après-midi']) assert.deepStrictEqual(list(`dentiste ${t}`, now), [P.ymd(now)], t + ' ' + w);
      // what the model is told says the same days
      const long = (d) => P.fromYmd(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
      const hint = nightHint(now);
      if (!N.isNight(now)) { assert.strictEqual(hint, '', w); continue; }
      assert.ok(hint.includes(`« demain » veut dire ${long(tomorrow)}`) && hint.includes(`« après-demain » ${long(after)}`), hint);
    }
    assert.deepStrictEqual([thu(4, 59), thu(5, 0), thu(23, 59)].map(N.isNight), [true, false, false]);
    // the model is not told to put something tonight on the evening that is over
    assert.match(nightHint(thu(0, 30)), /« aujourd'hui » et « ce soir »[^;]*mercredi 23 décembre[^;]*ajouter[^;]*jeudi 24 décembre/);

    // ---------- a date in full does not move ----------
    for (const [t, d] of [['le 25', '2026-12-25'], ['vendredi', '2026-12-25'], ['le 25 décembre', '2026-12-25'], ['le 25/12', '2026-12-25'], ['lundi', '2026-12-28'], ['dans 3 jours', '2026-12-27']]) assert.deepStrictEqual(list(`dentiste ${t} à 14h`, thu(0, 30)), [d], t);
    assert.deepStrictEqual(list('dentiste demain vendredi à 14h', thu(0, 30)), ['2026-12-25'], 'le jour nommé dit lequel');
    assert.deepStrictEqual(list('dentiste demain jeudi 24 décembre à 14h', thu(0, 30)), ['2026-12-24']);
    // the quick add keeps the calendar's tomorrow
    assert.strictEqual(P.parseQuick('dentiste demain', thu(0, 30)).due, '2026-12-25');

    // ---------- written at once, whatever day the model took for tomorrow ----------
    const said = 'ajoute dentiste demain à 14h à mon agenda';
    for (const d of [24, 25]) {
      const r = go(thu(0, 30), said, ev(at(2026, 12, d, 14)));
      assert.deepStrictEqual([r.go, dayOf(r), r.other], ['direct', '2026-12-24', '2026-12-25'], JSON.stringify(r));
      assert.strictEqual(new Date(r.action.start).getHours(), 14);
      assert.strictEqual(D.lineOf('add', { ...r.action, full: Boolean(r.other) }, 'iCloud', thu(0, 30)), 'Ajouté : Dentiste, jeudi 24 décembre à 14 h, iCloud');
    }
    const span = go(thu(0, 30), 'ajoute dentiste demain de 14h à 16h', { ...ev(at(2026, 12, 25, 14)), end: at(2026, 12, 25, 16).toISOString() });
    assert.deepStrictEqual([span.go, span.action.end], ['direct', at(2026, 12, 24, 16).toISOString()], 'la fin suit le jour');
    for (const d of [24, 25]) { // the two days of the night, or the calendar's
      const r = go(thu(0, 30), "ajoute stage demain et après-demain toute la journée à mon agenda", { ...ev(at(2026, 12, d), 'Stage'), end: at(2026, 12, d + 2).toISOString(), allDay: true });
      assert.deepStrictEqual([r.go, dayOf(r), r.action.end], ['direct', '2026-12-24', at(2026, 12, 26).toISOString()]);
    }
    assert.deepStrictEqual([go(thu(0, 30), said, ev(at(2026, 12, 26, 14))).go, go(thu(0, 30), said, ev(at(2026, 12, 23, 14))).go], ['card', 'card'], 'un autre jour : la carte');
    for (const now of [thu(5, 0), thu(23, 59)]) {
      const r = go(now, said, ev(at(2026, 12, 25, 14)));
      assert.deepStrictEqual([r.go, dayOf(r), r.other], ['direct', '2026-12-25', undefined], now.toString());
      assert.strictEqual(go(now, said, ev(at(2026, 12, 24, 14))).go, 'card');
    }
    const plain = go(thu(0, 30), 'ajoute dentiste vendredi à 14h', ev(at(2026, 12, 25, 14)));
    assert.deepStrictEqual([plain.go, dayOf(plain), plain.other], ['direct', '2026-12-25', undefined]);
    const eve = go(thu(0, 30), 'ajoute cinéma ce soir à 20h', ev(at(2026, 12, 24, 20), 'Cinéma'));
    assert.deepStrictEqual([eve.go, dayOf(eve), eve.other], ['direct', '2026-12-24', undefined]);
    const year = go(at(2027, 1, 1, 0, 30), 'ajoute dentiste demain à 14h', ev(at(2027, 1, 2, 14)));
    assert.deepStrictEqual([year.go, dayOf(year), year.other], ['direct', '2027-01-01', '2027-01-02']);
    // the hour that counts is when it was said, not when the model answers
    const late = go(thu(5, 0), said, ev(at(2026, 12, 24, 14)), {}, { at: +thu(4, 59) });
    assert.deepStrictEqual([late.go, dayOf(late)], ['direct', '2026-12-24']);
    const cross = go(thu(0, 0), "ajoute dentiste après-demain à 14h", ev(at(2026, 12, 25, 14)), {}, { at: +at(2026, 12, 23, 23, 59) });
    assert.deepStrictEqual([cross.go, dayOf(cross), cross.other], ['direct', '2026-12-25', undefined]);
    // an hour of tomorrow already over: a doubt, the card
    assert.strictEqual(go(thu(4, 30), 'ajoute dentiste demain à 3h', ev(at(2026, 12, 24, 3))).go, 'card');

    // the hour is missing: the question keeps the day of the night
    const q = go(thu(0, 30), "demain j'ai repas de noël chez Paul, ajoute-le à mon calendrier", ev(at(2026, 12, 25, 12), 'Repas de Noël chez Paul'));
    assert.deepStrictEqual([q.go, q.day, q.other], ['ask', '2026-12-24', '2026-12-25']);

    // moved
    const cur = { id: 'e1', title: 'Dentiste', start: at(2026, 12, 29, 14).toISOString(), end: at(2026, 12, 29, 15).toISOString() };
    const up = (d, words) => go(thu(0, 30), words, { type: 'event_update', event: 'e1', current: cur, start: at(2026, 12, d, 14).toISOString(), end: at(2026, 12, d, 15).toISOString() }, { events: [cur] });
    for (const d of [24, 25]) {
      const r = up(d, 'déplace le dentiste à demain');
      assert.deepStrictEqual([r.go, dayOf(r), P.ymd(new Date(r.action.end)), r.other], ['direct', '2026-12-24', '2026-12-24', '2026-12-25'], JSON.stringify(r));
    }
    assert.deepStrictEqual([dayOf(up(25, 'déplace le dentiste à vendredi')), up(25, 'déplace le dentiste à vendredi').other], ['2026-12-25', undefined]);

    // a task
    const task = (now, words, due) => D.decide({ type: 'task', text: 'Appeler mamie', due }, { said: words }, { now });
    for (const d of ['2026-12-24', '2026-12-25']) {
      const r = task(thu(0, 30), 'ajoute la tâche appeler mamie demain', d);
      assert.deepStrictEqual([r.go, r.action.due, r.other], ['direct', '2026-12-24', '2026-12-25']);
    }
    assert.deepStrictEqual([task(thu(5, 0), 'ajoute la tâche appeler mamie demain', '2026-12-25').action.due, task(thu(0, 30), 'ajoute la tâche appeler mamie vendredi', '2026-12-25').action.due], ['2026-12-25', '2026-12-25']);
    assert.strictEqual(task(thu(0, 30), 'ajoute la tâche appeler mamie', null).action.due, null);

    // ---------- the whole way, any hour made a night one: the line, the other day to touch ----------
    const s = await start(repo, scratch); close = s.close;
    N.LIMITS.until = 24;
    const { M, F, srv } = s;
    const ask = async (chat, text, steps = []) => {
      M.script(steps);
      const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: chat, text, said: true }) });
      const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
      return { text: evs.filter((e) => e.type === 'text').map((e) => e.delta).join('').trim(), told: M.answers().map((b) => b.content).join('\n'), ...(await (await fetch(`${srv.url}/api/actions?chat=${chat}`)).json()) };
    };
    const edit = async (id, b) => (await fetch(srv.url + '/api/actions/edit', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...b }) })).json();
    const long = (n) => day(n).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    const ymd = (n) => P.ymd(day(n));
    const tool = (name, input) => [{ name, input }];
    const calendarsTomorrow = ymd(1); // what a model that forgets the night gives
    let r = await ask('cnight01', "demain j'ai salon toute la journée, ajoute-le à mon agenda", [tool('prepare_action', { type: 'event', title: 'Salon', start: calendarsTomorrow, all_day: true }), 'Ok.']);
    assert.strictEqual(r.text, `Ajouté : Salon, ${long(0)}, toute la journée, iCloud`);
    assert.deepStrictEqual([r.actions.length, r.done.length, r.done[0].undo, r.done[0].days.map((x) => x.day)], [0, 1, true, ['', ymd(1)]]);
    assert.match(r.done[0].days[0].label, /^Garder /);
    assert.match(r.told, /autre jour/i, 'le modèle sait que l\'autre jour est déjà proposé');
    assert.match(F.find(/SUMMARY:Salon/), new RegExp('DTSTART;VALUE=DATE:' + ymd(0).replace(/-/g, '')));
    for (let i = 0; i < 200 && !(await (await fetch(`${srv.url}/api/actions?chat=cnight01`)).json()).done[0].ready; i++) await new Promise((x) => setTimeout(x, 25));
    const e = await edit(r.done[0].id, { day: ymd(1) });
    assert.ok(e.line.includes(long(1)), JSON.stringify(e));
    assert.match(F.find(/SUMMARY:Salon/), new RegExp('DTSTART;VALUE=DATE:' + ymd(1).replace(/-/g, '')));
    // the question, answered without the model
    r = await ask('cnight02', "demain j'ai foire chez Paul, ajoute-le à mon agenda", [tool('prepare_action', { type: 'event', title: 'Foire chez Paul', start: calendarsTomorrow }), 'Ok.']);
    assert.strictEqual(r.text, 'À quelle heure ?');
    r = await ask('cnight02', 'toute la journée');
    assert.strictEqual(r.text, `Ajouté : Foire chez Paul, ${long(0)}, toute la journée, iCloud`);
    assert.deepStrictEqual(r.done[0].days.map((x) => x.day), ['', ymd(1)]);
    // a task
    r = await ask('cnight03', 'ajoute la tâche appeler mamie demain', [tool('add_task', { text: 'Appeler mamie', due: calendarsTomorrow }), 'Ok.']);
    assert.strictEqual(r.text, `Tâche ajoutée : Appeler mamie, pour ${long(0)}`);
    assert.deepStrictEqual(r.done[0].days.map((x) => x.day), ['', ymd(1)]);
    // out of the night: nothing more to touch
    N.LIMITS.until = 0;
    r = await ask('cnight04', "demain j'ai brocante toute la journée, ajoute-la à mon agenda", [tool('prepare_action', { type: 'event', title: 'Brocante', start: calendarsTomorrow, all_day: true }), 'Ok.']);
    assert.deepStrictEqual([r.done.length, r.done[0].days], [1, undefined]);
    assert.ok(r.text.startsWith('Ajouté : Brocante, ' + day(1).toLocaleDateString('fr-FR', { weekday: 'long' })), r.text);
    console.log('night OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await close();
  setTimeout(() => process.exit(), 500).unref();
})();
