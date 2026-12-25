// The first tool of an everyday question, run by Cortex itself before the model is asked: « j'ai quoi demain ? », « c'est
// quand mon prochain contrôle ? », « il est où mon coiffeur ? ». The answer of the tool goes with the question, so the
// model answers at once instead of asking for it and being started again. Exactly what the tool would have said (same
// functions, same frame around a third party's text, lib/third-party.js), never a guess: when nothing is clear, or when the
// message asks for something to be done, nothing is given and the assistant works as before.
'use strict';
const D = require('./direct');
const night = require('./night');
const assist = require('./assist');
const brief = require('./brief');
const tasksLib = require('./tasks');
const thirdParty = require('./third-party');
const { askFor } = require('./ask-search');
const { when } = require('./said-dates');
const { asksMoney, asksWeb } = require('./money-answer');

const LIMITS = { ms: 700, chars: 200, bytes: 6000 }; // longer to find, said or read: the assistant looks by itself
const rx = (s) => new RegExp(`(?<![a-z0-9])(?:${s})(?![a-z0-9])`);
// something to do, to write or to look for elsewhere: never answered ahead
const DO = rx('envoie\\w*|reponds?|repondre|transfere\\w*|reserve\\w*|annule\\w*|supprime\\w*|range\\w*|prepare\\w*|cree\\w*|modifie\\w*|corrige\\w*|remplace\\w*|ecris|redige\\w*|traduis|traduire|rappelle|coche\\w*|valide\\w*|imprime\\w*|ouvre|connecte\\w*|interroge\\w*|fiches?|bilan|site|internet|google|web|capture');
const QUESTION = rx('quoi|quand|ou|qui|que|qu|quel|quels|quelle|quelles|combien|comment|pourquoi|est ce que|cherche|trouve|retrouve|dis|c est|ai je|suis je|j ai|je dois|j en suis|explique|compare|resume');
// « et l'autre ? », « et lui ? »: what it is about was said before, only the model knows
const FOLLOWS = /^(?:et|ou|mais|donc|alors|sinon|pourquoi|ok|oui|non)(?![a-z])|(?<![a-z])(?:lui|eux|celui|celle|ceux|celles|l autre|les autres)(?![a-z])/;
const DAY = rx('j ai quoi|qu ai je|qu est ce que j ai|j ai quelque chose|j ai des trucs|quoi de prevu|(?:est ce que )?(?:je suis|suis je) (?:libre|dispo|disponible|occupe)|(?:mon|ma|le) (?:programme|journee|planning)|je fais quoi|je dois faire quoi|je commence par quoi');
const THIS = rx('(?:ce|cet|cette|ces) (?:mails?|messages?|notes?|documents?|pdf|fichiers?|pages?|textes?|dossiers?|cours)|ici'); // what is on his screen
const TESTS = rx('controles?(?! (?:techniques?|de gestion|routiers?|continu))|ds|interros?|examens?|evaluations?');
const NEXT = rx('quand|prochains?|prochaines?|quel jour');
const TASKS = rx('(?:mes|quels|quoi comme|des|les) (?:devoirs|taches)');
const SEVERAL = rx('semaine|week end|weekend|mois|jours|vacances');

const flat = (s) => D.plain(s).replace(/[^a-z0-9]+/g, ' ').trim();
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Which tool, with what: null = none is obvious. */
function plan(text, now = new Date()) {
  const said = String(text || '').trim();
  const s = flat(said);
  if (!s || said.length > LIMITS.chars || said.includes('\n') || DO.test(s) || asksMoney(said) || asksWeb(said)) return null;
  const r = D.readRequest(said);
  if (r.add || r.move || r.done || r.invite) return null;
  if (TESTS.test(s) && (NEXT.test(s) || said.endsWith('?'))) return { tool: 'next_tests', input: {} };
  if (TASKS.test(s)) return { tool: 'list_tasks', input: {} };
  if (DAY.test(s) && SEVERAL.test(s)) { // « j'ai quoi la semaine prochaine ? »: only what is to come, and never read by the calendar at night
    const w = night.isNight(now) ? null : when(said, now);
    const span = w?.from && w.to && w.from >= ymd(now) ? Math.round((new Date(w.to + 'T12:00') - new Date(w.from + 'T12:00')) / 864e5) + 1 : 0;
    return span > 0 && span <= 31 ? { tool: 'my_day', input: { date: w.from, days: span } } : null;
  }
  if (DAY.test(s)) {
    const days = [...D.days(said, now)];
    // tonight is also for tomorrow's homework
    const near = days.length === 1 ? days[0] : !days.length && night.isNear(said) ? ymd(now) : null;
    if (near) return { tool: 'my_day', input: { date: near, days: near === ymd(now) ? 2 : 1 } };
    if (days.length) return null;
  }
  if (THIS.test(s) || FOLLOWS.test(s) || !(said.endsWith('?') || QUESTION.test(s))) return null;
  return { tool: 'search_notes', input: { query: said } };
}

async function run(vault, { tool, input }, now) {
  if (tool === 'next_tests') { const r = assist.nextTests(vault, input, now); return r.count ? r : null; } // none written there: a mail may say it
  if (tool === 'list_tasks') return tasksLib.forAssistant(vault, input, now);
  if (tool === 'my_day') {
    const r = brief.myDay(vault, input, now, { waiting: vault.assistantCards });
    return { ...r, recentMails: { ...r.recentMails, mails: r.recentMails.mails.map((m) => ({ ...m, preview: thirdParty.frame(m.preview, { source: 'mail', from: m.from }) })) } };
  }
  const times = {};
  const found = await askFor(vault, { ...input, times });
  return 'clear-words' in times && !found.some((x) => x.kind === 'nothing' || x.kind === 'partial') ? found : null;
}

/** { text: what goes with the question, third: a third party's text is in it }, or null. */
async function ahead(vault, text, { now = new Date(), ms = LIMITS.ms } = {}) {
  try {
    const p = plan(text, now);
    if (!p) return null;
    let timer;
    const out = await Promise.race([run(vault, p, now), new Promise((r) => { timer = setTimeout(r, ms, null); })]);
    clearTimeout(timer);
    if (!out) return null;
    const said = JSON.stringify(thirdParty.frameResult(vault, p.tool, p.input, out));
    if (Buffer.byteLength(said) > LIMITS.bytes) return null;
    return { tool: p.tool, third: said.includes(`<${thirdParty.TAG}`), text: `[Déjà regardé par Cortex pour cette question, ${p.tool} ${JSON.stringify(p.input)} : ${said}\nSi la réponse y est, réponds tout de suite sans rappeler cet outil. S'il manque quelque chose ou si ce n'est pas le sujet, n'en parle pas et cherche comme d'habitude.]` };
  } catch { return null; } // never an answer lost for a step gained
}

module.exports = { ahead, plan, LIMITS };
