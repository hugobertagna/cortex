// Between midnight and 5 h, the one who writes has not slept yet: « demain » is the day that begins, not the next one of
// the calendar. One rule, for what the assistant is told (lib/assist.js) and for what Cortex writes at once
// (lib/direct.js). The quick add (public/task-parse.js) keeps the calendar's tomorrow, and a date in full never moves.
'use strict';
const LIMITS = { until: 5 }; // the hour the night ends; the tests change it
const isNight = (now) => now.getHours() < LIMITS.until;
const back = (now) => (isNight(now) ? 1 : 0);

/**
 * The days these words mean, counted from the date of `now`. today: « aujourd'hui », « ce soir », for something to come
 * (the evening already over cannot be written); lived: the same words when he tells what he did.
 */
const offsets = (now) => ({ lived: -back(now), today: 0, tomorrow: 1 - back(now), after: 2 - back(now) });
/** How far a day read by the calendar in these words (« demain soir ») has to move: -1 at night, else 0. */
const shift = (words, now) => (/(?<!\p{L})demain(?!\p{L})/iu.test(words) ? -back(now) : 0);
/** Words that say a day by where he is now, not by its name. */
const isNear = (words) => /(?<!\p{L})(?:demain|aujourd['’]hui|ce (?:matin|midi|soir)|cet apr[eè]s-midi|cette nuit)(?!\p{L})/iu.test(words);

module.exports = { LIMITS, isNight, offsets, shift, isNear };
