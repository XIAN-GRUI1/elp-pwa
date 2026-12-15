import { normalizeEvent, progressStorageKey, isLibraryId } from "./learning-records.mjs";
import { mergePrivateWordLists } from "./private-words.mjs";
import { replayScheduleFromEvents } from "./srs.mjs";

function eventContentSignature(event) { return JSON.stringify([event.timestamp, event.word, event.source, event.rating, event.mode, event.localDay, event.timezoneOffsetMinutes, event.deviceId]); }
function stableHash(value) { let first = 2166136261; let second = 5381; for (let index = 0; index < value.length; index += 1) { const code = value.charCodeAt(index); first = Math.imul(first ^ code, 16777619); second = Math.imul(second, 33) ^ code; } return `${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0).toString(16).padStart(8, "0")}`; }
function mergeEventLists(currentEvents, incomingEvents) {
  const merged = new Map(); let idConflicts = 0;
  const compareText = (left, right) => left < right ? -1 : left > right ? 1 : 0;
  const add = event => {
    const normalized = normalizeEvent(event); if (!normalized) return;
    const signature = eventContentSignature(normalized); const existing = merged.get(normalized.eventId);
    if (!existing) { merged.set(normalized.eventId, normalized); return; }
    if (eventContentSignature(existing) === signature) return;
    idConflicts += 1;
    const existingSignature = eventContentSignature(existing); const primary = compareText(signature, existingSignature) < 0 ? normalized : existing; const alternate = primary === existing ? normalized : existing;
    merged.set(normalized.eventId, { ...primary, eventId: normalized.eventId });
    const conflictId = `${normalized.eventId}~${stableHash(eventContentSignature(alternate))}`;
    const conflicting = { ...alternate, eventId: conflictId, conflictOf: normalized.eventId };
    const existingConflict = merged.get(conflictId);
    if (!existingConflict) merged.set(conflictId, conflicting);
  };
  currentEvents.forEach(add); incomingEvents.forEach(add);
  const identities = list => new Set(list.map(event => normalizeEvent(event)).filter(Boolean).map(event => JSON.stringify([event.eventId, eventContentSignature(event)])));
  const currentIdentities = identities(currentEvents); const incomingIdentities = identities(incomingEvents); const sharedEvents = [...currentIdentities].filter(identity => incomingIdentities.has(identity)).length;
  const events = [...merged.values()].sort((a, b) => a.timestamp - b.timestamp || compareText(a.deviceId, b.deviceId) || compareText(a.eventId, b.eventId));
  const tiedCounts = new Map();
  events.forEach(event => { const key = `${event.timestamp}\u001f${event.source}\u001f${event.word}`; tiedCounts.set(key, (tiedCounts.get(key) || 0) + 1); });
  const tiedWords = new Set([...tiedCounts].filter(([, count]) => count > 1).map(([key]) => key.slice(key.indexOf("\u001f") + 1)));
  return { events, sharedEvents, currentOnly: currentIdentities.size - sharedEvents, incomingOnly: incomingIdentities.size - sharedEvents, idConflicts, tiedWords: tiedWords.size };
}
function eventCounts(events, predicate = () => true) {
  const counts = {};
  events.filter(predicate).forEach(event => {
    const key = progressStorageKey(event.source, event.word); const item = counts[key] || { seen: 0, correct: 0, wrong: 0, skipped: 0 };
    item.seen += 1; if (event.rating === "easy") item.correct += 1; else if (event.rating === "skip") item.skipped += 1; else item.wrong += 1; counts[key] = item;
  });
  return counts;
}
function mergeProgressFromEvents(leftProgress, leftEvents, rightProgress, rightEvents, events) {
  const leftCounts = eventCounts(leftEvents); const rightCounts = eventCounts(rightEvents); const mergedCounts = eventCounts(events); const base = new Map(); const candidates = new Map();
  [[leftProgress, leftCounts], [rightProgress, rightCounts]].forEach(([progress, counts]) => {
    Object.entries(progress).forEach(([key, record]) => {
      const eventCount = counts[key] || {}; const baseCount = { seen: Math.max(0, record.seen - (eventCount.seen || 0)), correct: Math.max(0, record.correct - (eventCount.correct || 0)), wrong: Math.max(0, record.wrong - (eventCount.wrong || 0)), skipped: Math.max(0, record.skipped - (eventCount.skipped || 0)) };
      const previous = base.get(key) || { seen: 0, correct: 0, wrong: 0, skipped: 0 };
      base.set(key, Object.fromEntries(Object.keys(baseCount).map(field => [field, Math.max(previous[field], baseCount[field])])));
      const stored = candidates.get(key) || []; stored.push(record); candidates.set(key, stored);
    });
  });
  const result = {}; const eventsByKey = new Map(); events.forEach(event => { const key = progressStorageKey(event.source, event.word); if (!eventsByKey.has(key)) eventsByKey.set(key, []); eventsByKey.get(key).push(event); }); const allKeys = new Set([...base.keys(), ...Object.keys(mergedCounts)]);
  allKeys.forEach(key => {
    const baseline = base.get(key) || { seen: 0, correct: 0, wrong: 0, skipped: 0 }; const combined = mergedCounts[key] || { seen: 0, correct: 0, wrong: 0, skipped: 0 }; const wordEvents = eventsByKey.get(key) || []; const event = wordEvents[wordEvents.length - 1]; const previous = (candidates.get(key) || []).sort((a, b) => b.seen - a.seen || b.due - a.due || b.last.localeCompare(a.last))[0];
    const sourceWord = event ? { source: event.source, word: event.word } : (() => { const parts = String(key).split(":"); const source = isLibraryId(parts[0]) ? parts[0] : ""; return { source, word: source ? parts.slice(1).join(":") : parts.slice(1).join(":") }; })();
    const replayed = wordEvents.length ? replayScheduleFromEvents(wordEvents) : null;
    const item = { word: sourceWord.word || previous?.word || "", source: sourceWord.source, seen: baseline.seen + combined.seen, correct: baseline.correct + combined.correct, wrong: baseline.wrong + combined.wrong, skipped: baseline.skipped + combined.skipped, due: replayed ? replayed.due : previous?.due || 0, last: replayed ? replayed.last : previous?.last || "", rating: replayed ? replayed.rating : previous?.rating || "" };
    if (replayed) { item.interval = replayed.interval; item.ease = replayed.ease; item.streak = replayed.streak; }
    else {
      if (previous?.interval != null) item.interval = previous.interval;
      if (previous?.ease != null) item.ease = previous.ease;
      if (previous?.streak != null) item.streak = previous.streak;
    }
    result[key] = item;
  });
  return result;
}
function mergeQuizMistakes(left, leftEvents, right, rightEvents, events) {
  const wrongCounts = list => { const counts = {}; list.filter(event => event.mode === "quiz" && event.rating === "hard").forEach(event => { const key = `${event.source}:${event.word}`; counts[key] = (counts[key] || 0) + 1; }); return counts; };
  const leftWrong = wrongCounts(leftEvents); const rightWrong = wrongCounts(rightEvents); const mergedWrong = {}; const mergedWrongTimes = {}; const result = {}; const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  events.forEach(event => {
    if (event.mode !== "quiz" || event.rating !== "hard") return;
    const key = `${event.source}:${event.word}`; mergedWrong[key] = (mergedWrong[key] || 0) + 1; keys.add(key);
    const times = mergedWrongTimes[key] || { first: event.timestamp, last: event.timestamp }; times.first = Math.min(times.first, event.timestamp); times.last = Math.max(times.last, event.timestamp); mergedWrongTimes[key] = times;
  });
  keys.forEach(key => {
    const records = [left[key], right[key]].filter(Boolean); const baseline = Math.max(0, left[key] ? left[key].count - (leftWrong[key] || 0) : 0, right[key] ? right[key].count - (rightWrong[key] || 0) : 0); const count = baseline + (mergedWrong[key] || 0); if (!count) return;
    const eventTimes = mergedWrongTimes[key]; const firstWrongAt = records.reduce((value, item) => item.firstWrongAt ? Math.min(value, item.firstWrongAt) : value, eventTimes?.first ?? Infinity); const lastWrongAt = records.reduce((value, item) => Math.max(value, item.lastWrongAt || 0), eventTimes?.last ?? 0); const [source, ...wordParts] = key.split(":"); const word = wordParts.join(":");
    result[key] = { word, source, count, firstWrongAt: Number.isFinite(firstWrongAt) ? firstWrongAt : 0, lastWrongAt: Number.isFinite(lastWrongAt) ? lastWrongAt : 0 };
  });
  return result;
}
function buildMergePlan(current, payload) {
  const merged = mergeEventLists(current.events, payload.events); const progress = mergeProgressFromEvents(current.progress, current.events, payload.progress, payload.events, merged.events); const quizMistakes = mergeQuizMistakes(current.quizMistakes, current.events, payload.quizMistakes, payload.events, merged.events);
  const mergedEventCounts = eventCounts(merged.events); const legacyKeys = new Set(Object.entries(progress).filter(([key, record]) => record.seen > (mergedEventCounts[key]?.seen || 0)).map(([, record]) => record.word));
  const privateWords = mergePrivateWordLists(current.privateWords, payload.privateWords || []);
  return { ...merged, progress, quizMistakes, privateWords, legacyWords: legacyKeys.size, backupId: payload.backupId, parentBackupIds: payload.parentBackupIds };
}

export { buildMergePlan, mergeEventLists, mergeProgressFromEvents, mergeQuizMistakes };
