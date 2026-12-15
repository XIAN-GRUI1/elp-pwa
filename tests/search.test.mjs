import assert from "node:assert/strict";
import { normalizeSearchText, searchFields, searchScore, matchingSearchSources, matchedSearchEntries } from "../src/search.mjs";

const words = [
  { word: "vigorous", translations: [{ translation: "精力充沛；有活力" }], phrases: [{ phrase: "vigorous exercise", translation: "剧烈运动" }] },
  { word: "energetic", translations: [{ translation: "精力充沛" }] },
  { word: "energy", translations: [{ translation: "能量" }] }
];
const index = words.map(word => ({ word, fields: searchFields(word) }));
assert.equal(normalizeSearchText("  ＥＮＥＲＧＹ  "), "energy");
assert.equal(searchScore(index[0].fields, "精力充沛 运动") > 0, true);
assert.equal(searchScore(index[1].fields, "精力充沛 运动"), 0);
assert.equal(searchScore(index[1].fields, "精力充沛 运动", false, "any") > 0, true);
assert.equal(searchScore(index[0].fields, "精力充沛", true) > 0, true);
assert.equal(searchScore(index[0].fields, "精力", true), 0);
assert.deepEqual(matchingSearchSources(index[0].fields, "运动").map(item => item.type), ["短语译文"]);
const ranked = matchedSearchEntries(index, "ener", 1);
assert.equal(ranked.total, 2);
assert.equal(ranked.entries[0].word.word, "energetic");
assert.equal(matchedSearchEntries(index, "energy", 10, true).entries[0].word.word, "energy");
console.log("search tests passed");
