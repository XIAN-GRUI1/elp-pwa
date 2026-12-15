import assert from "node:assert/strict";
import { DAY_MS, DEFAULT_EASE, MIN_EASE, MAX_EASE, MAX_INTERVAL_DAYS, nextReviewSchedule, replayScheduleFromEvents, formatIntervalLabel } from "../src/srs.mjs";
import { buildMergePlan } from "../src/backup-merge.mjs";

const t0 = 1_700_000_000_000;

// New word consecutive "easy" ratings grow interval dynamically instead of staying fixed at 7 days.
const s1 = nextReviewSchedule(null, "easy", t0);
assert.equal(s1.interval, 3);
assert.equal(s1.streak, 1);
assert.equal(s1.ease, DEFAULT_EASE);
assert.equal(s1.due, t0 + 3 * DAY_MS);

const s2 = nextReviewSchedule(s1, "easy", t0 + 3 * DAY_MS);
assert.equal(s2.interval, 7);
assert.equal(s2.streak, 2);
assert.equal(s2.ease, 2.6);

const s3 = nextReviewSchedule(s2, "easy", t0 + 10 * DAY_MS);
assert.equal(s3.interval, 19);
assert.equal(s3.streak, 3);
assert.equal(s3.ease, 2.7);

// "mid" on a mature word gently halves interval rather than dropping to 0.
const midAfterMature = nextReviewSchedule(s3, "mid", t0 + 29 * DAY_MS);
assert.equal(midAfterMature.interval, 10);
assert.equal(midAfterMature.streak, 0);
assert.equal(midAfterMature.ease, 2.6);

// "hard" resets interval and streak and lowers ease with a floor at MIN_EASE.
let hard = nextReviewSchedule(midAfterMature, "hard", t0 + 39 * DAY_MS);
assert.equal(hard.interval, 0);
assert.equal(hard.streak, 0);
assert.equal(hard.due, t0 + 39 * DAY_MS);
for (let i = 0; i < 20; i += 1) hard = nextReviewSchedule(hard, "hard", t0);
assert.equal(hard.ease, MIN_EASE);

// Upper bounds on ease and interval.
let easy = s3;
for (let i = 0; i < 10; i += 1) easy = nextReviewSchedule(easy, "easy", t0);
assert.equal(easy.ease, MAX_EASE);
assert.equal(easy.interval, MAX_INTERVAL_DAYS);

// Legacy progress record (without interval/ease/streak) upgrades smoothly.
const legacyEasy = nextReviewSchedule({ seen: 1, correct: 1, wrong: 0, rating: "easy", due: t0 }, "easy", t0);
assert.equal(legacyEasy.streak, 2);
assert.ok(legacyEasy.interval > 7);

// Skip preserves existing schedule.
const skipped = nextReviewSchedule(s2, "skip", t0 + 5000);
assert.deepEqual(skipped, s2);

// Replaying events in merge reconstructs dynamic SRS interval and streak.
const events = [
  { eventId: "e1", timestamp: t0, word: "vigorous", source: "cet6", rating: "easy", mode: "learn", localDay: "2026-01-01", timezoneOffsetMinutes: 480, deviceId: "d1" },
  { eventId: "e2", timestamp: t0 + 3 * DAY_MS, word: "vigorous", source: "cet6", rating: "easy", mode: "review", localDay: "2026-01-04", timezoneOffsetMinutes: 480, deviceId: "d1" },
  { eventId: "e3", timestamp: t0 + 10 * DAY_MS, word: "vigorous", source: "cet6", rating: "easy", mode: "review", localDay: "2026-01-11", timezoneOffsetMinutes: 480, deviceId: "d2" }
];
const replayed = replayScheduleFromEvents(events);
assert.equal(replayed.interval, 19);
assert.equal(replayed.streak, 3);
assert.equal(replayed.due, t0 + 10 * DAY_MS + 19 * DAY_MS);

const plan = buildMergePlan(
  { events: events.slice(0, 2), progress: {}, quizMistakes: {}, privateWords: [] },
  { events: events.slice(1), progress: {}, quizMistakes: {}, privateWords: [], backupId: "b1", parentBackupIds: [] }
);
assert.equal(plan.progress["cet6:vigorous"].interval, 19);
assert.equal(plan.progress["cet6:vigorous"].streak, 3);
assert.equal(plan.progress["cet6:vigorous"].due, replayed.due);

assert.equal(formatIntervalLabel(0), "今日再练");
assert.equal(formatIntervalLabel(3), "3 天后");
console.log("srs tests passed");
