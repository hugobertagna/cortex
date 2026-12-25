// The routes of the API (/api/...), by domain: server.js asks each module in turn, in this order, until one answers.
// A module is `async (ctx) => ...`: ctx holds the request (req, res, url, p = path, q = query, m = method) and
// what server.js shares (vault, accounts, send, readBody, broadcast...: see `shared` in server.js); it returns
// ctx.NEXT when the request is none of its routes, anything else once it has answered.
// A new route goes in the module of its domain, after the routes whose path it could also match (a prefix, a
// route without a method); its guards stay in the route itself: X-Cortex-Chat -> 403 for what only the user does,
// req.cortexRemote for what never happens from another device, the size limit given to readBody.
'use strict';

const NEXT = Symbol('next');
const ROUTES = [
  require('./app'),
  require('./ai'),
  require('./places'),
  require('./machines'),
  require('./term'),
  require('./notes'),
  require('./office'),
  require('./drawing'),
  require('./ocr'),
  require('./history'),
  require('./trash'),
  require('./search'),
  require('./query'),
  require('./profile'),
  require('./auto-sort'),
  require('./auto-add'),
  require('./remote'),
  require('./health'),
  require('./relay'),
  require('./siri'),
  require('./self-update'),
  require('./actions'),
  require('./mails'),
  require('./accounts'),
  require('./tasks'),
  require('./weekly'),
  require('./journal'),
  require('./reminders'),
  require('./flashcards'),
  require('./capture'),
  require('./phone-note'),
  require('./spending'),
  require('./money'),
  require('./tricount'),
  require('./bank'),
  require('./bank-cards'),
  require('./groups'),
  require('./assistant-money'),
  require('./subscriptions'),
];

module.exports = { NEXT, ROUTES };
