import { defineScheduler } from '@open-spaced-repetition/srs-kit';
import { dateChrono } from '@open-spaced-repetition/srs-kit/chrono/date';
import { FSRS7Model, FSRS7_DEFAULT_WEIGHTS } from 'ts-fsrs/models/fsrs-7';
import {
  schedulerDesiredRetentionMiddleware,
  schedulerFuzzingMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
} from 'ts-fsrs/middlewares';

// Synchronous equivalent of the v6.0.1 default FSRS-7 preset. Avoid dynamic
// imports and async entry points in Apps Script. Tests compare both paths.
export function makeScheduler() {
  const relearningSteps = ['10m'];
  return defineScheduler({ model: FSRS7Model, chrono: dateChrono }).use(
    schedulerDesiredRetentionMiddleware,
    schedulerFuzzingMiddleware,
    schedulerStatsMiddleware,
    schedulerScheduledDaysMiddleware,
    schedulerLearningStepsMiddleware,
    schedulerMaximumIntervalMiddleware,
    schedulerMonotonicIntervalMiddleware,
  ).create({ config: {
    weights: FSRS7_DEFAULT_WEIGHTS,
    desiredRetention: 0.90,
    maximumInterval: 365,
    enableFuzz: false,
    fractionalDays: true,
    enableShortTerm: true,
    allowModelOverride: true,
    learningSteps: ['1m', '10m'],
    relearningSteps,
    numRelearningSteps: relearningSteps.length,
  } });
}

export const RATINGS = ['1 Again / もう一度', '2 Hard / 難しい', '3 Good / 正解', '4 Easy / 簡単'];

function check(ok) {
  if (!ok) throw new Error('ID・復習記録が一致しません / Check ID and review state');
}

function parseStoredDate(iso) {
  const d = new Date(iso);
  check(typeof iso === 'string' && Number.isFinite(+d) && d.toISOString() === iso);
  return d;
}

function restore(id, output) {
  const [due, count, lastGrade, lastReview, raw] = output;
  if (output.every(x => x === '')) return { card: null, events: [] };

  let saved;
  try { saved = JSON.parse(raw); } catch { check(false); }
  check(saved && saved.v === 1 && saved.card && Array.isArray(saved.events));
  const { card, events } = saved;
  check(card.cardId === id && events.length > 0 && events.length === card.reps && count === card.reps);
  check(events.every((event, i) =>
    Array.isArray(event) && event.length === 2 && Number.isSafeInteger(event[0]) &&
    (i === 0 || event[0] > events[i - 1][0]) &&
    Number.isInteger(event[1]) && event[1] >= 1 && event[1] <= 4));
  const [timestamp, grade] = events[events.length - 1];
  card.dueAt = parseStoredDate(card.dueAt);
  card.lastReviewAt = parseStoredDate(card.lastReviewAt);
  check(+card.lastReviewAt === timestamp && +card.dueAt > timestamp && lastGrade === RATINGS[grade - 1]);
  // Spreadsheet serial dates may round a millisecond when converted to Date.
  check(due instanceof Date && Math.abs(+due - +card.dueAt) < 1000 &&
        lastReview instanceof Date && Math.abs(+lastReview - timestamp) < 1000);
  check([card.stability, card.stabilityFast, card.difficulty].every(n => Number.isFinite(n) && n > 0));
  return { card, events };
}

// Produce one contiguous D:I replacement. Neither prompt nor answer is written.
export function planReview(row, now) {
  const [id, prompt, answer, input, ...output] = row;
  check(typeof id === 'string' && id.length > 0 && id === id.trim() && id.length <= 100);
  if (!String(prompt).trim() || !String(answer).trim()) throw new Error('問題と答えが必要です / Missing prompt or answer');
  const grade = RATINGS.indexOf(input) + 1;
  if (!grade) throw new Error('プルダウンから評価してください / Choose a rating');
  const { card, events } = restore(id, output);
  if (card && now <= card.lastReviewAt) throw new Error('復習日時が重複または逆転しています / Non-increasing review time');
  const scheduler = makeScheduler();
  const previous = card || scheduler.newCard({ now, cardId: id });
  const updated = scheduler.review({ card: previous, grade, now }).card;
  events.push([now.getTime(), grade]);
  const state = JSON.stringify({ v: 1, card: updated, events });
  if (state.length > 48000) throw new Error('記録セル容量の上限です / Back up this card before continuing');
  return ['', updated.dueAt, updated.reps, input, updated.lastReviewAt, state];
}
