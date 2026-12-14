// L'agenda où Cortex ajoute les rendez-vous trouvés dans les mails (lib/actions.js : pickCalendar)
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.CORTEX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'calfav-data-'));
const { pickCalendar } = require('../lib/actions');

const icloud = { account: 'ic', calendar: '', id: '', label: 'iCloud', of: 'iCloud', primary: false };
const perso = { account: 'g', calendar: 'Perso', id: 'a@group', label: 'Perso', of: 'Google', primary: false };
const perso2 = { account: 'g', calendar: 'Perso', id: 'b@group', label: 'Perso', of: 'Google', primary: false };

assert.strictEqual(pickCalendar([icloud, perso], { account: 'ic', id: '', calendar: '' }), icloud, 'the favorite');
assert.strictEqual(pickCalendar([icloud], { account: 'parti', id: '', calendar: '' }), icloud, 'favorite gone, one left');
assert.strictEqual(pickCalendar([icloud], null), icloud, 'only one: no choice to make');
assert.strictEqual(pickCalendar([icloud, perso], { account: 'parti', id: '', calendar: '' }), null, 'favorite gone, two left');
assert.strictEqual(pickCalendar([icloud, perso], null), null);
assert.strictEqual(pickCalendar([], null), null, 'nothing writable');
assert.strictEqual(pickCalendar([perso, perso2], { account: 'g', id: 'b@group', calendar: 'Perso' }), perso2, 'two of the same name: the id');

// iCloud lists its calendars (kept at the sync): each one can be chosen
const { writableCalendars } = require('../lib/actions');
const ic3 = { id: 'ic', type: 'caldav', label: 'iCloud', calendars: [{ id: 'https://x/travail/', name: 'Travail', write: true }, { id: 'https://x/perso/', name: 'Personnel', write: true }] };
const w3 = writableCalendars([ic3]);
assert.deepStrictEqual(w3.map((c) => [c.account, c.calendar, c.id, c.label, c.of]), [['ic', 'Travail', 'https://x/travail/', 'Travail', 'iCloud'], ['ic', 'Personnel', 'https://x/perso/', 'Personnel', 'iCloud']]);
assert.strictEqual(pickCalendar(w3, { account: 'ic', id: 'https://x/perso/', calendar: 'Personnel' }).calendar, 'Personnel', 'the chosen iCloud calendar');
// one account, several calendars, nothing chosen yet: its first one (as before), the Comptes window offers the others
assert.strictEqual(pickCalendar(w3, null).calendar, 'Travail');
// a favorite chosen before the calendars were listed (the whole account): its first calendar
assert.strictEqual(pickCalendar(w3, { account: 'ic', id: '', calendar: '' }).calendar, 'Travail');
assert.deepStrictEqual(writableCalendars([{ id: 'old', type: 'caldav', label: 'iCloud' }]).map((c) => c.calendar), [''], 'not synced since: the account');

// kept with this PC's accounts
const { Accounts } = require('../lib/accounts');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'calfav-'));
const vault = { items: new Map(), root: dir };
const acc = new Accounts(vault);
assert.strictEqual(acc.favoriteCalendar(), null);
acc.setFavoriteCalendar({ account: 'ic', id: '', calendar: '' });
assert.deepStrictEqual(new Accounts(vault).favoriteCalendar(), { account: 'ic', id: '', calendar: '' });
acc.setFavoriteCalendar(null);
assert.strictEqual(acc.favoriteCalendar(), null);
console.log('calendar favorite: OK');
