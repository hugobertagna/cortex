// What waits for the user's yes, counted for the badge of « À valider » (GET /api/pending): the cards of the assistant,
// what the mails held (lib/mail-actions.js), the profile's proposals, the expenses. Read only. The money that cannot be read
// keeps its last number (`held`, null when never known) and says why, with what repairs it (`down`: { text, act, label }).
'use strict';
const KIND = { mail: 'mail', mail_tidy: 'mail', event: 'agenda', event_update: 'agenda', event_delete: 'agenda', note: 'note' };
const WAIT_MS = 5000;

// the cards of every conversation. Not those of the web (they only make sense in theirs), nor a mail leaving by itself,
// nor the weekly review, open on the screen (lib/routes/weekly.js)
const cardsOf = (actions) => actions.all().filter((a) => KIND[a.type] && !a.autoAt && a.chatId !== 'weekly');

// a list of expenses goes through Mes Dépenses: null when it does not answer in time (not counted, never « 0 »)
async function inTime(list, waitMs) {
  let timer;
  try { return await Promise.race([list(), new Promise((resolve) => { timer = setTimeout(() => resolve(null), waitMs); })]); } catch { return null; } finally { clearTimeout(timer); }
}
async function count(list, keys, waitMs) {
  const r = await inTime(list, waitMs);
  return !r || r.error ? null : keys.reduce((n, k) => n + (r[k] || []).length, r.later?.asks || 0); // later: a share counted nowhere, or twice (lib/tricount-cards.js)
}

async function pending({ actions, mailActions, profile, spending, tricountCards, bankBox = null, spendLots = null, mailRules = null }, { cards = false, waitMs = WAIT_MS } = {}) {
  // the expenses put in lots (lib/spend-lots.js): what asks one answer each, and one per lot; nothing for what is too old
  const lots = spendLots && await inTime(() => spendLots.view(), waitMs);
  const [spent, tri, bank] = spendLots ? ['spending', 'tricount', 'bank'].map((k) => (lots && !lots.error ? lots.count[k] : null)) : await Promise.all([
    count(() => spending.list(), ['cards', 'likely'], waitMs),
    count(() => tricountCards.list(), ['cards', 'likely', 'apart', 'changes'], waitMs),
    count(async () => (bankBox ? bankBox.list() : {}), ['cards', 'likely', 'income'], waitMs),
  ]);
  const { held = 0, down = null } = !spendLots ? {} : lots || spendLots.mute();
  const out = { total: 0, spending: spent, tricount: tri, bank, ...(spendLots ? { lots: lots && !lots.error ? lots.count.lots : null } : {}), mail: 0, agenda: 0, note: 0, task: 0, profile: 0 };
  const mine = cardsOf(actions);
  for (const a of mine) out[KIND[a.type]]++;
  for (const c of mailActions.list()) out[c.type === 'task' ? 'task' : 'agenda']++;
  out.profile = profile.waiting().length;
  const rule = mailRules?.card() || null; // « GitHub t'a écrit 132 fois. Les ranger à part ? » (lib/mail-rules.js), one at a time
  if (rule) out.mail++;
  if (down) out.held = held;
  out.total = Object.values(out).reduce((n, x) => n + (x || 0), 0);
  if (down) out.down = down;
  return cards ? { ...out, actions: mine.sort((x, y) => y.at - x.at), rule } : out;
}

module.exports = { pending };
