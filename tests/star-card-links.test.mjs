import assert from "node:assert/strict";
import { createStarMap, addStarLink, addStarType } from "../src/star-map.mjs";
import { linkedWordsForCard } from "../src/star-card-links.mjs";
import { sharedEtymologyFor } from "../src/vocabulary.mjs";

let graph = createStarMap();
graph = addStarType(graph, "易混淆", "type:confuse");
graph = addStarLink(
  graph,
  { source: "cet6", word: "vigorous", translations: [{ translation: "精力充沛的", type: "adj." }] },
  { source: "toefl", word: "energetic", translations: [{ translation: "充满活力的", type: "adj." }] },
  "type:synonym",
  "link:1"
);
graph = addStarLink(
  graph,
  { source: "toefl", word: "vigorous", translations: [{ translation: "强有力的", type: "adj." }] },
  { source: "sat", word: "rigorous", translations: [{ translation: "严密的", type: "adj." }] },
  "type:confuse",
  "link:2"
);

const data = {
  toefl: [{ word: "energetic", translations: [{ translation: "精力旺盛的", type: "adj." }] }],
  sat: []
};

// Concrete entry cet6:vigorous sees link:1 as direct and link:2 (on toefl:vigorous) as otherSourceLinks.
const cet6Result = linkedWordsForCard(graph, { source: "cet6", word: "vigorous" }, data);
assert.equal(cet6Result.hasGroup, true);
assert.equal(cet6Result.totalCount, 2);
assert.equal(cet6Result.directLinks.length, 1);
assert.equal(cet6Result.directLinks[0].targetWord, "energetic");
assert.equal(cet6Result.directLinks[0].targetSource, "toefl");
assert.equal(cet6Result.directLinks[0].targetMeaning, "adj. 精力旺盛的"); // live data preferred over snapshot
assert.equal(cet6Result.directLinks[0].availableInData, true);
assert.equal(cet6Result.otherSourceLinks.length, 1);
assert.equal(cet6Result.otherSourceLinks[0].targetWord, "rigorous");
assert.equal(cet6Result.otherSourceLinks[0].selfSource, "toefl");
assert.equal(cet6Result.otherSourceLinks[0].targetMeaning, "adj. 严密的"); // snapshot fallback when absent in live data
assert.equal(cet6Result.otherSourceLinks[0].availableInData, false);

// Unlinked word returns empty result cleanly.
const none = linkedWordsForCard(graph, { source: "cet6", word: "absent" }, data);
assert.equal(none.hasGroup, false);
assert.equal(none.totalCount, 0);

// Shared etymology resolves across libraries without overwriting own etymology.
const etymologyMap = {
  vigorous: {
    etymology: { summary: "来自拉丁语 vigor（活力）。" },
    morphemes: [{ form: "vigor", meaning: "活力" }, { form: "-ous", meaning: "形容词后缀" }]
  }
};
const sharedForToefl = sharedEtymologyFor({ source: "toefl", word: "Vigorous" }, etymologyMap);
assert.equal(sharedForToefl.etymology.summary, "来自拉丁语 vigor（活力）。");
assert.equal(sharedForToefl.morphemes.length, 2);

const ownPreserved = sharedEtymologyFor({ source: "private", word: "vigorous", etymology: { summary: "自定义词源" } }, etymologyMap);
assert.equal(ownPreserved.etymology.summary, "自定义词源");
console.log("star card links and shared etymology tests passed");
