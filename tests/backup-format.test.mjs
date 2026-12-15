import { createStarMap } from "../src/star-map.mjs";
import assert from "node:assert/strict";
import { buildBackupPayload, normalizeBackupData } from "../src/backup-format.mjs";
import { WEIGHT_PRESETS } from "../src/vocabulary.mjs";

const event = { eventId: "event-1", timestamp: 1700000000000, word: "energy", source: "cet6", rating: "easy", mode: "learn", localDay: "2023-11-15", timezoneOffsetMinutes: 480, deviceId: "device-1" };
const progress = { "cet6:energy": { word: "energy", source: "cet6", seen: 1, correct: 1, wrong: 0, skipped: 0, due: 1, last: "2023-11-15", rating: "easy" } };
const state = { data: {}, events: [event], progress, quizMistakes: {}, privateWords: [], deviceId: "device-1", parentBackupIds: ["parent"], selected: ["cet6"], mode: "learn", direction: "en-zh", directionRatio: 75, theme: "day", dailyTarget: 20, weights: WEIGHT_PRESETS.equal, customWeights: null, weightPreset: "equal" };
const graph = createStarMap();
const starMap = { format: "elp-star-map-backup", version: 2, record: { format: "elp-star-map-state", version: 1, graphId: "root", headRevisionId: "root", graph }, history: [{ id: "root", graphId: "root", parents: [], checkpoint: graph }] };
const payload = buildBackupPayload(state, prefix => `${prefix}-test`, starMap);
assert.equal(payload.format, "elp-learning-data");
assert.equal(payload.version, 3);
assert.deepEqual(payload.records.starMap, starMap);
assert.equal(payload.metadata.backupId, "backup-test");
assert.equal(payload.history[0].attempts, 1);
assert.equal(payload.history[0].ratings.easy, 1);
const restored = normalizeBackupData(payload);
assert.deepEqual(restored.progress, progress);
assert.deepEqual(restored.events, [event]);
assert.deepEqual(restored.parentBackupIds, ["parent", "backup-test"]);
assert.deepEqual(restored.selected, ["cet6"]);

const legacy = normalizeBackupData({ format: "elp-learning-data", version: 1, records: { progress: { energy: { seen: 1 } }, events: [{ timestamp: 1700000000000, word: "energy" }] } });
assert.equal(legacy.progress["_legacy:energy"].seen, 1);
assert.match(legacy.events[0].eventId, /^legacy-event-/);
assert.equal(legacy.privateWords, null);
assert.equal(legacy.dailyTarget, 20);
assert.equal(legacy.weightPreset, "equal");
const adjusted = normalizeBackupData({ format: "elp-learning-data", version: 2, records: { progress: {}, events: [] }, settings: { selected: ["cet6", "bad"], directionRatio: 150, dailyTarget: 4, weights: { cet6: 200, sat: -5 } } });
assert.deepEqual(adjusted.selected, ["cet6"]);
assert.equal(adjusted.directionRatio, 100);
assert.equal(adjusted.dailyTarget, 20);
assert.equal(adjusted.weights.cet6, 100);
assert.equal(adjusted.weights.sat, 0);
assert.throws(() => normalizeBackupData({ format: "other", version: 2 }), /兼容/);
assert.throws(() => normalizeBackupData({ format: "elp-learning-data", version: 4 }), /兼容/);
for (const records of [undefined, [], { progress: [], events: [] }, { progress: {}, events: 'broken' }, { progress: {}, events: [], privateWords: {} }]) {
  assert.throws(() => normalizeBackupData({ format: 'elp-learning-data', version: 2, records }), /损坏|缺少/);
}
assert.throws(() => normalizeBackupData({ format: "elp-learning-data", version: 2, records: { progress: {}, events: [], starMap: {} } }), /星图字段/);
assert.throws(() => normalizeBackupData({ ...payload, records: { ...payload.records, starMap: null } }), /星图备份/);
assert.throws(() => buildBackupPayload(state, prefix => prefix), /星图备份/);
assert.equal(normalizeBackupData({ format: "elp-learning-data", version: 2, records: { progress: {}, events: [] } }).starMap, null);
assert.throws(() => normalizeBackupData({ ...payload, records: { ...payload.records, events: [null] } }), /学习记录已损坏/);
assert.throws(() => normalizeBackupData({ ...payload, records: { ...payload.records, privateWords: [null] } }), /自建词条损坏/);
console.log("backup format tests passed");
