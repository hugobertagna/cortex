// Is someone talking to Cortex now? Asked by the automatic update of the server (scripts/vm/update.sh), which restarts
// Cortex only at a calm moment: an answer was cut in the middle of a conversation (24 December 2026).
//   busy:   an answer being written (page, phone, Siri), a sentence dictated or said, a card being written, a mail or an
//           expense about to leave by itself (kept in memory only: a restart would lose it)
//   recent: nothing of that, but the last one ended less than REST_MS ago: he may be about to speak again
//   calm:   the rest
// Said by the HTTP code of GET /calme alone, without a word: root, who asks, never reads a text written by Cortex. Told
// only to this machine itself, on a server: neither through Tailscale nor the hub (lib/hub.js), nor to a web page.
'use strict';
const REST_MS = 3 * 60e3;
const CODE = { calm: 200, recent: 425, busy: 423 };

function state({ giveWay, actions, eventBusy, spendBatch, bankBox, money }, restMs = REST_MS) {
  if (giveWay.talking || eventBusy.size) return 'busy';
  for (const a of actions.byId.values()) if (a.busy || a.autoAt) return 'busy';
  if (spendBatch.running || (bankBox.linking && !bankBox.linking.end) || money.leaving.size) return 'busy';
  return giveWay.quietFor < restMs ? 'recent' : 'calm';
}

// local: from this machine, without a proxy (server.js). -> true when it was this question
function answer(req, res, { path, local, shared }) {
  if (path !== '/calme' || req.method !== 'GET' || !local || req.headers['x-cortex-hub'] || req.headers['sec-fetch-site']) return false;
  res.writeHead(CODE[state(shared)], { 'Cache-Control': 'no-store', 'Content-Length': 0 });
  res.end();
  return true;
}

module.exports = { state, answer, CODE, REST_MS };
