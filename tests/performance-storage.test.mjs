import assert from "node:assert/strict";
import { libraryContentSignature, buildLibrarySearchRecords, searchScore, matchedSearchEntries } from "../src/search.mjs";
import { createDataClient } from "../src/data-client.mjs";
import { reconcileLearningRecords } from "../src/learning-store.mjs";

const sampleA = [
  { word: "vigorous", translations: [{ translation: "精力充沛的", type: "adj." }], phrases: [{ phrase: "vigorous effort", translation: "积极努力" }], sentences: [{ sentence: "A vigorous debate followed.", translation: "随后展开了激烈辩论。" }] },
  { word: "energetic", translations: [{ translation: "有活力的", type: "adj." }] }
];
const sampleB = [
  ...sampleA,
  { word: "energy", translations: [{ translation: "能量", type: "n." }] }
];

// Deterministic signature detects content changes.
assert.equal(libraryContentSignature("cet6", sampleA), libraryContentSignature("cet6", sampleA));
assert.notEqual(libraryContentSignature("cet6", sampleA), libraryContentSignature("cet6", sampleB));
assert.notEqual(libraryContentSignature("cet6", sampleA), libraryContentSignature("toefl", sampleA));

// Compact derived search records do not clone sentences/phrases arrays.
const records = buildLibrarySearchRecords("cet6", sampleA);
assert.equal(records.length, 2);
assert.equal(records[0].word, "vigorous");
assert.equal(records[0].source, "cet6");
assert.equal("sentences" in records[0], false);
assert.equal("phrases" in records[0], false);
assert.ok(Array.isArray(records[0].fields) && records[0].fields.length > 0);

// Optimized searchScore & matchedSearchEntries preserve exact ranking semantics.
assert.equal(searchScore(records[0].fields, "vigorous", false, "all"), 400);
assert.equal(searchScore(records[0].fields, "vigor", false, "all"), 300);
assert.equal(searchScore(records[0].fields, "精力充沛的", true, "all"), 250);
assert.equal(searchScore(records[0].fields, "精力充沛 努力", false, "all") > 100, true);
assert.equal(searchScore(records[0].fields, "精力充沛 不存在", false, "all"), 0);
assert.equal(searchScore(records[0].fields, "精力充沛 不存在", false, "any") > 100, true);
const top1 = matchedSearchEntries(records, "e", 1, false, "all");
assert.equal(top1.total, 2);
assert.equal(top1.entries.length, 1);
assert.equal(top1.entries[0].word, "energetic");

// DataClient falls back seamlessly when Worker is unavailable.
const client = createDataClient({ Worker: undefined });
const merged = await client.mergeLibrary("cet6", [...sampleA, { word: "vigorous", translations: [{ translation: "强健的", type: "adj." }] }]);
assert.equal(merged.length, 2);
assert.equal(merged.find(item => item.word === "vigorous").translations.length, 2);
const idxInfo = await client.indexLibrary("cet6", merged);
assert.equal(idxInfo.count, 2);
const searchRes = await client.search({ query: "努力", selected: ["cet6"], offset: 0, limit: 10, exact: false, logic: "all", dataByLibrary: { cet6: merged } });
assert.equal(searchRes.total, 1);
assert.equal(searchRes.pageHits[0].word, "vigorous");
assert.equal(searchRes.pageHits[0].source, "cet6");
assert.equal(searchRes.pageHits[0].sources[0].type, "短语译文");
client.dispose();

// reconcileLearningRecords chooses IDB on overflow or empty localStorage, and local otherwise.
const localProgress = { "cet6:a": { word: "a", source: "cet6", seen: 1, correct: 1, wrong: 0, skipped: 0, due: 0, last: "2026-01-01", rating: "easy" } };
const idbSnapshot = {
  progress: { "cet6:b": { word: "b", source: "cet6", seen: 2, correct: 2, wrong: 0, skipped: 0, due: 0, last: "2026-01-02", rating: "easy" } },
  events: [{ eventId: "e1", timestamp: 1000, word: "b", source: "cet6", rating: "easy", mode: "learn", localDay: "2026-01-02", timezoneOffsetMinutes: 480, deviceId: "d1" }]
};
assert.equal(reconcileLearningRecords({ localProgress, localEvents: [], idbSnapshot, overflowed: false, localEmpty: false }).source, "local");
assert.equal(reconcileLearningRecords({ localProgress, localEvents: [], idbSnapshot, overflowed: true, localEmpty: false }).source, "idb");
assert.equal(reconcileLearningRecords({ localProgress: {}, localEvents: [], idbSnapshot, overflowed: false, localEmpty: true }).source, "idb");
console.log("performance and storage unit tests passed");
