import assert from "node:assert/strict";
import { queryVocabulary } from "../src/vocabulary.mjs";

const data = { cet6: [{ word: "Energy", translations: [{ translation: "能量" }] }], private: [{ word: "energy", translations: [{ translation: "精力" }] }], sat: [] };
const status = { cet6: "loaded", postgrad: "failed", toefl: "loading", sat: "loaded", entry: "pending", private: "loaded" };
const result = queryVocabulary(data, status, " energy ");
assert.deepEqual(result.matches.map(item => [item.source, item.word]), [["cet6", "Energy"], ["private", "energy"]]);
assert.deepEqual(result.failed, ["postgrad"]);
assert.deepEqual(result.pending, ["toefl", "entry"]);
assert.equal(result.complete, false);
assert.equal(queryVocabulary(data, status, "missing").complete, false);
const allLoaded = Object.fromEntries(Object.keys(status).map(id => [id, "loaded"]));
const complete = queryVocabulary({ ...data, postgrad: [], toefl: [], entry: [] }, allLoaded, "missing");
assert.equal(complete.complete, true);
assert.deepEqual(complete.matches, []);
assert.equal(queryVocabulary(data, allLoaded, "missing").complete, false);
assert.deepEqual(queryVocabulary(data, status, "").matches, []);
console.log("vocabulary query tests passed");
