import assert from "node:assert/strict";
import { buildMergePlan, mergeEventLists } from "../src/backup-merge.mjs";

const event = (eventId, timestamp, rating, mode = "learn") => ({ eventId, timestamp, word: "energy", source: "cet6", rating, mode, localDay: "2026-01-01", timezoneOffsetMinutes: 480, deviceId: "device-a" });
const one = event("one", 1000, "easy");
const two = event("two", 2000, "hard", "quiz");
const duplicate = mergeEventLists([one], [one, two]);
assert.equal(duplicate.sharedEvents, 1);
assert.equal(duplicate.incomingOnly, 1);
assert.deepEqual(duplicate.events.map(item => item.eventId), ["one", "two"]);

const conflict = { ...one, rating: "hard" };
const conflictResult = mergeEventLists([one], [conflict]);
assert.equal(conflictResult.idConflicts, 1);
assert.equal(conflictResult.events.length, 2);
assert.equal(conflictResult.events.filter(item => item.conflictOf === "one").length, 1);
assert.deepEqual(mergeEventLists([conflict], [one]).events, conflictResult.events);

const progress = (seen, correct, wrong) => ({ word: "energy", source: "cet6", seen, correct, wrong, skipped: 0, due: 0, last: "", rating: "" });
const current = { events: [one], progress: { "cet6:energy": progress(3, 3, 0) }, quizMistakes: {}, privateWords: [] };
const incoming = { events: [one, two], progress: { "cet6:energy": progress(4, 3, 1) }, quizMistakes: { "cet6:energy": { word: "energy", source: "cet6", count: 1, firstWrongAt: 2000, lastWrongAt: 2000 } }, privateWords: [], backupId: "backup", parentBackupIds: [] };
const plan = buildMergePlan(current, incoming);
assert.equal(plan.events.length, 2);
assert.equal(plan.progress["cet6:energy"].seen, 4);
assert.equal(plan.progress["cet6:energy"].correct, 3);
assert.equal(plan.progress["cet6:energy"].wrong, 1);
assert.equal(plan.progress["cet6:energy"].rating, "hard");
assert.equal(plan.quizMistakes["cet6:energy"].count, 1);
assert.equal(plan.legacyWords, 1);
assert.equal(plan.backupId, "backup");
console.log("backup merge tests passed");
