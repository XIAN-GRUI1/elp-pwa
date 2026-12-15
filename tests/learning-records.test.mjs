import assert from "node:assert/strict";
import { normalizeEvent, normalizeEventList, progressStorageKey, normalizeProgressMap, progressRecordParts } from "../src/learning-records.mjs";

assert.equal(progressStorageKey("cet6", "word"), "cet6:word");
assert.equal(progressStorageKey("", "word"), "_legacy:word");
const progress = normalizeProgressMap({
  "cet6:energy": { seen: 2.6, correct: 2, wrong: -1, due: -9, rating: "easy" },
  "legacy": { seen: 1, last: "2026-01-01" },
  "sat:cross:word": { seen: 2 },
  invalid: null
});
assert.equal(progress["cet6:energy"].seen, 3);
assert.equal(progress["cet6:energy"].wrong, 0);
assert.equal(progress["cet6:energy"].due, 0);
assert.equal(progress["_legacy:legacy"].word, "legacy");
assert.deepEqual(progressRecordParts("sat:cross:word", progress["sat:cross:word"]), { source: "sat", word: "cross:word" });
assert.deepEqual(normalizeProgressMap(progress), progress);
assert.deepEqual(normalizeProgressMap([]), {});
const legacy = { timestamp: 1700000000000, word: " energy ", source: "cet6", rating: "easy", mode: "learn" };
const events = normalizeEventList([legacy, legacy, null]);
assert.equal(events.length, 2);
assert.notEqual(events[0].eventId, events[1].eventId);
assert.deepEqual(normalizeEventList([legacy, legacy]), events);
const renormalized = normalizeEventList(events);
assert.deepEqual(renormalized.map(event => event.eventId), events.map(event => event.eventId));
assert.equal(events[0].timezoneOffsetMinutes, null);
assert.equal(renormalized[0].timezoneOffsetMinutes, 0);
assert.equal(events[0].word, "energy");
const fallback = normalizeEvent({ timestamp: 0, word: "x", source: "unknown", rating: "invalid", mode: "invalid", eventId: "id", conflictOf: "original" });
assert.equal(fallback.source, "");
assert.equal(fallback.rating, "mid");
assert.equal(fallback.mode, "learn");
assert.equal(fallback.eventId, "id");
assert.equal(fallback.conflictOf, "original");
assert.equal(normalizeEvent({ timestamp: "invalid", word: "x" }), null);
console.log("learning records tests passed");
