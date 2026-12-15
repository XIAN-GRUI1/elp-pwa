import { shuffle } from "./learning-queue.mjs";

function spellingCandidates(words, events, progressFor, scope, range) {
  if (scope !== "learned") {
    const learnedKeys = new Set(events.map(event => event.source + ":" + event.word));
    return { valid: true, words: words.filter(word => {
      const progress = progressFor(word);
      return !(progress.seen > 0 || Boolean(progress.last) || learnedKeys.has(word.source + ":" + word.word));
    }) };
  }
  if (!range) return { valid: false, words: [] };
  const learnedInRange = new Set();
  const hasEventHistory = new Set();
  events.forEach(event => {
    const key = event.source + ":" + event.word;
    hasEventHistory.add(key);
    if (event.timestamp >= range.start && event.timestamp <= range.end) learnedInRange.add(key);
  });
  return { valid: true, words: words.filter(word => {
    const key = word.source + ":" + word.word;
    if (learnedInRange.has(key)) return true;
    if (hasEventHistory.has(key)) return false;
    const last = progressFor(word).last;
    return Boolean(last && last >= range.startDate && last <= range.endDate);
  }) };
}

function missingSpellingPositions(word) {
  const characters = [...word.word];
  const letterPositions = characters.flatMap((character, index) => /[a-z]/i.test(character) ? [index] : []);
  const maximumMissing = Math.max(1, Math.ceil(letterPositions.length * 0.4));
  const missingCount = letterPositions.length ? Math.min(letterPositions.length, Math.floor(Math.random() * maximumMissing) + 1) : 0;
  return shuffle(letterPositions).slice(0, missingCount).sort((a, b) => a - b);
}

function normalizedSpelling(value) { return String(value || "").normalize("NFKC").trim().toLocaleLowerCase("en-US"); }
function isSpellingCorrect(word, entered, kind, positions) {
  if (entered === normalizedSpelling(word.word)) return true;
  if (kind !== "partial") return false;
  const compactInput = entered.replace(/\s+/g, "");
  const missing = [...word.word].filter((character, index) => positions.includes(index)).join("");
  return compactInput === normalizedSpelling(missing);
}

export { spellingCandidates, missingSpellingPositions, normalizedSpelling, isSpellingCorrect };
