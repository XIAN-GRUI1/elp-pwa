import assert from "node:assert/strict";
import { LIBRARIES, CORE_LIBRARY_FILES, mergeLibraryEntries, loadBuiltInLibrary } from "../src/vocabulary.mjs";

const merged = mergeLibraryEntries([
  { word: "Energy", translations: [{ translation: "能量", type: "n" }], phrases: [{ phrase: "solar energy", translation: "太阳能" }], phonetics: { us: "us" }, sourceBooks: ["A"] },
  { word: " energy ", translations: [{ translation: "能量", type: "n" }, { translation: "精力", type: "n" }], phrases: [{ phrase: "solar energy", translation: "太阳能" }], phonetics: { uk: "uk" }, sourceBooks: ["A", "B"] },
  { word: "Other", sentences: Array.from({ length: 6 }, (_, i) => ({ sentence: String(i), translation: "" })) },
  null
]);
assert.equal(merged.length, 2);
assert.equal(merged[0].word, "Energy");
assert.equal(merged[0].translations.length, 2);
assert.equal(merged[0].phrases.length, 1);
assert.deepEqual(merged[0].phonetics, { us: "us", uk: "uk" });
assert.deepEqual(merged[0].sourceBooks, ["A", "B"]);
assert.equal(merged[1].sentences.length, 4);

const calls = [];
const fakeFetch = async file => {
  calls.push(file);
  if (file === CORE_LIBRARY_FILES.cet6) return { ok: false, status: 404 };
  return { ok: true, json: async () => [{ word: "Word" }, { word: "word" }] };
};
const warn = console.warn;
try {
  console.warn = () => {};
  assert.equal((await loadBuiltInLibrary("cet6", fakeFetch)).length, 1);
  assert.deepEqual(calls, [CORE_LIBRARY_FILES.cet6, LIBRARIES.cet6.file]);
  assert.equal(await loadBuiltInLibrary("unknown", fakeFetch), null);
  assert.equal(await loadBuiltInLibrary("cet6", async () => { throw new Error("offline"); }), null);
} finally { console.warn = warn; }
console.log("vocabulary tests passed");
