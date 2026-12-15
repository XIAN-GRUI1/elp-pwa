import assert from "node:assert/strict";
import { spellingCandidates, missingSpellingPositions, normalizedSpelling, isSpellingCorrect } from "../src/spelling.mjs";

const words = ["new", "seen", "legacy", "outside", "other"].map(word => ({ source: "cet6", word }));
const events = [{ source: "cet6", word: "seen", timestamp: 150 }, { source: "cet6", word: "outside", timestamp: 99 }];
const progress = word => word.word === "legacy" ? { seen: 1, last: "2026-01-02" } : { seen: 0, last: "" };
const range = { start: 100, end: 200, startDate: "2026-01-01", endDate: "2026-01-03" };
assert.deepEqual(spellingCandidates(words, events, progress, "library", null).words.map(w => w.word), ["new", "other"]);
assert.deepEqual(spellingCandidates(words, events, progress, "learned", range).words.map(w => w.word), ["seen", "legacy"]);
assert.deepEqual(spellingCandidates(words, events, progress, "learned", null), { valid: false, words: [] });
assert.equal(normalizedSpelling(" ＥＮＥＲＧＹ "), "energy");
const word = { word: "well-being" };
assert.equal(isSpellingCorrect(word, normalizedSpelling(" WELL-BEING "), "full", []), true);
assert.equal(isSpellingCorrect(word, "wb", "partial", [0, 5]), true);
assert.equal(isSpellingCorrect(word, "w b", "partial", [0, 5]), true);
assert.equal(isSpellingCorrect(word, "wb", "full", [0, 5]), false);
assert.equal(isSpellingCorrect(word, "wx", "partial", [0, 5]), false);
const random = Math.random;
try {
  Math.random = () => 0;
  const positions = missingSpellingPositions(word);
  assert.equal(positions.length, 1);
  assert.ok(positions.every(index => /[a-z]/i.test([...word.word][index])));
  assert.deepEqual(missingSpellingPositions({ word: "-" }), []);
} finally { Math.random = random; }
console.log("spelling tests passed");
