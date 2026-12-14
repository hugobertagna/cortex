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
