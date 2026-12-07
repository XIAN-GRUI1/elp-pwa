import { uniqueBy } from "./search.mjs";

const LIBRARIES = {
  cet6: { label: "CET6", file: "data/cet6.json" },
  postgrad: { label: "考研", file: "data/postgrad.json" },
  toefl: { label: "TOEFL", file: "data/toefl.json" },
  sat: { label: "SAT", file: "data/sat.json" },
  entry: { label: "入门词汇", file: "data/entry.json" },
  private: { label: "自建", file: "" }
};
const DICT_FILES = {
  cet6: "data/dict-cet6.json",
  postgrad: "data/dict-postgrad.json",
  toefl: "data/dict-toefl.json",
  sat: "data/dict-sat.json"
};
const ETYMOLOGY_FILES = { cet6: "data/etymology-cet6.json" };
const PHONETIC_FILES = {
  cet6: "data/cet6-sentence.jsonl"
};
const INITIAL_LIBRARY = "cet6";
const CORE_LIBRARY_FILES = {
  cet6: "data/cet6-core.json",
  postgrad: "data/postgrad-core.json",
  toefl: "data/toefl-core.json",
  sat: "data/sat-core.json"
};
const WEIGHT_PRESETS = {
  equal: { cet6: 25, postgrad: 25, toefl: 25, sat: 25, entry: 25, private: 25 },
  cet6: { cet6: 70, postgrad: 15, toefl: 10, sat: 5, entry: 5, private: 25 },
  postgrad: { cet6: 15, postgrad: 70, toefl: 10, sat: 5, entry: 5, private: 25 },
  toefl: { cet6: 10, postgrad: 10, toefl: 70, sat: 10, entry: 5, private: 25 },
  sat: { cet6: 10, postgrad: 10, toefl: 10, sat: 70, entry: 5, private: 25 },
  entry: { cet6: 10, postgrad: 5, toefl: 5, sat: 5, entry: 70, private: 25 }
};
function matchingWeightPreset(weights) { return Object.keys(WEIGHT_PRESETS).find(name => Object.keys(LIBRARIES).every(id => weights[id] === WEIGHT_PRESETS[name][id])); }
function mergeLibraryEntries(entries) {
  const merged = new Map();
  entries.forEach(entry => {
    if (!entry?.word) return;
    const key = String(entry.word).trim().toLowerCase();
    const existing = merged.get(key) || { ...entry, translations: [], phrases: [], sentences: [], examSentences: [], phonetics: {}, sourceBooks: [] };
    existing.translations = uniqueBy([...existing.translations, ...(entry.translations || [])], item => `${String(item.translation || "").trim()}|${item.type || ""}`);
    existing.phrases = uniqueBy([...existing.phrases, ...(entry.phrases || [])], item => `${String(item.phrase || "").trim()}|${String(item.translation || "").trim()}`);
    existing.sentences = uniqueBy([...existing.sentences, ...(entry.sentences || [])], item => `${String(item.sentence || "").trim()}|${String(item.translation || "").trim()}`).slice(0, 4);
    existing.examSentences = uniqueBy([...existing.examSentences, ...(entry.examSentences || [])], item => `${String(item.sentence || "").trim()}|${String(item.source || "").trim()}`).slice(0, 4);
    existing.phonetics = { ...(existing.phonetics || {}), ...(entry.phonetics || {}) };
    existing.sourceBooks = uniqueBy([...(existing.sourceBooks || []), ...(entry.sourceBooks || [])], item => item);
    merged.set(key, existing);
  });
  return [...merged.values()];
}
async function loadBuiltInLibrary(id, fetchFile) {
  const files = CORE_LIBRARY_FILES[id] ? [CORE_LIBRARY_FILES[id], LIBRARIES[id]?.file] : [LIBRARIES[id]?.file];
  for (const file of files) {
    if (!file) continue;
    try {
      const response = await fetchFile(file);
      if (!response.ok) throw new Error(`${file}: ${response.status}`);
      return mergeLibraryEntries(await response.json());
    } catch (error) {
      console.warn(`Library unavailable: ${file}`, error);
    }
  }
  return null;
}

function queryVocabulary(data, statuses, spelling) {
  const key = String(spelling || "").trim().toLowerCase();
  const matches = [], failed = [], pending = [];
  for (const id of Object.keys(LIBRARIES)) {
    if (statuses[id] === "failed") { failed.push(id); continue; }
    if (statuses[id] !== "loaded" || !Array.isArray(data[id])) { pending.push(id); continue; }
    if (key) data[id].forEach(entry => {
      if (String(entry.word || "").trim().toLowerCase() === key) matches.push({ ...entry, source: id });
    });
  }
  return { matches, failed, pending, complete: !failed.length && !pending.length };
}

function sharedEtymologyFor(word, etymologyByWord) {
  if (!word) return { etymology: null, morphemes: [] };
  const ownSummary = String(word.etymology?.summary || "").trim();
  const ownMorphemes = Array.isArray(word.morphemes) ? word.morphemes.filter(item => item?.form && item?.meaning) : [];
  if (ownSummary || ownMorphemes.length) return { etymology: ownSummary ? word.etymology : null, morphemes: ownMorphemes };
  const key = String(word.word || "").trim().toLowerCase();
  const shared = key && etymologyByWord && typeof etymologyByWord === "object" ? etymologyByWord[key] : null;
  if (!shared) return { etymology: null, morphemes: [] };
  const sharedSummary = String(shared.etymology?.summary || "").trim();
  const sharedMorphemes = Array.isArray(shared.morphemes) ? shared.morphemes.filter(item => item?.form && item?.meaning) : [];
  return { etymology: sharedSummary ? shared.etymology : null, morphemes: sharedMorphemes };
}

export { LIBRARIES, DICT_FILES, ETYMOLOGY_FILES, PHONETIC_FILES, INITIAL_LIBRARY, CORE_LIBRARY_FILES, WEIGHT_PRESETS, matchingWeightPreset, mergeLibraryEntries, loadBuiltInLibrary, queryVocabulary, sharedEtymologyFor };
