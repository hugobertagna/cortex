// Claude Code's errors, put in plain French: sign-in needed, CLI too old for the model.
const assert = require('assert');
const [repo] = require('./env').args;
const { friendlyError } = require(repo + '/lib/ai-claude');

const old = friendlyError('API Error: 400 {"type":"error","error":{"message":"Claude Code 2.1.259 does not support this model"}}');
assert.strictEqual(old.code, 'update');
assert.match(old.message, /trop ancienne/);
assert.match(old.message, /Mettre à jour Claude Code/);
assert.strictEqual(friendlyError('Your Claude Code version is out of date, please update').code, 'update');

const login = friendlyError('Invalid API key · Please run /login');
assert.strictEqual(login.code, 'login');
assert.match(login.message, /Connexion Claude requise/);
assert.strictEqual(friendlyError('OAuth token has expired').code, 'login');

const other = friendlyError('x'.repeat(1000));
assert.strictEqual(other.code, undefined);
assert.strictEqual(other.message.length, 400);
assert.strictEqual(friendlyError('').message, 'Erreur Claude');

console.log('ai errors: OK');
